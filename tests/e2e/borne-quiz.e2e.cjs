// Bout en bout — à court de crédits à la borne : le panneau « Crédits insuffisants », le Hess Quizz et le coup de pouce
// de Michel (spec 2026-12-11-borne-quiz-credits-design, §§ 5.2, 7.4, 7.6, 8 ; tâche 11).
//   E2E_URL=http://localhost:3004/ node tests/e2e/borne-quiz.e2e.cjs     (vrai Chrome, base locale du worktree)
// Deux comptes de test : A (le visiteur de outils.cjs) et B (sa propre session, gardée hors dépôt). Ce que ce test prouve :
//   1. A, à zéro crédit, une location finie vue à 100 % d'un film qui a acteurs et réalisateur : « LOUER » sur un autre
//      film (1 crédit) ouvre le panneau « Crédits insuffisants », qui propose « Le Hess Quizz » ; « Jouer » ouvre l'écran
//      du quiz avec quatre réponses ;
//   2. la bonne réponse (lue en base) → « Bonne réponse ! +1 crédit », solde 1 et une ligne `quiz` au registre ;
//      « Louer « X » » est proposé et enchaîne sur la confirmation de la location ;
//   3. la question telle que la reçoit le téléphone (POST /api/me/quiz, solde remis à 0) n'a ni indice de la bonne
//      réponse ni chemin d'image ;
//   4. image : une question ouverte insérée en base sur l'image d'un film → la route sert un JPEG recadré (640 px),
//      sans cache ; une fois la question close, l'image entière (960 px) ; un autre compte reçoit 404 ;
//   5. B, sans location, à zéro crédit : « LOUER » → le texte de Michel mot pour mot ; « Merci Michel » → solde 2 et la
//      confirmation de la location ; remis à zéro, plus de cadeau (ni à l'écran, ni par l'API) ;
//   6. A : « Fermer » pendant « Un instant… » (la question tarde 2,5 s) → retour au panneau ; la question posée par le
//      serveur n'est jouée par personne passé ses 20 s ; au « Jouer » suivant, elle revient avec son résultat « temps
//      écoulé » (ou ce résultat en « Question précédente ») : aucun essai perdu sans le voir.
// Ménage dans le finally, même en échec : questions et dons des deux comptes, la location insérée, les soldes d'avant.
const { execFileSync } = require('child_process');
const { lance, visiteur, entre, URL0, fs, path, RACINE } = require('./outils.cjs');

// Le `sql` de outils.cjs, avec 5 s d'attente quand le serveur tient la base : sans elle, une écriture qui tombe pendant
// celle du serveur échoue aussitôt (« database is locked », vu le 13/12/2026 au milieu de la scène 5).
const sql = (requete) => execFileSync('sqlite3', ['-cmd', '.timeout 5000', path.join(RACINE, 'zone.db'), requete], { encoding: 'utf8' });

let ok = 0, ko = 0;
const dit = (bon, texte) => { if (bon) ok += 1; else ko += 1; console.log(`${bon ? 'OK   ' : 'ÉCHEC'} ${texte}`); };
const q = (texte) => `'${String(texte).replace(/'/g, "''")}'`; // littéral SQL
// Les libellés des boutons sont lus par textContent : la borne les affiche en capitales (CSS), innerText les rendrait ainsi.
const exact = (texte) => new RegExp(`^${texte.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`);
const MOT_DE_PASSE = 'Verif-2026-borne';

/** Un compte de test connecté dans son propre contexte de téléphone ; la session est reprise d'une passe à l'autre. */
async function membre(browser, role) {
  const SESSION = path.join(__dirname, 'captures', `session-quiz-${role}.json`);
  const reprise = fs.existsSync(SESSION);
  const ctx = await browser.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true, serviceWorkers: 'block', ...(reprise ? { storageState: SESSION } : {}) });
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
  return { ctx, page, compte };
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
  await bouton(page).tap();
  await panneau(page).waitFor({ timeout: 10000 }).catch(() => {});
  dit((await panneau(page).count()) === 1 && (await panneau(page).isVisible()), `${nom} : « LOUER » ouvre le panneau « Crédits insuffisants »`);
}

