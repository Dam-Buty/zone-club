import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import * as RL from '../../src/components/player/remote/remote-logic.ts';
import * as RS from '../../src/components/player/remote/remote-screens.ts';
import { REWIND_MS } from '../../src/components/kiosk/kiosk-account-logic.ts';

// Tâche 13e (décision de Rusmir du 16/12, spec 2026-12-15-telecommande-retro-design.md, § 7, § 8.2 et § 8 ter) : l'écran
// en grand, la fin du film sur la télécommande (REW rembobine pour un crédit) et l'annonce qui défile par cases.
// Logique pure de src/components/player/remote/remote-screens.ts, et ce que remote-logic.ts y apporte (bigLcdSizes).

const SUIVI = JSON.parse(readFileSync(path.join(process.cwd(), 'public/telecommande/suivi.json'), 'utf8'));
const GLASS = SUIVI.afficheur;
const NB = ' ';
/** La largeur utile de la vitre, en cqh (sans les marges de côté de .lcdFace). */
const USABLE = ((100 - 2 * RL.LCD_LAYOUT.padSideCqw) / 100) * (GLASS.l / GLASS.h) * 100;

// ===== L'écran en grand : bigLcdSizes =====

test('ÉCRAN EN GRAND: une ligne de 28 caractères prend la plus grande taille qui tient dans la largeur', () => {
  const text = RL.lcdText('Réessayer : appuyer sur PLAY');
  assert.equal([...text].length, 28);
  const [size] = RL.bigLcdSizes([{ text, maxCqh: 99 }], GLASS);
  const width = RL.lcdWidthEm(text) * size;
  assert.ok(width <= USABLE, `elle tient : ${width.toFixed(1)} ≤ ${USABLE.toFixed(1)} cqh`);
  assert.ok(width >= 0.95 * USABLE, `sur toute la largeur : ${(width / USABLE * 100).toFixed(0)} %`);
  // Sous son plafond, une ligne courte s'y arrête.
  assert.deepEqual(RL.bigLcdSizes([{ text: 'FIN DU FILM', maxCqh: 23.8 }], GLASS), [23.8]);
  // La ligne la plus longue des écrans du Cast tient aussi, plus petite.
  const longest = RL.lcdText('Téléphone : regarder ici · retour : sortir');
  const [small] = RL.bigLcdSizes([{ text: longest, maxCqh: 16.8 }], GLASS);
  assert.ok(RL.lcdWidthEm(longest) * small <= USABLE && small < 16.8);
});

test('ÉCRAN EN GRAND: trois lignes dont la somme dépasse 56 cqh sont réduites dans la même proportion', () => {
  assert.equal(RL.LCD_BIG_SUM_CQH, 56, '80 × LCD_BIG_SCALE');
  const lines = [
    { text: 'FIN DU FILM', maxCqh: 23.8 },
    { text: RL.lcdText('Rembobiner ? +1 crédit'), maxCqh: 18.2 },
    { text: 'APPUYER SUR REW', maxCqh: 16.8 },
  ];
  // Chacune tiendrait à son plafond (23,8 + 18,2 + 16,8 = 58,8) : l'ensemble ne tiendrait pas en hauteur.
  for (const l of lines) assert.deepEqual(RL.bigLcdSizes([l], GLASS), [l.maxCqh], l.text);
  const sizes = RL.bigLcdSizes(lines, GLASS);
  const sum = sizes.reduce((a, b) => a + b, 0);
  assert.ok(sum <= 56 + 1e-9 && sum >= 55.97, `somme ${sum}`);
  for (const [n, s] of sizes.entries()) {
    const exact = (lines[n].maxCqh * 56) / 58.8;
    assert.ok(s <= exact + 1e-9 && s >= exact - 0.01, `${lines[n].text} : ${s} pour ${exact}`);
  }
  // Sous la somme, rien n'est réduit.
  assert.deepEqual(RL.bigLcdSizes(lines.slice(0, 2), GLASS), [23.8, 18.2]);
});

