// Bout en bout — à court de crédits à la borne : le panneau « Crédits insuffisants », le Hess Quizz en parties de 4
// questions et le coup de pouce de Michel (spec 2026-12-11-borne-quiz-credits-design, §§ 5.2, 7.4, 7.6, 8, 14 ; tâche 8
// du chantier des parties).
//   E2E_URL=http://localhost:3004/ node tests/e2e/borne-quiz.e2e.cjs     (vrai Chrome, base locale du worktree)
//   E2E_CAPTURES=<dossier> : où écrire les captures et mesures.txt (défaut : tests/e2e/captures/quiz-v2, hors dépôt)
// Deux comptes de test : A (le visiteur de outils.cjs) et B (sa propre session, gardée hors dépôt). Deux passes, au
// téléphone (412 × 915) puis au PC (1440 × 900) ; chaque scène est numérotée, et sa capture porte son numéro :
//   1. panneau : « jusqu'à 3 crédits en 4 questions », « encore N parties cette semaine », « Jouer » ;
//   2. question 1 (« question 1 sur 4 », la question ne répète pas le titre du film) ;
//   3. bonne réponse (solde toujours 0, « Question suivante ») ;
//   4. question d'image (détail recadré, 640 px) ; 5. mauvaise réponse, image entière (960 px) ;
//   6. « Fermer » en pleine partie : « partie en cours : question N sur 4 » + « Reprendre », qui reprend à la question N ;
//   7. fin de partie : « 3 sur 4 : +2 crédits », « Prochaine partie demain · … », « Louer « X » », solde à jour ;
//   8. une partie déjà jouée : « Vous avez joué aujourd'hui. Revenez demain. » ;
//   7b. une partie qui se termine sur une question d'image (la 4ᵉ, doctorée en base) : la fin reste à l'écran ;
//   9. coup de pouce de Michel, puis la location qui suit ; 11. panneau sans rien à offrir ;
//   10. « Mon compte » : la ligne du quiz, la question précédente (une vraie question « réalisateur », avec sa première
//       ligne), la partie de la veille (10b : la partie de la veille qui PAIE — le solde affiché) ;
//   12. « Fermer » depuis « Mon compte » pendant la première lecture : aucune partie créée ;
//   13. (téléphone) « Fermer » pendant « Un instant… » : la question posée dans le dos revient avec son résultat.
// Après chaque réponse, la ligne de la réponse (et, en fin de partie, celles du résultat de la partie) est DANS le
// rectangle visible de la zone qui défile, pas seulement présente ; et la page autour n'a pas défilé.
// Et, au téléphone seulement : ce que reçoit l'appareil (ni indice ni chemin d'image), la route d'image (640 puis 960 px),
// l'image refusée à un autre compte, le coup de pouce refusé une seconde fois.
// Ménage dans le finally, même en échec : questions, parties et dons des deux comptes, la location insérée, les soldes d'avant.
const { execFileSync } = require('child_process');
const { lance, visiteur, URL0, fs, path, RACINE } = require('./outils.cjs');

// Le `sql` de outils.cjs, avec 5 s d'attente quand le serveur tient la base : sans elle, une écriture qui tombe pendant
// celle du serveur échoue aussitôt (« database is locked », vu le 13/12/2026 au milieu de la scène 5).
const sql = (requete) => execFileSync('sqlite3', ['-cmd', '.timeout 5000', path.join(RACINE, 'zone.db'), requete], { encoding: 'utf8' });

let ok = 0, ko = 0;
let appareilCourant = '';
const dit = (bon, texte) => { if (bon) ok += 1; else ko += 1; console.log(`${bon ? 'OK   ' : 'ÉCHEC'} [${appareilCourant}] ${texte}`); };
const q = (texte) => `'${String(texte).replace(/'/g, "''")}'`; // littéral SQL
// Les libellés des boutons sont lus par textContent : la borne les affiche en capitales (CSS), innerText les rendrait ainsi.
const exact = (texte) => new RegExp(`^${texte.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`);
const MOT_DE_PASSE = 'Verif-2026-borne';
const SESSION_A = path.join(__dirname, 'captures', 'session.json');
const SESSION_B = path.join(__dirname, 'captures', 'session-quiz-b.json');
const OUT = process.env.E2E_CAPTURES || path.join(__dirname, 'captures', 'quiz-v2');
const journal = [];

/** Un contexte de navigateur : téléphone (tactile) ou PC (souris), la session d'un compte de test reprise. */
async function contexte(browser, appareil, session) {
  const opts = appareil === 'telephone'
    ? { viewport: { width: 412, height: 915 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true }
    : { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 };
  const ctx = await browser.newContext({ ...opts, serviceWorkers: 'block', timezoneId: 'Europe/Paris', ...(session ? { storageState: session } : {}) });
  const page = await ctx.newPage();
  page.setDefaultTimeout(20000);
  page.appareil = appareil;
  page.erreurs = [];
  page.on('pageerror', (e) => page.erreurs.push(String(e)));
  await page.goto(URL0, { waitUntil: 'load' });
  return { ctx, page };
}
const appui = (page, loc) => (page.appareil === 'telephone' ? loc.tap() : loc.click());

/** Le compte B : sa session est reprise d'une passe à l'autre ; sinon il est inscrit (limité à 3 par quart d'heure). */
async function compteB(browser) {
  const reprise = fs.existsSync(SESSION_B);
  const { ctx, page } = await contexte(browser, 'telephone', reprise ? SESSION_B : null);
  let compte = reprise ? await page.evaluate(async () => { const r = await fetch('/api/me', { credentials: 'include' }); return r.ok ? ((await r.json()).user || {}).username || null : null; }) : null;
  if (!compte) {
    // « e2e<nombre> » : le motif des comptes de test que outils.cjs reconnaît.
    compte = `e2e${(Date.now() + 98) % 10000000}`;
    const statut = await page.evaluate(async ({ compte, mdp }) => {
      const r = await fetch('/api/auth/register', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: compte, password: mdp }) });
      return r.status;
    }, { compte, mdp: MOT_DE_PASSE });
    if (statut !== 200) throw new Error(`compte de test B (${compte}) : inscription → ${statut} (limitée à 3 par quart d'heure : réessayer plus tard)`);
    fs.mkdirSync(path.dirname(SESSION_B), { recursive: true });
    await ctx.storageState({ path: SESSION_B });
  }
  await ctx.close();
  return compte;
}

/** Un appel d'API depuis la page du compte (cookie de session) : [statut, corps]. */
const api = (page, methode, url, corps = null) => page.evaluate(async ({ methode, url, corps }) => {
  const r = await fetch(url, { method: methode, credentials: 'include', headers: { 'Content-Type': 'application/json' }, ...(corps === null ? {} : { body: JSON.stringify(corps) }) });
  return [r.status, await r.json().catch(() => null)];
}, { methode, url, corps });

/** Une image servie par une route : statut, type, cache, taille, et le début des octets (pour lire la largeur du JPEG). */
const image = (page, url) => page.evaluate(async (url) => {
  const r = await fetch(url, { credentials: 'include' });
  const b = new Uint8Array(await r.arrayBuffer());
  return { statut: r.status, type: r.headers.get('content-type'), cache: r.headers.get('cache-control'), octets: b.byteLength, debut: Array.from(b.slice(0, 4096)) };
}, url);

/** La largeur d'un JPEG, lue dans son en-tête SOF (null si introuvable). */
function largeurJpeg(octets) {
  const b = Buffer.from(octets);
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) return null;
    const m = b[i + 1];
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return b.readUInt16BE(i + 7);
    i += 2 + b.readUInt16BE(i + 2);
  }
  return null;
}

/** Toutes les clés d'une valeur JSON, à toute profondeur. */
const cles = (v, out = new Set()) => {
  if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { out.add(k); cles(x, out); }
  return out;
};

// ----- Parcours dans la borne -----

const fiche = (page) => page.locator('[data-testid="borne-fiche"]');
const bouton = (page) => fiche(page).locator('button[class*="kLouer"]').first();
const panneau = (page) => page.locator('[data-testid="borne-aide-credits"]');
const ecranQuiz = (page) => page.locator('[data-testid="borne-quiz"]');
const ligneCompte = (page) => page.locator('[data-testid="borne-quiz-ligne"]');
const soldeAffiche = (page) => page.locator('[class*="kNavCredits"]').first().textContent().then((t) => t.trim()).catch(() => '?');

/** Ferme l'avis d'arrivée (« Vous avez fini … ? ») s'il s'ouvre : « Plus tard ». */
async function fermeAvis(page) {
  const fin = Date.now() + 3000;
  while (Date.now() < fin) {
    const plusTard = page.locator('[role="dialog"] button', { hasText: /^Plus tard$/ });
    if (await plusTard.count()) { await appui(page, plusTard.first()); await page.waitForTimeout(400); return true; }
    await page.waitForTimeout(200);
  }
  return false;
}

