'use strict';
/* Persistência SQLite via sql.js: memória + arquivo atômico.
   Use run/all/get parametrizados e transaction() para escritas críticas. */

const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js/dist/sql-wasm.js');
const config = require('./config');
const { normalizeLeadStage } = require('./pipeline');

const SCHEMA = `
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  name          TEXT NOT NULL,
  email         TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'operador',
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
  id                     INTEGER PRIMARY KEY AUTOINCREMENT,
  name                   TEXT NOT NULL,
  company                TEXT NOT NULL,
  email                  TEXT,
  phone                  TEXT,
  city                   TEXT,
  stage                  TEXT NOT NULL DEFAULT 'novo',
  score                  INTEGER NOT NULL DEFAULT 0 CHECK (score BETWEEN 0 AND 100),
  source                 TEXT,
  digital_eval           TEXT,
  needs                  TEXT,
  first_contact_at       TEXT,
  notes                  TEXT,
  estimated_value_cents  INTEGER,
  negotiated_value_cents INTEGER,
  responsible_id         INTEGER REFERENCES users(id),
  next_contact_at        TEXT,
  loss_reason            TEXT,
  service_desired        TEXT,
  stage_entered_at       TEXT,
  stage_original         TEXT,
  client_id              INTEGER REFERENCES clients(id),
  is_demo                INTEGER NOT NULL DEFAULT 0,
  created_at             TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at             TEXT NOT NULL DEFAULT (datetime('now'))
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
  is_demo      INTEGER NOT NULL DEFAULT 0,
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
  lead_id        INTEGER REFERENCES leads(id),
  title          TEXT NOT NULL,
  service        TEXT NOT NULL,
  scope          TEXT,
  deliverables   TEXT,
  estimated_days INTEGER,
  value_cents    INTEGER NOT NULL DEFAULT 0 CHECK (value_cents >= 0),
  terms          TEXT,
  valid_until    TEXT,
  status         TEXT NOT NULL DEFAULT 'rascunho',
  is_demo        INTEGER NOT NULL DEFAULT 0,
  created_at     TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at     TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS calendar_events (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  title           TEXT NOT NULL,
  description     TEXT,
  start_at        TEXT NOT NULL,
  end_at          TEXT NOT NULL,
  all_day         INTEGER NOT NULL DEFAULT 0 CHECK (all_day IN (0,1)),
  responsible_id  INTEGER REFERENCES users(id),
  category        TEXT NOT NULL CHECK (category IN ('comercial','projeto','tarefa','interno')),
  status          TEXT NOT NULL DEFAULT 'agendado' CHECK (status IN ('agendado','confirmado','concluido','cancelado')),
  reminder_at     TEXT,
  lead_id         INTEGER REFERENCES leads(id),
  client_id       INTEGER REFERENCES clients(id),
  project_id      INTEGER REFERENCES projects(id),
  task_id         INTEGER REFERENCES tasks(id),
  proposal_id     INTEGER REFERENCES proposals(id),
  source_type     TEXT,
  source_id       TEXT,
  is_demo         INTEGER NOT NULL DEFAULT 0 CHECK (is_demo IN (0,1)),
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS password_resets (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users(id),
  token_hash TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at    TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_projects_client   ON projects(client_id);
CREATE INDEX IF NOT EXISTS idx_tasks_project     ON tasks(project_id);
CREATE INDEX IF NOT EXISTS idx_tasks_assignee    ON tasks(assignee_id);
CREATE INDEX IF NOT EXISTS idx_finances_client   ON finances(client_id);
CREATE INDEX IF NOT EXISTS idx_finances_project  ON finances(project_id);
CREATE INDEX IF NOT EXISTS idx_finances_status   ON finances(status);
CREATE INDEX IF NOT EXISTS idx_proposals_client  ON proposals(client_id);
CREATE INDEX IF NOT EXISTS idx_calendar_start    ON calendar_events(start_at, end_at);
CREATE INDEX IF NOT EXISTS idx_calendar_responsible ON calendar_events(responsible_id);
CREATE INDEX IF NOT EXISTS idx_calendar_category ON calendar_events(category);
CREATE INDEX IF NOT EXISTS idx_leads_stage       ON leads(stage);
`;

let db = null;
let deferPersist = false;
let transactionDepth = 0;

function setDeferPersist(value) { deferPersist = Boolean(value); }

function tableColumns(table) {
  const result = db.exec(`PRAGMA table_info(${table})`);
  return result[0]?.values.map((row) => row[1]) || [];
}

