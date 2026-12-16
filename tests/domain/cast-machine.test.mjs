import test from 'node:test';
import assert from 'node:assert/strict';
import {
  castReduce, castView, castOwnsFilm, initialCastState,
  CAST_CONNECT_TIMEOUT_MS, CAST_LOAD_TIMEOUT_MS, CAST_ACK_TIMEOUT_MS, CAST_STATUS_TIMEOUT_MS, CAST_REPORT_EVERY_MS,
} from '../../src/cast/cast-machine.ts';

// Machine à états du Cast (docs/superpowers/specs/2026-11-18-cast-refonte-design.md, § 5.2 et 5.2 bis).
// Chaque état et chaque événement passés au réducteur sont gelés en profondeur : une mutation lèverait une
// exception (module ESM = mode strict), ce qui vérifie au passage que la fonction est pure.

function freeze(value) {
  if (value !== null && typeof value === 'object') {
    Object.freeze(value);
    for (const inner of Object.values(value)) freeze(inner);
  }
  return value;
}
function runFrom(start, events) {
  let state = freeze(start);
  const effects = [];
  for (const event of events) {
    const out = castReduce(state, freeze(event));
    state = freeze(out.state);
    effects.push(...out.effects);
  }
  return { state, effects };
}
const run = (events) => runFrom(initialCastState, events);
const step = (state, event) => castReduce(freeze(state), freeze(event));
const ofType = (effects, type) => effects.filter((e) => e.type === type);
const SERVER_EFFECTS = ['SERVER_OPEN', 'SERVER_REPORT', 'SERVER_CLOSE', 'READ_RENTAL', 'REMEMBER_FILM'];

const media = { url: 'https://s/vf.mp4', title: 'Get Out', startAt: 0, subtitles: [], activeSubtitleId: null };
const ready = { type: 'SDK_READY', hasSession: false, deviceName: null, rememberedFilmId: null };
const ask = { type: 'REQUEST_CAST', filmId: 7, tracked: true, media };
const playing = (o = {}) => ({ type: 'MEDIA_STATUS', filmId: 7, playerState: 'PLAYING', idleReason: null, position: 10, duration: 600, volume: 0.3, preview: false, ...o });
const started = { type: 'SESSION_STARTED', deviceName: 'Salon', resumed: false };

const starting = { type: 'SESSION_STARTING', deviceName: 'Salon' };
// Statut IDLE tel que le SDK l'envoie à la fin : durée et position déjà remises à zéro (D4).
const tvIdle = (idleReason, o = {}) => playing({ playerState: 'IDLE', idleReason, position: 0, duration: 0, ...o });
const media8 = { ...media, url: 'https://s/us.mp4', title: 'Us', startAt: 42 };
const ask8 = { type: 'REQUEST_CAST', filmId: 8, tracked: true, media: media8 };
const preview = { ...ask, tracked: false };
const toRemote = [ready, ask, started, playing()];
const toLost = [...toRemote, { type: 'STATUS_FAILED' }];
const toEnded = [ready, ask, started, playing({ position: 590 }), tvIdle('FINISHED')];
const PHASES = ['idle', 'choosing', 'connecting', 'loading', 'remote', 'ended', 'lost'];
const PATHS = {
  idle: [ready],
  choosing: [ready, ask],
  connecting: [ready, ask, starting],
  loading: [ready, ask, started],
  remote: toRemote,
  ended: toEnded,
  lost: toLost,
};
function reach(phase) {
  const { state } = run(PATHS[phase]);
  assert.equal(state.phase, phase, `chemin vers ${phase}`);
  return state;
}

// ---------------------------------------------------------------------------------------------------------
// Les cas du plan (un par défaut mesuré D1 à D7, plus les cas limites du § 5.2 bis)
// ---------------------------------------------------------------------------------------------------------

test('CAST MACHINE: le choix de l\'appareil n\'a aucun délai (D3)', () => {
  const { state, effects } = run([ready, ask]);
  assert.equal(state.phase, 'choosing');
  assert.deepEqual(effects.map(e => e.type), ['OPEN_PICKER']);          // aucun START_TIMER
});
test('CAST MACHINE: sélecteur refermé = retour silencieux (D7)', () => {
  const { state, effects } = run([ready, ask, { type: 'PICKER_CANCELLED' }]);
  assert.equal(state.phase, 'idle'); assert.equal(state.notice, null);
  assert.deepEqual(effects.map(e => e.type), ['OPEN_PICKER']);          // ni message, ni arrêt
});
test('CAST MACHINE: lancement complet et ouverture de la séance serveur', () => {
  const { state, effects } = run([ready, ask, { type: 'SESSION_STARTING', deviceName: 'Salon' }, started, playing()]);
  assert.equal(state.phase, 'remote'); assert.equal(state.volume, 0.3); assert.equal(state.paused, false);
  assert.ok(effects.some(e => e.type === 'SERVER_OPEN' && e.filmId === 7 && e.duration === 600));
});
test('CAST MACHINE: TV déjà connectée → chargement direct, sans sélecteur (D5, D7)', () => {
  const { state, effects } = run([{ ...ready, hasSession: true }, { type: 'NO_MEDIA' }, ask]);
  assert.equal(state.phase, 'loading'); assert.ok(!effects.some(e => e.type === 'OPEN_PICKER'));
  assert.deepEqual(effects.at(-1), { type: 'START_TIMER', timer: 'load', ms: CAST_LOAD_TIMEOUT_MS });
});
test('CAST MACHINE: demande répétée ignorée', () => {
  const { effects } = run([ready, ask, ask, ask]);
  assert.equal(effects.filter(e => e.type === 'OPEN_PICKER').length, 1);
  for (const phase of ['connecting', 'loading']) {
    const before = reach(phase);
    const { state, effects: more } = step(before, ask);
    assert.equal(state, before, `${phase} : état inchangé`); assert.deepEqual(more, []);
  }
});
test('CAST MACHINE: fin du film = FINISHED, même durée et position remises à zéro (D4)', () => {
  const { state, effects } = run([ready, ask, started, playing({ position: 590 }),
    playing({ playerState: 'IDLE', idleReason: 'FINISHED', position: 0, duration: 0 })]);
  assert.equal(state.phase, 'ended'); assert.equal(state.filmId, 7);
  assert.deepEqual(effects.at(-1), { type: 'SERVER_CLOSE', filmId: 7, position: null, finished: true });
});
test('CAST MACHINE: fin sans signal, dernière position à 97 %', () => {
  const { state, effects } = run([ready, ask, started, playing({ position: 582 }), { type: 'NO_MEDIA' }]);
  assert.equal(state.phase, 'ended');
  assert.deepEqual(effects.at(-1), { type: 'SERVER_CLOSE', filmId: 7, position: null, finished: true });
  assert.ok(!effects.some(e => e.type === 'READ_RENTAL'), 'la fin se décide sans attendre le serveur');
});
test('CAST MACHINE: arrêt venu d\'ailleurs = pause locale à la dernière position, jamais de lecture d\'office', () => {
  const { state, effects } = run([ready, ask, started, playing({ position: 300 }), playing({ playerState: 'IDLE', idleReason: 'CANCELLED', position: 0, duration: 0 })]);
  assert.equal(state.phase, 'idle'); assert.equal(state.notice.code, 'stopped_elsewhere');
  assert.deepEqual(state.resume, { filmId: 7, position: 300, play: false });
  assert.deepEqual(state.notice, { code: 'stopped_elsewhere', filmId: 7, deviceName: 'Salon' });
  assert.deepEqual(effects.slice(-2), [
    { type: 'SERVER_CLOSE', filmId: 7, position: 300, finished: false },
    { type: 'REMEMBER_FILM', filmId: null },
  ]);
});
test('CAST MACHINE: reprise après rechargement, la TV joue (D6)', () => {
  const { state, effects } = run([{ ...ready, hasSession: true }, playing({ position: 73 })]);
  assert.equal(state.phase, 'remote'); assert.equal(state.position, 73);
  assert.equal(effects[0].type, 'REQUEST_STATUS');
});
test('CAST MACHINE: retour après la fin, plus de séance, location à 100 % → terminé', () => {
  const { state } = run([{ ...ready, rememberedFilmId: 7 }, { type: 'RENTAL_STATE', filmId: 7, exists: true, watchProgress: 100, watchPosition: 0 }]);
  assert.equal(state.phase, 'ended'); assert.equal(castOwnsFilm(state), 7);
});
test('CAST MACHINE: retour, plus de média, location à 40 % → repos, pause', () => {
  const { state, effects } = run([{ ...ready, hasSession: true, rememberedFilmId: 7 }, { type: 'NO_MEDIA' },
    { type: 'RENTAL_STATE', filmId: 7, exists: true, watchProgress: 40, watchPosition: 812 }]);
  assert.equal(state.phase, 'idle'); assert.equal(state.notice.code, 'stopped_elsewhere');
  assert.equal(state.resume.filmId, 7); assert.equal(state.resume.play, false);
  assert.equal(state.resume.position, 812, 'page rechargée : la position notée par le serveur');
  assert.equal(castOwnsFilm(state), null);
  assert.deepEqual(ofType(effects, 'READ_RENTAL'), [{ type: 'READ_RENTAL', filmId: 7 }]);
  // Sans position : la nôtre est périmée, le serveur garde la dernière qu'il a notée.
  assert.deepEqual(ofType(effects, 'SERVER_CLOSE'), [{ type: 'SERVER_CLOSE', filmId: 7, position: null, finished: false }]);
  assert.deepEqual(ofType(effects, 'REMEMBER_FILM'), [{ type: 'REMEMBER_FILM', filmId: null }]);
});
test('CAST MACHINE: commande sans accusé puis statut muet → liaison perdue, séance serveur gardée (D1)', () => {
  const { state, effects } = run([ready, ask, started, playing(), { type: 'COMMAND', command: { kind: 'toggle' } }, { type: 'COMMAND_FAILED' }, { type: 'STATUS_FAILED' }]);
  assert.equal(state.phase, 'lost'); assert.ok(!effects.some(e => e.type === 'SERVER_CLOSE'));
});
test('CAST MACHINE: liaison perdue puis statut revenu → télécommande', () => {
  const { state, effects } = step(reach('lost'), playing({ position: 40, playerState: 'PAUSED' }));
  assert.equal(state.phase, 'remote'); assert.equal(state.position, 40); assert.equal(state.paused, true);
  assert.deepEqual(effects, [
    { type: 'SERVER_REPORT', filmId: 7, position: 40, duration: 600 },
    { type: 'REMEMBER_FILM', filmId: 7 },
  ]);
});
test('CAST MACHINE: « Continuer sur ce téléphone » depuis la liaison perdue clôt la séance serveur', () => {
  const { state, effects } = step(reach('lost'), { type: 'USER_TO_PHONE' });
  assert.equal(state.phase, 'idle'); assert.equal(state.stopping, true); assert.equal(state.connected, false);
  assert.deepEqual(state.resume, { filmId: 7, position: 10, play: true });
  assert.deepEqual(effects, [
    { type: 'STOP_AND_END_SESSION' },
    { type: 'SERVER_CLOSE', filmId: 7, position: 10, finished: false },
    { type: 'REMEMBER_FILM', filmId: null },
  ]);
});
test('CAST MACHINE: statut après arrêt ignoré', () => {
  const { state } = run([ready, ask, started, playing(), { type: 'USER_STOP' }, playing({ position: 12 })]);
  assert.equal(state.phase, 'idle');
});
test('CAST MACHINE: média sans film → pas de télécommande', () => {
  const { state } = run([{ ...ready, hasSession: true }, playing({ filmId: null })]);
  assert.equal(state.phase, 'idle');
  for (const phase of ['loading', 'remote', 'lost']) {
    const before = reach(phase);
    for (const status of [playing({ filmId: null }), tvIdle('FINISHED', { filmId: null })]) {
      const out = step(before, status);
      assert.equal(out.state, before, `${phase} : média inconnu ignoré`); assert.deepEqual(out.effects, []);
    }
  }
});
test('CAST MACHINE: location disparue → la TV s\'arrête, message, pas de reprise', () => {
  const { state, effects } = step(reach('remote'), { type: 'RENTAL_GONE', filmId: 7 });
  assert.equal(state.phase, 'idle'); assert.equal(state.notice.code, 'rental_over'); assert.equal(state.resume, null);
  assert.ok(effects.some(e => e.type === 'STOP_AND_END_SESSION'));
  assert.equal(state.stopping, true); assert.equal(state.connected, false); assert.equal(castOwnsFilm(state), null);
});
test('CAST MACHINE: liaison perdue en télécommande (ou TV muette) → « liaison perdue », pause locale à la dernière position', () => {
  for (const phase of ['remote', 'lost']) {
    const { state } = runFrom(reach(phase), [{ type: 'SESSION_ENDED' }]);
    assert.equal(state.phase, 'idle', phase);
    assert.deepEqual(state.notice, { code: 'link_lost', filmId: 7, deviceName: 'Salon' }, phase);
    assert.deepEqual(state.resume, { filmId: 7, position: 10, play: false }, phase);
  }
});
test('CAST MACHINE: déconnexion pendant un Cast → la TV s\'arrête, message « déconnecté », pas de reprise', () => {
  for (const phase of ['remote', 'lost', 'loading']) {
    const { state, effects } = step(reach(phase), { type: 'LOGGED_OUT', filmId: 7 });
    assert.equal(state.phase, 'idle', phase);
    assert.deepEqual(state.notice, { code: 'logged_out', filmId: 7, deviceName: 'Salon' }, phase);
    assert.equal(state.resume, null, phase);
    assert.ok(effects.some(e => e.type === 'STOP_AND_END_SESSION'), phase);
    assert.ok(effects.some(e => e.type === 'SERVER_CLOSE' && e.filmId === 7), `${phase} : séance serveur close`);
    assert.equal(state.stopping, true, phase); assert.equal(castOwnsFilm(state), null, phase);
  }
  // Un autre film que celui de la TV : rien ne bouge. Film déjà fini : oublié, sans message ni arrêt.
  const remote = reach('remote');
  assert.equal(step(remote, { type: 'LOGGED_OUT', filmId: 8 }).state, remote);
  const ended = step(reach('ended'), { type: 'LOGGED_OUT', filmId: 7 });
  assert.equal(ended.state.phase, 'idle'); assert.equal(ended.state.notice, null);
  assert.ok(!ended.effects.some(e => e.type === 'STOP_AND_END_SESSION'));
  // La borne le montre lecteur fermé, comme « Location terminée » : fermer le lecteur ne l'efface pas.
  const out = step(remote, { type: 'LOGGED_OUT', filmId: 7 }).state;
  assert.equal(step(out, { type: 'PLAYER_CLOSED', filmId: 7 }).state.notice.code, 'logged_out');
});
test('CAST MACHINE: prévisualisation (tracked faux) → aucun effet serveur', () => {
  const sequences = [
    [ready, preview, started, playing(), { type: 'TICK' }, { type: 'PAGE_HIDDEN' }, { type: 'NO_MEDIA' }],
    [ready, preview, started, playing(), { type: 'USER_STOP' }],
    [ready, preview, started, playing(), { type: 'STATUS_FAILED' }, { type: 'USER_TO_PHONE' }],
    [ready, preview, started, playing({ position: 590 }), tvIdle('FINISHED'), { type: 'USER_DISMISS' }],
    [ready, preview, started, playing(), tvIdle('ERROR')],
    [ready, preview, started, playing(), { type: 'SESSION_ENDED' }],
    [ready, preview, started, playing(), { type: 'RENTAL_GONE', filmId: 7 }],
    [ready, preview, started, playing(), { type: 'LOGGED_OUT', filmId: 7 }],
    [ready, preview, started, playing(), ask8],
  ];
  for (const events of sequences) {
    const { effects } = run(events);
    assert.ok(effects.some(e => e.type === 'LOAD_MEDIA'), 'la séquence passe bien par la TV');
    const leaked = effects.filter(e => SERVER_EFFECTS.includes(e.type));
    assert.deepEqual(leaked, [], `aucun effet serveur après ${events.at(-1).type}`);
  }
});
test('CAST MACHINE: un autre film sur la TV', () => {
  const { state } = run([ready, ask, started, playing()]);
  assert.equal(castView(state, 7), 'remote'); assert.equal(castView(state, 8), 'other-on-tv'); assert.equal(castView(initialCastState, 8), 'local');
});
test('CAST MACHINE: aucun écran sans sortie', () => {
  const USER = [{ type: 'USER_CANCEL' }, { type: 'USER_STOP' }, { type: 'USER_TO_PHONE' }, { type: 'USER_RETRY' }, { type: 'USER_DISMISS' }];
  // Plusieurs chemins par phase : par le lancement, par la reprise après rechargement, par le serveur.
  const paths = {
    choosing: [[ready, ask], [...toEnded, { type: 'SESSION_ENDED' }, ask8]],
    connecting: [[ready, ask, starting]],
    loading: [[ready, ask, started], [{ ...ready, hasSession: true }, ask], [...toRemote, ask8], [...toLost, ask8]],
    remote: [toRemote, [{ ...ready, hasSession: true }, playing()], [...toLost, playing()]],
    ended: [toEnded, [...toRemote, playing({ position: 582 }), { type: 'NO_MEDIA' }],
      [{ ...ready, rememberedFilmId: 7 }, { type: 'RENTAL_STATE', filmId: 7, exists: true, watchProgress: 100, watchPosition: 0 }]],
    lost: [toLost, [{ ...ready, hasSession: true, rememberedFilmId: 7 }, { type: 'STATUS_FAILED' }]],
  };
  assert.deepEqual(Object.keys(paths).sort(), PHASES.filter(p => p !== 'idle').sort(), 'toutes les phases hors repos');
  for (const [phase, list] of Object.entries(paths)) {
    for (const events of list) {
      const { state } = run(events);
      assert.equal(state.phase, phase, `chemin vers ${phase}`);
      const exits = USER.filter(e => step(state, e).state.phase === 'idle');
      assert.ok(exits.length > 0, `aucune sortie depuis ${phase} (${events.map(e => e.type).join(' → ')})`);
    }
  }
});
test('CAST MACHINE: réouverture du lecteur pendant un Cast → télécommande tout de suite (D2)', () => {
  // Plus d'auto-détection ni de délai de 6 s : la vue se lit dans l'état, sans attendre aucun événement.
  assert.equal(castView(reach('remote'), 7), 'remote');
  assert.equal(castView(reach('lost'), 7), 'lost');
  assert.equal(castView(reach('ended'), 7), 'ended');
});

