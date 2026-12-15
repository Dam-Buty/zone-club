import test from 'node:test';
import assert from 'node:assert/strict';

// Les gestes de la télécommande qui changent la version (src/cast/remote-keys.ts) : tables de décision sur les quatre
// offres de la prod, et le calcul du changement (mêmes sous-titres seuls / autre piste = rechargement à la même seconde).

const VC = await import('../../src/utils/version-choice.ts');
const { versionForKey, subtitleForKey, versionLcd, planVersionChange, versionPressGate } = await import('../../src/cast/remote-keys.ts');
const { castSubtitleScale, readableSubtitleSize, nextSubtitleSize, castSubtitleSizeLcd } = await import('../../src/cast/cast-labels.ts');
const { buildCastSubtitleTracks } = await import('../../src/utils/cast-subtitles.ts');

const OFFERS = {
  complete: { vf: true, vo: true, fr: true, en: true },     // VF + VO + FR + EN
  voFr: { vf: false, vo: true, fr: true, en: false },       // VO seule avec FR
  voEn: { vf: false, vo: true, fr: false, en: true },       // VO sans FR avec EN
  vfOnly: { vf: true, vo: false, fr: false, en: false },    // VF seule
};
const { VF, VOSTFR, VO, VF_ST, VO_STEN } = VC;

test('REMOTE KEYS: versionLcd dit chaque version', () => {
  assert.equal(versionLcd(VF), 'VF');
  assert.equal(versionLcd(VOSTFR), 'VOSTFR');
  assert.equal(versionLcd(VO), 'VO');
  assert.equal(versionLcd(VO_STEN), 'VO · ST EN');
  assert.equal(versionLcd(VF_ST), 'VF · ST FR');
  assert.equal(versionLcd({ audio: 'vf', subtitle: 'en' }), 'VF · ST EN');
});

test('REMOTE KEYS: touche VF — table des quatre offres', () => {
  assert.deepEqual(versionForKey('vf', OFFERS.complete, VOSTFR), { kind: 'play', version: VF });
  assert.deepEqual(versionForKey('vf', OFFERS.complete, VF), { kind: 'same' });
  assert.deepEqual(versionForKey('vf', OFFERS.complete, VF_ST), { kind: 'same' }, 'la langue joue déjà');
  assert.deepEqual(versionForKey('vf', OFFERS.voFr, VOSTFR), { kind: 'missing', lcd: 'PAS DE VF POUR CE FILM' });
  assert.deepEqual(versionForKey('vf', OFFERS.voEn, VO_STEN), { kind: 'missing', lcd: 'PAS DE VF POUR CE FILM' });
  assert.deepEqual(versionForKey('vf', OFFERS.vfOnly, VF), { kind: 'same' });
});

test('REMOTE KEYS: touche VO — VOSTFR si le film a des sous-titres français, sinon VO sans sous-titres', () => {
  assert.deepEqual(versionForKey('vo', OFFERS.complete, VF), { kind: 'play', version: VOSTFR });
  assert.deepEqual(versionForKey('vo', OFFERS.complete, VOSTFR), { kind: 'same' });
  assert.deepEqual(versionForKey('vo', OFFERS.voFr, VOSTFR), { kind: 'same' });
  assert.deepEqual(versionForKey('vo', { vf: true, vo: true, fr: false, en: true }, VF), { kind: 'play', version: VO });
  assert.deepEqual(versionForKey('vo', OFFERS.voEn, VO_STEN), { kind: 'same' });
  assert.deepEqual(versionForKey('vo', OFFERS.vfOnly, VF), { kind: 'missing', lcd: 'PAS DE VO POUR CE FILM' });
});

test('REMOTE KEYS: touches ST FR / ST EN — allument, coupent si déjà actives, disent l\'absence', () => {
  assert.deepEqual(subtitleForKey('fr', OFFERS.complete, VF), { kind: 'play', version: VF_ST });
  assert.deepEqual(subtitleForKey('fr', OFFERS.complete, VOSTFR), { kind: 'play', version: VO }, 'déjà active : coupée');
  assert.deepEqual(subtitleForKey('en', OFFERS.complete, VOSTFR), { kind: 'play', version: VO_STEN });
  assert.deepEqual(subtitleForKey('en', OFFERS.complete, VO_STEN), { kind: 'play', version: VO });
  assert.deepEqual(subtitleForKey('en', OFFERS.voFr, VOSTFR), { kind: 'missing', lcd: 'PAS DE ST EN POUR CE FILM' });
  assert.deepEqual(subtitleForKey('fr', OFFERS.voEn, VO_STEN), { kind: 'missing', lcd: 'PAS DE ST FR POUR CE FILM' });
  assert.deepEqual(subtitleForKey('fr', OFFERS.vfOnly, VF), { kind: 'missing', lcd: 'PAS DE ST FR POUR CE FILM' });
  assert.deepEqual(subtitleForKey('en', OFFERS.vfOnly, VF), { kind: 'missing', lcd: 'PAS DE ST EN POUR CE FILM' });
});

