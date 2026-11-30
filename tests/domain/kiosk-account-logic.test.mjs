// Le compte dans la borne : bonus de la semaine et fin d'une location (logique pure).
import test from 'node:test';
import assert from 'node:assert/strict';
import * as K from '../../src/components/kiosk/kiosk-account-logic.ts';

test('BORNE: la prochaine fin de location à surveiller', () => {
  const now = 1_000_000;
  assert.equal(K.nextRentalEnd([], now), null);
  assert.deepEqual(K.nextRentalEnd([{ filmId: 1, expiresAt: now + 9000 }, { filmId: 2, expiresAt: now + 3000 }], now), { filmId: 2, at: now + 3000 });
  // Une location déjà échue que le serveur n'a pas encore retirée : à traiter tout de suite, pas ignorée.
  assert.deepEqual(K.nextRentalEnd([{ filmId: 3, expiresAt: now - 5 }], now), { filmId: 3, at: now - 5 });
});

// ----- Le bonus de la semaine dans la borne (spec 2026-11-20-credits-au-moment-de-l-action, § 5.5 ; Rusmir, 25/11/2026) -----
test('BONUS: l\'état du bonus de la semaine, d\'après le serveur', () => {
  assert.deepEqual(K.bonusLine({ canClaim: true, amount: 3, code: 'available' }), { state: 'available', amount: 3 });
  assert.deepEqual(K.bonusLine({ canClaim: false, amount: 0, code: 'claimed' }), { state: 'claimed' });
  assert.deepEqual(K.bonusLine({ canClaim: false, amount: 0, code: 'enough' }), { state: 'enough' });
  // Un serveur d'avant le code : la phrase suffit à reconnaître les deux cas.
  assert.deepEqual(K.bonusLine({ canClaim: false, amount: 0, reason: 'Bonus déjà réclamé cette semaine' }), { state: 'claimed' });
  assert.deepEqual(K.bonusLine({ canClaim: false, amount: 0, reason: 'Solde >= 5 crédits' }), { state: 'enough' });
  assert.deepEqual(K.bonusLine(null), { state: 'unknown' });
  assert.deepEqual(K.bonusLine({ canClaim: false, amount: 0 }), { state: 'unknown' });
});

test('BONUS: la ligne de « Mon compte » dit toujours son état', () => {
  assert.equal(K.bonusLineText({ state: 'claimed' }), 'déjà reçu');
  assert.equal(K.bonusLineText({ state: 'enough' }), 'quand il vous reste moins de 5 crédits');
  assert.equal(K.bonusLineText({ state: 'unknown' }), 'indisponible pour l\'instant');
  assert.equal(K.bonusButtonLabel(3), 'Recevoir +3 crédits');
  assert.equal(K.bonusButtonLabel(1), 'Recevoir +1 crédit');
});

test('BONUS: « Crédits insuffisants » propose le bonus quand il attend, et seulement s\'il suffit', () => {
  const avec = K.insufficientText({ cost: 2, credits: 1, bonus: { state: 'available', amount: 3 } });
  assert.equal(avec.body, 'Ce film coûte 2 crédits. Vous en avez 1. Votre bonus de la semaine vous en offre 3.');
  assert.equal(avec.offer, 3);
  const sans = K.insufficientText({ cost: 2, credits: 1, bonus: { state: 'claimed' } });
  assert.equal(sans.body, 'Ce film coûte 2 crédits. Vous en avez 1.');
  assert.equal(sans.offer, null);
  // Un bonus qui ne suffirait pas à payer le film ne promet rien.
  assert.equal(K.insufficientText({ cost: 5, credits: 0, bonus: { state: 'available', amount: 3 } }).offer, null);
});

