-- Users table
CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    recovery_phrase_hash TEXT NOT NULL,
    credits INTEGER DEFAULT 5,
    is_admin BOOLEAN DEFAULT FALSE,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    -- Version préférée, réglée par le visiteur dans « Mon compte » (lib/version-pref.ts) : vf | vo, off | fr | en.
    -- Toutes deux nulles = « Automatique ».
    pref_audio TEXT DEFAULT NULL,
    pref_subtitle TEXT DEFAULT NULL,
    -- Teinte des mains du visiteur, choisie à la borne (lib/hand-tone.ts) : 1 à 6. Nulle = pas encore choisie.
    hand_tone INTEGER DEFAULT NULL
);

-- Films table
CREATE TABLE IF NOT EXISTS films (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tmdb_id INTEGER UNIQUE NOT NULL,
    title TEXT NOT NULL,
    title_original TEXT,
    synopsis TEXT,
    release_year INTEGER,
    poster_url TEXT,
    backdrop_url TEXT,
    genres TEXT,
    directors TEXT,
    actors TEXT,
    runtime INTEGER,
    file_path_vf TEXT,
    file_path_vo TEXT,
    subtitle_path TEXT,
    radarr_vo_id INTEGER,
    radarr_vf_id INTEGER,
    aisle TEXT,
    is_nouveaute BOOLEAN DEFAULT FALSE,
    is_available BOOLEAN DEFAULT FALSE,
    transcode_status TEXT DEFAULT NULL,
    transcode_progress REAL DEFAULT 0,
    transcode_error TEXT DEFAULT NULL,
    file_path_vo_transcoded TEXT DEFAULT NULL,
    file_path_vf_transcoded TEXT DEFAULT NULL,
    -- Media pipeline redesign (2026-08): single Radarr instance + subtitles
    radarr_id INTEGER,
    original_language TEXT,
    media_dir TEXT,
    subtitle_fr_vtt TEXT,
    subtitle_fr_srt TEXT,
    subtitle_en_vtt TEXT,
    subtitle_en_srt TEXT,
    qc_attempts INTEGER DEFAULT 0,
    -- Laissez-passer manuel : ignore le contrôle qualité pour ce film.
    qc_force INTEGER DEFAULT 0,
    sub_genre TEXT DEFAULT NULL,
    stock INTEGER DEFAULT 1,
    duration_sec REAL DEFAULT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    -- Version marquée illisible par `npm run media:check -- --mark` (scripts/media-check.ts) : 1 = elle compte comme
    -- absente partout (fiche, location). 0 = jouable si son fichier transcodé existe.
    vf_unplayable INTEGER DEFAULT 0,
    vo_unplayable INTEGER DEFAULT 0
);

-- Genres table (rayons)
CREATE TABLE IF NOT EXISTS genres (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT UNIQUE NOT NULL,
    slug TEXT UNIQUE NOT NULL,
    tmdb_id INTEGER UNIQUE
);

-- Film-Genre relationship
CREATE TABLE IF NOT EXISTS film_genres (
    film_id INTEGER NOT NULL,
    genre_id INTEGER NOT NULL,
    PRIMARY KEY (film_id, genre_id),
    FOREIGN KEY (film_id) REFERENCES films(id) ON DELETE CASCADE,
    FOREIGN KEY (genre_id) REFERENCES genres(id) ON DELETE CASCADE
);

-- Rentals table
CREATE TABLE IF NOT EXISTS rentals (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    film_id INTEGER NOT NULL,
    symlink_uuid TEXT NOT NULL,
    rented_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    expires_at DATETIME NOT NULL,
    is_active BOOLEAN DEFAULT TRUE,
    watch_progress INTEGER DEFAULT 0,
    watch_position REAL DEFAULT 0,
    watch_completed_at TEXT DEFAULT NULL,
    extension_used INTEGER DEFAULT 0,
    rewind_claimed INTEGER DEFAULT 0,
    suggestion_film_id INTEGER DEFAULT NULL,
    viewing_mode TEXT DEFAULT NULL,
    returned_early INTEGER DEFAULT 0,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (film_id) REFERENCES films(id) ON DELETE CASCADE
);

