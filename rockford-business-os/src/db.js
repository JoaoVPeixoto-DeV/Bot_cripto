'use strict';
/* Camada de persistência (SQLite via sql.js, em memória + arquivo).
   - init(): abre data/rockford.db (ou cria vazio) e aplica o SCHEMA.
   - persist(): grava o arquivo de forma ATÔMICA (escreve .tmp e renomeia),
     chamada após cada escrita — assim os dados sobrevivem a reinícios.
   - run()/all()/get(): consultas PARAMETRIZADAS (valores via ?), o que
     impede SQL injection. Nenhuma outra camada acessa o banco diretamente. */

/**
 * Camada de persistência — SQLite via sql.js (WASM, sem compilação nativa).
 * O banco vive em memória e é gravado no arquivo (atomicamente) a cada escrita.
 * Nenhuma outra camada acessa o banco diretamente: use as helpers abaixo.
 */
const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js/dist/sql-wasm.js');
const config = require('./config');

const SCHEMA = `
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  name          TEXT NOT NULL,
  email         TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'operador',
  -- 1 = acesso liberado; 0 = funcionário desativado (sem apagar o histórico).
  active        INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS clients (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL,
  company    TEXT NOT NULL,
  email      TEXT,
  phone      TEXT,
  city       TEXT,
  status     TEXT NOT NULL DEFAULT 'ativo',
  origin     TEXT NOT NULL DEFAULT 'outro',
  notes      TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS leads (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  name             TEXT NOT NULL,
  company          TEXT NOT NULL,
  email            TEXT,
  phone            TEXT,
  city             TEXT,
  stage            TEXT NOT NULL DEFAULT 'novo',
  score            INTEGER NOT NULL DEFAULT 0 CHECK (score BETWEEN 0 AND 100),
  source           TEXT,
  digital_eval     TEXT,
  needs            TEXT,
  first_contact_at TEXT,
  notes            TEXT,
  created_at       TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at       TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS projects (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  name            TEXT NOT NULL,
  client_id       INTEGER NOT NULL REFERENCES clients(id),
  description     TEXT,
  value_cents     INTEGER NOT NULL DEFAULT 0 CHECK (value_cents >= 0),
  start_date      TEXT,
  due_date        TEXT,
  status          TEXT NOT NULL DEFAULT 'planejamento',
  responsible_id  INTEGER REFERENCES users(id),
  created_at      TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at      TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS tasks (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  title        TEXT NOT NULL,
  description  TEXT,
  project_id   INTEGER REFERENCES projects(id),
  assignee_id  INTEGER REFERENCES users(id),
  priority     TEXT NOT NULL DEFAULT 'media',
  due_date     TEXT,
  status       TEXT NOT NULL DEFAULT 'pendente',
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at   TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS finances (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  type         TEXT NOT NULL,
  category     TEXT NOT NULL,
  description  TEXT NOT NULL,
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  status       TEXT NOT NULL DEFAULT 'pendente',
  due_date     TEXT,
  paid_date    TEXT,
  client_id    INTEGER REFERENCES clients(id),
  project_id   INTEGER REFERENCES projects(id),
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at   TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS proposals (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id      INTEGER NOT NULL REFERENCES clients(id),
  title          TEXT NOT NULL,
  service        TEXT NOT NULL,
  scope          TEXT,
  deliverables   TEXT,
  estimated_days INTEGER,
  value_cents    INTEGER NOT NULL DEFAULT 0 CHECK (value_cents >= 0),
  terms          TEXT,
  valid_until    TEXT,
  status         TEXT NOT NULL DEFAULT 'rascunho',
  created_at     TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at     TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Tokens de redefinição de senha: guardamos apenas o HASH (SHA-256) do
-- token, com validade de 1h e uso único. O token em claro nunca é salvo.
CREATE TABLE IF NOT EXISTS password_resets (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users(id),
  token_hash TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at    TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_projects_client   ON projects(client_id);
CREATE INDEX IF NOT EXISTS idx_tasks_project      ON tasks(project_id);
CREATE INDEX IF NOT EXISTS idx_tasks_assignee     ON tasks(assignee_id);
CREATE INDEX IF NOT EXISTS idx_finances_client    ON finances(client_id);
CREATE INDEX IF NOT EXISTS idx_finances_project   ON finances(project_id);
CREATE INDEX IF NOT EXISTS idx_finances_status    ON finances(status);
CREATE INDEX IF NOT EXISTS idx_proposals_client   ON proposals(client_id);
`;

let db = null;
let deferPersist = false; // o seed usa isso para gravar o arquivo uma única vez

/** Liga/desliga a gravação imediata a cada escrita (usado no seed). */
function setDeferPersist(value) { deferPersist = Boolean(value); }

async function init() {
  if (db) return db;
  const SQL = await initSqlJs({
    locateFile: (file) => path.join(__dirname, '..', 'node_modules', 'sql.js', 'dist', file),
  });
  if (fs.existsSync(config.dbPath)) {
    const data = fs.readFileSync(config.dbPath);
    db = new SQL.Database(data);
  } else {
    db = new SQL.Database();
  }
  db.run(SCHEMA);
  // Migração suave para bancos antigos: adiciona `active` se ainda não existir.
  const userCols = db.exec('PRAGMA table_info(users)')[0]?.values.map((row) => row[1]) || [];
  if (!userCols.includes('active')) {
    db.run('ALTER TABLE users ADD COLUMN active INTEGER NOT NULL DEFAULT 1');
  }
  persist();
  return db;
}

function persist() {
  if (!db) return;
  fs.mkdirSync(path.dirname(config.dbPath), { recursive: true });
  const tmp = config.dbPath + '.tmp';
  fs.writeFileSync(tmp, Buffer.from(db.export()));
  fs.renameSync(tmp, config.dbPath); // escrita atômica
}

/** Executa e grava. Retorna { changes, lastInsertRowid }. */
function run(sql, params = []) {
  const stmt = db.prepare(sql);
  stmt.bind(params);
  stmt.step();
  const changes = db.getRowsModified();
  const row = db.exec('SELECT last_insert_rowid() AS id')[0]?.values?.[0]?.[0];
  stmt.free();
  if (!deferPersist) persist();
  return { changes, lastInsertRowid: row };
}

function all(sql, params = []) {
  const stmt = db.prepare(sql);
  stmt.bind(params);
  const rows = [];
  while (stmt.step()) rows.push(stmt.getAsObject());
  stmt.free();
  return rows;
}

function get(sql, params = []) {
  return all(sql, params)[0] || null;
}

/** Fecha e libera (usado nos testes). */
function close() {
  if (db) { db.close(); db = null; }
}

module.exports = { init, run, all, get, persist, close, setDeferPersist };
