import test from 'node:test';
import assert from 'node:assert/strict';
import { castReduce, castView, initialCastState, CAST_LOAD_TIMEOUT_MS } from '../../src/cast/cast-machine.ts';

// STOP de la télécommande rétro, en arrêt de magnétoscope (tâche 13b, décision de Rusmir du 15/12 après l'essai sur la
// vraie télé ; spec 2026-12-15-telecommande-retro-design.md, § 5, ligne ■ STOP). La télé arrête le film et revient à son
// accueil, la séance Cast reste ouverte, la télécommande reste à l'écran (phase `remote`, `halted`) et garde la position ;
// PLAY recharge le même film à cette position (REQUEST_RELOAD, le chemin d'un changement de version). L'ancien
// « Arrêter » (USER_STOP → leaveTv) ne change pas : l'écran verrouillé s'en sert encore.
// Comme dans cast-machine.test.mjs, états et événements sont gelés : une mutation lèverait.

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

const media = { url: 'https://s/vf.mp4', title: 'Get Out', startAt: 0, subtitles: [], activeSubtitleId: null, subtitleScale: 1 };
const ready = { type: 'SDK_READY', hasSession: false, deviceName: null, rememberedFilmId: null };
const ask = { type: 'REQUEST_CAST', filmId: 7, tracked: true, media };
const started = { type: 'SESSION_STARTED', deviceName: 'Salon', resumed: false };
const playing = (o = {}) => ({ type: 'MEDIA_STATUS', filmId: 7, playerState: 'PLAYING', idleReason: null, position: 300, duration: 600, volume: 0.3, muted: false, preview: false, ...o });
const tvIdle = (idleReason, o = {}) => playing({ playerState: 'IDLE', idleReason, position: 0, duration: 0, ...o });
const HALT = { type: 'USER_HALT' };
const remote = () => run([ready, ask, started, playing()]).state;
/** STOP appuyé, la télé a accusé réception : l'arrêt ordinaire. */
const halted = () => runFrom(remote(), [HALT, { type: 'HALT_DONE' }]).state;
const reload = (o = {}) => ({ type: 'REQUEST_RELOAD', filmId: 7, media: { ...media, startAt: 300 }, label: 'VF', ...o });
const mediaVo = { ...media, url: 'https://s/vo.mp4', startAt: 300 };
const toVo = { type: 'REQUEST_VERSION', filmId: 7, media: mediaVo, fallback: { ...media, startAt: 300 }, labels: { asked: 'VO', kept: 'VF' } };

test('STOP MAGNÉTOSCOPE: au repos, rien n\'est arrêté', () => {
  assert.equal(initialCastState.halted, false);
});

test('STOP MAGNÉTOSCOPE: STOP en télécommande — média arrêté, séance gardée, position gardée, rien vers le téléphone', () => {
  const before = remote();
  const { state, effects } = step(before, HALT);
  assert.equal(state.phase, 'remote'); assert.equal(castView(state, 7), 'remote', 'la télécommande reste à l\'écran');
  assert.equal(state.halted, true); assert.equal(state.connected, true, 'la séance Cast reste ouverte');
  assert.equal(state.position, 300); assert.equal(state.positionKnown, true);
  assert.equal(state.busy, true, 'l\'arrêt attend son accusé'); assert.equal(state.paused, true);
  assert.equal(state.resume, null, 'aucune reprise sur le téléphone'); assert.equal(state.notice, null);
  assert.equal(state.filmId, 7); assert.equal(state.stopping, false);
  // La séance serveur est close à la position gardée, après l'avoir notée : ouverte, le vérificateur noterait la
  // location vue à l'heure de fin estimée, téléphone éteint.
  assert.deepEqual(effects, [
    { type: 'STOP_MEDIA' },
    { type: 'SERVER_REPORT', filmId: 7, position: 300, duration: 600 },
    { type: 'SERVER_CLOSE', filmId: 7, position: 300, finished: false },
    { type: 'REMEMBER_FILM', filmId: null },
  ]);
  assert.ok(!effects.some((e) => e.type === 'STOP_AND_END_SESSION'), 'jamais la fin de la séance Cast');
});

