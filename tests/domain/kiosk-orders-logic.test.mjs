import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as O from '../../src/components/kiosk/kiosk-orders-logic.ts';

// Livraison 2, tâche 4 : commander un film absent depuis la recherche de la borne.

const row = (o = {}) => ({ available: false, filmId: null, requested: false, mine: false, ...o });

test('COMMANDE BORNE: le bouton de chaque résultat suit son état', () => {
  assert.equal(O.orderRowAction(row({ available: true, filmId: 12 })), 'voir', 'au catalogue et visible : sa fiche');
  assert.equal(O.orderRowAction(row({ requested: true, mine: true })), 'commande', 'déjà commandé par ce compte : une étiquette');
  assert.equal(O.orderRowAction(row({ requested: true })), 'rejoindre', 'commandé par un autre : me prévenir aussi');
  assert.equal(O.orderRowAction(row()), 'commander', 'inconnu du vidéoclub : commander');
});

test('COMMANDE BORNE: les cas mêlés suivent l\'ordre du serveur (disponible, puis déjà demandeur)', () => {
  assert.equal(O.orderRowAction(row({ available: true, filmId: 12, requested: true, mine: true })), 'voir', 'arrivé : la fiche, plus l\'étiquette');
  assert.equal(O.orderRowAction(row({ filmId: 12 })), 'rejoindre', 'au catalogue mais pas encore visible : sa préparation se rejoint');
  assert.equal(O.orderRowAction(row({ filmId: 12, requested: true, mine: true })), 'commande');
  assert.equal(O.orderRowAction(row({ available: true, filmId: null })), 'commander', 'sans film retrouvé, pas de fiche à ouvrir');
});

test('COMMANDE BORNE: les textes, mot pour mot', () => {
  assert.deepEqual(O.ORDER_TEXTS, {
    titre: 'Commander un film',
    aide: 'Tapez le titre du film que vous voulez voir arriver au vidéoclub.',
    recherche: 'Recherche…',
    aucun: 'Aucun film trouvé pour « {q} ».',
    erreur: 'La recherche ne répond pas. Réessayez dans un instant.',
    voir: 'Voir la fiche',
    commande: 'Déjà commandé par vous',
    rejoindre: 'Déjà commandé — me prévenir aussi',
    commander: 'Commander',
    confirmerTitre: 'Commander « {titre} » ?',
    confirmerTexte: 'Le vidéoclub va le chercher. Vous serez prévenu ici, dans la borne, quand il sera arrivé. La commande ne coûte aucun crédit.',
    okTitre: 'C\'est noté',
    okTexte: 'Vous serez prévenu ici, dans la borne, quand « {titre} » sera arrivé.',
    limite: 'Vous avez déjà 5 commandes en attente. Attendez qu\'une arrive avant d\'en passer une autre.',
    echec: 'La commande n\'est pas partie. Réessayez dans un instant.',
  });
  assert.equal(O.orderText('aucun', { q: 'Alien' }), 'Aucun film trouvé pour « Alien ».');
  assert.equal(O.orderText('confirmerTitre', { titre: 'Alien' }), 'Commander « Alien » ?');
  assert.equal(O.orderText('okTexte', { titre: 'Alien' }), 'Vous serez prévenu ici, dans la borne, quand « Alien » sera arrivé.');
  assert.equal(O.orderText('confirmerTitre', { titre: 'Le {q} mystère' }), 'Commander « Le {q} mystère » ?', 'un titre n\'est pas relu comme un modèle');
});

test('COMMANDE BORNE: l\'état d\'un résultat — le suivi du serveur, sinon le catalogue de la borne', () => {
  const lookup = { filmId: null, available: false, requested: true, mine: false };
  assert.deepEqual(O.orderRowState(lookup, null, false), lookup, 'le suivi du serveur fait foi');
  assert.deepEqual(O.orderRowState(lookup, null, true), { ...lookup, mine: true }, 'commandé ici : à moi, sans attendre un nouveau suivi');
  assert.deepEqual(O.orderRowState(undefined, null, false), row(), 'rien de connu : commander');
  assert.deepEqual(O.orderRowState(undefined, { filmId: 7, available: true }, false), row({ available: true, filmId: 7 }), 'sans suivi (pas connecté) : le catalogue de la borne');
  assert.deepEqual(O.orderRowState(undefined, { filmId: 7, available: false }, false), row({ filmId: 7 }), 'au catalogue, pas encore visible');
  assert.deepEqual(O.orderRowState(undefined, null, true), row({ requested: true, mine: true }));
});

