// Bout en bout — l'avis à l'arrivée dans la borne (spec 2026-11-30, § 4), une fois par événement.
//   E2E_URL=http://localhost:3004/ node tests/e2e/borne-avis.e2e.cjs     (vrai Chrome, base locale du worktree)
// Ce que ce test prouve : un essai créé côté serveur s'affiche à l'ouverture de la borne ; fermé, il ne revient pas à
// l'ouverture suivante ; le lien /?film=<id> ouvre la fiche du film et quitte l'adresse ; aucune erreur de page.
const { lance, visiteur, entre, sql } = require('./outils.cjs');

let ok = 0, ko = 0;
const dit = (bon, texte) => { if (bon) ok += 1; else ko += 1; console.log(`${bon ? 'OK   ' : 'ÉCHEC'} ${texte}`); };

(async () => {
  const browser = await lance();
  try {
    const { page } = await visiteur(browser);
    // La borne ouverte par `visiteur` lit ses avis une fois, un peu après son ouverture : on attend qu'elle l'ait fait,
    // sinon elle consommerait l'essai créé ci-dessous avant le rechargement.
    await page.waitForTimeout(5000);
    const essai = () => page.evaluate(async () => (await fetch('/api/me/notices/test', { method: 'POST', credentials: 'include' })).status);
    let statut = await essai();
    // Un essai par minute et par compte : une passe précédente vient peut-être d'en créer un.
    if (statut === 429) { await page.waitForTimeout(61000); statut = await essai(); }
    dit(statut === 200, `essai créé côté serveur (réponse ${statut})`);

    await entre(page);
    const titre = page.getByText("Notification d'essai");
    await titre.first().waitFor({ timeout: 15000 }).catch(() => {});
    dit((await titre.count()) > 0, "l'avis « Notification d'essai » est visible à l'ouverture");
    dit(await page.getByText("Cet avis ne s'affiche qu'une fois.", { exact: false }).count() > 0, "le texte de l'essai est celui de la brève");
    dit((await page.locator('[class*="kNotice"] button').count()) === 1, "l'essai n'a qu'un bouton");

    await page.locator('[class*="kNotice"] button', { hasText: /^Fermer$/ }).first().tap();
    await page.waitForTimeout(500);
    dit((await titre.count()) === 0, "« Fermer » ferme l'avis");

    await entre(page);
    await page.waitForTimeout(3000);
    dit((await titre.count()) === 0, "à l'ouverture suivante, aucun avis (vu une fois)");

    const film = sql('select id from films where is_available = 1 limit 1').trim();
    await page.goto(new URL(`/?film=${film}`, page.url()).toString(), { waitUntil: 'load' });
    await page.waitForSelector('[class*="KioskView_ks__"], button[aria-label="Ouvrir la borne de location"]', { state: 'attached' });
    await page.waitForTimeout(1500);
    if (!(await page.locator('[class*="KioskView_ks__"]').count())) await page.locator('button[aria-label="Ouvrir la borne de location"]').first().tap();
    await page.waitForSelector('[class*="KioskView_ks__"]');
    await page.waitForTimeout(1500);
    const accueil = page.locator('[data-testid="borne-accueil"] button').first();
    if (await accueil.count()) await accueil.tap();
    await page.waitForTimeout(3000);
    dit(!page.url().includes('film='), "l'adresse ne contient plus film=");
    const titreFilm = sql(`select title from films where id = ${film}`).trim();
    const affiche = await page.evaluate(() => document.querySelector('[class*="KioskView_ks__"]').innerText);
    dit(affiche.includes(titreFilm), `la fiche du film ${film} (« ${titreFilm} ») est ouverte`);
    dit(page.erreurs.length === 0, `aucune erreur de page${page.erreurs.length ? ' : ' + page.erreurs.join(' | ') : ''}`);
  } finally {
    await browser.close();
  }
  console.log(`${ok} OK, ${ko} échec(s)`);
  process.exit(ko ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