test('ÉCRAN EN GRAND: la question du § 7 passe par bigLcdSizes sans changer de taille', () => {
  for (const [key, here] of [['retour', 'telephone'], ['telephone', 'telephone'], ['telephone', 'ordinateur'], ['telephone', 'tablette']]) {
    const ask = RL.confirmLcd(key, here);
    const s = RL.askSizes(ask, GLASS);
    assert.deepEqual(RL.bigLcdSizes([{ text: ask.question, maxCqh: 29.4 }, { text: ask.press, maxCqh: 21 }], GLASS), [s.question, s.press], `${key} ${here}`);
  }
  // Les valeurs d'avant (tâche 13e0) : inchangées.
  assert.deepEqual(RL.askSizes(RL.confirmLcd('retour', 'telephone'), GLASS), { question: 29.4, press: 21 });
  assert.deepEqual(RL.askSizes(RL.confirmLcd('telephone', 'telephone'), GLASS), { question: 26.03, press: 20.37 });
});

// ===== Le défilement des annonces (§ 8.2) =====

test('ANNONCE: les constantes de la spec, et six cases dans la vitre de la télécommande', () => {
  assert.deepEqual([RS.ANNOUNCE_CQH, RS.ANNOUNCE_STEP_MS, RS.ANNOUNCE_BLANK_MS], [70, 300, 350]);
  assert.equal(RS.announceCells(GLASS), 6);
  // La fenêtre (6 cases de 0,78 em à 70 cqh) tient dans la largeur utile.
  assert.ok(6 * RL.LCD_CELL_EM * 70 <= USABLE);
  assert.ok(7 * RL.LCD_CELL_EM * 70 > USABLE, 'une septième case ne tiendrait pas');
});

test('ANNONCE: « FIN DU FILM » entre par la droite, un caractère par pas, sort par la gauche, puis le blanc et l\'écran', () => {
  const at = (ms) => RS.announceFrame('FIN DU FILM', ms, 6);
  const step = RS.ANNOUNCE_STEP_MS;
  assert.deepEqual(at(0), { phase: 'scroll', shown: '', padEm: 0 });
  assert.deepEqual(at(299), { phase: 'scroll', shown: '', padEm: 0 });
  assert.deepEqual(at(300), { phase: 'scroll', shown: 'F', padEm: 0 });
  assert.deepEqual(at(6 * step), { phase: 'scroll', shown: 'FIN DU', padEm: 0 });
  assert.deepEqual(at(7 * step), { phase: 'scroll', shown: 'IN DU ', padEm: 0 });
  // Le dernier entré, une case vide de plus à chaque pas, à droite.
  assert.deepEqual(at(12 * step), { phase: 'scroll', shown: ' FILM', padEm: 0.78 });
  assert.equal(at(16 * step).shown, 'M');
  assert.deepEqual(at(17 * step), { phase: 'blank' });
  assert.deepEqual(at(17 * step + 349), { phase: 'blank' });
  assert.deepEqual(at(17 * step + 350), { phase: 'full' });
  assert.deepEqual(at(10 * 60_000), { phase: 'full' });
  // Calé à droite : ce qui est montré et le vide qui le suit remplissent la fenêtre une fois le texte entré.
  for (let k = 6; k < 17; k += 1) {
    const f = at(k * step);
    assert.equal(f.phase, 'scroll');
    assert.ok(Math.abs(RL.lcdWidthEm(f.shown) + f.padEm - 6 * RL.LCD_CELL_EM) < 1e-9, `pas ${k}`);
  }
});