const URLS = { vf: 'https://s.example/vf.mp4', vo: 'https://s.example/vo.mp4', subtitles: 'https://s.example/fr.vtt', subtitles_en: 'https://s.example/en.vtt' };
const base = (current, next, extra = {}) => ({
  rental: { streamingUrls: URLS, watchPosition: 12 },
  title: 'Le film',
  position: 1234.5,
  current,
  next,
  subtitles: buildCastSubtitleTracks(URLS),
  scale: 1.5,
  ...extra,
});

test('REMOTE KEYS: même piste audio → sous-titres seuls, sans rechargement', () => {
  assert.deepEqual(planVersionChange(base(VOSTFR, VO)), { kind: 'subtitles', trackId: null });
  assert.deepEqual(planVersionChange(base(VOSTFR, VO_STEN)), { kind: 'subtitles', trackId: 2 });
  assert.deepEqual(planVersionChange(base(VF, VF_ST)), { kind: 'subtitles', trackId: 1 });
});

test('REMOTE KEYS: une langue sans piste déclarée ne fait rien (jamais une autre à sa place)', () => {
  const noEn = buildCastSubtitleTracks({ ...URLS, subtitles_en: null });
  assert.deepEqual(planVersionChange(base(VOSTFR, VO_STEN, { subtitles: noEn })), { kind: 'none' });
});

test('REMOTE KEYS: autre piste → rechargement à la même seconde, repli = la version en cours à la même seconde', () => {
  const plan = planVersionChange(base(VF, VOSTFR));
  assert.equal(plan.kind, 'reload');
  assert.equal(plan.media.url, URLS.vo);
  assert.equal(plan.media.startAt, 1234.5, 'la même seconde, pas la position de la location');
  assert.equal(plan.media.activeSubtitleId, 1);
  assert.equal(plan.fallback.url, URLS.vf);
  assert.equal(plan.fallback.startAt, 1234.5);
  assert.equal(plan.fallback.activeSubtitleId, null);
  assert.equal(plan.media.subtitleScale, 1.5);
  assert.equal(plan.fallback.subtitleScale, 1.5);
  assert.deepEqual(plan.labels, { asked: 'VOSTFR', kept: 'VF' });
});

test('REMOTE KEYS: début du film (0 s) reste 0 — jamais la position de la location', () => {
  const plan = planVersionChange(base(VF, VO, { position: 0 }));
  assert.equal(plan.media.startAt, 0);
  assert.equal(plan.fallback.startAt, 0);
});

test('REMOTE KEYS: rien à faire — même version, version inconnue, source manquante', () => {
  assert.deepEqual(planVersionChange(base(VF, VF)), { kind: 'none' });
  assert.deepEqual(planVersionChange(base(null, VO)), { kind: 'none' });
  assert.deepEqual(planVersionChange(base(VF, VO, { rental: { streamingUrls: { ...URLS, vo: null }, watchPosition: 0 } })), { kind: 'none' });
});

test('REMOTE KEYS: la taille des sous-titres — une valeur inconnue vaut normal, l\'échelle n\'est jamais undefined', () => {
  for (const stored of [undefined, null, 'énorme', 3, {}, 'grand ']) {
    assert.equal(readableSubtitleSize(stored), 'normal');
  }
  assert.equal(readableSubtitleSize('grand'), 'grand');
  assert.equal(readableSubtitleSize('tres-grand'), 'tres-grand');
  for (const odd of [undefined, null, 'énorme', 42]) {
    assert.equal(castSubtitleScale(odd), 1, `échelle de ${String(odd)}`);
  }
  assert.equal(castSubtitleScale('grand'), 1.5);
  assert.equal(castSubtitleScale('tres-grand'), 2);
});

test('REMOTE KEYS: garde d\'appui — envoyer, retenir seul, ou ignorer', () => {
  const g = (phase, serviceFilmId, busy = false) => versionPressGate({ phase, serviceFilmId, filmId: 7, busy });
  assert.equal(g('remote', 7), 'send');
  assert.equal(g('remote', 7, true), 'ignore', 'commande en vol');
  for (const phase of ['loading', 'choosing', 'connecting', 'lost']) assert.equal(g(phase, 7), 'ignore', phase);
  assert.equal(g('remote', 8), 'retain', 'la télé joue un autre film');
  assert.equal(g('idle', null), 'retain');
  assert.equal(g('idle', 7), 'retain', 'film mémorisé au repos');
  assert.equal(g('ended', 7), 'retain');
});

