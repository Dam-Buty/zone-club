import test from 'node:test';
import assert from 'node:assert/strict';
import { installFakeCastSdk, MEDIA_NAMESPACE } from '../helpers/fake-cast-sdk.mjs';
import {
  castView, CAST_ACK_TIMEOUT_MS, CAST_LOAD_TIMEOUT_MS, CAST_REPORT_EVERY_MS, CAST_STATUS_TIMEOUT_MS,
} from '../../src/cast/cast-machine.ts';
import { CAST_SCAN_MIN_INTERVAL_MS } from '../../src/cast/cast-scan.ts';

// Le service Cast (src/cast/cast-service.ts) devant un faux SDK (tests/helpers/fake-cast-sdk.mjs) qui rejoue ce
// que fait le vrai sur le Pixel 9a (mesuré le 18/11/2026). Chaque cas part d'une page neuve
// (__resetCastForTests) ; les minuteurs sont ceux de node:test.

installFakeCastSdk();
const service = await import('../../src/cast/cast-service.ts');

const flush = () => new Promise((resolve) => setImmediate(resolve));
const getOut = { url: 'https://s/vf.mp4', title: 'Get Out', startAt: 0, subtitles: [], activeSubtitleId: null };
const ask = (filmId) => ({ type: 'REQUEST_CAST', filmId, tracked: true, media: getOut });

function fakePorts(remembered = null) {
  const ports = {
    calls: [],
    rental: { exists: true, watchProgress: 40, watchPosition: 120 },
    rememberedId: remembered,
    serverOpen: (...args) => record('serverOpen', args),
    serverReport: (...args) => record('serverReport', args),
    serverClose: (...args) => record('serverClose', args),
    readRental: async (filmId) => { ports.calls.push(['readRental', filmId]); return ports.rental; },
    remember: (filmId) => { ports.calls.push(['remember', filmId]); ports.rememberedId = filmId; },
    remembered: () => ports.rememberedId,
  };
  function record(name, args) {
    ports.calls.push([name, ...args]);
    return Promise.resolve();
  }
  return ports;
}
const named = (ports, name) => ports.calls.filter(([n]) => n === name).map(([, ...args]) => args);

/**
 * Page neuve, service démarré. `session` : la page est rechargée pendant un Cast (séance reprise, annoncée
 * quelques ms après l'initialisation). `settle` : le délai de reprise s'écoule, SDK_READY part.
 */
async function start(t, { sdk = true, session = false, remembered = null, settle = true } = {}) {
  service.__resetCastForTests();
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const fake = installFakeCastSdk({ sdk });
  const tv = session ? fake.makeSession('Salon') : null;
  if (tv) fake.context.resume(tv);
  const ports = fakePorts(remembered);
  service.initCast(ports);
  await flush();                                       // le chargeur rend la main : initialisation du SDK
  if (tv) fake.context.emitSession('SESSION_RESUMED', tv);
  if (sdk && settle) t.mock.timers.tick(service.CAST_RESUME_SETTLE_MS);
  return { fake, tv, ports, state: () => service.getCastState() };
}

/** Page rechargée pendant que la TV joue `filmId`, le SDK annonce son objet média : télécommande. */
async function remoteOn(t, filmId = 7, mediaOptions = {}) {
  const ctx = await start(t, { session: true });
  const playing = ctx.fake.makeMedia({ filmId, ...mediaOptions });
  ctx.tv.announceMedia(playing);
  await flush();
  assert.equal(ctx.state().phase, 'remote', 'préalable : télécommande');
  return { ...ctx, playing };
}

test('CAST SERVICE (a): deux démarrages, une seule initialisation du SDK', async (t) => {
  const { fake, state } = await start(t);
  service.initCast(fakePorts());
  await flush();
  assert.equal(fake.calls.setOptions.length, 1);
  assert.equal(fake.calls.setOptions[0].autoJoinPolicy, 'origin_scoped');
  assert.equal(state().available, true);
  assert.equal(state().connected, false);
});

test('CAST SERVICE (b): rechargée pendant que la TV joue, la réponse brute à GET_STATUS ramène le film', async (t) => {
  const { fake, tv, ports, state } = await start(t, { session: true, remembered: 7 });
  assert.equal(fake.getStatusCount(), 1, 'séance reprise → GET_STATUS');
  assert.equal(fake.calls.sendMessage[0].namespace, MEDIA_NAMESPACE);
  fake.player.volumeLevel = 0.28;
  // F2 : le SDK n'a pas encore d'objet média ; seule la réponse brute dit ce que joue la TV.
  assert.equal(tv.getMediaSession(), null);
  tv.reply({ type: 'MEDIA_STATUS', requestId: 1, status: [{
    mediaSessionId: 4, playerState: 'PLAYING', currentTime: 1234.5, media: { duration: 5400, customData: { filmId: 7 } },
  }] });
  await flush();
  const s = state();
  assert.equal(s.phase, 'remote');
  assert.equal(s.filmId, 7);
  assert.equal(s.position, 1234.5);
  assert.equal(s.duration, 5400);
  assert.equal(s.volume, 0.28);
  assert.equal(s.connected, true);
  assert.equal(castView(s, 7), 'remote', 'le lecteur rouvert montre la télécommande, pas le film en local (D6)');
  assert.deepEqual(named(ports, 'serverReport'), [[7, 1234.5, 5400]]);
  assert.deepEqual(named(ports, 'remember'), [[7]]);
  t.mock.timers.tick(CAST_STATUS_TIMEOUT_MS);
  assert.equal(state().phase, 'remote', 'la réponse a levé l\'échéance du statut');
});

test('CAST SERVICE (c): rechargée, TV revenue à l\'accueil : la liste vide fait relire la location', async (t) => {
  const { tv, ports, state } = await start(t, { session: true, remembered: 7 });
  tv.reply({ type: 'MEDIA_STATUS', requestId: 1, status: [] });
  await flush();
  assert.deepEqual(named(ports, 'readRental'), [[7]]);
  const s = state();
  assert.equal(s.phase, 'idle');
  assert.equal(s.notice?.code, 'stopped_elsewhere');
  assert.equal(s.notice?.filmId, 7);
  assert.deepEqual(s.resume, { filmId: 7, position: 120, play: false }, 'reprise locale en pause, à la position du serveur');
});

test('CAST SERVICE (d): GET_STATUS sans réponse → liaison perdue à l\'échéance, pas avant', async (t) => {
  const { fake, state } = await remoteOn(t);
  const before = fake.getStatusCount();
  t.mock.timers.tick(CAST_REPORT_EVERY_MS);            // TICK : demande de statut, la TV se tait
  assert.equal(fake.getStatusCount(), before + 1);
  t.mock.timers.tick(CAST_STATUS_TIMEOUT_MS - 1);
  assert.equal(state().phase, 'remote');
  t.mock.timers.tick(1);
  assert.equal(state().phase, 'lost');
});

test('CAST SERVICE (e): liaison morte, l\'envoi lève dans le SDK → rien ne remonte ; sans reprise de la séance, liaison perdue à l\'échéance', async (t) => {
  const { fake, tv, state } = await remoteOn(t);
  tv.sendMessageImpl = () => { throw new DOMException('PresentationConnection is closed', 'InvalidStateError'); };
  assert.doesNotThrow(() => service.sendCast({ type: 'TICK' }));
  assert.deepEqual(fake.calls.requestSessionById, [tv.getSessionId()], 'la séance est redemandée par son identifiant');
  assert.equal(state().phase, 'remote', 'pas encore perdue : la reprise est en route');
  t.mock.timers.tick(CAST_STATUS_TIMEOUT_MS);
  assert.equal(state().phase, 'lost');
  // Perdue, chaque TICK retente la reprise : la liaison peut revenir toute seule.
  t.mock.timers.tick(CAST_REPORT_EVERY_MS);
  assert.equal(fake.calls.requestSessionById.length, 2);
});

