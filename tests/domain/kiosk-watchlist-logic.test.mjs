import test from 'node:test';
import assert from 'node:assert/strict';
import * as W from '../../src/components/kiosk/kiosk-watchlist-logic.ts';
import * as K from '../../src/components/kiosk/kiosk-logic.ts';

// Livraison 3, tâche 2 : « MA LISTE ☆ » dans l'ardoise de la vignette (décision de Rusmir du 30/11/2026).

test('MA LISTE: les textes de la liste, mot pour mot', () => {
  assert.ok(!('maListe' in W.WATCH_TEXTS), 'plus de texte « MA LISTE » (Rusmir, 01/12)');
  assert.equal(W.WATCH_TEXTS.liste, 'LISTE');
  assert.equal(W.WATCH_TEXTS.titre, 'À voir plus tard');
  assert.equal(W.WATCH_TEXTS.vide, 'Votre liste est vide. Touchez l\'étoile d\'un film pour l\'y ranger.');
  assert.equal(W.WATCH_TEXTS.plusDispo, 'Plus disponible');
  assert.equal(W.WATCH_TEXTS.retirer, 'Retirer');
  assert.equal(W.WATCH_TEXTS.erreurListe, 'Votre liste ne se charge pas. Réessayez plus tard.');
  assert.equal(W.WATCH_TEXTS.erreurBascule, 'La liste n\'a pas pu être mise à jour. Réessayez dans un instant.');
});

test('MA LISTE: le nom accessible dit ce que fera l\'appui', () => {
  assert.equal(W.watchLabel(false), 'Ajouter à ma liste « À voir plus tard »');
  assert.equal(W.watchLabel(true), 'Retirer de ma liste « À voir plus tard »');
});

test('MA LISTE: ranger ou retirer un film rend un nouvel ensemble, sans toucher l\'ancien', () => {
  const before = new Set([1, 2]);
  const added = W.withWatch(before, 3, true);
  assert.deepEqual([...added].sort(), [1, 2, 3]);
  assert.deepEqual([...before].sort(), [1, 2], 'l\'ancien ensemble est intact (état React)');
  assert.deepEqual([...W.withWatch(before, 2, false)], [1]);
  assert.equal(W.withWatch(before, 2, true), before, 'déjà rangé : le même ensemble, pas de rendu inutile');
  assert.equal(W.withWatch(before, 9, false), before, 'déjà absent : le même ensemble');
});

test('MA LISTE: la lecture du serveur garde les bascules arrivées après son départ, pour ce compte seulement', () => {
  const overrides = [
    { account: 7, filmId: 10, inList: true, seq: 3 }, // rangé après le départ de la lecture : gardé
    { account: 7, filmId: 11, inList: false, seq: 4 }, // retiré après : retiré
    { account: 7, filmId: 12, inList: false, seq: 1 }, // avant le départ : la lecture le dit déjà
    { account: 8, filmId: 13, inList: true, seq: 5 }, // un autre compte : ignoré
  ];
  const ids = W.mergeWatchIds([11, 12, 20], overrides, 7, 2);
  assert.deepEqual([...ids].sort((a, b) => a - b), [10, 12, 20]);
});

test('MA LISTE: la ligne a sa place entre « VF · VO » et « TITRE » sur tous les téléphones, sans chevauchement', () => {
  const PHONES = { petitAndroid: 3.48, iPhoneSE: 3.56, iPhone16: 3.81, pixel9a: 3.99, pixel9a412: 4, grand: 4.28, tablette: 6 };
  for (const [name, q] of Object.entries(PHONES)) {
    const L = K.phoneLayout(q);
    assert.ok(L.metaGap >= 0, `${name} : écart des étiquettes jamais négatif`);
    assert.ok(K.slateWatchGap(L.cardH, L.metaGap) >= K.watchRowRoom(q) - 1e-9, `${name} : place de la ligne « MA LISTE »`);
  }
  // Mesuré sur le Pixel 9a (412 × 915, 4 px par cqw) le 30/11 : 34 px entre « VF · VO » et « TITRE ».
  // (mesure prise avec l'écart d'origine des étiquettes)
  const pixel = K.phoneLayout(4);
  const roomy = 1.7 + Math.max(0, pixel.cardH - 80) / 6;
  assert.ok(Math.abs(K.slateWatchGap(pixel.cardH, roomy) * 4 - 34) < 1, 'le calcul suit la mesure');
});