test('REMOTE KEYS: taille inconnue — plus aucun undefined', () => {
  for (const odd of [undefined, null, 'énorme']) {
    assert.equal(typeof castSubtitleSizeLcd(odd), 'string');
    assert.ok(['normal', 'grand', 'tres-grand'].includes(nextSubtitleSize(odd)));
  }
});

// Tâche 11, correction avant relecture : un refus tardif des sous-titres par la télé se voit (spec § 2 et § 6.4), sauf
// si un appui plus récent a déjà remplacé le choix refusé.
test('REMOTE KEYS: la réponse de la télé à des sous-titres seuls — prise, refusée, ou dépassée par un appui plus récent', async () => {
  const RK = await import('../../src/cast/remote-keys.ts');
  // Prise : rien à faire, quel que soit le choix du moment.
  assert.equal(RK.subtitleSwitchVerdict({ ok: true, asked: VOSTFR, chosen: VOSTFR }), 'kept');
  assert.equal(RK.subtitleSwitchVerdict({ ok: true, asked: VOSTFR, chosen: VO_STEN }), 'kept');
  // Refusée, le choix vaut encore la version demandée : il revient à l'ancienne, et la télécommande le dit.
  assert.equal(RK.subtitleSwitchVerdict({ ok: false, asked: VOSTFR, chosen: VOSTFR }), 'refused');
  assert.equal(RK.subtitleSwitchVerdict({ ok: false, asked: VO, chosen: { audio: 'vo', subtitle: 'off' } }), 'refused', 'même couple, autre objet');
  // Refusée, mais un appui plus récent a remplacé le choix (ou il n'y en a plus) : rien à rendre, rien à dire.
  assert.equal(RK.subtitleSwitchVerdict({ ok: false, asked: VOSTFR, chosen: VO_STEN }), 'stale');
  assert.equal(RK.subtitleSwitchVerdict({ ok: false, asked: VOSTFR, chosen: null }), 'stale');
});

// Tâche 13b : STOP en arrêt de magnétoscope. À l'arrêt, VF / VO / ST changent le choix retenu sans rien charger ; PLAY
// recharge le film arrêté dans la version retenue, à la position gardée.
test('REMOTE KEYS 13b: à l\'arrêt, un appui de version est retenu, jamais envoyé', () => {
  const g = (phase, busy = false) => versionPressGate({ phase, serviceFilmId: 7, filmId: 7, busy, halted: true });
  assert.equal(g('remote'), 'retain', 'la télé est arrêtée : le choix vaut pour le prochain PLAY');
  assert.equal(g('remote', true), 'retain', 'l\'accusé de l\'arrêt est en route : rien ne se charge de toute façon');
  assert.equal(g('loading'), 'ignore', 'STOP pendant un changement : l\'autre fichier se charge encore');
  assert.equal(g('lost'), 'ignore');
  assert.equal(versionPressGate({ phase: 'remote', serviceFilmId: 7, filmId: 7, busy: false, halted: false }), 'send');
});

test('REMOTE KEYS 13b: PLAY à l\'arrêt — le film dans la version retenue, à la position gardée', async () => {
  const { planReload } = await import('../../src/cast/remote-keys.ts');
  const at = (extra = {}) => planReload({
    phase: 'remote', halted: true, busy: false, rental: { streamingUrls: URLS, watchPosition: 12 }, title: 'Le film',
    position: 1234.5, version: VOSTFR, subtitles: buildCastSubtitleTracks(URLS), scale: 1.5, ...extra,
  });
  const plan = at();
  assert.equal(plan.media.url, URLS.vo);
  assert.equal(plan.media.startAt, 1234.5, 'la position gardée, pas celle de la location');
  assert.equal(plan.media.activeSubtitleId, 1);
  assert.equal(plan.media.subtitleScale, 1.5);
  assert.equal(plan.media.title, 'Le film');
  assert.equal(plan.label, 'VOSTFR');
  // Après ⏮ REW : du début (0 est un départ demandé, pas « aucun »).
  assert.equal(at({ position: 0 }).media.startAt, 0);
  // La version retenue à l'arrêt (VF choisie) part, elle.
  assert.equal(at({ version: VF }).media.url, URLS.vf);
  assert.equal(at({ version: VF }).label, 'VF');
  // Rien à recharger : la télé joue, attend l'accusé de l'arrêt, charge déjà ; ni version ni source lisibles.
  assert.equal(at({ halted: false }), null);
  assert.equal(at({ busy: true }), null);
  assert.equal(at({ phase: 'loading' }), null);
  assert.equal(at({ version: null }), null);
  assert.equal(at({ rental: { streamingUrls: { vf: null, vo: null }, watchPosition: 0 } }), null);
});
