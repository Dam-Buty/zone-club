// Bout en bout — commander un film absent et l'administration de la borne (spec 2026-11-30, §§ 5 et 7).
//   E2E_URL=http://localhost:3004/ node tests/e2e/borne-commandes.e2e.cjs     (vrai Chrome, base locale du worktree)
// Lancer le serveur avec RADARR_API_KEY=factice : Radarr n'est pas joignable ici, et c'est ce que vérifie « Accepter ».
//
// Ce que ce test prouve, avec TMDB réel (sans réseau, il le dit et s'arrête en échec — jamais de faux succès) :
//   1. un visiteur cherche un titre absent → « Il n'y est pas ? Le commander » → résultats TMDB → « Commander » →
//      confirmation → « C'est noté » ; « Mon compte » → « Mes commandes » dit « En attente » ;
//   2. un compte administrateur (passé is_admin = 1 le temps du test) → « Administration » → « Demandes » →
//      « Refuser » sans raison (message), puis avec raison → le visiteur, à l'ouverture suivante de la borne, reçoit
//      l'avis « … ne viendra pas » avec cette raison ;
//   3. second film : « Accepter » ajoute le film au catalogue mais le téléchargement ne part pas (Radarr factice) :
//      message orange et « Relancer le téléchargement » ; le film est ensuite rendu prêt en base (fichier transcodé
//      factice), puis visible par la route de disponibilité (`available: true`) → le visiteur reçoit l'avis « … est
//      arrivé au vidéoclub » → « Voir la fiche » ouvre la fiche de CE film.
// Tout ce que le test écrit en base est retiré à la fin, même en cas d'échec : commandes et demandeurs, avis, film
// ajouté (et ses genres créés), droits administrateur.
const { lance, visiteur, entre, sql, URL0, fs, path, RACINE } = require('./outils.cjs');

let ok = 0, ko = 0;
const dit = (bon, texte) => { if (bon) ok += 1; else ko += 1; console.log(`${bon ? 'OK   ' : 'ÉCHEC'} ${texte}`); };
const q = (texte) => `'${String(texte).replace(/'/g, "''")}'`; // littéral SQL
const MOT_DE_PASSE = 'Verif-2026-borne';
// Les libellés des boutons sont lus par textContent : la borne les affiche en capitales (CSS), innerText les rendrait ainsi.
const exact = (texte) => new RegExp(`^${texte.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`);

// Titres très peu probables au catalogue local ; le premier absent du catalogue ET des commandes est pris.
const CANDIDATS = ['Jeanne Dielman', 'La Maman et la Putain', 'Le Tango de Satan', 'Le Sang des bêtes', 'Out 1'];

/** Le premier résultat TMDB d'une recherche, comme la borne la fait (fr-FR). Lève si le réseau manque. */
async function premierTmdb(cle, requete) {
  const r = await fetch(`https://api.themoviedb.org/3/search/movie?api_key=${cle}&language=fr-FR&query=${encodeURIComponent(requete)}&page=1&include_adult=false`, { signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(`TMDB répond ${r.status}`);
  const j = await r.json();
  return j.results && j.results[0] ? { tmdbId: j.results[0].id, titre: j.results[0].title } : null;
}

/** Deux films réels, absents du catalogue local et jamais commandés. */
async function choisirFilms() {
  const env = fs.readFileSync(path.join(RACINE, '.env'), 'utf8');
  const cle = (env.match(/^NEXT_PUBLIC_TMDB_API_KEY=(\S+)/m) || [])[1];
  if (!cle) throw new Error('NEXT_PUBLIC_TMDB_API_KEY absente de .env : la recherche de la borne ne peut pas marcher');
  const choisis = [];
  for (const requete of CANDIDATS) {
    const f = await premierTmdb(cle, requete);
    if (!f) continue;
    const present = sql(`select (select count(*) from films where tmdb_id = ${f.tmdbId}) + (select count(*) from film_requests where tmdb_id = ${f.tmdbId})`).trim();
    if (present === '0') choisis.push({ ...f, requete });
    if (choisis.length === 2) return choisis;
  }
  throw new Error('pas deux films candidats absents du catalogue local : ajouter des titres à CANDIDATS');
}

/** Un second compte de test, connecté dans son propre contexte (session gardée hors dépôt, comme celle du visiteur). */
async function administrateur(browser) {
  const SESSION = path.join(__dirname, 'captures', 'session-admin.json');
  const reprise = fs.existsSync(SESSION);
  const ctx = await browser.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true, serviceWorkers: 'block', ...(reprise ? { storageState: SESSION } : {}) });
  const page = await ctx.newPage();
  page.setDefaultTimeout(20000);
  page.erreurs = [];
  page.on('pageerror', (e) => page.erreurs.push(String(e)));
  await page.goto(URL0, { waitUntil: 'load' });
  let compte = reprise ? await page.evaluate(async () => { const r = await fetch('/api/me', { credentials: 'include' }); return r.ok ? ((await r.json()).user || {}).username || null : null; }) : null;
  if (!compte) {
    compte = process.env.E2E_ADMIN || `e2eadm${Date.now() % 10000000}`;
    const statut = await page.evaluate(async ({ compte, mdp, creer }) => {
      const r = await fetch(creer ? '/api/auth/register' : '/api/auth/login', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: compte, password: mdp }) });
      return r.status;
    }, { compte, mdp: MOT_DE_PASSE, creer: !process.env.E2E_ADMIN });
    if (statut !== 200) throw new Error(`compte administrateur de test ${compte} : réponse ${statut} (E2E_ADMIN=<compte existant> si l'inscription est limitée)`);
    fs.mkdirSync(path.dirname(SESSION), { recursive: true });
    await ctx.storageState({ path: SESSION });
  }
  return { ctx, page, compte };
}

