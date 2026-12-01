// Bout en bout — réserver un film loué à la borne (spec 2026-11-30, § 8 ; livraison 4, tâche 5).
//   E2E_URL=http://localhost:3004/ node tests/e2e/borne-reservations.e2e.cjs     (vrai Chrome, base locale du worktree)
// Trois comptes de test, chacun dans son contexte (sessions gardées hors dépôt, comme celle du visiteur). Un film
// visible et lisible (média de seed), son stock mis à 1 le temps du test. Ce que ce test prouve :
//   1. A loue le seul exemplaire (API) ;
//   2. B, dans la borne : fiche → « Réserver » → « Réservation enregistrée » (rang 1) → la fiche dit « Vous êtes 1er
//      dans la file » et le bouton devient « Annuler ma réservation » ; en base : en-file ;
//   3. C fait de même → « 2e » ; en base : en-file ;
//   4. A rend le film (API) → en base, B tient l'exemplaire 6 h et un avis lui est rangé ;
//   5. B revient à la borne → l'avis du film (titre = titre du film, texte avisTexte), « Voir la fiche » / « Plus
//      tard » → « Voir la fiche » → « Réservé pour vous jusqu'au … » et « Louer » ;
//   6. C rouvre la fiche → la ligne d'exemplaire dit « réservé · jusqu'au … », son action reste « Annuler ma
//      réservation », et il est passé de 2e à 1er dans la file ;
//   7. B annule depuis « Mon compte » → « Mes réservations » (confirmation « Annuler la réservation ? ») → la ligne
//      disparaît ; en base B annulee, C tenue (servi), avec son avis.
// Ménage dans le finally, même en échec : réservations, locations et avis des trois comptes pour ce film, stock d'avant.
const { lance, entre, sql, URL0, fs, path, RACINE } = require('./outils.cjs');

let ok = 0, ko = 0;
const dit = (bon, texte) => { if (bon) ok += 1; else ko += 1; console.log(`${bon ? 'OK   ' : 'ÉCHEC'} ${texte}`); };
const q = (texte) => `'${String(texte).replace(/'/g, "''")}'`; // littéral SQL
// Les libellés des boutons sont lus par textContent : la borne les affiche en capitales (CSS), innerText les rendrait ainsi.
const exact = (texte) => new RegExp(`^${texte.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`);
const MOT_DE_PASSE = 'Verif-2026-borne';
const FUSEAU = 'Europe/Paris';

/** Un compte de test connecté dans son propre contexte de téléphone ; la session est reprise d'une passe à l'autre. */
async function membre(browser, role) {
  const SESSION = path.join(__dirname, 'captures', `session-resa-${role}.json`);
  const reprise = fs.existsSync(SESSION);
  const ctx = await browser.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true, serviceWorkers: 'block', timezoneId: FUSEAU, ...(reprise ? { storageState: SESSION } : {}) });
  const page = await ctx.newPage();
  page.setDefaultTimeout(20000);
  page.erreurs = [];
  page.on('pageerror', (e) => page.erreurs.push(String(e)));
  await page.goto(URL0, { waitUntil: 'load' });
  let compte = reprise ? await page.evaluate(async () => { const r = await fetch('/api/me', { credentials: 'include' }); return r.ok ? ((await r.json()).user || {}).username || null : null; }) : null;
  if (!compte) {
    // « e2e<nombre> » : le motif des comptes de test que outils.cjs reconnaît.
    compte = `e2e${(Date.now() + role.charCodeAt(0)) % 10000000}`;
    const statut = await page.evaluate(async ({ compte, mdp }) => {
      const r = await fetch('/api/auth/register', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: compte, password: mdp }) });
      return r.status;
    }, { compte, mdp: MOT_DE_PASSE });
    if (statut !== 200) throw new Error(`compte de test ${role} (${compte}) : inscription → ${statut} (limitée à 3 par quart d'heure : réessayer plus tard)`);
    fs.mkdirSync(path.dirname(SESSION), { recursive: true });
    await ctx.storageState({ path: SESSION });
  }
  const id = sql(`select id from users where username = ${q(compte)}`).trim();
  sql(`update users set credits = 90 where id = ${id}`);
  return { ctx, page, compte, id };
}

/** Un appel d'API depuis la page du compte (cookie de session) : [statut, corps]. */
const api = (page, methode, url) => page.evaluate(async ({ methode, url }) => {
  const r = await fetch(url, { method: methode, credentials: 'include', headers: { 'Content-Type': 'application/json' } });
  return [r.status, await r.json().catch(() => null)];
}, { methode, url });