/** (Re)charge le site et entre dans la borne par la devanture, puis ouvre le catalogue depuis l'écran d'accueil. */
async function entre(page) {
  await page.reload({ waitUntil: 'load' });
  // Le site se souvient de la scène : rechargé depuis la borne, il y revient sans passer par la devanture.
  await page.waitForSelector('button[aria-label="Ouvrir la borne de location"], [class*="KioskView_ks__"]', { state: 'attached' });
  await page.waitForTimeout(1500);
  if (!(await page.locator('[class*="KioskView_ks__"]').count())) await appui(page, page.locator('button[aria-label="Ouvrir la borne de location"]').first());
  await page.waitForSelector('[class*="KioskView_ks__"]');
  await page.waitForTimeout(page.appareil === 'pc' ? 4500 : 1500);
  await appui(page, page.locator('[data-testid="borne-accueil"] button').first());
  await page.waitForSelector('[data-testid="borne-accueil"]', { state: 'detached' });
  await fermeAvis(page);
}

/** Recherche du titre → le film dans son rayon → sa fiche. */
async function ouvreFiche(page, titre) {
  await appui(page, page.locator('button', { hasText: /^Recherche$/ }).first());
  const champ = page.locator('[class*="kSearchPane"] input[type="search"]').first();
  await champ.waitFor();
  await champ.fill(titre);
  const resultat = page.locator('[class*="kSearchPane"] [role="listitem"]').filter({ has: page.locator('[class*="kSearchTitle"]', { hasText: exact(titre) }) }).first();
  await resultat.waitFor({ timeout: 10000 });
  await appui(page, resultat);
  const jaquette = page.locator(`button[aria-label=${JSON.stringify(`Fiche détaillée de ${titre}`)}]`).first();
  await jaquette.waitFor({ timeout: 10000 });
  await appui(page, jaquette);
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

/** Le texte d'un élément une fois qu'il contient `attendu` (ou au bout de `ms`). */
async function texteApres(loc, attendu, ms = 10000) {
  const fin = Date.now() + ms;
  let t = await loc.textContent().catch(() => '');
  while (!(t || '').includes(attendu) && Date.now() < fin) {
    await loc.page().waitForTimeout(150);
    t = await loc.textContent().catch(() => '');
  }
  return t || '';
}

/** « LOUER » sur la fiche ouverte, à court de crédits : le panneau « Crédits insuffisants » s'ouvre. */
async function louerSansCredit(page, nom) {
  const libelle = await boutonApres(page, 'Louer');
  dit(libelle.startsWith('Louer'), `${nom} : le bouton de la fiche dit « Louer » (${libelle.replace(/\s+/g, ' ')})`);
  await appui(page, bouton(page));
  await panneau(page).waitFor({ timeout: 10000 }).catch(() => {});
  dit((await panneau(page).count()) === 1 && (await panneau(page).isVisible()), `${nom} : « LOUER » ouvre le panneau « Crédits insuffisants »`);
}

/** Borne rechargée → fiche du film à louer → « LOUER » → le panneau, une fois `attendu` affiché (lecture de l'état finie). */
async function ouvrePanneau(page, titre, nom, attendu) {
  await entre(page);
  await ouvreFiche(page, titre);
  await louerSansCredit(page, nom);
  const texte = await texteApres(panneau(page), attendu);
  await page.waitForTimeout(400);
  return texte;
}

/** La confirmation de la location (« Confirmer la location »), puis « Annuler » : rien n'est loué. */
async function confirmationPuisAnnuler(page, nom) {
  const conf = page.getByRole('dialog', { name: 'Confirmer la location' });
  await conf.waitFor({ timeout: 10000 }).catch(() => {});
  dit((await conf.count()) === 1, `${nom} : la borne enchaîne sur « Confirmer la location »`);
  if (await conf.count()) {
    await page.waitForTimeout(400);
    await appui(page, conf.locator('button', { hasText: /^Annuler$/ }).first());
    await page.waitForTimeout(300);
  }
}

/** « Jouer » (ou « Reprendre ») dans le panneau, une fois la lecture de l'état finie ; l'écran du quiz avec ses quatre réponses. */
async function jouer(page, libelle = 'Jouer') {
  const b = panneau(page).locator('button', { hasText: exact(libelle) }).first();
  const fin = Date.now() + 5000;
  while ((await b.getAttribute('aria-busy').catch(() => null)) !== 'false' && Date.now() < fin) await page.waitForTimeout(100);
  await appui(page, b);
  await ecranQuiz(page).waitFor({ timeout: 10000 }).catch(() => {});
  return attendChoix(page);
}

async function attendChoix(page) {
  const choix = ecranQuiz(page).locator('button[data-testid="borne-quiz-choix"]');
  const fin = Date.now() + 10000;
  while ((await choix.count()) < 4 && Date.now() < fin) await page.waitForTimeout(100);
  return choix;
}

/** La question ouverte de ce compte, lue en base (la borne n'a jamais la bonne réponse : le test, si). */
const ouverte = (id) => {
  const t = sql(`select json_object('id', id, 'kind', kind, 'answer', answer_index, 'prompt', prompt, 'intro', intro, 'choices', json(choices), 'position', position, 'game', game_id, 'film', film_id) from quiz_questions where user_id = ${id} and outcome is null`).trim();
  return t ? JSON.parse(t) : null;
};

/** L'en-tête « question N sur 4 » de l'écran du quiz, une fois qu'il dit `attendu` (ou au bout de 10 s). */
const enTete = (page, attendu) => texteApres(ecranQuiz(page).locator('[class*="kQuizProgress"]'), attendu).then((t) => t.trim());

/** Mesures de l'écran courant : boutons visibles sous 48 px, textes coupés, défilement, contenu hors cadre, compte à rebours. */
const mesures = (page, selecteur) => page.evaluate((selecteur) => {
  const racine = document.querySelector(selecteur);
  if (!racine) return { absent: selecteur };
  const ks = document.querySelector('[class*="KioskView_ks__"]');
  // L'écran de la borne peut être mis à l'échelle (décor du PC) : la règle des 48 px vaut en pixels CSS de la borne.
  const echelle = ks ? ks.getBoundingClientRect().width / ks.offsetWidth : 1;
  const petits = [];
  for (const b of racine.querySelectorAll('button')) {
    const r = b.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    const h = b.offsetHeight, w = b.offsetWidth;
    if (h < 48 || w < 48) petits.push(`« ${b.textContent.trim().slice(0, 40)} » ${w}×${h}`);
  }
  const coupes = [];
  for (const e of racine.querySelectorAll('*')) {
    if (e.children.length === 0 && e.textContent.trim() && (e.scrollWidth > e.clientWidth + 1) && getComputedStyle(e).overflow !== 'visible') coupes.push(e.textContent.trim().slice(0, 50));
  }
  const defile = [...racine.querySelectorAll('*'), racine].filter((e) => e.scrollHeight > e.clientHeight + 2 && /(auto|scroll)/.test(getComputedStyle(e).overflowY)).map((e) => `${e.className.split(' ')[0]} ${e.clientHeight}/${e.scrollHeight}`);
  const minuterie = racine.querySelector('[role="timer"]');
  const r = racine.getBoundingClientRect();
  // Hors cadre : un bouton, une phrase ou une image qui dépasse de la fenêtre, ou — pour le contenu d'une zone qui défile —
  // du cadre de cette zone sans qu'elle ne le dise (le triangle `data-more` signale ce qui reste en dessous).
  const horsEcran = [...racine.querySelectorAll('button, p, h2, h3, img')].filter((e) => { const b = e.getBoundingClientRect(); return b.height > 0 && (b.bottom > window.innerHeight + 1 || b.right > window.innerWidth + 1); }).map((e) => (e.textContent || e.getAttribute('alt') || e.tagName).trim().slice(0, 40));
  const cadreDefile = racine.querySelector('[class*="kScrollFrame"]');
  const ligne = racine.closest('[data-testid="borne-quiz-ligne"]') || racine.querySelector('[data-testid="borne-quiz-ligne"]');
  const debord = ligne ? [...ligne.querySelectorAll('button')].some((b) => { const lb = ligne.getBoundingClientRect(), bb = b.getBoundingClientRect(); return bb.right > lb.right + 0.5 || bb.left < lb.left - 0.5; }) : null;
  return { echelle: Math.round(echelle * 1000) / 1000, cadre: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)], petits, coupes, defile, horsEcran, minuterie: minuterie ? minuterie.textContent : null,
    triangle: cadreDefile ? cadreDefile.dataset.more ?? 'absent' : null, boutonHorsDeLaLigne: debord };
}, selecteur);