// ---------------------------------------------------------------------------------------------------------
// La table des transitions, ligne par ligne
// ---------------------------------------------------------------------------------------------------------

test('CAST MACHINE TABLE: délais exportés, aucun pendant le choix', () => {
  assert.equal(CAST_CONNECT_TIMEOUT_MS, 20000); assert.equal(CAST_LOAD_TIMEOUT_MS, 20000);
  assert.equal(CAST_ACK_TIMEOUT_MS, 5000); assert.equal(CAST_STATUS_TIMEOUT_MS, 5000);
  assert.equal(CAST_REPORT_EVERY_MS, 10000);
});
test('CAST MACHINE TABLE: état initial', () => {
  assert.deepEqual(initialCastState, {
    phase: 'idle', available: null, connected: false, deviceName: null, filmId: null, tracked: true,
    position: 0, duration: 0, paused: false, volume: 1, muted: false, positionKnown: false, busy: false, stopping: false, rentalAsked: false,
    notice: null, resume: null, media: null, swap: null, halted: false, scan: null, scanSeq: 0,
  });
});
test('CAST MACHINE TABLE: SDK indisponible → repos depuis toutes les phases', () => {
  for (const phase of PHASES) {
    const { state, effects } = step(reach(phase), { type: 'SDK_UNAVAILABLE' });
    assert.equal(state.phase, 'idle', phase); assert.equal(state.available, false); assert.deepEqual(effects, []);
  }
  assert.equal(run([{ type: 'SDK_UNAVAILABLE' }]).state.available, false);
});
test('CAST MACHINE TABLE: SDK prêt — séance → statut ; film mémorisé sans séance → location', () => {
  let r = run([ready]);
  assert.equal(r.state.available, true); assert.equal(r.state.connected, false); assert.equal(r.state.filmId, null);
  assert.deepEqual(r.effects, []);
  r = run([{ ...ready, hasSession: true, rememberedFilmId: 7 }]);
  assert.equal(r.state.connected, true); assert.equal(r.state.filmId, 7);
  assert.deepEqual(r.effects, [{ type: 'REQUEST_STATUS' }]);
  r = run([{ ...ready, rememberedFilmId: 7 }]);
  assert.equal(r.state.connected, false); assert.equal(r.state.filmId, 7);
  assert.deepEqual(r.effects, [{ type: 'READ_RENTAL', filmId: 7 }]);
  // Hors repos, la ligne ne s'applique pas.
  const remote = reach('remote');
  assert.equal(step(remote, { ...ready, rememberedFilmId: 9 }).state, remote);
});
test('CAST MACHINE TABLE: au repos, plus de média → location du film mémorisé, sinon rien', () => {
  assert.deepEqual(run([{ ...ready, hasSession: true, rememberedFilmId: 7 }, { type: 'NO_MEDIA' }]).effects,
    [{ type: 'REQUEST_STATUS' }, { type: 'READ_RENTAL', filmId: 7 }]);
  assert.deepEqual(run([{ ...ready, hasSession: true }, { type: 'NO_MEDIA' }]).effects, [{ type: 'REQUEST_STATUS' }]);
});
test('CAST MACHINE TABLE: Cast indisponible → message, rien d\'autre (repos et terminé)', () => {
  const { state, effects } = run([{ type: 'SDK_UNAVAILABLE' }, ask]);
  assert.equal(state.phase, 'idle'); assert.deepEqual(effects, []);
  assert.deepEqual(state.notice, { code: 'unavailable', filmId: 7, deviceName: null });
  const ended = { ...reach('ended'), available: false };
  const out = step(ended, ask8);
  assert.equal(out.state.phase, 'ended'); assert.deepEqual(out.effects, []);
  assert.deepEqual(out.state.notice, { code: 'unavailable', filmId: 8, deviceName: null });
});
test('CAST MACHINE TABLE: une demande acceptée garde film, suivi et média, efface arrêt, message et reprise', () => {
  // Arrêt demandé, séance en train de se fermer (stopping vrai), reprise en attente : la nouvelle demande
  // repart à neuf, par le sélecteur (la séance qui se ferme ne compte plus).
  const stopped = run([...toRemote, { type: 'USER_STOP' }]).state;
  assert.equal(stopped.stopping, true); assert.notEqual(stopped.resume, null);
  let { state, effects } = step(stopped, ask8);
  assert.equal(state.phase, 'choosing'); assert.deepEqual(effects, [{ type: 'OPEN_PICKER' }]);
  assert.equal(state.stopping, false); assert.equal(state.resume, null);
  assert.equal(state.filmId, 8); assert.equal(state.position, 42); assert.equal(state.duration, 0);
  // Message en cours (erreur de la TV) : effacé.
  ({ state } = run([...toRemote, tvIdle('ERROR'), ask]));
  assert.equal(state.phase, 'loading'); assert.equal(state.notice, null); assert.equal(state.resume, null);
  // Sélecteur : film, suivi et média gardés jusqu'au chargement.
  const r = run([ready, { ...ask8, tracked: false }, started]);
  assert.equal(r.state.tracked, false);
  assert.deepEqual(ofType(r.effects, 'LOAD_MEDIA'), [{ type: 'LOAD_MEDIA', filmId: 8, media: media8 }]);
});
test('CAST MACHINE TABLE: TV connectée — terminé ou autre film → chargement, l\'ancien film clos à sa position', () => {
  let r = step(reach('ended'), ask8);
  assert.equal(r.state.phase, 'loading'); assert.equal(r.state.filmId, 8);
  assert.ok(!r.effects.some(e => e.type === 'OPEN_PICKER' || e.type === 'SERVER_CLOSE'));
  assert.deepEqual(r.effects.slice(-2), [
    { type: 'LOAD_MEDIA', filmId: 8, media: media8 },
    { type: 'START_TIMER', timer: 'load', ms: CAST_LOAD_TIMEOUT_MS },
  ]);
  const remote = run([...toRemote, { type: 'POSITION', position: 250 }]).state;
  r = step(remote, ask8);
  assert.equal(r.state.phase, 'loading'); assert.equal(r.state.position, 42);
  assert.deepEqual(r.effects, [
    { type: 'SERVER_CLOSE', filmId: 7, position: 250, finished: false },
    { type: 'REMEMBER_FILM', filmId: null },
    { type: 'LOAD_MEDIA', filmId: 8, media: media8 },
    { type: 'START_TIMER', timer: 'load', ms: CAST_LOAD_TIMEOUT_MS },
  ]);
  // Le même film, déjà sur la TV : rien à faire.
  const same = step(remote, ask);
  assert.equal(same.state, remote); assert.deepEqual(same.effects, []);
});
test('CAST MACHINE TABLE: échec du sélecteur → message de connexion', () => {
  const { state, effects } = run([ready, ask, { type: 'PICKER_FAILED' }]);
  assert.equal(state.phase, 'idle'); assert.deepEqual(effects.map(e => e.type), ['OPEN_PICKER']);
  assert.deepEqual(state.notice, { code: 'connect_failed', filmId: 7, deviceName: null });
});
test('CAST MACHINE TABLE: appareil choisi → connexion, délai armé seulement maintenant', () => {
  const { state, effects } = step(reach('choosing'), starting);
  assert.equal(state.phase, 'connecting'); assert.equal(state.deviceName, 'Salon');
  assert.deepEqual(effects, [{ type: 'START_TIMER', timer: 'connect', ms: CAST_CONNECT_TIMEOUT_MS }]);
});
test('CAST MACHINE TABLE: séance ouverte → chargement du média gardé', () => {
  const { state, effects } = step(reach('connecting'), started);
  assert.equal(state.phase, 'loading'); assert.equal(state.connected, true);
  assert.deepEqual(effects, [
    { type: 'CLEAR_TIMER', timer: 'connect' },
    { type: 'LOAD_MEDIA', filmId: 7, media },
    { type: 'START_TIMER', timer: 'load', ms: CAST_LOAD_TIMEOUT_MS },
  ]);
});
test('CAST MACHINE TABLE: connexion trop longue → message ; délai périmé ignoré', () => {
  const { state, effects } = step(reach('connecting'), { type: 'TIMEOUT', timer: 'connect' });
  assert.equal(state.phase, 'idle'); assert.deepEqual(effects, []);
  assert.deepEqual(state.notice, { code: 'connect_failed', filmId: 7, deviceName: 'Salon' });
  const loading = reach('loading');
  assert.equal(step(loading, { type: 'TIMEOUT', timer: 'connect' }).state, loading);
  const remote = reach('remote');
  assert.equal(step(remote, { type: 'TIMEOUT', timer: 'load' }).state, remote);
});
test('CAST MACHINE TABLE: le film demandé joue → télécommande, séance serveur ouverte (même sans durée, D5)', () => {
  const { state, effects } = step(reach('loading'), playing({ playerState: 'BUFFERING', duration: 0 }));
  assert.equal(state.phase, 'remote'); assert.equal(state.paused, false); assert.equal(state.media, null);
  assert.deepEqual(effects, [
    { type: 'CLEAR_TIMER', timer: 'load' },
    { type: 'SERVER_OPEN', filmId: 7, position: 10, duration: null },
    { type: 'REMEMBER_FILM', filmId: 7 },
  ]);
});
test('CAST MACHINE TABLE: pendant le chargement, l\'ancien média qui parle encore est ignoré', () => {
  const loading = reach('loading');
  for (const status of [tvIdle('INTERRUPTED'), tvIdle('INTERRUPTED', { filmId: 6 }), playing({ filmId: 6 })]) {
    const out = step(loading, status);
    assert.equal(out.state, loading); assert.deepEqual(out.effects, []);
  }
});
test('CAST MACHINE TABLE: chargement raté ou trop long → message, séance gardée', () => {
  let r = step(reach('loading'), { type: 'LOAD_FAILED' });
  assert.equal(r.state.phase, 'idle'); assert.equal(r.state.connected, true);
  assert.deepEqual(r.state.notice, { code: 'load_failed', filmId: 7, deviceName: 'Salon' });
  assert.deepEqual(r.effects, [{ type: 'CLEAR_TIMER', timer: 'load' }]);
  r = step(reach('loading'), { type: 'TIMEOUT', timer: 'load' });
  assert.equal(r.state.phase, 'idle'); assert.equal(r.state.connected, true);
  assert.equal(r.state.notice.code, 'load_failed'); assert.deepEqual(r.effects, []);
});
test('CAST MACHINE TABLE: Annuler pendant le choix, la connexion ou le chargement', () => {
  const cancel = { type: 'USER_CANCEL' };
  const expected = {
    choosing: [],
    // B10 : l'appareil est choisi, la séance qui s'ouvre est arrêtée comme pendant le chargement.
    connecting: [{ type: 'CLEAR_TIMER', timer: 'connect' }, { type: 'STOP_AND_END_SESSION' }],
    loading: [{ type: 'CLEAR_TIMER', timer: 'load' }, { type: 'STOP_AND_END_SESSION' }],
  };
  for (const [phase, effects] of Object.entries(expected)) {
    const out = step(reach(phase), cancel);
    assert.equal(out.state.phase, 'idle', phase); assert.equal(out.state.notice, null);
    assert.equal(out.state.connected, false, phase);
    assert.deepEqual(out.effects, effects, phase);
  }
});
test('CAST MACHINE TABLE: au repos, séance reprise → statut demandé', () => {
  const { state, effects } = run([ready, started]);
  assert.equal(state.phase, 'idle'); assert.equal(state.connected, true);
  assert.deepEqual(effects, [{ type: 'REQUEST_STATUS' }]);
});
test('CAST MACHINE TABLE: statut du film en cours → position, durée, pause, volume, accusé', () => {
  const busy = run([...toRemote, { type: 'COMMAND', command: { kind: 'toggle' } }]).state;
  assert.equal(busy.busy, true);
  const { state, effects } = step(busy, playing({ playerState: 'PAUSED', position: 42, volume: 0.6 }));
  assert.equal(state.phase, 'remote'); assert.equal(state.position, 42); assert.equal(state.paused, true);
  assert.equal(state.volume, 0.6); assert.equal(state.busy, false); assert.equal(state.duration, 600);
  assert.deepEqual(effects, []);
  // Une durée absente (0) n'efface pas la dernière connue : c'est elle qui juge la fin sans signal (D4).
  assert.equal(step(state, playing({ duration: 0 })).state.duration, 600);
  assert.equal(step(state, playing({ duration: 596.5 })).state.duration, 596.5);
});
test('CAST MACHINE TABLE: position estimée, seulement en télécommande', () => {
  assert.equal(step(reach('remote'), { type: 'POSITION', position: 123 }).state.position, 123);
  for (const phase of ['idle', 'loading', 'lost', 'ended']) {
    const before = reach(phase);
    assert.equal(step(before, { type: 'POSITION', position: 123 }).state, before, phase);
  }
});
test('CAST MACHINE TABLE: erreur de lecture sur la TV → message, pause à la dernière position', () => {
  const { state, effects } = step(run([...toRemote, playing({ position: 300 })]).state, tvIdle('ERROR'));
  assert.equal(state.phase, 'idle');
  assert.deepEqual(state.notice, { code: 'tv_error', filmId: 7, deviceName: 'Salon' });
  assert.deepEqual(state.resume, { filmId: 7, position: 300, play: false });
  assert.deepEqual(effects, [
    { type: 'SERVER_CLOSE', filmId: 7, position: 300, finished: false },
    { type: 'REMEMBER_FILM', filmId: null },
  ]);
});
test('CAST MACHINE TABLE: arrêt sans raison ou séance terminée ailleurs → même arrivée ; connexion perdue sur fin de séance', () => {
  const remote = run([...toRemote, playing({ position: 300 })]).state;
  for (const event of [tvIdle('INTERRUPTED'), tvIdle(null), { type: 'SESSION_ENDED' }]) {
    const { state, effects } = step(remote, event);
    assert.equal(state.phase, 'idle');
    // La séance qui finit sans que la TV ait dit d'arrêt, c'est la liaison qui manque (Wi-Fi coupé, recette du 25/11) :
    // la TV peut jouer encore, « s'est arrêtée » serait faux.
    assert.equal(state.notice.code, event.type === 'SESSION_ENDED' ? 'link_lost' : 'stopped_elsewhere');
    assert.deepEqual(state.resume, { filmId: 7, position: 300, play: false });
    assert.equal(state.connected, event.type !== 'SESSION_ENDED');
    assert.deepEqual(effects, [
      { type: 'SERVER_CLOSE', filmId: 7, position: 300, finished: false },
      { type: 'REMEMBER_FILM', filmId: null },
    ]);
  }
});
test('CAST MACHINE TABLE: plus de média avant 95 % → on relit la location, et on attend cette relecture', () => {
  const remote = reach('remote');
  const { state, effects } = step(remote, { type: 'NO_MEDIA' });
  // Rien d'autre ne change : la télécommande reste en attendant le serveur (A1 : seule cette relecture conclura).
  assert.deepEqual(state, { ...remote, rentalAsked: true }); assert.deepEqual(effects, [{ type: 'READ_RENTAL', filmId: 7 }]);
});
test('CAST MACHINE TABLE: location relue en télécommande — vue, arrêtée, ou disparue', () => {
  // La relecture est celle que la machine a demandée (plus de média) : A1, une autre ne conclut pas.
  const remote = step(reach('remote'), { type: 'NO_MEDIA' }).state;
  let r = step(remote, { type: 'RENTAL_STATE', filmId: 7, exists: true, watchProgress: 100, watchPosition: 0 });
  assert.equal(r.state.phase, 'ended'); assert.equal(r.state.filmId, 7); assert.deepEqual(r.effects, []);
  r = step(remote, { type: 'RENTAL_STATE', filmId: 7, exists: true, watchProgress: 40, watchPosition: 812 });
  assert.equal(r.state.phase, 'idle'); assert.equal(r.state.notice.code, 'stopped_elsewhere');
  // La position vue sur la TV (10) passe avant celle du serveur.
  assert.deepEqual(r.state.resume, { filmId: 7, position: 10, play: false });
  assert.deepEqual(r.effects, [
    { type: 'SERVER_CLOSE', filmId: 7, position: null, finished: false },
    { type: 'REMEMBER_FILM', filmId: null },
  ]);
  r = step(remote, { type: 'RENTAL_STATE', filmId: 7, exists: false, watchProgress: 0, watchPosition: 0 });
  assert.equal(r.state.phase, 'idle'); assert.equal(r.state.notice.code, 'rental_over'); assert.equal(r.state.resume, null);
  assert.ok(r.effects.some(e => e.type === 'STOP_AND_END_SESSION'));
  // La location d'un autre film ne concerne pas la TV.
  const other = step(remote, { type: 'RENTAL_STATE', filmId: 8, exists: false, watchProgress: 0, watchPosition: 0 });
  assert.equal(other.state, remote); assert.deepEqual(other.effects, []);
});
test('CAST MACHINE TABLE: location relue en liaison perdue', () => {
  // La relecture demandée par la liaison perdue quand la TV dit n'avoir plus de média (A1).
  const lost = step(reach('lost'), { type: 'NO_MEDIA' }).state;
  assert.equal(step(lost, { type: 'RENTAL_STATE', filmId: 7, exists: true, watchProgress: 100, watchPosition: 0 }).state.phase, 'ended');
  const r = step(lost, { type: 'RENTAL_STATE', filmId: 7, exists: true, watchProgress: 12, watchPosition: 99 });
  assert.equal(r.state.phase, 'idle'); assert.deepEqual(r.state.resume, { filmId: 7, position: 10, play: false });
  assert.deepEqual(ofType(r.effects, 'SERVER_CLOSE'), [{ type: 'SERVER_CLOSE', filmId: 7, position: null, finished: false }]);
});
test('CAST MACHINE TABLE: une commande à la fois, avec accusé', () => {
  const remote = reach('remote');
  const seek = { kind: 'restart' };
  const sent = step(remote, { type: 'COMMAND', command: seek });
  assert.equal(sent.state.busy, true);
  assert.deepEqual(sent.effects, [{ type: 'SEND_COMMAND', command: seek, position: 10, paused: false }]);
  const again = step(sent.state, { type: 'COMMAND', command: { kind: 'toggle' } });
  assert.equal(again.state, sent.state); assert.deepEqual(again.effects, []);
  let r = step(sent.state, { type: 'COMMAND_DONE' });
  assert.equal(r.state.busy, false); assert.deepEqual(r.effects, []);
  r = step(sent.state, { type: 'COMMAND_FAILED' });
  assert.equal(r.state.busy, false); assert.deepEqual(r.effects, [{ type: 'REQUEST_STATUS' }]);
  const lost = reach('lost');
  assert.equal(step(lost, { type: 'COMMAND', command: seek }).state, lost);
});
test('CAST MACHINE TABLE: liaison muette → perdue, séance serveur gardée', () => {
  const { state, effects } = step(reach('remote'), { type: 'STATUS_FAILED' });
  assert.equal(state.phase, 'lost'); assert.deepEqual(effects, []);
});
test('CAST MACHINE TABLE: surveillance en télécommande — cadence, arrière-plan, retour', () => {
  const remote = reach('remote');
  const report = { type: 'SERVER_REPORT', filmId: 7, position: 10, duration: 600 };
  assert.deepEqual(step(remote, { type: 'TICK' }).effects, [{ type: 'REQUEST_STATUS' }, report]);
  assert.deepEqual(step(remote, { type: 'PAGE_HIDDEN' }).effects, [report]);
  assert.deepEqual(step(remote, { type: 'PAGE_VISIBLE' }).effects, [{ type: 'REQUEST_STATUS' }]);
  assert.deepEqual(step(reach('lost'), { type: 'PAGE_VISIBLE' }).effects, [{ type: 'REQUEST_STATUS' }]);
  for (const phase of ['idle', 'loading', 'ended']) {
    for (const type of ['TICK', 'PAGE_HIDDEN', 'PAGE_VISIBLE', 'USER_RETRY']) {
      assert.deepEqual(step(reach(phase), { type }).effects, [], `${phase} ${type}`);
    }
  }
});
test('CAST MACHINE TABLE: liaison perdue — on redemande sans rapporter de position', () => {
  const lost = reach('lost');
  for (const type of ['TICK', 'USER_RETRY']) {
    const { state, effects } = step(lost, { type });
    assert.equal(state.phase, 'lost'); assert.deepEqual(effects, [{ type: 'REQUEST_STATUS' }]);
  }
  assert.deepEqual(step(lost, { type: 'NO_MEDIA' }).effects, [{ type: 'READ_RENTAL', filmId: 7 }]);
  assert.equal(step(lost, { type: 'NO_MEDIA' }).state.phase, 'lost');
});
test('CAST MACHINE TABLE: liaison perdue puis fin de séance → comme depuis la télécommande', () => {
  const { state, effects } = step(reach('lost'), { type: 'SESSION_ENDED' });
  assert.equal(state.phase, 'idle'); assert.equal(state.connected, false);
  assert.equal(state.notice.code, 'link_lost'); assert.deepEqual(state.resume, { filmId: 7, position: 10, play: false });
  assert.deepEqual(effects, [
    { type: 'SERVER_CLOSE', filmId: 7, position: 10, finished: false },
    { type: 'REMEMBER_FILM', filmId: null },
  ]);
});
test('CAST MACHINE TABLE: « Arrêter » arrête la TV, termine la séance, pause locale', () => {
  for (const phase of ['remote', 'lost']) {
    const { state, effects } = step(reach(phase), { type: 'USER_STOP' });
    assert.equal(state.phase, 'idle'); assert.equal(state.stopping, true); assert.equal(state.notice, null);
    assert.equal(state.connected, false);
    assert.deepEqual(state.resume, { filmId: 7, position: 10, play: false });
    assert.deepEqual(effects, [
      { type: 'STOP_AND_END_SESSION' },
      { type: 'SERVER_CLOSE', filmId: 7, position: 10, finished: false },
      { type: 'REMEMBER_FILM', filmId: null },
    ]);
  }
});
test('CAST MACHINE TABLE: location disparue pendant le chargement ou la liaison perdue', () => {
  const gone = { type: 'RENTAL_GONE', filmId: 7 };
  let r = step(reach('loading'), gone);
  assert.equal(r.state.phase, 'idle'); assert.equal(r.state.stopping, true); assert.equal(r.state.notice.code, 'rental_over');
  assert.deepEqual(r.effects, [
    { type: 'CLEAR_TIMER', timer: 'load' },
    { type: 'STOP_AND_END_SESSION' },
    { type: 'SERVER_CLOSE', filmId: 7, position: null, finished: false },
    { type: 'REMEMBER_FILM', filmId: null },
  ]);
  r = step(reach('lost'), gone);
  assert.equal(r.state.phase, 'idle'); assert.equal(r.state.notice.code, 'rental_over'); assert.equal(r.state.resume, null);
  const remote = reach('remote');
  assert.equal(step(remote, { type: 'RENTAL_GONE', filmId: 8 }).state, remote);
});
test('CAST MACHINE TABLE: fin de séance ailleurs → connexion perdue, arrêt soldé, phase gardée', () => {
  const stopped = run([...toRemote, { type: 'USER_STOP' }]).state;
  let r = step(stopped, { type: 'SESSION_ENDED' });
  assert.equal(r.state.phase, 'idle'); assert.equal(r.state.connected, false); assert.equal(r.state.stopping, false);
  assert.deepEqual(r.effects, []);
  for (const phase of ['choosing', 'connecting', 'loading', 'ended']) {
    r = step(reach(phase), { type: 'SESSION_ENDED' });
    assert.equal(r.state.phase, phase); assert.equal(r.state.connected, false); assert.deepEqual(r.effects, []);
  }
});
test('CAST MACHINE TABLE: « Fermer » — film terminé oublié ; ailleurs, message effacé', () => {
  let r = step(reach('ended'), { type: 'USER_DISMISS' });
  assert.equal(r.state.phase, 'idle'); assert.equal(r.state.filmId, null);
  assert.deepEqual(r.effects, [{ type: 'REMEMBER_FILM', filmId: null }]);
  const failed = run([ready, ask, { type: 'PICKER_FAILED' }]).state;
  r = step(failed, { type: 'USER_DISMISS' });
  assert.equal(r.state.phase, 'idle'); assert.equal(r.state.notice, null); assert.deepEqual(r.effects, []);
});
test('CAST MACHINE TABLE: reprise locale consommée', () => {
  const stopped = run([...toRemote, tvIdle('ERROR')]).state;
  assert.notEqual(stopped.resume, null);
  const { state, effects } = step(stopped, { type: 'RESUME_TAKEN' });
  assert.equal(state.resume, null); assert.equal(state.phase, 'idle'); assert.deepEqual(effects, []);
});
test('CAST MACHINE TABLE: fin du film — le film reste mémorisé, durée gardée', () => {
  const { state, effects } = run(toEnded);
  assert.equal(state.position, 0); assert.equal(state.duration, 600);
  assert.ok(!effects.some(e => e.type === 'REMEMBER_FILM' && e.filmId === null), 'pas d\'oubli avant « Fermer »');
  assert.equal(castOwnsFilm(state), 7);
});
test('CAST MACHINE TABLE: vue du lecteur et puce, phase par phase', () => {
  const owns = { idle: null, choosing: null, connecting: null, loading: null, remote: 7, ended: 7, lost: 7 };
  for (const phase of PHASES) {
    const state = reach(phase);
    assert.equal(castView(state, 7), phase === 'idle' ? 'local' : phase, phase);
    assert.equal(castOwnsFilm(state), owns[phase], phase);
  }
});