test('STOP MAGNÉTOSCOPE: STOP agit même quand une commande attend la télé, et coupe un défilement', () => {
  const busy = step(remote(), { type: 'COMMAND', command: { kind: 'toggle' } }).state;
  assert.equal(busy.busy, true);
  const a = step(busy, HALT);
  assert.equal(a.state.halted, true); assert.deepEqual(ofType(a.effects, 'STOP_MEDIA'), [{ type: 'STOP_MEDIA' }]);
  const scanning = step(remote(), { type: 'SCAN', direction: 1, at: 1000 }).state;
  assert.notEqual(scanning.scan, null);
  const b = step(scanning, HALT);
  assert.equal(b.state.halted, true); assert.equal(b.state.scan, null);
  assert.deepEqual(ofType(b.effects, 'SCAN_SEEK'), [], 'aucun saut de plus');
});

test('STOP MAGNÉTOSCOPE: un second STOP ne fait rien ; une prévisualisation /admin ne parle pas au serveur', () => {
  const once = halted();
  const again = step(once, HALT);
  assert.equal(again.state, once); assert.deepEqual(again.effects, []);
  const preview = run([ready, { ...ask, tracked: false }, started, playing()]).state;
  assert.deepEqual(step(preview, HALT).effects, [{ type: 'STOP_MEDIA' }]);
});

test('STOP MAGNÉTOSCOPE: l\'accusé lève l\'attente ; un refus rend la télécommande à la télé, qui est redemandée', () => {
  const sent = step(remote(), HALT).state;
  const done = step(sent, { type: 'HALT_DONE' });
  assert.equal(done.state.busy, false); assert.equal(done.state.halted, true); assert.deepEqual(done.effects, []);
  const failed = step(sent, { type: 'HALT_FAILED' });
  assert.equal(failed.state.halted, false); assert.equal(failed.state.busy, false); assert.equal(failed.state.phase, 'remote');
  // Le film est de nouveau suivi : mémorisé, et le prochain rapport rouvre la séance serveur.
  assert.deepEqual(failed.effects, [{ type: 'REQUEST_STATUS' }, { type: 'REMEMBER_FILM', filmId: 7 }]);
  // Accusés périmés : hors de l'arrêt, ils ne font rien.
  const r = remote();
  assert.equal(step(r, { type: 'HALT_DONE' }).state, r);
  assert.equal(step(r, { type: 'HALT_FAILED' }).state, r);
});

test('STOP MAGNÉTOSCOPE: à l\'arrêt, ce que dit la télé de ce film ne quitte pas la télécommande ni ne bouge le compteur', () => {
  const h = halted();
  for (const event of [tvIdle('CANCELLED'), tvIdle(null), tvIdle('INTERRUPTED'), { type: 'NO_MEDIA' }, playing({ position: 301 }), { type: 'POSITION', position: 12 }]) {
    const r = step(h, event);
    assert.equal(r.state, h, `${event.type} ${event.idleReason ?? ''}`); assert.deepEqual(r.effects, [], event.type);
  }
});

test('STOP MAGNÉTOSCOPE: à l\'arrêt, la surveillance vérifie la liaison sans rien rapporter au serveur', () => {
  const h = halted();
  assert.deepEqual(step(h, { type: 'TICK' }).effects, [{ type: 'REQUEST_STATUS' }], 'un rapport rouvrirait la séance serveur');
  assert.deepEqual(step(h, { type: 'PAGE_HIDDEN' }).effects, []);
  assert.deepEqual(step(h, { type: 'PAGE_VISIBLE' }).effects, [{ type: 'REQUEST_STATUS' }]);
});