test('CAST SERVICE (f): film A remplacé par B, puis l\'ancien objet A parle et meurt → B continue', async (t) => {
  const { fake, tv, ports, state, playing: filmA } = await remoteOn(t, 7);
  tv.loadMediaImpl = () => {
    tv.mediaSession = fake.makeMedia({ filmId: 8, currentTime: 0 });
    return Promise.resolve();
  };
  service.sendCast(ask(8));
  assert.equal(state().phase, 'loading');
  await flush();
  assert.equal(state().phase, 'remote');
  assert.equal(state().filmId, 8);
  assert.deepEqual(fake.calls.loadMedia[0].media.customData, { filmId: 8 });
  filmA.update({ playerState: 'PAUSED' });             // dernier statut de l'ancien objet
  filmA.update({}, false);                             // puis sa mort, sans IDLE
  await flush();
  const s = state();
  assert.equal(s.phase, 'remote');
  assert.equal(s.filmId, 8);
  assert.equal(s.paused, false);
  assert.ok(!named(ports, 'serverClose').some(([filmId]) => filmId === 8), 'aucune clôture pour B');
  assert.ok(!named(ports, 'readRental').some(([filmId]) => filmId === 8), 'aucune relecture de la location de B');
});

test('CAST SERVICE (g): le sélecteur s\'ouvre dans la pile de l\'appui ; refermé, retour au repos sans message', async (t) => {
  const { fake, state } = await start(t);
  let inTap = false;
  let openedInTap = null;
  fake.context.requestSessionImpl = () => {
    openedInTap = inTap;
    return Promise.reject('cancel');
  };
  inTap = true;
  service.sendCast(ask(7));
  inTap = false;
  assert.equal(openedInTap, true, 'requestSession appelé avant que sendCast ne rende la main');
  assert.equal(state().phase, 'choosing');
  await flush();
  assert.equal(state().phase, 'idle');
  assert.equal(state().notice, null, 'un geste du visiteur n\'est pas une panne');
});

test('CAST SERVICE (g): jamais le sélecteur quand une séance existe — le film part dessus', async (t) => {
  // Séance reprise, demande faite avant SDK_READY : la machine ne se sait pas encore connectée.
  const { fake, state } = await start(t, { session: true, settle: false });
  assert.equal(state().connected, false);
  service.sendCast(ask(7));
  assert.equal(fake.calls.requestSession, 0);
  assert.equal(state().phase, 'loading');
  assert.equal(fake.calls.loadMedia.length, 1);
});

test('CAST SERVICE (h): SDK absent pendant le choix → « Impossible de joindre… », puis Cast indisponible', async (t) => {
  const { fake, state } = await start(t, { sdk: false });
  service.sendCast(ask(7));
  assert.equal(state().phase, 'choosing');
  fake.scripts[0].onerror();                           // le script du SDK ne se charge pas
  await flush();
  const s = state();
  assert.equal(s.phase, 'idle');
  assert.deepEqual(s.notice, { code: 'connect_failed', filmId: 7, deviceName: null });
  assert.equal(s.available, false);
});

test('CAST SERVICE (i): fin du film lue sur l\'objet média, RemotePlayer remis à zéro → terminé', async (t) => {
  const { fake, ports, state, playing } = await remoteOn(t, 7, { duration: 596.5, currentTime: 590 });
  fake.player.duration = 0;                            // D4 : remis à zéro au même instant
  fake.player.currentTime = 0;
  playing.update({ playerState: 'IDLE', idleReason: 'FINISHED' }, false);
  await flush();
  assert.equal(state().phase, 'ended');
  assert.deepEqual(named(ports, 'serverClose'), [[7, null, true]]);
});

test('CAST SERVICE (j): appels serveur en file — la clôture attend la position, un rejet n\'arrête pas la file', async (t) => {
  const { fake, ports, state } = await remoteOn(t);
  let failReport = null;
  ports.serverReport = (...args) => {
    ports.calls.push(['serverReport', ...args]);
    return new Promise((_resolve, reject) => { failReport = reject; });
  };
  fake.setVisibility('hidden');                        // PAGE_HIDDEN : la position part avant le gel de Chrome
  service.sendCast({ type: 'USER_STOP' });             // « Arrêter »
  await flush();
  assert.equal(named(ports, 'serverReport').length, 2, 'à la reprise du suivi, puis à la mise en arrière-plan');
  assert.deepEqual(named(ports, 'serverClose'), [], 'la clôture attend la fin de l\'envoi de position');
  failReport(new Error('502'));
  await flush();
  assert.deepEqual(named(ports, 'serverClose'), [[7, 10, false]]);
  assert.deepEqual(fake.calls.endCurrentSession, [true], 'la TV revient à son accueil');
  assert.equal(state().phase, 'idle');
});

test('CAST SERVICE (k): commande sans accusé → COMMAND_FAILED à l\'échéance, puis demande de statut', async (t) => {
  const { fake, state, playing } = await remoteOn(t);
  playing.answer = 'silent';
  const before = fake.getStatusCount();
  service.sendCast({ type: 'COMMAND', command: { kind: 'toggle' } });
  assert.deepEqual(fake.calls.commands, ['pause']);
  assert.equal(state().busy, true);
  t.mock.timers.tick(CAST_ACK_TIMEOUT_MS - 1);
  assert.equal(state().busy, true);
  t.mock.timers.tick(1);
  assert.equal(state().busy, false);
  assert.equal(fake.getStatusCount(), before + 1, 'la TV est interrogée');
});

test('CAST SERVICE (l): fin de séance pendant le lancement → échec dit tout de suite, sans attendre 20 s', async (t) => {
  const { fake, tv, state } = await start(t, { session: true });
  tv.reply({ type: 'MEDIA_STATUS', requestId: 1, status: [] });   // TV à l'accueil
  tv.loadMediaImpl = () => new Promise(() => {});
  service.sendCast(ask(7));
  assert.equal(state().phase, 'loading');
  fake.context.emitSession('SESSION_ENDED');
  const s = state();
  assert.equal(s.phase, 'idle');
  assert.equal(s.notice?.code, 'load_failed');
  assert.equal(s.notice?.filmId, 7);
  t.mock.timers.tick(CAST_LOAD_TIMEOUT_MS);
  assert.equal(state(), s, 'plus rien ne se passe après');
});

test('CAST SERVICE: réponse sans `media` pour la séance média connue → son film, son nouvel état', async (t) => {
  const { tv, state, playing } = await remoteOn(t);
  service.sendCast({ type: 'TICK' });
  tv.reply({ type: 'MEDIA_STATUS', requestId: 2, status: [{ mediaSessionId: playing.mediaSessionId, playerState: 'PAUSED', currentTime: 300 }] });
  const s = state();
  assert.equal(s.filmId, 7);
  assert.equal(s.paused, true);
  assert.equal(s.position, 300);
});

test('CAST SERVICE: séance finie avant la reprise de son objet média → elle ne rouvre pas la télécommande', async (t) => {
  const { fake, tv, state } = await start(t, { session: true, remembered: 7 });
  tv.reply({ type: 'MEDIA_STATUS', requestId: 1, status: [{
    mediaSessionId: 4, playerState: 'PLAYING', currentTime: 50, media: { duration: 600, customData: { filmId: 7 } },
  }] });
  assert.equal(state().phase, 'remote');
  tv.mediaSession = fake.makeMedia({ filmId: 7, currentTime: 50 });   // l'objet que le SDK crée pour cette réponse…
  fake.context.emitSession('SESSION_ENDED');                         // …mais la séance finit avant qu'on le reprenne
  assert.equal(state().phase, 'idle');
  t.mock.timers.tick(1);
  assert.equal(state().phase, 'idle', 'l\'objet média d\'une séance finie ne parle plus');
});
test('CAST SERVICE: le volume du récepteur change → la télécommande le suit', async (t) => {
  const { fake, state } = await remoteOn(t);
  fake.controller.setVolume(0.4);
  assert.equal(state().volume, 0.4);
});

