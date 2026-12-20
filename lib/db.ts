import Database from "better-sqlite3";
import { readFileSync } from "fs";
import { join } from "path";
import { copiesForFilm } from "../src/utils/rental-rules";

const dbPath = process.env.DATABASE_PATH || "./zone.db";

export const db = new Database(dbPath);

// Enable foreign keys
db.pragma("foreign_keys = ON");

// Initialize schema
const schema = readFileSync(join(process.cwd(), "lib", "schema.sql"), "utf-8");
db.exec(schema);

// Migrate: rename radarr_id to radarr_vo_id/radarr_vf_id if old column exists
try {
  const columns = db.prepare("PRAGMA table_info(films)").all() as {
    name: string;
  }[];
  const hasOldColumn = columns.some((c) => c.name === "radarr_id");
  const hasNewColumn = columns.some((c) => c.name === "radarr_vo_id");
  if (hasOldColumn && !hasNewColumn) {
    db.exec("ALTER TABLE films ADD COLUMN radarr_vo_id INTEGER");
    db.exec("ALTER TABLE films ADD COLUMN radarr_vf_id INTEGER");
    db.exec("UPDATE films SET radarr_vo_id = radarr_id");
  }
} catch {
  // Migration already done or not needed
}

// Migrate: add aisle and is_nouveaute columns
try {
  const columns = db.prepare("PRAGMA table_info(films)").all() as {
    name: string;
  }[];
  if (!columns.some((c) => c.name === "aisle")) {
    db.exec("ALTER TABLE films ADD COLUMN aisle TEXT");
  }
  if (!columns.some((c) => c.name === "is_nouveaute")) {
    db.exec("ALTER TABLE films ADD COLUMN is_nouveaute BOOLEAN DEFAULT FALSE");
  }
  db.exec("CREATE INDEX IF NOT EXISTS idx_films_aisle ON films(aisle)");
  // Admin stats scans rented_at over a 14-day window — index added to keep
  // /api/admin/stats off a full-table scan as the rentals table grows.
  db.exec("CREATE INDEX IF NOT EXISTS idx_rentals_rented_at ON rentals(rented_at)");
} catch {
  // Migration already done or not needed
}

// Migrate: add transcode columns
const transcodeMigrations = [
  "ALTER TABLE films ADD COLUMN transcode_status TEXT DEFAULT NULL",
  "ALTER TABLE films ADD COLUMN transcode_progress REAL DEFAULT 0",
  "ALTER TABLE films ADD COLUMN transcode_error TEXT DEFAULT NULL",
  "ALTER TABLE films ADD COLUMN file_path_vo_transcoded TEXT DEFAULT NULL",
  "ALTER TABLE films ADD COLUMN file_path_vf_transcoded TEXT DEFAULT NULL",
];

for (const sql of transcodeMigrations) {
  try {
    db.exec(sql);
  } catch { /* idempotent: column/index already exists */ }
}

// --- Media pipeline redesign (2026-08) ---
// Single Radarr instance (radarr_id) + subtitle/audio metadata columns.
// radarr_vo_id/radarr_vf_id stay for historical/rollback.
const mediaCols: [string, string][] = [
  ["radarr_id", "INTEGER"],
  ["original_language", "TEXT"],
  ["media_dir", "TEXT"],
  ["subtitle_fr_vtt", "TEXT"],
  ["subtitle_fr_srt", "TEXT"],
  ["subtitle_en_vtt", "TEXT"],
  ["subtitle_en_srt", "TEXT"],
  ["qc_attempts", "INTEGER DEFAULT 0"],
  // Laissez-passer manuel : le contrôle qualité est ignoré pour ce film.
  // Certaines releases n'existent qu'en VO, ou sans sous-titres français, et
  // valent quand même d'être servies. Sans ce drapeau, elles sont rejetées puis
  // blacklistées en boucle jusqu'à épuisement des tentatives, et le film reste
  // introuvable.
  ["qc_force", "INTEGER DEFAULT 0"],
];

for (const [col, type] of mediaCols) {
  try {
    db.exec(`ALTER TABLE films ADD COLUMN ${col} ${type} DEFAULT NULL`);
  } catch { /* idempotent: column/index already exists */ }
}

