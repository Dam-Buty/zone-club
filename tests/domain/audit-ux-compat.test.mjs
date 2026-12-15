/**
 * Audit UX + Compatibility + Mobile Fixes — Regression Tests
 *
 * Guards against reintroducing UX/compat issues fixed in audit-2026-03-17:
 *   U-01: Hardcoded localhost URL in AuthModal recovery flow
 *   U-03: Missing htmlFor/id and autoComplete on form inputs (accessibility)
 *   U-10: AuthModal not responsive on mobile (fixed width)
 *   C-02: Safari fullscreen missing webkit vendor prefixes
 *   MOBILE: currentScene/currentAisle not persisted (state loss on tab switch)
 *
 * Run: node --test tests/domain/audit-ux-compat.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { readText } from '../helpers/repo.mjs';

const ROOT = process.cwd();

// ===== U-01: No Hardcoded localhost URLs =====

test('U-01: AuthModal must NOT contain localhost URLs', () => {
  const source = readText(path.join(ROOT, 'src/components/auth/AuthModal.tsx'));
  assert.ok(
    !source.includes('localhost'),
    'AuthModal must use relative URLs, not hardcoded localhost'
  );
  assert.ok(
    !source.includes('127.0.0.1'),
    'AuthModal must not use hardcoded 127.0.0.1'
  );
});

test('U-01: recovery fetch must use relative URL /api/auth/recover', () => {
  const source = readText(path.join(ROOT, 'src/components/auth/AuthModal.tsx'));
  assert.ok(
    source.includes("fetch('/api/auth/recover'"),
    'Recovery endpoint must use relative URL /api/auth/recover'
  );
});

// ===== U-03: Form Accessibility =====

test('U-03: AuthModal must use useId() hook for form field IDs', () => {
  const source = readText(path.join(ROOT, 'src/components/auth/AuthModal.tsx'));
  assert.ok(
    source.includes("import") && source.includes('useId'),
    'Must import useId from React'
  );
  assert.ok(
    source.includes('useId()'),
    'Must call useId() to generate unique IDs'
  );
});

test('U-03: all form inputs must have htmlFor/id association', () => {
  const source = readText(path.join(ROOT, 'src/components/auth/AuthModal.tsx'));

  // Count labels with htmlFor vs labels without
  const labelsWithFor = (source.match(/htmlFor=/g) || []).length;
  const totalLabels = (source.match(/<label/g) || []).length;

  // All labels that wrap inputs should have htmlFor
  // (excludes labels used purely for display)
  assert.ok(
    labelsWithFor >= 9,
    `Expected at least 9 htmlFor attributes (login:2, register:3, recover:4), found ${labelsWithFor}`
  );
});

test('U-03: login form must have autoComplete attributes', () => {
  const source = readText(path.join(ROOT, 'src/components/auth/AuthModal.tsx'));

  // Extract login form block — use the Login Form comment as anchor
  const loginStart = source.indexOf('{/* Login Form */}');
  const loginEnd = source.indexOf('{/* Register Form */}');
  const loginBlock = source.slice(loginStart, loginEnd);

  assert.ok(
    loginBlock.includes('autoComplete="username"'),
    'Login username input must have autoComplete="username"'
  );
  assert.ok(
    loginBlock.includes('autoComplete="current-password"'),
    'Login password input must have autoComplete="current-password"'
  );
});

test('U-03: register form must have autoComplete attributes', () => {
  const source = readText(path.join(ROOT, 'src/components/auth/AuthModal.tsx'));

  const regStart = source.indexOf('{/* Register Form */}');
  const regEnd = source.indexOf('{/* Recover Form */}');
  const regBlock = source.slice(regStart, regEnd);

  assert.ok(
    regBlock.includes('autoComplete="username"'),
    'Register username input must have autoComplete="username"'
  );
  // Both password fields should use new-password
  const newPasswordCount = (regBlock.match(/autoComplete="new-password"/g) || []).length;
  assert.ok(
    newPasswordCount >= 2,
    `Register form must have autoComplete="new-password" on both password fields, found ${newPasswordCount}`
  );
});

