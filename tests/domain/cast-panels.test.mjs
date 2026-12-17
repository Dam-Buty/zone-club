import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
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

test('CAST PANNEAUX: la liaison perdue a ses trois issues, l\'attente son « Annuler »', () => {
  const src = read(PANELS);
  assert.ok(src.includes('La télé ne répond plus'), 'le titre de la liaison perdue');
  for (const label of ['Réessayer', 'Fermer', 'Annuler']) assert.ok(src.includes(label), `le bouton « ${label} »`);
  // Les commandes de la télécommande vivent dans RetroRemote (useRemoteKeys) ; ici, l'attente, la liaison perdue et
  // l'écran verrouillé.
  for (const action of ['castRetry', 'castToPhone', 'castCancel', 'castStop', 'castToggle']) {
    assert.ok(src.includes(action), `${action} est demandé au magasin`);
  }
  assert.ok(/aria-busy=\{retrying\}/.test(src), '« Réessayer » dit qu\'il attend');
});

// Tâche 11 de la télécommande rétro (spec 2026-12-15-telecommande-retro-design.md, § 2, 5, 6.4, 6.5, 7) : la télécommande
// photographiée remplace l'ancienne (temps, barre, curseur de volume, boutons STFR/STEN, retour, ici, arrêter).
test('CAST PANNEAUX: la télécommande rétro remplace l\'ancienne, et reste pendant un changement de version', () => {
  const src = read(PANELS);
  for (const gone of ['STFR', 'castingBarFill', '−15s', 'RemotePanel', 'VolumeRow', 'castVolume', 'formatCastTime']) {
    assert.ok(!src.includes(gone), `CastPanels.tsx contient encore ${gone}`);
  }
  assert.ok(!/\bsubtitles\b/.test(src), 'plus de prop `subtitles` : les touches ST FR / ST EN sont sur la télécommande');
  assert.ok(src.includes('<RetroRemote filmId={filmId} title={title} screen={screen} onBack={onBack} />'), 'la télécommande rétro, avec ce qu\'elle montre');
  // Tâche 13e : une seule décision (remoteScreenFor) — en remote, en loading quand cast.swap existe (§ 6.5), et à la fin
  // du film, où elle reste à l'écran (§ 8 ter).
  assert.ok(src.includes('remoteScreenFor({ view, swapping: cast.swap !== null })'), 'ce que montre la télécommande');
  assert.ok(/if \(screen !== null\) return <RetroRemote /.test(src), 'la même télécommande pour le film et sa fin : elle n\'est pas remontée');
  assert.ok(!src.includes('showsRemote'), 'remplacée par remoteScreenFor');
  assert.ok(src.includes('<WaitingPanel') && src.includes('<LostPanel'), 'le panneau d\'attente d\'un premier lancement et la liaison perdue restent');
  // Les images de la télécommande se chargent dès le sélecteur ou la connexion : elle apparaît d'un coup.
  assert.ok(/^\s*useRetroRemotePreload\(\);/m.test(src), 'préchargement monté dans les panneaux');
  // L'appareil se lit une fois, hors des panneaux : RetroRemote le lit aussi, sans importer CastPanels (pas de cycle).
  assert.ok(!/export function readHereLabel\(/.test(src), 'readHereLabel a quitté CastPanels.tsx');
  assert.ok(src.includes("import { readHereLabel } from './here-label';"), 'la liaison perdue le prend dans here-label.ts');
  assert.ok(read('src/components/player/here-label.ts').includes('watchHereLabel('), 'lu comme la borne le lit');
  assert.ok(src.includes('continueHereLabel('), 'la liaison perdue en tire son « Continuer sur … »');
  // Les styles de l'ancienne télécommande partent avec elle.
  const css = read(CSS);
  for (const gone of ['castingTimer', 'castingBarFill', 'castingPercent', 'nowPlayingTransport', 'nowPlayingBtn', 'nowPlayingVolumeSlider', 'nowPlayingSubtitleRow', 'nowPlayingSubtitleBtnActive', 'nowPlayingError', 'nowPlayingStopBtn', 'nowPlayingDeviceChip']) {
    assert.ok(!new RegExp(`\\.${gone}\\b`).test(css), `.${gone} : style de l'ancienne télécommande, sans emploi`);
  }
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

test('CAST PANNEAUX: la feuille de style porte toutes les classes que le composant emploie', () => {
  const css = read(CSS);
  const used = new Set([...read(PANELS).matchAll(/styles\.(\w+)/g)].map((m) => m[1]));
  assert.ok(used.size > 10, 'le composant emploie des classes de la feuille');
  for (const name of used) assert.ok(new RegExp(`\\.${name}\\b`).test(css), `.${name} manque dans CastPanels.module.css`);
  // Depuis la tâche 6 ces classes n'existent plus qu'ici : le lecteur n'en garde aucune copie.
  const oldCss = read('src/components/player/VHSPlayer.module.css');
  for (const name of ['castingOverlay', 'awaitingCancelBtn', 'nowPlayingTransport']) assert.ok(!oldCss.includes(`.${name}`), `.${name} a quitté la feuille du lecteur`);
  // Pas de bouton qui disparaisse sans le dire : l'attente s'estompe, elle ne bloque pas le toucher en silence.
  assert.ok(/\.nowPlayingBusy\b/.test(css), 'un état « en attente » estompé');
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

/** Le texte d'une fonction de premier niveau du composant, jusqu'à la suivante. */
function panel(src, name) {
  const start = src.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `${name} introuvable`);
  const next = src.indexOf('\nfunction ', start + 1);
  const exported = src.indexOf('\nexport function ', start + 1);
  const ends = [next, exported].filter((i) => i > 0);
  return src.slice(start, ends.length ? Math.min(...ends) : undefined);
}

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

test('CAST PANNEAUX: « Réessayer » dit qu\'il a entendu, « Continuer » et « Fermer » restent libres', () => {
  const lost = panel(read(PANELS), 'LostPanel');
  assert.ok(lost.includes('retrying'), 'un drapeau local');
  assert.ok(lost.includes('CAST_STATUS_TIMEOUT_MS'), 'il retombe quand la TV a eu le temps de répondre');
  assert.ok(lost.includes('clearTimeout('), 'le minuteur est levé au démontage');
  assert.ok(/aria-busy=\{retrying\}/.test(lost), 'le bouton dit qu\'il attend');
  assert.ok(/if \(retrying\) return/.test(lost), 'un second appui est ignoré');
  assert.ok(lost.includes('nowPlayingBusy'), 'et il s\'estompe');
  // Les deux autres issues ne passent pas par la garde.
  assert.ok(lost.includes('onClick={castToPhone}') && lost.includes('onClick={onBack}'), 'continuer et fermer restent actifs pendant l\'essai');
  assert.ok(lost.includes('Réessayer'), 'le libellé reste « Réessayer »');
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

test('CAST PANNEAUX: chaque zone de toucher fait au moins 44 px de haut', () => {
  const css = read(CSS);
  /** La plus grande hauteur, en px, que la règle `.name { … }` pose (height ou min-height). */
  const heightOf = (name) => {
    const body = css.match(new RegExp(`\\.${name}\\s*\\{([^}]*)\\}`))?.[1];
    assert.ok(body, `.${name} manque dans la feuille`);
    const px = [...body.matchAll(/(?:^|[\s;])(?:min-)?height:\s*(\d+(?:\.\d+)?)px/g)].map((m) => Number(m[1]));
    return px.length ? Math.max(...px) : 0;
  };
  for (const name of ['nowPlayingSecondaryBtn', 'awaitingCancelBtn', 'lostBtn']) {
    assert.ok(heightOf(name) >= 44, `.${name} : ${heightOf(name)} px, il en faut 44`);
  }
  // Tout bouton du composant a pour classe de base l'une de celles-là : aucune n'échappe au minimum. (Les touches de la
  // télécommande rétro ont leurs 48 px : retro-remote.test.mjs.)
  const covered = new Set(['nowPlayingSecondaryBtn', 'awaitingCancelBtn']);
  const buttons = [...read(PANELS).matchAll(/<button\b[^>]*?className=\{`?\$?\{?styles\.(\w+)/g)].map((m) => m[1]);
  assert.ok(buttons.length >= 4, `les boutons du composant sont comptés (${buttons.length}) : « Annuler » et les trois de la liaison perdue`);
  for (const base of buttons) assert.ok(covered.has(base), `le bouton de classe ${base} n'a pas de minimum de 44 px`);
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
