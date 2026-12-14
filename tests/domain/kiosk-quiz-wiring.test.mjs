// Le Hess Quizz dans la borne : câblage du crochet et des deux écrans (lecture du source).
// Spec docs/superpowers/specs/2026-12-11-borne-quiz-credits-design.md, §§ 5.2, 7.4, 7.6 et 8.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readText } from '../helpers/repo.mjs';

const NEW = ['useHessQuiz.ts', 'KioskCreditHelp.tsx', 'KioskQuiz.tsx'].map((f) => `src/components/kiosk/${f}`);

test('QUIZ BORNE: aucun bouton éteint', () => {
  for (const p of NEW) assert.doesNotMatch(readText(p), /\bdisabled\b/);
});

test('QUIZ BORNE: l\'état se vide au changement de compte', () => {
  const src = readText(NEW[0]);
  // L'identifiant du compte, lu dans le store…
  const id = src.match(/const (\w+) = useStore\(\(\s*\w+\s*\) => \w+\.authUser\?\.id\)/);
  assert.ok(id, 'le crochet lit authUser?.id dans le store');
  // … est la seule dépendance d'un effet qui vide l'état : on remonte de sa liste de dépendances à son useEffect.
  const deps = src.indexOf(`}, [${id[1]}]);`);
  assert.ok(deps > 0, `un useEffect dont la dépendance est [${id[1]}]`);
  const start = src.lastIndexOf('useEffect(', deps);
  assert.ok(start >= 0, 'cet effet est un useEffect');
  const body = src.slice(start, deps);
  assert.match(body, /epoch\w*\.current\s*\+=\s*1/, 'les appels en route de l\'ancien compte n\'écriront plus rien');
  for (const reset of ['setStatus(null)', 'setQuestion(null)', 'setResult(null)', 'setDeadlineAtMs(null)', 'setFailed(false)', 'setBusy(false)']) {
    assert.ok(body.includes(reset), `l'effet du changement de compte fait ${reset}`);
  }
});

test('QUIZ BORNE: le compte à rebours part des secondes envoyées', () => {
  const src = readText(NEW[0]);
  assert.match(src, /secondsLeft\s*\*\s*1000/);
  assert.doesNotMatch(src, /deadline_ms/);
});

test('QUIZ BORNE: les textes viennent de la logique testée', () => {
  for (const name of ['QUIZ_NAME', 'STARTER_TEXT', 'answerLine', 'helpQuizLine', 'creditTips'])
    assert.ok(NEW.some((p) => readText(p).includes(name)), name);
});