// ---------------------------------------------------------------------------------------------------------
// Transitions que la table ne fixe pas, choisies pour ne jamais laisser le visiteur sans issue ni lancer la
// lecture locale d'office (voir le rapport de la tâche 2, « Transitions ajoutées »)
// ---------------------------------------------------------------------------------------------------------

test('CAST MACHINE AJOUT: échec de la séance pendant la connexion → message tout de suite, sans attendre 20 s', () => {
  const { state, effects } = step(reach('connecting'), { type: 'PICKER_FAILED' });
  assert.equal(state.phase, 'idle'); assert.equal(state.notice.code, 'connect_failed');
  assert.deepEqual(effects, [{ type: 'CLEAR_TIMER', timer: 'connect' }]);
});
test('CAST MACHINE AJOUT: Annuler le chargement → les statuts tardifs du film ne rouvrent pas la télécommande', () => {
  const cancelled = run([ready, ask, started, { type: 'USER_CANCEL' }]).state;
  assert.equal(cancelled.stopping, true);
  assert.equal(step(cancelled, playing()).state.phase, 'idle');
  const ended = run([ready, ask, started, { type: 'USER_CANCEL' }, { type: 'SESSION_ENDED' }]).state;
  assert.equal(ended.stopping, false);
});
test('CAST MACHINE AJOUT: un autre film prend la TV → le nôtre est arrêté, le nouveau suivi', () => {
  for (const phase of ['remote', 'lost']) {
    const before = runFrom(reach(phase), phase === 'remote' ? [{ type: 'POSITION', position: 300 }] : []).state;
    const at = phase === 'remote' ? 300 : 10;
    const { state, effects } = step(before, playing({ filmId: 9, position: 5, duration: 900 }));
    assert.equal(state.phase, 'remote', phase); assert.equal(state.filmId, 9);
    assert.equal(state.position, 5); assert.equal(state.duration, 900);
    assert.deepEqual(state.notice, { code: 'stopped_elsewhere', filmId: 7, deviceName: 'Salon' });
    assert.deepEqual(state.resume, { filmId: 7, position: at, play: false });
    assert.deepEqual(effects, [
      { type: 'SERVER_CLOSE', filmId: 7, position: at, finished: false },
      { type: 'REMEMBER_FILM', filmId: null },
      { type: 'SERVER_REPORT', filmId: 9, position: 5, duration: 900 },
      { type: 'REMEMBER_FILM', filmId: 9 },
    ]);
    assert.equal(castView(state, 7), 'other-on-tv');
  }
  // Le statut IDLE d'un autre film ne dit rien du nôtre.
  const remote = reach('remote');
  assert.equal(step(remote, tvIdle('FINISHED', { filmId: 9 })).state, remote);
});
test('CAST MACHINE AJOUT: liaison perdue puis la TV répond IDLE → comme depuis la télécommande', () => {
  const lost = reach('lost');
  let r = step(lost, tvIdle('FINISHED'));
  assert.equal(r.state.phase, 'ended');
  assert.deepEqual(r.effects, [{ type: 'SERVER_CLOSE', filmId: 7, position: null, finished: true }]);
  r = step(lost, tvIdle('ERROR'));
  assert.equal(r.state.phase, 'idle'); assert.equal(r.state.notice.code, 'tv_error');
  r = step(lost, tvIdle('CANCELLED'));
  assert.equal(r.state.phase, 'idle'); assert.equal(r.state.notice.code, 'stopped_elsewhere');
  assert.deepEqual(r.state.resume, { filmId: 7, position: 10, play: false });
});
test('CAST MACHINE AJOUT: prévisualisation sans média → la machine tranche seule, sans location à relire', () => {
  let r = run([ready, preview, started, playing({ position: 300 }), { type: 'NO_MEDIA' }]);
  assert.equal(r.state.phase, 'idle'); assert.equal(r.state.notice.code, 'stopped_elsewhere');
  assert.deepEqual(r.state.resume, { filmId: 7, position: 300, play: false });
  r = run([ready, preview, started, playing({ position: 582 }), { type: 'NO_MEDIA' }]);
  assert.equal(r.state.phase, 'ended');
  r = run([ready, preview, started, playing({ position: 300 }), { type: 'STATUS_FAILED' }, { type: 'NO_MEDIA' }]);
  assert.equal(r.state.phase, 'idle');
  assert.ok(!r.effects.some(e => SERVER_EFFECTS.includes(e.type)));
});
test('CAST MACHINE AJOUT: rechargement, film mémorisé, la TV ne répond pas → liaison perdue, pas de lecture locale', () => {
  const { state, effects } = run([{ ...ready, hasSession: true, rememberedFilmId: 7 }, { type: 'STATUS_FAILED' }]);
  assert.equal(state.phase, 'lost'); assert.equal(castView(state, 7), 'lost'); assert.equal(castOwnsFilm(state), 7);
  assert.deepEqual(effects, [{ type: 'REQUEST_STATUS' }]);
  const nothing = run([{ ...ready, hasSession: true }, { type: 'STATUS_FAILED' }]).state;
  assert.equal(nothing.phase, 'idle');
});
test('CAST MACHINE AJOUT: séance retrouvée au repos → nom de l\'appareil gardé, ancien arrêt soldé', () => {
  // Arrêt demandé, mais la fin de séance n'est jamais arrivée : une nouvelle séance ne doit pas rester sourde.
  const stopped = run([...toRemote, { type: 'USER_STOP' }]).state;
  const { state } = step(stopped, { type: 'SESSION_STARTED', deviceName: 'Chambre', resumed: true });
  assert.equal(state.stopping, false); assert.equal(state.deviceName, 'Chambre'); assert.equal(state.connected, true);
  assert.equal(step(state, playing({ filmId: 9 })).state.phase, 'remote');
});
test('CAST MACHINE AJOUT: séance revenue hors repos → connexion à jour, pas de sélecteur parasite (D7)', () => {
  const back = run([...toEnded, { type: 'SESSION_ENDED' }, { ...started, resumed: true }]);
  assert.equal(back.state.phase, 'ended'); assert.equal(back.state.connected, true);
  const r = step(back.state, ask8);
  assert.equal(r.state.phase, 'loading'); assert.ok(!r.effects.some(e => e.type === 'OPEN_PICKER'));
});
test('CAST MACHINE AJOUT: autre film demandé depuis la liaison perdue → chargement, ancien film clos', () => {
  const lost = reach('lost');
  const r = step(lost, ask8);
  assert.equal(r.state.phase, 'loading'); assert.equal(r.state.filmId, 8);
  assert.deepEqual(r.effects.slice(0, 2), [
    { type: 'SERVER_CLOSE', filmId: 7, position: 10, finished: false },
    { type: 'REMEMBER_FILM', filmId: null },
  ]);
  const same = step(lost, ask);
  assert.equal(same.state, lost); assert.deepEqual(same.effects, []);
});
test('CAST MACHINE AJOUT: quitter « Film terminé » pour un autre film l\'oublie', () => {
  const r = step({ ...reach('ended'), connected: false }, ask8);
  assert.equal(r.state.phase, 'choosing');
  assert.deepEqual(r.effects, [{ type: 'REMEMBER_FILM', filmId: null }, { type: 'OPEN_PICKER' }]);
});
test('CAST MACHINE AJOUT: location disparue après la fin → puce retirée, la TV laissée à son accueil', () => {
  const { state, effects } = step(reach('ended'), { type: 'RENTAL_GONE', filmId: 7 });
  assert.equal(state.phase, 'idle'); assert.equal(castOwnsFilm(state), null);
  assert.deepEqual(effects, [{ type: 'REMEMBER_FILM', filmId: null }]);
});
test('CAST MACHINE AJOUT: la TV finit par jouer le film → son message d\'échec et sa reprise locale tombent', () => {
  // Chargement déclaré trop long, puis la TV démarre quand même : la télécommande, sans le message d'échec.
  let r = run([ready, ask, started, { type: 'TIMEOUT', timer: 'load' }, playing()]);
  assert.equal(r.state.phase, 'remote'); assert.equal(r.state.notice, null);
  assert.ok(r.effects.some(e => e.type === 'SERVER_REPORT' && e.filmId === 7));
  // « Sur ce téléphone », puis le film relancé sur la TV avant que le lecteur ait repris : pas sur les deux écrans.
  r = run([...toRemote, { type: 'USER_TO_PHONE' }, { type: 'SESSION_ENDED' }, started, playing()]);
  assert.equal(r.state.phase, 'remote'); assert.equal(r.state.resume, null);
  // Une reprise d'un autre film, elle, reste.
  r = run([...toRemote, { type: 'USER_TO_PHONE' }, { type: 'SESSION_ENDED' }, started, playing({ filmId: 9 })]);
  assert.deepEqual(r.state.resume, { filmId: 7, position: 10, play: true });
});
test('CAST MACHINE AJOUT: un film jamais parti est oublié → une séance retrouvée n\'annonce pas d\'arrêt', () => {
  for (const abandon of [[{ type: 'PICKER_CANCELLED' }], [{ type: 'PICKER_FAILED' }], [starting, { type: 'TIMEOUT', timer: 'connect' }], [started, { type: 'LOAD_FAILED' }]]) {
    const { state, effects } = run([ready, ask, ...abandon, started, { type: 'NO_MEDIA' }]);
    assert.equal(state.phase, 'idle');
    assert.ok(!effects.some(e => e.type === 'READ_RENTAL'), abandon.map(e => e.type).join(' → '));
    assert.equal(state.filmId, null);
  }
});
test('CAST MACHINE AJOUT: vue d\'un autre film selon la phase', () => {
  const expected = { idle: 'local', choosing: 'local', connecting: 'other-on-tv', loading: 'other-on-tv', remote: 'other-on-tv', ended: 'local', lost: 'other-on-tv' };
  for (const phase of PHASES) {
    assert.equal(castView(reach(phase), 8), expected[phase], phase);
    assert.equal(castView(reach(phase), null), expected[phase], `${phase}, lecteur sans film`);
  }
});

