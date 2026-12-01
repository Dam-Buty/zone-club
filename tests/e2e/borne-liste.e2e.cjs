// Bout en bout — la liste « À voir plus tard » de la borne (spec 2026-11-30, § 6).
//   E2E_URL=http://localhost:3004/ node tests/e2e/borne-liste.e2e.cjs     (vrai Chrome, base locale du worktree)
// Ce que ce test prouve :
//   1. visiteur connecté, sur le parcours : « MA LISTE » range le film sans ouvrir la fiche, l'étoile passe à l'orange
//      et le nom accessible devient « Retirer de ma liste… » ; en base, la ligne existe ;
//   2. « Mon compte » → « À voir plus tard » : la ligne du film est là ; son appui ouvre la fiche de CE film, dont
//      « MA LISTE » est orange ; un appui la vide ; « Mon compte » ne montre plus le film ;
//   3. le film rangé à nouveau puis rendu invisible (is_available = 0 en base) : sa ligne est grisée, « Plus disponible »,
//      son appui n'ouvre rien ; « Retirer » l'enlève ;
//   4. un visiteur non connecté : « MA LISTE » ouvre la connexion de la borne, pas la fiche.
// Ménage dans le finally : lignes de la liste du compte de test, is_available du film remis à sa valeur d'avant.
const { lance, visiteur, entre, sql, URL0 } = require('./outils.cjs');

let ok = 0, ko = 0;
const dit = (bon, texte) => { if (bon) ok += 1; else ko += 1; console.log(`${bon ? 'OK   ' : 'ÉCHEC'} ${texte}`); };
const q = (texte) => `'${String(texte).replace(/'/g, "''")}'`; // littéral SQL
// Les libellés des boutons sont lus par textContent : la borne les affiche en capitales (CSS), innerText les rendrait ainsi.
const exact = (texte) => new RegExp(`^${texte.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`);

const AJOUTER = 'Ajouter à ma liste « À voir plus tard »';
const RETIRER = 'Retirer de ma liste « À voir plus tard »';
const ORANGE = 'rgb(240, 100, 30)'; // .kWatchOn .kStar
const GRIS = 'rgb(90, 96, 104)'; // .kWatch : le texte « MA LISTE », gris dans la liste comme hors d'elle
const ETOILE = /^(Ajouter à|Retirer de) ma liste « À voir plus tard »$/;

const pane = (page, titre) => page.locator('[class*="kSearchPane"]', { has: page.getByRole('heading', { name: titre, exact: true }) });

/** Le nom accessible d'une étoile, une fois qu'il vaut `attendu` (ou au bout de 10 s). */
async function nomApres(etoile, attendu) {
  const fin = Date.now() + 10000;
  let nom = await etoile.getAttribute('aria-label').catch(() => null);
  while (nom !== attendu && Date.now() < fin) {
    await etoile.page().waitForTimeout(100);
    nom = await etoile.getAttribute('aria-label').catch(() => null);
  }
  return nom;
}
/** La couleur du trait de l'étoile dessinée (le bouton porte le texte, l'étoile est son svg). */
const couleur = (etoile) => etoile.evaluate((el) => getComputedStyle(el.querySelector('svg')).stroke).catch(() => '');
/** La couleur du texte « MA LISTE ». */
const couleurTexte = (etoile) => etoile.evaluate((el) => getComputedStyle(el).color).catch(() => '');

/** « Mon compte » ouvert, la section « À voir plus tard » lue (une lecture à l'ouverture). */
async function monCompte(page) {
  await page.locator('button', { hasText: /^Compte/ }).first().tap();
  const compte = pane(page, 'Mon compte');
  await compte.waitFor({ timeout: 10000 });
  await compte.getByRole('heading', { name: 'À voir plus tard', exact: true }).waitFor();
  await page.waitForTimeout(1500);
  return compte;
}
// Une ligne de la section : elle seule porte « Retirer » (les lignes de « Mes commandes » n'en ont pas).
const ligneListe = (compte, titre) =>
  compte.getByRole('listitem')
    .filter({ has: compte.page().locator('[class*="kSearchTitle"]', { hasText: exact(titre) }) })
    .filter({ has: compte.page().locator('button', { hasText: /^Retirer$/ }) });