test('STOP MAGNÉTOSCOPE: PLAY à l\'arrêt — un seul chargement, même version, à la position gardée', () => {
  const { state, effects } = step(halted(), reload());
  assert.equal(state.phase, 'loading'); assert.equal(state.halted, false);
  assert.deepEqual(state.swap, { fallback: null, labels: { asked: 'VF', kept: 'VF' } }, 'la télécommande reste : « CHARGEMENT DE LA VF… »');
  assert.deepEqual(effects, [
    { type: 'LOAD_MEDIA', filmId: 7, media: { ...media, startAt: 300 } },
    { type: 'START_TIMER', timer: 'load', ms: CAST_LOAD_TIMEOUT_MS },
  ]);
  // Double PLAY : la télé charge déjà, le second appui ne recharge rien.
  const again = step(state, reload());
  assert.equal(again.state, state); assert.deepEqual(again.effects, []);
  // Le film rejoue : télécommande ordinaire, séance serveur rouverte par son rapport, film mémorisé.
  const back = step(state, playing({ position: 300 }));
  assert.equal(back.state.phase, 'remote'); assert.equal(back.state.halted, false); assert.equal(back.state.swap, null);
  assert.deepEqual(back.effects, [
    { type: 'CLEAR_TIMER', timer: 'load' },
    { type: 'SERVER_REPORT', filmId: 7, position: 300, duration: 600 },
    { type: 'REMEMBER_FILM', filmId: 7 },
  ]);
});

test('STOP MAGNÉTOSCOPE: PLAY n\'est un rechargement qu\'à l\'arrêt, accusé reçu, pour ce film', () => {
  const r = remote();
  assert.equal(step(r, reload()).state, r, 'la télé joue : rien à recharger');
  const waiting = step(r, HALT).state;
  assert.equal(step(waiting, reload()).state, waiting, 'l\'arrêt n\'est pas encore accusé');
  const h = halted();
  assert.equal(step(h, reload({ filmId: 8 })).state, h, 'un autre film');
});

test('STOP MAGNÉTOSCOPE: le rechargement ne se lance pas → comme un repli raté : repos, reprise locale en pause à la position gardée', () => {
  const loading = step(halted(), reload()).state;
  for (const fail of [{ type: 'LOAD_FAILED' }, { type: 'TIMEOUT', timer: 'load' }]) {
    const { state, effects } = step(loading, fail);
    assert.equal(state.phase, 'idle'); assert.equal(state.halted, false); assert.equal(state.swap, null);
    assert.equal(state.notice.code, 'load_failed');
    assert.deepEqual(state.resume, { filmId: 7, position: 300, play: false });
    assert.ok(!effects.some((e) => e.type === 'LOAD_MEDIA'), 'aucun second essai');
  }
});

test('STOP MAGNÉTOSCOPE: ⏮ REW à l\'arrêt ramène la position gardée à 0 sans rien charger ; PLAY repart du début', () => {
  const h = halted();
  const { state, effects } = step(h, { type: 'COMMAND', command: { kind: 'restart' } });
  assert.equal(state.position, 0); assert.equal(state.positionKnown, true); assert.equal(state.halted, true);
  assert.equal(state.busy, false); assert.deepEqual(effects, [], 'ni commande à la télé, ni rapport au serveur');
  // Les autres commandes du film n'ont rien à commander : rien ne part.
  for (const command of [{ kind: 'toggle' }, { kind: 'volume', level: 0.5 }, { kind: 'mute', on: true }]) {
    const r = step(h, { type: 'COMMAND', command });
    assert.equal(r.state, h, command.kind); assert.deepEqual(r.effects, [], command.kind);
  }
  for (const direction of [1, -1]) assert.equal(step(h, { type: 'SCAN', direction, at: 1000 }).state, h, `SCAN ${direction}`);
});

test('STOP MAGNÉTOSCOPE: VF / VO à l\'arrêt ne chargent rien (la tranche retient le choix pour le prochain PLAY)', () => {
  const h = halted();
  const r = step(h, toVo);
  assert.equal(r.state, h); assert.deepEqual(r.effects, []);
});