// ---------------------------------------------------------------------------------------------------------
// Correctif 1 (arbitrages du contrôleur) : la position du serveur quand la machine n'en connaît aucune, et la
// prévisualisation reconnue sur un film retrouvé
// ---------------------------------------------------------------------------------------------------------

const rentalAt = (watchProgress, watchPosition) => ({ type: 'RENTAL_STATE', filmId: 7, exists: true, watchProgress, watchPosition });

test('CAST MACHINE CORRECTIF: après rechargement, la reprise part de la position notée par le serveur', () => {
  let { state } = run([{ ...ready, rememberedFilmId: 7 }, rentalAt(40, 812)]);
  assert.deepEqual(state.resume, { filmId: 7, position: 812, play: false });
  // Même chose quand la TV, muette après le rechargement, finit par dire qu'elle ne joue plus rien.
  ({ state } = run([{ ...ready, hasSession: true, rememberedFilmId: 7 }, { type: 'STATUS_FAILED' }, { type: 'NO_MEDIA' }, rentalAt(40, 812)]));
  assert.equal(state.phase, 'idle'); assert.deepEqual(state.resume, { filmId: 7, position: 812, play: false });
});
test('CAST MACHINE CORRECTIF: une position connue de la machine passe avant celle du serveur', () => {
  let { state } = run([...toRemote, playing({ position: 300 }), { type: 'NO_MEDIA' }, rentalAt(40, 812)]);
  assert.deepEqual(state.resume, { filmId: 7, position: 300, play: false });
  ({ state } = run([...toRemote, playing({ position: 300 }), { type: 'STATUS_FAILED' }, { type: 'NO_MEDIA' }, rentalAt(40, 812)]));
  assert.deepEqual(state.resume, { filmId: 7, position: 300, play: false });
});
test('CAST MACHINE CORRECTIF: liaison perdue juste après un rechargement → aucune position inventée (null)', () => {
  // La TV n'a rien dit depuis le rechargement : la machine ne connaît aucune position. Le lecteur reprendra à
  // celle de la location, le serveur garde la sienne.
  const lostAfterReload = [{ ...ready, hasSession: true, rememberedFilmId: 7 }, { type: 'STATUS_FAILED' }];
  for (const [type, play] of [['USER_TO_PHONE', true], ['USER_STOP', false]]) {
    const { state, effects } = run([...lostAfterReload, { type }]);
    assert.deepEqual(state.resume, { filmId: 7, position: null, play }, type);
    assert.deepEqual(effects.slice(-3), [
      { type: 'STOP_AND_END_SESSION' },
      { type: 'SERVER_CLOSE', filmId: 7, position: null, finished: false },
      { type: 'REMEMBER_FILM', filmId: null },
    ], type);
  }
  // Même liaison perdue, autres sorties : fin de séance, erreur de la TV, autre film demandé.
  let r = run([...lostAfterReload, { type: 'SESSION_ENDED' }]);
  assert.deepEqual(r.state.resume, { filmId: 7, position: null, play: false });
  assert.deepEqual(ofType(r.effects, 'SERVER_CLOSE'), [{ type: 'SERVER_CLOSE', filmId: 7, position: null, finished: false }]);
  r = run([...lostAfterReload, tvIdle('ERROR')]);
  assert.deepEqual(r.state.resume, { filmId: 7, position: null, play: false });
  assert.deepEqual(ofType(r.effects, 'SERVER_CLOSE'), [{ type: 'SERVER_CLOSE', filmId: 7, position: null, finished: false }]);
  r = run([...lostAfterReload, ask8]);
  assert.deepEqual(ofType(r.effects, 'SERVER_CLOSE'), [{ type: 'SERVER_CLOSE', filmId: 7, position: null, finished: false }]);
  // Dès que la TV a dit une position, elle sert — 0 compris, c'est alors une vraie position.
  for (const at of [120, 0]) {
    r = run([...lostAfterReload, playing({ position: at }), { type: 'STATUS_FAILED' }, { type: 'USER_TO_PHONE' }]);
    assert.deepEqual(r.state.resume, { filmId: 7, position: at, play: true });
    assert.deepEqual(ofType(r.effects, 'SERVER_CLOSE'), [{ type: 'SERVER_CLOSE', filmId: 7, position: at, finished: false }]);
  }
});
test('CAST MACHINE CORRECTIF: tout arrêt de séance la déclare fermée dans le même pas', () => {
  const stops = [
    [...toRemote, { type: 'USER_STOP' }],
    [...toRemote, { type: 'USER_TO_PHONE' }],
    [...toLost, { type: 'USER_STOP' }],
    [...toLost, { type: 'USER_TO_PHONE' }],
    [...toRemote, { type: 'RENTAL_GONE', filmId: 7 }],
    [...toLost, { type: 'RENTAL_GONE', filmId: 7 }],
    [ready, ask, started, { type: 'RENTAL_GONE', filmId: 7 }],
    [ready, ask, started, { type: 'USER_CANCEL' }],
    [{ ...ready, hasSession: true, rememberedFilmId: 7 }, { type: 'NO_MEDIA' }, { ...rentalAt(0, 0), exists: false }],
  ];
  for (const events of stops) {
    const label = events.map(e => e.type).join(' → ');
    const before = run(events.slice(0, -1)).state;
    assert.equal(before.connected, true, label);
    const out = step(before, events.at(-1));
    assert.ok(out.effects.some(e => e.type === 'STOP_AND_END_SESSION'), label);
    assert.equal(out.state.connected, false, label); assert.equal(out.state.stopping, true, label);
    // Une nouvelle demande repasse par le sélecteur, au lieu de charger sur la séance qui se ferme.
    const next = step(out.state, ask8);
    assert.equal(next.state.phase, 'choosing', label); assert.deepEqual(next.effects, [{ type: 'OPEN_PICKER' }], label);
  }
});
test('CAST MACHINE CORRECTIF: nouvelle demande pendant que la séance se ferme → sélecteur, statuts tardifs sans effet (S4)', () => {
  const stopped = run([...toRemote, playing({ position: 300 }), { type: 'USER_STOP' }]).state;
  const asked = step(stopped, ask);
  assert.equal(asked.state.phase, 'choosing'); assert.deepEqual(asked.effects, [{ type: 'OPEN_PICKER' }]);
  // Le dernier statut de l'ancien média arrive : rien ne s'ouvre.
  const late = step(asked.state, playing({ position: 301 }));
  assert.equal(late.state.phase, 'choosing'); assert.deepEqual(late.effects, []);
  // Puis la fin de l'ancienne séance : aucun message « s'est arrêtée ».
  const closed = step(late.state, { type: 'SESSION_ENDED' });
  assert.equal(closed.state.phase, 'choosing'); assert.equal(closed.state.notice, null); assert.deepEqual(closed.effects, []);
  // Rejeu d'un bloc depuis l'arrêt : un seul sélecteur, aucune séance serveur ouverte.
  const after = runFrom(stopped, [ask, playing({ position: 301 }), { type: 'SESSION_ENDED' }]);
  assert.deepEqual(after.effects, [{ type: 'OPEN_PICKER' }]);
  assert.equal(after.state.phase, 'choosing'); assert.equal(after.state.notice, null);
});
test('CAST MACHINE CORRECTIF: film retrouvé en prévisualisation → aucun effet serveur', () => {
  const reload = { ...ready, hasSession: true };
  const tails = [
    [{ type: 'TICK' }, { type: 'PAGE_HIDDEN' }, { type: 'USER_STOP' }],
    [{ type: 'TICK' }, tvIdle('FINISHED', { preview: true }), { type: 'USER_DISMISS' }],
    [{ type: 'NO_MEDIA' }],
    [{ type: 'STATUS_FAILED' }, playing({ preview: true }), { type: 'USER_TO_PHONE' }],
    [tvIdle('ERROR', { preview: true })],
    [{ type: 'SESSION_ENDED' }],
  ];
  for (const tail of tails) {
    const adopted = run([reload, playing({ preview: true })]);
    assert.equal(adopted.state.phase, 'remote'); assert.equal(adopted.state.tracked, false);
    const { effects } = runFrom(adopted.state, tail);
    const leaked = [...adopted.effects, ...effects].filter(e => SERVER_EFFECTS.includes(e.type));
    assert.deepEqual(leaked, [], `aucun effet serveur après ${tail.map(e => e.type).join(' → ')}`);
  }
  // Un aperçu qui prend la TV à la place de notre film : le nôtre est clos, l'aperçu n'est pas suivi.
  const { state, effects } = run([...toRemote, playing({ filmId: 9, preview: true }), { type: 'TICK' }]);
  assert.equal(state.filmId, 9); assert.equal(state.tracked, false);
  assert.deepEqual(effects.filter(e => SERVER_EFFECTS.includes(e.type) && e.filmId === 9), []);
  assert.ok(effects.some(e => e.type === 'SERVER_CLOSE' && e.filmId === 7));
});
test('CAST MACHINE CORRECTIF: film retrouvé hors prévisualisation → suivi', () => {
  let { state, effects } = run([{ ...ready, hasSession: true }, playing({ preview: false }), { type: 'TICK' }]);
  assert.equal(state.tracked, true);
  assert.deepEqual(ofType(effects, 'REMEMBER_FILM'), [{ type: 'REMEMBER_FILM', filmId: 7 }]);
  assert.deepEqual(ofType(effects, 'SERVER_REPORT'), [
    { type: 'SERVER_REPORT', filmId: 7, position: 10, duration: 600 },
    { type: 'SERVER_REPORT', filmId: 7, position: 10, duration: 600 },
  ]);
  // Après une prévisualisation dans la même page, un vrai film retrouvé redevient suivi.
  ({ state, effects } = run([ready, preview, started, playing(), { type: 'USER_STOP' }, { type: 'SESSION_ENDED' }, started, playing({ filmId: 9 })]));
  assert.equal(state.tracked, true);
  assert.deepEqual(effects.slice(-2), [
    { type: 'SERVER_REPORT', filmId: 9, position: 10, duration: 600 },
    { type: 'REMEMBER_FILM', filmId: 9 },
  ]);
});
test('CAST MACHINE CORRECTIF: une demande d\'ici garde son propre suivi, quel que soit le média', () => {
  // Demande suivie, média marqué aperçu (incohérent) : la demande l'emporte.
  let { state, effects } = run([ready, ask, started, playing({ preview: true }), { type: 'TICK' }]);
  assert.equal(state.tracked, true);
  assert.ok(effects.some(e => e.type === 'SERVER_OPEN') && effects.some(e => e.type === 'SERVER_REPORT'));
  // Prévisualisation demandée ici, média non marqué : toujours rien côté serveur, y compris liaison revenue.
  ({ state, effects } = run([ready, preview, started, playing(), { type: 'STATUS_FAILED' }, playing(), { type: 'TICK' }]));
  assert.equal(state.phase, 'remote'); assert.equal(state.tracked, false);
  assert.deepEqual(effects.filter(e => SERVER_EFFECTS.includes(e.type)), []);
});