test('ANNONCE: les points de « CONNEXION… » entrent un par pas, et rien ne dépasse jamais la fenêtre', () => {
  const step = RS.ANNOUNCE_STEP_MS;
  const window = 6 * RL.LCD_CELL_EM;
  const glyphs = RL.lcdGlyphs('CONNEXION…');
  assert.equal(glyphs, 'CONNEXION...');
  // Chaque point étroit entre à son pas, et avance de sa propre largeur.
  assert.equal(RS.announceFrame('CONNEXION…', 9 * step, 6).shown, 'NEXION');
  assert.equal(RS.announceFrame('CONNEXION…', 10 * step, 6).shown, 'EXION.');
  assert.equal(RS.announceFrame('CONNEXION…', 11 * step, 6).shown, 'EXION..');
  assert.equal(RS.announceFrame('CONNEXION…', 12 * step, 6).shown, 'XION...');
  for (let ms = 0; ms < (12 + 6) * step; ms += 50) {
    const f = RS.announceFrame('CONNEXION…', ms, 6);
    assert.equal(f.phase, 'scroll', `${ms} ms`);
    assert.ok(RL.lcdWidthEm(f.shown) + f.padEm <= window + 1e-9, `${ms} ms : « ${f.shown} » + ${f.padEm} em`);
    assert.ok(glyphs.includes(f.shown), `${ms} ms : des caractères entiers et contigus`);
  }
  assert.deepEqual(RS.announceFrame('CONNEXION…', 18 * step, 6), { phase: 'blank' });
});

test('ANNONCE: la page ne se réveille qu\'aux pas, au bout du blanc, puis plus jamais', () => {
  const step = RS.ANNOUNCE_STEP_MS;
  assert.equal(RS.announceNextAt('FIN DU FILM', 0, 6), step);
  assert.equal(RS.announceNextAt('FIN DU FILM', 450, 6), 2 * step);
  assert.equal(RS.announceNextAt('FIN DU FILM', 16 * step + 10, 6), 17 * step);
  assert.equal(RS.announceNextAt('FIN DU FILM', 17 * step, 6), 17 * step + 350);
  assert.equal(RS.announceNextAt('FIN DU FILM', 17 * step + 350, 6), null);
  assert.equal(RS.announceNextAt('FIN DU FILM', 10 * 60_000, 6), null);
});

test('ANNONCE: un appui l\'arrête, « moins de mouvement » la saute, seule la première ligne la relance', () => {
  const input = { rewindClaimed: false, duration: 6840, now: 0, deviceName: 'Salon', title: 'Imitation Game' };
  const idle = RS.endView({ kind: 'idle' }, input, null, GLASS);
  assert.equal(idle.kind, 'big');
  assert.equal(idle.first, 'FIN DU FILM');
  const a = RS.announceFor(null, idle.first, 1000, 4);
  assert.deepEqual(a, { first: 'FIN DU FILM', at: 1000, presses: 4 });
  const view = (now, presses, reducedMotion = false) => RS.announceView(a, { now, presses, cells: 6, reducedMotion });
  assert.deepEqual(view(1000 + 300, 4), { phase: 'scroll', shown: 'F', padEm: 0 });
  // Un appui pendant le défilement : l'écran complet, tout de suite.
  assert.deepEqual(view(1000 + 300, 5), { phase: 'full' });
  // « Moins de mouvement » : l'écran complet dès l'arrivée.
  assert.deepEqual(view(1000, 4, true), { phase: 'full' });
  assert.deepEqual(RS.announceView(null, { now: 0, presses: 0, cells: 6, reducedMotion: false }), { phase: 'full' });
  // Page cachée puis revenue : calculé sur le temps écoulé.
  assert.deepEqual(view(1000 + 60_000, 4), { phase: 'full' });
  // La 2ᵉ ligne change (le crédit vient d'être relu) : la même annonce continue.
  const claimed = RS.endView({ kind: 'idle' }, { ...input, rewindClaimed: true }, null, GLASS);
  assert.notDeepEqual(claimed.lines, idle.lines);
  assert.equal(RS.announceFor(a, claimed.first, 2000, 4), a);
  // La 1ʳᵉ change : elle repart, avec les appuis de son arrivée.
  const failed = RS.endView({ kind: 'failed' }, input, null, GLASS);
  assert.deepEqual(RS.announceFor(a, failed.first, 2000, 5), { first: 'REMBOBINAGE RATÉ', at: 2000, presses: 5 });
  // Plus d'écran en grand (le rembobinage, ses trois lignes) : à son retour, il arrive de nouveau.
  assert.equal(RS.announceFor(a, null, 3000, 5), null);
  assert.deepEqual(RS.announceFor(null, 'FIN DU FILM', 4000, 6), { first: 'FIN DU FILM', at: 4000, presses: 6 });
});

