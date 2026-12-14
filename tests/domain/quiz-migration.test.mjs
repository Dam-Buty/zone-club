import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import Database from 'better-sqlite3';

// La mise à niveau des tables du quiz sur une base de la première version (sans parties).
registerHooks({
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context);
    } catch (err) {
      if (!specifier.startsWith('.')) throw err;
      for (const suffix of ['.ts', '/index.ts']) {
        try { return nextResolve(specifier + suffix, context); } catch { /* suivant */ }
      }
      throw err;
    }
  },
});

process.env.DATABASE_PATH = ':memory:';
const { migrateQuizTables } = await import('../../lib/db.ts');

test('MIGRATION: une base de la première version reçoit les parties, deux fois sans casse', () => {
  const base = new Database(':memory:');
  base.pragma('foreign_keys = ON');
  base.exec('CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT)');
  base.exec('CREATE TABLE films (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT)');
  base.exec(`
    CREATE TABLE quiz_questions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      film_id INTEGER NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN ('personnage', 'acteur', 'image', 'realisateur', 'annee')),
      prompt TEXT NOT NULL,
      intro TEXT,
      choices TEXT NOT NULL,
      answer_index INTEGER NOT NULL CHECK (answer_index BETWEEN 0 AND 3),
      image_path TEXT,
      crop TEXT,
      day TEXT NOT NULL,
      asked_at_ms INTEGER NOT NULL,
      deadline_ms INTEGER NOT NULL,
      answered_at_ms INTEGER,
      chosen_index INTEGER,
      outcome TEXT CHECK (outcome IN ('juste', 'faux', 'temps')),
      credited INTEGER NOT NULL DEFAULT 0,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (film_id) REFERENCES films(id) ON DELETE CASCADE
    )
  `);
  base.exec("INSERT INTO users (username) VALUES ('a')");
  base.exec("INSERT INTO films (title) VALUES ('F')");
  base.exec(`INSERT INTO quiz_questions (user_id, film_id, kind, prompt, choices, answer_index, day, asked_at_ms, deadline_ms)
    VALUES (1, 1, 'annee', 'Q ?', '[]', 0, '2026-12-12', 1, 2)`);

  migrateQuizTables(base);
  migrateQuizTables(base);

  const cols = base.prepare('PRAGMA table_info(quiz_questions)').all().map((c) => c.name);
  assert.ok(cols.includes('game_id'));
  assert.ok(cols.includes('position'));
  assert.ok(base.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'quiz_games'").get());
  assert.equal(base.prepare('SELECT outcome FROM quiz_questions WHERE id = 1').get().outcome, 'temps');
});