// ---------------------------------------------------------------------------------------------------------
// Vague de corrections de la relecture finale (final-fix-brief, A1) : une lecture de location périmée ne coupe plus
// la télécommande. La séance d'une page rechargée peut revenir APRÈS le délai de 500 ms : SDK_READY part alors sans
// elle et relit la location du film mémorisé ; la TV répond ensuite qu'elle joue, et la location (sous 100 %) arrive
// après coup. Seule une relecture que la machine attend (plus de média en télécommande ou liaison perdue) conclut.
// ---------------------------------------------------------------------------------------------------------

test('CAST MACHINE A1: une relecture partie avant la reprise de la séance ne coupe pas la télécommande', () => {
  const reloaded = [{ ...ready, rememberedFilmId: 7 }, { ...started, resumed: true }, playing({ position: 300 })];
  const before = run(reloaded);
  assert.equal(before.state.phase, 'remote', 'préalable : la TV joue, télécommande');
  assert.deepEqual(ofType(before.effects, 'READ_RENTAL'), [{ type: 'READ_RENTAL', filmId: 7 }], 'la relecture est partie au SDK_READY');
  const { state, effects } = step(before.state, rentalAt(40, 812));
  assert.equal(state.phase, 'remote'); assert.equal(castView(state, 7), 'remote'); assert.equal(castOwnsFilm(state), 7);
  assert.equal(state.notice, null, 'aucun « La diffusion … s\'est arrêtée »');
  assert.deepEqual(effects, [], 'ni SERVER_CLOSE ni REMEMBER_FILM null');
  // La TV se tait juste après : la même lecture périmée ne conclut pas davantage depuis la liaison perdue.
  const lost = runFrom(before.state, [{ type: 'STATUS_FAILED' }, rentalAt(40, 812)]);
  assert.equal(lost.state.phase, 'lost'); assert.deepEqual(lost.effects, []);
});
test('CAST MACHINE A1: le chemin légitime conclut toujours — plus de média sous 95 %, puis la location', () => {
  for (const phase of ['remote', 'lost']) {
    const { state, effects } = runFrom(reach(phase), [{ type: 'NO_MEDIA' }, rentalAt(40, 812)]);
    assert.equal(state.phase, 'idle', phase); assert.equal(state.notice.code, 'stopped_elsewhere', phase);
    assert.deepEqual(state.resume, { filmId: 7, position: 10, play: false }, phase);
    assert.deepEqual(effects, [
      { type: 'READ_RENTAL', filmId: 7 },
      { type: 'SERVER_CLOSE', filmId: 7, position: null, finished: false },
      { type: 'REMEMBER_FILM', filmId: null },
    ], phase);
    // Vue jusqu'au bout : film terminé.
    assert.equal(runFrom(reach(phase), [{ type: 'NO_MEDIA' }, rentalAt(100, 0)]).state.phase, 'ended', phase);
  }
});
test('CAST MACHINE A1: la TV reparle avant la réponse du serveur → la relecture n\'est plus attendue', () => {
  const { state, effects } = runFrom(reach('remote'), [{ type: 'NO_MEDIA' }, playing({ position: 40 }), rentalAt(40, 812)]);
  assert.equal(state.phase, 'remote'); assert.equal(state.position, 40);
  assert.deepEqual(ofType(effects, 'SERVER_CLOSE'), []);
  // Depuis la liaison perdue aussi : la TV revenue, la télécommande reste.
  const lost = runFrom(reach('lost'), [{ type: 'NO_MEDIA' }, playing({ position: 40 }), rentalAt(40, 812)]);
  assert.equal(lost.state.phase, 'remote');
});
test('CAST MACHINE A1: une location disparue arrête la TV, attendue ou non', () => {
  for (const phase of ['remote', 'lost']) {
    const { state, effects } = step(reach(phase), { ...rentalAt(0, 0), exists: false });
    assert.equal(state.phase, 'idle', phase); assert.equal(state.notice.code, 'rental_over', phase);
    assert.ok(effects.some(e => e.type === 'STOP_AND_END_SESSION'), phase);
  }
});
test('CAST MACHINE A1: au repos avec film mémorisé, la location relue conclut comme avant', () => {
  const { state } = run([{ ...ready, rememberedFilmId: 7 }, rentalAt(40, 812)]);
  assert.equal(state.phase, 'idle'); assert.equal(state.notice.code, 'stopped_elsewhere');
  assert.deepEqual(state.resume, { filmId: 7, position: 812, play: false });
});