// ===== La fin du film : endReduce =====

const press = (key, at) => ({ type: 'press', key, at });
const IDLE = { kind: 'idle' };

test('FIN DU FILM: REW lance le rembobinage, une seule fois ; à l\'échéance, un seul crédit réclamé', () => {
  let r = RS.endReduce(IDLE, press('rew', 1000), false);
  assert.deepEqual(r, { state: { kind: 'running', at: 1000 }, act: null });
  // Un second REW ne relance rien.
  const again = RS.endReduce(r.state, press('rew', 1400), false);
  assert.deepEqual(again.state, { kind: 'running', at: 1000 });
  assert.equal(again.act, 'flash');
  // Avant l'échéance (REWIND_MS, celle de la borne), rien.
  assert.deepEqual(RS.endReduce(r.state, { type: 'tick', at: 1000 + REWIND_MS - 1 }, false), { state: r.state, act: null });
  r = RS.endReduce(r.state, { type: 'tick', at: 1000 + REWIND_MS }, false);
  // Le crédit se demande ; MERCI attendra la réponse (spec § 8 ter, précisée au commit 6203b5e).
  assert.deepEqual(r, { state: { kind: 'claiming' }, act: 'claim' });
  // Une seule fois.
  assert.deepEqual(RS.endReduce(r.state, { type: 'tick', at: 1000 + REWIND_MS + 5000 }, false), { state: r.state, act: null });
  // Vu en retard (page revenue au premier plan cinq minutes après) : le crédit est réclamé, une fois.
  const late = RS.endReduce({ kind: 'running', at: 1000 }, { type: 'tick', at: 1000 + 5 * 60_000 }, false);
  assert.deepEqual(late, { state: { kind: 'claiming' }, act: 'claim' });
  // Un appui venu avant le minuteur, l'échéance passée : le crédit d'abord, l'appui est absorbé.
  assert.deepEqual(RS.endReduce({ kind: 'running', at: 1000 }, press('stop', 1000 + REWIND_MS + 10), false), { state: { kind: 'claiming' }, act: 'claim' });
  assert.equal(REWIND_MS, 60_000);
});

test('FIN DU FILM: STOP arrête le rembobinage sans crédit ; le crédit refusé → raté, REW recommence', () => {
  const running = { kind: 'running', at: 1000 };
  assert.deepEqual(RS.endReduce(running, press('stop', 20_000), false), { state: IDLE, act: null });
  assert.deepEqual(RS.endReduce(IDLE, { type: 'tick', at: 1000 + REWIND_MS }, false), { state: IDLE, act: null }, 'plus rien à réclamer');
  // Le serveur répond : le crédit accordé → MERCI ; refusé, ou réseau en panne → RATÉ.
  assert.deepEqual(RS.endReduce({ kind: 'claiming' }, { type: 'claimed', ok: true }, false), { state: { kind: 'done' }, act: null });
  const failed = RS.endReduce({ kind: 'claiming' }, { type: 'claimed', ok: false }, false);
  assert.deepEqual(failed, { state: { kind: 'failed' }, act: null });
  assert.deepEqual(RS.endReduce(failed.state, press('rew', 90_000), false), { state: { kind: 'running', at: 90_000 }, act: null });
  // Une réponse hors de propos ne change rien.
  for (const s of [IDLE, { kind: 'running', at: 1000 }, { kind: 'done' }, { kind: 'failed' }]) {
    for (const ok of [true, false]) assert.deepEqual(RS.endReduce(s, { type: 'claimed', ok }, false), { state: s, act: null }, `${s.kind} ${ok}`);
  }
});

test('FIN DU FILM: RETOUR sort au premier appui, sauf pendant le rembobinage', () => {
  // En attendant la réponse du crédit aussi : la demande est partie, rien ne se perd.
  for (const [s, claimed] of [[IDLE, false], [IDLE, true], [{ kind: 'done' }, false], [{ kind: 'done' }, true], [{ kind: 'failed' }, false], [{ kind: 'claiming' }, false]]) {
    assert.deepEqual(RS.endReduce(s, press('retour', 5000), claimed), { state: s, act: 'leave' }, `${s.kind} ${claimed}`);
  }
  assert.deepEqual(RS.endReduce({ kind: 'running', at: 1000 }, press('retour', 5000), false), { state: { kind: 'running', at: 1000 }, act: 'ask-leave' });
});

