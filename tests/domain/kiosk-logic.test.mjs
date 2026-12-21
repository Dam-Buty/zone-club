import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { readText } from '../helpers/repo.mjs';
import * as K from '../../src/components/kiosk/kiosk-logic.ts';
import * as VA from '../../src/components/kiosk/viewing-angle.ts';

const f = (id, title, extra = {}) => ({ id, title, overview: '', poster_path: `/p${id}.jpg`, backdrop_path: null,
  release_date: '2014-01-01', runtime: 100, vote_average: 0, genres: [], ...extra });
const AISLES = ['nouveautes','action','aventure','horreur','comedie','drame','thriller','policier','sf','animation','classiques','bizarre','romance'];
const empty = () => Object.fromEntries(AISLES.map(a => [a, []]));

test('BORNE: les onglets couvrent chaque rayon d\'AisleType une fois, plus « tous »', () => {
  const src = readText(path.join(process.cwd(), 'src/types/index.ts'));
  const fromTypes = src.match(/export type AisleType = ([^;]+);/)[1].match(/'([^']+)'/g).map(s => s.slice(1, -1)).sort();
  const ids = K.KIOSK_TABS.map(t => t.id);
  assert.deepEqual(ids.filter(i => i !== 'tous').sort(), fromTypes);
  assert.equal(ids[0], 'nouveautes');
  assert.equal(ids.at(-1), 'tous');
  assert.equal(new Set(ids).size, ids.length);
});
// Décision de Rusmir du 17/11/2026 : six rayons par page (la colonne des rayons prenait trop de
// hauteur) — trois pages, la dernière plus courte.
test('BORNE: trois pages de six onglets au plus', () => {
  const pages = K.tabPages();
  assert.deepEqual(pages.map(p => p.length), [6, 6, 2]);
  assert.equal(K.tabLabel('comedie'), 'Comédie');
});
test('BORNE: « tous » ne répète pas un film présent en rayon et en nouveauté', () => {
  const films = empty();
  films.action = [f(1, 'Zoulou'), f(2, 'Alien')];
  films.nouveautes = [f(2, 'Alien')];
  assert.deepEqual(K.filmsForTab(films, 'tous', 'alpha').map(x => x.id), [2, 1]);
  assert.deepEqual(K.filmsForTab(films, 'action', 'rayon').map(x => x.id), [1, 2]);
});
test('BORNE: tri par date, le plus récent d\'abord, et tri alphabétique insensible aux accents', () => {
  const films = empty();
  films.drame = [f(1, 'Écume', { release_date: '2001-01-01' }), f(2, 'Dune', { release_date: '2021-01-01' }), f(3, 'Fargo', { release_date: '1996-01-01' })];
  assert.deepEqual(K.filmsForTab(films, 'drame', 'date').map(x => x.id), [2, 1, 3]);
  assert.deepEqual(K.filmsForTab(films, 'drame', 'alpha').map(x => x.id), [2, 1, 3]);
});
test('BORNE: état du catalogue — chargement, puis indisponible après 8 s', () => {
  assert.equal(K.catalogState(12, 0), 'ready');
  assert.equal(K.catalogState(0, 7999), 'loading');
  assert.equal(K.catalogState(0, 8000), 'unavailable');
});
test('BORNE: jaquette — chemin du proxy, ou null sans affiche', () => {
  assert.equal(K.posterSrc({ poster_path: '/abc.jpg' }, 'w185'), '/api/poster/w185/abc.jpg');
  assert.equal(K.posterSrc({ poster_path: null }, 'w342'), null);
});
test('BORNE: libellés de la fiche', () => {
  assert.equal(K.formatRuntime(169), '2 h 49');
  assert.equal(K.formatRuntime(58), '58 min');
  assert.equal(K.formatRuntime(null), '—');
  assert.equal(K.releaseYear({ release_date: '2014-01-01' }), '2014');
  assert.equal(K.releaseYear({ release_date: '' }), '—');
  assert.equal(K.versionLabel({ vf: true, vo: true }), 'VF · VO');
  assert.equal(K.versionLabel({ vf: false, vo: true }), 'VO');
  assert.equal(K.versionLabel(null), '—');
  assert.equal(K.synopsisText('   '), 'Synopsis indisponible.');
  // Un film peut n'avoir aucun rayon (Film.aisle est nullable) : la fiche affiche un tiret.
  assert.equal(K.tabLabel(null), '—');
  assert.equal(K.tabLabel(undefined), '—');
});
test('BORNE: décision du bouton d\'action, par ordre de priorité', () => {
  const base = { isAuthenticated: true, isRented: false, isAvailable: true, playable: true, copiesLeft: 2, credits: 3, cost: 1 };
  assert.equal(K.rentAction({ ...base, isRented: true }), 'watch');
  assert.equal(K.rentAction({ ...base, isAuthenticated: false }), 'login');
  assert.equal(K.rentAction({ ...base, isAvailable: false }), 'unavailable');
  assert.equal(K.rentAction({ ...base, copiesLeft: 0 }), 'reserve', 'toutes louées : le visiteur connecté peut réserver');
  assert.equal(K.rentAction({ ...base, credits: 1, cost: 2 }), 'insufficient');
  assert.equal(K.rentAction({ ...base, copiesLeft: null }), 'rent');
});
// Réservations (livraison 4, tâche 3) : « Réserver » remplace « Toutes louées » pour un visiteur connecté, « Annuler ma
// réservation » quand il est en file ; une tenue se loue comme d'habitude. Le bouton suit `copiesLeft` (relecture de la
// tâche 2) : une tenue sans exemplaire libre (stock baissé par l'admin) ne propose pas « Louer ».
test('RÉSERVATION: le bouton d\'action d\'un film loué — réserver, annuler, louer sa tenue', () => {
  const base = { isAuthenticated: true, isRented: false, isAvailable: true, playable: true, copiesLeft: 0, credits: 3, cost: 1, reservation: null };
  assert.equal(K.rentAction(base), 'reserve');
  assert.equal(K.rentAction({ ...base, reservation: 'en-file' }), 'reserved');
  assert.equal(K.rentAction({ ...base, copiesLeft: 1, reservation: 'tenue' }), 'rent', 'sa tenue se loue');
  assert.equal(K.rentAction({ ...base, copiesLeft: 1, reservation: 'tenue', credits: 0 }), 'insufficient');
  assert.equal(K.rentAction({ ...base, copiesLeft: 0, reservation: 'tenue' }), 'out-of-stock', 'tenue mais stock baissé : pas de « Louer »');
  assert.equal(K.rentAction({ ...base, copiesLeft: 1, reservation: 'en-file' }), 'rent', 'en tête de file avec une copie revenue : le serveur la lui donne à la location');
  assert.equal(K.rentAction({ ...base, isAuthenticated: false }), 'login', 'un invité se connecte d\'abord');
  assert.equal(K.rentAction({ ...base, isRented: true, reservation: 'en-file' }), 'watch');
  assert.equal(K.rentAction({ ...base, playable: false }), 'unplayable', 'on ne réserve pas un film illisible');
  assert.equal(K.rentAction({ ...base, isAvailable: false }), 'unavailable');
});
// Contrôle des fichiers (spec 2026-11-19-versions-et-erreurs-de-lecture, § 6) : un film dont plus aucune version n'est
// lisible ne se loue pas, et la fiche le dit avant l'appui — à tout visiteur, connecté ou non (correctif 1 de la
// tâche 9 : un invité voyait « LOUER », était envoyé se connecter, et n'apprenait qu'ensuite que le film ne se loue pas).
test('BORNE: un film sans version lisible → « unplayable », juste après « unavailable »', () => {
  const base = { isAuthenticated: true, isRented: false, isAvailable: true, playable: false, copiesLeft: 2, credits: 3, cost: 1 };
  assert.equal(K.rentAction(base), 'unplayable');
  assert.equal(K.rentAction({ ...base, copiesLeft: 0 }), 'unplayable', 'avant le stock');
  assert.equal(K.rentAction({ ...base, credits: 0 }), 'unplayable', 'avant les crédits');
  assert.equal(K.rentAction({ ...base, isAvailable: false }), 'unavailable', 'après la disponibilité');
  assert.equal(K.rentAction({ ...base, isRented: true }), 'watch', 'une location en cours se regarde (le panneau dit le reste)');
});
test('BORNE: un invité apprend avant toute connexion qu\'un film ne se loue pas', () => {
  const guest = { isAuthenticated: false, isRented: false, isAvailable: true, playable: true, copiesLeft: 2, credits: 5, cost: 1 };
  assert.equal(K.rentAction({ ...guest, playable: false }), 'unplayable', 'sans version lisible : pas d\'envoi vers la connexion');
  assert.equal(K.rentAction({ ...guest, isAvailable: false }), 'unavailable', 'pas en rayon : pas d\'envoi vers la connexion');
  assert.equal(K.rentAction({ ...guest, isAvailable: false, playable: false }), 'unavailable');
  assert.equal(K.rentAction(guest), 'login', 'un film qui se loue demande toujours la connexion');
  assert.equal(K.rentAction({ ...guest, copiesLeft: 0 }), 'login', 'le stock se dit après la connexion, comme avant');
});
test('BORNE: un double appui ne lance qu\'une location', async () => {
  let rents = 0; let release;
  const deps = { rent: () => { rents++; return new Promise(r => { release = r; }); }, setMode: async () => {} };
  const lock = { busy: false };
  const first = K.rentFlow(deps, lock);
  assert.deepEqual(await K.rentFlow(deps, lock), { status: 'busy' });
  release();
  assert.deepEqual(await first, { status: 'ok' });
  assert.equal(rents, 1);
  assert.equal(lock.busy, false);
});
test('BORNE: un refus du serveur remonte son message et libère le verrou', async () => {
  const lock = { busy: false };
  // Un refus du serveur porte son code HTTP (ApiError) ; sans code, c'est une panne de liaison (voir plus bas).
  const res = await K.rentFlow({ rent: async () => { throw Object.assign(new Error('Non authentifié'), { status: 401 }); }, setMode: async () => {} }, lock);
  assert.deepEqual(res, { status: 'error', message: 'Non authentifié', httpStatus: 401 });
  assert.equal(lock.busy, false);
});
test('BORNE: un échec du mode de visionnage ne fait pas échouer la location', async () => {
  const res = await K.rentFlow({ rent: async () => {}, setMode: async () => { throw new Error('x'); } }, { busy: false });
  assert.deepEqual(res, { status: 'ok' });
});
test('BORNE: à l\'ouverture, l\'onglet est Nouveautés, ou le premier rayon qui a des films', () => {
  const films = empty();
  assert.equal(K.firstNonEmptyTab(films), 'nouveautes', 'catalogue vide : on reste sur Nouveautés');
  films.drame = [f(1, 'Fargo')];
  films.sf = [f(2, 'Alien')];
  assert.equal(K.firstNonEmptyTab(films), 'drame', 'ordre des onglets : Drame vient avant SF');
  films.nouveautes = [f(2, 'Alien')];
  assert.equal(K.firstNonEmptyTab(films), 'nouveautes');
});
test('BORNE: « crédit » s\'accorde — 0 et 1 au singulier', () => {
  assert.equal(K.creditsLabel(0), '0 crédit');
  assert.equal(K.creditsLabel(1), '1 crédit');
  assert.equal(K.creditsLabel(2), '2 crédits');
  assert.equal(K.creditsLabel(15), '15 crédits');
});
test('BORNE: échéance d\'une location, en français', () => {
  const expiresAt = Date.UTC(2026, 10, 19, 17, 42); // 19/11/2026 18:42 à Paris
  // R4 (revue finale) : espaces insécables entre le jour et le mois, et entre « à » et l'heure.
  assert.equal(K.formatUntil(expiresAt, 'Europe/Paris'), '19 novembre à 18:42');
});
test('BORNE R4: « 1er » pour le premier du mois, espaces insécables, heure de Paris par défaut', () => {
  const premier = Date.UTC(2026, 11, 1, 20, 40); // 1/12/2026 21:40 à Paris
  const deux = Date.UTC(2026, 11, 2, 8, 5); // 2/12/2026 09:05 à Paris
  assert.equal(K.formatUntil(premier, 'Europe/Paris'), '1er décembre à 21:40');
  assert.equal(K.formatUntil(deux, 'Europe/Paris'), '2 décembre à 09:05');
  // Minuit à Paris le 1er (23:30 UTC la veille) : le jour est celui de Paris.
  assert.equal(K.formatUntil(Date.UTC(2026, 10, 30, 23, 30), 'Europe/Paris'), '1er décembre à 00:30');
  assert.ok(K.formatUntil(premier, 'Europe/Paris').includes(' décembre à '), 'insécables présentes');
  // Sans fuseau : Europe/Paris, quel que soit celui de l'appareil (même heure sur la fiche et dans l'avis).
  const before = process.env.TZ;
  process.env.TZ = 'America/New_York';
  try {
    assert.equal(new Date(premier).getHours(), 15, 'l\'appareil est bien à New York');
    assert.equal(K.formatUntil(premier), '1er décembre à 21:40');
  } finally {
    if (before === undefined) delete process.env.TZ; else process.env.TZ = before;
  }
  // Un fuseau explicite reste honoré.
  assert.equal(K.formatUntil(premier, 'America/New_York'), '1er décembre à 15:40');
});