// ----- Parcours dans la borne -----

const pane = (page, titre) => page.locator('[class*="kSearchPane"]', { has: page.getByRole('heading', { name: titre, exact: true }) });
const fiche = (page) => page.locator('[data-testid="borne-fiche"]');
const bouton = (page) => fiche(page).locator('button[class*="kLouer"]').first();
const cadre = (page) => fiche(page).locator('[role="group"][aria-label="Exemplaires"]').first();

/** Recherche du titre → le film dans son rayon → sa fiche. */
async function ouvreFiche(page, titre) {
  await page.locator('button', { hasText: /^Recherche$/ }).first().tap();
  const champ = page.locator('[class*="kSearchPane"] input[type="search"]').first();
  await champ.waitFor();
  await champ.fill(titre);
  const resultat = page.locator('[class*="kSearchPane"] [role="listitem"]').filter({ has: page.locator('[class*="kSearchTitle"]', { hasText: exact(titre) }) }).first();
  await resultat.waitFor({ timeout: 10000 });
  await resultat.tap();
  const jaquette = page.locator(`button[aria-label=${JSON.stringify(`Fiche détaillée de ${titre}`)}]`).first();
  await jaquette.waitFor({ timeout: 10000 });
  await jaquette.tap();
  await fiche(page).first().waitFor({ timeout: 15000 });
}

/** Le texte du bouton d'action une fois qu'il commence par `attendu` (ou au bout de 10 s) ; les détails arrivent après la fiche. */
async function boutonApres(page, attendu) {
  const fin = Date.now() + 10000;
  let t = await bouton(page).textContent().catch(() => '');
  while (!t.trim().startsWith(attendu) && Date.now() < fin) {
    await page.waitForTimeout(150);
    t = await bouton(page).textContent().catch(() => '');
  }
  return t.trim();
}
/** Le texte du cadre « Exemplaires » une fois qu'il contient `attendu` (ou au bout de 10 s). */
async function cadreApres(page, attendu) {
  const fin = Date.now() + 10000;
  let t = await cadre(page).innerText().catch(() => '');
  while (!t.includes(attendu) && Date.now() < fin) {
    await page.waitForTimeout(150);
    t = await cadre(page).innerText().catch(() => '');
  }
  return t;
}

/** « Réserver » depuis la fiche ouverte : le message « Réservation enregistrée » au rang attendu, puis « Fermer ». */
async function reserver(page, nom, rang, T) {
  const avant = await boutonApres(page, T.reserver);
  dit(avant === T.reserver, `${nom} : toutes les copies sont louées, le bouton dit « ${T.reserver} » (${avant})`);
  await bouton(page).tap();
  const message = page.getByRole('dialog', { name: T.okTitre });
  await message.waitFor({ timeout: 10000 }).catch(() => {});
  dit((await message.count()) === 1, `${nom} : « ${T.okTitre} »`);
  dit((await message.getByText(T.okTexte(rang), { exact: true }).count()) === 1, `${nom} : « ${T.okTexte(rang)} »`);
  const boutons = (await message.locator('button').allTextContents()).map((t) => t.trim());
  dit(boutons.length === 1 && boutons[0] === 'Fermer', `${nom} : un seul bouton, « Fermer » (${boutons.join(', ')})`);
  await message.locator('button', { hasText: /^Fermer$/ }).first().tap();
  await page.waitForTimeout(300);
  dit((await message.count()) === 0, `${nom} : « Fermer » ferme le message`);
  const apres = await boutonApres(page, T.annuler);
  dit(apres === T.annuler, `${nom} : le bouton devient « ${T.annuler} » (${apres})`);
  // En rouge, pas dans l'orange de « Louer » (Rusmir, 01/12/2026) : #cf2d24, le cœur de --k-skin-red.
  const fond = await bouton(page).evaluate((b) => getComputedStyle(b).backgroundImage).catch(() => '');
  dit(fond.includes('rgb(207, 45, 36)'), `${nom} : « ${T.annuler} » est rouge`);
  await page.screenshot({ path: path.join(__dirname, 'captures', `resa-annuler-rouge-${nom}.png`) }).catch(() => {});
  const texte = await cadreApres(page, T.rang(rang));
  dit(texte.includes(T.rang(rang)), `${nom} : la fiche dit « ${T.rang(rang)} »`);
}