// Migrate: gamification system (watch tracking, extension, rewind, weekly bonus)
const gamificationMigrations = [
  "ALTER TABLE rentals ADD COLUMN watch_progress INTEGER DEFAULT 0",
  "ALTER TABLE rentals ADD COLUMN watch_completed_at TEXT DEFAULT NULL",
  "ALTER TABLE rentals ADD COLUMN extension_used INTEGER DEFAULT 0",
  "ALTER TABLE rentals ADD COLUMN rewind_claimed INTEGER DEFAULT 0",
  "ALTER TABLE rentals ADD COLUMN suggestion_film_id INTEGER DEFAULT NULL",
  "ALTER TABLE rentals ADD COLUMN viewing_mode TEXT DEFAULT NULL",
  "ALTER TABLE films ADD COLUMN sub_genre TEXT DEFAULT NULL",
];

for (const sql of gamificationMigrations) {
  try {
    db.exec(sql);
  } catch { /* idempotent: column/index already exists */ }
}

// Weekly bonuses table (safe with IF NOT EXISTS)
try {
  db.exec(`
    CREATE TABLE IF NOT EXISTS weekly_bonuses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      credits_awarded INTEGER NOT NULL,
      week_number TEXT NOT NULL,
      claimed_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `);
  db.exec(
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_weekly_bonuses_user_week ON weekly_bonuses(user_id, week_number)",
  );
} catch { /* idempotent: column/index already exists */ }

// Migrate: cinema stream duration cache
try {
  db.exec("ALTER TABLE films ADD COLUMN duration_sec REAL DEFAULT NULL");
} catch { /* idempotent: column/index already exists */ }

// Migrate: multi-copy rental system (stock, returned_early, return_requests)
const multiCopyMigrations = [
  "ALTER TABLE films ADD COLUMN stock INTEGER DEFAULT 2",
  "ALTER TABLE rentals ADD COLUMN returned_early INTEGER DEFAULT 0",
  // « Mon compte » (spec 2026-11-17-borne-mon-compte) : premier lancement (garde de temps des critiques),
  // date de retour, date d'expiration. Nulles pour les locations antérieures.
  "ALTER TABLE rentals ADD COLUMN watch_started_at DATETIME",
  "ALTER TABLE rentals ADD COLUMN returned_at DATETIME",
  "ALTER TABLE rentals ADD COLUMN expired_at DATETIME",
];

for (const sql of multiCopyMigrations) {
  try {
    db.exec(sql);
  } catch { /* idempotent: column/index already exists */ }
}

// Migrate: version préférée du compte (spec 2026-11-19-versions-et-erreurs-de-lecture, § 4.2, lib/version-pref.ts).
// Nulles pour les comptes existants = « Automatique ».
const versionPrefMigrations = [
  "ALTER TABLE users ADD COLUMN pref_audio TEXT DEFAULT NULL",
  "ALTER TABLE users ADD COLUMN pref_subtitle TEXT DEFAULT NULL",
];

for (const sql of versionPrefMigrations) {
  try {
    db.exec(sql);
  } catch { /* idempotent: column/index already exists */ }
}

// Migrate: teinte des mains du visiteur (spec des mains, § 6.4, lib/hand-tone.ts). Nulle pour les comptes existants.
const handToneMigrations = [
  "ALTER TABLE users ADD COLUMN hand_tone INTEGER DEFAULT NULL",
];

for (const sql of handToneMigrations) {
  try {
    db.exec(sql);
  } catch { /* idempotent: column/index already exists */ }
}

// Migrate: versions marquées illisibles par le contrôle des fichiers (spec 2026-11-19-versions-et-erreurs-de-lecture,
// § 6, scripts/media-check.ts --mark). 0 pour les films existants = jouable si le fichier transcodé existe.
const unplayableMigrations = [
  "ALTER TABLE films ADD COLUMN vf_unplayable INTEGER DEFAULT 0",
  "ALTER TABLE films ADD COLUMN vo_unplayable INTEGER DEFAULT 0",
];

