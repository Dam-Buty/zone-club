import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { existsSync } from 'node:fs';
import { readText } from '../helpers/repo.mjs';

// Les panneaux du Cast (src/components/player/CastPanels.tsx) et la puce flottante (ActiveCastIndicator.tsx) lisent
// le magasin au lieu d'un état local. Gardes statiques, pour ce que seul le texte des composants peut montrer ;
// les décisions sans React (libellés, formats) sont testées pour de bon dans cast-labels.test.mjs.

const ROOT = process.cwd();
const read = (rel) => readText(path.join(ROOT, rel));
const PANELS = 'src/components/player/CastPanels.tsx';
const CSS = 'src/components/player/CastPanels.module.css';
const CHIP = 'src/components/player/ActiveCastIndicator.tsx';

test('CAST PANNEAUX: ni bouton grisé, ni l\'ancien crochet', () => {
  const src = read(PANELS);
  assert.ok(!src.includes('defaultValue'), 'aucun contrôle sans état');
  // Un bouton grisé avale l'appui sur mobile sans rien dire : un bouton en attente porte aria-busy.
  assert.ok(!/disabled/i.test(src), 'aucun bouton grisé par l\'attribut du navigateur');
  assert.ok(!src.includes('useGoogleCast'), 'le crochet du SDK n\'est plus lu par les panneaux');
  assert.ok(!src.includes('preloadCastSdk'), 'le SDK est chargé par le service, pas par les panneaux');
});

