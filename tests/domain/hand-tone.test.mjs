import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import Database from 'better-sqlite3';
import { readText } from '../helpers/repo.mjs';
import { readHandTone, writeHandTone, parseHandToneBody } from '../../lib/hand-tone.ts';
import { parseHandTone, handToneImage, handToneLabel } from '../../src/utils/hand-tones.ts';

// La teinte des mains du visiteur (spec des mains, § 6.4) : un réglage que le visiteur fait lui-même à la borne, une
// colonne `users.hand_tone` (1 à 6, nulle = pas encore choisie). PATCH /api/me/hands l'écrit, GET /api/me la rend.
// Une valeur illisible en base vaut « pas de teinte », jamais une exception.
const ROOT = process.cwd();

function freshDb() {
  const db = new Database(':memory:');
  db.exec(readFileSync(path.join(ROOT, 'lib/schema.sql'), 'utf-8'));
  const user = (name) => db.prepare("INSERT INTO users (username, password_hash, recovery_phrase_hash) VALUES (?, 'x', 'y')").run(name).lastInsertRowid;
  const column = (id) => db.prepare('SELECT hand_tone FROM users WHERE id = ?').get(id).hand_tone;
  const setColumn = (id, value) => db.prepare('UPDATE users SET hand_tone = ? WHERE id = ?').run(value, id);
  return { db, user, column, setColumn, u: user('visiteur') };
}

test('TEINTE: un compte neuf n\'a pas de teinte (colonne nulle, lue null)', () => {
  const { db, u, column } = freshDb();
  assert.equal(column(u), null);
  assert.equal(readHandTone(db, u), null);
});

test('TEINTE: chacune des six teintes écrites se relit telle quelle', () => {
  const { db, u, column } = freshDb();
  for (const tone of [1, 2, 3, 4, 5, 6]) {
    writeHandTone(db, u, tone);
    assert.equal(column(u), tone, `colonne pour ${tone}`);
    assert.equal(readHandTone(db, u), tone, `relue : ${tone}`);
  }
});

test('TEINTE: écrire la teinte d\'un visiteur ne touche pas celle d\'un autre', () => {
  const { db, u, user, column } = freshDb();
  const other = user('autre');
  writeHandTone(db, other, 5);
  writeHandTone(db, u, 2);
  assert.equal(readHandTone(db, other), 5);
  assert.equal(column(other), 5, 'l\'autre compte garde sa teinte');
  assert.equal(readHandTone(db, u), 2);
});

test('TEINTE: une valeur illisible en base vaut null, sans lever', () => {
  const { db, u, setColumn } = freshDb();
  for (const bad of [0, 7, 2.5, 'x', -1]) {
    setColumn(u, bad);
    let read;
    assert.doesNotThrow(() => { read = readHandTone(db, u); }, String(bad));
    assert.equal(read, null, `${String(bad)} → pas de teinte`);
  }
  assert.equal(readHandTone(db, 9999), null, 'un compte inconnu vaut null aussi');
});

test('TEINTE: le corps du PATCH n\'accepte que { tone } de 1 à 6', () => {
  for (const n of [1, 2, 3, 4, 5, 6]) assert.deepEqual(parseHandToneBody({ tone: n }), { ok: true, tone: n });
  for (const bad of [null, undefined, {}, { tone: null }, { tone: 0 }, { tone: 7 }, { tone: '3' }, { tone: 3.5 }, 'x'])
    assert.deepEqual(parseHandToneBody(bad), { ok: false });
});

test('TEINTE: parseHandTone, handToneImage et handToneLabel', () => {
  for (const n of [1, 2, 3, 4, 5, 6]) assert.equal(parseHandTone(n), n);
  for (const bad of ['3', 0, 7, 2.5, null, undefined, NaN, {}]) assert.equal(parseHandTone(bad), null, String(bad));
  assert.equal(handToneImage(4), '/kiosk/mains/teinte-4.webp');
  assert.equal(handToneLabel(1), 'Teinte 1 sur 6, la plus claire');
  assert.equal(handToneLabel(3), 'Teinte 3 sur 6');
  assert.equal(handToneLabel(6), 'Teinte 6 sur 6, la plus foncée');
});