for (const sql of unplayableMigrations) {
  try {
    db.exec(sql);
  } catch { /* idempotent: column/index already exists */ }
}

// Exemplaires par film : 2 pour une nouveauté, 1 pour tout autre film (décision de Rusmir du 26/11/2026,
// src/utils/rental-rules.ts). Migration UNIQUE, guidée par PRAGMA user_version : un bloc rejoué à chaque démarrage
// écraserait un stock réglé ensuite à la main dans l'admin.
try {
  const version = db.pragma("user_version", { simple: true }) as number;
  if (version < 1) {
    db.transaction(() => {
      db.prepare("UPDATE films SET stock = ? WHERE is_nouveaute = 1").run(copiesForFilm(true));
      db.prepare("UPDATE films SET stock = ? WHERE is_nouveaute = 0 OR is_nouveaute IS NULL").run(copiesForFilm(false));
      db.pragma("user_version = 1");
    })();
  }
} catch (e) {
  console.error("[db] migration des exemplaires (user_version 1) en échec :", e);
}

/**
 * Plusieurs demandeurs par film commandé (spec 2026-11-30-borne-commandes-reservations, § 5.2, lib/requests.ts).
 * `film_requests` garde une ligne par film ; `film_request_users` liste ses demandeurs, le premier compris. La table
 * est créée à chaque démarrage (base neuve comme ancienne) ; l'inscription des demandes existantes est UNIQUE, guidée
 * par PRAGMA user_version : « prévenu le » est déjà rempli pour les demandes refusées et celles dont le film est
 * disponible, pour qu'aucun ancien demandeur ne reçoive d'avis parasite. Exportée pour être rejouée par les tests sur
 * une base d'avant la livraison 2.
 */
export function migrateFilmRequestUsers(database: Database.Database): void {
  try {
    database.exec(`
      CREATE TABLE IF NOT EXISTS film_request_users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        request_id INTEGER NOT NULL,
        user_id INTEGER NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        notified_at DATETIME,
        FOREIGN KEY (request_id) REFERENCES film_requests(id) ON DELETE CASCADE,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
        UNIQUE(request_id, user_id)
      )
    `);
    database.exec(
      "CREATE INDEX IF NOT EXISTS idx_film_request_users_user ON film_request_users(user_id)",
    );
    const version = database.pragma("user_version", { simple: true }) as number;
    // Seulement après la migration 1 : si elle a échoué, la sauter ici la perdrait pour toujours (elle est rejouée au
    // démarrage suivant, puis celle-ci).
    if (version === 1) {
      database.transaction(() => {
        database.prepare(`
          INSERT OR IGNORE INTO film_request_users (request_id, user_id, created_at, notified_at)
          SELECT r.id, r.user_id, r.created_at,
                 CASE WHEN r.status = 'rejected'
                        OR EXISTS (SELECT 1 FROM films f WHERE f.tmdb_id = r.tmdb_id AND f.is_available = 1
                                   AND (COALESCE(f.file_path_vo_transcoded, '') != '' OR COALESCE(f.file_path_vf_transcoded, '') != ''))
                      THEN r.created_at END
          FROM film_requests r
        `).run();
        database.pragma("user_version = 2");
      })();
    }
  } catch (e) {
    console.error("[db] migration des demandeurs de commandes (user_version 2) en échec :", e);
  }
}

migrateFilmRequestUsers(db);

// Return requests table
try {
  db.exec(`
    CREATE TABLE IF NOT EXISTS return_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      film_id INTEGER NOT NULL,
      requester_id INTEGER NOT NULL,
      rental_id INTEGER NOT NULL,
      message TEXT DEFAULT NULL,
      status TEXT DEFAULT 'pending' CHECK(status IN ('pending', 'acknowledged', 'dismissed')),
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (film_id) REFERENCES films(id) ON DELETE CASCADE,
      FOREIGN KEY (requester_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (rental_id) REFERENCES rentals(id) ON DELETE CASCADE
    )
  `);
  db.exec(
    "CREATE INDEX IF NOT EXISTS idx_return_requests_rental ON return_requests(rental_id)",
  );
  db.exec(
    "CREATE INDEX IF NOT EXISTS idx_return_requests_film ON return_requests(film_id)",
  );
} catch { /* idempotent: column/index already exists */ }