test('QUIZ BORNE: le solde suit le serveur sans toucher au store', () => {
  const src = readText(NEW[0]);
  // L'écriture du brief, mot pour mot : le solde du compte affiché devient `newBalance`, rien d'autre ne change.
  const write = /useStore\.setState\(\s*\(\s*(\w+)\s*\)\s*=>\s*\(?\s*\1\.authUser\s*\?\s*\{\s*authUser:\s*\{\s*\.\.\.\1\.authUser,\s*credits:\s*((?:\w+\.)?newBalance)\s*\}\s*\}\s*:\s*\{\}\s*\)?\s*\)/;
  const found = src.match(write);
  assert.ok(found, 'useStore.setState((s) => s.authUser ? { authUser: { ...s.authUser, credits: newBalance } } : {})');
  // Et c'est bien le solde rendu par le serveur qui y arrive : écrit sur place (`credits: answered.newBalance`), ou
  // passé à la fonction qui porte l'écriture, après une réponse comme après le coup de pouce.
  if (found[2].includes('.')) return;
  const before = src.slice(0, found.index);
  const helper = [...before.matchAll(/function (\w+)\(\s*newBalance\b/g)].pop();
  assert.ok(helper, 'l\'écriture vit dans une fonction qui reçoit newBalance');
  const calls = src.match(new RegExp(`\\b${helper[1]}\\(\\s*\\w+\\.newBalance\\s*\\)`, 'g')) ?? [];
  assert.ok(calls.length >= 2, `${helper[1]}(<réponse>.newBalance) après une réponse et après le coup de pouce (${calls.length} appel(s))`);
});

test('FICHE: « Crédits insuffisants » ouvre le panneau, plus l\'ancien avis', () => {
  const src = readText('src/components/kiosk/KioskAction.tsx');
  assert.match(src, /onCreditHelp\(\{\s*from: 'fiche'/);
  assert.doesNotMatch(src, /insufficientText\(/);
});

test('VUE: le panneau est branché, fermé par le geste retour', () => {
  const src = readText('src/components/kiosk/KioskView.tsx');
  assert.match(src, /<KioskCreditHelp/);
  assert.match(src, /'close-credit-help'/);
  assert.equal((src.match(/onCreditHelp=\{setCreditHelp\}/g) || []).length >= 2, true);
});

test('COMPTE: la ligne du quiz suit celle du bonus', () => {
  const src = readText('src/components/kiosk/KioskAccount.tsx');
  assert.ok(src.indexOf('<KioskQuizLine') > src.indexOf('data-testid="borne-bonus"'));
  assert.match(readText('src/components/kiosk/KioskQuizLine.tsx'), /accountQuizLine\(/);
});

test('COMPTE: la ligne du quiz montre le résultat de la question périmée (R9)', () => {
  const src = readText('src/components/kiosk/KioskQuizLine.tsx');
  assert.match(src, /expiredLine\(/);
  assert.doesNotMatch(src, /\bdisabled\b/);
});

test('COMPTE: la ligne du quiz se relit au retour du panneau', () => {
  const line = readText('src/components/kiosk/KioskQuizLine.tsx');
  assert.match(line, /\[\s*credits\s*,\s*creditHelpOpen\s*\]/);
  assert.match(readText('src/components/kiosk/KioskView.tsx'), /creditHelpOpen=\{creditHelp !== null\}/);
  assert.match(readText('src/components/kiosk/KioskAccount.tsx'), /<KioskQuizLine[^>]*creditHelpOpen=\{creditHelpOpen\}/);
});

test('QUIZ BORNE: « Fermer » pendant « Un instant… » abandonne la demande en route', () => {
  // Sans cela, la question arrivait hors écran (le crochet reste monté sous le panneau) et sa minuterie répondait
  // « temps écoulé » à la place du visiteur : un essai perdu sans voir ni la question ni son résultat (spec § 7.6).
  const hook = readText(NEW[0]);
  const body = hook.match(/const abandon = useCallback\(\(\): void => \{([\s\S]*?)\n  \}, \[\]\);/);
  assert.ok(body, 'useHessQuiz définit abandon()');
  for (const step of ['epochRef.current += 1', 'lockRef.current = false', 'statusRef.current = null', 'setBusy(false)']) {
    assert.ok(body[1].includes(step), `abandon() fait ${step}`);
  }
  assert.match(hook, /abandon\(\): void;/, 'abandon() fait partie de ce que rend le crochet');
  assert.match(hook, /return \{[^}]*\babandon\b[^}]*\};/);
  const panel = readText(NEW[1]);
  const onDone = panel.match(/onDone=\{\(action\) => \{([\s\S]*?)\n        \}\}/);
  assert.ok(onDone, 'le panneau passe onDone à l\'écran du quiz');
  assert.match(onDone[1], /if \(q\.busy && q\.question === null\) q\.abandon\(\);/, '« Fermer » sans question affichée abandonne la demande en route');
});

test('QUIZ BORNE: « Votre réponse n\'est pas partie » seulement pour un choix touché', () => {
  const hook = readText(NEW[0]);
  // Dans la panne de `answer`, la réponse perdue est celle d'un choix touché ; `answer(null)` est l'envoi automatique.
  assert.match(hook, /setFailed\(true\);\s*setLostChoice\(choice !== null\);/);
  assert.match(hook, /lostChoice: boolean;/);
  const screen = readText(NEW[2]);
  assert.match(screen, /quizFailureText\(\{ failed, lostChoice \}\)/);
  assert.doesNotMatch(screen, /QUIZ_TEXTS\.reponsePerdue/, 'le choix du texte vit dans la logique testée');
});

test('QUIZ BORNE: le résultat périmé montre sa question au-dessus, partout où il paraît', () => {
  for (const p of [...NEW.slice(1), 'src/components/kiosk/KioskQuizLine.tsx']) {
    const src = readText(p);
    const at = src.indexOf('expiredLine(');
    assert.ok(at > 0, `${p} : expiredLine`);
    const question = src.indexOf('.question}', at);
    const result = src.indexOf('.result}', at);
    assert.ok(question > 0 && result > question, `${p} : la question, puis le résultat`);
  }
});

test('PANNEAU: la ligne du bonus est toujours là, avec son état', () => {
  const panel = readText(NEW[1]);
  assert.match(panel, /bonusLineText\(bonus\)/, 'rien à recevoir : l\'état du bonus (« déjà reçu »), comme dans « Mon compte »');
  assert.doesNotMatch(panel, /\(bonus\.state === 'available' \|\| bonusGot !== null\) &&/, 'plus de ligne cachée quand le bonus n\'attend pas');
});

test('PANNEAU: bonus, coup de pouce et « Jouer » attendent le compte relu', () => {
  // Le compte relu à l'ouverture (fetchMe) écraserait un solde plus récent, reçu par un appui arrivé avant lui.
  const panel = readText(NEW[1]);
  assert.match(panel, /\{accountRead && \(\s*<div className=\{styles\.kBonusLine\} data-testid="borne-aide-bonus"/, 'le bouton du bonus');
  assert.match(panel, /const line = accountRead \? helpQuizLine\(q\.status, hint\) : helpQuizLine\(null, hint\);/, '« Jouer » et le coup de pouce');
  assert.match(panel, /\{accountRead && q\.status === null && !q\.busy && \(/, '« Jouer » quand l\'état n\'a pas pu être lu');
});

// ----- Parties de quatre questions (spec § 14.2 et § 14.3) -----
const QUIZ = NEW[2];
const HELP = NEW[1];
const LINE = 'src/components/kiosk/KioskQuizLine.tsx';

test('QUIZ BORNE: l\'en-tête montre l\'avancement de la partie', () => {
  assert.match(readText(QUIZ), /progressText\(question\.position, question\.of\)/);
});

test('QUIZ BORNE: la fin de partie montre le barème et la prochaine partie', () => {
  const src = readText(QUIZ);
  assert.match(src, /gameResultLine\(result\.done\)/);
  assert.match(src, /nextGameText\(result\.next\.gamesLeftThisWeek\)/);
  assert.match(src, /afterAnswerActions\(\{ done: result\.done !== null, credits, request \}\)/);
  assert.doesNotMatch(src, /questionsLeftText/);
});

test('QUIZ BORNE: « Un film à 1 crédit » jamais sur l\'écran du quiz', () => {
  assert.match(readText(QUIZ), /helpQuizLine\([^)]*cost: null/);
});

test('QUIZ BORNE: le bouton avant une question vient de la logique (Jouer ou Reprendre)', () => {
  assert.match(readText(QUIZ), /\{line\.kind === 'quiz' \? line\.button : QUIZ_TEXTS\.jouer\}/);
});

test('PANNEAU: « Jouer » ou « Reprendre » vient de la logique', () => {
  const src = readText(HELP);
  assert.match(src, /\{line\.button\}/);
  assert.match(src, /const hint = \{ credits, cost: request\.from === 'fiche' \? request\.cost : null \};/);
});

test('PANNEAU: « Fermer » pendant la première lecture ne lance pas de partie', () => {
  const src = readText(HELP);
  // La référence de fermeture est lue dans le .then, avant ask().
  assert.match(src, /\.then\(\(\) => \{\s*if \(startsOnQuiz && !closedRef\.current\) void ask\(\);/);
  // Posée par « Fermer » du panneau, par « Fermer » de l'écran du quiz et au démontage.
  assert.match(src, /const close = \(\) => \{\s*closedRef\.current = true;\s*onClose\(\);/);
  assert.match(src, /onClick=\{close\}/);
  assert.match(src, /onDone=\{\(action\) => \{[\s\S]*?closedRef\.current = true;/);
  assert.match(src, /return \(\) => \{\s*closedRef\.current = true;/);
});

test('COMPTE: la ligne du quiz se relit à chaque solde, pas seulement à zéro', () => {
  const src = readText(LINE);
  assert.doesNotMatch(src, /if \(credits !== 0 \|\| creditHelpOpen\) return/);
  assert.match(src, /if \(creditHelpOpen\) \{[\s\S]*?return;\s*\}/);
});

test('PARTOUT: le résultat d\'une partie soldée à minuit paraît', () => {
  for (const f of [QUIZ, HELP, LINE]) assert.match(readText(f), /finishedLine\(/);
});

// ----- Tour de correction 1 -----
test('COMPTE: les résultats uniques (finished, expired) gardent leur propre état et ne sont pas effacés par une relecture', () => {
  const src = readText(LINE);
  assert.match(src, /const \[oneShot, setOneShot\] = useState/);
  assert.match(src, /finished: s\.finished \?\? prev\.finished/);
  assert.match(src, /expired: s\.expired \?\? prev\.expired/);
  // Le statut précédent reste pendant la relecture : setStatus(null) n'apparaît qu'au changement de compte.
  assert.equal((src.match(/setStatus\(null\)/g) || []).length, 1);
  assert.match(src, /authUser\?\.id/);
});

test('HOOK: une partie soldée qui a payé fait relire le compte', () => {
  const src = readText(NEW[0]);
  assert.match(src, /value\.finished && value\.finished\.credited > 0/);
  assert.match(src, /useStore\.getState\(\)\.fetchMe\(\)/);
});

test('HOOK: ask() ne pose pas de question quand la relecture vient de solder une partie', () => {
  const src = readText(NEW[0]);
  assert.match(src, /if \(known\.value\.finished\) return;/);
});