/** Une capture de la scène (`<appareil>-<nom>.png`), ses mesures au journal, et les règles de la borne tenues à l'écran. */
async function capture(page, nom, selecteur) {
  const f = path.join(OUT, `${page.appareil}-${nom}.png`);
  await page.screenshot({ path: f });
  const m = await mesures(page, selecteur);
  const ligne = `${path.basename(f)} : ${JSON.stringify(m)}`;
  journal.push(ligne);
  console.log(ligne);
  if (m.absent) { dit(false, `${nom} : l'élément mesuré (${m.absent}) est absent`); return f; }
  dit(m.petits.length === 0, `${nom} : aucun bouton sous 48 px${m.petits.length ? ' — ' + m.petits.join(', ') : ''}`);
  dit(m.coupes.length === 0, `${nom} : aucun texte coupé${m.coupes.length ? ' — ' + m.coupes.join(' | ') : ''}`);
  dit(m.horsEcran.length === 0, `${nom} : rien hors cadre${m.horsEcran.length ? ' — ' + m.horsEcran.join(' | ') : ''}`);
  // Une espace ordinaire devant « ? », « ! » ou « : » : l'insécable manque (les textes de la borne portent U+00A0).
  const texte = await page.locator(selecteur).first().textContent();
  dit(!/ [?!:]/.test(texte), `${nom} : insécable avant « ? », « ! » et « : »`);
  return f;
}

/** Remet un compte au départ : ni partie ni question ni don, aucun avis qui viendrait couvrir la borne. */
const remet = (id) => {
  sql(`delete from quiz_questions where user_id = ${id}`);
  sql(`delete from quiz_games where user_id = ${id}`);
  sql(`delete from credit_gifts where user_id = ${id}`);
  sql(`update notices set seen_at = CURRENT_TIMESTAMP where user_id = ${id} and seen_at is null`);
};

/**
 * Une partie de la veille posée par sqlite3 (jour et début d'hier) : chaque question { outcome | null }, la dernière
 * pouvant rester ouverte. Toutes posent `question`, une vraie question composée par le code du serveur, avec la première
 * ligne que le serveur écrit (lib/quiz.ts : « Vous avez regardé « X ». »).
 */
function partieDHier(userId, filmId, titre, resultats, D, question) {
  const hier = Date.now() - 24 * 3600 * 1000;
  const jour = D.parisDay(hier);
  const fauxIndex = question.answerIndex === 0 ? 1 : 0;
  const idPartie = sql(`insert into quiz_games (user_id, day, week, started_at_ms) values (${userId}, ${q(jour)}, ${q(D.parisWeek(hier))}, ${hier}); select last_insert_rowid();`).trim();
  resultats.forEach((outcome, i) => {
    const t = hier + i * 60_000;
    sql(`insert into quiz_questions (user_id, film_id, kind, prompt, intro, choices, answer_index, day, asked_at_ms, deadline_ms, answered_at_ms, chosen_index, outcome, game_id, position)
      values (${userId}, ${filmId}, ${q(question.kind)}, ${q(question.prompt)}, ${q(`Vous avez regardé « ${titre} ».`)}, ${q(JSON.stringify(question.choices))}, ${question.answerIndex},
        ${q(jour)}, ${t}, ${t + 20_000}, ${outcome ? t + 5_000 : 'NULL'}, ${outcome === 'juste' ? question.answerIndex : outcome === 'faux' ? fauxIndex : 'NULL'}, ${outcome ? q(outcome) : 'NULL'}, ${idPartie}, ${i + 1})`);
  });
  return idPartie;
}

/** Un chemin d'image TMDB relatif, pour doctorer une question ouverte en question d'image. */
const doctoreImage = (questionId, I) => {
  const maintenant = Date.now();
  const titres = sql(`select title from films where id != ${I.id} and is_available = 1 order by id limit 3`).trim().split('\n');
  // Échéance lointaine : la borne compte 20 s depuis chaque lecture, le temps du rechargement ne la fait pas expirer.
  sql(`update quiz_questions set kind = 'image', prompt = 'De quel film est cette image\u00a0?', intro = NULL, choices = ${q(JSON.stringify([I.titre, ...titres]))}, answer_index = 0,
    image_path = ${q(I.chemin)}, crop = '{"x":0.3,"y":0.25,"w":0.45,"h":0.45}', deadline_ms = ${maintenant + 600_000} where id = ${questionId}`);
  return [I.titre, ...titres];
};

/** Les noms d'une colonne `directors` (chaînes ou objets { name }), comme `directorNames` de lib/quiz.ts. */
function nomsRealisateurs(texte) {
  try {
    const v = JSON.parse(texte || '[]');
    return Array.isArray(v) ? v.map((d) => (typeof d === 'string' ? d : d && d.name)).filter((n) => typeof n === 'string' && n.trim() !== '') : [];
  } catch {
    return [];
  }
}

/**
 * Les lignes `textes` de l'écran du quiz sont-elles DANS le rectangle visible de sa zone qui défile (pas seulement
 * présentes) ? Et la page autour (la fenêtre, tous les ancêtres de la zone) n'a-t-elle pas défilé ?
 */
async function dansLaZone(page, textes, nom) {
  const r = await page.evaluate((textes) => {
    const zone = document.querySelector('[data-testid="borne-quiz"] [class*="kSearchResults"]');
    if (!zone) return null;
    const z = zone.getBoundingClientRect();
    const lignes = textes.map((t) => {
      const p = [...zone.querySelectorAll('p')].find((e) => e.textContent.trim() === t);
      if (!p) return { t, trouvee: false };
      const b = p.getBoundingClientRect();
      return { t, trouvee: true, visible: b.top >= z.top - 1 && b.bottom <= z.bottom + 1, haut: Math.round(b.top - z.top), bas: Math.round(z.bottom - b.bottom) };
    });
    const decalages = [];
    if (window.scrollX || window.scrollY) decalages.push(`fenêtre ${window.scrollX},${window.scrollY}`);
    for (let e = zone.parentElement; e; e = e.parentElement) {
      if (e.scrollTop || e.scrollLeft) decalages.push(`${e.tagName.toLowerCase()}.${String(e.className).split(' ')[0]} ${e.scrollLeft},${e.scrollTop}`);
    }
    return { lignes, decalages, hauteur: Math.round(z.height), defilement: Math.round(zone.scrollTop) };
  }, textes);
  if (!r) { dit(false, `${nom} : la zone qui défile de l'écran du quiz est absente`); return; }
  for (const l of r.lignes) {
    dit(l.trouvee && l.visible, `${nom} : « ${l.t} » est dans la partie visible de la zone qui défile${l.trouvee ? ` (${l.haut} px sous son haut, ${l.bas} px au-dessus de son bas)` : ' (introuvable)'}`);
  }
  dit(r.decalages.length === 0, `${nom} : la page autour n'a pas défilé${r.decalages.length ? ' — ' + r.decalages.join(' | ') : ''}`);
  const note = `${page.appareil}-${nom} (visibilité) : zone ${r.hauteur} px, défilée de ${r.defilement} px ; ${r.lignes.map((l) => `« ${l.t} » ${l.trouvee ? `${l.haut} px sous le haut, ${l.bas} px au-dessus du bas` : 'absente'}`).join(' ; ')}`;
  journal.push(note);
  console.log(note);
}