// ---------------------------------------------------------------------------------------------------------
// Défilement, retour au début, son coupé (tâche 4 de la télécommande rétro)
// ---------------------------------------------------------------------------------------------------------

const scanKey = (direction = 1, at = Date.now()) => service.sendCast({ type: 'SCAN', direction, at });

test('CAST SERVICE T4: un saut de défilement part en PLAYBACK_PAUSE ; l\'accusé suivant attend 100 ms', async (t) => {
  const { fake, state } = await remoteOn(t);
  scanKey(1);
  assert.deepEqual(fake.calls.seeks, [{ currentTime: 10, resumeState: 'PLAYBACK_PAUSE' }]);
  assert.equal(state().scan?.id, 1);
  // l'accusé est immédiat (réponse 'ok') : la machine demande le saut suivant tout de suite, le service le retarde
  t.mock.timers.tick(CAST_SCAN_MIN_INTERVAL_MS - 1);
  assert.equal(fake.calls.seeks.length, 1, 'jamais deux sauts à moins de 100 ms');
  t.mock.timers.tick(1);
  assert.equal(fake.calls.seeks.length, 2, 'retardé, pas perdu');
  assert.equal(fake.calls.seeks[1].resumeState, 'PLAYBACK_PAUSE');
  assert.ok(fake.calls.seeks[1].currentTime > 10, 'le saut avance');
});

test('CAST SERVICE T4: SCAN_STEP_DONE porte l\'horloge du service (la machine ne lit jamais la sienne)', async (t) => {
  const { fake } = await remoteOn(t);
  scanKey(1, Date.now() - 5000);                       // dernier saut parti il y a 5 s
  t.mock.timers.tick(CAST_SCAN_MIN_INTERVAL_MS);
  // vitesse 2 × (≈5 s écoulées jusqu'à l'accusé) = ≈10 s de plus que les 10 s de départ
  assert.ok(Math.abs(fake.calls.seeks[1].currentTime - 20) < 1, `saut vers ${fake.calls.seeks[1].currentTime}`);
});

test('CAST SERVICE T4: l\'arrêt du défilement relance la lecture (PLAYBACK_START), deux sauts en vol', async (t) => {
  const { fake, playing, state } = await remoteOn(t);
  playing.answer = 'hold';
  scanKey(1);                                          // ×2 : saut 1
  assert.equal(fake.calls.seeks.length, 1);
  scanKey(1);                                          // ×4 : id neuf, le saut 1 est encore en vol
  t.mock.timers.tick(CAST_SCAN_MIN_INTERVAL_MS);
  assert.equal(fake.calls.seeks.length, 2, 'deux sauts en vol');
  scanKey(1);                                          // arrêt
  assert.equal(state().scan, null);
  t.mock.timers.tick(CAST_SCAN_MIN_INTERVAL_MS);
  assert.equal(fake.calls.seeks.length, 3);
  assert.equal(fake.calls.seeks[2].resumeState, 'PLAYBACK_START');
});

test('CAST SERVICE T4: un saut trop tôt est remplacé par le plus récent, jamais les deux (le dernier ordre gagne)', async (t) => {
  const { fake, playing } = await remoteOn(t);
  playing.answer = 'hold';
  scanKey(1);
  scanKey(1);                                          // retardé
  scanKey(1);                                          // l'arrêt remplace le retardé
  t.mock.timers.tick(CAST_SCAN_MIN_INTERVAL_MS);
  assert.deepEqual(fake.calls.seeks.map((s) => s.resumeState), ['PLAYBACK_PAUSE', 'PLAYBACK_START']);
});

test('CAST SERVICE T4: l\'accusé et l\'échec de l\'ancien saut n\'emportent pas le nouveau', async (t) => {
  const { fake, playing, state } = await remoteOn(t);
  playing.answer = 'hold';
  scanKey(1);
  scanKey(1);
  t.mock.timers.tick(CAST_SCAN_MIN_INTERVAL_MS);       // les deux sauts sont en vol
  assert.equal(state().scan?.id, 2);
  const before = fake.getStatusCount();
  const [old, fresh] = playing.held;
  old.ko();                                            // l'ancien échoue
  assert.equal(state().scan?.id, 2, 'le défilement courant continue');
  assert.equal(fake.getStatusCount(), before, 'la TV n\'est pas interrogée pour un échec périmé');
  old.ok();                                            // règle tardive : sans effet
  fresh.ok();
  t.mock.timers.tick(CAST_SCAN_MIN_INTERVAL_MS);
  assert.equal(fake.calls.seeks.length, 3, 'l\'accusé du nouveau relance, lui');
});

test('CAST SERVICE T4: saut sans accusé → SCAN_STEP_FAILED à l\'échéance, la TV est interrogée', async (t) => {
  const { fake, playing, state } = await remoteOn(t);
  playing.answer = 'silent';
  const before = fake.getStatusCount();
  scanKey(1);
  t.mock.timers.tick(CAST_ACK_TIMEOUT_MS - 1);
  assert.equal(state().scan?.id, 1);
  t.mock.timers.tick(1);
  assert.equal(state().scan, null);
  assert.equal(fake.getStatusCount(), before + 1);
});

test('CAST SERVICE T4: saut refusé par la TV → défilement arrêté, la TV est interrogée', async (t) => {
  const { fake, playing, state } = await remoteOn(t);
  playing.answer = 'error';
  const before = fake.getStatusCount();
  scanKey(1);
  assert.equal(state().scan, null);
  assert.equal(fake.getStatusCount(), before + 1);
});

test('CAST SERVICE T4: retour au début → saut à 0 en PLAYBACK_PAUSE', async (t) => {
  const { fake, state } = await remoteOn(t);
  service.sendCast({ type: 'COMMAND', command: { kind: 'restart' } });
  assert.deepEqual(fake.calls.seeks, [{ currentTime: 0, resumeState: 'PLAYBACK_PAUSE' }]);
  assert.equal(state().busy, false, 'accusé');
});

test('CAST SERVICE T4: retour au début sans réponse → échec à l\'échéance', async (t) => {
  const { fake, playing, state } = await remoteOn(t);
  playing.answer = 'silent';
  const before = fake.getStatusCount();
  service.sendCast({ type: 'COMMAND', command: { kind: 'restart' } });
  assert.equal(state().busy, true);
  t.mock.timers.tick(CAST_ACK_TIMEOUT_MS);
  assert.equal(state().busy, false);
  assert.equal(fake.getStatusCount(), before + 1);
});

test('CAST SERVICE T4: son coupé → setMute(true), puis le statut dit « muted »', async (t) => {
  const { fake, state } = await remoteOn(t);
  assert.equal(state().muted, false);
  service.sendCast({ type: 'COMMAND', command: { kind: 'mute', on: true } });
  assert.deepEqual(fake.calls.setMute, [true]);
  assert.equal(state().busy, true, 'la promesse du SDK n\'est pas encore réglée');
  await flush();
  assert.equal(state().busy, false);
  assert.equal(state().muted, true);
  service.sendCast({ type: 'COMMAND', command: { kind: 'mute', on: false } });
  await flush();
  assert.deepEqual(fake.calls.setMute, [true, false]);
  assert.equal(state().muted, false);
});