test('COMMANDE BORNE: chaque refus du serveur a sa suite', () => {
  const err = (status, code, filmId) => Object.assign(new Error('x'), { status, code, filmId });
  assert.deepEqual(O.orderFailure(err(409, 'in-catalogue', 42)), { kind: 'open-film', filmId: 42 });
  assert.deepEqual(O.orderFailure(err(409, 'already-mine')), { kind: 'mine' });
  assert.deepEqual(O.orderFailure(err(429, 'limit')), { kind: 'limit' });
  assert.deepEqual(O.orderFailure(err(401)), { kind: 'auth' }, 'session expirée : la connexion est redemandée');
  assert.deepEqual(O.orderFailure(err(409, 'in-catalogue')), { kind: 'echec' }, 'sans film, rien à ouvrir');
  assert.deepEqual(O.orderFailure(err(500)), { kind: 'echec' });
  assert.deepEqual(O.orderFailure(new Error('Connexion au serveur impossible.')), { kind: 'echec' }, 'panne de liaison');
  assert.deepEqual(O.orderFailure(null), { kind: 'echec' });
});

test('COMMANDE BORNE: ouvrir la fiche d\'un film par son identifiant — présent, recharger, sinon le message', () => {
  assert.equal(O.openFilmStep(true, false), 'open', 'au catalogue de la borne : tout de suite');
  assert.equal(O.openFilmStep(false, false), 'reload', 'absent : le catalogue est relu d\'abord');
  assert.equal(O.openFilmStep(true, true), 'open', 'trouvé après le rechargement');
  assert.equal(O.openFilmStep(false, true), 'missing', 'toujours absent : le message, jamais la fiche d\'un autre film');
  assert.equal(O.ORDER_FILM_PENDING, 'Le film est bien au vidéoclub, mais la borne n\'a pas encore sa fiche. Réessayez dans un instant.');
});

test('COMMANDE BORNE: la recherche TMDB attend 400 ms et garde 6 résultats', () => {
  assert.equal(O.ORDER_SEARCH_DEBOUNCE_MS, 400);
  assert.equal(O.ORDER_MAX_RESULTS, 6);
});

// Livraison 2, tâche 5 : « Mes commandes » dans « Mon compte ».

const mine = (o = {}) => ({ id: 1, tmdbId: 5, title: 'Film', posterUrl: null, state: 'en-attente', filmId: null, reason: null, requestedAt: '2026-11-30', ...o });

test('MES COMMANDES: les quatre états, mot pour mot', () => {
  assert.deepEqual(O.myOrderLine(mine()), { state: 'En attente', detail: null, voir: false });
  assert.deepEqual(O.myOrderLine(mine({ state: 'en-preparation' })), { state: 'Acceptée, en préparation', detail: null, voir: false });
  assert.deepEqual(O.myOrderLine(mine({ state: 'disponible', filmId: 12 })), { state: 'Disponible', detail: null, voir: true });
  assert.deepEqual(O.myOrderLine(mine({ state: 'refusee', reason: 'Introuvable' })), { state: 'Refusée', detail: 'Introuvable', voir: false });
});

test('MES COMMANDES: disponible sans film retrouvé ne propose pas de fiche', () => {
  assert.equal(O.myOrderLine(mine({ state: 'disponible', filmId: null })).voir, false);
});

test('MES COMMANDES: titre, texte vide et erreur de chargement, mot pour mot', () => {
  assert.deepEqual(O.MY_ORDERS_TEXTS, {
    titre: 'Mes commandes',
    vide: 'Aucune commande en cours. Un film manque ? Cherchez-le, puis « Le commander ».',
    erreur: 'Vos commandes ne se chargent pas. Réessayez plus tard.',
  });
});

test('MES COMMANDES: « Voir la fiche » a sa propre classe, 48 px au moins', () => {
  // Dans la feuille de la commande (KioskPanels ne porte aucune classe kOrder*, kiosk-wiring le vérifie).
  const css = readFileSync(new URL('../../src/components/kiosk/KioskOrder.module.css', import.meta.url), 'utf8');
  const rule = css.match(/\.kOrderSee\.kOrderSee\s*\{([^}]*)\}/);
  assert.ok(rule, 'règle .kOrderSee.kOrderSee');
  assert.match(rule[1], /min-height:\s*max\(48px,/);
  const tsx = readFileSync(new URL('../../src/components/kiosk/KioskAccount.tsx', import.meta.url), 'utf8');
  assert.ok(tsx.includes('orderStyles.kOrderSee'), 'le bouton utilise kOrderSee');
  assert.ok(tsx.includes("import orderStyles from './KioskOrder.module.css';"), 'KioskAccount importe la feuille de la commande');
});
