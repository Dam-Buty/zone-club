// Bout en bout — l'avis à l'arrivée dans la borne (spec 2026-11-30, § 4), une fois par événement.
//   E2E_URL=http://localhost:3004/ node tests/e2e/borne-avis.e2e.cjs     (vrai Chrome, base locale du worktree)
// Ce que ce test prouve : un avis rangé sur notre serveur (table notices, écrit ici directement en base) s'affiche à
// l'ouverture de la borne ; « Voir la fiche » ouvre la fiche de ce film ; l'avis est marqué vu et ne revient pas à
// l'ouverture suivante ; un avis dont le film n'est pas au catalogue n'a que « Fermer » ; aucune erreur de page.
// Aucune notification ne passe par un service tiers (décision du 30/11/2026) : il n'y a rien d'autre à tester.
const { lance, visiteur, entre, sql, URL0 } = require('./outils.cjs');

let ok = 0, ko = 0;
const dit = (bon, texte) => { if (bon) ok += 1; else ko += 1; console.log(`${bon ? 'OK   ' : 'ÉCHEC'} ${texte}`); };
const q = (texte) => `'${String(texte).replace(/'/g, "''")}'`; // littéral SQL
// Les libellés des boutons sont lus par textContent : la borne les affiche en capitales (CSS), innerText les rendrait ainsi.

(async () => {
  const browser = await lance();
  try {
    const { page, compte } = await visiteur(browser);
    const user = `(select id from users where username = ${q(compte)})`;
    // Les avis des passes précédentes ne doivent pas s'intercaler.
    sql(`update notices set seen_at = CURRENT_TIMESTAMP where user_id = ${user} and seen_at is null`);
    // La borne ouverte par visiteur() lit ses avis quand elle se pose au repos, un instant plus tard qui varie : un avis
    // rangé avant cette lecture était montré (et marqué vu) par cette page-là, que entre() recharge aussitôt — l'avis
    // était perdu pour le test (vu le 30/11 : lu et marqué vu avant même le rechargement, deux passes de suite). On
    // quitte donc le site avant de ranger l'avis : seule l'ouverture suivante le lit.
    await page.goto('about:blank');

    // ----- Un film au catalogue : « Voir la fiche » / « Plus tard », puis la fiche de ce film -----
    const [filmId, titreFilm] = sql('select id, title from films where is_available = 1 order by id limit 1').trim().split('|');
    const titre = `${titreFilm} est arrivé`;
    const corps = 'Le film que vous avez commandé vous attend à la borne.';
    sql(`insert into notices (user_id, kind, film_id, title, body) values (${user}, 'commande-dispo', ${filmId}, ${q(titre)}, ${q(corps)})`);
    const idAvis = sql(`select max(id) from notices where user_id = ${user}`).trim();

    await page.goto(URL0, { waitUntil: 'load' });
    await entre(page);
    const avis = page.getByRole('dialog', { name: titre });
    await avis.waitFor({ timeout: 20000 }).catch(() => {});
    dit((await avis.count()) === 1, `l'avis « ${titre} » est visible à l'ouverture de la borne`);
    dit((await avis.getByText(corps).count()) === 1, 'son texte est celui du serveur');
    const boutons = (await avis.locator('button').allTextContents()).map((t) => t.trim());
    dit(boutons.includes('Voir la fiche') && boutons.includes('Plus tard') && boutons.length === 2, `boutons « Voir la fiche » et « Plus tard » (${boutons.join(', ')})`);
    await page.waitForTimeout(500);
    dit(sql(`select seen_at is not null from notices where id = ${idAvis}`).trim() === '1', "l'avis est marqué vu dès l'affichage");

    await avis.locator('button', { hasText: /^Voir la fiche$/ }).first().tap().catch(() => {});
    const fiche = page.locator('[data-testid="borne-fiche"]');
    await fiche.first().waitFor({ timeout: 15000 }).catch(() => {});
    dit((await avis.count()) === 0, "« Voir la fiche » ferme l'avis");
    dit((await fiche.count()) === 1, 'la fiche de la borne est ouverte');
    const texteFiche = (await fiche.count()) ? await fiche.first().innerText() : '';
    dit(texteFiche.toLowerCase().includes(titreFilm.toLowerCase()), `c'est la fiche du film ${filmId} (« ${titreFilm} »)`);

    // ----- Ouverture suivante : plus rien -----
    await entre(page);
    await page.waitForTimeout(5000);
    dit((await page.getByRole('dialog', { name: titre }).count()) === 0, "à l'ouverture suivante, l'avis ne revient pas (vu une fois)");

    // ----- Un film hors catalogue : « Fermer » seulement -----
    const absent = sql('select id from films where is_available = 0 order by id limit 1').trim();
    const catalogue = await page.evaluate(async () => {
      const r = await fetch('/api/films', { credentials: 'include' });
      const j = await r.json();
      return (Array.isArray(j) ? j : j.films || []).map((f) => f.id);
    });
    dit(absent !== '' && catalogue.length > 0 && !catalogue.includes(Number(absent)), `le film ${absent} n'est pas au catalogue (précondition)`);
    const titre2 = 'Votre commande a été refusée';
    sql(`insert into notices (user_id, kind, film_id, title, body) values (${user}, 'commande-refusee', ${absent || 'NULL'}, ${q(titre2)}, ${q('Ce film ne sera pas au catalogue.')})`);
    await entre(page);
    const avis2 = page.getByRole('dialog', { name: titre2 });
    await avis2.waitFor({ timeout: 20000 }).catch(() => {});
    dit((await avis2.count()) === 1, `l'avis « ${titre2} » est visible`);
    const boutons2 = (await avis2.locator('button').allTextContents()).map((t) => t.trim());
    dit(boutons2.length === 1 && boutons2[0] === 'Fermer', `un seul bouton, « Fermer » (${boutons2.join(', ')})`);
    await avis2.locator('button', { hasText: /^Fermer$/ }).first().tap().catch(() => {});
    await page.waitForTimeout(500);
    dit((await avis2.count()) === 0, "« Fermer » ferme l'avis");
    dit((await page.locator('[data-testid="borne-fiche"]').count()) === 0, "aucune fiche n'est ouverte");

    dit(page.erreurs.length === 0, `aucune erreur de page${page.erreurs.length ? ' : ' + page.erreurs.join(' | ') : ''}`);
  } finally {
    await browser.close();
  }
  console.log(`${ok} OK, ${ko} échec(s)`);
  process.exit(ko ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