test('CAST SERVICE T4: son coupé refusé par le récepteur → échec, la TV est interrogée', async (t) => {
  const { fake, tv, state } = await remoteOn(t);
  tv.setMuteImpl = () => Promise.reject({ code: 'session_error' });
  const before = fake.getStatusCount();
  service.sendCast({ type: 'COMMAND', command: { kind: 'mute', on: true } });
  await flush();
  assert.equal(state().busy, false);
  assert.equal(state().muted, false);
  assert.equal(fake.getStatusCount(), before + 1);
});

test('CAST SERVICE T4: statut sans `isMute` lisible → pas coupé', async (t) => {
  const { fake, tv, state } = await remoteOn(t);
  tv.isMute = () => null;
  fake.controller.setVolume(0.5);
  assert.equal(state().muted, false);
});

test('CAST SERVICE T4: la trace ne porte aucune adresse de diffusion', async (t) => {
  globalThis.__castTrace = [];
  try {
    const { playing } = await remoteOn(t);
    playing.media.contentId = 'https://secret.example/location-uuid/vf.mp4';
    scanKey(1);
    t.mock.timers.tick(CAST_SCAN_MIN_INTERVAL_MS);
    service.sendCast({ type: 'COMMAND', command: { kind: 'restart' } });
    service.sendCast({ type: 'COMMAND', command: { kind: 'mute', on: true } });
    await flush();
    assert.ok(globalThis.__castTrace.length > 0, 'la trace est active');
    assert.ok(!JSON.stringify(globalThis.__castTrace).includes('secret.example'));
  } finally {
    delete globalThis.__castTrace;
  }
});

test('CAST SERVICE T4 (relecture): retour au début pendant un défilement → le saut en attente est jeté', async (t) => {
  const { fake, playing, state } = await remoteOn(t);
  playing.answer = 'hold';
  scanKey(1);
  scanKey(1);                                          // retardé
  service.sendCast({ type: 'COMMAND', command: { kind: 'restart' } });
  t.mock.timers.tick(CAST_SCAN_MIN_INTERVAL_MS * 2);
  assert.equal(state().scan, null);
  assert.deepEqual(fake.calls.seeks.map((x) => x.currentTime), [10, 0], 'rien ne repart après le retour au début');
});

test('CAST SERVICE T4 (relecture): liaison perdue pendant l\'attente → le saut en attente n\'est pas envoyé', async (t) => {
  const { fake, playing, state } = await remoteOn(t);
  playing.answer = 'hold';
  scanKey(1);
  scanKey(1);                                          // retardé
  service.sendCast({ type: 'STATUS_FAILED' });
  assert.equal(state().phase, 'lost');
  t.mock.timers.tick(CAST_SCAN_MIN_INTERVAL_MS * 2);
  assert.equal(fake.calls.seeks.length, 1);
});

test('CAST SERVICE T4 (relecture): lecture/pause juste après l\'arrêt du défilement → l\'ordre du visiteur reste le dernier', async (t) => {
  const { fake, playing } = await remoteOn(t);
  playing.answer = 'hold';
  scanKey(1);
  scanKey(1);
  scanKey(1);                                          // arrêt : saut PLAYBACK_START retardé
  playing.answer = 'ok';
  service.sendCast({ type: 'COMMAND', command: { kind: 'toggle' } });
  t.mock.timers.tick(CAST_SCAN_MIN_INTERVAL_MS * 2);
  assert.ok(!fake.calls.seeks.some((x) => x.resumeState === 'PLAYBACK_START'), 'le saut de reprise n\'est pas parti après la pause');
});

test('CAST SERVICE T4 (relecture): son coupé, TICK, réponse au statut → `muted` reste vrai', async (t) => {
  const { fake, tv, playing, state } = await remoteOn(t);
  service.sendCast({ type: 'COMMAND', command: { kind: 'mute', on: true } });
  await flush();
  assert.equal(state().muted, true);
  service.sendCast({ type: 'TICK' });
  const sent = fake.calls.sendMessage.at(-1).data;
  tv.reply({ type: 'MEDIA_STATUS', requestId: sent.requestId, status: [{ mediaSessionId: playing.mediaSessionId, playerState: 'PLAYING', currentTime: 12 }] });
  assert.equal(state().muted, true);
});

// Relecture finale, A1 : la séance d'une page rechargée revient APRÈS le délai de reprise (500 ms). SDK_READY est
// parti sans elle et a relu la location du film mémorisé ; la TV répond ensuite qu'elle joue ; la location (40 %)
// arrive après coup. La télécommande doit rester, la séance serveur ouverte, le film mémorisé.
test('CAST SERVICE A1: séance reprise après le délai de 500 ms, location relue entre-temps → la télécommande reste', async (t) => {
  service.__resetCastForTests();
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const fake = installFakeCastSdk();
  const ports = fakePorts(7);
  let answerRental = null;
  ports.readRental = (filmId) => {
    ports.calls.push(['readRental', filmId]);
    return new Promise((resolve) => { answerRental = resolve; });
  };
  service.initCast(ports);
  await flush();
  t.mock.timers.tick(service.CAST_RESUME_SETTLE_MS);   // SDK_READY, pas encore de séance : la location est relue
  await flush();
  assert.deepEqual(named(ports, 'readRental'), [[7]]);
  assert.equal(service.getCastState().connected, false);
  const tv = fake.makeSession('Salon');
  fake.context.resume(tv);
  fake.context.emitSession('SESSION_RESUMED', tv);       // la séance revient, après le délai
  assert.equal(fake.getStatusCount(), 1, 'la TV est interrogée');
  tv.reply({ type: 'MEDIA_STATUS', requestId: 1, status: [{
    mediaSessionId: 4, playerState: 'PLAYING', currentTime: 300, media: { duration: 600, customData: { filmId: 7 } },
  }] });
  await flush();
  assert.equal(service.getCastState().phase, 'remote', 'la TV joue : télécommande');
  answerRental({ exists: true, watchProgress: 40, watchPosition: 120 });   // la relecture périmée arrive
  await flush();
  const s = service.getCastState();
  assert.equal(s.phase, 'remote', 'la télécommande reste');
  assert.equal(castView(s, 7), 'remote');
  assert.equal(s.notice, null, 'aucun « La diffusion … s\'est arrêtée »');
  assert.deepEqual(named(ports, 'serverClose'), [], 'la séance serveur n\'est pas close');
  assert.ok(!named(ports, 'remember').some(([filmId]) => filmId === null), 'le film reste mémorisé');
  assert.deepEqual(named(ports, 'serverReport'), [[7, 300, 600]], 'le suivi serveur reprend');
});

// Relecture finale, B1 : après un rechargement, la séance reprise arrive avant SDK_READY et n'atteint pas la machine ;
// son appareil n'était jamais nommé (« la télé » pour toute la séance). SDK_READY le porte.
test('CAST SERVICE B1: après une reprise, le nom de l\'appareil est celui que donne le SDK', async (t) => {
  const { state } = await start(t, { session: true, remembered: 7 });
  assert.equal(state().deviceName, 'Salon');
  assert.equal(state().connected, true);
});

// Relecture finale, B9 : la relecture de la location d'un film mémorisé qui échoue (réseau, compte déconnecté) ne
// laissait aucune trace : le film restait « attendu » pour toute la vie de la page.
test('CAST SERVICE B9: relecture de la location impossible → le film mémorisé n\'est plus attendu, il reste mémorisé', async (t) => {
  service.__resetCastForTests();
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  installFakeCastSdk();
  const ports = fakePorts(7);
  ports.readRental = async (filmId) => { ports.calls.push(['readRental', filmId]); throw new Error('réseau'); };
  service.initCast(ports);
  await flush();
  t.mock.timers.tick(service.CAST_RESUME_SETTLE_MS);
  await flush();
  assert.deepEqual(named(ports, 'readRental'), [[7]]);
  const s = service.getCastState();
  assert.equal(s.phase, 'idle'); assert.equal(s.filmId, null); assert.equal(s.notice, null);
  assert.deepEqual(named(ports, 'remember'), [], 'lastCastFilmId n\'est pas effacé : la page suivante réessaiera');
});