async function fermerCompte(page) {
  await pane(page, 'Mon compte').locator('button', { hasText: /^Retour$/ }).first().tap();
  await page.waitForTimeout(300);
}

(async () => {
  const browser = await lance();
  let user = null, filmId = null, dispoAvant = null, compteNom = null;
  try {
    const { page, compte: nomCompte } = await visiteur(browser);
    compteNom = nomCompte;
    user = `(select id from users where username = ${q(nomCompte)})`;
    // Rien des passes précédentes : ni ligne dans la liste, ni avis qui viendrait couvrir la borne.
    sql(`delete from watchlist where user_id = ${user}`);
    sql(`update notices set seen_at = CURRENT_TIMESTAMP where user_id = ${user} and seen_at is null`);
    // La borne ouverte par visiteur() a lu la liste et ses avis avant ce ménage : on la quitte, puis on y revient.
    await page.goto('about:blank');
    await page.goto(URL0, { waitUntil: 'load' });
    await entre(page);

    // ===== 1. Le parcours : « MA LISTE » range le film, sans ouvrir la fiche =====
    const jaquette = page.locator('button[aria-label^="Fiche détaillée de "]').first();
    await jaquette.waitFor();
    const titre = (await jaquette.getAttribute('aria-label')).replace(/^Fiche détaillée de /, '');
    filmId = sql(`select id from films where title = ${q(titre)} and is_available = 1 order by id limit 1`).trim();
    dit(filmId !== '', `film du parcours : « ${titre} » (film ${filmId})`);
    dispoAvant = sql(`select is_available from films where id = ${filmId}`).trim();

    const etoiles = page.getByRole('button', { name: ETOILE });
    dit((await etoiles.count()) === 1, 'une seule ligne « MA LISTE » sur le parcours');
    const etoile = etoiles.first();
    dit((await etoile.getAttribute('aria-label')) === AJOUTER, `hors de la liste : « ${AJOUTER} »`);
    dit((await etoile.textContent()).trim() === 'MA LISTE', 'le texte visible est « MA LISTE »');
    const gris = await couleur(etoile);
    dit(gris !== ORANGE, `hors de la liste, l'étoile n'est pas orange (${gris})`);

    // La zone d'appui dépasse l'étoile de 2,5cqw et déborde sur la jaquette (Rusmir, 01/12) : juste à droite de l'étoile,
    // c'est encore « MA LISTE » qui reçoit l'appui ; au milieu de la jaquette, c'est la jaquette.
    const touche = await etoile.evaluate((b) => {
      const s = b.querySelector('svg').getBoundingClientRect();
      const y = (s.top + s.bottom) / 2;
      const pres = document.elementFromPoint(s.right + 6, y);
      const j = document.querySelector('button[aria-label^="Fiche détaillée de "]').getBoundingClientRect();
      const milieu = document.elementFromPoint((j.left + j.right) / 2, (j.top + j.bottom) / 2);
      return { pres: b.contains(pres), milieu: !b.contains(milieu) && !!milieu?.closest('button[aria-label^="Fiche détaillée de "]') };
    });
    dit(touche.pres, '6 px à droite de l\'étoile, l\'appui va encore à « MA LISTE »');
    dit(touche.milieu, 'au milieu de la jaquette, l\'appui va à la jaquette');
    await etoile.tap();
    dit((await nomApres(etoile, RETIRER)) === RETIRER, `après l'appui : « ${RETIRER} »`);
    dit((await couleur(etoile)) === ORANGE, `l'étoile est orange et pleine (${await couleur(etoile)})`);
    dit((await couleurTexte(etoile)) === GRIS, `le texte « MA LISTE » reste gris (${await couleurTexte(etoile)})`);
    await page.waitForTimeout(500);
    const fiche = page.locator('[data-testid="borne-fiche"]');
    dit((await fiche.count()) === 0, "l'appui n'a pas ouvert la fiche");
    dit(sql(`select count(*) from watchlist where user_id = ${user} and film_id = ${filmId}`).trim() === '1', 'en base : le film est dans la liste');

    // ===== 2. « Mon compte » → la ligne → la bonne fiche → on la retire =====
    let compte = await monCompte(page);
    let ligne = ligneListe(compte, titre);
    dit((await ligne.count()) === 1, `« Mon compte » → « À voir plus tard » : la ligne « ${titre} »`);
    dit((await ligne.getByText('Plus disponible', { exact: true }).count()) === 0, 'sans « Plus disponible »');
    dit((await compte.getByText('Votre liste ne se charge pas. Réessayez plus tard.').count()) === 0, 'pas de message d\'échec de lecture');
    await ligne.locator('button').first().tap();
    await fiche.first().waitFor({ timeout: 15000 }).catch(() => {});
    dit((await fiche.count()) === 1, 'l\'appui sur la ligne ouvre la fiche');
    dit((await pane(page, 'Mon compte').count()) === 0, '« Mon compte » est fermé');
    const texteFiche = (await fiche.count()) ? await fiche.first().innerText() : '';
    dit(texteFiche.toLowerCase().includes(titre.toLowerCase()), `c'est la fiche de « ${titre} »`);
    const etoileFiche = fiche.getByRole('button', { name: ETOILE }).first();
    dit((await etoileFiche.getAttribute('aria-label').catch(() => null)) === RETIRER, `dans la fiche, « MA LISTE » dit « ${RETIRER} »`);
    dit((await couleur(etoileFiche)) === ORANGE, 'et elle est orange');
    dit((await couleurTexte(etoileFiche)) === GRIS, 'son texte reste gris');
    await etoileFiche.tap();
    dit((await nomApres(etoileFiche, AJOUTER)) === AJOUTER, `un appui la vide : « ${AJOUTER} »`);
    dit((await couleur(etoileFiche)) !== ORANGE, 'l\'étoile n\'est plus orange');
    dit(sql(`select count(*) from watchlist where user_id = ${user} and film_id = ${filmId}`).trim() === '0', 'en base : le film est sorti de la liste');
    await fiche.locator('button', { hasText: /^Retour$/ }).first().tap();
    await page.waitForTimeout(500);
    dit((await fiche.count()) === 0, '« Retour » ferme la fiche');
    compte = await monCompte(page);
    dit((await ligneListe(compte, titre).count()) === 0, `« Mon compte » : « ${titre} » n'est plus dans la liste`);
    dit((await compte.getByText('Votre liste est vide. Touchez « MA LISTE » sur un film pour l\'y ranger.').count()) === 1, 'la section dit que la liste est vide');
    await fermerCompte(page);

    // ===== 3. Rangé à nouveau, puis rendu invisible : ligne grisée, « Plus disponible », rien ne s'ouvre =====
    const etoile2 = page.getByRole('button', { name: ETOILE }).first();
    await etoile2.tap();
    dit((await nomApres(etoile2, RETIRER)) === RETIRER, 'le film est rangé à nouveau depuis le parcours');
    dit(sql(`select count(*) from watchlist where user_id = ${user} and film_id = ${filmId}`).trim() === '1', 'en base : de retour dans la liste');
    sql(`update films set is_available = 0 where id = ${filmId}`);
    compte = await monCompte(page);
    ligne = ligneListe(compte, titre);
    dit((await ligne.count()) === 1, 'la ligne du film invisible est toujours dans la liste');
    dit((await ligne.getByText('Plus disponible', { exact: true }).count()) === 1, 'elle porte « Plus disponible »');
    const boutons = (await ligne.locator('button').allTextContents()).map((t) => t.trim());
    dit(boutons.length === 1 && boutons[0] === 'Retirer', `son seul bouton est « Retirer » (${boutons.join(', ')})`);
    const grisee = ligne.locator('[class*="kWatchGone"]');
    dit((await grisee.count()) === 1, 'elle est grisée');
    await grisee.first().tap({ force: true });
    await page.waitForTimeout(800);
    dit((await fiche.count()) === 0, 'son appui n\'ouvre pas la fiche');
    dit((await pane(page, 'Mon compte').count()) === 1, '« Mon compte » reste ouvert');
    await ligne.locator('button', { hasText: /^Retirer$/ }).first().tap();
    const fin = Date.now() + 10000;
    while ((await ligne.count()) > 0 && Date.now() < fin) await page.waitForTimeout(100);
    dit((await ligne.count()) === 0, '« Retirer » enlève la ligne');
    dit(sql(`select count(*) from watchlist where user_id = ${user} and film_id = ${filmId}`).trim() === '0', 'en base : retirée');
    await fermerCompte(page);
    dit(page.erreurs.length === 0, `aucune erreur de page côté visiteur${page.erreurs.length ? ' : ' + page.erreurs.join(' | ') : ''}`);

    // ===== 4. Un visiteur non connecté : « MA LISTE » ouvre la connexion =====
    const ctx = await browser.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true, serviceWorkers: 'block' });
    const invite = await ctx.newPage();
    invite.setDefaultTimeout(20000);
    invite.erreurs = [];
    invite.on('pageerror', (e) => invite.erreurs.push(String(e)));
    await invite.goto(URL0, { waitUntil: 'load' });
    await entre(invite);
    const etoileInvite = invite.getByRole('button', { name: ETOILE }).first();
    await etoileInvite.waitFor();
    dit((await etoileInvite.getAttribute('aria-label')) === AJOUTER, `non connecté : « ${AJOUTER} »`);
    await etoileInvite.tap();
    const connexion = invite.getByRole('heading', { name: 'Connexion', exact: true });
    await connexion.waitFor({ timeout: 10000 }).catch(() => {});
    dit((await connexion.count()) === 1, 'l\'appui ouvre la connexion de la borne');
    dit((await invite.locator('[data-testid="borne-fiche"]').count()) === 0, 'et pas la fiche');
    dit(invite.erreurs.length === 0, `aucune erreur de page côté invité${invite.erreurs.length ? ' : ' + invite.erreurs.join(' | ') : ''}`);
    await ctx.close();
  } finally {
    await browser.close().catch(() => {});
    // ----- Ménage : la liste du compte de test, la visibilité du film -----
    const etapes = [
      user ? `delete from watchlist where user_id = ${user}` : null,
      filmId && dispoAvant !== null && dispoAvant !== '' ? `update films set is_available = ${Number(dispoAvant)} where id = ${filmId}` : null,
    ].filter(Boolean);
    for (const e of etapes) { try { sql(e); } catch (err) { console.error(`ménage : ${e} → ${err.message}`); ko += 1; } }
    const reste = user ? sql(`select count(*) from watchlist where user_id = ${user}`).trim() : '0';
    const dispo = filmId ? sql(`select is_available from films where id = ${filmId}`).trim() : dispoAvant;
    const propre = reste === '0' && dispo === dispoAvant;
    console.log(`Ménage : ${propre ? 'fait' : `INCOMPLET (liste : ${reste} ligne(s), is_available ${dispo} au lieu de ${dispoAvant})`} ; compte ${compteNom ?? '?'}, film ${filmId ?? '?'}`);
    if (!propre) ko += 1;
  }
  console.log(`${ok} OK, ${ko} échec(s)`);
  process.exit(ko ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
