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
    // Lien profond : la borne doit être montée SANS appui sur « Ouvrir la borne de location » (passer l'accueil reste permis).
    const borneMontee = () => page.waitForSelector('[class*="KioskView_ks__"]', { state: 'attached', timeout: 20000 }).then(() => true, () => false);
    await page.goto(new URL(`/?film=${film}`, page.url()).toString(), { waitUntil: 'load' });
    dit(await borneMontee(), "/?film=<id> : la borne est montée sans appui sur « Ouvrir la borne de location »");
    // L'accueil est passé pour ce lien (décision du 30/11) : on le surveille dès le montage, sans jamais appuyer dessus.
    let accueilVu = false;
    const guette = setInterval(() => { page.locator('[data-testid="borne-accueil"]').count().then((n) => { if (n) accueilVu = true; }, () => {}); }, 100);
    await page.waitForTimeout(1500);
    await page.waitForSelector('[data-testid="borne-fiche"]', { timeout: 15000 }).catch(() => {});
    clearInterval(guette);
    dit(!accueilVu, "/?film=<id> : l'écran d'accueil n'apparaît jamais, la fiche s'ouvre sans appui");
    dit(!page.url().includes('film='), "l'adresse ne contient plus film=");
    const titreFilm = sql(`select title from films where id = ${film}`).trim();
    const fiche = page.locator('[data-testid="borne-fiche"]');
    dit((await fiche.count()) === 1, 'la fiche de la borne (borne-fiche) est ouverte');
    const texteFiche = (await fiche.count()) ? await fiche.first().innerText() : '';
    dit(texteFiche.toLowerCase().includes(titreFilm.toLowerCase()), `la fiche du film ${film} contient son titre (« ${titreFilm} »)`);

    // Lien /?borne (notification sans film, l'essai) : la borne, sans appui, sans fiche, et l'adresse nettoyée.
    await page.goto(new URL('/?borne', page.url()).toString(), { waitUntil: 'load' });
    dit(await borneMontee(), "/?borne : la borne est montée sans appui sur « Ouvrir la borne de location »");
    let accueilBorne = false;
    const guetteBorne = setInterval(() => { page.locator('[data-testid="borne-accueil"]').count().then((n) => { if (n) accueilBorne = true; }, () => {}); }, 100);
    await page.waitForTimeout(2500);
    clearInterval(guetteBorne);
    dit(!accueilBorne, "/?borne : l'écran d'accueil n'apparaît jamais");
    dit(!page.url().includes('borne'), "l'adresse ne contient plus borne");
    dit((await page.locator('[data-testid="borne-fiche"]').count()) === 0, "/?borne n'ouvre aucune fiche");
    // Une ouverture normale garde l'accueil (entre() le passe d'un appui) : la borne rechargée sans lien le montre.
    await page.goto(new URL('/', page.url()).toString(), { waitUntil: 'load' });
    await page.waitForSelector('button[aria-label="Ouvrir la borne de location"], [class*="KioskView_ks__"]', { state: 'attached' });
    await page.waitForTimeout(1500);
    if (!(await page.locator('[class*="KioskView_ks__"]').count())) await page.locator('button[aria-label="Ouvrir la borne de location"]').first().tap();
    await page.waitForSelector('[data-testid="borne-accueil"]', { timeout: 15000 }).catch(() => {});
    dit((await page.locator('[data-testid="borne-accueil"]').count()) === 1, "ouverture normale : l'écran d'accueil est affiché");
    dit(page.erreurs.length === 0, `aucune erreur de page${page.erreurs.length ? ' : ' + page.erreurs.join(' | ') : ''}`);
  } finally {
    await browser.close();
  }
  console.log(`${ok} OK, ${ko} échec(s)`);
  process.exit(ko ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