// ---------------------------------------------------------------------------------------------------------
// Relecture finale, mineurs promus (final-fix-brief, B1, B3, B8, B9, B10)
// ---------------------------------------------------------------------------------------------------------

test('CAST MACHINE B1: le nom de l\'appareil d\'une séance reprise arrive avec SDK_READY', () => {
  // La séance reprise avant SDK_READY n'atteint pas la machine (le service la résume) : sans ce nom, les textes
  // disaient « la télé » pour toute la séance après un rechargement.
  const { state } = run([{ ...ready, hasSession: true, deviceName: 'Salon', rememberedFilmId: 7 }]);
  assert.equal(state.deviceName, 'Salon');
  assert.equal(run([{ ...ready, hasSession: false, deviceName: null }]).state.deviceName, null);
});

test('CAST MACHINE B3: un IDLE sans raison à 95 % ou plus de la dernière durée connue est une fin', () => {
  const near = run([...toRemote, playing({ position: 582 })]).state;          // 582 / 600 = 97 %
  let r = step(near, tvIdle(null));
  assert.equal(r.state.phase, 'ended');
  assert.deepEqual(r.effects, [{ type: 'SERVER_CLOSE', filmId: 7, position: null, finished: true }]);
  // Les raisons dites gardent leur sens, même près de la fin.
  for (const [reason, code] of [['CANCELLED', 'stopped_elsewhere'], ['INTERRUPTED', 'stopped_elsewhere'], ['ERROR', 'tv_error']]) {
    r = step(near, tvIdle(reason));
    assert.equal(r.state.phase, 'idle', reason); assert.equal(r.state.notice.code, code, reason);
  }
  // Sous 95 %, sans raison : un arrêt.
  r = step(run([...toRemote, playing({ position: 300 })]).state, tvIdle(null));
  assert.equal(r.state.phase, 'idle'); assert.equal(r.state.notice.code, 'stopped_elsewhere');
});

test('CAST MACHINE B8: au repos avec film mémorisé, un IDLE vaut « plus de média » ; la fin de ce film, une fin', () => {
  const reloaded = { ...ready, hasSession: true, deviceName: 'Salon', rememberedFilmId: 7 };
  for (const status of [tvIdle('CANCELLED'), tvIdle(null), tvIdle('INTERRUPTED', { filmId: null }), tvIdle('FINISHED', { filmId: 9 })]) {
    const { state, effects } = run([reloaded, status]);
    assert.equal(state.phase, 'idle', JSON.stringify(status));
    assert.deepEqual(ofType(effects, 'READ_RENTAL'), [{ type: 'READ_RENTAL', filmId: 7 }], JSON.stringify(status));
  }
  const finished = run([reloaded, tvIdle('FINISHED')]);
  assert.equal(finished.state.phase, 'ended'); assert.equal(castOwnsFilm(finished.state), 7);
  assert.deepEqual(ofType(finished.effects, 'SERVER_CLOSE'), [{ type: 'SERVER_CLOSE', filmId: 7, position: null, finished: true }]);
  // Un média qui n'est pas d'ici joue : notre film n'y est plus, on relit sa location.
  const foreign = run([reloaded, playing({ filmId: null })]);
  assert.equal(foreign.state.phase, 'idle');
  assert.deepEqual(ofType(foreign.effects, 'READ_RENTAL'), [{ type: 'READ_RENTAL', filmId: 7 }]);
  // Sans film mémorisé, rien ne change : un IDLE au repos ne dit rien.
  const free = run([{ ...ready, hasSession: true }]).state;
  assert.equal(step(free, tvIdle('CANCELLED')).state, free);
});

test('CAST MACHINE B9: castPending — le film mémorisé attend la TV ou le serveur, et l\'attente a une fin', async () => {
  const { castPending } = await import('../../src/cast/cast-machine.ts');
  // SDK pas encore prêt : la machine ne sait pas encore ce que joue la TV ; seul le film mémorisé attend.
  assert.equal(castPending(initialCastState, 7, 7), true);
  assert.equal(castPending(initialCastState, 8, 7), false);
  assert.equal(castPending(initialCastState, 7, null), false);
  assert.equal(castPending(initialCastState, null, 7), false);
  // SDK prêt, séance reprise : on attend la réponse de la TV.
  const reloaded = { ...ready, hasSession: true, deviceName: 'Salon', rememberedFilmId: 7 };
  const asking = run([reloaded]).state;
  assert.equal(castPending(asking, 7, 7), true); assert.equal(castPending(asking, 8, 7), false);
  // Plus de média : on attend la location.
  const reading = step(asking, { type: 'NO_MEDIA' }).state;
  assert.equal(castPending(reading, 7, 7), true);
  // Chaque issue met fin à l'attente : la TV joue, se tait, la location dit, ou ne peut pas être relue.
  const exits = {
    'la TV joue': step(asking, playing()).state,
    'la TV se tait': step(asking, { type: 'STATUS_FAILED' }).state,
    'location relue (40 %)': step(reading, rentalAt(40, 812)).state,
    'location relue (100 %)': step(reading, rentalAt(100, 0)).state,
    'location disparue': step(reading, { ...rentalAt(0, 0), exists: false }).state,
    'location illisible': step(reading, { type: 'RENTAL_UNREAD', filmId: 7 }).state,
  };
  for (const [label, state] of Object.entries(exits)) assert.equal(castPending(state, 7, 7), false, label);
  // Sans séance au démarrage : la relecture de la location est l'attente.
  const noSession = run([{ ...ready, rememberedFilmId: 7 }]).state;
  assert.equal(castPending(noSession, 7, 7), true);
  assert.equal(castPending(step(noSession, { type: 'RENTAL_UNREAD', filmId: 7 }).state, 7, 7), false);
  // Rien d'autre n'attend : repos sans film mémorisé, et toutes les autres phases.
  assert.equal(castPending(run([ready]).state, 7, 7), false);
  for (const phase of PHASES.filter((p) => p !== 'idle')) assert.equal(castPending(reach(phase), 7, 7), false, phase);
});

test('CAST MACHINE B9: location illisible — au repos, le film mémorisé cesse d\'être attendu ; ailleurs rien', () => {
  const noSession = run([{ ...ready, rememberedFilmId: 7 }]).state;
  const { state, effects } = step(noSession, { type: 'RENTAL_UNREAD', filmId: 7 });
  assert.equal(state.phase, 'idle'); assert.equal(state.filmId, null); assert.equal(state.notice, null);
  // Le film reste mémorisé pour la page suivante : on ne sait rien de plus de lui.
  assert.deepEqual(effects, []);
  // En télécommande ou liaison perdue, la surveillance redemandera : rien ne change.
  for (const phase of ['remote', 'lost']) {
    const before = step(reach(phase), { type: 'NO_MEDIA' }).state;
    assert.equal(step(before, { type: 'RENTAL_UNREAD', filmId: 7 }).state, before, phase);
  }
  // Un autre film : rien.
  assert.equal(step(noSession, { type: 'RENTAL_UNREAD', filmId: 8 }).state, noSession);
});

test('CAST MACHINE B10: « Annuler » pendant la connexion arrête aussi la séance qui s\'ouvre', () => {
  const { state, effects } = step(reach('connecting'), { type: 'USER_CANCEL' });
  assert.equal(state.phase, 'idle'); assert.equal(state.notice, null);
  assert.deepEqual(effects, [{ type: 'CLEAR_TIMER', timer: 'connect' }, { type: 'STOP_AND_END_SESSION' }]);
  assert.equal(state.stopping, true, 'les statuts tardifs du lancement annulé sont ignorés');
  assert.equal(state.connected, false);
});

test('CAST MACHINE B6: le lecteur se ferme — son message et sa reprise en attente partent, « Location terminée » reste', () => {
  // Message d'échec pour ce film : fermé avec le lecteur.
  const failed = run([ready, ask, { type: 'PICKER_FAILED' }]).state;
  assert.equal(failed.notice.code, 'connect_failed');
  assert.equal(step(failed, { type: 'PLAYER_CLOSED', filmId: 7 }).state.notice, null);
  // … pas celui d'un autre film.
  assert.equal(step(failed, { type: 'PLAYER_CLOSED', filmId: 8 }).state, failed);
  // Arrêt venu d'ailleurs, lecteur ouvert sans avoir pris la reprise : message et reprise partent.
  const stopped = run([...toRemote, tvIdle('CANCELLED')]).state;
  assert.notEqual(stopped.resume, null);
  let r = step(stopped, { type: 'PLAYER_CLOSED', filmId: 7 });
  assert.equal(r.state.notice, null); assert.equal(r.state.resume, null); assert.deepEqual(r.effects, []);
  assert.equal(r.state.phase, 'idle');
  // « Location terminée » : la borne doit encore le montrer, lecteur fermé.
  const over = step(reach('remote'), { type: 'RENTAL_GONE', filmId: 7 }).state;
  r = step(over, { type: 'PLAYER_CLOSED', filmId: 7 });
  assert.equal(r.state.notice.code, 'rental_over');
  // Un film terminé n'est pas oublié par la fermeture : seul « ÉJECTER » ou le rembobinage l'oublient.
  const ended = reach('ended');
  const closed = step(ended, { type: 'PLAYER_CLOSED', filmId: 7 });
  assert.equal(closed.state.phase, 'ended'); assert.equal(castOwnsFilm(closed.state), 7); assert.deepEqual(closed.effects, []);
});

// ---------------------------------------------------------------------------------------------------------
// Changer de version sur la télé (spec du 19/11, § 4.3 c ; spec du 15/12, § 6.5)
// ---------------------------------------------------------------------------------------------------------

const mediaVo = { ...media, url: 'https://s/vo.mp4', startAt: 123 };
const toVo = { type: 'REQUEST_VERSION', filmId: 7, media: mediaVo, fallback: media, labels: { asked: 'VO', kept: 'VF' } };
const swapping = () => step(reach('remote'), toVo).state;
const swapDetail = { failed: 'VO', kept: 'VF' };