// ===== Recherche (partagée avec le Minitel) =====
import { searchFilms } from '../../src/utils/minitelSearch.ts';
test('BORNE: la recherche ignore la casse et les accents, exact d\'abord', () => {
  const films = [f(1, 'Les Évadés'), f(2, 'Evade'), f(3, 'Alien')];
  assert.deepEqual(searchFilms(films, 'évade').map(x => x.id), [2, 1]);
  assert.deepEqual(searchFilms(films, '   '), []);
});

// I2 (relecture finale) — annuler la connexion pendant qu'elle est en cours ne doit pas louer le
// film : la connexion aboutit après coup et rappelait l'action mise en attente.
test('BORNE: annuler la connexion oublie l\'action qui l\'avait demandée', () => {
  let rented = 0;
  const pending = K.createPendingAction();
  pending.set(() => { rented++; });
  pending.cancel();
  pending.take()?.();
  assert.equal(rented, 0, 'une connexion annulée ne doit pas déclencher la location');
});
test('BORNE: l\'action en attente n\'est reprise qu\'une fois, et la dernière demandée gagne', () => {
  let a = 0; let b = 0;
  const pending = K.createPendingAction();
  pending.set(() => { a++; });
  pending.set(() => { b++; });
  pending.take()?.();
  pending.take()?.();
  assert.deepEqual([a, b], [0, 1]);
  assert.equal(pending.take(), undefined);
});

// ===== Retours de Rusmir du 16/11/2026, après la relecture =====

test('BORNE: un refus de location garde le code du serveur ; « Se reconnecter » ne vaut que pour une session expirée', async () => {
  const refuse = (status, message) => K.rentFlow({ rent: async () => { throw Object.assign(new Error(message), status === null ? {} : { status }); }, setMode: async () => {} }, { busy: false });
  const expired = await refuse(401, 'Non authentifié');
  assert.deepEqual(expired, { status: 'error', message: 'Non authentifié', httpStatus: 401 });
  assert.equal(K.offersRelogin(expired), true);
  assert.equal(K.offersRelogin(await refuse(400, 'Crédits insuffisants')), false, 'un refus de crédits ou de stock ne propose pas de se reconnecter');
  assert.equal(K.offersRelogin(await refuse(null, 'Failed to fetch')), false, 'une panne de réseau non plus');
  assert.equal(K.offersRelogin({ status: 'ok' }), false);
});
test('BORNE: le catalogue est dit indisponible dès que son chargement a échoué, sans attendre 8 s', () => {
  assert.equal(K.catalogState(0, 500, false), 'loading');
  assert.equal(K.catalogState(0, 500, true), 'unavailable');
  assert.equal(K.catalogState(3, 500, true), 'ready', 'des films sont là : le catalogue est prêt');
  assert.equal(K.catalogState(0, K.CATALOG_WAIT_MS, false), 'unavailable', 'le plafond de 8 s reste le filet');
});
test('BORNE: le geste retour agit dans la borne et ne la quitte jamais', () => {
  const base = { playerOpen: false, noticeOpen: false, noticeClosable: true, authOpen: false, phrasePending: false, searchOpen: false };
  assert.equal(K.kioskBackAction(base), 'none', 'à la racine : rien, seul « quitter » sort');
  assert.equal(K.kioskBackAction({ ...base, searchOpen: true }), 'close-search');
  assert.equal(K.kioskBackAction({ ...base, searchOpen: true, authOpen: true }), 'cancel-auth', 'la connexion est au-dessus de la recherche');
  assert.equal(K.kioskBackAction({ ...base, authOpen: true, phrasePending: true }), 'none', 'la phrase de récupération ne se ferme pas d\'un geste');
  assert.equal(K.kioskBackAction({ ...base, searchOpen: true, noticeOpen: true }), 'close-notice', 'le message est au-dessus de tout');
  assert.equal(K.kioskBackAction({ ...base, noticeOpen: true, noticeClosable: false }), 'none', '« Catalogue indisponible » ne se ferme pas d\'un geste');
  assert.equal(K.kioskBackAction({ ...base, noticeOpen: true, searchOpen: true, playerOpen: true }), 'close-player', 'le lecteur d\'abord');
  // Table complète : aucune combinaison ne fait sortir de la borne.
  const allowed = new Set(['none', 'close-player', 'close-notice', 'cancel-auth', 'close-search']);
  for (let bits = 0; bits < 64; bits++) {
    const s2 = { playerOpen: !!(bits & 1), noticeOpen: !!(bits & 2), noticeClosable: !!(bits & 4), authOpen: !!(bits & 8), phrasePending: !!(bits & 16), searchOpen: !!(bits & 32) };
    assert.ok(allowed.has(K.kioskBackAction(s2)), JSON.stringify(s2));
  }
});
test('COMMANDE BORNE: le geste retour ferme l\'écran de commande et ramène à la recherche', () => {
  const base = { playerOpen: false, noticeOpen: false, noticeClosable: true, authOpen: false, phrasePending: false, searchOpen: false };
  assert.equal(K.kioskBackAction({ ...base, orderOpen: true }), 'close-order');
  assert.equal(K.kioskBackAction({ ...base, orderOpen: true, noticeOpen: true }), 'close-notice', 'la confirmation d\'abord');
  assert.equal(K.kioskBackAction({ ...base, orderOpen: true, authOpen: true }), 'cancel-auth', 'la connexion est au-dessus de la commande');
  assert.equal(K.kioskBackAction({ ...base, orderOpen: true, playerOpen: true }), 'close-player');
  assert.equal(K.kioskBackAction({ ...base, orderOpen: false }), 'none');
});
test('BORNE: le geste retour ferme la liste « Mes mains » avant le compte', () => {
  const base = { playerOpen: false, noticeOpen: false, noticeClosable: true, authOpen: false, phrasePending: false, searchOpen: false };
  assert.equal(K.kioskBackAction({ ...base, accountOpen: true, handsOpen: true }), 'close-hands');
  assert.equal(K.kioskBackAction({ ...base, accountOpen: true }), 'close-account');
  assert.equal(K.kioskBackAction({ ...base, noticeOpen: true, noticeClosable: true, accountOpen: true, handsOpen: true }), 'close-notice');
});
test('BORNE: sur un téléphone en paysage, la borne ne s\'affiche pas', () => {
  const phone = { coarsePointer: true, landscape: true, shortSide: 390 };
  assert.equal(K.hidesKioskInLandscape(phone), true);
  assert.equal(K.hidesKioskInLandscape({ ...phone, landscape: false }), false, 'à la verticale, la borne s\'affiche');
  assert.equal(K.hidesKioskInLandscape({ ...phone, coarsePointer: false }), false, 'une fenêtre de PC basse n\'est pas un téléphone');
  assert.equal(K.hidesKioskInLandscape({ ...phone, shortSide: 768 }), false, 'une tablette a la hauteur qu\'il faut');
});