// Tâche 13f (décision de Rusmir du 16/12, spec § 8 ter) : l'attente, la liaison perdue et les échecs passent sur
// l'afficheur de la télécommande ; leurs panneaux de l'ancien style, et leur feuille, sont partis.
test('CAST PANNEAUX: plus de panneau d\'attente ni de liaison perdue — la télécommande dit tout, ses touches agissent', () => {
  const src = read(PANELS);
  for (const gone of ['WaitingPanel', 'LostPanel', 'La télé ne répond plus', 'Annuler', 'Fermer', 'castingOverlay', 'retrying', '📡']) {
    assert.ok(!src.includes(gone), `CastPanels.tsx contient encore ${gone}`);
  }
  assert.ok(!existsSync(path.join(ROOT, CSS)), 'CastPanels.module.css, sans plus aucune classe employée, est retirée');
  assert.ok(!src.includes('.module.css'), 'plus de feuille importée');
  // Les commandes de l'attente, de la liaison perdue et des échecs vivent dans la télécommande (useRemoteKeys, par
  // screenPress) ; ici, seul l'écran verrouillé demande encore au magasin.
  const hook = read('src/components/player/remote/useRemoteKeys.ts');
  for (const action of ['castRetry()', 'castToPhone()', 'castCancel()', 'castDismiss()']) assert.ok(hook.includes(action), `${action} : par la télécommande`);
  for (const action of ['castStop', 'castToggle']) assert.ok(src.includes(action), `${action} : l'écran verrouillé`);
  // Ce qui ne servait qu'aux panneaux partis est retiré avec eux (aucun autre appelant dans src/).
  const labels = read('src/cast/cast-labels.ts');
  assert.ok(!/export function castWaitingParts\(/.test(labels) && !labels.includes('CAST_CHOOSING_TEXT'), 'les mots de l\'ancien panneau d\'attente');
});

// Tâche 11 de la télécommande rétro (spec 2026-12-15-telecommande-retro-design.md, § 2, 5, 6.4, 6.5, 7) : la télécommande
// photographiée remplace l'ancienne (temps, barre, curseur de volume, boutons STFR/STEN, retour, ici, arrêter).
test('CAST PANNEAUX: la télécommande rétro remplace l\'ancienne, et reste pendant un changement de version', () => {
  const src = read(PANELS);
  for (const gone of ['STFR', 'castingBarFill', '−15s', 'RemotePanel', 'VolumeRow', 'castVolume', 'formatCastTime']) {
    assert.ok(!src.includes(gone), `CastPanels.tsx contient encore ${gone}`);
  }
  assert.ok(!/\bsubtitles\b/.test(src), 'plus de prop `subtitles` : les touches ST FR / ST EN sont sur la télécommande');
  assert.ok(/<RetroRemote filmId=\{filmId\} title=\{title\} screen=\{screen\} onBack=\{onBack\} onSendToTv=\{onSendToTv\} onWatchHere=\{onWatchHere\} \/>/.test(src), 'la télécommande rétro, avec ce qu\'elle montre et les gestes du lecteur');
  // Tâche 13e : une seule décision (remoteScreenFor) — en remote, en loading quand cast.swap existe (§ 6.5), et à la fin
  // du film, où elle reste à l'écran (§ 8 ter). Tâche 13f : l'attente, la liaison perdue et l'échec de CE film aussi.
  assert.ok(src.includes('remoteScreenFor({ view, swapping: cast.swap !== null, notice: cast.notice, filmId })'), 'ce que montre la télécommande');
  assert.ok(/if \(screen === null\) return null;\s*return <RetroRemote /.test(src), 'la même télécommande pour tous ses écrans : elle n\'est jamais remontée');
  assert.ok(!src.includes('showsRemote'), 'remplacée par remoteScreenFor');
  // Les images de la télécommande se chargent dès le sélecteur ou la connexion : elle apparaît d'un coup.
  assert.ok(/^\s*useRetroRemotePreload\(\);/m.test(src), 'préchargement monté dans les panneaux');
  // L'appareil se lit une fois, hors des panneaux : RetroRemote le lit, sans importer CastPanels (pas de cycle).
  assert.ok(!/export function readHereLabel\(/.test(src), 'readHereLabel n\'est pas dans CastPanels.tsx');
  assert.ok(read('src/components/player/here-label.ts').includes('watchHereLabel('), 'lu comme la borne le lit');
});

test('CAST PANNEAUX: les panneaux se choisissent par castView, rien n\'est lu à la main', () => {
  const src = read(PANELS);
  assert.ok(/castView\(\s*cast\s*,\s*filmId\s*\)/.test(src), 'castView(cast, filmId) décide du panneau');
  assert.ok(!src.includes('activeCastFilmId'), 'le champ dérivé n\'est pas la source');
  // Une seule fois dans src/ : c'est le service qui le fait (cast-service-wiring).
  assert.ok(!src.includes('setOptions('));
});

test('CAST PANNEAUX: sélecteurs individuels, jamais le magasin entier', () => {
  for (const rel of [PANELS, CHIP]) {
    const src = read(rel);
    const calls = src.match(/useStore\(/g) ?? [];
    const single = src.match(/useStore\(\s*\(?\s*(\w+)\s*\)?\s*=>\s*\1\.\w+\s*\)/g) ?? [];
    assert.ok(calls.length > 0, `${rel} lit le magasin`);
    assert.equal(single.length, calls.length, `${rel} : chaque useStore( lit un seul champ`);
  }
});

test('CAST PANNEAUX: les commandes de l\'écran verrouillé suivent la télécommande', () => {
  const src = read(PANELS);
  assert.ok(src.includes('navigator.mediaSession'));
  assert.ok(src.includes("setActionHandler('play'") && src.includes("setActionHandler('pause'") && src.includes("setActionHandler('stop'"));
  assert.ok(/view === 'remote'/.test(src), 'posées seulement pendant la télécommande');
  assert.ok(src.includes('metadata = null'), 'et retirées quand elle se ferme');
  assert.ok(src.includes("artist: 'Zone Club'"));
});

test('CAST PANNEAUX: aucune classe des anciens panneaux ne survit, ni ici ni dans la feuille du lecteur', () => {
  assert.ok(!/styles\.\w+/.test(read(PANELS)), 'le composant n\'emploie plus aucune classe');
  const oldCss = read('src/components/player/VHSPlayer.module.css');
  for (const name of ['castingOverlay', 'awaitingCancelBtn', 'nowPlayingTransport', 'lostActions', 'nowPlayingBusy']) {
    assert.ok(!oldCss.includes(`.${name}`), `.${name} n'est pas revenue dans la feuille du lecteur`);
  }
});

test('CAST PANNEAUX: la puce lit la machine, dit son état, et rouvre le lecteur sans invite', () => {
  const src = read(CHIP);
  assert.ok(!src.includes('activeCastFilmId'), 'le champ dérivé est nul à la fin du film : la puce lit la machine');
  assert.ok(src.includes('castOwnsFilm('), 'le film à signaler vient de la machine');
  assert.ok(src.includes('castChipLabel('), 'le mot de droite vient des libellés');
  assert.ok(/from '\.\.\/\.\.\/cast\/cast-labels'/.test(src));
  assert.ok(/ask:\s*false/.test(src), 'rouvrir la télécommande ne repose pas la question « Regarder sur TV ? »');
  // Tâche 7 : la borne a sa propre barre (src/components/kiosk/KioskCastBar.tsx) ; la puce n'est plus montée qu'au
  // vidéoclub, d'où le lecteur s'ouvre, et sa variante « kiosk » est partie.
  assert.ok(/from:\s*'store'/.test(src), 'le lecteur s\'ouvre depuis le vidéoclub');
  assert.ok(!src.includes('variant'), 'plus de prop variant');
  // Les mots de la puce sont écrits à un seul endroit, testé : cast-labels.ts.
  const labels = read('src/cast/cast-labels.ts');
  for (const word of ['TÉLÉCOMMANDE', 'LA TÉLÉ NE RÉPOND PLUS', 'FILM TERMINÉ']) assert.ok(labels.includes(word), word);
});

test('CAST PANNEAUX: cast-labels.ts reste pur, sans import de valeur', () => {
  const src = read('src/cast/cast-labels.ts');
  const imports = src.match(/^import .*$/gm) ?? [];
  for (const line of imports) assert.ok(/^import type /.test(line), `import de valeur : ${line}`);
});

// L'ancien curseur de volume (VolumeRow) est parti avec l'ancienne télécommande : ses garanties passent aux touches VOL ▲ ▼
// de la télécommande rétro (useRemoteKeys.ts), sans régression (spec § 2, « à éviter » : les accusés de la télé).
test('CAST PANNEAUX: le volume suit le doigt, part une seule fois au relâchement, et rend la main à la TV', () => {
  const hook = read('src/components/player/remote/useRemoteKeys.ts');
  assert.ok(hook.includes('volumeSettle(') && hook.includes('volumeDragged(') && hook.includes('volumeShown('), 'la décision vient de cast-labels');
  // Le cran ne commande pas la télé : seul le relâchement (ou la télé redevenue libre) envoie.
  const step = hook.slice(hook.indexOf('const stepVolume ='), hook.indexOf('const settleVolume ='));
  assert.ok(step.length > 0 && !step.includes('castVolume('), 'un cran n\'envoie rien');
  // À défaut de réponse, l'afficheur revient au volume de la télé après l'accusé ; les minuteurs partent au démontage.
  assert.ok(/after\('giveUp', CAST_ACK_TIMEOUT_MS/.test(hook), 'jamais une valeur que la télé n\'a pas');
  assert.ok(hook.includes('clearTimeout(') && /useEffect\(\(\) => \(\) => engine\.dispose\(\), \[engine\]\)/.test(hook), 'minuteurs levés au démontage');
  // Une commande en vol qui retombe, ou un changement de version fini, envoie la valeur gardée.
  assert.ok(/if \(!tvBusy\) engine\.settleVolume\(false\)/.test(hook), 'la télé libre → la valeur relâchée part');
});

// L'ancien « Réessayer » de la liaison perdue (estompé, un seul essai le temps que la télé réponde) : ses garanties
// passent à PLAY sur l'afficheur (« APPEL DE … », un seul castRetry : screenPress, testé dans remote-screens.test.mjs).
test('CAST PANNEAUX: PLAY en liaison perdue dit qu\'il a entendu, TÉLÉPHONE et RETOUR restent libres', () => {
  const hook = read('src/components/player/remote/useRemoteKeys.ts');
  assert.ok(hook.includes('screenPress(g.call, g.lcd, l.screen, key, at)'), 'la décision vient de la logique pure, appel en cours compris');
  assert.ok(/after\('call', CAST_STATUS_TIMEOUT_MS/.test(hook), 'l\'appel retombe quand la télé a eu le temps de répondre');
  assert.ok(hook.includes('calling,'), 'l\'afficheur dit « APPEL DE … » le temps de l\'appel');
  assert.ok(/useEffect\(\(\) => \(\) => engine\.dispose\(\), \[engine\]\)/.test(hook), 'le minuteur est levé au démontage');
});

test('CAST PANNEAUX: une affiche invalide ne fait pas tomber la télécommande', () => {
  const src = read(PANELS);
  const at = src.indexOf('new MediaMetadata(');
  assert.ok(at > 0);
  const before = src.slice(0, at);
  assert.ok(before.lastIndexOf('try {') > before.lastIndexOf('catch'), 'MediaMetadata est construit dans un try');
  // Et les commandes de l'écran verrouillé se posent même si l'affiche est refusée : un try chacun.
  assert.ok((src.match(/\btry \{/g) ?? []).length >= 3, 'métadonnées, pose des commandes, retrait des commandes');
});

test('CAST PANNEAUX: plus aucun bouton ici — les seules zones de toucher sont les touches de la télécommande (48 px)', () => {
  // Les touches de la télécommande rétro ont leurs 48 px : retro-remote.test.mjs.
  assert.ok(!/<button\b/.test(read(PANELS)), 'aucun bouton dans CastPanels.tsx');
});

test('CAST PANNEAUX: la puce dessine son point et sa respiration d\'après castChipLook', () => {
  const src = read(CHIP);
  assert.ok(src.includes('castChipLook('), 'le choix par phase vient de cast-labels');
  assert.ok(/look\.pulse \? 'activeCastChipPulse/.test(src), 'la respiration ne tourne que si la phase le veut');
  assert.ok(/look\.dot !== null/.test(src), 'sans point quand il n\'y a rien à dire');
});

// Correction avant relecture (tâche 11) : ce qui ne servait qu'à l'ancienne télécommande et à la rangée STFR/STEN du lecteur
// n'a plus aucun appelant hors des tests (src/, app/, lib/, scripts/, sous-projets vérifiés) : parti avec elle.
test('CAST PANNEAUX: ce qui ne servait qu\'à l\'ancienne télécommande est parti', () => {
  assert.ok(!/export function formatCastTime\(/.test(read('src/cast/cast-labels.ts')), 'formatCastTime (temps de l\'ancienne télécommande)');
  assert.ok(!/export function activeSubtitleId\(/.test(read('src/utils/cast-subtitles.ts')), 'activeSubtitleId (rangée STFR/STEN du lecteur)');
  assert.ok(!/\bcastSubtitle\b/.test(read('src/store/slices/cast.ts')), 'castSubtitle (bascule des sous-titres par le lecteur)');
});