// Relecture finale, B15 : le sélecteur jusqu'au chargement, comme sur le téléphone — requestSession résolu, appareil
// choisi, séance ouverte, film chargé, télécommande.
test('CAST SERVICE B15: sélecteur, connexion, chargement, télécommande', async (t) => {
  const { fake, ports, state } = await start(t);
  const tv = fake.makeSession('Salon');
  let choose = null;
  fake.context.requestSessionImpl = () => new Promise((resolve) => { choose = resolve; });
  tv.loadMediaImpl = () => {
    tv.mediaSession = fake.makeMedia({ filmId: 7, currentTime: 0 });
    return Promise.resolve();
  };
  service.sendCast(ask(7));
  assert.equal(state().phase, 'choosing');
  assert.equal(fake.calls.requestSession, 1);
  fake.context.emitSession('SESSION_STARTING', tv);                    // appareil choisi dans le sélecteur
  assert.equal(state().phase, 'connecting');
  assert.equal(state().deviceName, 'Salon');
  fake.context.session = tv;
  fake.context.emitSession('SESSION_STARTED', tv);                     // séance ouverte
  assert.equal(state().phase, 'loading');
  assert.equal(fake.calls.loadMedia.length, 1);
  assert.deepEqual(fake.calls.loadMedia[0].media.customData, { filmId: 7 });
  choose();                                                            // la promesse du sélecteur se règle après coup
  await flush();
  assert.equal(state().phase, 'remote');
  assert.equal(state().filmId, 7);
  assert.equal(fake.calls.loadMedia.length, 1, 'un seul chargement');
  assert.deepEqual(named(ports, 'serverOpen'), [[7, 0, 600]]);
  t.mock.timers.tick(CAST_LOAD_TIMEOUT_MS);
  assert.equal(state().phase, 'remote', 'le délai de chargement est levé');
});

// Relecture finale, B15 : le faux endCurrentSession émet SESSION_ENDING puis SESSION_ENDED, comme le vrai.
test('CAST SERVICE B15: « Arrêter » — la séance passe par SESSION_ENDING puis SESSION_ENDED', async (t) => {
  const { fake, state } = await remoteOn(t);
  const seen = [];
  fake.context.addEventListener('sessionstatechanged', (e) => seen.push(e.sessionState));
  service.sendCast({ type: 'USER_STOP' });
  assert.equal(state().phase, 'idle'); assert.equal(state().stopping, true);
  assert.equal(fake.context.getSessionState(), 'SESSION_ENDING', 'la séance se ferme');
  // Un nouveau Cast demandé pendant la fermeture ne charge pas sur la séance qui se ferme.
  service.sendCast(ask(7));
  assert.equal(fake.calls.loadMedia.length, 0);
  await flush();
  assert.deepEqual(seen, ['SESSION_ENDING', 'SESSION_ENDED']);
  assert.equal(state().connected, false); assert.equal(state().stopping, false);
});

// Recette sur le Pixel 9a et le vidéoprojecteur, 21/11/2026 (trace du service) : sur une séance NEUVE — la télé lance
// l'application —, le SDK annonce un objet média provisoire (IDLE) 86 ms après l'envoi, l'abandonne, et règle la
// promesse du chargement sans objet média. La télé ne charge réellement le film que 2 s plus tard : le SDK crée alors
// un autre objet, sans MEDIA_SESSION. Le service n'en apprenait rien : « Le film n'a pas pu démarrer » au bout de
// 20 s, pendant que la télé jouait.
async function freshSessionLoading(t) {
  const ctx = await start(t);
  const tv = ctx.fake.makeSession('Salon');
  ctx.fake.context.requestSessionImpl = () => new Promise(() => {});
  service.sendCast(ask(7));
  ctx.fake.context.emitSession('SESSION_STARTING', tv);
  ctx.fake.context.session = tv;
  ctx.fake.context.emitSession('SESSION_STARTED', tv);
  const provisional = ctx.fake.makeMedia({ filmId: 7, playerState: 'IDLE', currentTime: 0, duration: 0 });
  tv.announceMedia(provisional);
  provisional.update({}, false);
  tv.mediaSession = null;
  await flush();                                                       // la promesse du chargement se règle : pas de média
  assert.equal(ctx.state().phase, 'loading', 'préalable : toujours en chargement');
  return { ...ctx, tv };
}

test('CAST SERVICE R1: séance neuve — l\'objet média réel, signalé par RemotePlayer, ouvre la télécommande', async (t) => {
  const { fake, tv, ports, state } = await freshSessionLoading(t);
  tv.mediaSession = fake.makeMedia({ filmId: 7, playerState: 'BUFFERING', currentTime: 0 });   // sans MEDIA_SESSION
  fake.controller.signal('ismedialoadedchanged');
  assert.equal(state().phase, 'remote');
  assert.equal(state().filmId, 7);
  await flush();                                                       // la file des appels au serveur
  assert.deepEqual(named(ports, 'serverOpen'), [[7, 0, 600]]);
  // Ses statuts suivants sont écoutés : la pause vue sur la télé arrive.
  tv.mediaSession.update({ playerState: 'PAUSED' });
  assert.equal(state().paused, true);
  t.mock.timers.tick(CAST_LOAD_TIMEOUT_MS);
  assert.equal(state().phase, 'remote', 'le délai de chargement est levé');
});

test('CAST SERVICE R1: séance neuve — sans aucun signal, le service retrouve l\'objet média en une seconde', async (t) => {
  const { fake, tv, state } = await freshSessionLoading(t);
  tv.mediaSession = fake.makeMedia({ filmId: 7, currentTime: 2 });
  t.mock.timers.tick(service.CAST_LOAD_LOOK_EVERY_MS);
  assert.equal(state().phase, 'remote');
  assert.equal(fake.calls.loadMedia.length, 1, 'un seul chargement');
});

// Relecture du 21/11 (I1) : l'objet meurt sans se dire IDLE, la séance le garde avec son dernier « PLAYING ».
test('CAST SERVICE R1: un objet média mort n\'est jamais repris, même resté « en lecture »', async (t) => {
  const { fake, tv, ports, state, playing } = await remoteOn(t);
  await flush();
  const reports = named(ports, 'serverReport').length;
  playing.update({}, false);                                           // mort sans IDLE : la location est relue
  assert.equal(tv.mediaSession, playing);
  fake.controller.signal('playerstatechanged');
  fake.controller.signal('ismedialoadedchanged');
  await flush();
  assert.notEqual(state().phase, 'remote', 'pas de télécommande sur un fantôme');
  assert.equal(await service.setCastSubtitle(1), false);
  assert.deepEqual(fake.calls.commands, []);
  assert.equal(named(ports, 'serverReport').length, reports, 'aucune position envoyée pour un fantôme');
});

test('CAST SERVICE R1: séance neuve — le signal « playerState » de RemotePlayer suffit', async (t) => {
  const { fake, tv, state } = await freshSessionLoading(t);
  tv.mediaSession = fake.makeMedia({ filmId: 7, currentTime: 0 });
  fake.controller.signal('playerstatechanged');
  assert.equal(state().phase, 'remote');
});