test('CAST MACHINE: changer de version en télécommande recharge l\'autre fichier, sans sélecteur ni fermeture de séance', () => {
  const { state, effects } = step(reach('remote'), toVo);
  assert.equal(state.phase, 'loading'); assert.equal(state.filmId, 7); assert.equal(state.media, mediaVo);
  assert.deepEqual(state.swap, { fallback: media, labels: { asked: 'VO', kept: 'VF' } });
  assert.deepEqual(effects, [{ type: 'LOAD_MEDIA', filmId: 7, media: mediaVo }, { type: 'START_TIMER', timer: 'load', ms: CAST_LOAD_TIMEOUT_MS }]);
  assert.ok(!effects.some(e => e.type === 'OPEN_PICKER' || e.type === 'SERVER_CLOSE'));
});
test('CAST MACHINE: changer de version est ignoré hors télécommande, pour un autre film, commande en vol, ou changement en cours', () => {
  for (const phase of PHASES.filter(p => p !== 'remote')) {
    const before = reach(phase);
    const out = step(before, toVo);
    assert.equal(out.state, before, `${phase} : état inchangé`); assert.deepEqual(out.effects, []);
  }
  const remote = reach('remote');
  assert.equal(step(remote, { ...toVo, filmId: 8 }).state, remote);
  const busy = step(remote, { type: 'COMMAND', command: { kind: 'toggle' } }).state;
  assert.equal(step(busy, toVo).state, busy, 'commande en vol');
  assert.deepEqual(step(busy, toVo).effects, []);
});
test('CAST MACHINE: demande de version répétée pendant le changement = un seul chargement', () => {
  const { effects } = runFrom(reach('remote'), [toVo, toVo, { ...toVo, media: media8 }]);
  assert.equal(ofType(effects, 'LOAD_MEDIA').length, 1);
});
test('CAST MACHINE: la nouvelle version qui joue → télécommande, même séance serveur (SERVER_REPORT, pas SERVER_OPEN)', () => {
  const { state, effects } = step(swapping(), playing({ position: 124 }));
  assert.equal(state.phase, 'remote'); assert.equal(state.swap, null); assert.equal(state.notice, null);
  assert.equal(state.position, 124); assert.equal(state.tracked, true); assert.equal(state.media, null);
  assert.deepEqual(effects, [
    { type: 'CLEAR_TIMER', timer: 'load' },
    { type: 'SERVER_REPORT', filmId: 7, position: 124, duration: 600 },
    { type: 'REMEMBER_FILM', filmId: 7 },
  ]);
  assert.ok(!effects.some(e => e.type === 'SERVER_OPEN'));
});
test('CAST MACHINE: pendant le changement, l\'ancien média qui parle (IDLE, autre film) ne conclut rien', () => {
  const before = swapping();
  assert.equal(step(before, tvIdle('INTERRUPTED')).state, before);
  assert.equal(step(before, playing({ filmId: 8 })).state, before);
});
test('CAST MACHINE: la nouvelle version ne charge pas → un repli sur l\'ancienne, avec son message, sans quitter loading', () => {
  for (const fail of [{ type: 'LOAD_FAILED' }, { type: 'TIMEOUT', timer: 'load' }]) {
    const { state, effects } = step(swapping(), fail);
    assert.equal(state.phase, 'loading'); assert.equal(state.media, media);
    assert.deepEqual(state.swap, { fallback: null, labels: { asked: 'VO', kept: 'VF' } });
    assert.deepEqual(state.notice, { code: 'version_failed', filmId: 7, deviceName: 'Salon', detail: swapDetail });
    assert.deepEqual(effects, [{ type: 'LOAD_MEDIA', filmId: 7, media }, { type: 'START_TIMER', timer: 'load', ms: CAST_LOAD_TIMEOUT_MS }]);
  }
});
test('CAST MACHINE: l\'ancienne version qui rejoue → télécommande qui garde le message du repli', () => {
  const failedOnce = step(swapping(), { type: 'LOAD_FAILED' }).state;
  const { state, effects } = step(failedOnce, playing({ position: 125 }));
  assert.equal(state.phase, 'remote'); assert.equal(state.swap, null);
  assert.deepEqual(state.notice, { code: 'version_failed', filmId: 7, deviceName: 'Salon', detail: swapDetail });
  assert.ok(ofType(effects, 'SERVER_REPORT').length === 1 && !ofType(effects, 'SERVER_OPEN').length);
});
test('CAST MACHINE: le repli échoue aussi → repos, load_failed, séance serveur close, reprise locale en pause, jamais de boucle', () => {
  for (const fail of [{ type: 'LOAD_FAILED' }, { type: 'TIMEOUT', timer: 'load' }]) {
    const failedOnce = step(swapping(), { type: 'LOAD_FAILED' }).state;
    const { state, effects } = step(failedOnce, fail);
    assert.equal(state.phase, 'idle'); assert.equal(state.filmId, null); assert.equal(state.swap, null); assert.equal(state.media, null);
    assert.deepEqual(state.notice, { code: 'load_failed', filmId: 7, deviceName: 'Salon' });
    assert.deepEqual(state.resume, { filmId: 7, position: 10, play: false });
    assert.deepEqual(ofType(effects, 'SERVER_CLOSE'), [{ type: 'SERVER_CLOSE', filmId: 7, position: 10, finished: false }]);
    assert.ok(!effects.some(e => e.type === 'LOAD_MEDIA'));
  }
  // Le refus de la TV laisse le délai en route : il est levé ; son propre délai dépassé n'a plus rien à lever.
  const failedOnce = step(swapping(), { type: 'LOAD_FAILED' }).state;
  assert.deepEqual(ofType(step(failedOnce, { type: 'LOAD_FAILED' }).effects, 'CLEAR_TIMER'), [{ type: 'CLEAR_TIMER', timer: 'load' }]);
  assert.deepEqual(ofType(step(failedOnce, { type: 'TIMEOUT', timer: 'load' }).effects, 'CLEAR_TIMER'), []);
});
test('CAST MACHINE: un échec de chargement sans changement de version reste un load_failed sans reprise ni clôture', () => {
  const { state, effects } = step(reach('loading'), { type: 'LOAD_FAILED' });
  assert.equal(state.phase, 'idle'); assert.equal(state.notice.code, 'load_failed'); assert.equal(state.resume, null);
  assert.ok(!effects.some(e => e.type === 'SERVER_CLOSE'));
});
test('CAST MACHINE: Arrêter ou « Sur ce téléphone » pendant un changement = comme en télécommande, délai levé', () => {
  for (const [type, play] of [['USER_STOP', false], ['USER_TO_PHONE', true]]) {
    for (const before of [swapping(), step(swapping(), { type: 'LOAD_FAILED' }).state]) {
      const { state, effects } = step(before, { type });
      assert.equal(state.phase, 'idle'); assert.equal(state.swap, null); assert.equal(state.notice, null);
      assert.deepEqual(state.resume, { filmId: 7, position: 10, play });
      assert.deepEqual(effects, [
        { type: 'CLEAR_TIMER', timer: 'load' },
        { type: 'STOP_AND_END_SESSION' },
        { type: 'SERVER_CLOSE', filmId: 7, position: 10, finished: false },
        { type: 'REMEMBER_FILM', filmId: null },
      ]);
    }
  }
  // Hors changement, un chargement ordinaire n'est pas concerné par ces gestes.
  const loading = reach('loading');
  assert.equal(step(loading, { type: 'USER_STOP' }).state, loading);
});
test('CAST MACHINE: swap est null hors de loading, sur tous les chemins existants', () => {
  for (const phase of PHASES) assert.equal(reach(phase).swap, null, phase);
  const paths = [
    [...toRemote, toVo, playing()],
    [...toRemote, toVo, { type: 'LOAD_FAILED' }, { type: 'LOAD_FAILED' }],
    [...toRemote, toVo, { type: 'USER_CANCEL' }],
    [...toRemote, toVo, { type: 'RENTAL_GONE', filmId: 7 }],
    [...toRemote, toVo, { type: 'USER_STOP' }],
    [...toRemote, toVo, { type: 'LOAD_FAILED' }, playing(), tvIdle('FINISHED')],
  ];
  for (const events of paths) {
    let state = freeze(initialCastState);
    for (const event of events) {
      state = freeze(castReduce(state, freeze(event)).state);
      if (state.phase !== 'loading') assert.equal(state.swap, null, `${event.type} → ${state.phase}`);
    }
  }
});
test('CAST MACHINE: un second changement réussi après un repli efface le message du premier', () => {
  const afterFallback = runFrom(reach('remote'), [toVo, { type: 'LOAD_FAILED' }, playing()]).state;
  assert.equal(afterFallback.phase, 'remote'); assert.equal(afterFallback.notice.code, 'version_failed');
  const again = step(afterFallback, toVo);
  assert.equal(again.state.notice, null, 'le message part dès que le nouveau changement commence');
  const done = step(again.state, playing({ position: 130 })).state;
  assert.equal(done.phase, 'remote'); assert.equal(done.notice, null);
  // Un message d'un autre film n'est pas celui-ci : il reste.
  const other = { ...afterFallback, notice: { code: 'tv_error', filmId: 8, deviceName: 'Salon' } };
  assert.equal(step(other, toVo).state.notice.filmId, 8);
});

// Tâche 11, correction avant relecture : « Le film continue en VF » n'est plus vrai quand le film est fini — sinon le
// lecteur, en vue « ended », le remontrait dans son en-tête sous « BE KIND REWIND ».
test('CAST MACHINE: un film fini sur la télé efface le message du repli de sa version', () => {
  const afterFallback = runFrom(reach('remote'), [toVo, { type: 'LOAD_FAILED' }, playing({ position: 590 })]).state;
  assert.equal(afterFallback.phase, 'remote'); assert.equal(afterFallback.notice.code, 'version_failed');
  // Fin dite par la télé.
  const finished = step(afterFallback, tvIdle('FINISHED')).state;
  assert.equal(finished.phase, 'ended'); assert.equal(finished.notice, null, 'IDLE FINISHED');
  // Plus de média, près de la fin : la machine juge sur la dernière position (D4).
  const gone = step(afterFallback, { type: 'NO_MEDIA' }).state;
  assert.equal(gone.phase, 'ended'); assert.equal(gone.notice, null, 'plus de média près de la fin');
  // Plus de média en route : la location relue dit le film vu jusqu'au bout.
  const asked = step({ ...afterFallback, position: 100 }, { type: 'NO_MEDIA' }).state;
  assert.equal(asked.rentalAsked, true);
  const read = step(asked, { type: 'RENTAL_STATE', filmId: 7, exists: true, watchProgress: 100, watchPosition: 0 }).state;
  assert.equal(read.phase, 'ended'); assert.equal(read.notice, null, 'fin lue sur la location');
  // Le message d'un AUTRE film n'est pas le sien : il reste.
  const other = { ...afterFallback, notice: { code: 'tv_error', filmId: 8, deviceName: 'Salon' } };
  assert.equal(step(other, tvIdle('FINISHED')).state.notice.filmId, 8);
});

// ---------------------------------------------------------------------------------------------------------
// Défilement par sauts (spec 2026-11-19, § 7.2 ; mesures du 21/11), retour au début, son coupé
// ---------------------------------------------------------------------------------------------------------

const SCAN_EFFECTS = (effects) => ofType(effects, 'SCAN_SEEK');
const scanFwd = (at = 1000) => ({ type: 'SCAN', direction: 1, at });
const scanBack = (at = 1000) => ({ type: 'SCAN', direction: -1, at });
const done = (id, at) => ({ type: 'SCAN_STEP_DONE', id, at });
/** La télécommande, position et durée choisies, puis un défilement lancé à t = 1000. */
function scanning(direction, o = {}) {
  const remote = runFrom(initialCastState, [ready, ask, started, playing({ position: 10, duration: 600, ...o })]).state;
  return step(remote, { type: 'SCAN', direction, at: 1000 });
}