test('STOP MAGNÉTOSCOPE: TÉLÉPHONE à l\'arrêt reprend sur le téléphone à la position gardée ; la séance serveur, déjà close, ne l\'est pas deux fois', () => {
  const { state, effects } = step(halted(), { type: 'USER_TO_PHONE' });
  assert.equal(state.phase, 'idle'); assert.equal(state.halted, false);
  assert.deepEqual(state.resume, { filmId: 7, position: 300, play: true });
  assert.deepEqual(effects, [{ type: 'STOP_AND_END_SESSION' }, { type: 'REMEMBER_FILM', filmId: null }]);
  // Après ⏮ REW : du début.
  const rewound = runFrom(halted(), [{ type: 'COMMAND', command: { kind: 'restart' } }, { type: 'USER_TO_PHONE' }]).state;
  assert.deepEqual(rewound.resume, { filmId: 7, position: 0, play: true });
  // L'« Arrêter » de l'écran verrouillé, inchangé : la séance se termine, reprise locale en pause.
  assert.deepEqual(step(halted(), { type: 'USER_STOP' }).state.resume, { filmId: 7, position: 300, play: false });
});

test('STOP MAGNÉTOSCOPE: fin de location et déconnexion à l\'arrêt, comme aujourd\'hui', () => {
  for (const [type, code] of [['RENTAL_GONE', 'rental_over'], ['LOGGED_OUT', 'logged_out']]) {
    const { state, effects } = step(halted(), { type, filmId: 7 });
    assert.equal(state.phase, 'idle'); assert.equal(state.halted, false); assert.equal(state.resume, null);
    assert.deepEqual(state.notice, { code, filmId: 7, deviceName: 'Salon' });
    assert.ok(effects.some((e) => e.type === 'STOP_AND_END_SESSION'), type);
  }
  const gone = step(halted(), { type: 'RENTAL_STATE', filmId: 7, exists: false, watchProgress: 0, watchPosition: 0 });
  assert.equal(gone.state.notice.code, 'rental_over');
});

test('STOP MAGNÉTOSCOPE: liaison muette à l\'arrêt, comme aujourd\'hui ; revenue, la télé à l\'accueil rend l\'arrêt', () => {
  const lost = step(halted(), { type: 'STATUS_FAILED' }).state;
  assert.equal(lost.phase, 'lost'); assert.equal(castView(lost, 7), 'lost');
  // La télé répond de nouveau, sans film : c'est l'arrêt demandé ici, la télécommande revient à l'arrêt.
  for (const event of [{ type: 'NO_MEDIA' }, tvIdle('CANCELLED')]) {
    const back = step(lost, event);
    assert.equal(back.state.phase, 'remote', event.type); assert.equal(back.state.halted, true);
    assert.equal(back.state.position, 300); assert.deepEqual(back.effects, [], 'ni relecture de la location, ni reprise locale');
  }
  // Elle joue ce film : la télécommande suit la télé.
  const plays = step(lost, playing({ position: 420 }));
  assert.equal(plays.state.phase, 'remote'); assert.equal(plays.state.halted, false); assert.equal(plays.state.position, 420);
});

// Correction, tour 1 (relecture de la tâche 13b) : le récepteur standard se ferme de lui-même quelque temps après l'arrêt
// de la lecture (CastReceiverOptions.disableIdleTimeout, réservé aux applications non média). La séance qui tombe
// pendant l'arrêt n'est pas une liaison perdue : sortie calme, le film reprend ici en pause à la position gardée.
test('STOP MAGNÉTOSCOPE: la séance qui se ferme pendant l\'arrêt — repos, reprise en pause à la position gardée, sans message', () => {
  const lost = step(halted(), { type: 'STATUS_FAILED' }).state;
  const waiting = step(remote(), HALT).state;                     // l'accusé de l'arrêt pas encore là
  const rewound = step(halted(), { type: 'COMMAND', command: { kind: 'restart' } }).state;
  for (const [label, before, position] of [['arrêt', halted(), 300], ['arrêt, liaison muette', lost, 300], ['arrêt non accusé', waiting, 300], ['après ⏮ REW', rewound, 0]]) {
    const { state, effects } = step(before, { type: 'SESSION_ENDED' });
    assert.equal(state.phase, 'idle', label); assert.equal(state.halted, false, label);
    assert.equal(state.connected, false, label); assert.equal(state.busy, false, label);
    assert.equal(state.notice, null, `${label} : aucun message de liaison perdue`);
    assert.deepEqual(state.resume, { filmId: 7, position, play: false }, label);
    assert.equal(castView(state, 7), 'local', label);
    // La séance serveur est déjà close à l'arrêt : elle ne l'est pas deux fois. Le film est oublié.
    assert.deepEqual(effects, [{ type: 'REMEMBER_FILM', filmId: null }], label);
  }
  // Une prévisualisation /admin ne parle pas au serveur.
  const preview = runFrom(run([ready, { ...ask, tracked: false }, started, playing()]).state, [HALT, { type: 'HALT_DONE' }]).state;
  assert.deepEqual(step(preview, { type: 'SESSION_ENDED' }).effects, []);
});