test('CAST SERVICE R1: un objet média au repos n\'est pas repris sur un signal de RemotePlayer', async (t) => {
  const { fake, tv, ports, state, playing } = await remoteOn(t);
  playing.update({ playerState: 'IDLE', idleReason: 'FINISHED' }, false);  // fin du film : l'objet meurt, la séance le garde
  assert.equal(state().phase, 'ended');
  const closes = named(ports, 'serverClose').length;
  assert.equal(tv.mediaSession, playing);
  fake.controller.signal('playerstatechanged');
  fake.controller.signal('ismedialoadedchanged');
  assert.equal(state().phase, 'ended');
  assert.equal(named(ports, 'serverClose').length, closes, 'aucune seconde clôture');
  // L'objet mort n'est pas redevenu le média courant : aucune commande ne part vers lui.
  assert.equal(await service.setCastSubtitle(1), false);
  assert.deepEqual(fake.calls.commands, []);
});

// Recette sur le Pixel 9a, 21/11/2026 : Chrome gèle la page cachée depuis 60 s ; au retour le SDK se dit toujours
// connecté (CONNECTED, SESSION_STARTED, objet média « PLAYING ») mais tout envoi lève InvalidStateError
// (« Presentation connection is disconnected ») : « La télé ne répond plus », la télé en lecture.
// chrome.cast.requestSessionById(id) rejoint la séance sans fenêtre native : SESSION_RESUMED, nouvel objet de séance.
test('CAST SERVICE R2: retour d\'un gel — la séance est rejointe par son identifiant, la télécommande ne tombe pas', async (t) => {
  const { fake, tv, ports, state } = await remoteOn(t);
  tv.sendMessageImpl = () => { throw new DOMException('Presentation connection is disconnected.', 'InvalidStateError'); };
  fake.setVisibility('hidden');
  fake.setVisibility('visible');                                        // PAGE_VISIBLE : demande de statut, l'envoi lève
  assert.deepEqual(fake.calls.requestSessionById, [tv.getSessionId()]);
  assert.equal(state().phase, 'remote');
  // Le SDK tient un nouvel objet de séance, sans l'annoncer (pas de SESSION_RESUMED) : le service réessaie seul.
  const rejoined = fake.makeSession('Salon');
  fake.context.session = rejoined;
  const asked = fake.getStatusCount();
  t.mock.timers.tick(service.CAST_REJOIN_RETRY_MS);
  assert.equal(fake.getStatusCount(), asked + 1, 'le statut est redemandé sur la séance rejointe');
  await flush();                                                       // l'envoi est accepté : la reprise est faite
  t.mock.timers.tick(service.CAST_REJOIN_RETRY_MS * 3);
  assert.equal(fake.getStatusCount(), asked + 1, 'une fois l\'envoi passé, plus de nouvel essai');
  rejoined.reply({ type: 'MEDIA_STATUS', status: [{ mediaSessionId: 9, playerState: 'PLAYING', currentTime: 90, media: { duration: 600, customData: { filmId: 7 } } }] });
  assert.equal(state().phase, 'remote');
  assert.equal(state().position, 90);
  t.mock.timers.tick(CAST_STATUS_TIMEOUT_MS);
  assert.equal(state().phase, 'remote', 'l\'échéance est levée');
  assert.equal(fake.calls.requestSessionById.length, 1, 'une seule reprise');
  assert.equal(named(ports, 'serverClose').length, 0);
});

test('CAST SERVICE R2: la reprise est annoncée (SESSION_RESUMED) → le statut repart aussitôt, sans attendre le tour suivant', async (t) => {
  const { fake, tv, state } = await remoteOn(t);
  tv.sendMessageImpl = () => { throw new DOMException('Presentation connection is disconnected.', 'InvalidStateError'); };
  service.sendCast({ type: 'TICK' });
  const rejoined = fake.makeSession('Salon');
  fake.context.session = rejoined;
  const asked = fake.getStatusCount();
  fake.context.emitSession('SESSION_RESUMED', rejoined);
  assert.equal(fake.getStatusCount(), asked + 1);
  assert.equal(state().phase, 'remote');
});

test('CAST SERVICE R2: reprise sans effet, l\'envoi lève toujours → liaison perdue à l\'échéance, une seule reprise demandée', async (t) => {
  const { fake, tv, state } = await remoteOn(t);
  tv.sendMessageImpl = () => { throw new DOMException('Presentation connection is disconnected.', 'InvalidStateError'); };
  service.sendCast({ type: 'TICK' });
  t.mock.timers.tick(CAST_STATUS_TIMEOUT_MS - 1);
  assert.equal(state().phase, 'remote');
  assert.equal(fake.calls.requestSessionById.length, 1, 'les essais renvoient la demande, pas la reprise');
  t.mock.timers.tick(1);
  assert.equal(state().phase, 'lost');
  const sent = fake.calls.sendMessage.length;
  t.mock.timers.tick(service.CAST_REJOIN_RETRY_MS * 4);
  assert.equal(fake.calls.sendMessage.length, sent, 'perdue : les essais s\'arrêtent jusqu\'au TICK suivant');
});

// Relecture du 21/11 (M1) : la liaison morte peut REJETER l'envoi au lieu de lever. Un envoi rejeté pendant la reprise
// ne conclut rien : la séance rejointe n'est peut-être pas encore la courante.
test('CAST SERVICE R2: envois rejetés pendant la reprise → on réessaie ; la séance rejointe arrive, la télécommande reste', async (t) => {
  const { fake, tv, state } = await remoteOn(t);
  tv.sendMessageImpl = () => Promise.reject(new Error('session_error'));
  service.sendCast({ type: 'TICK' });
  await flush();
  assert.equal(fake.calls.requestSessionById.length, 1);
  t.mock.timers.tick(service.CAST_REJOIN_RETRY_MS);                     // l'ancienne séance est encore la courante
  await flush();
  assert.equal(state().phase, 'remote', 'un rejet pendant la reprise ne conclut pas');
  const rejoined = fake.makeSession('Salon');
  fake.context.session = rejoined;
  t.mock.timers.tick(service.CAST_REJOIN_RETRY_MS);
  await flush();
  rejoined.reply({ type: 'MEDIA_STATUS', status: [{ mediaSessionId: 9, playerState: 'PLAYING', currentTime: 40, media: { duration: 600, customData: { filmId: 7 } } }] });
  assert.equal(state().phase, 'remote');
  assert.equal(state().position, 40);
  assert.equal(fake.calls.requestSessionById.length, 1);
});

test('CAST SERVICE R2: envois toujours rejetés → liaison perdue à l\'échéance, et les essais s\'arrêtent', async (t) => {
  const { fake, tv, state } = await remoteOn(t);
  tv.sendMessageImpl = () => Promise.reject(new Error('session_error'));
  service.sendCast({ type: 'TICK' });
  await flush();
  t.mock.timers.tick(CAST_STATUS_TIMEOUT_MS);
  await flush();
  assert.equal(state().phase, 'lost');
  const sent = fake.calls.sendMessage.length;
  t.mock.timers.tick(service.CAST_REJOIN_RETRY_MS * 4);
  assert.equal(fake.calls.sendMessage.length, sent);
});

// Relecture (M2) : le rejet tardif d'une demande déjà répondue ne relance rien.
test('CAST SERVICE R2: rejet tardif d\'une demande déjà répondue → aucune reprise, la télécommande reste', async (t) => {
  const { fake, tv, state, playing } = await remoteOn(t);
  let reject = null;
  tv.sendMessageImpl = () => new Promise((_, ko) => { reject = ko; });
  service.sendCast({ type: 'TICK' });
  tv.reply({ type: 'MEDIA_STATUS', status: [{ mediaSessionId: playing.mediaSessionId, playerState: 'PLAYING', currentTime: 20 }] });
  reject(new Error('timeout'));
  await flush();
  assert.deepEqual(fake.calls.requestSessionById, []);
  t.mock.timers.tick(CAST_STATUS_TIMEOUT_MS);
  assert.equal(state().phase, 'remote');
});

