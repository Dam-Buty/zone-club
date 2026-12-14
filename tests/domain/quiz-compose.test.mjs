// Le Hess Quizz : composition d'une question (logique pure).
import test from 'node:test';
import assert from 'node:assert/strict';
import * as Q from '../../lib/quiz-compose.ts';

const DJANGO = { id: 1, title: 'Django Unchained', releaseYear: 2012, backdropPath: '/s4c.jpg', directors: ['Quentin Tarantino'],
  actors: [['Jamie Foxx', 'Django Freeman'], ['Christoph Waltz', 'Dr. King Schultz'], ['Leonardo DiCaprio', 'Calvin J. Candie'],
    ['Kerry Washington', 'Broomhilda von Shaft'], ['Samuel L. Jackson', 'Stephen']].map(([name, character]) => ({ name, character })) };
const POOLS = { titles: ['Heat', 'Alien', 'Ran', 'Seven'], directors: ['Michael Mann', 'Ridley Scott', 'Akira Kurosawa', 'David Fincher'] };
const seq = (...v) => { let i = 0; return () => v[i++ % v.length]; };
test('QUIZ: chaque sorte donne quatre choix distincts, la bonne réponse à answerIndex', () => {
  for (const kind of Q.QUIZ_KINDS) for (const r of [seq(0), seq(0.99), seq(0.1, 0.7, 0.3, 0.9, 0.5)]) {
    const q = Q.composeQuestion(DJANGO, kind, POOLS, r, 2026);
    assert.equal(q.kind, kind); assert.equal(q.choices.length, 4);
    assert.equal(new Set(q.choices.map(Q.normalizeChoice)).size, 4);
    assert.ok(q.answerIndex >= 0 && q.answerIndex <= 3);
  }
});
test('QUIZ: les énoncés et les bonnes réponses', () => {
  const r = seq(0.3, 0.6, 0.2);
  const p = Q.composeQuestion(DJANGO, 'personnage', POOLS, r, 2026);
  const [, role] = p.prompt.match(/^Qui joue (.+) \?$/);
  assert.equal(DJANGO.actors.find((a) => a.character === role).name, p.choices[p.answerIndex]);
  const a = Q.composeQuestion(DJANGO, 'acteur', POOLS, r, 2026);
  const [, nom] = a.prompt.match(/^Quel personnage joue (.+) \?$/);
  assert.equal(DJANGO.actors.find((x) => x.name === nom).character, a.choices[a.answerIndex]);
  const i = Q.composeQuestion(DJANGO, 'image', POOLS, r, 2026);
  assert.equal(i.prompt, 'De quel film est cette image ?'); assert.equal(i.choices[i.answerIndex], 'Django Unchained');
  assert.equal(i.imagePath, '/s4c.jpg');
  const d = Q.composeQuestion(DJANGO, 'realisateur', POOLS, r, 2026);
  assert.equal(d.prompt, 'Qui l\'a réalisé ?'); assert.equal(d.choices[d.answerIndex], 'Quentin Tarantino');
  const y = Q.composeQuestion(DJANGO, 'annee', POOLS, r, 2026);
  assert.equal(y.prompt, 'En quelle année est-il sorti ?'); assert.equal(y.choices[y.answerIndex], '2012');
  for (const c of y.choices) assert.ok(Number(c) <= 2026 && Math.abs(Number(c) - 2012) <= 6);
});
test('QUIZ: aucun énoncé ne répète le titre du film', () => {
  for (const kind of Q.QUIZ_KINDS) {
    const q = Q.composeQuestion(DJANGO, kind, POOLS, seq(0.2, 0.7), 2026);
    assert.ok(q && !q.prompt.includes(DJANGO.title), kind);
  }
});
test('QUIZ: avoid écarte un rôle déjà interrogé', () => {
  // Jamie Foxx (Django Freeman) et Christoph Waltz (Dr. King Schultz) : le premier par son nom, le second par son rôle.
  const avoid = ['Jamie Foxx', 'Dr. King Schultz'];
  for (let k = 0; k < 50; k++) {
    const p = Q.composeQuestion(DJANGO, 'personnage', POOLS, seq(k / 50), 2026, avoid);
    assert.ok(p, `personnage ${k}`);
    assert.ok(p.prompt !== 'Qui joue Django Freeman ?' && p.prompt !== 'Qui joue Dr. King Schultz ?', p.prompt);
    const a = Q.composeQuestion(DJANGO, 'acteur', POOLS, seq(k / 50), 2026, avoid);
    assert.ok(a, `acteur ${k}`);
    assert.ok(a.prompt !== 'Quel personnage joue Jamie Foxx ?' && a.prompt !== 'Quel personnage joue Christoph Waltz ?', a.prompt);
  }
  // Avoid couvrant les quatre premiers acteurs : plus de sujet pour les deux sortes ; les autres sortes l'ignorent.
  const quatre = ['Jamie Foxx', 'Christoph Waltz', 'Leonardo DiCaprio', 'Kerry Washington'];
  assert.equal(Q.composeQuestion(DJANGO, 'personnage', POOLS, seq(0.3), 2026, quatre), null);
  assert.equal(Q.composeQuestion(DJANGO, 'acteur', POOLS, seq(0.3), 2026, quatre), null);
  assert.ok(Q.composeQuestion(DJANGO, 'image', POOLS, seq(0.2, 0.7), 2026, quatre));
});
test('QUIZ: pas de question quand les données manquent ou se répètent', () => {
  const trois = { ...DJANGO, actors: DJANGO.actors.slice(0, 3) };
  assert.equal(Q.composeQuestion(trois, 'personnage', POOLS, seq(0), 2026), null);
  assert.equal(Q.composeQuestion(trois, 'acteur', POOLS, seq(0), 2026), null);
  const luiMeme = { ...DJANGO, actors: [['A', 'Lui-même'], ['B', 'Lui-même'], ['C', 'X'], ['D', 'Y']].map(([name, character]) => ({ name, character })) };
  for (let k = 0; k < 20; k++) {
    const q = Q.composeQuestion(luiMeme, 'personnage', POOLS, seq(k / 20, 0.5, 0.25), 2026);
    assert.ok(!q.prompt.includes('Lui-même'));
  }
  assert.equal(Q.composeQuestion(luiMeme, 'acteur', POOLS, seq(0), 2026), null);
  assert.equal(Q.composeQuestion({ ...DJANGO, backdropPath: null }, 'image', POOLS, seq(0), 2026), null);
  assert.equal(Q.composeQuestion(DJANGO, 'image', { ...POOLS, titles: ['Heat', 'django unchained '] }, seq(0), 2026), null);
  assert.equal(Q.composeQuestion({ ...DJANGO, directors: [] }, 'realisateur', POOLS, seq(0), 2026), null);
  assert.equal(Q.composeQuestion(DJANGO, 'realisateur', { ...POOLS, directors: ['Quentin Tarantino', 'Michael Mann'] }, seq(0), 2026), null);
  assert.equal(Q.composeQuestion({ ...DJANGO, releaseYear: null }, 'annee', POOLS, seq(0), 2026), null);
});
test('QUIZ: normalizeChoice et randomCrop', () => {
  assert.equal(Q.normalizeChoice('  Élodie   Bouchez '), Q.normalizeChoice('elodie bouchez'));
  for (const v of [0, 0.5, 0.999]) {
    const c = Q.randomCrop(() => v);
    assert.ok(c.x >= 0 && c.y >= 0 && c.x + c.w <= 1 && c.y + c.h <= 1);
  }
});
// Réglé à l'œil le 13/12/2026 sur vingt images réelles : collé aux bords, le détail tombait sur du vide (ciel, fond blanc,
// porte dans l'ombre) ; en 40 % × 50 %, il laissait deux bandes vides dans le cadre 16:9 de la borne. 45 % × 45 % d'une
// image 16:9 est un détail 16:9, d'un cinquième de l'image, à 10 % au moins de chaque bord.
test('QUIZ: randomCrop garde une marge de 10 % sur chaque bord, au format de l’image', () => {
  for (const v of [0, 0.5, 0.999]) {
    const c = Q.randomCrop(() => v);
    assert.equal(c.w, 0.45); assert.equal(c.h, 0.45);
    assert.ok(c.x >= 0.1 - 1e-9 && c.x + c.w <= 0.9 + 1e-9, `x ${c.x}`);
    assert.ok(c.y >= 0.1 - 1e-9 && c.y + c.h <= 0.9 + 1e-9, `y ${c.y}`);
  }
});