// ----- Parcours dans la borne -----

const pane = (page, titre) => page.locator('[class*="kSearchPane"]', { has: page.getByRole('heading', { name: titre, exact: true }) });

/** De la recherche du catalogue à « C'est noté », pour un film absent. */
async function commander(page, film) {
  // Depuis les rayons, ou depuis l'écran de commande précédent (son « Retour » ramène à la recherche).
  const commande = pane(page, 'Commander un film');
  if (await commande.count()) await commande.locator('button', { hasText: /^Retour$/ }).first().tap();
  else await page.locator('button', { hasText: /^Recherche$/ }).first().tap();
  const champ = page.locator('[class*="kSearchPane"] input[type="search"]').first();
  await champ.waitFor();
  await champ.fill(film.requete);
  const lien = page.locator('button', { hasText: /^Il n'y est pas \? Le commander$/ });
  await lien.first().waitFor({ timeout: 5000 }).catch(() => {});
  dit((await lien.count()) === 1, `recherche « ${film.requete} » : « Il n'y est pas ? Le commander » est proposé`);
  await lien.first().tap();

  await commande.waitFor({ timeout: 10000 }).catch(() => {});
  dit((await commande.count()) === 1, "l'écran « Commander un film » s'ouvre");
  dit((await commande.locator('input[type="search"]').inputValue().catch(() => '')) === film.requete, 'avec le texte déjà tapé');
  // TMDB réel : 400 ms d'attente après la frappe, puis la réponse.
  const ligne = commande.getByRole('listitem').filter({ has: page.locator('[class*="kSearchTitle"]', { hasText: exact(film.titre) }) }).first();
  const erreur = commande.getByText('La recherche ne répond pas. Réessayez dans un instant.');
  await Promise.race([ligne.waitFor({ timeout: 20000 }), erreur.waitFor({ timeout: 20000 })]).catch(() => {});
  if (await erreur.count()) throw new Error(`TMDB injoignable depuis la borne (« La recherche ne répond pas ») : test arrêté, rien n'est prouvé`);
  dit((await ligne.count()) === 1, `résultat TMDB « ${film.titre} »`);
  const bouton = ligne.locator('button');
  const libelle = (await bouton.allTextContents()).map((t) => t.trim());
  dit(libelle.length === 1 && libelle[0] === 'Commander', `son bouton est « Commander » (${libelle.join(', ')})`);
  await bouton.first().tap();

  const confirmation = page.getByRole('dialog', { name: `Commander « ${film.titre} » ?` });
  await confirmation.waitFor({ timeout: 5000 }).catch(() => {});
  dit((await confirmation.count()) === 1, 'la confirmation s\'ouvre');
  dit((await confirmation.getByText('La commande ne coûte aucun crédit.', { exact: false }).count()) === 1, 'elle dit que la commande ne coûte aucun crédit');
  const choix = (await confirmation.locator('button').allTextContents()).map((t) => t.trim());
  dit(choix.includes('Commander') && choix.includes('Annuler'), `boutons « Commander » et « Annuler » (${choix.join(', ')})`);
  await confirmation.locator('button', { hasText: /^Commander$/ }).first().tap();

  const note = page.getByRole('dialog', { name: "C'est noté" });
  await note.waitFor({ timeout: 10000 }).catch(() => {});
  dit((await note.count()) === 1, "« C'est noté »");
  dit((await note.getByText(`Vous serez prévenu ici, dans la borne, quand « ${film.titre} » sera arrivé.`).count()) === 1, 'avec le texte de la commande');
  await note.locator('button', { hasText: /^Fermer$/ }).first().tap().catch(() => {});
  await page.waitForTimeout(300);
  dit((await ligne.getByText('Déjà commandé par vous').count()) === 1, 'la ligne dit ensuite « Déjà commandé par vous »');
}

/** « Mon compte » ouvert : la ligne de « Mes commandes » de ce film, son état et sa raison éventuelle. */
async function mesCommandes(page) {
  await page.locator('button', { hasText: /^Compte/ }).first().tap();
  const compte = pane(page, 'Mon compte');
  await compte.waitFor({ timeout: 10000 });
  await compte.getByRole('heading', { name: 'Mes commandes' }).waitFor();
  await page.waitForTimeout(1500); // la liste est lue à l'ouverture
  return compte;
}
const ligneCommande = (compte, titre) => compte.getByRole('listitem').filter({ has: compte.page().locator('[class*="kSearchTitle"]', { hasText: exact(titre) }) });
async function fermerCompte(page) {
  await pane(page, 'Mon compte').locator('button', { hasText: /^Retour$/ }).first().tap();
  await page.waitForTimeout(300);
}

(async () => {
  // ----- Préconditions : réseau, TMDB, deux films absents -----
  let films;
  try {
    films = await choisirFilms();
  } catch (e) {
    console.error(`TMDB injoignable ou inutilisable : ${e.message}. Ce test exige le vrai TMDB ; il s'arrête sans rien prouver.`);
    process.exit(2);
  }
  const [A, B] = films;
  console.log(`Films : A « ${A.titre} » (TMDB ${A.tmdbId}, refusé) ; B « ${B.titre} » (TMDB ${B.tmdbId}, accepté puis disponible)`);
  const genresAvant = Number(sql('select coalesce(max(id), 0) from genres').trim());

  const browser = await lance();
  let admin = null, visiteurCompte = null;
  try {
    const v = await visiteur(browser);
    const page = v.page;
    visiteurCompte = v.compte;
    const user = `(select id from users where username = ${q(v.compte)})`;
    sql(`update notices set seen_at = CURRENT_TIMESTAMP where user_id = ${user} and seen_at is null`);
    const ouvertes = sql(`select count(*) from film_request_users u join film_requests r on r.id = u.request_id left join films f on f.tmdb_id = r.tmdb_id where u.user_id = ${user} and r.status != 'rejected' and coalesce(f.is_available, 0) = 0`).trim();
    dit(Number(ouvertes) <= 3, `le visiteur ${v.compte} a de la place sous la limite de 5 commandes (${ouvertes} ouverte(s))`);

    // ===== 1. Le visiteur commande A et B =====
    await commander(page, A);
    dit(sql(`select count(*) from film_requests r join film_request_users u on u.request_id = r.id where r.tmdb_id = ${A.tmdbId} and r.status = 'pending' and u.user_id = ${user}`).trim() === '1', `en base : commande « ${A.titre} » en attente, le visiteur en est le demandeur`);
    await commander(page, B);
    dit(sql(`select count(*) from film_requests r join film_request_users u on u.request_id = r.id where r.tmdb_id = ${B.tmdbId} and r.status = 'pending' and u.user_id = ${user}`).trim() === '1', `en base : commande « ${B.titre} » en attente`);

    let compte = await mesCommandes(page);
    for (const f of [A, B]) {
      const l = ligneCommande(compte, f.titre);
      dit((await l.count()) === 1 && (await l.getByText('En attente', { exact: true }).count()) === 1, `« Mon compte » → « Mes commandes » : « ${f.titre} » En attente`);
    }
    await fermerCompte(page);

    // ===== 2. L'administrateur refuse A =====
    admin = await administrateur(browser);
    const pa = admin.page;
    sql(`update users set is_admin = 1 where username = ${q(admin.compte)}`);
    await entre(pa);
    await pa.locator('button', { hasText: /^Compte/ }).first().tap();
    const compteAdmin = pane(pa, 'Mon compte');
    await compteAdmin.waitFor();
    const ligneAdmin = compteAdmin.locator('button', { hasText: /^Administration$/ });
    await ligneAdmin.first().waitFor({ timeout: 10000 }).catch(() => {});
    dit((await ligneAdmin.count()) === 1, `compte administrateur ${admin.compte} : la ligne « Administration » est dans « Mon compte »`);
    await ligneAdmin.first().tap();
    const adminPane = pane(pa, 'Administration');
    await adminPane.waitFor();
    const onglets = (await adminPane.getByRole('tab').allTextContents()).map((t) => t.trim());
    dit(onglets.join('|') === 'Tableau de bord|Demandes|Films|Ajouter', `onglets ${onglets.join(', ')}`);
    await adminPane.getByRole('tab', { name: 'Demandes' }).tap();
    const panneau = adminPane.getByRole('tabpanel', { name: 'Demandes' });
    const carte = (titre) => panneau.getByRole('listitem').filter({ has: pa.locator('[class*="kSearchTitle"]', { hasText: exact(titre) }) });
    const carteA = carte(A.titre);
    await carteA.first().waitFor({ timeout: 10000 }).catch(() => {});
    dit((await carteA.count()) === 1, `« Demandes » : la carte « ${A.titre} »`);
    dit((await carteA.getByText('1 demandeur', { exact: true }).count()) === 1 && (await carteA.getByText('En attente', { exact: true }).count()) === 1, '1 demandeur, En attente');

    await carteA.locator('button', { hasText: /^Refuser$/ }).first().tap();
    const raisonChamp = carteA.locator('textarea');
    await raisonChamp.waitFor({ timeout: 5000 }).catch(() => {});
    dit((await raisonChamp.count()) === 1, '« Refuser » ouvre le champ « Raison du refus »');
    await carteA.locator('button', { hasText: /^Confirmer le refus$/ }).first().tap();
    await pa.waitForTimeout(300);
    dit((await carteA.getByRole('alert').filter({ hasText: 'Écrivez la raison : elle est envoyée aux demandeurs.' }).count()) === 1, 'sans raison : « Écrivez la raison : elle est envoyée aux demandeurs. »');
    dit(sql(`select status from film_requests where tmdb_id = ${A.tmdbId}`).trim() === 'pending', 'sans raison : rien n\'est envoyé (toujours en attente en base)');

    const RAISON = 'Introuvable en version française pour le moment.';
    await raisonChamp.fill(RAISON);
    dit((await carteA.getByText(`${RAISON.length} / 300`).count()) === 1, `le compteur dit ${RAISON.length} / 300`);
    await carteA.locator('button', { hasText: /^Confirmer le refus$/ }).first().tap();
    const refuse = carteA.getByRole('status').filter({ hasText: 'Refusé. 1 demandeur prévenu dans la borne.' });
    await refuse.waitFor({ timeout: 10000 }).catch(() => {});
    dit((await refuse.count()) === 1, '« Refusé. 1 demandeur prévenu dans la borne. »');
    await pa.waitForTimeout(800);
    dit((await carteA.getByText('Refusée', { exact: true }).count()) === 1 && (await carteA.getByText(RAISON).count()) === 1, 'la carte dit « Refusée » avec la raison');
    dit((await carteA.locator('button', { hasText: /^(Accepter|Refuser)$/ }).count()) === 0, 'plus d\'« Accepter » ni de « Refuser »');
    dit(sql(`select status || '|' || admin_note from film_requests where tmdb_id = ${A.tmdbId}`).trim() === `rejected|${RAISON}`, 'en base : refusée avec la raison');

    // ===== 3. L'administrateur accepte B : film ajouté, téléchargement pas parti (Radarr factice) =====
    const carteB = carte(B.titre);
    dit((await carteB.count()) === 1, `« Demandes » : la carte « ${B.titre} »`);
    await carteB.locator('button', { hasText: /^Accepter$/ }).first().tap();
    const pasParti = carteB.getByRole('alert').filter({ hasText: /^Ajouté au catalogue, mais le téléchargement n'est pas parti : .+/ });
    await pasParti.waitFor({ timeout: 60000 }).catch(() => {});
    dit((await pasParti.count()) === 1, `« Accepter » : ${(await pasParti.count()) ? `« ${(await pasParti.first().textContent()).trim().slice(0, 140)} »` : 'pas de message « le téléchargement n\'est pas parti »'}`);
    const classe = (await pasParti.count()) ? await pasParti.first().getAttribute('class') : '';
    dit(/kAdminMsgErr/.test(classe || ''), 'ce message est en orange (échec), pas en vert');
    dit((await carteB.locator('button', { hasText: /^Relancer le téléchargement$/ }).count()) === 1, '« Relancer le téléchargement » est proposé');
    await pa.waitForTimeout(800);
    dit((await carteB.getByText('Ajoutée au catalogue', { exact: true }).count()) === 1, 'la carte dit « Ajoutée au catalogue »');
    const filmB = sql(`select id || '|' || is_available || '|' || coalesce(radarr_id, '') || '|' || coalesce(aisle, '') from films where tmdb_id = ${B.tmdbId}`).trim().split('|');
    dit(filmB.length === 4 && filmB[1] === '0' && filmB[2] === '', `en base : film ${filmB[0]} ajouté, invisible, sans téléchargement Radarr`);
    dit(sql(`select status from film_requests where tmdb_id = ${B.tmdbId}`).trim() === 'added', 'en base : commande « added »');
    const idB = filmB[0];

    // ===== 4. Le visiteur, à l'ouverture suivante : l'avis du refus, avec sa raison =====
    await entre(page);
    const avisRefus = page.getByRole('dialog', { name: `« ${A.titre} » ne viendra pas` });
    await avisRefus.waitFor({ timeout: 20000 }).catch(() => {});
    dit((await avisRefus.count()) === 1, `visiteur : l'avis « « ${A.titre} » ne viendra pas » à l'ouverture de la borne`);
    dit((await avisRefus.getByText(RAISON).count()) === 1, 'avec la raison de l\'administrateur');
    const boutonsRefus = (await avisRefus.locator('button').allTextContents()).map((t) => t.trim());
    dit(boutonsRefus.length === 1 && boutonsRefus[0] === 'Fermer', `un seul bouton, « Fermer » (${boutonsRefus.join(', ')})`);
    await avisRefus.locator('button', { hasText: /^Fermer$/ }).first().tap().catch(() => {});
    await page.waitForTimeout(500);
    compte = await mesCommandes(page);
    const lA = ligneCommande(compte, A.titre);
    dit((await lA.getByText('Refusée', { exact: true }).count()) === 1 && (await lA.getByText(RAISON).count()) === 1, `« Mes commandes » : « ${A.titre} » Refusée, avec la raison`);
    const lB = ligneCommande(compte, B.titre);
    dit((await lB.getByText('Acceptée, en préparation', { exact: true }).count()) === 1, `« Mes commandes » : « ${B.titre} » Acceptée, en préparation`);
    await fermerCompte(page);

    // ===== 5. B devient prêt puis visible : la route de disponibilité prévient le demandeur =====
    // Pas de Radarr ici : le film est rendu prêt en base (fichier transcodé factice, comme à la fin de processFilm).
    sql(`update films set file_path_vo_transcoded = 'e2e-commandes/vo.mp4', transcode_status = 'done', transcode_progress = 100, aisle = coalesce(aisle, 'classiques') where id = ${idB}`);
    const reponse = await pa.evaluate(async (id) => {
      const r = await fetch(`/api/admin/films/${id}/availability`, { method: 'PATCH', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ available: true }) });
      return r.status;
    }, Number(idB));
    dit(reponse === 200, `PATCH /api/admin/films/${idB}/availability { available: true } → ${reponse}`);
    const titreArrive = `« ${B.titre} » est arrivé au vidéoclub`;
    dit(sql(`select count(*) from notices where user_id = ${user} and kind = 'commande-dispo' and film_id = ${idB} and title = ${q(titreArrive)}`).trim() === '1', 'en base : un avis « est arrivé » pour le demandeur');
    dit(sql(`select count(*) from film_request_users u join film_requests r on r.id = u.request_id where r.tmdb_id = ${B.tmdbId} and u.notified_at is not null`).trim() === '1', 'en base : le demandeur est marqué prévenu');

    await entre(page);
    const avisArrive = page.getByRole('dialog', { name: titreArrive });
    await avisArrive.waitFor({ timeout: 20000 }).catch(() => {});
    dit((await avisArrive.count()) === 1, `visiteur : l'avis « ${titreArrive} »`);
    dit((await avisArrive.getByText('Votre commande vous attend dans les rayons.').count()) === 1, 'avec son texte');
    const boutonsArrive = (await avisArrive.locator('button').allTextContents()).map((t) => t.trim());
    dit(boutonsArrive.includes('Voir la fiche') && boutonsArrive.includes('Plus tard'), `boutons « Voir la fiche » et « Plus tard » (${boutonsArrive.join(', ')})`);
    await avisArrive.locator('button', { hasText: /^Voir la fiche$/ }).first().tap().catch(() => {});
    const fiche = page.locator('[data-testid="borne-fiche"]');
    await fiche.first().waitFor({ timeout: 15000 }).catch(() => {});
    dit((await fiche.count()) === 1, 'la fiche de la borne s\'ouvre');
    const texteFiche = (await fiche.count()) ? await fiche.first().innerText() : '';
    dit(texteFiche.toLowerCase().includes(B.titre.toLowerCase()), `c'est la fiche de « ${B.titre} » (film ${idB})`);

    // Le refus déjà vu ne revient pas, et aucune page n'a levé d'erreur.
    dit(sql(`select count(*) from notices where user_id = ${user} and seen_at is null`).trim() === '0', 'tous les avis du visiteur sont marqués vus');
    dit(page.erreurs.length === 0, `aucune erreur de page côté visiteur${page.erreurs.length ? ' : ' + page.erreurs.join(' | ') : ''}`);
    dit(pa.erreurs.length === 0, `aucune erreur de page côté administrateur${pa.erreurs.length ? ' : ' + pa.erreurs.join(' | ') : ''}`);
  } finally {
    await browser.close().catch(() => {});
    // ----- Ménage : tout ce que le test a écrit -----
    const ids = `${A.tmdbId}, ${B.tmdbId}`;
    const etapes = [
      `delete from notices where film_id in (select id from films where tmdb_id in (${ids})) or title in (${q(`« ${A.titre} » ne viendra pas`)}, ${q(`« ${B.titre} » est arrivé au vidéoclub`)})`,
      `delete from film_request_users where request_id in (select id from film_requests where tmdb_id in (${ids}))`,
      `delete from film_requests where tmdb_id in (${ids})`,
      `delete from film_genres where film_id in (select id from films where tmdb_id in (${ids}))`,
      `delete from films where tmdb_id in (${ids})`,
      `delete from genres where id > ${genresAvant} and id not in (select genre_id from film_genres)`,
      admin ? `update users set is_admin = 0 where username = ${q(admin.compte)}` : null,
    ].filter(Boolean);
    for (const e of etapes) { try { sql(e); } catch (err) { console.error(`ménage : ${e} → ${err.message}`); ko += 1; } }
    const reste = sql(`select (select count(*) from films where tmdb_id in (${ids})) + (select count(*) from film_requests where tmdb_id in (${ids})) + (select count(*) from film_request_users u where not exists (select 1 from film_requests r where r.id = u.request_id))`).trim();
    console.log(`Ménage : ${reste === '0' ? 'fait' : `INCOMPLET (${reste} ligne(s) restantes)`} ; visiteur ${visiteurCompte ?? '?'}, administrateur ${admin ? admin.compte : '?'} (is_admin remis à 0)`);
    if (reste !== '0') ko += 1;
  }
  console.log(`${ok} OK, ${ko} échec(s)`);
  process.exit(ko ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