// Relecture (I3) : film fini, séance restée ouverte, page gelée. Sans sonde, le film suivant partait sur la liaison
// morte, et « Réessayer » aussi.
test('CAST SERVICE R2: retour d\'un gel hors télécommande → la liaison est sondée et la séance redemandée', async (t) => {
  const { fake, tv, state, playing } = await remoteOn(t);
  playing.update({ playerState: 'IDLE', idleReason: 'FINISHED' }, false);
  assert.equal(state().phase, 'ended');
  tv.sendMessageImpl = () => { throw new DOMException('Presentation connection is disconnected.', 'InvalidStateError'); };
  fake.setVisibility('hidden');
  fake.setVisibility('visible');
  assert.deepEqual(fake.calls.requestSessionById, [tv.getSessionId()]);
  assert.equal(state().phase, 'ended', 'la sonde ne change rien à l\'état');
  t.mock.timers.tick(CAST_STATUS_TIMEOUT_MS);
  assert.equal(state().phase, 'ended', 'ni échéance ni liaison perdue');
});

test('CAST SERVICE R2: retour sans gel hors télécommande → la sonde passe, aucune reprise', async (t) => {
  const { fake, state, playing } = await remoteOn(t);
  playing.update({ playerState: 'IDLE', idleReason: 'FINISHED' }, false);
  fake.setVisibility('hidden');
  fake.setVisibility('visible');
  await flush();
  assert.deepEqual(fake.calls.requestSessionById, []);
  assert.equal(state().phase, 'ended');
});

test('CAST SERVICE R2: une promesse d\'envoi rejetée tente la même reprise', async (t) => {
  const { fake, tv, state } = await remoteOn(t);
  tv.sendMessageImpl = () => Promise.reject(new Error('session_error'));
  service.sendCast({ type: 'TICK' });
  await flush();
  assert.deepEqual(fake.calls.requestSessionById, [tv.getSessionId()]);
  assert.equal(state().phase, 'remote');
});

// F7, mesuré sur le Pixel 9a et le vidéoprojecteur le 25/11/2026 : film fini sur la télé, page gelée cinq minutes
// (appel téléphonique). Au retour la liaison est morte et la reprise par identifiant ne la ranime pas : dix secondes
// d'envois refusés (InvalidStateError), aucun événement du SDK. Le film suivant partait dessus et échouait en 3 ms
// (« Le film n'a pas pu démarrer »), « Réessayer » aussi. Seul remède mesuré : rouvrir le sélecteur dans l'appui —
// choisir la télé ranime la liaison, toujours sans événement de séance.
const deadLink = () => { throw new DOMException('Presentation connection is disconnected.', 'InvalidStateError'); };

test('CAST SERVICE F7: liaison morte après un film fini → la demande suivante rouvre le sélecteur dans l\'appui', async (t) => {
  const { fake, tv, state, playing } = await remoteOn(t);
  playing.update({ playerState: 'IDLE', idleReason: 'FINISHED' }, false);
  assert.equal(state().phase, 'ended');
  tv.sendMessageImpl = deadLink;
  tv.loadMediaImpl = () => Promise.reject(new DOMException('dead', 'InvalidStateError'));
  fake.setVisibility('hidden');
  fake.setVisibility('visible');                     // la sonde demande la reprise ; elle reste sans effet
  let inTap = false;
  let openedInTap = null;
  fake.context.requestSessionImpl = () => {
    openedInTap = inTap;
    tv.sendMessageImpl = () => Promise.resolve();    // choisir la télé ranime la liaison (mesuré)
    tv.loadMediaImpl = () => Promise.resolve();
    return Promise.resolve(null);                    // … sans aucun événement de séance
  };
  inTap = true;
  service.sendCast({ ...ask(8) });
  inTap = false;
  assert.equal(openedInTap, true, 'le sélecteur s\'ouvre avant que l\'appui ne rende la main');
  assert.equal(fake.calls.loadMedia.length, 0, 'rien n\'est chargé sur la liaison morte');
  assert.equal(state().phase, 'choosing');
  await flush();
  assert.equal(fake.calls.loadMedia.length, 1, 'la télé choisie, le film part');
  assert.equal(state().phase, 'loading');
  assert.equal(state().notice, null, 'aucun « Le film n\'a pas pu démarrer »');
});

test('CAST SERVICE F7: sélecteur refermé sur une liaison morte → repos sans message ; la demande suivante le rouvre', async (t) => {
  const { fake, tv, state, playing } = await remoteOn(t);
  playing.update({ playerState: 'IDLE', idleReason: 'FINISHED' }, false);
  tv.sendMessageImpl = deadLink;
  fake.context.requestSessionImpl = () => Promise.reject('cancel');
  service.sendCast(ask(8));
  await flush();
  assert.equal(state().phase, 'idle');
  assert.equal(state().notice, null);
  service.sendCast(ask(8));
  assert.equal(fake.calls.requestSession, 2, 'toujours le sélecteur, jamais la liaison morte');
  assert.equal(fake.calls.loadMedia.length, 0);
});

test('CAST SERVICE F7: liaison saine, film fini → le film suivant part directement, sans sélecteur', async (t) => {
  const { fake, state, playing } = await remoteOn(t);
  playing.update({ playerState: 'IDLE', idleReason: 'FINISHED' }, false);
  service.sendCast(ask(8));
  assert.equal(fake.calls.requestSession, 0);
  assert.equal(fake.calls.loadMedia.length, 1);
  assert.equal(state().phase, 'loading');
});

// Tâche 5 (télécommande rétro) : la taille des sous-titres, par le style des pistes texte du récepteur standard
// (chrome.cast.media.EditTracksInfoRequest(activeTrackIds, textTrackStyle), TextTrackStyle.fontScale ; doc lue le 15/12/2026).
test('CAST SERVICE T5: la taille part avec les pistes actives COURANTES et le style, sans changer de piste', async (t) => {
  const { fake, playing } = await remoteOn(t);
  playing.activeTrackIds = [2];
  assert.equal(await service.setCastSubtitleScale(1.5), true);
  assert.equal(fake.calls.trackEdits.length, 1);
  assert.deepEqual(fake.calls.trackEdits[0].activeTrackIds, [2], 'la piste en cours reste');
  assert.equal(fake.calls.trackEdits[0].textTrackStyle.fontScale, 1.5);
});

test('CAST SERVICE T5: sans piste connue, les pistes ne sont pas touchées (paramètre absent)', async (t) => {
  const { fake, playing } = await remoteOn(t);
  playing.activeTrackIds = null;
  assert.equal(await service.setCastSubtitleScale(2), true);
  assert.equal(fake.calls.trackEdits[0].activeTrackIds, undefined);
  assert.equal(fake.calls.trackEdits[0].textTrackStyle.fontScale, 2);
});

test('CAST SERVICE T5: refus ou silence de la télé → faux et la liaison est revérifiée ; sans média → faux', async (t) => {
  const { fake, playing } = await remoteOn(t);
  playing.answer = 'error';
  const before = fake.getStatusCount();
  assert.equal(await service.setCastSubtitleScale(1.5), false);
  assert.equal(fake.getStatusCount(), before + 1, 'échec → demande de statut');
  playing.answer = 'silent';
  const pending = service.setCastSubtitleScale(2);
  t.mock.timers.tick(CAST_ACK_TIMEOUT_MS);
  assert.equal(await pending, false, 'le silence vaut échec à l\'échéance');
  playing.update({ playerState: 'IDLE', idleReason: 'FINISHED' }, false);
  assert.equal(await service.setCastSubtitleScale(1), false, 'média mort : rien n\'est envoyé');
});