// ===== Retouche visuelle du 16/11/2026 : la fiche donne le générique =====
test('BORNE: générique court de la fiche — deux réalisateurs et trois interprètes au plus', () => {
  assert.deepEqual(
    K.creditsLine(['Jordan Peele'], ['Daniel Kaluuya', 'Allison Williams', 'Bradley Whitford', 'Catherine Keener']),
    { by: 'Jordan Peele', cast: 'Daniel Kaluuya, Allison Williams, Bradley Whitford' },
  );
  assert.deepEqual(K.creditsLine(['Joel Coen', 'Ethan Coen', 'Un Troisième'], []), { by: 'Joel Coen, Ethan Coen', cast: null });
  assert.deepEqual(K.creditsLine([], ['  ', 'Sigourney Weaver']), { by: null, cast: 'Sigourney Weaver' });
});
test('BORNE: sans générique connu, la fiche n\'affiche pas de ligne vide', () => {
  assert.equal(K.creditsLine([], []), null);
  assert.equal(K.creditsLine(null, undefined), null);
  assert.equal(K.creditsLine(['', '  '], ['']), null);
});

// ===== Trame de la dalle : calée sur les pixels physiques de l'écran =====
test('BORNE: la trame de la dalle se cale sur un pixel physique, quelle que soit la densité', () => {
  assert.equal(K.lcdDevicePixel(1), '1px');
  assert.equal(K.lcdDevicePixel(2), '0.5px');
  // Pixel 9a : densité fractionnaire. Trois pas de trame doivent tomber sur trois pixels physiques
  // à mieux qu'un centième près sur toute la largeur de l'écran (~1000 px), sinon moirage.
  const step = parseFloat(K.lcdDevicePixel(2.625));
  assert.ok(Math.abs(step * 2.625 - 1) * 1000 < 0.01, `pas de ${step}px`);
});
test('BORNE: sans densité lisible, la trame retombe sur le pixel CSS', () => {
  for (const bad of [0, -2, NaN, Infinity, undefined]) assert.equal(K.lcdDevicePixel(bad), '1px');
});

// ===== Grille de la dalle : aussi serrée que l'écran le permet =====
test('BORNE: la grille de la dalle est aussi serrée que l\'écran le permet', () => {
  // Écran non dense : un pixel physique sur deux, on ne peut pas dessiner plus fin.
  assert.equal(K.lcdPitchInDevicePixels(1), 2);
  // Écrans denses : le pas reste voisin d'un pixel CSS et demi.
  assert.equal(K.lcdPitchInDevicePixels(2), 3);
  assert.equal(K.lcdPitchInDevicePixels(2.625), 4);
  assert.equal(K.lcdPitchInDevicePixels(3), 5);
  // Zoom arrière du navigateur : jamais moins de deux pixels physiques.
  assert.equal(K.lcdPitchInDevicePixels(0.75), 2);
});
test('BORNE: sans densité lisible, la grille prend le pas le plus serré', () => {
  for (const bad of [0, -2, NaN, Infinity, undefined]) assert.equal(K.lcdPitchInDevicePixels(bad), 2);
});

// ===== Bouton d'action : l'action d'un côté, le prix de l'autre =====
// Les libellés sont écrits normalement (« Louer ») : c'est la feuille de style qui met l'action
// principale en capitales, pour qu'un lecteur d'écran ne l'épelle pas.
test('BORNE: le bouton d\'action dit l\'action, le prix est donné à part et en toutes lettres', () => {
  assert.deepEqual(K.actionLabel('rent', 2, false), { text: 'Louer', price: '2 crédits' });
  assert.deepEqual(K.actionLabel('login', 1, false), { text: 'Louer', price: '1 crédit' });
  assert.deepEqual(K.actionLabel('insufficient', 3, false), { text: 'Louer', price: '3 crédits' });
});
test('BORNE: quand il n\'y a rien à payer, le bouton ne montre pas de prix', () => {
  assert.deepEqual(K.actionLabel('watch', 2, false), { text: 'Regarder', price: null });
  assert.deepEqual(K.actionLabel('unavailable', 2, false), { text: 'Indisponible', price: null });
  assert.deepEqual(K.actionLabel('unplayable', 2, false), { text: 'Indisponible', price: null });
  assert.deepEqual(K.actionLabel('out-of-stock', 2, false), { text: 'Toutes louées', price: null });
  assert.deepEqual(K.actionLabel('rent', 2, true), { text: 'Location…', price: null });
  assert.deepEqual(K.actionLabel('reserve', 2, false), { text: 'Réserver', price: null }, 'réserver ne coûte rien');
  assert.deepEqual(K.actionLabel('reserved', 2, false), { text: 'Annuler ma réservation', price: null });
});

// ===== Titre de la fiche : le plus grand corps qui tient =====
// Largeurs réelles mesurées sur le fichier de police (Big Shoulders Display, graisse 800), en em.
const TITRES_MESURES = [['Get Out', 2.68], ['Dernier train pour Busan', 9.02], ['Killers of the Flower Moon', 9.69], ["Confessions d'un homme dangereux", 13.39]];
test('BORNE: la largeur estimée d\'un titre suit sa largeur réelle sans jamais la sous-évaluer', () => {
  for (const [title, real] of TITRES_MESURES) {
    const est = K.titleWidthEm(title);
    assert.ok(est >= real && est <= real * 1.03, `${title} : estimé ${est.toFixed(2)} em pour ${real} em mesurés`);
  }
  assert.ok(K.titleWidthEm('日本') >= 1.2, 'un signe inconnu compte large, par prudence');
  assert.equal(K.titleWidthEm('  Get Out  '), K.titleWidthEm('Get Out'), 'les espaces autour ne comptent pas');
});
test('BORNE: le titre garde le plus grand corps qui tient sur sa ligne', () => {
  assert.equal(K.titleScale('Get Out'), 'lg');
  assert.equal(K.titleScale('Dernier train pour Busan'), 'lg', '54cqw à 6cqw de corps : il tient en grand');
  assert.equal(K.titleScale('Killers of the Flower Moon'), 'md', '9,69 em : une ligne, en corps moyen');
  assert.equal(K.titleScale('Il était une fois en Amérique'), 'md');
  assert.equal(K.titleScale("Confessions d'un homme dangereux"), 'sm', 'trop large pour une ligne : deux lignes, en petit');
});

// ===== Bande de jaquettes : une flèche s'éteint à l'extrémité où elle ne mène plus nulle part =====
test('BORNE: la bande sait si elle est à son début ou à son bout', () => {
  assert.deepEqual(K.railEdges(0, 289, 2570), { atStart: true, atEnd: false });
  assert.deepEqual(K.railEdges(1000, 289, 2570), { atStart: false, atEnd: false });
  assert.deepEqual(K.railEdges(2281, 289, 2570), { atStart: false, atEnd: true });
  assert.deepEqual(K.railEdges(2280.4, 289, 2570), { atStart: false, atEnd: true }, 'défilement fractionnaire (écran dense)');
  assert.deepEqual(K.railEdges(0, 289, 200), { atStart: true, atEnd: true }, 'rayon qui tient sans défiler');
});

// ===== Louer se confirme (décision de Rusmir du 17/11/2026) =====
test('BORNE: le message de confirmation dit le film, le prix et ce qui restera', () => {
  assert.deepEqual(K.confirmRentText({ title: 'Get Out', cost: 2, credits: 5 }), {
    title: 'Confirmer la location',
    body: '«\u00a0Get Out\u00a0» pour 2 crédits. Il vous restera 3 crédits.',
  });
  assert.equal(K.confirmRentText({ title: 'Dune', cost: 1, credits: 2 }).body, '«\u00a0Dune\u00a0» pour 1 crédit. Il vous restera 1 crédit.');
  assert.equal(K.confirmRentText({ title: 'Dune', cost: 2, credits: 2 }).body, '«\u00a0Dune\u00a0» pour 2 crédits. Il ne vous restera plus de crédit.');
  assert.equal(K.confirmRentText({ title: '  Dune  ', cost: 1, credits: 3 }).body.startsWith('«\u00a0Dune\u00a0»'), true, 'titre sans espaces autour');
});

// ===== Mise en page sur téléphone : planchers en pixels, trois K7 en bas (Rusmir, 17/11/2026) =====
const PHONES = { petitAndroid: 3.48, iPhoneSE: 3.56, iPhone16: 3.81, pixel9a: 3.99, grand: 4.28 };
test('BORNE: chaque commande garde sa taille minimale, quel que soit le téléphone', () => {
  for (const [name, q] of Object.entries(PHONES)) {
    const L = K.phoneLayout(q);
    assert.ok(L.navH * q >= 40 - 0.01, name + ' : Compte et Quitter, 40 px au moins');
    assert.ok(L.tabH * q >= 44 - 0.01, name + ' : onglets des rayons, 44 px au moins');
    assert.ok(L.btnH * q >= 48 - 0.01, name + ' : LOUER et Recherche, 48 px au moins');
  }
});
test('BORNE: tout tient dans l\'écran, et la bande montre trois K7 entières', () => {
  for (const [name, q] of Object.entries(PHONES)) {
    const L = K.phoneLayout(q);
    assert.ok(Math.abs(L.stripTop + L.stripH + 2.4 - 180) < 0.01, name + ' : la bande finit au bas de l\'écran');
    assert.ok(L.stripH >= 30 - 0.01, name + ' : la bande garde une hauteur correcte');
    assert.ok(2 * L.railPosterH + 1 <= 70.4 + 0.01, name + ' : trois jaquettes tiennent entre les flèches');
    if (L.showUnder) assert.ok(L.btnTop >= L.underTop + L.underH + 2 - 0.01, name + ' : LOUER sous le cadre « En bref »');
  }
});
test('BORNE: la description prend la place que la bande peut céder, les jaquettes restent correctes', () => {
  // Rusmir, 17/11/2026 : « laisser plus de place pour la description ».
  const pixel = K.phoneLayout(PHONES.pixel9a);
  assert.equal(pixel.synLines, 3, 'Pixel 9a : trois lignes de résumé, en texte agrandi');
  assert.ok(pixel.railPosterH * PHONES.pixel9a >= 118, 'Pixel 9a : jaquettes d\'au moins 118 px');
  assert.equal(K.phoneLayout(PHONES.iPhone16).synLines, 2, 'iPhone 16 : deux lignes');
  const small = K.phoneLayout(PHONES.petitAndroid);
  assert.equal(small.showUnder, true);
  assert.equal(small.synLines, 0, 'petit écran : le générique seul');
  assert.ok(small.railPosterH * PHONES.petitAndroid >= 110, 'petit écran : jaquettes d\'au moins 110 px');
  const big = K.phoneLayout(PHONES.grand);
  assert.equal(big.synLines, 4);
  assert.ok(big.railPosterH * PHONES.grand >= 135, 'grand téléphone : jaquettes d\'au moins 135 px');
});
test('BORNE: six rayons par page, « Suite » pour les autres (Rusmir, 17/11/2026)', () => {
  assert.equal(K.KIOSK_TAB_PAGE_SIZE, 6);
  const pages = K.tabPages();
  assert.ok(pages.every((page) => page.length <= 6));
  assert.deepEqual(pages.flat(), K.KIOSK_TABS.map((t) => t.id), 'tous les onglets, dans l\'ordre');
  const L = K.phoneLayout(PHONES.pixel9a);
  assert.ok(Math.abs(L.cardH - (7 * L.tabH + 1.8)) < 0.01, 'la fiche suit une colonne de sept boutons');
});
test('BORNE: sur un écran assez grand, rien ne change de taille', () => {
  const L = K.phoneLayout(6);
  assert.equal(L.navH, 7.6); assert.equal(L.tabH, 9.75); assert.equal(L.btnH, 12);
  const odd = K.phoneLayout(0);
  assert.ok(Object.values(odd).every((v) => typeof v === 'boolean' || Number.isFinite(v)), 'mesure absente : pas de NaN');
});