/** La confirmation de la location (« Confirmer la location »), puis « Annuler » : rien n'est loué. */
async function confirmationPuisAnnuler(page, nom) {
  const conf = page.getByRole('dialog', { name: 'Confirmer la location' });
  await conf.waitFor({ timeout: 10000 }).catch(() => {});
  dit((await conf.count()) === 1, `${nom} : la borne enchaîne sur « Confirmer la location »`);
  if (await conf.count()) {
    await conf.locator('button', { hasText: /^Annuler$/ }).first().tap();
    await page.waitForTimeout(300);
  }
}

(async () => {
  // Les textes de la borne, tels qu'elle les écrit (mêmes modules que les tests de domaine, chargés tels quels par Node).
  const QZ = await import(path.join(RACINE, 'src/components/kiosk/kiosk-quiz-logic.ts'));
  const KA = await import(path.join(RACINE, 'src/components/kiosk/kiosk-account-logic.ts'));
  const D = await import(path.join(RACINE, 'src/utils/server-date.ts'));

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
  const CHEMIN_I = URL_I.replace(/^.*\/t\/p\/[^/]+/, '');
  console.log(`Films : à louer « ${TITRE_L} » (${L}) ; souvenir « ${TITRE_S} » (${S}) ; image « ${TITRE_I} » (${I}, ${CHEMIN_I})`);

  const browser = await lance();
  const comptes = [];
  const ids = () => comptes.map((c) => c.id).join(', ') || 'NULL';
  let locationS = null;
  try {
    // ===== 1. A, à zéro crédit, avec un film vu en entier : le panneau propose le Hess Quizz =====
    const A = await visiteur(browser);
    A.id = sql(`select id from users where username = ${q(A.compte)}`).trim();
    A.soldeAvant = sql(`select credits from users where id = ${A.id}`).trim();
    comptes.push(A);
    // Départ propre : aucune question ni aucun don d'une passe précédente, aucun avis qui viendrait couvrir la borne.
    sql(`delete from quiz_questions where user_id = ${A.id}`);
    sql(`delete from credit_gifts where user_id = ${A.id}`);
    sql(`update notices set seen_at = CURRENT_TIMESTAMP where user_id = ${A.id} and seen_at is null`);
    locationS = sql(`insert into rentals (user_id, film_id, symlink_uuid, rented_at, expires_at, is_active, watch_progress, returned_at)
      values (${A.id}, ${S}, 'e2e-quiz-souvenir', datetime('now', '-3 days'), datetime('now', '-1 days'), 0, 100, datetime('now', '-2 days'));
      select last_insert_rowid();`).trim();
    const interrogeables = sql(`select group_concat(f.id) from films f where f.id in (select film_id from rentals where user_id = ${A.id} and watch_progress >= 80) or f.id in (select film_id from reviews where user_id = ${A.id})`).trim();
    dit(interrogeables === S, `A (${A.compte}) : un seul film interrogeable, « ${TITRE_S} » (${interrogeables})`);
    sql(`update users set credits = 0 where id = ${A.id}`);
    await entre(A.page);
    await ouvreFiche(A.page, TITRE_L);
    await louerSansCredit(A.page, 'A');
    const corps = KA.insufficientText({ cost: 1, credits: 0, bonus: { state: 'unknown' } }).body;
    const texteP = await texteApres(panneau(A.page), QZ.QUIZ_NAME);
    dit(texteP.includes('Crédits insuffisants') && texteP.includes(corps), `le panneau dit « Crédits insuffisants » et « ${corps} »`);
    dit(texteP.includes(QZ.QUIZ_NAME), `le panneau contient « ${QZ.QUIZ_NAME} »`);
    const ligneQuiz = QZ.helpQuizLine({ kind: 'quiz', questionsLeft: 3, open: null, expired: null });
    dit(texteP.includes(ligneQuiz.title) && texteP.includes(ligneQuiz.detail), `avec « ${ligneQuiz.title} » et « ${ligneQuiz.detail} »`);
    const jouer = panneau(A.page).locator('button', { hasText: exact(QZ.QUIZ_TEXTS.jouer) }).first();
    // L'état du quiz est relu à l'ouverture : « Jouer » ignore l'appui tant que cette lecture est en route.
    const finLecture = Date.now() + 5000;
    while ((await jouer.getAttribute('aria-busy').catch(() => null)) !== 'false' && Date.now() < finLecture) await A.page.waitForTimeout(100);
    await jouer.tap();
    await ecranQuiz(A.page).waitFor({ timeout: 10000 }).catch(() => {});
    dit((await ecranQuiz(A.page).count()) === 1, '« Jouer » ouvre l\'écran du Hess Quizz');
    const choix = ecranQuiz(A.page).locator('button[data-testid="borne-quiz-choix"]');
    const finChoix = Date.now() + 10000;
    while ((await choix.count()) < 4 && Date.now() < finChoix) await A.page.waitForTimeout(100);
    dit((await choix.count()) === 4, `quatre réponses à toucher (${await choix.count()})`);

    // ===== 2. La bonne réponse : +1 crédit, une ligne `quiz` au registre, « Louer « X » » =====
    const ouverte = sql(`select id || '|' || kind || '|' || answer_index || '|' || film_id || '|' || prompt from quiz_questions where user_id = ${A.id} and outcome is null`).trim();
    const [QID, KIND, BONNE, FILM_Q, ...enonce] = ouverte.split('|');
    dit(ouverte !== '' && FILM_Q === S, `en base : une question ouverte (${KIND}) sur « ${TITRE_S} »`);
    const ecranTexte = await ecranQuiz(A.page).textContent();
    dit(ecranTexte.includes(enonce.join('|')), `l'écran pose la question de la base (« ${enonce.join('|')} »)`);
    dit((await ecranQuiz(A.page).locator('[role="timer"]').count()) === 1, `le compte à rebours est affiché (${await ecranQuiz(A.page).locator('[role="timer"]').textContent().catch(() => '?')})`);
    await choix.nth(Number(BONNE)).tap();
    const juste = QZ.answerLine({ outcome: 'juste', answer: '', credited: 1 });
    const apresReponse = await texteApres(ecranQuiz(A.page), juste);
    dit(apresReponse.includes(juste), `« ${juste} » affiché`);
    dit(sql(`select credits from users where id = ${A.id}`).trim() === '1', 'en base : solde 1');
    dit(sql(`select count(*) || '|' || coalesce(sum(amount), 0) from credit_gifts where user_id = ${A.id} and source = 'quiz'`).trim() === '1|1', 'en base : une ligne `quiz` de 1 crédit au registre');
    dit(sql(`select outcome || '|' || credited from quiz_questions where id = ${QID}`).trim() === 'juste|1', 'en base : la question est close en « juste », 1 crédit');
    const louerX = `Louer « ${TITRE_L} »`;
    const louerBouton = ecranQuiz(A.page).locator('button', { hasText: exact(louerX) });
    dit((await louerBouton.count()) === 1, `« ${louerX} » est proposé`);
    dit((await ecranQuiz(A.page).locator('button', { hasText: exact(QZ.QUIZ_TEXTS.suivante) }).count()) === 0, `pas de « ${QZ.QUIZ_TEXTS.suivante} » : le solde a quitté zéro`);
    if (await louerBouton.count()) {
      await louerBouton.first().tap();
      await confirmationPuisAnnuler(A.page, 'A');
    }
    dit(sql(`select count(*) from rentals where user_id = ${A.id} and film_id = ${L} and is_active = 1`).trim() === '0', 'rien n\'est loué sans confirmation');

    // ===== 3. Ce que reçoit le téléphone : ni la bonne réponse, ni l'image =====
    sql(`update users set credits = 0 where id = ${A.id}`);
    const [sAsk, vue] = await api(A.page, 'POST', '/api/me/quiz');
    dit(sAsk === 200 && vue && Array.isArray(vue.choices) && vue.choices.length === 4, `POST /api/me/quiz → ${sAsk}, quatre choix`);
    const clesVue = [...cles(vue)];
    const interdites = ['answer_index', 'answerIndex', 'image_path', 'imagePath', 'crop'].filter((k) => clesVue.includes(k));
    dit(interdites.length === 0, `la question reçue n'a ni answer_index, ni answerIndex, ni chemin d'image (clés : ${clesVue.join(', ')})`);
    dit(typeof vue?.secondsLeft === 'number' && vue.secondsLeft > 0 && vue.secondsLeft <= 20, `elle donne les secondes restantes (${vue?.secondsLeft}), pas une date`);
    // Close par une mauvaise réponse : la scène 4 a besoin de la place (une seule question ouverte par visiteur).
    const bonne3 = Number(sql(`select answer_index from quiz_questions where id = ${Number(vue?.id) || 0}`).trim());
    const [sRep, rep] = await api(A.page, 'POST', `/api/me/quiz/${vue?.id}/answer`, { choice: (bonne3 + 1) % 4 });
    dit(sRep === 200 && rep?.outcome === 'faux' && rep?.credited === 0 && rep?.answerIndex === bonne3, `une mauvaise réponse → « faux », 0 crédit, la bonne réponse donnée après coup (${sRep}, ${rep?.outcome})`);
    dit(sql(`select credits from users where id = ${A.id}`).trim() === '0', 'en base : le solde reste à 0');

    // ===== 4. L'image d'une question : le détail recadré tant qu'elle est ouverte, l'image entière ensuite =====
    const maintenant = Date.now();
    const titres = sql(`select title from films where id != ${I} and is_available = 1 order by id limit 3`).trim().split('\n');
    const QI = sql(`insert into quiz_questions (user_id, film_id, kind, prompt, intro, choices, answer_index, image_path, crop, day, asked_at_ms, deadline_ms)
      values (${A.id}, ${I}, 'image', 'De quel film est cette image ?', null, ${q(JSON.stringify([TITRE_I, ...titres]))}, 0, ${q(CHEMIN_I)},
        '{"x":0.3,"y":0.25,"w":0.45,"h":0.45}',${q(D.parisDay(maintenant))}, ${maintenant}, ${maintenant + 20000});
      select last_insert_rowid();`).trim();
    const detail = await image(A.page, `/api/me/quiz/${QI}/image`);
    dit(detail.statut === 200 && detail.type === 'image/jpeg' && detail.octets > 1000, `GET /api/me/quiz/${QI}/image → ${detail.statut}, ${detail.type}, ${detail.octets} octets`);
    dit((detail.cache || '').includes('no-store'), `sans cache (${detail.cache})`);
    dit(largeurJpeg(detail.debut) === 640, `question ouverte : le détail recadré, 640 px de large (${largeurJpeg(detail.debut)})`);
    const [sImg] = await api(A.page, 'POST', `/api/me/quiz/${QI}/answer`, { choice: 1 });
    const entiere = await image(A.page, `/api/me/quiz/${QI}/image?revele=1`);
    dit(sImg === 200 && entiere.statut === 200 && largeurJpeg(entiere.debut) === 960, `question close : l'image entière, 960 px (${entiere.statut}, ${largeurJpeg(entiere.debut)})`);

    // ===== 5. B, sans film vu ni critiqué : le coup de pouce de Michel, une seule fois =====
    const B = await membre(browser, 'b');
    B.id = sql(`select id from users where username = ${q(B.compte)}`).trim();
    B.soldeAvant = sql(`select credits from users where id = ${B.id}`).trim();
    comptes.push(B);
    dit(A.id !== B.id, `deux comptes distincts : A ${A.compte}, B ${B.compte}`);
    sql(`delete from quiz_questions where user_id = ${B.id}`);
    sql(`delete from credit_gifts where user_id = ${B.id}`);
    sql(`update notices set seen_at = CURRENT_TIMESTAMP where user_id = ${B.id} and seen_at is null`);
    dit(sql(`select (select count(*) from rentals where user_id = ${B.id}) + (select count(*) from reviews where user_id = ${B.id})`).trim() === '0', 'B : aucune location, aucune critique');
    const autre = await image(B.page, `/api/me/quiz/${QI}/image`);
    dit(autre.statut === 404, `B ne reçoit pas l'image d'une question de A (${autre.statut})`);
    sql(`update users set credits = 0 where id = ${B.id}`);
    await entre(B.page);
    await ouvreFiche(B.page, TITRE_L);
    await louerSansCredit(B.page, 'B');
    const cadeau = panneau(B.page).locator('[data-testid="borne-coup-de-pouce"]');
    await cadeau.waitFor({ timeout: 10000 }).catch(() => {});
    dit((await cadeau.count()) === 1, `le coup de pouce est proposé (« ${QZ.STARTER_BUTTON} »)`);
    dit((await panneau(B.page).getByText(`« ${QZ.STARTER_TEXT} »`, { exact: true }).count()) === 1, `le texte de Michel, mot pour mot : « ${QZ.STARTER_TEXT} »`);
    dit((await panneau(B.page).getByText(QZ.STARTER_SIGNATURE, { exact: true }).count()) === 1, `signé « ${QZ.STARTER_SIGNATURE} »`);
    dit((await panneau(B.page).locator('button', { hasText: exact(QZ.QUIZ_TEXTS.jouer) }).count()) === 0, 'pas de « Jouer » à la place');
    if (await cadeau.count()) await cadeau.first().tap();
    await confirmationPuisAnnuler(B.page, 'B');
    dit(sql(`select credits from users where id = ${B.id}`).trim() === '2', 'en base : solde 2');
    dit(sql(`select count(*) || '|' || coalesce(sum(amount), 0) from credit_gifts where user_id = ${B.id} and source = 'debutant'`).trim() === '1|2', 'en base : une ligne `debutant` de 2 crédits au registre');
    sql(`update users set credits = 0 where id = ${B.id}`);
    await entre(B.page);
    await ouvreFiche(B.page, TITRE_L);
    await louerSansCredit(B.page, 'B, de nouveau à zéro');
    const [sEtat, etat] = await api(B.page, 'GET', '/api/me/quiz');
    dit(sEtat === 200 && etat?.kind === 'ferme' && etat?.reason === 'aucun-film', `l'état du quiz : fermé, aucun film (${etat?.kind}, ${etat?.reason})`);
    await B.page.waitForTimeout(1500);
    dit((await panneau(B.page).locator('[data-testid="borne-coup-de-pouce"]').count()) === 0 && !(await panneau(B.page).textContent()).includes(QZ.STARTER_TEXT), 'plus de cadeau dans le panneau');
    const [sDeux] = await api(B.page, 'POST', '/api/me/quiz/coup-de-pouce');
    dit(sDeux === 409, `un second coup de pouce est refusé (${sDeux})`);
    dit(sql(`select credits from users where id = ${B.id}`).trim() === '0', 'en base : le solde reste à 0');

    // ===== 6. A : « Fermer » pendant « Un instant… » ne fait pas perdre d'essai en silence =====
    sql(`delete from quiz_questions where user_id = ${A.id}`);
    sql(`update users set credits = 0 where id = ${A.id}`);
    await entre(A.page);
    await ouvreFiche(A.page, TITRE_L);
    await louerSansCredit(A.page, 'A, scène 6');
    const jouer6 = panneau(A.page).locator('button', { hasText: exact(QZ.QUIZ_TEXTS.jouer) }).first();
    const fin6 = Date.now() + 5000;
    while ((await jouer6.getAttribute('aria-busy').catch(() => null)) !== 'false' && Date.now() < fin6) await A.page.waitForTimeout(100);
    // La question tarde (TMDB lent, réseau) : la demande est retenue 2,5 s avant de partir au serveur.
    const lente = async (route) => {
      if (route.request().method() === 'POST') await new Promise((r) => setTimeout(r, 2500));
      await route.continue().catch(() => {});
    };
    await A.page.route('**/api/me/quiz', lente);
    await jouer6.tap();
    const instant = ecranQuiz(A.page).getByText('Un instant…');
    await instant.waitFor({ timeout: 5000 }).catch(() => {});
    dit((await instant.count()) === 1, '« Jouer » : l\'écran du quiz dit « Un instant… » pendant que la question arrive');
    await ecranQuiz(A.page).locator('button', { hasText: exact(QZ.QUIZ_TEXTS.fermer) }).first().tap();
    await A.page.waitForTimeout(300);
    dit((await ecranQuiz(A.page).count()) === 0 && (await panneau(A.page).isVisible()), '« Fermer » pendant le chargement ramène au panneau');
    // La demande arrive quand même au serveur : la question est posée (elle compte dans les 3), ouverte.
    let posee = '';
    const finPose = Date.now() + 10000;
    while (!posee && Date.now() < finPose) {
      await A.page.waitForTimeout(250);
      posee = sql(`select id || '|' || deadline_ms || '|' || answer_index from quiz_questions where user_id = ${A.id} and outcome is null`).trim();
    }
    await A.page.unroute('**/api/me/quiz', lente);
    const [Q6, ECHEANCE6, BONNE6] = posee.split('|');
    dit(posee !== '', `en base : la question demandée avant « Fermer » est posée et ouverte (${Q6 || 'aucune'})`);
    if (posee) {
      const reponse6 = JSON.parse(sql(`select choices from quiz_questions where id = ${Q6}`))[Number(BONNE6)];
      const enonce6 = sql(`select prompt from quiz_questions where id = ${Q6}`).replace(/\n$/, '');
      // Avant la correction, la question arrivait hors écran et sa minuterie y répondait « temps écoulé » au bout de 20 s.
      const attente = Number(ECHEANCE6) + 1500 - Date.now();
      if (attente > 0) await A.page.waitForTimeout(attente);
      dit(sql(`select coalesce(outcome, 'ouverte') from quiz_questions where id = ${Q6}`).trim() === 'ouverte', 'passé ses 20 s, personne n\'a répondu à la place du visiteur : la question est toujours ouverte');
      // « Jouer » relit l'état : la question revient (à 0 s, close aussitôt en « temps écoulé »), ou son résultat périmé.
      await jouer6.tap();
      await ecranQuiz(A.page).waitFor({ timeout: 10000 }).catch(() => {});
      const temps6 = QZ.answerLine({ outcome: 'temps', answer: reponse6, credited: 0 });
      const texte6 = await texteApres(ecranQuiz(A.page), temps6);
      dit(texte6.includes(enonce6) && texte6.includes(temps6), `au « Jouer » suivant, la même question revient avec son résultat : « ${enonce6} » puis « ${temps6} »`);
      dit(sql(`select outcome from quiz_questions where id = ${Q6}`).trim() === 'temps', 'en base : close en « temps écoulé », sous les yeux du visiteur');
    }

    for (const c of comptes) dit(c.page.erreurs.length === 0, `aucune erreur de page côté ${c.compte}${c.page.erreurs.length ? ' : ' + c.page.erreurs.join(' | ') : ''}`);
  } finally {
    await browser.close().catch(() => {});
    // ----- Ménage : questions et dons des comptes de test, la location insérée, les soldes d'avant -----
    const etapes = comptes.length ? [
      `delete from quiz_questions where user_id in (${ids()})`,
      `delete from credit_gifts where user_id in (${ids()})`,
      ...comptes.map((c) => `update users set credits = ${Number(c.soldeAvant) || 0} where id = ${c.id}`),
    ] : [];
    if (locationS) etapes.push(`delete from rentals where id = ${locationS}`);
    for (const e of etapes) { try { sql(e); } catch (err) { console.error(`ménage : ${e} → ${err.message}`); ko += 1; } }
    const reste = sql(`select (select count(*) from quiz_questions where user_id in (${ids()})) + (select count(*) from credit_gifts where user_id in (${ids()})) + (select count(*) from rentals where id = ${locationS || 0})`).trim();
    const propre = reste === '0';
    console.log(`Ménage : ${propre ? 'fait' : `INCOMPLET (${reste} ligne(s))`} ; comptes ${comptes.map((c) => c.compte).join(', ') || '?'}`);
    if (!propre) ko += 1;
  }
  console.log(`${ok} OK, ${ko} échec(s)`);
  process.exit(ko ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