test('CAST SERVICE T5: le chargement porte le style de la taille retenue', async (t) => {
  const { fake, tv } = await start(t, { session: true });
  service.sendCast({ type: 'REQUEST_CAST', filmId: 8, tracked: true, media: { ...getOut, subtitleScale: 1.5 } });
  await flush();
  assert.equal(fake.calls.loadMedia[0].media.textTrackStyle.fontScale, 1.5);
});

// Tâche 13b (télécommande rétro) : STOP en arrêt de magnétoscope. L'ordre d'arrêt part sur la séance média
// (chrome.cast.media.Media.stop(StopRequest, succès, échec), doc lue le 15/12/2026), jamais la fin de la séance Cast.
test('CAST SERVICE 13b: STOP — la télé arrête le film, la séance reste, la télécommande garde la position', async (t) => {
  const { fake, tv, ports, state, playing } = await remoteOn(t);
  service.sendCast({ type: 'USER_HALT' });
  assert.deepEqual(fake.calls.commands, ['stop'], 'l\'ordre d\'arrêt du média');
  assert.deepEqual(fake.calls.endCurrentSession, [], 'jamais la fin de la séance Cast');
  let s = state();
  assert.equal(s.phase, 'remote'); assert.equal(s.halted, true); assert.equal(s.busy, false, 'accusé reçu');
  assert.equal(s.position, 10); assert.equal(s.resume, null);
  await flush();
  assert.deepEqual(named(ports, 'serverReport').at(-1), [7, 10, 600], 'la position notée');
  assert.deepEqual(named(ports, 'serverClose'), [[7, 10, false]], 'puis la séance serveur close, la location non vue');
  assert.deepEqual(named(ports, 'remember').at(-1), [null]);
  // Le récepteur dit l'arrêt (IDLE, CANCELLED) et l'objet média meurt : c'est l'arrêt demandé, rien ne quitte la télécommande.
  playing.update({ playerState: 'IDLE', idleReason: 'CANCELLED', currentTime: 0 }, false);
  await flush();
  s = state();
  assert.equal(s.phase, 'remote'); assert.equal(s.halted, true); assert.equal(s.position, 10); assert.equal(s.resume, null);
  // La surveillance redemande la télé, sans rapport au serveur ; la liste vide (la télé à l'accueil) ne relit pas la location.
  const reports = named(ports, 'serverReport').length;
  t.mock.timers.tick(CAST_REPORT_EVERY_MS);
  const sent = fake.calls.sendMessage.at(-1).data;
  assert.equal(sent.type, 'GET_STATUS');
  tv.reply({ type: 'MEDIA_STATUS', requestId: sent.requestId, status: [] });
  await flush();
  assert.equal(state().phase, 'remote'); assert.equal(state().halted, true);
  assert.equal(named(ports, 'serverReport').length, reports, 'aucun rapport à l\'arrêt');
  assert.deepEqual(named(ports, 'readRental'), []);
  t.mock.timers.tick(CAST_STATUS_TIMEOUT_MS);
  assert.equal(state().phase, 'remote', 'la réponse a levé l\'échéance du statut');
});

test('CAST SERVICE 13b: STOP refusé par la télé → la télécommande la suit de nouveau, son statut est redemandé', async (t) => {
  const { fake, ports, state, playing } = await remoteOn(t);
  playing.answer = 'error';
  const before = fake.getStatusCount();
  service.sendCast({ type: 'USER_HALT' });
  assert.equal(state().halted, false); assert.equal(state().busy, false);
  assert.equal(fake.getStatusCount(), before + 1);
  assert.deepEqual(named(ports, 'remember').at(-1), [7], 'le film est de nouveau mémorisé');
  // Sans réponse du tout : l'échéance des accusés tranche de même.
  playing.answer = 'silent';
  service.sendCast({ type: 'USER_HALT' });
  assert.equal(state().busy, true);
  t.mock.timers.tick(CAST_ACK_TIMEOUT_MS);
  assert.equal(state().halted, false);
});

test('CAST SERVICE 13b: PLAY après STOP recharge le film sur la séance ouverte, à la position gardée', async (t) => {
  const { fake, state } = await remoteOn(t);
  service.sendCast({ type: 'USER_HALT' });
  service.sendCast({ type: 'REQUEST_RELOAD', filmId: 7, media: { ...getOut, startAt: 10 }, label: 'VF' });
  await flush();
  assert.equal(fake.calls.loadMedia.length, 1);
  assert.equal(fake.calls.loadMedia[0].currentTime, 10);
  assert.equal(fake.calls.requestSession, 0, 'ni sélecteur');
  assert.deepEqual(fake.calls.endCurrentSession, [], 'ni fin de séance');
  assert.equal(state().phase, 'loading'); assert.notEqual(state().swap, null);
});

test('CAST SERVICE 13b: STOP pendant un défilement → le saut en attente est jeté', async (t) => {
  const { fake, playing, state } = await remoteOn(t);
  playing.answer = 'hold';
  scanKey(1);
  scanKey(1);                                          // retardé
  service.sendCast({ type: 'USER_HALT' });
  t.mock.timers.tick(CAST_SCAN_MIN_INTERVAL_MS * 2);
  assert.equal(state().scan, null); assert.equal(state().halted, true);
  assert.deepEqual(fake.calls.seeks.map((x) => x.currentTime), [10], 'rien ne repart après l\'arrêt');
});

// Correction, tour 1 : le récepteur standard ferme de lui-même la séance restée à l'arrêt. Sortie calme, pas « liaison perdue ».
test('CAST SERVICE 13b: la télé ferme la séance pendant l\'arrêt → repos, reprise en pause ici, sans message ni seconde clôture', async (t) => {
  const { fake, tv, ports, state, playing } = await remoteOn(t);
  service.sendCast({ type: 'USER_HALT' });
  playing.update({ playerState: 'IDLE', idleReason: 'CANCELLED', currentTime: 0 }, false);
  await flush();
  assert.equal(state().halted, true);
  fake.context.emitSession('SESSION_ENDED', tv);
  await flush();
  const s = state();
  assert.equal(s.phase, 'idle'); assert.equal(s.connected, false); assert.equal(s.notice, null);
  assert.deepEqual(s.resume, { filmId: 7, position: 10, play: false });
  assert.deepEqual(named(ports, 'serverClose'), [[7, 10, false]], 'la seule clôture : celle de l\'arrêt');
  // Le film n'est plus mémorisé : une page rechargée n'a ni film à relire, ni message à dire.
  assert.equal(ports.rememberedId, null);
  assert.deepEqual(fake.calls.endCurrentSession, []);
});

// Banc du 16/12 : le récepteur ferme la séance sans IDLE FINISHED, le film à 97 % (vraie télé, 15/12) : fin de film.
test('CAST SERVICE: la télé ferme la séance à 97 % du film → fin, séance serveur close « vue », sans « liaison perdue »', async (t) => {
  const { fake, tv, ports, state } = await remoteOn(t, 7, { currentTime: 582 });
  assert.equal(state().position, 582, 'préalable : la machine connaît la position');
  fake.context.emitSession('SESSION_ENDED', tv);
  await flush();
  const s = state();
  assert.equal(s.phase, 'ended'); assert.equal(s.notice, null); assert.equal(s.resume, null);
  assert.deepEqual(named(ports, 'serverClose'), [[7, null, true]], 'close « vue »');
});
test('CAST SERVICE: la télé ferme la séance à 50 % du film → « liaison perdue » inchangé', async (t) => {
  const { fake, tv, state } = await remoteOn(t, 7, { currentTime: 300 });
  fake.context.emitSession('SESSION_ENDED', tv);
  await flush();
  assert.equal(state().phase, 'idle'); assert.equal(state().notice?.code, 'link_lost');
});