test('BORNE: le texte du cadre « En bref » est agrandi de 2 px sur téléphone (Rusmir, 17/11/2026)', () => {
  // « Le texte du descriptif mériterait une police 1 ou 2 px plus grande, on a du mal à lire. »
  for (const [name, q] of Object.entries(PHONES)) {
    const L = K.phoneLayout(q);
    assert.ok(Math.abs(L.synSize * q - (3.75 * q + 2)) < 0.01, name + ' : 2 px de plus qu\'avant');
  }
  assert.equal(K.phoneLayoutVars(K.phoneLayout(4))['--k-syn-size'], '4.25cqw');
});

// ===== Fiche détaillée d'un film (Rusmir, 17/11/2026) =====
test('FICHE: six rubriques, dans l\'ordre d\'une fiche de vidéoclub', () => {
  assert.deepEqual(K.DETAIL_TABS.map((t) => t.label), ['Résumé', 'Distribution', 'Équipe', 'Avis', 'Bande-annonce', 'À voir aussi']);
});
test('FICHE: étoiles d\'une note sur 5, arrondie à l\'étoile', () => {
  assert.equal(K.starsFor(4.2), '★★★★☆');
  assert.equal(K.starsFor(4.6), '★★★★★');
  assert.equal(K.starsFor(0), '☆☆☆☆☆');
  assert.equal(K.starsFor(7), '★★★★★', 'jamais plus de cinq');
});
test('FICHE: public conseillé, d\'après la classification française', () => {
  assert.equal(K.audienceLabel('12'), 'Dès 12 ans');
  assert.equal(K.audienceLabel('16'), 'Dès 16 ans');
  assert.equal(K.audienceLabel('U'), 'Tous publics');
  assert.equal(K.audienceLabel('TP'), 'Tous publics');
  assert.equal(K.audienceLabel(''), null);
  assert.equal(K.audienceLabel(null), null);
});
test('FICHE: date de sortie en toutes lettres', () => {
  assert.equal(K.frenchDate('2017-05-03'), '3 mai 2017');
  assert.equal(K.frenchDate('2001-12-01'), '1 décembre 2001');
  assert.equal(K.frenchDate('pas une date'), null);
  assert.equal(K.frenchDate(null), null);
});
test('FICHE: le geste retour ferme la fiche, après ce qui est au-dessus d\'elle', () => {
  const base = { playerOpen: false, noticeOpen: false, noticeClosable: true, authOpen: false, phrasePending: false, searchOpen: false };
  assert.equal(K.kioskBackAction({ ...base, detailOpen: true }), 'close-detail');
  assert.equal(K.kioskBackAction({ ...base, detailOpen: true, noticeOpen: true }), 'close-notice', 'la confirmation de location d\'abord');
  assert.equal(K.kioskBackAction({ ...base, detailOpen: true, playerOpen: true }), 'close-player');
  assert.equal(K.kioskBackAction(base), 'none', 'sans fiche ouverte, rien ne change');
  assert.equal(K.kioskBackAction({ ...base, detailOpen: true, trailerOpen: true }), 'close-trailer', 'la bande-annonce s\'arrête d\'abord, la fiche reste');
});

// ===== Jaquette 10 % plus grande, bouton « (i) Fiche film » à côté du titre (Rusmir, 17/11/2026) =====
test('BORNE: à côté du bouton « Fiche film », le corps du titre suit la place qui reste', () => {
  const titles = ['Get Out', 'Heat', 'Dernier train pour Busan', 'Killers of the Flower Moon', 'Il était une fois en Amérique', "Confessions d'un homme dangereux"];
  const rank = { lg: 0, md: 1, sm: 2 };
  for (const t of titles) {
    assert.equal(K.titleScale(t, 60.8), K.titleScale(t), t + ' : toute la largeur, comme avant');
    assert.ok(rank[K.titleScale(t, K.TITLE_W_WITH_INFO)] >= rank[K.titleScale(t)], t + ' : jamais plus grand dans moins de place');
  }
  // Bouton réduit de 30 % (24 → 16,8cqw), puis « Fiche film » → « Fiche », moins la largeur de « film »
  // mesurée dans le navigateur (4,13cqw) : 12,7cqw (Rusmir, 17/11/2026).
  assert.ok(Math.abs(K.TITLE_W_WITH_INFO - (60.8 - 12.7 - 1.6)) < 1e-9, 'le titre a la largeur que le bouton lui laisse');
  assert.equal(K.titleScale('Get Out', K.TITLE_W_WITH_INFO), 'lg');
  assert.equal(K.titleScale('Dernier train pour Busan', K.TITLE_W_WITH_INFO), 'sm', 'grand sur toute la largeur, petit à côté du bouton');
});

test('BORNE: jaquette de la fiche 10 % plus grande, sans toucher les valeurs de gauche ni le titre', () => {
  // « la jaquette elle-même devrait être 10 % plus grande » (Rusmir, 17/11/2026, sur son Pixel 9a).
  const before = (q) => Math.min(38, (K.phoneLayout(q).cardH - 26.7) / 1.5); // calcul d'avant
  for (const [name, q] of Object.entries(PHONES)) {
    const L = K.phoneLayout(q);
    assert.ok(L.posterW <= K.POSTER_MAX_W + 1e-9, name + ' : la jaquette ne passe pas sur les valeurs de gauche');
    assert.ok(L.posterW >= before(q) - 1e-9, name + ' : jamais plus petite qu\'avant');
    assert.ok(L.posterW <= before(q) * 1.1 + 1e-9, name + ' : 10 % de plus au plus');
    // Ardoise : 6,6cqw sous le haut de la fiche ; jaquette à 1,4cqw de son haut ; la ligne du titre
    // commence à 1,4 + (14,4 - 3,83) cqw de son bas ; 1cqw d'écart au moins.
    assert.ok(1.4 + L.posterW * 1.5 <= L.cardH - 6.6 - 1.4 - (14.4 - 3.83) - 1 + 1e-9, name + ' : au-dessus de la ligne du titre');
  }
  const pixel = K.phoneLayout(PHONES.pixel9a);
  assert.ok(Math.abs(pixel.posterW / before(PHONES.pixel9a) - 1.1) < 0.005, 'Pixel 9a : 10 % plus grande');
});

// ===== Effets de dalle de 2007 (Rusmir, 17/11/2026 : « je suis chaud pour les 4 ») =====
test('DALLE: la bande tourne à 25 images par seconde, avec un ralenti en fin de course', () => {
  assert.equal(K.KIOSK_FPS, 25);
  const steps = K.steppedScroll(0, 300, 240);
  assert.equal(steps.length, 6, '240 ms à 25 i/s : six images');
  assert.equal(steps.at(-1), 300, 'la dernière image est exactement la cible');
  for (let i = 1; i < steps.length; i++) assert.ok(steps[i] > steps[i - 1], 'toujours vers la cible');
  assert.ok(steps[0] > 300 / 6, 'ralenti en fin de course : la première image va plus loin qu\'un sixième');
  const back = K.steppedScroll(300, 0, 240);
  assert.equal(back.at(-1), 0);
  assert.ok(back[0] < 300);
  assert.deepEqual(K.steppedScroll(0, 300, 0), [300], 'durée nulle : on y va d\'un coup');
});

