// Le choix des mains à la borne (spec mains-teinte § 4 et § 6.4) : gardes statiques sur le texte des composants.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { readText } from '../helpers/repo.mjs';

const read = (rel) => readText(path.join(process.cwd(), rel));
const gate = read('src/components/kiosk/useHandsGate.tsx');
const choice = read('src/components/kiosk/KioskHands.tsx');
const hooks = read('src/components/kiosk/useKioskReturn.ts');
const view = read('src/components/kiosk/KioskView.tsx');
const account = read('src/components/kiosk/KioskAccount.tsx');
const notice = read('src/components/kiosk/KioskNotice.tsx');

test('MAINS: le message de la première fois — titre, texte exacts, aucun « Plus tard », aucun bouton principal', () => {
  assert.ok(gate.includes("title: 'Vos mains'"));
  assert.ok(gate.includes("body: 'Choisissez la teinte de vos mains. Vous pourrez la changer dans Mon compte.'"));
  assert.ok(!gate.includes('Plus tard'));
  assert.ok(!gate.includes('primary'), 'aucun bouton principal');
  assert.ok(!gate.includes('secondary'));
  assert.ok(gate.includes('needsHandsChoice('), 'la décision pure de la tâche 4');
  // Le message accepte un contenu et un bouton principal facultatif ; sans bouton, le focus va au dialogue.
  assert.match(notice, /content\?: ReactNode/);
  assert.match(notice, /primary\?: \{/);
  assert.match(notice, /tabIndex=\{-1\}/);
});

test('MAINS: la porte passe devant la question du retour, depuis « Mon compte » et à l\'arrivée', () => {
  const ask = hooks.slice(hooks.indexOf('const askReturn'), hooks.indexOf('return { returningId, askReturn'));
  assert.ok(ask.indexOf('gate ??') >= 0 && ask.indexOf('gate ??') < ask.indexOf('onAsk?.(filmId)'), 'la porte précède onAsk');
  assert.ok(ask.indexOf('gate ??') < ask.indexOf('onNotice({'), 'la porte précède la question');
  const prompt = hooks.slice(hooks.indexOf('const candidate = returnPromptCandidate'));
  const g = prompt.indexOf('door ??');
  assert.ok(g >= 0);
  for (const s of ['rememberAsked(', 'ask?.(candidate.filmId)', 'notify({']) {
    assert.ok(prompt.indexOf(s) > g, `${s} est dans la fonction passée à gate`);
  }
  assert.ok(prompt.indexOf('candidate') < g, 'le candidat est choisi avant la porte');
  assert.match(view, /const gate = useHandsGate\(\{ deviceHasFilm: deviceHasReturnFilm\(retourData, isPc\), onNotice: setNotice \}\)/);
  const useKR = view.slice(view.indexOf('useKioskReturn({'), view.indexOf('useKioskReturn({') + 400);
  assert.match(useKR, /gate/);
  const useRP = view.slice(view.indexOf('useReturnPrompt({'), view.indexOf('useReturnPrompt({') + 300);
  assert.match(useRP, /gate/);
});

test('MAINS: un envoi à la fois ; un refus garde le choix ouvert et le dit', () => {
  assert.ok(choice.indexOf('if (sending.current) return') >= 0 && choice.indexOf('if (sending.current) return') < choice.indexOf('await setHandTone('), 'garde avant l\'envoi');
  assert.match(choice, /aria-busy=/);
  assert.ok(choice.includes("L'enregistrement n'a pas abouti. Réessayez."));
  assert.match(choice, /role="alert"/);
  assert.match(choice, /if \(ok\)[^;]*onChosen\(\)|if \(!ok\)/);
  assert.ok(!/disabled/.test(choice), 'aucun disabled');
  assert.ok(!/disabled/.test(gate));
});

test('MAINS: six boutons, chacun nommé par handToneLabel, image par handToneImage', () => {
  assert.match(choice, /HAND_TONES\.map/);
  assert.match(choice, /aria-label=\{handToneLabel\(/);
  assert.match(choice, /handToneImage\(/);
  assert.match(choice, /aria-pressed=/);
});

test('MAINS: « Mes mains » dans Mon compte : la ligne, sa valeur, la liste et son Retour', () => {
  assert.match(account, /handsOpen: boolean;/);
  assert.match(account, /onHandsOpen: \(open: boolean\) => void;/);
  assert.ok(account.includes('Mes mains'));
  assert.ok(account.includes('À choisir'));
  assert.ok(account.includes('`Teinte ${handTone}`'));
  assert.ok(account.includes('<KioskHandsChoice'));
  assert.ok(account.indexOf('Version préférée</span>') < account.indexOf('<span>Mes mains</span>'), 'sous « Version préférée »');
  assert.match(view, /handsOpen: accountOpen && handsOpen/);
  assert.match(view, /action === 'close-hands'\) setHandsOpen\(false\)/);
  assert.match(view, /handsOpen=\{handsOpen\}/);
});

test('MAINS: le « Rendre » lance le retour du rendu qui connaît la teinte, pas celui où elle manquait', () => {
  // Le message de la question s'ouvre après le choix : son bouton lit `startReturn` à l'appui (ref), sinon `playFilm` de
  // l'ancien rendu (sans film, la teinte étant nulle) rendait la main sans jouer le film.
  assert.match(hooks, /startRef\.current = startReturn/);
  assert.ok(hooks.includes('void startRef.current(filmId)'));
  assert.ok(hooks.includes('void latest.current.startReturn(candidate.filmId)'));
});

test('MAINS: un message refermé pendant l\'envoi ne lance rien après le oui du serveur', () => {
  assert.match(choice, /useEffect\(\(\) => \{\s*alive\.current = true;\s*return \(\) => \{\s*alive\.current = false;/);
  const i = choice.indexOf('await setHandTone(');
  assert.ok(choice.indexOf('if (!alive.current) return;', i) > i, 'la garde suit l\'envoi');
  assert.ok(choice.indexOf('if (!alive.current) return;', i) < choice.indexOf('onChosen();', i), 'et précède onChosen');
});