// ----- Rendre une K7 depuis la borne (Rusmir, 25/11/2026 : « on doit pouvoir rendre un film sur la borne ») -----
test('RENDRE: la question annonce le crédit seulement dans les 8 h, et l\'arrêt de la TV', () => {
  const H = 3_600_000;
  const now = 100 * H;
  const tot = K.returnConfirmText({ title: 'Alien', rentedAt: now - (8 * H - 60_000), nowMs: now, onTv: false });
  assert.equal(tot.title, 'Rendre « Alien »\u00a0?');
  assert.equal(tot.body, 'Rendue dans les 8 h qui suivent la location, elle vous rapporte 1 crédit. Vous ne pourrez plus la regarder sans la louer à nouveau.');
  const tard = K.returnConfirmText({ title: 'Alien', rentedAt: now - (8 * H + 60_000), nowMs: now, onTv: true });
  assert.equal(tard.body, 'Vous ne pourrez plus la regarder sans la louer à nouveau. Le film sur la télé sera arrêté.');
  // Un rembobinage en cours est arrêté par le retour : on le dit.
  const rw = K.returnConfirmText({ title: 'Alien', rentedAt: null, nowMs: now, onTv: false, rewinding: true });
  assert.ok(rw.body.endsWith('Le rembobinage en cours sera arrêté, sans crédit.'));
  assert.ok(!K.returnConfirmText({ title: 'Alien', rentedAt: null, nowMs: now, onTv: false, rewinding: false }).body.includes('rembobinage'));
  // Date de location inconnue : on ne promet rien.
  assert.ok(!K.returnConfirmText({ title: 'Alien', rentedAt: null, nowMs: now, onTv: false }).body.includes('crédit'));
});

test('RENDRE: le message qui suit dit ce que le serveur a décidé', () => {
  assert.deepEqual(K.returnDoneText({ earlyReturnCredit: true }, false), { title: 'K7 rendue', body: 'Rendue en avance : +1 crédit.' });
  assert.deepEqual(K.returnDoneText({ earlyReturnCredit: false }, false), { title: 'K7 rendue', body: undefined });
  assert.deepEqual(K.returnDoneText({ earlyReturnCredit: false }, true), { title: 'K7 rendue', body: 'Le film sur la télé est arrêté.' });
  assert.deepEqual(K.returnDoneText(null, true), { title: "Le retour n'a pas abouti", body: 'Réessayez dans un instant.' });
});

// ----- Fin du retour : la proposition de critique -----
test('RETOUR: ce que la fin du retour propose pour la critique', () => {
  assert.deepEqual(K.returnReviewOffer({ kind: 'possible' }), { kind: 'write' });
  assert.deepEqual(K.returnReviewOffer({ kind: 'pas-encore', reason: 'Critique possible à partir du 27 novembre à 21:10' }),
    { kind: 'later', reason: 'Critique possible à partir du 27 novembre à 21:10' });
  assert.equal(K.returnReviewOffer({ kind: 'publiée' }), null);
  // Échec (location échue entre-temps) : le message d'échec, jamais « K7 rendue ».
  assert.equal(K.returnDoneText(null, false).title, "Le retour n'a pas abouti");
});

// ----- La proposition à l'arrivée -----
const pr = (filmId, p, done, extra = {}) => ({ filmId, rentedAt: 1000 + filmId, watchProgress: p, watchCompletedAt: done, rewindClaimed: false, ...extra });

test('ARRIVÉE: qui proposer — vu à 80 %, une fois par location, le plus récemment fini', () => {
  assert.equal(K.returnPromptCandidate([pr(1, 79, null)], new Set(), 7), null);
  assert.equal(K.returnPromptCandidate([pr(1, 80, 50), pr(2, 95, 90)], new Set(), 7).filmId, 2, 'le plus récemment fini');
  assert.equal(K.returnPromptCandidate([pr(1, 80, null), pr(2, 90, 5)], new Set(), 7).filmId, 2, 'null = le plus ancien');
  assert.equal(K.returnPromptCandidate([pr(2, 95, 90)], new Set([K.returnPromptKey(7, 2, 1002)]), 7), null, 'une fois par location');
  assert.equal(K.returnPromptKey(7, 2, 1002), '7:2:1002');
});