test('DALLE: l\'angle de vue ne tourne pas sous le lecteur, ni borne cachée, ni sans capteur, ni à mouvement réduit', () => {
  const base = { playerOpen: false, hidden: false, reducedMotion: false, hasSensor: true };
  assert.equal(VA.viewingAngleRuns(base), true, 'borne visible : actif');
  assert.equal(VA.viewingAngleRuns({ ...base, playerOpen: true }), false, 'le lecteur (et la télécommande) couvre la borne');
  assert.equal(VA.viewingAngleRuns({ ...base, hidden: true }), false, 'borne non visible (paysage)');
  assert.equal(VA.viewingAngleRuns({ ...base, reducedMotion: true }), false);
  assert.equal(VA.viewingAngleRuns({ ...base, hasSensor: false }), false);
});
test('DALLE: à la reprise après le lecteur, la première mesure donne un écart nul, puis l\'effet suit', () => {
  // L'œil d'avant la pause, tenu dans une autre posture : repartir de lui ferait sauter l'effet (dt = 0 -> il ne bouge pas).
  const before = VA.followView(null, 0, 45, 0, 16).eye;
  const stale = VA.followView(before, 0, 100, 20, 0);
  assert.ok(Math.abs(stale.dBeta) > 10, 'témoin : un œil périmé donne un grand écart');
  const first = VA.followView(VA.eyeOnResume(), 0, 100, 20, 0);
  assert.ok(Math.abs(first.dBeta) < 1e-9 && Math.abs(first.dGamma) < 1e-9, 'écart nul (au bruit flottant près)');
  const a = VA.viewingAngle(first.dBeta, first.dGamma);
  assert.equal(a.washOut + a.darken + a.warm + a.cool, 0);
  assert.ok(Math.abs(a.reflectX) < 1e-9 && Math.abs(a.reflectY) < 1e-9, 'le reflet ne saute pas');
  const next = VA.followView(first.eye, 0, 110, 20, 16);
  assert.ok(next.dBeta !== 0, 'ensuite l\'effet suit le geste');
});
test('DALLE: useViewingAngle consulte viewingAngleRuns et repart de eyeOnResume', () => {
  const src = readText('src/components/kiosk/KioskView.tsx');
  const hook = src.slice(src.indexOf('function useViewingAngle('), src.indexOf('function KioskRotate('));
  assert.match(hook, /viewingAngleRuns\(/);
  assert.match(hook, /eyeOnResume\(\)/);
  assert.match(src, /useViewingAngle\(screenRef, \{ playerOpen: isPlayerOpen/);
});
test('DALLE: l\'angle de vue d\'une TN — délavée vue d\'en dessus, assombrie vue d\'en dessous', () => {
  const zero = { washOut: 0, darken: 0, warm: 0, cool: 0, reflectX: 0, reflectY: 0 };
  assert.deepEqual(VA.viewingAngle(0, 0), zero);
  const small = VA.viewingAngle(3, -3);
  assert.equal(small.washOut + small.darken + small.warm + small.cool, 0, 'zone morte : tenir le téléphone ne bouge rien');
  const above = VA.viewingAngle(20, 0);
  assert.ok(above.washOut > 0 && above.darken === 0, 'vue d\'en dessus : délavée');
  const below = VA.viewingAngle(-20, 0);
  assert.ok(below.darken > 0 && below.washOut === 0, 'vue d\'en dessous : assombrie');
  assert.equal(VA.viewingAngle(90, 0).washOut, 1, 'plafonné');
  assert.ok(VA.viewingAngle(0, 20).warm > 0 && VA.viewingAngle(0, -20).cool > 0, 'de côté : la teinte glisse');
  assert.ok(VA.viewingAngle(20, -10).reflectY > 0 && VA.viewingAngle(20, -10).reflectX < 0, 'le reflet suit l\'inclinaison');
  assert.equal(VA.viewingAngle(0, 500).reflectX, 1, 'reflet plafonné');
  assert.deepEqual(VA.viewingAngle(NaN, Infinity), zero, 'mesure illisible : rien');
});

// Le capteur tel que Chrome le calcule (services/device/generic_sensor/orientation_util.cc, branches
// génériques), d'après l'orientation du téléphone : matrice appareil → monde, rangée par lignes.
const d2r = Math.PI / 180;
const mul3 = (a, b) => { const o = Array(9).fill(0); for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) o[i * 3 + j] += a[i * 3 + k] * b[k * 3 + j]; return o; };
const rotX = (deg) => { const c = Math.cos(deg * d2r), s = Math.sin(deg * d2r); return [1, 0, 0, 0, c, -s, 0, s, c]; };
const rotY = (deg) => { const c = Math.cos(deg * d2r), s = Math.sin(deg * d2r); return [c, 0, s, 0, 1, 0, -s, 0, c]; };
const rotZ = (deg) => { const c = Math.cos(deg * d2r), s = Math.sin(deg * d2r); return [c, -s, 0, s, c, 0, 0, 0, 1]; };
function chromeSensor(r) {
  let a, b, g;
  if (r[8] > 0) { a = Math.atan2(-r[1], r[4]); b = Math.asin(r[7]); g = Math.atan2(-r[6], r[8]); }
  else { a = Math.atan2(r[1], -r[4]); b = -Math.asin(r[7]); b += b >= 0 ? -Math.PI : Math.PI; g = Math.atan2(r[6], -r[8]); }
  if (a < 0) a += 2 * Math.PI;
  return { alpha: a / d2r, beta: b / d2r, gamma: g / d2r };
}
/** Passe une suite d'orientations dans followView, à 60 relevés par seconde ; rend les angles de vue. */
function replay(orientations) {
  let eye = null;
  return orientations.map((r, i) => {
    const s = chromeSensor(r);
    const step = VA.followView(eye, s.alpha, s.beta, s.gamma, i ? 1000 / 60 : 0);
    eye = step.eye;
    return step;
  });
}

test('DALLE: la première mesure est la position de face, une inclinaison se lit en degrés', () => {
  const first = VA.followView(null, 0, 45, 0, 16);
  assert.ok(Math.abs(first.dBeta) < 1e-9 && Math.abs(first.dGamma) < 1e-9, 'première mesure : rien ne bouge');
  const top = VA.followView(first.eye, 0, 55, 0, 0);
  assert.ok(Math.abs(top.dBeta - 10) < 0.5 && Math.abs(top.dGamma) < 0.5, `haut vers soi de 10° : ${top.dBeta}, ${top.dGamma}`);
  const side = VA.followView(first.eye, 0, 45, 15, 0);
  assert.ok(Math.abs(side.dGamma - 15) < 0.5 && Math.abs(side.dBeta) < 0.5, `penché de 15° : ${side.dBeta}, ${side.dGamma}`);
  assert.equal(VA.followView(first.eye, 0, NaN, 0, 16).eye, first.eye, 'mesure illisible : la référence ne bouge pas');
});

test('DALLE: allongé dans le canapé, pencher lentement l\'écran ne fait plus sauter le reflet', () => {
  // Rusmir, 25/11/2026 : téléphone « à 90-100° », un « mouvement lent » vers la gauche provoque le
  // « décrochage ». Le capteur passe de β 101,7 γ -86,7 à β 77,5 γ 90 : l'ancien calcul (un angle
  // par axe, référence suivie angle par angle) envoyait le reflet d'un bord à l'autre.
  const path = Array.from({ length: 361 }, (_, i) => mul3(rotX(100 - (12 * i) / 360), rotZ((-15 * i) / 360)));
  const steps = replay(path);
  let worst = 0;
  for (let i = 1; i < steps.length; i++) {
    const a = VA.viewingAngle(steps[i - 1].dBeta, steps[i - 1].dGamma);
    const b = VA.viewingAngle(steps[i].dBeta, steps[i].dGamma);
    worst = Math.max(worst, Math.abs(b.reflectX - a.reflectX) + Math.abs(b.reflectY - a.reflectY) + Math.abs(b.warm - a.warm) + Math.abs(b.cool - a.cool));
  }
  assert.ok(worst < 0.05, `plus grand saut en 1/60 s : ${worst}`);
  // Pencher l'écran dans son propre plan ne change pas l'angle sous lequel on le regarde.
  const last = steps.at(-1);
  assert.ok(Math.abs(last.dGamma) < 15, `de côté : ${last.dGamma}`);
});

test('DALLE: téléphone droit, le tourner comme une porte se voit ; le faire tourner dans son plan, non', () => {
  const upright = rotX(90);
  const door = replay([upright, mul3(rotZ(20), upright)]).at(-1);
  assert.ok(Math.abs(Math.abs(door.dGamma) - 20) < 1, `tourné de 20° autour de la verticale : ${door.dGamma}`);
  const wheel = replay([upright, mul3(upright, rotZ(20))]).at(-1);
  assert.ok(Math.abs(wheel.dGamma) < 1 && Math.abs(wheel.dBeta) < 1, `tourné dans son plan : ${wheel.dBeta}, ${wheel.dGamma}`);
});

test('DALLE: la position « de face » suit lentement la façon dont on tient le téléphone (8 s)', () => {
  const start = rotX(45);
  const held = mul3(start, rotY(20));
  const steps = replay([start, ...Array(8 * 60).fill(held)]);
  assert.ok(Math.abs(steps[1].dGamma - 20) < 0.5, 'un geste rapide se voit en entier');
  const ratio = steps.at(-1).dGamma / steps[1].dGamma;
  assert.ok(Math.abs(ratio - Math.exp(-1)) < 0.03, `au bout de 8 s il en reste e⁻¹ : ${ratio}`);
});

test('DALLE: l\'angle de vue se répartit jusqu\'à 60°, et la position de face revient en 8 s', () => {
  // Rusmir, 17/11/2026 : « la partie gyroscope devrait pouvoir avoir plus d'angle réaliste, le
  // mouvement est trop restreint ».
  assert.ok(VA.viewingAngle(35, 0).washOut < 0.6, 'à 35° l\'effet n\'est plus au maximum');
  assert.equal(VA.viewingAngle(60, 0).washOut, 1, 'plein effet à 60°');
  assert.ok(VA.viewingAngle(-45, 0).darken > VA.viewingAngle(-30, 0).darken, 'l\'effet croît encore au-delà de 30°');
  assert.ok(Math.abs(VA.viewingAngle(0, 30).reflectX - 0.5) < 1e-9, 'le reflet suit l\'inclinaison sur toute la plage');
});

// ===== Distribution de la K7, livraison 1 (spec 2026-11-17, § 7) =====
const H = 3600_000, D = 24 * H, M = 60_000;
test('DISTRIBUTION: échéance du panneau « Votre K7 est prête »', () => {
  const t = Date.UTC(2026, 10, 19, 17, 42);
  assert.equal(K.readyUntilText(t, 'Europe/Paris'), 'À rendre avant le 19\u00A0novembre à\u00A018:42');
});
test('DISTRIBUTION: temps restant d\'une location', () => {
  const now = Date.UTC(2026, 10, 17, 12, 0);
  assert.equal(K.timeLeftLabel(now + 2 * D + 4 * H + 10 * M, now), 'encore 2 j 4 h');
  assert.equal(K.timeLeftLabel(now + 2 * D + 20 * M, now), 'encore 2 j');
  assert.equal(K.timeLeftLabel(now + 3 * H + 5 * M, now), 'encore 3 h 05');
  assert.equal(K.timeLeftLabel(now + 42 * M, now), 'encore 42 min');
  assert.equal(K.timeLeftLabel(now + 20_000, now), 'encore 1 min');
  assert.equal(K.timeLeftLabel(now, now), 'expirée');
  assert.equal(K.timeLeftLabel(now - H, now), 'expirée');
});
test('DISTRIBUTION: lignes de « Mes locations », la plus proche de l\'échéance d\'abord', () => {
  const now = 0;
  const rows = K.rentalRows([{ filmId: 2, expiresAt: 5 * H }, { filmId: 9, expiresAt: 2 * H }],
    [{ id: 2, title: 'Get Out' }], now);
  assert.deepEqual(rows.map(r => r.filmId), [9, 2]);
  assert.equal(rows[0].title, 'Titre indisponible');
  assert.equal(rows[1].title, 'Get Out');
  assert.equal(rows[1].timeLeft, 'encore 5 h 00');
  assert.deepEqual(K.rentalRows([], [], now), []);
});
test('DISTRIBUTION: geste retour — rien pendant l\'attente, ferme le panneau puis le compte', () => {
  const base = { playerOpen: false, noticeOpen: false, noticeClosable: true, authOpen: false, phrasePending: false, searchOpen: false };
  assert.equal(K.kioskBackAction({ ...base, waiting: true }), 'none');
  assert.equal(K.kioskBackAction({ ...base, waiting: true, readyOpen: true }), 'none');
  assert.equal(K.kioskBackAction({ ...base, readyOpen: true, accountOpen: true }), 'close-ready');
  assert.equal(K.kioskBackAction({ ...base, accountOpen: true, detailOpen: true }), 'close-account');
  assert.equal(K.kioskBackAction({ ...base, playerOpen: true, readyOpen: true }), 'close-player');
  assert.equal(K.kioskBackAction({ ...base, noticeOpen: true, waiting: true }), 'close-notice');
});


// ===== « Mon compte » (spec 2026-11-17-borne-mon-compte, § 4) =====
const hist = (o = {}) => ({ filmId: 1, title: 'Get Out', posterUrl: '/p.jpg', rentedAt: 1000, returnedAt: 5000, isActive: false,
  expiresAt: 5000, watchProgress: 100, rewindClaimed: false, returnedEarly: false, returnDate: null, expiredDate: null, ...o });
test('COMPTE: l\'historique — rendu, expiré ou terminé, du plus récent au plus ancien, sans les locations en cours', () => {
  const rows = K.accountHistoryRows([
    hist({ filmId: 1, rentedAt: 1000, returnDate: 4000, rewindClaimed: true, returnedEarly: true }),
    hist({ filmId: 2, rentedAt: 3000, expiredDate: 6000 }),
    hist({ filmId: 3, rentedAt: 2000 }),
    hist({ filmId: 4, rentedAt: 9000, isActive: true }),
    hist({ filmId: 5, rentedAt: 500, title: null }),
  ], new Set(), {});
  assert.deepEqual(rows.map(r => r.filmId), [2, 3, 1, 5]);
  assert.deepEqual(rows[0].end, { kind: 'expiré', atMs: 6000 });
  assert.deepEqual(rows[1].end, { kind: 'terminée', atMs: null });
  assert.deepEqual(rows[2].end, { kind: 'rendu', atMs: 4000 });
  assert.equal(rows[2].rewound, true);
  assert.equal(rows[2].returnedEarly, true);
  assert.equal(rows[0].rewound, false);
  assert.equal(rows[3].title, 'Titre indisponible');
  assert.deepEqual(K.accountHistoryRows([], new Set(), {}), []);
});
test('COMPTE: l\'état de la critique d\'un film', () => {
  const elig = { 2: { allowed: true, reason: null, availableAtMs: null }, 3: { allowed: false, reason: 'Critique possible à partir du 19 novembre à 21:10', availableAtMs: 1 } };
  assert.deepEqual(K.reviewStateFor(1, new Set([1]), elig), { kind: 'publiée' });
  assert.deepEqual(K.reviewStateFor(2, new Set(), elig), { kind: 'possible' });
  assert.deepEqual(K.reviewStateFor(3, new Set(), elig), { kind: 'pas-encore', reason: 'Critique possible à partir du 19 novembre à 21:10' });
  assert.deepEqual(K.reviewStateFor(9, new Set(), elig), { kind: 'pas-encore', reason: 'Vous devez regarder au moins 80 % du film' });
});
test('CRITIQUE (borne): ce qui manque pour publier', async () => {
  // À côté du minimum de 144 (review-rules.ts) : kiosk-logic n'importe que des types.
  const { reviewFormCheck } = await import('../../src/utils/review-rules.ts');
  assert.equal(reviewFormCheck({ length: 143, ratings: [4, 4, 4] }), 'Encore 1 caractère');
  assert.equal(reviewFormCheck({ length: 100, ratings: [4, 4, 4] }), 'Encore 44 caractères');
  assert.equal(reviewFormCheck({ length: 144, ratings: [4, 0, 4] }), 'Donnez les trois notes');
  assert.equal(reviewFormCheck({ length: 144, ratings: [1, 5, 3] }), null);
});
test('CRITIQUE (borne): le geste retour ferme le formulaire avant le compte', () => {
  const base = { playerOpen: false, noticeOpen: false, noticeClosable: true, authOpen: false, phrasePending: false, searchOpen: false };
  assert.equal(K.kioskBackAction({ ...base, reviewOpen: true, accountOpen: true }), 'close-review');
});
// Tâche 6 du plan des versions : la liste « Version préférée » remplace le contenu de « Mon compte » ; le geste retour
// la referme d'abord (retour au compte), puis le compte.
test('VERSION PRÉFÉRÉE: le geste retour ferme la liste, puis le compte', () => {
  const base = { playerOpen: false, noticeOpen: false, noticeClosable: true, authOpen: false, phrasePending: false, searchOpen: false };
  assert.equal(K.kioskBackAction({ ...base, accountOpen: true, prefOpen: true }), 'close-pref', 'la liste d\'abord');
  assert.equal(K.kioskBackAction({ ...base, accountOpen: true, prefOpen: false }), 'close-account', 'liste fermée : le compte');
  assert.equal(K.kioskBackAction({ ...base, accountOpen: true, prefOpen: true, detailOpen: true, searchOpen: true }), 'close-pref', 'la liste passe avant ce qui est sous le compte');
  assert.equal(K.kioskBackAction({ ...base, accountOpen: true, prefOpen: true, noticeOpen: true }), 'close-notice', 'un message reste au-dessus');
  assert.equal(K.kioskBackAction({ ...base, accountOpen: true, prefOpen: true, playerOpen: true }), 'close-player', 'le lecteur reste au-dessus');
});
// Livraison 2, tâche 6 : la page « Administration » remplace le contenu de « Mon compte » ; le geste la referme
// d'abord (retour au compte), puis le compte.
test('ADMIN BORNE: le geste retour ferme l\'administration, puis le compte', () => {
  const base = { playerOpen: false, noticeOpen: false, noticeClosable: true, authOpen: false, phrasePending: false, searchOpen: false };
  assert.equal(K.kioskBackAction({ ...base, accountOpen: true, adminOpen: true }), 'close-admin', 'la page d\'abord');
  assert.equal(K.kioskBackAction({ ...base, accountOpen: true, adminOpen: false }), 'close-account', 'page fermée : le compte');
  assert.equal(K.kioskBackAction({ ...base, accountOpen: true, adminOpen: true, detailOpen: true, searchOpen: true }), 'close-admin', 'la page passe avant ce qui est sous le compte');
  assert.equal(K.kioskBackAction({ ...base, accountOpen: true, adminOpen: true, noticeOpen: true }), 'close-notice', 'un message reste au-dessus');
  assert.equal(K.kioskBackAction({ ...base, accountOpen: true, adminOpen: true, playerOpen: true }), 'close-player', 'le lecteur reste au-dessus');
  assert.equal(K.kioskBackAction({ ...base, accountOpen: true, adminOpen: true, reviewOpen: true }), 'close-review', 'la critique est au-dessus du compte');
});
test('PANNEAU: « Où voulez-vous regarder ? » dit où et comment', () => {
  assert.equal(K.watchHereLabel({ coarsePointer: true, shortSide: 412 }), 'Sur ce téléphone');
  assert.equal(K.watchHereLabel({ coarsePointer: true, shortSide: 820 }), 'Sur cette tablette');
  assert.equal(K.watchHereLabel({ coarsePointer: false, shortSide: 900 }), 'Sur cet ordinateur');
  assert.equal(K.tvMeansLabel(false), 'via Chromecast');
  assert.equal(K.tvMeansLabel(true), 'via AirPlay');
});

// ===== Refonte du Cast, tâche 7 : « Où voulez-vous regarder ? » pour chaque reprise de film =====
// docs/superpowers/specs/2026-11-18-cast-refonte-design.md, § 5.4 et § 5.5 point 6.
test('CAST BORNE: la TV a déjà ce film, ne répond plus pour lui ou vient de le finir → le lecteur ; sinon le panneau', () => {
  for (const view of ['remote', 'lost', 'ended']) assert.equal(K.watchEntry({ view }), 'remote', view);
  // Un autre film sur la TV, ou rien : on demande où regarder (le panneau, jamais l'invite du lecteur).
  for (const view of ['local', 'other-on-tv', 'choosing', 'connecting', 'loading']) assert.equal(K.watchEntry({ view }), 'choose', view);
});
test('CAST BORNE: « Sur ma télé » passe par AirPlay sur un appareil Apple qui le sait, par le Cast partout ailleurs', async () => {
  assert.equal(K.tvEntry({ airPlay: true }), 'airplay');
  assert.equal(K.tvEntry({ airPlay: false }), 'cast');
  // Avec la détection réelle (cast-on-open.ts), lue sur l'élément vidéo.
  const { appleAirPlay } = await import('../../src/utils/cast-on-open.ts');
  const picker = { webkitShowPlaybackTargetPicker() {} };
  const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
  const macChrome = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/157.0 Safari/537.36';
  const pixel = 'Mozilla/5.0 (Linux; Android 17; Pixel 9a) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/157.0 Mobile Safari/537.36';
  assert.equal(K.tvEntry({ airPlay: appleAirPlay(iphone, picker) }), 'airplay', 'Safari sur iPhone');
  assert.equal(K.tvEntry({ airPlay: appleAirPlay(macChrome, {}) }), 'cast', 'Chrome sur Mac : pas d\'AirPlay, le Cast');
  assert.equal(K.tvEntry({ airPlay: appleAirPlay(pixel, picker) }), 'cast', 'Android');
});
test('CAST BORNE: la barre du Cast écrit l\'état dans la casse de la borne, avec les mots de cast-labels', async () => {
  const { castChipLabel } = await import('../../src/cast/cast-labels.ts');
  assert.equal(K.kioskLabelCase(castChipLabel('remote')), 'Télécommande');
  assert.equal(K.kioskLabelCase(castChipLabel('lost')), 'La télé ne répond plus');
  assert.equal(K.kioskLabelCase(castChipLabel('ended')), 'Film terminé');
  assert.equal(K.kioskLabelCase(''), '');
});
test('CAST BORNE: « Sur ma télé » dit qu\'il remplacera le film que joue la TV, avant l\'appui (correctif 1)', async () => {
  const { castDeviceLabel } = await import('../../src/cast/cast-labels.ts');
  assert.equal(K.tvChoiceLine({ airPlay: false, replacing: null }), 'via Chromecast');
  assert.equal(K.tvChoiceLine({ airPlay: true, replacing: null }), 'via AirPlay');
  assert.equal(K.tvChoiceLine({ airPlay: false, replacing: { title: 'Dune : Deuxième partie', device: castDeviceLabel('Salon') } }), 'remplace Dune : Deuxième partie sur Salon');
  // Titre absent du catalogue de la borne, appareil sans nom connu (page rechargée).
  assert.equal(K.tvChoiceLine({ airPlay: false, replacing: { title: null, device: castDeviceLabel(null) } }), 'remplace un film sur la télé');
  assert.equal(K.tvChoiceLine({ airPlay: false, replacing: { title: '  ', device: castDeviceLabel('  ') } }), 'remplace un film sur la télé');
  // AirPlay ne passe pas par le Cast : il ne remplace rien sur la TV du Cast.
  assert.equal(K.tvChoiceLine({ airPlay: true, replacing: { title: 'Dune', device: 'Salon' } }), 'via AirPlay');
});
test('CAST BORNE: la barre du Cast dit ce que fait l\'appui, pour un lecteur d\'écran (correctif 1)', () => {
  // B14 : sans élision à faire (« de Une Affaire… ») : deux-points, le titre tel quel.
  assert.equal(K.castBarLabel('remote', 'Dune'), 'Ouvrir la télécommande : Dune');
  assert.equal(K.castBarLabel('remote', 'Une Affaire de famille'), 'Ouvrir la télécommande : Une Affaire de famille');
  assert.equal(K.castBarLabel('lost', 'Dune'), 'Dune : la télé ne répond plus, ouvrir');
  assert.equal(K.castBarLabel('ended', 'Dune'), 'Dune est terminé, ouvrir');
  for (const phase of ['idle', 'choosing', 'connecting', 'loading']) assert.equal(K.castBarLabel(phase, 'Dune'), null, phase);
});
test('CAST BORNE: « Location terminée » se montre lecteur fermé ; un lecteur resté ouvert sans location est d\'abord fermé', () => {
  // Le lecteur ne dessine rien sans location, mais reste « ouvert » : la borne, inerte sous lui, ne pourrait pas
  // faire fermer le message.
  assert.equal(K.rentalOverStep({ playerOpen: false, playerHasRental: false }), 'show');
  assert.equal(K.rentalOverStep({ playerOpen: false, playerHasRental: true }), 'show');
  assert.equal(K.rentalOverStep({ playerOpen: true, playerHasRental: false }), 'close-player');
  // Un autre film se regarde ici : le message attend que le lecteur se ferme.
  assert.equal(K.rentalOverStep({ playerOpen: true, playerHasRental: true }), 'wait');
});
test('CAST BORNE: location finie ou compte déconnecté — chacun son message (recette du 25/11)', () => {
  assert.deepEqual(K.castEndNotice('rental_over', 'Dune'), { title: 'Location terminée', body: '« Dune »' });
  assert.deepEqual(K.castEndNotice('rental_over', undefined), { title: 'Location terminée', body: undefined });
  // Déconnecté pendant un Cast : la location continue, le dire (décision de Rusmir du 25/11).
  assert.deepEqual(K.castEndNotice('logged_out', 'Dune'), {
    title: 'Vous êtes déconnecté', body: 'Le film sur la télé est arrêté. Votre location continue.',
  });
  // Les autres messages du Cast sont ceux du lecteur, pas de la borne.
  for (const code of [undefined, null, 'stopped_elsewhere', 'link_lost', 'tv_error', 'connect_failed']) {
    assert.equal(K.castEndNotice(code, 'Dune'), null, String(code));
  }
});
test('CAST BORNE: la barre du Cast prend sa place entre LOUER et la bande, sans rien pousser hors de l\'écran', () => {
  for (const [name, q] of Object.entries(PHONES)) {
    const L = K.phoneLayout(q, true);
    const plain = K.phoneLayout(q);
    assert.ok(L.castH * q >= 44 - 0.01, name + ' : barre de 44 px au moins');
    assert.ok(L.castTop >= L.btnTop + L.btnH + 1.8 - 0.01, name + ' : sous LOUER');
    assert.ok(L.stripTop >= L.castTop + L.castH + 1.8 - 0.01, name + ' : au-dessus de la bande, sans la recouvrir');
    assert.ok(Math.abs(L.stripTop + L.stripH + 2.4 - 180) < 0.01, name + ' : la bande finit au bas de l\'écran');
    assert.ok(L.stripH >= 30 - 0.01, name + ' : la bande garde une hauteur correcte');
    assert.ok(2 * L.railPosterH + 1 <= 70.4 + 0.01, name + ' : trois jaquettes tiennent entre les flèches');
    if (L.showUnder) assert.ok(L.btnTop >= L.underTop + L.underH + 2 - 0.01, name + ' : LOUER sous le cadre « En bref »');
    // Les commandes et la fiche ne bougent pas : seule la place du cadre « En bref » et de la bande se répartit.
    for (const k of ['navH', 'tabH', 'btnH', 'cardTop', 'cardH', 'underTop']) assert.equal(L[k], plain[k], `${name} : ${k}`);
    assert.ok(L.underH <= plain.underH, name + ' : le cadre « En bref » cède d\'abord');
  }
  // Sans barre, la mise en page validée le 17/11 ne change pas.
  assert.deepEqual(K.phoneLayout(PHONES.pixel9a, false), K.phoneLayout(PHONES.pixel9a));
  assert.equal(K.phoneLayout(PHONES.pixel9a).castH, 0, 'sans barre, aucune place réservée');
  assert.ok(Object.values(K.phoneLayout(0, true)).every((v) => typeof v === 'boolean' || Number.isFinite(v)), 'mesure absente : pas de NaN');
  const vars = K.phoneLayoutVars(K.phoneLayout(4, true));
  assert.equal(vars['--k-cast-h'], '11cqw');
  assert.ok(/cqw$/.test(vars['--k-cast-top']));
});

// ===== Versions, tâche 7 : la ligne « Version » du panneau, la question des sous-titres, le lancement =====
// docs/superpowers/specs/2026-11-19-versions-et-erreurs-de-lecture-design.md, § 4.1, 4.3 a et 4.4. Les décisions sont
// celles de la vraie fonction (decideVersion), pas des objets écrits à la main.
const VC = await import('../../src/utils/version-choice.ts');
const ALL = { vf: true, vo: true, fr: true, en: true };
const decide = (offer, filmChoice = null, pref = null) => VC.decideVersion({ offer, filmChoice, pref });

test('PANNEAU VERSION: une version jouable se lance sans question', () => {
  const d = decide(ALL);
  assert.equal(d.kind, 'play');
  assert.equal(K.readyLaunchStep(d, true), 'launch');
});
test('PANNEAU VERSION: une substitution écrite (VF demandée, film sans VF) se lance aussi sans question', () => {
  const d = decide({ vf: false, vo: true, fr: true, en: false }, null, VC.VF);
  assert.equal(d.kind, 'play');
  assert.equal(d.note, 'VOSTFR · VF indisponible pour ce film');
  assert.equal(K.readyLaunchStep(d, true), 'launch');
});
test('PANNEAU VERSION: VOSTFR préférée sur un film sans sous-titres français mais avec la VF → la question', () => {
  const d = decide({ vf: true, vo: true, fr: false, en: true }, null, VC.VOSTFR);
  assert.equal(d.kind, 'ask');
  assert.equal(K.readyLaunchStep(d, true), 'ask');
});
test('PANNEAU VERSION: la réponse rangée en choix du film, la même décision se lance sans reposer la question', () => {
  const offer = { vf: true, vo: true, fr: false, en: true };
  const asked = decide(offer, null, VC.VOSTFR);
  for (const answer of [asked.keep.version, asked.other.version]) {
    const again = decide(offer, answer, VC.VOSTFR);
    assert.equal(K.readyLaunchStep(again, true), 'launch', `réponse ${answer.audio}/${answer.subtitle}`);
    assert.equal(again.version, answer, 'la version de la réponse, telle quelle');
  }
});
test('PANNEAU VERSION: aucune piste lisible → refus, avec le message exact', () => {
  const d = decide({ vf: false, vo: false, fr: true, en: true });
  assert.equal(d.kind, 'none');
  assert.equal(K.readyLaunchStep(d, true), 'refuse');
  assert.equal(VC.NO_PLAYABLE_VERSION, "Ce film n'a aucune version lisible pour le moment.");
});

// Relecture d'ensemble de la partie A (m9) : la location disparue (échue, rendue) pendant que le panneau était ouvert
// donnait une décision « none » — la borne annonçait « aucune version lisible » pour un film qui en avait. Le panneau
// se ferme, quelle que soit la décision.
test('PANNEAU VERSION: la location n\'existe plus → le panneau se ferme, sans parler de version', () => {
  for (const d of [decide(ALL), decide({ vf: true, vo: true, fr: false, en: true }, null, VC.VOSTFR), decide({ vf: false, vo: false, fr: false, en: false })]) {
    assert.equal(K.readyLaunchStep(d, false), 'close', d.kind);
  }
  // Toujours louée : la décision tranche, comme avant.
  assert.equal(K.readyLaunchStep(decide({ vf: false, vo: false, fr: false, en: false }), true), 'refuse');
});

// Relecture d'ensemble de la partie A (m5) : le lecteur importait ce texte de la logique de la borne. Il vit avec la
// décision de version, d'où la borne et le lecteur le prennent tous deux.
test('PANNEAU VERSION: le texte d\'un film sans version lisible vit dans version-choice, la borne et le lecteur l\'en importent', () => {
  assert.equal('NO_PLAYABLE_VERSION' in K, false, 'kiosk-logic ne le définit plus');
  const src = (rel) => readText(path.join(process.cwd(), rel));
  assert.match(src('src/components/kiosk/kiosk-logic.ts'), /import \{ NO_PLAYABLE_VERSION, [^}]*\} from '\.\.\/\.\.\/utils\/version-choice\.ts';/);
  for (const rel of ['src/components/kiosk/KioskAction.tsx', 'src/components/kiosk/KioskView.tsx', 'src/components/player/usePlayerVersion.ts']) {
    const code = src(rel);
    assert.match(code, /import \{[^}]*\bNO_PLAYABLE_VERSION\b[^}]*\} from '\.\.\/\.\.\/utils\/version-choice'/, `${rel} l'importe de version-choice`);
    const fromKiosk = code.match(/import \{([^}]*)\} from '(?:\.\/|\.\.\/kiosk\/)kiosk-logic'/);
    assert.ok(!fromKiosk || !fromKiosk[1].includes('NO_PLAYABLE_VERSION'), `${rel} ne le prend plus dans kiosk-logic`);
  }
});