(async () => {
  // Les textes de la borne, tels qu'elle les écrit (mêmes modules que les tests de domaine).
  const R = await import(path.join(RACINE, 'src/components/kiosk/kiosk-reservation-logic.ts'));
  const K = await import(path.join(RACINE, 'src/components/kiosk/kiosk-logic.ts'));
  const D = await import(path.join(RACINE, 'src/utils/server-date.ts'));
  const T = R.RESERVATION_TEXTS;

  // Un film visible et lisible (média de seed), sans location ni réservation en cours, au titre unique.
  const ligne = sql(`select f.id || '|' || f.title || '|' || coalesce(f.stock, '') from films f
    where f.is_available = 1 and f.aisle is not null and f.file_path_vo_transcoded like 'http%' and f.file_path_vf_transcoded like 'http%'
      and not exists (select 1 from rentals r where r.film_id = f.id and r.is_active = 1)
      and not exists (select 1 from reservations x where x.film_id = f.id and x.state in ('en-file', 'tenue'))
      and (select count(*) from films g where lower(g.title) = lower(f.title)) = 1
    order by f.id desc limit 1`).trim();
  if (!ligne) { console.error('aucun film visible, lisible et libre dans la base : rien à tester'); process.exit(1); }
  const [F, TITRE, stockLu] = ligne.split('|');
  const stockAvant = stockLu === '' ? 'NULL' : stockLu;
  console.log(`Film : « ${TITRE} » (film ${F}, stock ${stockAvant} → 1)`);

  const browser = await lance();
  const comptes = [];
  const ids = () => comptes.map((c) => c.id).join(', ') || 'NULL';
  try {
    const A = await membre(browser, 'a'); comptes.push(A);
    const B = await membre(browser, 'b'); comptes.push(B);
    const C = await membre(browser, 'c'); comptes.push(C);
    dit(new Set(comptes.map((c) => c.id)).size === 3, `trois comptes distincts : A ${A.compte}, B ${B.compte}, C ${C.compte}`);
    // Départ propre : rien des passes précédentes sur ce film, aucun avis qui viendrait couvrir la borne, stock 1.
    sql(`delete from reservations where film_id = ${F} and user_id in (${ids()})`);
    sql(`update rentals set is_active = 0 where film_id = ${F} and user_id in (${ids()}) and is_active = 1`);
    sql(`update notices set seen_at = CURRENT_TIMESTAMP where user_id in (${ids()}) and seen_at is null`);
    sql(`update films set stock = 1 where id = ${F}`);
    const etat = (c) => sql(`select coalesce((select state from reservations where film_id = ${F} and user_id = ${c.id} order by id desc limit 1), 'aucune')`).trim();

    // ===== 1. A loue le seul exemplaire (API) =====
    const [sLoc] = await api(A.page, 'POST', `/api/rentals/${F}`);
    dit(sLoc === 200, `A loue le film (POST /api/rentals/${F} → ${sLoc})`);
    dit(sql(`select count(*) from rentals where film_id = ${F} and is_active = 1 and expires_at > datetime('now')`).trim() === '1', 'en base : une location en cours, le stock est épuisé');

    // ===== 2. B réserve depuis la fiche : 1er =====
    await entre(B.page);
    await ouvreFiche(B.page, TITRE);
    await reserver(B.page, 'B', 1, T);
    dit(etat(B) === 'en-file', 'en base : B en-file');

    // ===== 3. C réserve : 2e =====
    await entre(C.page);
    await ouvreFiche(C.page, TITRE);
    await reserver(C.page, 'C', 2, T);
    dit(etat(C) === 'en-file', 'en base : C en-file');

    // ===== 4. A rend le film (API) : B tient l'exemplaire =====
    // B quitte le site avant que l'avis ne soit rangé : seule sa prochaine ouverture de la borne le lit (voir borne-avis).
    await B.page.goto('about:blank');
    const [sRet] = await api(A.page, 'POST', `/api/rentals/${F}/return`);
    dit(sRet === 200, `A rend le film (POST /api/rentals/${F}/return → ${sRet})`);
    dit(etat(B) === 'tenue' && etat(C) === 'en-file', `en base : B tenue, C en-file (${etat(B)}, ${etat(C)})`);
    const tenueB = sql(`select held_until from reservations where film_id = ${F} and user_id = ${B.id} and state = 'tenue'`).trim();
    const heuresB = (D.parseServerDate(tenueB) - Date.now()) / 3600000;
    dit(heuresB > 5.9 && heuresB <= 6, `en base : tenue pour 6 h (${tenueB} UTC, ${heuresB.toFixed(2)} h)`);
    const finB = D.parseServerDate(tenueB);
    const heure = K.formatUntil(finB, FUSEAU);
    const AVIS = `Votre réservation est prête : louez-le avant le ${heure}. Passé ce délai, il passera au suivant.`;
    dit(sql(`select count(*) from notices where user_id = ${B.id} and kind = 'reservation-prete' and film_id = ${F} and title = ${q(TITRE)} and body = ${q(AVIS)} and seen_at is null`).trim() === '1', 'en base : un avis « reservation-prete » non vu pour B, titre = titre du film');

    // ===== 5. B revient à la borne : l'avis, « Voir la fiche », l'exemplaire tenu pour lui =====
    await B.page.goto(URL0, { waitUntil: 'load' });
    await entre(B.page);
    const avis = B.page.getByRole('dialog', { name: TITRE });
    await avis.waitFor({ timeout: 20000 }).catch(() => {});
    dit((await avis.count()) === 1, `B : l'avis « ${TITRE} » à l'ouverture de la borne`);
    dit((await avis.getByText(AVIS, { exact: true }).count()) === 1, `son texte : « ${AVIS} »`);
    const boutonsAvis = (await avis.locator('button').allTextContents()).map((t) => t.trim());
    dit(boutonsAvis.length === 2 && boutonsAvis.includes('Voir la fiche') && boutonsAvis.includes('Plus tard'), `boutons « Voir la fiche » et « Plus tard » (${boutonsAvis.join(', ')})`);
    await B.page.waitForTimeout(500);
    dit(sql(`select count(*) from notices where user_id = ${B.id} and film_id = ${F} and kind = 'reservation-prete' and seen_at is null`).trim() === '0', "en base : l'avis est marqué vu dès l'affichage");
    await avis.locator('button', { hasText: /^Voir la fiche$/ }).first().tap();
    await fiche(B.page).first().waitFor({ timeout: 15000 }).catch(() => {});
    dit((await avis.count()) === 0, "« Voir la fiche » ferme l'avis");
    dit((await fiche(B.page).count()) === 1 && (await fiche(B.page).first().innerText()).toLowerCase().includes(TITRE.toLowerCase()), `la fiche de « ${TITRE} » s'ouvre`);
    const pourMoi = T.pourMoi(finB, FUSEAU);
    const cadreB = await cadreApres(B.page, pourMoi);
    dit(cadreB.includes(pourMoi), `B : la fiche dit « ${pourMoi} »`);
    // R3 : la ligne d'exemplaire dit « réservé pour vous » sans répéter l'échéance (elle n'apparaît qu'une fois).
    dit(cadreB.includes(T.ligneMoi) && cadreB.split(heure).length - 1 === 1, `B : la ligne d'exemplaire dit « ${T.ligneMoi} », l'échéance n'apparaît qu'une fois (${JSON.stringify(cadreB)})`);
    const louer = await boutonApres(B.page, 'Louer');
    dit(louer.startsWith('Louer'), `B : le bouton dit « Louer » (${louer.replace(/\s+/g, ' ')})`);

    // ===== 6. C rouvre la fiche : l'exemplaire est réservé pour un autre, C est passé 1er =====
    await entre(C.page);
    await ouvreFiche(C.page, TITRE);
    const ligneAutre = T.ligneAutre(finB, FUSEAU);
    const cadreC = await cadreApres(C.page, ligneAutre);
    dit(cadreC.includes(ligneAutre) && !cadreC.includes('pour vous'), `C : la ligne d'exemplaire dit « ${ligneAutre} » (${JSON.stringify(cadreC)})`);
    const actionC = await boutonApres(C.page, T.annuler);
    dit(actionC === T.annuler, `C : son action reste « ${T.annuler} » (${actionC})`);
    dit(cadreC.includes(T.rang(1)) && !cadreC.includes(T.rang(2)), `C : 2e → « ${T.rang(1)} »`);

    // ===== 7. B annule depuis « Mon compte » : C est servi =====
    await fiche(B.page).locator('button', { hasText: /^Retour$/ }).first().tap();
    await B.page.waitForTimeout(300);
    await B.page.locator('button', { hasText: /^Compte/ }).first().tap();
    const compte = pane(B.page, 'Mon compte');
    await compte.waitFor({ timeout: 10000 });
    await compte.getByRole('heading', { name: T.compteTitre, exact: true }).waitFor();
    const ligneB = compte.getByRole('listitem')
      .filter({ has: B.page.locator('[class*="kSearchTitle"]', { hasText: exact(TITRE) }) })
      .filter({ has: B.page.locator('button', { hasText: exact(T.compteAnnuler) }) });
    await ligneB.first().waitFor({ timeout: 10000 }).catch(() => {});
    dit((await ligneB.count()) === 1, `« Mon compte » → « ${T.compteTitre} » : la ligne « ${TITRE} »`);
    const tenueTexte = T.compteTenue(finB, FUSEAU);
    dit((await ligneB.getByText(tenueTexte, { exact: true }).count()) === 1, `elle dit « ${tenueTexte} »`);
    await ligneB.locator('button', { hasText: exact(T.compteAnnuler) }).first().tap();
    const conf = B.page.getByRole('dialog', { name: T.annulerTitre });
    await conf.waitFor({ timeout: 5000 }).catch(() => {});
    dit((await conf.count()) === 1, `« ${T.compteAnnuler} » ouvre la confirmation « ${T.annulerTitre} »`);
    dit((await conf.getByText(T.annulerTexte, { exact: true }).count()) === 1, `avec « ${T.annulerTexte} »`);
    const choix = (await conf.locator('button').allTextContents()).map((t) => t.trim());
    dit(choix.length === 2 && choix.includes(T.annulerOui) && choix.includes(T.annulerNon), `boutons « ${T.annulerOui} » et « ${T.annulerNon} » (${choix.join(', ')})`);
    dit(etat(B) === 'tenue', 'rien ne part avant la confirmation (B toujours tenue en base)');
    await conf.locator('button', { hasText: exact(T.annulerOui) }).first().tap();
    const fin = Date.now() + 10000;
    while ((await ligneB.count()) > 0 && Date.now() < fin) await B.page.waitForTimeout(100);
    dit((await ligneB.count()) === 0, 'la ligne disparaît de « Mes réservations »');
    const sections = await compte.getByRole('heading', { name: T.compteTitre, exact: true }).count();
    dit(sections === 1, `une seule section « ${T.compteTitre} » dans « Mon compte » (${sections})`);
    dit((await compte.getByText(T.compteVide, { exact: true }).count()) === 1, `la section dit « ${T.compteVide} »`);
    dit(etat(B) === 'annulee', `en base : B annulee (${etat(B)})`);
    dit(etat(C) === 'tenue', `en base : C est servi, tenue (${etat(C)})`);
    dit(sql(`select count(*) from notices where user_id = ${C.id} and kind = 'reservation-prete' and film_id = ${F} and title = ${q(TITRE)}`).trim() === '1', 'en base : un avis « reservation-prete » rangé pour C');

    for (const c of comptes) dit(c.page.erreurs.length === 0, `aucune erreur de page côté ${c.compte}${c.page.erreurs.length ? ' : ' + c.page.erreurs.join(' | ') : ''}`);
  } finally {
    await browser.close().catch(() => {});
    // ----- Ménage : réservations, locations et avis des comptes de test pour ce film ; le stock d'avant -----
    const etapes = comptes.length ? [
      `delete from reservations where film_id = ${F} and user_id in (${ids()})`,
      `delete from rentals where film_id = ${F} and user_id in (${ids()})`,
      `delete from notices where film_id = ${F} and user_id in (${ids()})`,
    ] : [];
    etapes.push(`update films set stock = ${stockAvant} where id = ${F}`);
    for (const e of etapes) { try { sql(e); } catch (err) { console.error(`ménage : ${e} → ${err.message}`); ko += 1; } }
    const reste = sql(`select (select count(*) from reservations where film_id = ${F} and user_id in (${ids()})) + (select count(*) from rentals where film_id = ${F} and user_id in (${ids()})) + (select count(*) from notices where film_id = ${F} and user_id in (${ids()}))`).trim();
    const stock = sql(`select coalesce(stock, 'NULL') from films where id = ${F}`).trim();
    const propre = reste === '0' && stock === String(stockAvant);
    console.log(`Ménage : ${propre ? 'fait' : `INCOMPLET (${reste} ligne(s), stock ${stock} au lieu de ${stockAvant})`} ; film ${F}, comptes ${comptes.map((c) => c.compte).join(', ') || '?'}`);
    if (!propre) ko += 1;
  }
  console.log(`${ok} OK, ${ko} échec(s)`);
  process.exit(ko ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