function ensureColumn(table, column, definition) {
  if (!tableColumns(table).includes(column)) {
    db.run(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

function migrateLeadStages() {
  const rows = all('SELECT id, stage, stage_original, stage_entered_at, created_at, updated_at FROM leads');
  for (const row of rows) {
    const normalized = normalizeLeadStage(row.stage);
    if (normalized && normalized !== row.stage) {
      db.run('UPDATE leads SET stage = ?, stage_original = COALESCE(stage_original, ?) WHERE id = ?',
        [normalized, row.stage, row.id]);
    }
    if (!row.stage_entered_at) {
      db.run('UPDATE leads SET stage_entered_at = COALESCE(updated_at, created_at) WHERE id = ?', [row.id]);
    }
  }
}

async function init() {
  if (db) return db;
  const SQL = await initSqlJs({
    locateFile: (file) => path.join(__dirname, '..', 'node_modules', 'sql.js', 'dist', file),
  });
  db = fs.existsSync(config.dbPath)
    ? new SQL.Database(fs.readFileSync(config.dbPath))
    : new SQL.Database();
  const previousDefer = deferPersist;
  deferPersist = true;
  try {
    db.run(SCHEMA);
    const userCols = tableColumns('users');
    if (!userCols.includes('active')) db.run("ALTER TABLE users ADD COLUMN active INTEGER NOT NULL DEFAULT 1");
    for (const [column, definition] of [
      ['estimated_value_cents', 'INTEGER'],
      ['negotiated_value_cents', 'INTEGER'],
      ['responsible_id', 'INTEGER REFERENCES users(id)'],
      ['next_contact_at', 'TEXT'],
      ['loss_reason', 'TEXT'],
      ['service_desired', 'TEXT'],
      ['stage_entered_at', 'TEXT'],
      ['stage_original', 'TEXT'],
      ['client_id', 'INTEGER REFERENCES clients(id)'],
    ]) ensureColumn('leads', column, definition);
    ensureColumn('proposals', 'lead_id', 'INTEGER REFERENCES leads(id)');
    for (const [column, definition] of [
      ['source_type', 'TEXT'], ['source_id', 'TEXT'],
    ]) ensureColumn('calendar_events', column, definition);
    // Dados de demonstração identificáveis em todos os módulos (migração
    // aditiva; registros anteriores à coluna permanecem is_demo=0 e NUNCA
    // são marcados automaticamente — a remoção segura só apaga is_demo=1).
    for (const table of ['clients', 'leads', 'projects', 'tasks', 'finances', 'proposals', 'users']) {
      ensureColumn(table, 'is_demo', 'INTEGER NOT NULL DEFAULT 0');
    }
    // Índices sobre colunas que podem ter sido adicionadas agora (bancos
    // antigos): criar só depois de ensureColumn, nunca no SCHEMA.
    db.run("CREATE INDEX IF NOT EXISTS idx_proposals_lead ON proposals(lead_id)");
    db.run("CREATE INDEX IF NOT EXISTS idx_leads_responsible ON leads(responsible_id)");
    db.run("CREATE INDEX IF NOT EXISTS idx_leads_next_contact ON leads(next_contact_at)");
    migrateLeadStages();
  } finally {
    deferPersist = previousDefer;
  }
  // A auditoria é criada na mesma inicialização, inclusive para bancos antigos.
  try { require('./audit').ensureSchema(); } catch (err) {
    if (err.code !== 'SQLITE_ERROR' || !/no such table: users/.test(err.message)) throw err;
  }
  persist();
  return db;
}

function persist() {
  if (!db) return;
  fs.mkdirSync(path.dirname(config.dbPath), { recursive: true });
  const tmp = config.dbPath + '.tmp';
  fs.writeFileSync(tmp, Buffer.from(db.export()));
  fs.renameSync(tmp, config.dbPath);
}

function run(sql, params = []) {
  const stmt = db.prepare(sql);
  let result;
  try {
    stmt.bind(params);
    stmt.step();
    const changes = db.getRowsModified();
    const row = db.exec('SELECT last_insert_rowid() AS id')[0]?.values?.[0]?.[0];
    result = { changes, lastInsertRowid: row };
  } finally {
    stmt.free();
  }
  if (!deferPersist) persist();
  return result;
}

function all(sql, params = []) {
  const stmt = db.prepare(sql);
  const rows = [];
  try {
    stmt.bind(params);
    while (stmt.step()) rows.push(stmt.getAsObject());
  } finally {
    stmt.free();
  }
  return rows;
}

function get(sql, params = []) {
  return all(sql, params)[0] || null;
}

/** Transação síncrona: uma falha antes do COMMIT desfaz a operação inteira. */
function transaction(callback) {
  if (transactionDepth > 0) return callback();
  const previousDefer = deferPersist;
  transactionDepth = 1;
  deferPersist = true;
  let committed = false;
  try {
    db.run('BEGIN');
    const result = callback();
    if (result && typeof result.then === 'function') throw new Error('Use apenas callbacks síncronos na transação.');
    db.run('COMMIT');
    committed = true;
    transactionDepth = 0;
    deferPersist = previousDefer;
    persist();
    return result;
  } catch (err) {
    if (!committed) {
      try { db.run('ROLLBACK'); } catch { /* mantém o erro original */ }
    }
    throw err;
  } finally {
    transactionDepth = 0;
    deferPersist = previousDefer;
  }
}

function close() {
  if (db) { db.close(); db = null; }
  transactionDepth = 0;
  deferPersist = false;
}

module.exports = {
  init, run, all, get, persist, close, setDeferPersist, transaction,
  migrateLeadStages, ensureColumn,
};