test('FIN DU FILM: pendant le rembobinage, RETOUR pose la question, RETOUR confirme, une autre touche la fait tomber', () => {
  // Le crochet passe `ask-leave` par lcdReduce (le cycle du § 7, 3 000 ms), et toute autre touche par `drop`.
  const running = { kind: 'running', at: 1000 };
  const first = RS.endReduce(running, press('retour', 5000), false);
  assert.equal(first.act, 'ask-leave');
  let lcd = RL.lcdReduce(RL.IDLE_LCD, { type: 'press', key: 'retour', at: 5000 });
  assert.equal(lcd.act, 'ask');
  const asked = RS.endView(running, { rewindClaimed: false, duration: 6840, now: 5000, deviceName: 'Salon', title: 'X' }, { seq: lcd.state.ask.seq }, GLASS);
  assert.deepEqual([asked.kind, asked.question, asked.press], ['ask', `SORTIR SANS LE CRÉDIT${NB}?`, 'RÉAPPUYER SUR RETOUR']);
  // Seconde pression dans le délai : sortir.
  assert.equal(RS.endReduce(first.state, press('retour', 6000), false).act, 'ask-leave');
  assert.equal(RL.lcdReduce(lcd.state, { type: 'press', key: 'retour', at: 6000 }).act, 'confirm');
  // Une autre touche (STOP : l'arrêt ; VF : un clignotement) : la question tombe.
  for (const key of ['stop', 'vf', 'telephone']) {
    const r = RS.endReduce(first.state, press(key, 6000), false);
    assert.notEqual(r.act, 'ask-leave', key);
    const dropped = RL.lcdReduce(lcd.state, { type: 'drop', at: 6000 });
    assert.equal(RL.lcdShown(dropped.state, 6000).ask, null, key);
  }
  // Délai écoulé : la question tombe d'elle-même, l'afficheur revient au rembobinage.
  lcd = RL.lcdReduce(lcd.state, { type: 'tick', at: 5000 + RL.REMOTE_CONFIRM_MS });
  assert.equal(lcd.state.ask, null);
  // Hors du rembobinage, la question ne s'affiche jamais (le crédit tombé pendant qu'elle était posée).
  assert.equal(RS.endView({ kind: 'done' }, { rewindClaimed: true, duration: 6840, now: 0, deviceName: 'Salon', title: 'X' }, { seq: 3 }, GLASS).kind, 'big');
});

test('FIN DU FILM: toute autre touche clignote (jamais un appui perdu sans signe), LIGHT agit comme toujours', () => {
  const states = [IDLE, { kind: 'running', at: 1000 }, { kind: 'claiming' }, { kind: 'done' }, { kind: 'failed' }];
  for (const s of states) {
    for (const key of ['vf', 'vo', 'play', 'vol-plus', 'vol-moins', 'tv', 'telephone', 'mute', 'st-fr', 'st-en', 'taille-st', 'back', 'ff']) {
      assert.deepEqual(RS.endReduce(s, press(key, 2000), false), { state: s, act: 'flash' }, `${s.kind} ${key}`);
    }
    // LIGHT : rien pour la fin du film, le crochet inverse jour et nuit.
    assert.deepEqual(RS.endReduce(s, press('light', 2000), false), { state: s, act: null }, `${s.kind} light`);
  }
  // STOP hors du rembobinage, REW une fois rembobiné : rien à faire, ça se voit.
  assert.equal(RS.endReduce(IDLE, press('stop', 2000), false).act, 'flash');
  assert.equal(RS.endReduce(IDLE, press('rew', 2000), true).act, 'flash', 'déjà rembobiné');
  assert.equal(RS.endReduce({ kind: 'done' }, press('rew', 2000), true).act, 'flash');
  // En attendant la réponse du crédit, la demande ne s'annule plus : STOP et REW clignotent.
  for (const key of ['stop', 'rew']) assert.deepEqual(RS.endReduce({ kind: 'claiming' }, press(key, 2000), false), { state: { kind: 'claiming' }, act: 'flash' }, key);
});