-- Reviews table
CREATE TABLE IF NOT EXISTS reviews (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    film_id INTEGER NOT NULL,
    content TEXT NOT NULL,
    rating_direction INTEGER NOT NULL CHECK(rating_direction BETWEEN 1 AND 5),
    rating_screenplay INTEGER NOT NULL CHECK(rating_screenplay BETWEEN 1 AND 5),
    rating_acting INTEGER NOT NULL CHECK(rating_acting BETWEEN 1 AND 5),
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (film_id) REFERENCES films(id) ON DELETE CASCADE,
    UNIQUE(user_id, film_id)
);

-- Film requests table (user suggestions)
CREATE TABLE IF NOT EXISTS film_requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    tmdb_id INTEGER NOT NULL,
    title TEXT NOT NULL,
    poster_url TEXT,
    status TEXT DEFAULT 'pending' CHECK(status IN ('pending', 'approved', 'rejected', 'added')),
    admin_note TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    UNIQUE(tmdb_id)
);

-- Weekly bonus tracking
CREATE TABLE IF NOT EXISTS weekly_bonuses (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    credits_awarded INTEGER NOT NULL,
    week_number TEXT NOT NULL,
    claimed_at TEXT DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_weekly_bonuses_user_week ON weekly_bonuses(user_id, week_number);

-- Return requests (user asks renter to return faster)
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
);
CREATE INDEX IF NOT EXISTS idx_return_requests_rental ON return_requests(rental_id);
CREATE INDEX IF NOT EXISTS idx_return_requests_film ON return_requests(film_id);

-- User facts (LLM-memorized facts about users)
CREATE TABLE IF NOT EXISTS user_facts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    fact TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_user_facts_user ON user_facts(user_id);

-- Board notes (sticky notes on cork board)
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
);
CREATE INDEX IF NOT EXISTS idx_board_notes_user ON board_notes(user_id);

-- Indexes for performance
CREATE INDEX IF NOT EXISTS idx_rentals_user ON rentals(user_id);
CREATE INDEX IF NOT EXISTS idx_rentals_film ON rentals(film_id);
CREATE INDEX IF NOT EXISTS idx_rentals_active ON rentals(is_active, expires_at);
CREATE INDEX IF NOT EXISTS idx_rentals_film_active ON rentals(film_id, is_active, expires_at);
CREATE INDEX IF NOT EXISTS idx_rentals_user_active ON rentals(user_id, is_active, expires_at);
CREATE INDEX IF NOT EXISTS idx_rentals_expires ON rentals(expires_at);
-- Admin stats: 14-day window scan on rented_at (recentRentals + topRentedFilms).
CREATE INDEX IF NOT EXISTS idx_rentals_rented_at ON rentals(rented_at);
CREATE INDEX IF NOT EXISTS idx_reviews_film ON reviews(film_id);
CREATE INDEX IF NOT EXISTS idx_films_available ON films(is_available);
CREATE INDEX IF NOT EXISTS idx_films_tmdb ON films(tmdb_id);
CREATE INDEX IF NOT EXISTS idx_film_requests_status ON film_requests(status);
CREATE INDEX IF NOT EXISTS idx_film_requests_tmdb ON film_requests(tmdb_id);