test('TEINTE: src/utils/hand-tones.ts est pur (aucun import de valeur)', () => {
  const src = readText(path.join(ROOT, 'src/utils/hand-tones.ts'));
  assert.doesNotMatch(src, /^\s*import\s/m, 'aucun import');
});

// ---------- Gardes statiques ----------

test('TEINTE: la route exige une session, refuse un corps inconnu et dit ce qui est enregistré', () => {
  const src = readText(path.join(ROOT, 'app/api/me/hands/route.ts'));
  assert.match(src, /export async function PATCH\(/, 'la route répond à PATCH');
  assert.doesNotMatch(src, /export async function (GET|POST|PUT|DELETE)\b/, 'et à rien d\'autre');
  assert.match(src, /getUserFromSession\(cookieStore\.get\('session'\)\?\.value\)/, 'session lue dans le cookie');
  const order = ['getUserFromSession(', 'status: 401', 'parseHandToneBody(', 'status: 400', 'writeHandTone(db, user.id, ', 'hand_tone:'].map((s) => src.indexOf(s));
  assert.ok(order.every((i) => i > 0), `étapes présentes : ${order}`);
  assert.deepEqual([...order].sort((a, b) => a - b), order, 'session, refus, écriture, réponse');
  assert.match(src, /'Non authentifié'/);
  assert.match(src, /'Teinte inconnue'/);
  assert.match(src, /'Enregistrement impossible'[^)]*status: 500/);
  assert.match(src, /NextResponse\.json\(\{ hand_tone: parsed\.tone \}\)/, '200 { hand_tone }');
  assert.doesNotMatch(src, /console\.log/, 'aucun console.log');
});

test('TEINTE: /api/me rend hand_tone, lue sous try/catch', () => {
  const src = readText(path.join(ROOT, 'app/api/me/route.ts'));
  const read = src.indexOf('readHandTone(db, user.id)');
  assert.ok(read > 0, 'la teinte est lue par readHandTone');
  const guarded = src.slice(src.lastIndexOf('try {', read), src.indexOf('}', src.indexOf('catch', read)) + 1);
  assert.ok(guarded.includes('catch'), 'la lecture est gardée');
  const user = src.slice(src.indexOf('user: {'), src.indexOf('}', src.indexOf('user: {')));
  assert.match(user, /hand_tone: handTone/, 'user.hand_tone');
});

test('TEINTE: la colonne est dans schema.sql et migrée dans db.ts', () => {
  const schema = readText(path.join(ROOT, 'lib/schema.sql'));
  assert.match(schema, /hand_tone INTEGER DEFAULT NULL/, 'colonne du schéma');
  const src = readText(path.join(ROOT, 'lib/db.ts'));
  const alter = 'ALTER TABLE users ADD COLUMN hand_tone INTEGER DEFAULT NULL';
  assert.ok(src.includes(`"${alter}"`), 'ALTER de la migration');
  assert.match(
    src.slice(src.indexOf(alter)),
    /^ALTER TABLE users ADD COLUMN hand_tone INTEGER DEFAULT NULL",?\s*\];\s*for \(const sql of \w+\) \{\s*try \{\s*db\.exec\(sql\);\s*\} catch/,
    'rejoué dans un try / catch idempotent',
  );
  // Une base d'avant la teinte gagne la colonne, nulle ; au démarrage suivant l'ALTER lève et db.ts l'avale.
  const db = new Database(':memory:');
  db.exec(`CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL,
    recovery_phrase_hash TEXT NOT NULL)`);
  const old = db.prepare("INSERT INTO users (username, password_hash, recovery_phrase_hash) VALUES ('ancien', 'x', 'y')").run().lastInsertRowid;
  db.exec(alter);
  assert.equal(readHandTone(db, old), null);
  assert.throws(() => db.exec(alter), /duplicate column/);
});