test('FIN DU FILM: « MERCI ! +1 CRÉDIT » seulement une fois le crédit accordé ; en attendant, le rembobinage à 0:00:00', () => {
  const at = 1000;
  const input = { ...INPUT, now: at + REWIND_MS + 2000 };
  // L'échéance : la demande part, l'afficheur garde les trois lignes du rembobinage, compteur tenu à 0:00:00.
  const r = RS.endReduce({ kind: 'running', at }, { type: 'tick', at: at + REWIND_MS }, false);
  assert.deepEqual(r.state, { kind: 'claiming' });
  assert.deepEqual(RS.endLcd(r.state, input), {
    kind: 'lines',
    lines: { top: ['SALON', 'IMITATION GAME'], time: '0:00:00', total: '/1:54:00', bottom: ['◀◀ REMBOBINAGE', '', '+1 CRÉDIT À 0:00:00'] },
  });
  for (const now of [0, at, at + 30_000, at + 10 * REWIND_MS]) assert.equal(RS.endLcd(r.state, { ...INPUT, now }).lines.time, '0:00:00', `${now}`);
  // Ni MERCI, ni la question de RETOUR (elle n'a cours que pendant le rembobinage).
  assert.equal(RS.endView(r.state, input, null, GLASS).kind, 'lines');
  assert.equal(RS.endView(r.state, input, { seq: 4 }, GLASS).kind, 'lines');
  // Plus d'échéance : la minuterie, le compteur et le son s'arrêtent.
  assert.equal(RS.endDeadline(r.state), null);
  assert.equal(RS.endDeadline({ kind: 'running', at }), at + REWIND_MS);
  // Le crédit accordé : MERCI, qui arrive par le défilement (sa première ligne est neuve).
  const done = RS.endReduce(r.state, { type: 'claimed', ok: true }, false);
  const merci = RS.endView(done.state, input, null, GLASS);
  assert.equal(merci.kind, 'big');
  assert.equal(merci.first, `MERCI${NB}! +1 CRÉDIT`);
  assert.deepEqual(RS.announceFor(null, merci.first, 5000, 9), { first: merci.first, at: 5000, presses: 9 });
});

// ===== Ce que dit l'afficheur : endLcd, endView =====

const INPUT = { rewindClaimed: false, duration: 6840, now: 0, deviceName: 'Salon', title: 'Imitation Game' };
const texts = (l) => l.lines.map((x) => x.text);

test('FIN DU FILM: les cinq écrans du tableau du § 8 ter, textes exacts', () => {
  const idle = RS.endLcd(IDLE, INPUT);
  assert.equal(idle.kind, 'big');
  assert.deepEqual(texts(idle), ['FIN DU FILM', `REMBOBINER${NB}? +1 CRÉDIT`, 'APPUYER SUR REW']);
  assert.deepEqual(idle.lines.map((x) => x.blink), [false, false, true], 'la ligne qui nomme la touche clignote');
  assert.deepEqual(idle.lines.map((x) => x.maxCqh), [23.8, 18.2, 16.8], 'plafonds de la maquette (34, 26, 24) × 0,7');

  const running = RS.endLcd({ kind: 'running', at: 1000 }, { ...INPUT, now: 1000 });
  assert.deepEqual(running, {
    kind: 'lines',
    lines: { top: ['SALON', 'IMITATION GAME'], time: '1:54:00', total: '/1:54:00', bottom: ['◀◀ REMBOBINAGE', '', '+1 CRÉDIT À 0:00:00'] },
  });

  const done = RS.endLcd({ kind: 'done' }, INPUT);
  assert.deepEqual(texts(done), [`MERCI${NB}! +1 CRÉDIT`, `SORTIR${NB}: APPUYER SUR RETOUR`]);
  assert.deepEqual(done.lines.map((x) => [x.maxCqh, x.blink]), [[23.8, false], [16.8, true]], '2ᵉ ligne : elle nomme la touche (24 × 0,7)');

  const already = RS.endLcd(IDLE, { ...INPUT, rewindClaimed: true });
  assert.deepEqual(texts(already), ['FIN DU FILM', `SORTIR${NB}: APPUYER SUR RETOUR`]);
  assert.deepEqual(already.lines.map((x) => x.blink), [false, true]);

  const failed = RS.endLcd({ kind: 'failed' }, INPUT);
  assert.deepEqual(texts(failed), ['REMBOBINAGE RATÉ', `RÉESSAYER${NB}: APPUYER SUR REW`]);
  assert.deepEqual(failed.lines.map((x) => [x.maxCqh, x.blink]), [[23.8, false], [16.8, true]]);
  // Le texte des lecteurs d'écran garde les accents (le dessin les perd, pas le texte).
  assert.ok(texts(failed)[0].includes('É'));
});