test('U-03: recovery form must have autoComplete attributes', () => {
  const source = readText(path.join(ROOT, 'src/components/auth/AuthModal.tsx'));

  const recStart = source.indexOf('{/* Recover Form */}');
  const recEnd = source.indexOf('{/* Recovery Phrase Display */}');
  const recBlock = source.slice(recStart, recEnd);

  assert.ok(
    recBlock.includes('autoComplete="username"'),
    'Recovery username input must have autoComplete="username"'
  );
  const newPasswordCount = (recBlock.match(/autoComplete="new-password"/g) || []).length;
  assert.ok(
    newPasswordCount >= 2,
    `Recovery form must have autoComplete="new-password" on both password fields, found ${newPasswordCount}`
  );
});

// ===== U-10: Responsive AuthModal =====

test('U-10: AuthModal terminal must use responsive width (not fixed px)', () => {
  const css = readText(path.join(ROOT, 'src/components/auth/AuthModal.module.css'));

  // Must NOT have a plain fixed width like "width: 450px"
  // Must have min() or clamp() or max() for responsiveness
  const terminalBlock = css.slice(css.indexOf('.terminal'), css.indexOf('.header'));
  assert.ok(
    terminalBlock.includes('min(') || terminalBlock.includes('clamp(') || terminalBlock.includes('max('),
    'Terminal width must use min()/clamp()/max() for mobile responsiveness'
  );
  assert.ok(
    terminalBlock.includes('90vw'),
    'Terminal width must include vw unit for viewport-relative sizing'
  );
});

// ===== C-02: Safari Fullscreen =====

test('C-02: VHSPlayer must handle webkit fullscreen prefix', () => {
  const source = readText(path.join(ROOT, 'src/components/player/VHSPlayer.tsx'));
  assert.ok(
    source.includes('webkitRequestFullscreen'),
    'Must handle webkitRequestFullscreen for Safari'
  );
  assert.ok(
    source.includes('webkitExitFullscreen'),
    'Must handle webkitExitFullscreen for Safari'
  );
  assert.ok(
    source.includes('webkitFullscreenElement'),
    'Must check webkitFullscreenElement for Safari'
  );
});

test('C-02: fullscreen toggle must check both standard and webkit APIs', () => {
  const source = readText(path.join(ROOT, 'src/components/player/VHSPlayer.tsx'));

  // Find the fullscreen case block
  const fCaseStart = source.indexOf("case 'f':");
  const fCaseEnd = source.indexOf('break;', fCaseStart);
  const fBlock = source.slice(fCaseStart, fCaseEnd);

  // Must check both standard and webkit for entering fullscreen
  assert.ok(
    fBlock.includes('document.fullscreenElement') && fBlock.includes('webkitFullscreenElement'),
    'Must check both document.fullscreenElement and webkitFullscreenElement'
  );

  // Must call both standard and webkit for exiting fullscreen
  assert.ok(
    fBlock.includes('document.exitFullscreen') || fBlock.includes('exitFullscreen'),
    'Must handle standard exitFullscreen'
  );
  assert.ok(
    fBlock.includes('webkitExitFullscreen'),
    'Must handle webkit exitFullscreen'
  );
});

// ===== MOBILE: State Persistence =====

test('MOBILE: store must persist currentScene in partialize config', () => {
  const source = readText(path.join(ROOT, 'src/store/index.ts'));
  const partializeStart = source.indexOf('partialize:');
  const partializeEnd = source.indexOf('})', partializeStart);
  const partializeBlock = source.slice(partializeStart, partializeEnd);

  assert.ok(
    partializeBlock.includes('currentScene'),
    'partialize must include currentScene — prevents mobile tab-switch resetting to exterior'
  );
});

test('MOBILE: store must persist currentAisle in partialize config', () => {
  const source = readText(path.join(ROOT, 'src/store/index.ts'));
  const partializeStart = source.indexOf('partialize:');
  const partializeEnd = source.indexOf('})', partializeStart);
  const partializeBlock = source.slice(partializeStart, partializeEnd);

  assert.ok(
    partializeBlock.includes('currentAisle'),
    'partialize must include currentAisle — preserves user navigation on mobile'
  );
});

test('MOBILE: store must NOT persist transient UI state in partialize', () => {
  const source = readText(path.join(ROOT, 'src/store/index.ts'));
  const partializeStart = source.indexOf('partialize:');
  const partializeEnd = source.indexOf('})', partializeStart);
  const partializeBlock = source.slice(partializeStart, partializeEnd);

  const transientFields = [
    'selectedFilmId',
    'isPlayerOpen',
    'isTerminalOpen',
    'isVHSCaseOpen',
    'isSitting',
    'isSceneReady',
    'tutorialStep',
    'pointerLockRequested',
  ];

  for (const field of transientFields) {
    assert.ok(
      !partializeBlock.includes(field),
      `partialize must NOT persist transient field "${field}" — it requires coherent 3D state`
    );
  }
});