test('STOP MAGNÉTOSCOPE: la séance qui tombe pendant le rechargement de PLAY — l\'échec d\'avant, inchangé', () => {
  const loading = step(halted(), reload()).state;
  const ended = step(loading, { type: 'SESSION_ENDED' });
  assert.equal(ended.state.phase, 'loading'); assert.equal(ended.state.connected, false); assert.deepEqual(ended.effects, []);
  // Le service envoie LOAD_FAILED après SESSION_ENDED pendant un chargement : le rechargement sans repli échoue.
  const { state, effects } = step(ended.state, { type: 'LOAD_FAILED' });
  assert.equal(state.phase, 'idle');
  assert.deepEqual(state.notice, { code: 'load_failed', filmId: 7, deviceName: 'Salon' });
  assert.deepEqual(state.resume, { filmId: 7, position: 300, play: false });
  assert.deepEqual(effects, [
    { type: 'CLEAR_TIMER', timer: 'load' },
    { type: 'SERVER_CLOSE', filmId: 7, position: 300, finished: false },
    { type: 'REMEMBER_FILM', filmId: null },
  ]);
});

test('STOP MAGNÉTOSCOPE: sans arrêt, la séance qui tombe en télécommande reste une liaison perdue (non-régression)', () => {
  for (const before of [remote(), step(remote(), { type: 'STATUS_FAILED' }).state]) {
    const { state, effects } = step(before, { type: 'SESSION_ENDED' });
    assert.equal(state.phase, 'idle');
    assert.deepEqual(state.notice, { code: 'link_lost', filmId: 7, deviceName: 'Salon' });
    assert.deepEqual(state.resume, { filmId: 7, position: 300, play: false });
    assert.deepEqual(effects, [
      { type: 'SERVER_CLOSE', filmId: 7, position: 300, finished: false },
      { type: 'REMEMBER_FILM', filmId: null },
    ]);
  }
});