// Migrate: watch_position for resume playback
try {
  db.exec("ALTER TABLE rentals ADD COLUMN watch_position REAL DEFAULT 0");
} catch { /* idempotent: column/index already exists */ }

// Drop obsolete chat_sessions table
try {
  db.exec("DROP TABLE IF EXISTS chat_sessions");
} catch { /* idempotent: column/index already exists */ }

// User facts table (safe with IF NOT EXISTS in schema.sql, but migration for existing DBs)
try {
  db.exec(`
    CREATE TABLE IF NOT EXISTS user_facts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      fact TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `);
  db.exec(
    "CREATE INDEX IF NOT EXISTS idx_user_facts_user ON user_facts(user_id)",
  );
} catch { /* idempotent: column/index already exists */ }

// Board notes table (safe with IF NOT EXISTS in schema.sql, but migration for existing DBs)
try {
  db.exec(`
    CREATE TABLE IF NOT EXISTS board_notes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      content TEXT NOT NULL,
      color TEXT NOT NULL DEFAULT 'yellow' CHECK(color IN ('yellow', 'pink', 'blue', 'green')),
      grid_row INTEGER NOT NULL,
      grid_col INTEGER NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      UNIQUE(grid_row, grid_col)
    )
  `);
  db.exec(
    "CREATE INDEX IF NOT EXISTS idx_board_notes_user ON board_notes(user_id)",
  );
} catch { /* idempotent: column/index already exists */ }

// Cast sessions table (Chromecast tracking)
try {
  db.exec(`
    CREATE TABLE IF NOT EXISTS cast_sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      film_id INTEGER NOT NULL,
      rental_id INTEGER,
      started_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      duration_seconds REAL NOT NULL,
      last_position REAL DEFAULT 0,
      estimated_end_at DATETIME NOT NULL,
      notified INTEGER DEFAULT 0,
      ended INTEGER DEFAULT 0,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (film_id) REFERENCES films(id) ON DELETE CASCADE
    )
  `);
  db.exec(
    "CREATE INDEX IF NOT EXISTS idx_cast_sessions_user ON cast_sessions(user_id)",
  );
} catch { /* idempotent: column/index already exists */ }

// La table push_subscriptions (Web Push) n'est plus créée depuis le 30/11/2026 : aucune notification ne passe par
// les serveurs de Google, d'Apple ou de Mozilla. Une base qui l'a déjà la garde, inutilisée (pas de migration destructive).

// Avis de la borne (commande disponible, refusée, réservation prête…) : montrés une fois, vus sur tous les appareils
try {
  db.exec(`
    CREATE TABLE IF NOT EXISTS notices (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      kind TEXT NOT NULL,
      film_id INTEGER,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      seen_at DATETIME,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (film_id) REFERENCES films(id) ON DELETE SET NULL
    )
  `);
  db.exec(
    "CREATE INDEX IF NOT EXISTS idx_notices_user_seen ON notices(user_id, seen_at)",
  );
} catch { /* idempotent: column/index already exists */ }

// Liste « À voir plus tard » de la borne : un film par compte, du plus récent au plus ancien
try {
  db.exec(`
    CREATE TABLE IF NOT EXISTS watchlist (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      film_id INTEGER NOT NULL,
      added_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (film_id) REFERENCES films(id) ON DELETE CASCADE,
      UNIQUE(user_id, film_id)
    )
  `);
} catch { /* idempotent: column/index already exists */ }