test('ARRIVÉE: un film que la TV joue encore n\'est jamais proposé', () => {
  assert.equal(K.returnPromptCandidate([pr(2, 95, 90)], new Set(), 7, 2), null);
  assert.equal(K.returnPromptCandidate([pr(1, 80, 50), pr(2, 95, 90)], new Set(), 7, 2).filmId, 1, 'on propose le suivant');
  assert.equal(K.returnPromptCandidate([pr(2, 95, 90)], new Set(), 7, null).filmId, 2);
});

test('REMBOBINER: le texte quand un autre rembobinage tourne', () => {
  assert.deepEqual(K.rewindBusyText('Alien'), { title: 'Un rembobinage est déjà en cours', body: "« Alien » se rembobine. Attendez qu'il se termine." });
});

test('ARRIVÉE: le stockage qui lève ne casse rien', () => {
  const boom = { getItem() { throw new Error('x'); }, setItem() { throw new Error('x'); } };
  assert.deepEqual([...K.readAsked(boom)], []);
  K.rememberAsked(boom, 'k');
  assert.deepEqual([...K.readAsked(null)], []);
  assert.deepEqual([...K.readAsked({ getItem: () => 'pas du json' })], []);
  const mem = new Map();
  const s = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
  K.rememberAsked(s, 'a'); K.rememberAsked(s, 'b');
  assert.deepEqual([...K.readAsked(s)].sort(), ['a', 'b']);
  assert.ok(mem.has('zone-borne-retour-demande'));
});

test('ARRIVÉE: le texte ne promet que des crédits vrais', () => {
  const t = K.returnPromptText({ title: 'Alien', rentedAt: 0, nowMs: 9 * 3_600_000, rewound: false, review: { kind: 'possible' } });
  assert.equal(t.title, 'Vous avez fini « Alien »\u00a0?', 'espace insécable avant le point d\'interrogation');
  assert.equal(t.body, 'Rendez la K7 à la borne :');
  assert.deepEqual(t.lines, ["rembobinez-la d'abord dans « Mon compte » : +1 crédit", 'votre critique ensuite : +1 crédit']);
  const e = K.returnPromptText({ title: 'A', rentedAt: 0, nowMs: 3_600_000, rewound: true, review: { kind: 'publiée' } });
  assert.deepEqual(e.lines, ['rendue avant 8 h : +1 crédit']);
});

test('REMBOBINER: soixante secondes, et seulement un film vu à 80 % pas encore rembobiné', () => {
  assert.equal(K.REWIND_MS, 60_000);
  assert.deepEqual(K.REWIND_SOUNDS, { rewind: null, robot: null });
  assert.equal(K.canRewind({ watchProgress: 80, rewindClaimed: false }), true);
  assert.equal(K.canRewind({ watchProgress: 79, rewindClaimed: false }), false);
  assert.equal(K.canRewind({ watchProgress: 100, rewindClaimed: true }), false);
  assert.equal(K.canRewind(undefined), false);
});

// ----- La ligne « Notifications » de « Mon compte » (spec 2026-11-30, § 4) -----
test('NOTIFICATIONS: une ligne par état', () => {
  assert.deepEqual(K.notificationsLine('activees'), { text: 'Notifications : activées sur cet appareil.', action: 'desactiver', test: true });
  assert.deepEqual(K.notificationsLine('desactivees'), {
    text: 'Notifications : désactivées. Activez-les pour être prévenu sur cet appareil quand un film commandé arrive ou quand un film réservé revient.',
    action: 'activer',
    test: false,
  });
  assert.deepEqual(K.notificationsLine('refusees'), {
    text: 'Notifications : refusées par le navigateur. Pour les recevoir, autorisez-les pour ce site dans les réglages du navigateur.',
    action: null,
    test: false,
  });
  assert.deepEqual(K.notificationsLine('ecran-accueil'), {
    text: "Notifications : sur iPhone et iPad, il faut d'abord ajouter Zone Club à l'écran d'accueil (bouton Partager, puis « Sur l'écran d'accueil »).",
    action: null,
    test: false,
  });
  assert.deepEqual(K.notificationsLine('non-pris-en-charge'), { text: 'Notifications : ce navigateur ne les reçoit pas.', action: null, test: false });
  assert.deepEqual(K.notificationsLine('indisponible'), { text: 'Notifications : pas encore disponibles sur Zone Club.', action: null, test: false });
});