test('STOP MAGNÉTOSCOPE: STOP pendant un changement de version — l\'arrêt attend que l\'autre fichier joue', () => {
  const swapping = step(remote(), toVo).state;
  const { state, effects } = step(swapping, HALT);
  assert.equal(state.phase, 'loading'); assert.equal(state.halted, true); assert.notEqual(state.swap, null);
  assert.deepEqual(effects, [
    { type: 'SERVER_REPORT', filmId: 7, position: 300, duration: 600 },
    { type: 'SERVER_CLOSE', filmId: 7, position: 300, finished: false },
    { type: 'REMEMBER_FILM', filmId: null },
  ], 'rien à arrêter tant que la télé charge');
  // L'autre fichier joue : il est arrêté aussitôt, à la position gardée.
  const loaded = step(state, playing({ position: 301 }));
  assert.equal(loaded.state.phase, 'remote'); assert.equal(loaded.state.halted, true); assert.equal(loaded.state.busy, true);
  assert.equal(loaded.state.swap, null); assert.equal(loaded.state.position, 300); assert.equal(loaded.state.paused, true);
  assert.deepEqual(loaded.effects, [{ type: 'CLEAR_TIMER', timer: 'load' }, { type: 'STOP_MEDIA' }]);
  // Il ne se lance pas : rien ne joue, pas de repli — l'arrêt demandé est là.
  const failed = step(state, { type: 'LOAD_FAILED' });
  assert.equal(failed.state.phase, 'remote'); assert.equal(failed.state.halted, true); assert.equal(failed.state.swap, null);
  assert.equal(failed.state.busy, false); assert.equal(failed.state.notice, null);
  assert.deepEqual(failed.effects, [{ type: 'CLEAR_TIMER', timer: 'load' }]);
  assert.deepEqual(step(state, { type: 'TIMEOUT', timer: 'load' }).effects, [], 'son propre délai n\'a plus rien à lever');
  // La séance tombe pendant ce temps : liaison perdue, comme aujourd'hui.
  const dropped = runFrom(state, [{ type: 'SESSION_ENDED' }, { type: 'LOAD_FAILED' }]).state;
  assert.equal(dropped.phase, 'idle'); assert.equal(dropped.notice.code, 'link_lost');
  assert.deepEqual(dropped.resume, { filmId: 7, position: 300, play: false });
  // Un chargement ordinaire (premier lancement) n'est pas concerné : son panneau d'attente a « Annuler ».
  const first = run([ready, ask, started]).state;
  assert.equal(step(first, HALT).state, first);
});

test('STOP MAGNÉTOSCOPE: un film demandé à l\'arrêt part sur la séance ouverte, le même compris', () => {
  const media8 = { ...media, url: 'https://s/us.mp4', startAt: 42 };
  for (const [filmId, m] of [[8, media8], [7, { ...media, startAt: 300 }]]) {
    const { state, effects } = step(halted(), { type: 'REQUEST_CAST', filmId, tracked: true, media: m });
    assert.equal(state.phase, 'loading', `film ${filmId}`); assert.equal(state.halted, false); assert.equal(state.filmId, filmId);
    assert.ok(effects.some((e) => e.type === 'LOAD_MEDIA' && e.filmId === filmId), `film ${filmId}`);
    assert.ok(!effects.some((e) => e.type === 'OPEN_PICKER'), 'jamais le sélecteur sur la séance ouverte');
  }
  // Un autre film pris sur la télé (lancé d'ailleurs) : le nôtre est quitté, comme aujourd'hui, le nouveau suivi.
  const taken = step(halted(), playing({ filmId: 8, position: 5 }));
  assert.equal(taken.state.phase, 'remote'); assert.equal(taken.state.filmId, 8); assert.equal(taken.state.halted, false);
});

test('STOP MAGNÉTOSCOPE: halted n\'est vrai qu\'en remote, en lost ou en loading d\'un changement, sur tous les chemins', () => {
  const paths = [
    [HALT, { type: 'HALT_DONE' }, reload(), playing()],
    [HALT, { type: 'HALT_FAILED' }],
    [HALT, { type: 'USER_TO_PHONE' }],
    [HALT, { type: 'USER_STOP' }],
    [HALT, { type: 'SESSION_ENDED' }],
    [HALT, { type: 'RENTAL_GONE', filmId: 7 }],
    [HALT, { type: 'STATUS_FAILED' }, { type: 'NO_MEDIA' }],
    [HALT, { type: 'HALT_DONE' }, reload(), { type: 'LOAD_FAILED' }],
    [toVo, HALT, playing(), { type: 'HALT_DONE' }, { type: 'USER_TO_PHONE' }],
    [HALT, { type: 'HALT_DONE' }, { type: 'REQUEST_CAST', filmId: 8, tracked: true, media }],
  ];
  for (const events of paths) {
    let state = freeze(remote());
    for (const event of events) {
      state = freeze(castReduce(state, freeze(event)).state);
      const allowed = state.phase === 'remote' || state.phase === 'lost' || (state.phase === 'loading' && state.swap !== null);
      if (!allowed) assert.equal(state.halted, false, `${event.type} → ${state.phase}`);
    }
  }
});