test('MOBILE: store persistence name must be videoclub-storage', () => {
  const source = readText(path.join(ROOT, 'src/store/index.ts'));
  assert.ok(
    source.includes("name: 'videoclub-storage'"),
    'Zustand persist storage key must be "videoclub-storage"'
  );
});

// ===== SUB-01: Sous-titres cross-origin =====

test('SUB-01: VHSPlayer must CORS-enable the video for remote subtitle tracks', () => {
  const source = readText(path.join(ROOT, 'src/components/player/VHSPlayer.tsx'));

  // Les sous-titres d'une location sont servis par le sous-domaine storage.
  // Sans `crossOrigin` sur le <video>, le navigateur bloque la piste distante
  // sans erreur visible : le bouton STFR paraît actif, aucun texte n'apparaît.
  assert.ok(
    source.includes("crossOrigin={hasRemoteSubtitles ? 'anonymous' : undefined}"),
    'The <video> must set crossOrigin when subtitle URLs are cross-origin'
  );
  assert.ok(
    source.includes('hasRemoteSubtitles') && source.includes('streamingUrls?.subtitles'),
    'hasRemoteSubtitles must be derived from the streaming subtitle URLs'
  );
});

test('SUB-02: cast must side-load the WebVTT tracks on the receiver', () => {
  // Depuis la refonte du Cast (tâche 6), le chargement vit dans le service et la tranche du magasin construit les
  // pistes ; le lecteur ne fait que passer son choix de sous-titres.
  // Les ordres à la télé (chargement, pistes) vivent dans cast-tv.ts, extrait du service.
  const service = readText(path.join(ROOT, 'src/cast/cast-service.ts')) + readText(path.join(ROOT, 'src/cast/cast-tv.ts'));
  const slice = readText(path.join(ROOT, 'src/store/slices/cast.ts'));
  const player = readText(path.join(ROOT, 'src/components/player/VHSPlayer.tsx'));

  // Le <track> local ne traverse pas le réseau : sans `mediaInfo.tracks` et
  // `activeTrackIds`, la TV reçoit le MP4 nu et n'affiche aucun sous-titre.
  assert.ok(service.includes('info.tracks'), 'the cast load must declare mediaInfo.tracks');
  assert.ok(service.includes('load.activeTrackIds'), 'LoadRequest must carry activeTrackIds');
  assert.ok(service.includes('EditTracksInfoRequest'), 'Language switch during cast must use editTracksInfo');
  assert.ok(slice.includes('buildCastSubtitleTracks'), 'the cast slice must build the cast subtitle tracks');
  // Depuis la tâche 8 des versions, le lecteur passe sa version (piste audio ET sous-titres), celle de la décision unique.
  assert.ok(player.includes('version: version ?? undefined'), 'VHSPlayer must pass its version (audio + subtitles) to castFilm');
  // Depuis la télécommande rétro (tâche 11), la langue des sous-titres change sur la télé par castVersion (touches ST FR,
  // ST EN, touche T) : la tranche bascule la piste sans recharger le film (planVersionChange → setCastSubtitle →
  // editTracksInfo). Le lecteur ne bascule plus rien lui-même.
  assert.ok(slice.includes('planVersionChange(') && slice.includes('setCastSubtitle('), 'the cast slice switches the TV subtitles during cast');
  assert.ok(!player.includes('castSubtitle('), 'VHSPlayer leaves the TV subtitles to the remote (castVersion)');
});

// ===== Cross-cutting: No localhost/hardcoded URLs anywhere in frontend =====

test('CROSS: no hardcoded localhost URLs in API client', () => {
  const source = readText(path.join(ROOT, 'src/api/index.ts'));
  assert.ok(
    !source.includes('localhost'),
    'API client must not contain hardcoded localhost URLs'
  );
  assert.ok(
    !source.includes('127.0.0.1'),
    'API client must not contain hardcoded 127.0.0.1'
  );
});

test('CROSS: API_BASE must be empty string (same-origin)', () => {
  const source = readText(path.join(ROOT, 'src/api/index.ts'));
  assert.ok(
    source.includes("API_BASE = ''") || source.includes('API_BASE = ""'),
    'API_BASE must be empty string for same-origin requests'
  );
});