test('PANNEAU VERSION: la ligne d\'un film VF + VO dit « VF » et s\'ouvre, sans note', () => {
  assert.deepEqual(K.readyVersionRow(ALL, decide(ALL)), { text: 'VF', openable: true, note: null });
});
test('PANNEAU VERSION: la ligne suit le choix fait pour ce film', () => {
  assert.deepEqual(K.readyVersionRow(ALL, decide(ALL, VC.VOSTFR)), { text: 'VOSTFR', openable: true, note: null });
});
test('PANNEAU VERSION: la note de substitution s\'écrit sous la ligne', () => {
  const offer = { vf: false, vo: true, fr: true, en: false };
  assert.deepEqual(K.readyVersionRow(offer, decide(offer, null, VC.VF)), { text: 'VOSTFR', openable: true, note: 'VOSTFR · VF indisponible pour ce film' });
});
test('PANNEAU VERSION: un film à un seul couple le dit, sans rien à ouvrir', () => {
  const offer = { vf: false, vo: true, fr: false, en: false };
  assert.deepEqual(K.readyVersionRow(offer, decide(offer)), { text: 'VO · seule version de ce film', openable: false, note: null });
});
test('PANNEAU VERSION: question en attente → la ligne montre la version gardée par défaut, la question vient au lancement', () => {
  const offer = { vf: true, vo: true, fr: false, en: true };
  assert.deepEqual(K.readyVersionRow(offer, decide(offer, null, VC.VOSTFR)), { text: 'VO, sous-titres anglais', openable: true, note: null });
});
test('PANNEAU VERSION: rien de lisible → la ligne ne s\'ouvre pas et dit pourquoi', () => {
  const offer = { vf: false, vo: false, fr: false, en: false };
  assert.deepEqual(K.readyVersionRow(offer, decide(offer)), { text: '—', openable: false, note: "Ce film n'a aucune version lisible pour le moment." });
});