test('NOTIFICATIONS: les boutons et les messages de retour', () => {
  assert.equal(K.NOTIF_LABELS.activer, 'Activer');
  assert.equal(K.NOTIF_LABELS.desactiver, 'Désactiver');
  assert.equal(K.NOTIF_LABELS.essai, 'Envoyer un essai');
  assert.equal(K.NOTIF_MESSAGES.testSent, 'Essai envoyé : la notification arrive dans quelques secondes.');
  assert.equal(K.NOTIF_MESSAGES.testLimited, 'Un essai par minute.');
  assert.equal(K.NOTIF_MESSAGES.testFailed, "L'essai n'est pas parti. Réessayez dans un instant.");
  assert.equal(K.NOTIF_MESSAGES.enableFailed, "L'activation n'a pas abouti. Réessayez.");
});

// ----- L'avis à l'arrivée (spec 2026-11-30, § 4) -----
const avis = (o = {}) => ({ id: 1, kind: 'commande_disponible', filmId: 7, title: 'Alien est arrivé', body: 'Il est au catalogue.', createdAt: '2026-11-30 10:00:00', ...o });

test('AVIS BORNE: essai', () => {
  assert.deepEqual(K.noticeView(avis({ kind: 'essai', filmId: null }), false), {
    title: "Notification d'essai",
    body: "Si la notification est arrivée sur votre téléphone, tout fonctionne. Cet avis ne s'affiche qu'une fois.",
    primary: 'fermer',
    secondary: false,
  });
  // Même avec un film au catalogue, l'essai n'a qu'un bouton.
  assert.equal(K.noticeView(avis({ kind: 'essai', filmId: 7 }), true).secondary, false);
});

test('AVIS BORNE: film au catalogue → Voir la fiche / Plus tard', () => {
  assert.deepEqual(K.noticeView(avis(), true), { title: 'Alien est arrivé', body: 'Il est au catalogue.', primary: 'voir', secondary: true });
  assert.deepEqual(K.NOTICE_LABELS, { voir: 'Voir la fiche', later: 'Plus tard', fermer: 'Fermer' });
});

test('AVIS BORNE: film absent → Fermer', () => {
  assert.deepEqual(K.noticeView(avis(), false), { title: 'Alien est arrivé', body: 'Il est au catalogue.', primary: 'fermer', secondary: false });
  assert.equal(K.noticeView(avis({ filmId: null }), true).primary, 'fermer');
});

test("ESSAI: l'avis d'essai et le message « aucun appareil »", () => {
  assert.equal(K.NOTIF_MESSAGES.testNone, "Aucun appareil n'a reçu l'essai. Désactivez puis réactivez les notifications, puis réessayez.");
  const v = K.noticeView({ id: 1, kind: 'essai', filmId: null, title: 'Zone Club', body: 'x', createdAt: '2026-11-30 10:00:00' }, false);
  assert.equal(v.title, "Notification d'essai");
  assert.equal(v.body, "Si la notification est arrivée sur votre téléphone, tout fonctionne. Cet avis ne s'affiche qu'une fois.");
  assert.equal(v.primary, 'fermer');
});

test("COMPTE: la section Notifications attend la première lecture ; l'essai ne part pas deux fois", async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../../src/components/kiosk/KioskAccount.tsx', import.meta.url), 'utf8');
  assert.match(src, /useState<PushState \| null>\(null\)/);
  assert.match(src, /pushState === null \? null : notificationsLine\(pushState\)/);
  assert.match(src, /\{notif && \(/);
  assert.match(src, /useRef\(false\)/);
  const i = src.indexOf('const runNotif');
  const corps = src.slice(i, i + 700);
  assert.match(corps, /if \(notifRunning\.current\) return;\s*notifRunning\.current = true;/);
  assert.match(src, /notifRunning\.current = false;\s*setNotifBusy\(false\)/);
});