-- Mesures de traitement média : une ligne par passage de processFilm.
-- Les logs Docker (driver journald, plafond 4 Gio, rotation permanente) ne
-- permettent pas d'établir des moyennes après plusieurs jours de transcode.
CREATE TABLE IF NOT EXISTS film_processing_runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    film_id INTEGER NOT NULL,
    started_at TEXT NOT NULL,
    finished_at TEXT,
    outcome TEXT,                    -- done | rejected | error
    -- source
    source_bytes INTEGER,
    source_seconds REAL,
    source_video_codec TEXT,
    source_video_height INTEGER,
    source_video_bitrate INTEGER,
    -- décision de video-plan
    video_action TEXT,               -- copy | encode
    video_reason TEXT,
    -- durées par étape, en secondes
    encode_seconds REAL,
    audio_seconds REAL,
    subs_seconds REAL,
    remux_seconds REAL,
    backup_seconds REAL,
    total_seconds REAL,
    -- sorties
    vo_bytes INTEGER,
    vf_bytes INTEGER,
    sub_langs TEXT,
    error TEXT,
    FOREIGN KEY (film_id) REFERENCES films(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_runs_film ON film_processing_runs(film_id);

-- Mesures de terrain : une ligne par entrée dans la boutique, envoyée par le navigateur
-- (src/utils/perf-beacon.ts → POST /api/perf). Anonyme : ni compte, ni IP, ni identifiant
-- de visiteur. Sert à connaître les temps de chargement réels par appareil et par build.
CREATE TABLE IF NOT EXISTS client_perf_runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    run_key TEXT NOT NULL UNIQUE,    -- clé aléatoire par chargement de page (pas un identifiant de visiteur)
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    build TEXT NOT NULL,
    three TEXT,
    -- Dernier état atteint. La ligne est complétée d'étape en étape pendant que la page vit :
    -- no_entry (devanture vue, pas entré) → abandoned (a cliqué, scène jamais prête) → ready.
    -- warmup_max = prête mais plafond du préchauffage atteint ; no_webgpu = écran d'excuses.
    outcome TEXT NOT NULL,
    automated INTEGER NOT NULL DEFAULT 0,   -- navigator.webdriver : tests pilotés, à écarter
    first_visit INTEGER NOT NULL DEFAULT 0, -- première entrée de ce navigateur avec ce build
    is_mobile INTEGER NOT NULL DEFAULT 0,
    -- jalons, en ms depuis le début de la navigation
    exterior_ms INTEGER,             -- bouton d'entrée présent
    storefront_ms INTEGER,           -- devanture affichée (rideau levé)
    click_ms INTEGER,
    -- durées, en ms
    click_to_ready_ms INTEGER,
    warmup_ms INTEGER,
    precompile_ms INTEGER,
    long_tasks_ms INTEGER,           -- tâches longues entre le clic et « scène prête »
    post_gaps_ms INTEGER,            -- images figées (> 50 ms) cumulées dans les 10 s après
    post_worst_gap_ms INTEGER,
    post_fps REAL,
    pipelines INTEGER,
    posters INTEGER,
    -- matériel
    ua TEXT,
    platform TEXT,
    platform_version TEXT,
    model TEXT,
    gpu_vendor TEXT,
    gpu_arch TEXT,
    gpu_device TEXT,
    gpu_desc TEXT,
    cores INTEGER,
    memory_gb REAL,
    screen_w INTEGER,
    screen_h INTEGER,
    dpr REAL,
    net_type TEXT,
    net_downlink REAL
);
CREATE INDEX IF NOT EXISTS idx_perf_runs_created ON client_perf_runs(created_at);
CREATE INDEX IF NOT EXISTS idx_runs_outcome ON film_processing_runs(outcome);

-- Lectures en échec : une ligne quand un film ne démarre pas pour un visiteur
-- (src/api/index.ts → POST /api/playback-failures → lib/playback-failures.ts). Dit quel film, quelle version,
-- sur l'appareil ou sur la télé, quel genre d'échec, quel navigateur. JAMAIS l'adresse de diffusion de la
-- location ni un chemin de fichier : c'est le secret de la location, la table n'a pas de colonne pour.
CREATE TABLE IF NOT EXISTS playback_failures (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    user_id INTEGER NOT NULL,
    film_id INTEGER NOT NULL,
    audio TEXT NOT NULL,             -- vf | vo
    subtitle TEXT NOT NULL,          -- off | fr | en
    place TEXT NOT NULL,             -- device | tv
    kind TEXT NOT NULL,              -- error | timeout | tv_load
    position_sec REAL,               -- où en était la lecture ; NULL si inconnue
    browser TEXT,                    -- résumé court (briefBrowser), jamais l'en-tête brut
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (film_id) REFERENCES films(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_playback_failures_film ON playback_failures(film_id, created_at);