const BACK_BASE = { playerOpen: false, noticeOpen: false, noticeClosable: true, authOpen: false, phrasePending: false, searchOpen: false };
test('PANNEAU VERSION: geste retour — la question revient au panneau avant de le fermer', () => {
  assert.equal(K.kioskBackAction({ ...BACK_BASE, readyOpen: true, questionOpen: true }), 'close-question');
  assert.equal(K.kioskBackAction({ ...BACK_BASE, readyOpen: true, questionOpen: false }), 'close-ready');
});
test('PANNEAU VERSION: geste retour — la liste revient au panneau avant de le fermer', () => {
  assert.equal(K.kioskBackAction({ ...BACK_BASE, readyOpen: true, versionOpen: true }), 'close-version');
  assert.equal(K.kioskBackAction({ ...BACK_BASE, readyOpen: true, versionOpen: false }), 'close-ready');
});
test('PANNEAU VERSION: geste retour — la question passe avant la liste, et passe avant le compte resté dessous', () => {
  assert.equal(K.kioskBackAction({ ...BACK_BASE, readyOpen: true, versionOpen: true, questionOpen: true }), 'close-question');
  assert.equal(K.kioskBackAction({ ...BACK_BASE, readyOpen: true, versionOpen: true, accountOpen: true, prefOpen: true }), 'close-version');
});
test('PANNEAU VERSION: geste retour — le lecteur, un message et l\'attente restent au-dessus de la question et de la liste', () => {
  assert.equal(K.kioskBackAction({ ...BACK_BASE, readyOpen: true, questionOpen: true, playerOpen: true }), 'close-player');
  assert.equal(K.kioskBackAction({ ...BACK_BASE, readyOpen: true, versionOpen: true, noticeOpen: true }), 'close-notice');
  assert.equal(K.kioskBackAction({ ...BACK_BASE, waiting: true, questionOpen: true }), 'none');
});