test('CAST MACHINE SCAN: la première touche lance ×2 par un saut en pause à la position courante', () => {
  const { state, effects } = scanning(1);
  assert.equal(state.scan.direction, 1); assert.equal(state.scan.speed, 2); assert.equal(state.scan.lastAt, 1000);
  assert.deepEqual(effects, [{ type: 'SCAN_SEEK', id: state.scan.id, position: 10, resume: 'pause' }]);
  assert.equal(state.busy, false, 'un saut ne pose jamais busy'); assert.equal(state.paused, true);
});
test('CAST MACHINE SCAN: ×2 → ×4 → arrêt, chaque nouveau défilement prend un id neuf', () => {
  const first = scanning(1);
  const second = step(first.state, scanFwd(1500));
  assert.equal(second.state.scan.speed, 4); assert.notEqual(second.state.scan.id, first.state.scan.id);
  assert.deepEqual(SCAN_EFFECTS(second.effects), [{ type: 'SCAN_SEEK', id: second.state.scan.id, position: 10, resume: 'pause' }]);
  const stopped = step(second.state, scanFwd(2000));
  assert.equal(stopped.state.scan, null); assert.equal(stopped.state.paused, false);
  assert.deepEqual(SCAN_EFFECTS(stopped.effects), [{ type: 'SCAN_SEEK', id: second.state.scan.id, position: 10, resume: 'play' }]);
  assert.deepEqual(ofType(stopped.effects, 'SERVER_REPORT'), [{ type: 'SERVER_REPORT', filmId: 7, position: 10, duration: 600 }]);
  // Même id neuf après un arrêt : jamais celui d'avant (un accusé périmé ne doit pas être pris pour le bon).
  const again = step(stopped.state, scanFwd(3000));
  assert.ok(again.state.scan.id > second.state.scan.id);
});
test('CAST MACHINE SCAN: la touche de l\'autre sens repart à ×2 dans ce sens', () => {
  const back = step(step(scanning(1).state, scanFwd(1200)).state, scanBack(1400));
  assert.equal(back.state.scan.direction, -1); assert.equal(back.state.scan.speed, 2);
});
test('CAST MACHINE SCAN: un accusé fait le saut suivant, vitesse × temps écoulé, et la position avance', () => {
  const { state } = scanning(1);
  const r = step(state, done(state.scan.id, 1500));               // 0,5 s écoulée à ×2 = 1 s
  assert.equal(r.state.position, 11); assert.equal(r.state.scan.lastAt, 1500);
  assert.deepEqual(r.effects, [{ type: 'SCAN_SEEK', id: state.scan.id, position: 11, resume: 'pause' }]);
  const fast = step(step(state, scanFwd(1000)).state, done(step(state, scanFwd(1000)).state.scan.id, 1500));
  assert.equal(fast.state.position, 12, '0,5 s à ×4 = 2 s');
});
test('CAST MACHINE SCAN: le plancher fait un saut de 0,4 s à ×4 pour un accusé instantané', () => {
  const { state } = step(scanning(1).state, scanFwd(1000));
  const r = step(state, done(state.scan.id, 1000));
  assert.ok(Math.abs(r.state.position - 10.4) < 1e-9);
});
test('CAST MACHINE SCAN: en arrière, le saut recule', () => {
  const { state } = scanning(-1);
  const r = step(state, done(state.scan.id, 1500));
  assert.equal(r.state.position, 9);
});
test('CAST MACHINE SCAN: butée au début — dernier saut à 0 en pause, défilement fini', () => {
  const { state } = scanning(-1, { position: 0.5 });
  const r = step(state, done(state.scan.id, 1500));
  assert.equal(r.state.scan, null); assert.equal(r.state.position, 0); assert.equal(r.state.paused, true);
  assert.deepEqual(SCAN_EFFECTS(r.effects), [{ type: 'SCAN_SEEK', id: state.scan.id, position: 0, resume: 'pause' }]);
  assert.equal(ofType(r.effects, 'SERVER_REPORT').length, 1);
});
test('CAST MACHINE SCAN: butée à 10 s de la fin — saut à cette position, lecture reprise', () => {
  const { state } = scanning(1, { position: 588.5, duration: 600 });
  const r = step(state, done(state.scan.id, 1500));              // 588,5 + 1 = 589,5 ≥ 590 ? non
  assert.equal(r.state.scan.id, state.scan.id);
  const edge = step(r.state, done(state.scan.id, 2500));          // 589,5 + 2 s = 591,5 ≥ 590
  assert.equal(edge.state.scan, null); assert.equal(edge.state.position, 590); assert.equal(edge.state.paused, false);
  assert.deepEqual(SCAN_EFFECTS(edge.effects), [{ type: 'SCAN_SEEK', id: state.scan.id, position: 590, resume: 'play' }]);
  assert.equal(ofType(edge.effects, 'SERVER_REPORT').length, 1);
});
test('CAST MACHINE SCAN: durée inconnue — pas de butée en avant', () => {
  const remote = runFrom(initialCastState, [ready, ask, started, playing({ position: 700, duration: 0 })]).state;
  const { state } = step(remote, scanFwd(1000));
  assert.equal(state.duration, 0);
  const r = step(state, done(state.scan.id, 3000));
  assert.equal(r.state.scan.id, state.scan.id); assert.equal(r.state.position, 704);
});
test('CAST MACHINE SCAN: un accusé périmé est ignoré, sans effet', () => {
  const first = scanning(1).state;
  const second = step(first, scanFwd(1500)).state;                // ×4, id neuf
  const stale = step(second, done(first.scan.id, 1600));
  assert.equal(stale.state, second); assert.deepEqual(stale.effects, []);
  const none = step(freezeRemote(), done(1, 1600));
  assert.deepEqual(none.effects, []);
  function freezeRemote() { return reach('remote'); }
});
test('CAST MACHINE SCAN: pendant le défilement, aucun rapport au serveur ; un seul à la fin', () => {
  const { state } = scanning(1);
  const tick = step(state, { type: 'TICK' });
  assert.deepEqual(tick.effects, [{ type: 'REQUEST_STATUS' }]);
  const moved = step(state, done(state.scan.id, 1500));
  assert.equal(ofType(moved.effects, 'SERVER_REPORT').length, 0);
  const stopped = step(moved.state, { type: 'COMMAND', command: { kind: 'toggle' } });
  assert.equal(ofType(stopped.effects, 'SERVER_REPORT').length, 1);
});
test('CAST MACHINE SCAN: POSITION est ignoré pendant le défilement', () => {
  const { state } = scanning(1);
  const r = step(state, { type: 'POSITION', position: 300 });
  assert.equal(r.state.position, 10); assert.equal(r.state.scan, state.scan);
  assert.equal(step(reach('remote'), { type: 'POSITION', position: 300 }).state.position, 300);
});
test('CAST MACHINE SCAN: un statut de la télé ne ramène pas la position pendant le défilement', () => {
  const { state } = scanning(1);
  const moved = step(state, done(state.scan.id, 1500)).state;     // position 11
  const r = step(moved, playing({ position: 10, playerState: 'PAUSED', volume: 0.5 }));
  assert.equal(r.state.position, 11); assert.equal(r.state.volume, 0.5); assert.equal(r.state.scan.id, state.scan.id);
});
test('CAST MACHINE SCAN: toggle pendant le défilement le coupe et reprend la lecture, même si busy', () => {
  const { state } = scanning(1);
  for (const s of [state, { ...state, busy: true }]) {
    const r = step(s, { type: 'COMMAND', command: { kind: 'toggle' } });
    assert.equal(r.state.scan, null); assert.equal(r.state.paused, false);
    assert.deepEqual(SCAN_EFFECTS(r.effects), [{ type: 'SCAN_SEEK', id: state.scan.id, position: 10, resume: 'play' }]);
    assert.equal(ofType(r.effects, 'SEND_COMMAND').length, 0);
  }
});
test('CAST MACHINE SCAN: SCAN agit même si une commande est en vol', () => {
  const remote = reach('remote');
  const busy = step(remote, { type: 'COMMAND', command: { kind: 'volume', level: 0.5 } }).state;
  assert.equal(busy.busy, true);
  assert.equal(step(busy, scanFwd()).state.scan.speed, 2);
});
test('CAST MACHINE SCAN: PAGE_HIDDEN coupe le défilement, reprend la lecture et rapporte', () => {
  const { state } = scanning(1);
  const r = step(state, { type: 'PAGE_HIDDEN' });
  assert.equal(r.state.scan, null); assert.equal(r.state.paused, false);
  assert.deepEqual(r.effects, [
    { type: 'SCAN_SEEK', id: state.scan.id, position: 10, resume: 'play' },
    { type: 'SERVER_REPORT', filmId: 7, position: 10, duration: 600 },
  ]);
});
test('CAST MACHINE SCAN: l\'échec d\'un saut arrête le défilement et redemande la télé', () => {
  const { state } = scanning(1);
  const r = step(state, { type: 'SCAN_STEP_FAILED', id: state.scan.id });
  assert.equal(r.state.scan, null); assert.deepEqual(r.effects, [{ type: 'REQUEST_STATUS' }]);
  const older = step(step(state, scanFwd(1200)).state, { type: 'SCAN_STEP_FAILED', id: state.scan.id - 1 });
  assert.deepEqual(older.effects, [], 'un id plus ancien que le dernier est périmé');
  const old = step(step(state, scanFwd(1200)).state, { type: 'SCAN_STEP_FAILED', id: state.scan.id });
  assert.notEqual(old.state.scan, null, 'l\'échec d\'un ancien saut ne coupe pas le défilement courant');
});
test('CAST MACHINE SCAN: le volume reste accepté pendant le défilement', () => {
  const { state } = scanning(1);
  const level = { kind: 'volume', level: 0.2 };
  const r = step(state, { type: 'COMMAND', command: level });
  assert.deepEqual(r.effects, [{ type: 'SEND_COMMAND', command: level, position: 10, paused: true }]);
  assert.equal(r.state.scan, state.scan);
});
test('CAST MACHINE SCAN: SCAN hors de la télécommande ne fait rien', () => {
  for (const phase of PHASES.filter((p) => p !== 'remote')) {
    const s = reach(phase);
    const r = step(s, scanFwd());
    assert.equal(r.state, s, phase); assert.deepEqual(r.effects, [], phase);
  }
});
test('CAST MACHINE SCAN: une prévisualisation /admin ne rapporte rien à la fin', () => {
  const remote = runFrom(initialCastState, [ready, preview, started, playing({ preview: true })]).state;
  const { state } = step(remote, scanFwd());
  const r = step(state, { type: 'PAGE_HIDDEN' });
  assert.equal(ofType(r.effects, 'SERVER_REPORT').length, 0);
  assert.equal(SCAN_EFFECTS(r.effects).length, 1);
});
test('CAST MACHINE SCAN: restart pendant un défilement le coupe avant de repartir au début', () => {
  const { state } = scanning(1);
  const r = step(state, { type: 'COMMAND', command: { kind: 'restart' } });
  assert.equal(r.state.scan, null); assert.equal(r.state.busy, true);
  assert.deepEqual(r.effects.map((e) => e.type), ['SEND_COMMAND']);
});
test('CAST MACHINE: restart et mute suivent la règle d\'une commande à la fois', () => {
  const remote = reach('remote');
  for (const command of [{ kind: 'restart' }, { kind: 'mute', on: true }]) {
    const sent = step(remote, { type: 'COMMAND', command });
    assert.equal(sent.state.busy, true);
    assert.deepEqual(sent.effects, [{ type: 'SEND_COMMAND', command, position: 10, paused: false }]);
    assert.equal(step(sent.state, { type: 'COMMAND', command }).state, sent.state);
  }
});
test('CAST MACHINE: muted est recopié du statut de la télé, faux quand il manque', () => {
  assert.equal(initialCastState.muted, false); assert.equal(initialCastState.scan, null);
  const remote = reach('remote');
  assert.equal(remote.muted, false);
  const muted = step(remote, playing({ muted: true })).state;
  assert.equal(muted.muted, true);
  assert.equal(step(muted, playing({ muted: false })).state.muted, false);
  assert.equal(step(muted, playing()).state.muted, false, 'un statut sans muted dit non coupé');
  assert.equal(runFrom(initialCastState, [ready, ask, started, playing({ muted: true })]).state.muted, true);
});
test('CAST MACHINE: scan est null hors de la télécommande, sur tous les chemins', () => {
  for (const phase of PHASES) assert.equal(reach(phase).scan, null, phase);
  const toVersion = { type: 'REQUEST_VERSION', filmId: 7, media: { ...media, url: 'https://s/vo.mp4' }, fallback: media, labels: { asked: 'VO', kept: 'VF' } };
  const paths = [
    [{ type: 'SESSION_ENDED' }],                                   // liaison perdue
    [{ type: 'STATUS_FAILED' }],
    [tvIdle('FINISHED')],                                          // fin
    [tvIdle('CANCELLED')],
    [{ type: 'USER_STOP' }],                                       // arrêt
    [{ type: 'USER_TO_PHONE' }],                                   // « Sur ce téléphone »
    [{ type: 'RENTAL_GONE', filmId: 7 }],                          // location disparue
    [{ type: 'LOGGED_OUT', filmId: 7 }],
    [toVersion],                                                   // changement de version
    [toVersion, { type: 'LOAD_FAILED' }, { type: 'LOAD_FAILED' }],
    [{ type: 'REQUEST_CAST', filmId: 8, tracked: true, media: media8 }],
    [{ type: 'NO_MEDIA' }, { type: 'RENTAL_STATE', filmId: 7, exists: true, watchProgress: 100, watchPosition: 0 }],
    [playing({ filmId: 8 })],                                      // un autre film prend la télé
  ];
  for (const events of paths) {
    let state = freeze(scanning(1).state);
    assert.notEqual(state.scan, null);
    for (const event of events) {
      state = freeze(castReduce(state, freeze(event)).state);
      if (state.phase !== 'remote') assert.equal(state.scan, null, `${event.type} → ${state.phase}`);
    }
    assert.equal(state.scan, null, events.map((e) => e.type).join(' > '));
  }
});
test('CAST MACHINE SCAN: ▶▶ à moins de 10 s de la fin ne recule pas', () => {
  const remote = runFrom(initialCastState, [ready, ask, started, playing({ position: 593, duration: 600 })]).state;
  const r = step(remote, scanFwd());
  assert.equal(r.state, remote); assert.deepEqual(r.effects, []);
  const short = runFrom(initialCastState, [ready, ask, started, playing({ position: 3, duration: 8 })]).state;
  assert.deepEqual(step(short, scanFwd()).effects, []);
  // Un défilement en arrière parti d'au-delà de la butée, puis ▶▶ : la fin ne ramène jamais avant la position.
  const back = step(step(remote, scanBack()).state, scanFwd(1100)).state;
  const end = step(back, done(back.scan.id, 3000));
  assert.deepEqual(SCAN_EFFECTS(end.effects), [{ type: 'SCAN_SEEK', id: back.scan.id, position: 593, resume: 'play' }]);
});
test('CAST MACHINE SCAN: l\'échec du dernier saut redemande la télé', () => {
  const { state } = scanning(1);
  const hidden = step(state, { type: 'PAGE_HIDDEN' });
  const r = step(hidden.state, { type: 'SCAN_STEP_FAILED', id: state.scan.id });
  assert.deepEqual(r.effects, [{ type: 'REQUEST_STATUS' }]); assert.equal(r.state.scan, null);
});

// Banc du 16/12 : le récepteur ferme la séance sans IDLE FINISHED, le film étant à 97 % (fin d'essai sur la vraie télé, 15/12).
test('CAST MACHINE: séance fermée près de la fin (95 %) = fin de film, pas liaison perdue', () => {
  for (const phase of ['remote', 'lost']) {
    const near = phase === 'remote' ? run([...toRemote, playing({ position: 582, duration: 600 })]).state : run([...toRemote, playing({ position: 582, duration: 600 }), { type: 'STATUS_FAILED' }]).state;
    assert.equal(near.phase, phase);
    const { state, effects } = step(near, { type: 'SESSION_ENDED' });
    assert.equal(state.phase, 'ended', phase);
    assert.equal(state.notice, null, `${phase} : aucun avis link_lost`);
    assert.equal(state.connected, false, phase);
    assert.equal(state.resume, null, phase);
    assert.deepEqual(effects, [{ type: 'SERVER_CLOSE', filmId: 7, position: null, finished: true }], phase);
    // Le même chemin que la fin signalée par la télé (finish).
    const viaTv = step(near, tvIdle('FINISHED'));
    assert.equal(viaTv.state.phase, state.phase);
    assert.deepEqual(viaTv.effects, effects);
  }
});
test('CAST MACHINE: séance fermée sous les 95 % ou à l\'arrêt : inchangé', () => {
  const half = run([...toRemote, playing({ position: 300, duration: 600 })]).state;
  const lost = step(half, { type: 'SESSION_ENDED' });
  assert.equal(lost.state.phase, 'idle'); assert.equal(lost.state.notice.code, 'link_lost');
  const justUnder = run([...toRemote, playing({ position: 569, duration: 600 })]).state;
  assert.equal(step(justUnder, { type: 'SESSION_ENDED' }).state.notice.code, 'link_lost', '569/600 < 95 %');
  // À l'arrêt, même près de la fin : sortie calme, reprise en pause, pas de fin.
  const halted = { ...run([...toRemote, playing({ position: 590, duration: 600 })]).state, halted: true };
  const calm = step(halted, { type: 'SESSION_ENDED' });
  assert.equal(calm.state.phase, 'idle'); assert.equal(calm.state.notice, null);
  assert.deepEqual(calm.state.resume, { filmId: 7, position: 590, play: false });
  assert.deepEqual(ofType(calm.effects, 'SERVER_CLOSE'), []);
});