test('FIN DU FILM: le compteur du rembobinage va de la durée à 0:00:00 en REWIND_MS', () => {
  const at = (now, duration = 6840) => RS.endLcd({ kind: 'running', at: 1000 }, { ...INPUT, duration, now }).lines.time;
  assert.equal(at(1000), '1:54:00');
  assert.equal(at(1000 + REWIND_MS / 2), '0:57:00');
  assert.equal(at(1000 + REWIND_MS - 1), '0:00:00');
  assert.equal(at(1000 + REWIND_MS), '0:00:00');
  assert.equal(at(1000 + 10 * REWIND_MS), '0:00:00');
  // Il ne remonte jamais au-delà de la durée (horloge en arrière) ; durée inconnue : 0:00:00, sans total.
  assert.equal(at(0), '1:54:00');
  const unknown = RS.endLcd({ kind: 'running', at: 1000 }, { ...INPUT, duration: 0, now: 2000 }).lines;
  assert.deepEqual([unknown.time, unknown.total], ['0:00:00', '']);
  // Sans nom de télé : « TV », comme en lecture.
  assert.equal(RS.endLcd({ kind: 'running', at: 1000 }, { ...INPUT, deviceName: null, now: 1000 }).lines.top[0], 'TV');
});

test('FIN DU FILM: chaque écran en grand tient dans la vitre, en largeur et en hauteur', () => {
  const usableH = 100 - RL.LCD_LAYOUT.padTopCqh - RL.LCD_LAYOUT.padBottomCqh;
  for (const [s, claimed] of [[IDLE, false], [IDLE, true], [{ kind: 'done' }, false], [{ kind: 'failed' }, false]]) {
    const v = RS.endView(s, { ...INPUT, rewindClaimed: claimed }, null, GLASS);
    assert.equal(v.kind, 'big');
    assert.equal(v.first, v.lines[0].text);
    const sum = v.lines.reduce((a, l) => a + l.cqh, 0);
    assert.ok(sum <= RL.LCD_BIG_SUM_CQH + 1e-9 && sum <= usableH, `${s.kind} : ${sum} cqh`);
    for (const l of v.lines) assert.ok(RL.lcdWidthEm(l.text) * l.cqh <= USABLE, `${l.text} déborde`);
    // La première ligne est la plus grande.
    assert.ok(v.lines.every((l) => l.cqh <= v.lines[0].cqh), s.kind);
  }
  // Le rembobinage garde les trois lignes ordinaires.
  assert.equal(RS.endView({ kind: 'running', at: 0 }, INPUT, null, GLASS).kind, 'lines');
});

// ===== Tour de correction 1 : la composition des réducteurs à la fin du film, en logique pure (endPress) =====
// Un appui à la fin du film : endReduce décide ; pendant le rembobinage, RETOUR passe par la question de lcdReduce (le
// cycle du § 7) et toute autre touche la fait tomber (`drop`) ; Échap et E y arrivent comme RETOUR (remoteShortcut).

const askOf = (lcd, at) => RL.lcdShown(lcd, at).ask;