// Livraison 2 de la distribution : pendant la vidéo, le geste retour la passe (spec 2026-11-17, § 5 et § 12).
test('BORNE: le geste retour pendant la vidéo de distribution saute au panneau, sans quitter la borne', () => {
  const base = { playerOpen: false, noticeOpen: false, noticeClosable: true, authOpen: false, phrasePending: false, searchOpen: false };
  assert.equal(K.kioskBackAction({ ...base, filmPlaying: true }), 'skip-film');
  assert.equal(K.kioskBackAction({ ...base, filmPlaying: true, detailOpen: true, searchOpen: true }), 'skip-film');
  assert.equal(K.kioskBackAction({ ...base, waiting: true }), 'none');
});

// ----- Batterie de tests du 25/11/2026 (testeur « location ») -----
test('BORNE: réponse perdue après la location — si elle est enregistrée, la borne continue comme une réussite', async () => {
  // Le serveur a débité et enregistré, mais sa réponse n'est jamais arrivée : la borne disait « Location impossible ».
  const perdue = () => { throw new Error('Connexion au serveur impossible.'); };          // aucune réponse : pas de statut HTTP
  const ok = await K.rentFlow({ rent: async () => perdue(), setMode: async () => {}, landed: async () => true }, { busy: false });
  assert.deepEqual(ok, { status: 'ok' });
  // Pas enregistrée (ou toujours pas de réseau pour le savoir) : un refus, qui renvoie vers « Mon compte ».
  for (const landed of [async () => false, async () => { throw new Error('toujours coupé'); }]) {
    const res = await K.rentFlow({ rent: async () => perdue(), setMode: async () => {}, landed }, { busy: false });
    assert.equal(res.status, 'error');
    assert.equal(res.httpStatus, null);
    assert.ok(res.message.includes('Mon compte'), res.message);
  }
});

test('BORNE: un refus du serveur n\'est jamais revérifié', async () => {
  let appels = 0;
  const res = await K.rentFlow({ rent: async () => { throw Object.assign(new Error('Crédits insuffisants'), { status: 400 }); }, setMode: async () => {}, landed: async () => { appels += 1; return true; } }, { busy: false });
  assert.equal(res.status, 'error');
  assert.equal(res.message, 'Crédits insuffisants');
  assert.equal(appels, 0, 'le serveur a répondu : sa réponse fait foi');
});

// Rusmir, 30/11/2026 : « le bouton quitter devrait demander une confirmation ».
test('BORNE: « Quitter » du haut demande confirmation (textes exacts), les autres sorties restent directes', () => {
  assert.deepEqual(K.QUIT_CONFIRM, {
    title: 'Quitter la borne ?',
    body: 'Vous revenez devant le vidéoclub. Vos locations et vos commandes restent dans votre compte.',
    confirm: 'Quitter',
    stay: 'Rester',
  });
  const view = readText(path.join(process.cwd(), 'src/components/kiosk/KioskView.tsx'));
  const navBtn = view.slice(view.indexOf('kNavHint : \'\'}`}'), view.indexOf('Quitter', view.indexOf('kNavHint : \'\'}`}')));
  assert.ok(navBtn.includes('onClick={askQuit}'), 'le bouton du haut ouvre la confirmation');
  assert.ok(!navBtn.includes('onClick={quit}'), 'le bouton du haut n\'appelle plus quit directement');
  assert.ok(view.includes('onQuit={quit}'), 'accueil et « tournez le téléphone » quittent toujours directement');
});
test('RETOUR: le panneau des crédits se ferme avant la fiche et le compte, après une critique', () => {
  const BASE = { playerOpen: false, noticeOpen: false, noticeClosable: true, authOpen: false, phrasePending: false, searchOpen: false };
  assert.equal(K.kioskBackAction({ ...BASE, creditHelpOpen: true, detailOpen: true, accountOpen: true }), 'close-credit-help');
  assert.equal(K.kioskBackAction({ ...BASE, creditHelpOpen: true, reviewOpen: true }), 'close-review');
  assert.equal(K.kioskBackAction({ ...BASE, creditHelpOpen: true, noticeOpen: true, noticeClosable: true }), 'close-notice');
});