(async () => {
  // Les textes de la borne, tels qu'elle les écrit (mêmes modules que les tests de domaine, chargés tels quels par Node).
  const QZ = await import(path.join(RACINE, 'src/components/kiosk/kiosk-quiz-logic.ts'));
  const KA = await import(path.join(RACINE, 'src/components/kiosk/kiosk-account-logic.ts'));
  const KL = await import(path.join(RACINE, 'src/components/kiosk/kiosk-logic.ts'));
  const D = await import(path.join(RACINE, 'src/utils/server-date.ts'));
  const REGLES = await import(path.join(RACINE, 'lib/quiz-rules.ts'));
  const COMPOSE = await import(path.join(RACINE, 'lib/quiz-compose.ts'));
  const NBSP = ' ';
  const restantes = (startedThisWeek, playedToday) => REGLES.playableGamesLeft({ startedThisWeek, playedToday, weekday: D.parisWeekday(Date.now()) });

  // Le film à louer : visible, lisible (média de seed), à 1 crédit (ni nouveauté), libre, au titre unique.
  const ligneL = sql(`select f.id || '|' || f.title from films f
    where f.is_available = 1 and f.aisle is not null and coalesce(f.is_nouveaute, 0) = 0
      and f.file_path_vo_transcoded like 'http%' and f.file_path_vf_transcoded like 'http%'
      and not exists (select 1 from rentals r where r.film_id = f.id and r.is_active = 1)
      and not exists (select 1 from reservations x where x.film_id = f.id and x.state in ('en-file', 'tenue'))
      and (select count(*) from films g where lower(g.title) = lower(f.title)) = 1
    order by f.id desc limit 1`).trim();
  if (!ligneL) { console.error('aucun film à 1 crédit visible, lisible et libre dans la base : rien à tester'); process.exit(1); }
  const [L, TITRE_L] = ligneL.split('|');
  // Le film du souvenir : acteurs (avec leurs personnages), réalisateur, année et image.
  const ligneS = sql(`select f.id || '|' || f.title from films f
    where f.id != ${L} and json_valid(f.actors) and json_array_length(f.actors) >= 8
      and json_valid(f.directors) and json_array_length(f.directors) >= 1 and f.release_year is not null
      and f.backdrop_url like 'http%/t/p/%'
    order by f.id limit 1`).trim();
  const [S, TITRE_S] = ligneS.split('|');
  // L'image de la scène 4 : celle d'un troisième film de la base.
  const ligneI = sql(`select f.id || '|' || f.title || '|' || f.backdrop_url from films f
    where f.id not in (${L}, ${S}) and f.is_available = 1 and f.backdrop_url like 'http%/t/p/%' order by f.id limit 1`).trim();
  const [I, TITRE_I, URL_I] = ligneI.split('|');
  const FILM_I = { id: I, titre: TITRE_I, chemin: URL_I.replace(/^.*\/t\/p\/[^/]+/, '') };
  console.log(`Films : à louer « ${TITRE_L} » (${L}) ; souvenir « ${TITRE_S} » (${S}) ; image « ${TITRE_I} » (${I}, ${FILM_I.chemin})`);
  // La question de la partie de la veille (scènes 10 et 10b) : la question « réalisateur » du film du souvenir, composée par
  // le code du serveur (`composeQuestion`) avec ses réalisateurs lus dans `films.directors` ; les mauvaises réponses sont,
  // comme au serveur, des réalisateurs des autres films disponibles du même rayon. Tirage fixe : la bonne réponse en tête.
  const REALISATEURS_S = nomsRealisateurs(sql(`select directors from films where id = ${S}`).trim());
  const voisinsS = sql(`select directors from films where aisle = (select aisle from films where id = ${S}) and is_available = 1 and id != ${S} and json_valid(directors)`)
    .trim().split('\n').flatMap(nomsRealisateurs);
  const QUESTION_HIER = COMPOSE.composeQuestion(
    { id: Number(S), title: TITRE_S, releaseYear: null, backdropPath: null, actors: [], directors: REALISATEURS_S },
    'realisateur', { titles: [], directors: voisinsS }, () => 0, new Date().getFullYear(),
  );
  if (!QUESTION_HIER) { console.error(`« ${TITRE_S} » : pas de question « réalisateur » possible (réalisateurs ${REALISATEURS_S.join(', ') || 'aucun'}, ${voisinsS.length} dans le rayon)`); process.exit(1); }
  const REPONSE_HIER = QUESTION_HIER.choices[QUESTION_HIER.answerIndex];
  console.log(`Question de la veille : « Vous avez regardé « ${TITRE_S} ». ${QUESTION_HIER.prompt} » — ${QUESTION_HIER.choices.join(' / ')} (réponse « ${REPONSE_HIER} »)`);
  fs.mkdirSync(OUT, { recursive: true });

  const browser = await lance();
  const comptes = [];
  const ids = () => comptes.map((c) => c.id).join(', ') || 'NULL';
  let locationS = null;
  try {
    // ===== Les comptes : A (un film vu en entier), B (aucun film) =====
    const A0 = await visiteur(browser);
    const A = { compte: A0.compte };
    await A0.ctx.close();
    A.id = sql(`select id from users where username = ${q(A.compte)}`).trim();
    A.soldeAvant = sql(`select credits from users where id = ${A.id}`).trim();
    comptes.push(A);
    const B = { compte: await compteB(browser) };
    B.id = sql(`select id from users where username = ${q(B.compte)}`).trim();
    B.soldeAvant = sql(`select credits from users where id = ${B.id}`).trim();
    comptes.push(B);
    appareilCourant = 'comptes';
    dit(A.id !== B.id, `deux comptes distincts : A ${A.compte}, B ${B.compte}`);
    remet(A.id);
    remet(B.id);
    locationS = sql(`insert into rentals (user_id, film_id, symlink_uuid, rented_at, expires_at, is_active, watch_progress, returned_at)
      values (${A.id}, ${S}, 'e2e-quiz-souvenir', datetime('now', '-3 days'), datetime('now', '-1 days'), 0, 100, datetime('now', '-2 days'));
      select last_insert_rowid();`).trim();
    const interrogeables = sql(`select group_concat(f.id) from films f where f.id in (select film_id from rentals where user_id = ${A.id} and watch_progress >= 80) or f.id in (select film_id from reviews where user_id = ${A.id})`).trim();
    dit(interrogeables === S, `A (${A.compte}) : un seul film interrogeable, « ${TITRE_S} » (${interrogeables})`);
    dit(sql(`select (select count(*) from rentals where user_id = ${B.id}) + (select count(*) from reviews where user_id = ${B.id})`).trim() === '0', 'B : aucune location, aucune critique');

    for (const appareil of ['telephone', 'pc']) {
      appareilCourant = appareil;
      const tel = appareil === 'telephone';
      remet(A.id);
      remet(B.id);
      sql(`update users set credits = 0 where id in (${A.id}, ${B.id})`);
      const { ctx, page } = await contexte(browser, appareil, SESSION_A);
      const compteConnecte = await page.evaluate(async () => ((await (await fetch('/api/me', { credentials: 'include' })).json()).user || {}).username);
      dit(compteConnecte === A.compte, `le contexte ${appareil} est connecté en A (${compteConnecte})`);

      // ===== 1. Le panneau : « Le Hess Quizz : jusqu'à 3 crédits en 4 questions », « encore N parties », « Jouer » =====
      const gauche1 = restantes(0, false);
      const texteP = await ouvrePanneau(page, TITRE_L, 'A', QZ.QUIZ_NAME);
      const corps = KA.insufficientText({ cost: 1, credits: 0, bonus: { state: 'unknown' } }).body;
      dit(texteP.includes('Crédits insuffisants') && texteP.includes(corps), `le panneau dit « Crédits insuffisants » et « ${corps} »`);
      const ligneQuiz = QZ.helpQuizLine({ kind: 'quiz', game: null, open: null, gamesLeftThisWeek: gauche1, expired: null, finished: null }, { credits: 0, cost: 1 });
      dit(texteP.includes(`Le Hess Quizz${NBSP}: jusqu'à 3 crédits en 4 questions`) && texteP.includes(ligneQuiz.detail), `le panneau dit « Le Hess Quizz : jusqu'à 3 crédits en 4 questions » et « ${ligneQuiz.detail} »`);
      dit(ligneQuiz.detail === `encore ${gauche1} partie${gauche1 > 1 ? 's' : ''} cette semaine` && gauche1 >= 1, `aucune partie jouée : le détail dit « ${ligneQuiz.detail} »`);
      dit((await panneau(page).locator('button', { hasText: exact('Jouer') }).count()) === 1, 'un bouton « Jouer »');
      await capture(page, '1-panneau', '[data-testid="borne-aide-credits"]');

      // ===== 2. Question 1 : « question 1 sur 4 », la question ne répète pas le titre du film =====
      let choix = await jouer(page);
      dit((await ecranQuiz(page).count()) === 1, '« Jouer » ouvre l\'écran du Hess Quizz');
      dit((await choix.count()) === 4, `quatre réponses à toucher (${await choix.count()})`);
      let Q = ouverte(A.id);
      dit(Q !== null && String(Q.film) === S, `en base : une question ouverte (${Q?.kind}) sur « ${TITRE_S} », partie ${Q?.game}, rang ${Q?.position}`);
      dit(Q?.position === 1, 'en base : c\'est la première question de la partie');
      dit(sql(`select count(*) from quiz_games where user_id = ${A.id}`).trim() === '1', 'en base : une partie ouverte');
      dit((await enTete(page, progressTexte(1))) === QZ.progressText(1, 4) && QZ.progressText(1, 4) === 'question 1 sur 4', 'l\'en-tête dit « question 1 sur 4 »');
      const ecran2 = await ecranQuiz(page).textContent();
      dit(ecran2.includes(Q.prompt), `l'écran pose la question de la base (« ${Q.prompt} »)`);
      dit(!Q.prompt.toLowerCase().includes(TITRE_S.toLowerCase()), `la question ne contient pas le titre du film (« ${TITRE_S} »)`);
      if (Q.kind !== 'image') dit(ecran2.includes(`Vous avez regardé « ${TITRE_S} ».`) && Q.intro === `Vous avez regardé « ${TITRE_S} ».`, 'la première ligne « Vous avez regardé « … ». » est là');
      dit((await ecranQuiz(page).locator('[role="timer"]').count()) === 1, `le compte à rebours est affiché (${await ecranQuiz(page).locator('[role="timer"]').textContent().catch(() => '?')})`);
      if (tel) {
        // Ce que reçoit l'appareil : la même question (une seule ouverte), sans indice ni chemin d'image.
        const [sAsk, vue] = await api(page, 'POST', '/api/me/quiz');
        dit(sAsk === 200 && vue && Array.isArray(vue.choices) && vue.choices.length === 4 && vue.id === Q.id, `POST /api/me/quiz rend la question ouverte (${sAsk}, quatre choix)`);
        const clesVue = [...cles(vue)];
        const interdites = ['answer_index', 'answerIndex', 'image_path', 'imagePath', 'crop'].filter((k) => clesVue.includes(k));
        dit(interdites.length === 0, `la question reçue n'a ni indice, ni chemin d'image (clés : ${clesVue.join(', ')})`);
        dit(typeof vue?.secondsLeft === 'number' && vue.secondsLeft > 0 && vue.secondsLeft <= 20 && vue.position === 1 && vue.of === 4, `elle donne les secondes restantes (${vue?.secondsLeft}), son rang ${vue?.position} sur ${vue?.of}`);
        const [sEtat, etat] = await api(page, 'GET', '/api/me/quiz');
        const clesEtat = [...cles(etat)];
        dit(sEtat === 200 && etat?.kind === 'quiz' && etat?.game?.asked === 1 && !clesEtat.some((k) => ['answer_index', 'answerIndex', 'image_path', 'imagePath', 'crop'].includes(k)), `GET /api/me/quiz : partie en cours (${etat?.game?.asked} posée), sans indice (${sEtat})`);
      }
      await page.waitForTimeout(500);
      await capture(page, '2-question-1', '[data-testid="borne-quiz"]');

      // ===== 3. La bonne réponse : « Bonne réponse ! », solde toujours 0, « Question suivante » =====
      await appui(page, choix.nth(Q.answer));
      const juste = QZ.answerLine({ outcome: 'juste', answer: '' });
      dit((await texteApres(ecranQuiz(page), juste)).includes(juste), `« ${juste} » affiché`);
      dit(sql(`select credits from users where id = ${A.id}`).trim() === '0', 'en base : le solde reste à 0');
      dit(sql(`select count(*) from credit_gifts where user_id = ${A.id} and source = 'quiz'`).trim() === '0', 'en base : aucun crédit au registre avant la fin de la partie');
      dit(sql(`select outcome || '|' || credited from quiz_questions where id = ${Q.id}`).trim() === 'juste|0', 'en base : la question est close en « juste », 0 crédit');
      dit((await ecranQuiz(page).locator('button', { hasText: exact(QZ.QUIZ_TEXTS.suivante) }).count()) === 1, `« ${QZ.QUIZ_TEXTS.suivante} » est proposé`);
      dit((await ecranQuiz(page).locator('button', { hasText: exact(QZ.QUIZ_TEXTS.fermer) }).count()) === 1, `« ${QZ.QUIZ_TEXTS.fermer} » est proposé`);
      dit((await ecranQuiz(page).locator('button', { hasText: /^Louer/ }).count()) === 0, 'pas de « Louer » : le solde est toujours à zéro');
      dit((await soldeAffiche(page)) === KL.creditsLabel(0), `le solde affiché reste « ${KL.creditsLabel(0)} » (${await soldeAffiche(page)})`);
      await page.waitForTimeout(500);
      await dansLaZone(page, [juste], '3-bonne-reponse');
      await capture(page, '3-bonne-reponse', '[data-testid="borne-quiz"]');

      // ===== 6. « Fermer » en pleine partie : « partie en cours : question 2 sur 4 », « Reprendre » =====
      await appui(page, ecranQuiz(page).locator('button', { hasText: exact(QZ.QUIZ_TEXTS.fermer) }).first());
      await panneau(page).waitFor({ timeout: 10000 }).catch(() => {});
      dit((await ecranQuiz(page).count()) === 0 && (await panneau(page).isVisible()), '« Fermer » en pleine partie ramène au panneau');
      const enCours = QZ.helpQuizLine({ kind: 'quiz', game: { id: 0, asked: 1, correct: 1, of: 4 }, open: null, gamesLeftThisWeek: restantes(1, true), expired: null, finished: null }, { credits: 0, cost: 1 });
      dit(enCours.detail === `partie en cours${NBSP}: question 2 sur 4` && enCours.button === 'Reprendre', 'la ligne attendue : « partie en cours : question 2 sur 4 » et « Reprendre »');
      const texte6 = await texteApres(panneau(page), enCours.detail);
      dit(texte6.includes(enCours.detail), `le panneau dit « ${enCours.detail} »`);
      dit((await panneau(page).locator('button', { hasText: exact('Reprendre') }).count()) === 1 && (await panneau(page).locator('button', { hasText: exact('Jouer') }).count()) === 0, 'un bouton « Reprendre », plus de « Jouer »');
      await capture(page, '6-partie-en-cours', '[data-testid="borne-aide-credits"]');
      // La borne rechargée dit la même chose (l'état vient du serveur) ; « Reprendre » pose la question 2.
      const texte6b = await ouvrePanneau(page, TITRE_L, 'A, rechargé', enCours.detail);
      dit(texte6b.includes(enCours.detail), `la borne rechargée dit toujours « ${enCours.detail} »`);
      choix = await jouer(page, 'Reprendre');
      dit((await enTete(page, progressTexte(2))) === 'question 2 sur 4', '« Reprendre » reprend à la question 2 : « question 2 sur 4 »');
      Q = ouverte(A.id);
      dit(Q !== null && Q.position === 2 && (await choix.count()) === 4, `en base : la question 2 est ouverte (${Q?.kind}) ; quatre réponses`);
      dit(sql(`select count(*) from quiz_games where user_id = ${A.id}`).trim() === '1', 'en base : toujours une seule partie');
      await page.waitForTimeout(400);
      await capture(page, '6b-reprise-question-2', '[data-testid="borne-quiz"]');

      // ===== 4. Question d'image : le détail recadré tant qu'elle est ouverte (la question 2, doctorée en base) =====
      const reponsesImage = doctoreImage(Q.id, FILM_I);
      await ouvrePanneau(page, TITRE_L, 'A, rechargé (image)', enCours.detail);
      choix = await jouer(page, 'Reprendre');
      await page.waitForFunction(() => { const i = document.querySelector('[data-testid="borne-quiz"] img'); return i && i.complete && i.naturalWidth > 0; }, null, { timeout: 15000 }).catch(() => {});
      dit((await enTete(page, progressTexte(2))) === 'question 2 sur 4', 'la question d\'image est la question 2 de la partie');
      dit((await ecranQuiz(page).locator('img').count()) === 1 && !(await ecranQuiz(page).locator('img').getAttribute('src')).includes('revele'), 'une image, pas encore l\'image entière');
      dit((await ecranQuiz(page).textContent()).includes('De quel film est cette image\u00a0?') && !(await ecranQuiz(page).textContent()).includes('Vous avez regardé'), 'la question d\'image n\'a pas de ligne « Vous avez regardé »');
      const detail = await image(page, `/api/me/quiz/${Q.id}/image`);
      dit(detail.statut === 200 && detail.type === 'image/jpeg' && detail.octets > 1000, `GET /api/me/quiz/${Q.id}/image → ${detail.statut}, ${detail.type}, ${detail.octets} octets`);
      dit((detail.cache || '').includes('no-store'), `sans cache (${detail.cache})`);
      dit(largeurJpeg(detail.debut) === 640, `question ouverte : le détail recadré, 640 px de large (${largeurJpeg(detail.debut)})`);
      if (tel) {
        const autre = await contexte(browser, 'telephone', SESSION_B);
        const refus = await image(autre.page, `/api/me/quiz/${Q.id}/image`);
        dit(refus.statut === 404, `B ne reçoit pas l'image d'une question de A (${refus.statut})`);
        await autre.ctx.close();
      }
      await page.waitForTimeout(400);
      await capture(page, '4-question-image', '[data-testid="borne-quiz"]');

      // ===== 5. Mauvaise réponse : la bonne mise en évidence, l'image entière révélée =====
      await appui(page, choix.nth(1));
      const rate = QZ.answerLine({ outcome: 'faux', answer: TITRE_I });
      dit((await texteApres(ecranQuiz(page), rate)).includes(rate), `« ${rate} » affiché`);
      await page.waitForFunction(() => { const i = document.querySelector('[data-testid="borne-quiz"] img'); return i && i.src.includes('revele=1') && i.complete && i.naturalWidth > 0; }, null, { timeout: 15000 }).catch(() => {});
      const entiere = await image(page, `/api/me/quiz/${Q.id}/image?revele=1`);
      dit(entiere.statut === 200 && largeurJpeg(entiere.debut) === 960, `question close : l'image entière, 960 px (${entiere.statut}, ${largeurJpeg(entiere.debut)})`);
      dit(await ecranQuiz(page).locator('img').evaluate((i) => i.src.includes('revele=1') && i.naturalWidth > 0), 'l\'image entière est à l\'écran');
      dit(sql(`select credits from users where id = ${A.id}`).trim() === '0' && sql(`select outcome from quiz_questions where id = ${Q.id}`).trim() === 'faux', 'en base : « faux », le solde reste à 0');
      dit((await ecranQuiz(page).locator('button', { hasText: exact(QZ.QUIZ_TEXTS.suivante) }).count()) === 1, `« ${QZ.QUIZ_TEXTS.suivante} » est proposé`);
      dit(reponsesImage.length === 4, 'quatre réponses (titres de films)');
      await page.waitForTimeout(400);
      await dansLaZone(page, [rate], '5-mauvaise-reponse-image-entiere');
      await capture(page, '5-mauvaise-reponse-image-entiere', '[data-testid="borne-quiz"]');

      // ===== 7. Fin de partie : questions 3 et 4 justes → « 3 sur 4 : +2 crédits » =====
      await appui(page, ecranQuiz(page).locator('button', { hasText: exact(QZ.QUIZ_TEXTS.suivante) }).first());
      dit((await enTete(page, progressTexte(3))) === 'question 3 sur 4', 'la question suivante : « question 3 sur 4 »');
      choix = await attendChoix(page);
      Q = ouverte(A.id);
      dit(Q !== null && Q.position === 3, `en base : la question 3 est ouverte (${Q?.kind})`);
      await appui(page, choix.nth(Q.answer));
      dit((await texteApres(ecranQuiz(page), juste)).includes(juste), `question 3 : « ${juste} »`);
      await dansLaZone(page, [juste], '7-question-3');
      await appui(page, ecranQuiz(page).locator('button', { hasText: exact(QZ.QUIZ_TEXTS.suivante) }).first());
      dit((await enTete(page, progressTexte(4))) === 'question 4 sur 4', 'la question suivante : « question 4 sur 4 »');
      choix = await attendChoix(page);
      Q = ouverte(A.id);
      dit(Q !== null && Q.position === 4, `en base : la question 4 est ouverte (${Q?.kind})`);
      await appui(page, choix.nth(Q.answer));
      const fin = { correct: 3, of: 4, reward: 2, credited: 2 };
      const ligneFin = QZ.gameResultLine(fin);
      const apres = await texteApres(ecranQuiz(page), ligneFin);
      dit(ligneFin === `3 sur 4${NBSP}: +2 crédits` && apres.includes(ligneFin), `la ligne du score : « ${ligneFin} »`);
      const suite = QZ.nextGameText(restantes(1, true));
      dit(apres.includes(suite) && (suite.startsWith('Prochaine partie demain · encore') || suite === 'Prochaine partie lundi.'), `la suite : « ${suite} »`);
      dit(sql(`select credits from users where id = ${A.id}`).trim() === '2', 'en base : solde 2');
      dit(sql(`select count(*) || '|' || coalesce(sum(amount), 0) from credit_gifts where user_id = ${A.id} and source = 'quiz'`).trim() === '1|2', 'en base : une seule ligne `quiz` de 2 crédits au registre (une par partie)');
      dit(sql(`select (ended_at_ms is not null) || '|' || correct || '|' || reward || '|' || credited from quiz_games where user_id = ${A.id}`).trim() === '1|3|2|2', 'en base : la partie est soldée (3 justes, barème 2, 2 versés)');
      const louerX = `Louer « ${TITRE_L} »`;
      const louerBouton = ecranQuiz(page).locator('button', { hasText: exact(louerX) });
      dit((await louerBouton.count()) === 1, `« ${louerX} » est proposé (le solde le paie)`);
      dit((await ecranQuiz(page).locator('button', { hasText: exact(QZ.QUIZ_TEXTS.suivante) }).count()) === 0, `plus de « ${QZ.QUIZ_TEXTS.suivante} »`);
      dit((await soldeAffiche(page)) === KL.creditsLabel(2), `le solde affiché est à jour : « ${KL.creditsLabel(2)} » (${await soldeAffiche(page)})`);
      await page.waitForTimeout(500);
      await dansLaZone(page, [juste, ligneFin, suite], '7-fin-de-partie');
      await capture(page, '7-fin-de-partie', '[data-testid="borne-quiz"]');
      if (await louerBouton.count()) {
        await appui(page, louerBouton.first());
        await confirmationPuisAnnuler(page, 'A');
      }
      dit(sql(`select count(*) from rentals where user_id = ${A.id} and film_id = ${L} and is_active = 1`).trim() === '0', 'rien n\'est loué sans confirmation');

      // ===== 8. Après la partie, solde remis à 0 : « Vous avez joué aujourd'hui. Revenez demain. » =====
      sql(`update users set credits = 0 where id = ${A.id}`);
      const fermee = QZ.helpQuizLine({ kind: 'ferme', reason: 'jour', gamesLeftThisWeek: restantes(1, true), expired: null, finished: null }, { credits: 0, cost: 1 });
      const texte8 = await ouvrePanneau(page, TITRE_L, 'A, partie jouée', fermee.text);
      dit(fermee.text === (restantes(1, true) === 0 ? 'Vous avez joué aujourd\'hui. Revenez lundi.' : 'Vous avez joué aujourd\'hui. Revenez demain.') && texte8.includes(fermee.text), `le panneau dit « ${fermee.text} »`);
      dit((await panneau(page).locator('button', { hasText: /^(Jouer|Reprendre)$/ }).count()) === 0, 'ni « Jouer » ni « Reprendre »');
      await capture(page, '8-deja-joue', '[data-testid="borne-aide-credits"]');

      // ===== 7b. Une partie qui se termine sur une question d'image : la fin reste à l'écran =====
      // Partie du jour effacée : une nouvelle partie, trois bonnes réponses, puis la 4ᵉ question doctorée en question
      // d'image (comme la 2ᵉ à la scène 4) et ratée. Sous l'image entière, la ligne de la réponse, le score et la prochaine
      // partie doivent être dans la partie visible de la zone qui défile.
      remet(A.id);
      sql(`update users set credits = 0 where id = ${A.id}`);
      await ouvrePanneau(page, TITRE_L, 'A, scène 7b', QZ.QUIZ_NAME);
      choix = await jouer(page);
      for (let n = 1; n <= 3; n += 1) {
        dit((await enTete(page, progressTexte(n))) === progressTexte(n), `7b : « ${progressTexte(n)} »`);
        choix = await attendChoix(page);
        Q = ouverte(A.id);
        dit(Q !== null && Q.position === n, `7b, en base : la question ${n} est ouverte (${Q?.kind})`);
        await appui(page, choix.nth(Q.answer));
        dit((await texteApres(ecranQuiz(page), juste)).includes(juste), `7b, question ${n} : « ${juste} »`);
        await dansLaZone(page, [juste], `7b-question-${n}`);
        await appui(page, ecranQuiz(page).locator('button', { hasText: exact(QZ.QUIZ_TEXTS.suivante) }).first());
      }
      dit((await enTete(page, progressTexte(4))) === 'question 4 sur 4', '7b : « question 4 sur 4 »');
      await attendChoix(page);
      Q = ouverte(A.id);
      dit(Q !== null && Q.position === 4, `7b, en base : la question 4 est ouverte (${Q?.kind}), doctorée en question d'image`);
      doctoreImage(Q.id, FILM_I);
      // La question 4 est posée et ouverte : le panneau rechargé dit « partie en cours : question 4 sur 4 ».
      const enCours7b = QZ.helpQuizLine({ kind: 'quiz', game: { id: 0, asked: 4, correct: 3, of: 4 }, open: { position: 4 }, gamesLeftThisWeek: restantes(1, true), expired: null, finished: null }, { credits: 0, cost: 1 });
      dit(enCours7b.detail === `partie en cours${NBSP}: question 4 sur 4`, `7b : la ligne attendue « ${enCours7b.detail} »`);
      await ouvrePanneau(page, TITRE_L, 'A, rechargé (7b, image)', enCours7b.detail);
      choix = await jouer(page, 'Reprendre');
      await page.waitForFunction(() => { const i = document.querySelector('[data-testid="borne-quiz"] img'); return i && i.complete && i.naturalWidth > 0; }, null, { timeout: 15000 }).catch(() => {});
      dit((await enTete(page, progressTexte(4))) === 'question 4 sur 4' && (await ecranQuiz(page).locator('img').count()) === 1, '7b : la question 4 est une question d\'image');
      await appui(page, choix.nth(1));
      const rate7b = QZ.answerLine({ outcome: 'faux', answer: TITRE_I });
      const apres7b = await texteApres(ecranQuiz(page), ligneFin);
      dit(apres7b.includes(rate7b) && apres7b.includes(ligneFin) && apres7b.includes(suite), `7b : « ${rate7b} », « ${ligneFin} », « ${suite} »`);
      await page.waitForFunction(() => { const i = document.querySelector('[data-testid="borne-quiz"] img'); return i && i.src.includes('revele=1') && i.complete && i.naturalWidth > 0; }, null, { timeout: 15000 }).catch(() => {});
      dit(await ecranQuiz(page).locator('img').evaluate((i) => i.src.includes('revele=1') && i.naturalWidth > 0), '7b : l\'image entière est à l\'écran');
      dit(sql(`select (ended_at_ms is not null) || '|' || correct || '|' || reward || '|' || credited from quiz_games where user_id = ${A.id}`).trim() === '1|3|2|2', '7b, en base : la partie est soldée (3 justes, barème 2, 2 versés)');
      dit((await ecranQuiz(page).locator('button', { hasText: exact(louerX) }).count()) === 1, `7b : « ${louerX} » est proposé`);
      await page.waitForTimeout(500);
      await dansLaZone(page, [rate7b, ligneFin, suite], '7b-fin-sur-image');
      await capture(page, '7b-fin-sur-image', '[data-testid="borne-quiz"]');

      // ===== 10. « Mon compte » : la ligne du quiz, la question précédente et la partie de la veille =====
      // La partie de la veille : deux questions closes, la troisième restée ouverte et périmée ; aucune autre partie. Une
      // vraie question « réalisateur » du film du souvenir (composée par le code du serveur, voir QUESTION_HIER).
      remet(A.id);
      sql(`update users set credits = 0 where id = ${A.id}`);
      dit(QUESTION_HIER.prompt === 'Qui l\'a réalisé\u00a0?' && REPONSE_HIER === REALISATEURS_S[0], `la question de la veille est vraie : « ${QUESTION_HIER.prompt} », réponse « ${REPONSE_HIER} », premier réalisateur de « ${TITRE_S} » lu dans films.directors`);
      partieDHier(A.id, S, TITRE_S, ['faux', 'faux', null], D, QUESTION_HIER);
      await entre(page);
      await appui(page, page.locator('button', { hasText: /^Compte/ }).first());
      await ligneCompte(page).waitFor({ timeout: 10000 }).catch(() => {});
      const attendue10 = { question: QZ.expiredLine({ intro: `Vous avez regardé « ${TITRE_S} ».`, prompt: QUESTION_HIER.prompt, answer: REPONSE_HIER }), partie: QZ.finishedLine({ correct: 0, of: 4, reward: 0, credited: 0 }) };
      const gauche10 = restantes(D.parisWeek(Date.now() - 86400000) === D.parisWeek(Date.now()) ? 1 : 0, false);
      const ligne10 = QZ.accountQuizLine({ kind: 'quiz', game: null, open: null, gamesLeftThisWeek: gauche10, expired: null, finished: null }, 0);
      const compte10 = await texteApres(page.locator('[class*="kSearchPane"]').last(), attendue10.partie);
      await ligneCompte(page).scrollIntoViewIfNeeded().catch(() => {});
      await page.waitForTimeout(500);
      const ligneTexte = await ligneCompte(page).textContent().catch(() => '');
      dit(ligneTexte.includes(ligne10.label) && ligneTexte.includes(ligne10.detail) && ligneTexte.includes('Jouer'), `la ligne du quiz de « Mon compte » : « ${ligne10.label} · ${ligne10.detail} » et « Jouer » (${ligneTexte.trim()})`);
      const bodyTexte = await page.locator('body').textContent();
      dit(bodyTexte.includes(attendue10.question.question) && bodyTexte.includes(attendue10.question.result), `la question précédente avec sa première ligne : « ${attendue10.question.question} » puis « ${attendue10.question.result} »`);
      dit(compte10.includes(attendue10.partie), `la partie précédente, dans « Mon compte » : « ${attendue10.partie} »`);
      dit(sql(`select (ended_at_ms is not null) || '|' || correct || '|' || credited from quiz_games where user_id = ${A.id}`).trim() === '1|0|0', 'en base : la partie de la veille est soldée par la première lecture (0 juste, 0 crédit)');
      dit(sql(`select outcome from quiz_questions where user_id = ${A.id} and position = 3`).trim() === 'temps', 'en base : sa question 3 est close en « temps écoulé »');
      dit(sql(`select credits from users where id = ${A.id}`).trim() === '0', 'en base : le solde reste à 0');
      await capture(page, '10-mon-compte', '[data-testid="borne-quiz-ligne"]');

      // ===== 12. « Fermer » depuis « Mon compte » pendant la première lecture : aucune partie créée =====
      const avant12 = sql(`select count(*) from quiz_games where user_id = ${A.id}`).trim();
      const lente = async (route) => {
        if (route.request().method() === 'GET') await new Promise((r) => setTimeout(r, 2500));
        await route.continue().catch(() => {});
      };
      await page.route('**/api/me/quiz', lente);
      await appui(page, ligneCompte(page).locator('button', { hasText: exact('Jouer') }).first());
      const instant12 = ecranQuiz(page).getByText('Un instant…');
      await instant12.waitFor({ timeout: 5000 }).catch(() => {});
      dit((await instant12.count()) === 1, '« Jouer » de « Mon compte » : l\'écran du quiz dit « Un instant… » pendant la première lecture');
      await capture(page, '12-un-instant', '[data-testid="borne-quiz"]');
      await appui(page, ecranQuiz(page).locator('button', { hasText: exact(QZ.QUIZ_TEXTS.fermer) }).first());
      await page.waitForTimeout(4500); // la lecture retenue arrive, puis plus rien ne doit se passer
      await page.unroute('**/api/me/quiz', lente);
      dit((await ecranQuiz(page).count()) === 0 && (await ligneCompte(page).count()) === 1, '« Fermer » pendant la lecture ramène à « Mon compte »');
      dit(sql(`select count(*) from quiz_games where user_id = ${A.id}`).trim() === avant12, `en base : aucune partie créée (${avant12} partie avant, ${sql(`select count(*) from quiz_games where user_id = ${A.id}`).trim()} après)`);
      dit(sql(`select count(*) from quiz_questions where user_id = ${A.id} and outcome is null`).trim() === '0', 'en base : aucune question posée dans le dos du visiteur');

      // ===== 10b. La partie de la veille qui PAIE, sans question ouverte : le solde de « Mon compte » =====
      remet(A.id);
      sql(`update users set credits = 0 where id = ${A.id}`);
      partieDHier(A.id, S, TITRE_S, ['juste', 'faux'], D, QUESTION_HIER);
      await entre(page);
      await appui(page, page.locator('button', { hasText: /^Compte/ }).first());
      const partie10b = QZ.finishedLine({ correct: 1, of: 4, reward: 1, credited: 1 });
      const compte10b = await texteApres(page.locator('body'), partie10b);
      await page.waitForTimeout(1500);
      dit(compte10b.includes(partie10b), `la partie précédente qui paie : « ${partie10b} »`);
      const soldeBase = sql(`select credits from users where id = ${A.id}`).trim();
      const soldeCompte = (await page.locator('[class*="kAccountCredits"]').first().textContent().catch(() => '?')).trim();
      const soldeNav = await soldeAffiche(page);
      const note10b = `10b : en base ${soldeBase} crédit ; « Mon compte » affiche « ${soldeCompte} » (barre « ${soldeNav} ») (relevé 1,5 s après l'apparition de la note)`;
      journal.push(note10b);
      console.log(note10b);
      dit(soldeBase === '1', 'en base : la partie a payé 1 crédit (une ligne `quiz` au registre)');
      // La lecture de la ligne du quiz qui solde une partie payée relit le compte : le solde affiché suit.
      dit(soldeCompte === KL.creditsLabel(1) && soldeNav === KL.creditsLabel(1), `« Mon compte » et la barre affichent « ${KL.creditsLabel(1)} » (« ${soldeCompte} », « ${soldeNav} »)`);
      await capture(page, '10b-mon-compte-partie-payee', '[class*="kQuizNote"]');
      sql(`update users set credits = 0 where id = ${A.id}`);

      // ===== 13. (téléphone) « Fermer » pendant « Un instant… » devant une question lente : aucun essai perdu sans le voir =====
      if (tel) {
        remet(A.id);
        sql(`update users set credits = 0 where id = ${A.id}`);
        await ouvrePanneau(page, TITRE_L, 'A, scène 13', QZ.QUIZ_NAME);
        const jouer13 = panneau(page).locator('button', { hasText: exact(QZ.QUIZ_TEXTS.jouer) }).first();
        const fin13 = Date.now() + 5000;
        while ((await jouer13.getAttribute('aria-busy').catch(() => null)) !== 'false' && Date.now() < fin13) await page.waitForTimeout(100);
        // La question tarde (TMDB lent, réseau) : la demande est retenue 2,5 s avant de partir au serveur.
        const lentePost = async (route) => {
          if (route.request().method() === 'POST') await new Promise((r) => setTimeout(r, 2500));
          await route.continue().catch(() => {});
        };
        await page.route('**/api/me/quiz', lentePost);
        await appui(page, jouer13);
        const instant = ecranQuiz(page).getByText('Un instant…');
        await instant.waitFor({ timeout: 5000 }).catch(() => {});
        dit((await instant.count()) === 1, '« Jouer » : l\'écran du quiz dit « Un instant… » pendant que la question arrive');
        await appui(page, ecranQuiz(page).locator('button', { hasText: exact(QZ.QUIZ_TEXTS.fermer) }).first());
        await page.waitForTimeout(300);
        dit((await ecranQuiz(page).count()) === 0 && (await panneau(page).isVisible()), '« Fermer » pendant le chargement ramène au panneau');
        // La demande arrive quand même au serveur : la question est posée (la partie compte), ouverte.
        let posee = '';
        const finPose = Date.now() + 10000;
        while (!posee && Date.now() < finPose) {
          await page.waitForTimeout(250);
          posee = sql(`select id || '|' || deadline_ms from quiz_questions where user_id = ${A.id} and outcome is null`).trim();
        }
        await page.unroute('**/api/me/quiz', lentePost);
        dit(posee !== '', `en base : la question demandée avant « Fermer » est posée et ouverte (${posee.split('|')[0] || 'aucune'})`);
        if (posee) {
          const Q13 = ouverte(A.id);
          const echeance = Number(posee.split('|')[1]);
          const reponse13 = Q13.choices[Q13.answer];
          // Avant la correction, la question arrivait hors écran et sa minuterie y répondait « temps écoulé » au bout de 20 s.
          const attente = echeance + 1500 - Date.now();
          if (attente > 0) await page.waitForTimeout(attente);
          dit(sql(`select coalesce(outcome, 'ouverte') from quiz_questions where id = ${Q13.id}`).trim() === 'ouverte', 'passé ses 20 s, personne n\'a répondu à la place du visiteur : la question est toujours ouverte');
          // « Jouer » relit l'état : la question revient (à 0 s, close aussitôt en « temps écoulé »), ou son résultat périmé.
          await appui(page, jouer13);
          await ecranQuiz(page).waitFor({ timeout: 10000 }).catch(() => {});
          const temps13 = QZ.answerLine({ outcome: 'temps', answer: reponse13 });
          const texte13 = await texteApres(ecranQuiz(page), temps13);
          dit(texte13.includes(Q13.prompt) && texte13.includes(temps13), `au « Jouer » suivant, la même question revient avec son résultat : « ${Q13.prompt} » puis « ${temps13} »`);
          dit(sql(`select outcome from quiz_questions where id = ${Q13.id}`).trim() === 'temps', 'en base : close en « temps écoulé », sous les yeux du visiteur');
          await page.waitForTimeout(300);
          await dansLaZone(page, [temps13], '13-temps-ecoule-sous-les-yeux');
          await capture(page, '13-temps-ecoule-sous-les-yeux', '[data-testid="borne-quiz"]');
        }
      }
      dit(page.erreurs.length === 0, `aucune erreur de page côté A (${appareil})${page.erreurs.length ? ' : ' + page.erreurs.join(' | ') : ''}`);
      await ctx.close();
      remet(A.id);

      // ===== 9. B, sans film vu ni critiqué : le coup de pouce de Michel, puis la location qui suit =====
      const b = await contexte(browser, appareil, SESSION_B);
      sql(`update users set credits = 0 where id = ${B.id}`);
      const texte9 = await ouvrePanneau(b.page, TITRE_L, 'B', QZ.STARTER_SIGNATURE);
      const cadeau = panneau(b.page).locator('[data-testid="borne-coup-de-pouce"]');
      dit((await cadeau.count()) === 1, `le coup de pouce est proposé (« ${QZ.STARTER_BUTTON} »)`);
      dit((await panneau(b.page).getByText(`« ${QZ.STARTER_TEXT} »`, { exact: true }).count()) === 1, `le texte de Michel, mot pour mot : « ${QZ.STARTER_TEXT} »`);
      dit((await panneau(b.page).getByText(QZ.STARTER_SIGNATURE, { exact: true }).count()) === 1 && texte9.includes(QZ.STARTER_SIGNATURE), `signé « ${QZ.STARTER_SIGNATURE} »`);
      dit((await panneau(b.page).locator('button', { hasText: exact(QZ.QUIZ_TEXTS.jouer) }).count()) === 0, 'pas de « Jouer » à la place');
      await capture(b.page, '9-coup-de-pouce', '[data-testid="borne-aide-credits"]');
      if (await cadeau.count()) await appui(b.page, cadeau.first());
      await confirmationPuisAnnuler(b.page, 'B');
      dit(sql(`select credits from users where id = ${B.id}`).trim() === '2', 'en base : solde 2');
      dit(sql(`select count(*) || '|' || coalesce(sum(amount), 0) from credit_gifts where user_id = ${B.id} and source = 'debutant'`).trim() === '1|2', 'en base : une ligne `debutant` de 2 crédits au registre');

      // ===== 11. Remis à zéro : plus de cadeau, rien à offrir =====
      sql(`update users set credits = 0 where id = ${B.id}`);
      const rien = QZ.helpQuizLine({ kind: 'ferme', reason: 'aucun-film', gamesLeftThisWeek: 0, expired: null, finished: null }, { credits: 0, cost: 1 });
      const texte11 = await ouvrePanneau(b.page, TITRE_L, 'B, de nouveau à zéro', rien.text);
      await b.page.waitForTimeout(1000);
      dit(texte11.includes(rien.text), `le panneau dit « ${rien.text} »`);
      dit((await panneau(b.page).locator('[data-testid="borne-coup-de-pouce"]').count()) === 0 && !texte11.includes(QZ.STARTER_TEXT), 'plus de cadeau dans le panneau');
      await capture(b.page, '11-rien-a-offrir', '[data-testid="borne-aide-credits"]');
      if (tel) {
        const [sEtat, etat] = await api(b.page, 'GET', '/api/me/quiz');
        dit(sEtat === 200 && etat?.kind === 'ferme' && etat?.reason === 'aucun-film', `l'état du quiz : fermé, aucun film (${etat?.kind}, ${etat?.reason})`);
        const [sDeux] = await api(b.page, 'POST', '/api/me/quiz/coup-de-pouce');
        dit(sDeux === 409, `un second coup de pouce est refusé (${sDeux})`);
        dit(sql(`select credits from users where id = ${B.id}`).trim() === '0', 'en base : le solde reste à 0');
      }
      dit(b.page.erreurs.length === 0, `aucune erreur de page côté B (${appareil})${b.page.erreurs.length ? ' : ' + b.page.erreurs.join(' | ') : ''}`);
      await b.ctx.close();
      remet(B.id);
    }
  } finally {
    appareilCourant = 'ménage';
    await browser.close().catch(() => {});
    // ----- Ménage : questions, parties et dons des comptes de test, la location insérée, les soldes d'avant -----
    const etapes = comptes.length ? [
      `delete from quiz_questions where user_id in (${ids()})`,
      `delete from quiz_games where user_id in (${ids()})`,
      `delete from credit_gifts where user_id in (${ids()})`,
      ...comptes.map((c) => `update users set credits = ${Number(c.soldeAvant) || 0} where id = ${c.id}`),
    ] : [];
    if (locationS) etapes.push(`delete from rentals where id = ${locationS}`);
    for (const e of etapes) { try { sql(e); } catch (err) { console.error(`ménage : ${e} → ${err.message}`); ko += 1; } }
    const reste = sql(`select (select count(*) from quiz_questions where user_id in (${ids()})) + (select count(*) from quiz_games where user_id in (${ids()})) + (select count(*) from credit_gifts where user_id in (${ids()})) + (select count(*) from rentals where id = ${locationS || 0})`).trim();
    const propre = reste === '0';
    console.log(`Ménage : ${propre ? 'fait' : `INCOMPLET (${reste} ligne(s))`} ; comptes ${comptes.map((c) => c.compte).join(', ') || '?'}`);
    if (!propre) ko += 1;
    try { fs.writeFileSync(path.join(OUT, 'mesures.txt'), journal.join('\n') + '\n'); } catch { /* dossier absent : pas de mesures */ }
  }
  console.log(`${ok} OK, ${ko} échec(s)`);
  process.exit(ko ? 1 : 0);

  function progressTexte(n) { return `question ${n} sur 4`; }
})().catch((e) => { console.error(e); process.exit(1); });