test('FIN DU FILM: endPress — RETOUR sort au premier appui hors du rembobinage, la question tombe', () => {
  for (const [end, claimed] of [[IDLE, false], [IDLE, true], [{ kind: 'done' }, false], [{ kind: 'failed' }, false], [{ kind: 'claiming' }, false]]) {
    const r = RS.endPress(end, RL.IDLE_LCD, 'retour', 5000, claimed);
    assert.equal(r.act, 'leave', `${end.kind} ${claimed}`);
    assert.deepEqual(r.end, end);
    assert.equal(askOf(r.lcd, 5000), null, 'aucune question posée');
  }
});

test('FIN DU FILM: endPress — pendant le rembobinage, RETOUR pose la question, RETOUR confirme et sort', () => {
  const running = { kind: 'running', at: 1000 };
  const first = RS.endPress(running, RL.IDLE_LCD, 'retour', 5000, false);
  assert.equal(first.act, null, 'rien ne part encore');
  assert.deepEqual(first.end, running, 'le rembobinage continue');
  assert.deepEqual(askOf(first.lcd, 5000), { key: 'retour', seq: 1 }, 'la question est armée');
  // Dans le délai : sortir.
  const second = RS.endPress(first.end, first.lcd, 'retour', 5000 + RL.REMOTE_CONFIRM_MS - 1, false);
  assert.equal(second.act, 'leave');
  assert.equal(askOf(second.lcd, 5000 + RL.REMOTE_CONFIRM_MS - 1), null);
  // Le délai écoulé : une nouvelle question, pas une sortie.
  const late = RS.endPress(first.end, first.lcd, 'retour', 5000 + RL.REMOTE_CONFIRM_MS, false);
  assert.equal(late.act, null);
  assert.deepEqual(askOf(late.lcd, 5000 + RL.REMOTE_CONFIRM_MS), { key: 'retour', seq: 2 });
});

test('FIN DU FILM: endPress — une autre touche fait tomber la question et agit (STOP, clignotement, LIGHT)', () => {
  const running = { kind: 'running', at: 1000 };
  const asked = RS.endPress(running, RL.IDLE_LCD, 'retour', 5000, false).lcd;
  // STOP : le rembobinage s'arrête sans crédit, la question tombe.
  const stop = RS.endPress(running, asked, 'stop', 5500, false);
  assert.deepEqual([stop.end, stop.act, askOf(stop.lcd, 5500)], [IDLE, null, null]);
  // TÉLÉPHONE n'y pose pas sa propre question : il clignote, et la question tombe.
  const phone = RS.endPress(running, asked, 'telephone', 5500, false);
  assert.deepEqual([phone.end, phone.act, askOf(phone.lcd, 5500)], [running, 'flash', null]);
  for (const key of ['vf', 'play', 'vol-plus', 'rew']) {
    const r = RS.endPress(running, asked, key, 5500, false);
    assert.deepEqual([r.act, askOf(r.lcd, 5500)], ['flash', null], key);
  }
  // LIGHT : jour et nuit comme toujours (le crochet), la question tombe aussi.
  const light = RS.endPress(running, asked, 'light', 5500, false);
  assert.deepEqual([light.end, light.act, askOf(light.lcd, 5500)], [running, 'light', null]);
  // Sans question, rien n'est touché à l'afficheur.
  assert.equal(RS.endPress(IDLE, RL.IDLE_LCD, 'vf', 10, false).lcd, RL.IDLE_LCD);
});

test('FIN DU FILM: endPress — REW lance le rembobinage, et un appui en retard sur l\'échéance demande d\'abord le crédit', () => {
  const rew = RS.endPress(IDLE, RL.IDLE_LCD, 'rew', 2000, false);
  assert.deepEqual([rew.end, rew.act], [{ kind: 'running', at: 2000 }, null]);
  const late = RS.endPress({ kind: 'running', at: 1000 }, RL.IDLE_LCD, 'retour', 1000 + REWIND_MS + 5, false);
  assert.deepEqual([late.end, late.act], [{ kind: 'claiming' }, 'claim']);
  assert.equal(askOf(late.lcd, 1000 + REWIND_MS + 5), null, 'la demande partie, RETOUR ne pose plus de question');
});