test('MA LISTE: sur les téléphones courants, les étiquettes se resserrent d\'un pixel au plus pour le mot « LISTE »', () => {
  // Avant le mot « LISTE » (01/12/2026), l'ardoise de ces téléphones ne bougeait pas ; le mot couché demande un peu
  // plus de hauteur que l'étoile : chacun des quatre écarts perd au plus un pixel.
  for (const q of [3.48, 3.56, 3.81, 3.99, 4]) {
    const L = K.phoneLayout(q);
    const roomy = 1.7 + Math.max(0, L.cardH - 80) / 6;
    assert.ok(L.metaGap <= roomy + 1e-9 && (roomy - L.metaGap) * q <= 1 + 1e-9, `${q} px par cqw : ${((roomy - L.metaGap) * q).toFixed(2)} px de moins par écart`);
  }
});

// Livraison 3, tâche 3 : la section « À voir plus tard » de « Mon compte ».
test('Mon compte: une ligne disponible s\'ouvre, une ligne retirée du catalogue est grisée avec son étiquette', () => {
  assert.deepEqual(W.watchRow({ available: true }), { opens: true, tag: null });
  assert.deepEqual(W.watchRow({ available: false }), { opens: false, tag: 'Plus disponible' });
});

test('Session expirée: seul un 401 est reconnu', () => {
  assert.equal(W.isSessionExpired({ status: 401 }), true);
  assert.equal(W.isSessionExpired(Object.assign(new Error('x'), { status: 401 })), true);
  assert.equal(W.isSessionExpired({ status: 500 }), false);
  assert.equal(W.isSessionExpired(new Error('réseau')), false);
  assert.equal(W.isSessionExpired(null), false);
});

test('La cible de l\'étoile: rangé s\'il n\'y est pas, retiré sinon', () => {
  assert.equal(W.watchTarget(new Set([1, 2]), 3), true);
  assert.equal(W.watchTarget(new Set([1, 2]), 2), false);
});

// Livraison 3, tâche 4 : seul un échec réel de la lecture affiche « Votre liste ne se charge pas ».
test('Mon compte: une lecture en échec s\'affiche, une réponse sans objet ne change rien', () => {
  const items = [{ filmId: 1 }];
  assert.deepEqual(W.watchSectionUpdate({ kind: 'items', items }), { items, failed: false });
  assert.deepEqual(W.watchSectionUpdate({ kind: 'items', items: [] }), { items: [], failed: false });
  assert.deepEqual(W.watchSectionUpdate({ kind: 'failed' }), { items: null, failed: true });
  assert.equal(W.watchSectionUpdate({ kind: 'stale' }), null, 'autre compte ou personne de connecté : pas d\'erreur affichée');
});

test('Mon compte: la section passe par watchSectionUpdate, et le crochet distingue échec et réponse sans objet', async () => {
  const { readFile } = await import('node:fs/promises');
  const section = await readFile(new URL('../../src/components/kiosk/KioskWatchlistSection.tsx', import.meta.url), 'utf8');
  const hook = await readFile(new URL('../../src/components/kiosk/useWatchlist.ts', import.meta.url), 'utf8');
  assert.match(section, /watchSectionUpdate\(read\)/, 'la section décide par la fonction testée');
  assert.doesNotMatch(section, /=== null\);/, 'plus de « null = échec » dans la section');
  assert.doesNotMatch(hook, /return null/, 'le crochet ne rend plus null pour deux sens différents');
  assert.match(hook, /kind: 'failed'/);
  assert.match(hook, /kind: 'stale'/);
  assert.doesNotMatch(hook, /idsRef/, 'idsRef était mort (jamais lu)');
});

// Vague finale de la livraison 3.
test('Reprise après 401: on ne rejoue que pour le même compte (ou un départ inconnu), jamais sans connexion', () => {
  assert.equal(W.shouldResumeAfterLogin(7, 7), true);
  assert.equal(W.shouldResumeAfterLogin(7, 8), false, 'un autre compte ne reçoit pas la bascule du premier');
  assert.equal(W.shouldResumeAfterLogin(7, null), false);
  assert.equal(W.shouldResumeAfterLogin(null, 8), true, 'départ inconnu : on rejoue');
  assert.equal(W.shouldResumeAfterLogin(null, null), false);
});

test('Réponse périmée: une réponse arrivée pour un autre compte est ignorée', () => {
  assert.equal(W.isStaleRead(7, 7), false);
  assert.equal(W.isStaleRead(7, 8), true);
  assert.equal(W.isStaleRead(7, null), true);
});

test('Le crochet passe par shouldResumeAfterLogin et isStaleRead (un test échoue si on les retire)', async () => {
  const { readFile } = await import('node:fs/promises');
  const hook = await readFile(new URL('../../src/components/kiosk/useWatchlist.ts', import.meta.url), 'utf8');
  assert.match(hook, /shouldResumeAfterLogin\(account, currentAccount\(\)\)/);
  assert.equal((hook.match(/isStaleRead\(account, currentAccount\(\)\)/g) || []).length, 2, 'garde « autre compte » : succès et échec');
});
