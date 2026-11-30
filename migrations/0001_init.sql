-- AC Retro Games v0.3 — esquema inicial do D1 (banco único do projeto)
-- Arquivos binários ficam no R2; aqui ficam apenas metadados e referências (chaves).

PRAGMA foreign_keys = ON;

CREATE TABLE consoles (
  id            TEXT PRIMARY KEY,                -- 'snes' | 'psx' | 'ps2'
  name          TEXT NOT NULL,
  slug          TEXT NOT NULL UNIQUE,
  ejs_core      TEXT,                            -- núcleo EmulatorJS (snes9x, pcsx_rearmed)
  support       TEXT NOT NULL DEFAULT 'planned'
                CHECK (support IN ('supported','experimental','planned')),
  extensions    TEXT NOT NULL DEFAULT '',        -- extensões aceitas, separadas por vírgula
  sort_order    INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE categories (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  name          TEXT NOT NULL,
  slug          TEXT NOT NULL UNIQUE
);

CREATE TABLE games (
  id            TEXT PRIMARY KEY,                -- UUID
  slug          TEXT NOT NULL UNIQUE,
  title         TEXT NOT NULL,
  description   TEXT NOT NULL DEFAULT '',
  console_id    TEXT NOT NULL REFERENCES consoles(id),
  category_id   INTEGER REFERENCES categories(id) ON DELETE SET NULL,
  year          INTEGER CHECK (year IS NULL OR (year BETWEEN 1970 AND 2100)),
  developer     TEXT NOT NULL DEFAULT '',
  cover_key     TEXT,                            -- chave no R2 (covers/...)
  rom_key       TEXT,                            -- chave no R2 (roms/...)
  rom_url       TEXT,                            -- alternativa: URL HTTPS externa autorizada
  rom_filename  TEXT,
  rom_format    TEXT,
  rom_size      INTEGER,
  requires_bios INTEGER NOT NULL DEFAULT 0 CHECK (requires_bios IN (0,1)),
  license_type  TEXT NOT NULL
                CHECK (license_type IN ('homebrew','public_domain','licensed','authorized')),
  license_notes TEXT NOT NULL DEFAULT '',        -- fonte/autorização (link, autor, termos)
  status        TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published')),
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE INDEX idx_games_status_console ON games(status, console_id);
CREATE INDEX idx_games_category ON games(category_id);
CREATE INDEX idx_games_title ON games(title COLLATE NOCASE);

-- Reservado para jogos com vários arquivos (ex.: BIN/CUE multi-faixa).
-- Na v0.3 o caminho recomendado é enviar um único arquivo (.chd, .pbp ou .zip com BIN/CUE).
CREATE TABLE game_assets (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  game_id       TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  kind          TEXT NOT NULL CHECK (kind IN ('rom_part','bios_hint','extra')),
  r2_key        TEXT NOT NULL,
  filename      TEXT NOT NULL,
  size          INTEGER,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- Proteção contra força bruta no login do administrador.
CREATE TABLE login_attempts (
  ip            TEXT NOT NULL,
  attempted_at  INTEGER NOT NULL,                -- epoch segundos
  success       INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_login_attempts_ip_time ON login_attempts(ip, attempted_at);

-- Trilhas de auditoria das ações administrativas.
CREATE TABLE audit_log (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  actor         TEXT NOT NULL,
  action        TEXT NOT NULL,
  target        TEXT,
  details       TEXT,
  ip            TEXT,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- Dados iniciais
INSERT INTO consoles (id, name, slug, ejs_core, support, extensions, sort_order) VALUES
  ('snes', 'Super Nintendo', 'snes', 'snes9x', 'supported', 'sfc,smc,fig,swc,zip,7z', 1),
  ('psx',  'PlayStation',    'ps1',  'pcsx_rearmed', 'experimental', 'chd,pbp,bin,cue,iso,img,zip,7z', 2),
  ('ps2',  'PlayStation 2',  'ps2',  NULL, 'planned', '', 3);

INSERT INTO categories (name, slug) VALUES
  ('Ação', 'acao'), ('Aventura', 'aventura'), ('Plataforma', 'plataforma'),
  ('RPG', 'rpg'), ('Corrida', 'corrida'), ('Esporte', 'esporte'),
  ('Puzzle', 'puzzle'), ('Luta', 'luta'), ('Tiro', 'tiro'), ('Demo técnica', 'demo');