// Réservations d'un film loué (spec 2026-11-30-borne-commandes-reservations, § 8, lib/reservations.ts) : une file par
// film, servie dans l'ordre. Une seule réservation `en-file`/`tenue` par compte et par film, contrôlée par `reserve`
// sous transaction (les lignes finies restent, pour l'historique). `CREATE … IF NOT EXISTS` ne lève rien sur une base
// à jour : une erreur ici est une vraie panne, journalisée comme les migrations des exemplaires et des demandeurs (le
// démarrage continue ; réserver échouera, visiblement).
try {
  db.exec(`
    CREATE TABLE IF NOT EXISTS reservations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      film_id INTEGER NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      state TEXT NOT NULL DEFAULT 'en-file'
        CHECK (state IN ('en-file', 'tenue', 'utilisee', 'tombee', 'annulee')),
      held_until DATETIME,
      notified_at DATETIME,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (film_id) REFERENCES films(id) ON DELETE CASCADE
    )
  `);
  db.exec(
    "CREATE INDEX IF NOT EXISTS idx_reservations_film_state ON reservations(film_id, state)",
  );
} catch (e) {
  console.error("[réservations] table non créée :", e);
}

// Le Hess Quizz et les crédits offerts : `credit_gifts` est le registre du plafond commun de 3 par jour de Paris (quiz et
// Michel) et du coup de pouce unique par compte (index unique partiel) ; `quiz_games` est une partie de 4 questions (une
// seule ouverte par visiteur, index unique partiel) ; `quiz_questions` garde chaque question posée, rattachée à sa
// partie. Toute la mise en place vit dans `migrateQuizTables`, qui ne touche à aucune autre table (essayable sur une
// base nue). Même motif que les réservations : une erreur est journalisée.
export function migrateQuizTables(database: Database.Database): void {
  database.exec(`
    CREATE TABLE IF NOT EXISTS credit_gifts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      source TEXT NOT NULL CHECK (source IN ('quiz', 'michel', 'debutant')),
      amount INTEGER NOT NULL CHECK (amount > 0),
      day TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `);
  database.exec("CREATE INDEX IF NOT EXISTS idx_credit_gifts_user_day ON credit_gifts(user_id, day)");
  database.exec(
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_credit_gifts_debutant ON credit_gifts(user_id) WHERE source = 'debutant'",
  );
  database.exec(`
    CREATE TABLE IF NOT EXISTS quiz_games (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      day TEXT NOT NULL,
      week TEXT NOT NULL,
      started_at_ms INTEGER NOT NULL,
      ended_at_ms INTEGER,
      correct INTEGER,
      reward INTEGER,
      credited INTEGER NOT NULL DEFAULT 0,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `);
  database.exec("CREATE INDEX IF NOT EXISTS idx_quiz_games_user_week ON quiz_games(user_id, week)");
  database.exec(
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_quiz_games_open ON quiz_games(user_id) WHERE ended_at_ms IS NULL",
  );
  database.exec(`
    CREATE TABLE IF NOT EXISTS quiz_questions (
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
      game_id INTEGER REFERENCES quiz_games(id) ON DELETE CASCADE,
      position INTEGER,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (film_id) REFERENCES films(id) ON DELETE CASCADE
    )
  `);
  // Base de la première version (questions isolées) : les deux colonnes de la partie s'ajoutent.
  const columns = (database.prepare("PRAGMA table_info(quiz_questions)").all() as { name: string }[]).map((c) => c.name);
  if (!columns.includes("game_id")) {
    database.exec("ALTER TABLE quiz_questions ADD COLUMN game_id INTEGER REFERENCES quiz_games(id) ON DELETE CASCADE");
  }
  if (!columns.includes("position")) {
    database.exec("ALTER TABLE quiz_questions ADD COLUMN position INTEGER");
  }
  database.exec("CREATE INDEX IF NOT EXISTS idx_quiz_questions_user_day ON quiz_questions(user_id, day)");
  database.exec("CREATE INDEX IF NOT EXISTS idx_quiz_questions_game ON quiz_questions(game_id)");
  database.exec(
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_quiz_questions_open ON quiz_questions(user_id) WHERE outcome IS NULL",
  );
  // Une question ouverte de la première version n'appartient à aucune partie : elle est close, elle ne bloque jamais.
  database.exec("UPDATE quiz_questions SET outcome = 'temps' WHERE outcome IS NULL AND game_id IS NULL");
}

try {
  migrateQuizTables(db);
} catch (e) {
  console.error("[quiz] tables non créées :", e);
}

export default db;
