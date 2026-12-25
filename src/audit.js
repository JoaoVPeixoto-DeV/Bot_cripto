'use strict';
/* Trilhas imutáveis e snapshots não sensíveis. A autoria vem da sessão, nunca do body. */

const crypto = require('crypto');
const db = require('./db');
const { ValidationError } = require('./validation');

const AUDIT_SCHEMA = `
CREATE TABLE IF NOT EXISTS audit_logs (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_user_id   INTEGER,
  actor_name      TEXT NOT NULL,
  actor_role      TEXT NOT NULL,
  action          TEXT NOT NULL,
  module          TEXT NOT NULL,
  entity_type     TEXT NOT NULL,
  entity_id       TEXT,
  entity_label    TEXT,
  summary         TEXT NOT NULL,
  before_json     TEXT,
  after_json      TEXT,
  request_id      TEXT,
  ip_hash         TEXT,
  created_at      TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS audit_immutable (
  marker          INTEGER PRIMARY KEY CHECK (marker = 1)
);
INSERT OR IGNORE INTO audit_immutable(marker) VALUES (1);
CREATE TRIGGER IF NOT EXISTS audit_no_update
BEFORE UPDATE ON audit_logs BEGIN SELECT RAISE(ABORT, 'audit log is immutable'); END;
CREATE TRIGGER IF NOT EXISTS audit_no_delete
BEFORE DELETE ON audit_logs BEGIN SELECT RAISE(ABORT, 'audit log is immutable'); END;
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at, id);
CREATE INDEX IF NOT EXISTS idx_audit_actor   ON audit_logs(actor_user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_audit_module  ON audit_logs(module, created_at);
CREATE INDEX IF NOT EXISTS idx_audit_action  ON audit_logs(action, created_at);
`;

const SAFE_ACTION = /^[a-z][a-z0-9_]{0,63}$/;
const MODULES = ['leads', 'clients', 'pipeline', 'projects', 'tasks', 'proposals', 'finance', 'calendar', 'users', 'settings', 'auth'];
const MAX_JSON_BYTES = 32 * 1024;

function ensureSchema() { db.run(AUDIT_SCHEMA); }

function scrub(value, key = '', depth = 0) {
  if (depth > 5) return '[profundidade excedida]';
  if (value === undefined) return undefined;
  if (typeof key === 'string' && /(password|passwd|token|secret|session|cookie|authorization|credential)/i.test(key)) return '[oculto]';
  if (value == null || typeof value === 'boolean' || typeof value === 'number') return value;
  if (typeof value === 'string') return value.length > 2000 ? value.slice(0, 2000) + '…' : value;
  if (Array.isArray(value)) return value.slice(0, 100).map((item) => scrub(item, '', depth + 1));
  if (typeof value === 'object') {
    const clean = {};
    for (const [k, v] of Object.entries(value).slice(0, 100)) {
      const safe = scrub(v, k, depth + 1);
      if (safe !== undefined) clean[k] = safe;
    }
    return clean;
  }
  return String(value);
}

function snapshot(row) {
  if (!row || typeof row !== 'object') return null;
  const clean = scrub(row);
  try {
    const encoded = JSON.stringify(clean);
    return Buffer.byteLength(encoded) <= MAX_JSON_BYTES ? encoded : JSON.stringify({ truncated: true, fields: Object.keys(clean) });
  } catch { return null; }
}

function normalizeEntity(entity) {
  if (typeof entity === 'string') return { entity_type: entity, entity_id: null, entity_label: null };
  const id = entity?.id == null ? null : String(entity.id);
  const label = entity?.name || entity?.title || entity?.company || entity?.email || entity?.label || null;
  return { entity_type: entity?.entity_type || entity?.type || null, entity_id: id, entity_label: label == null ? null : String(label).slice(0, 200) };
}

/**
 * Grava no mesmo bloco de db.transaction(). A falha em auditou impede a escrita de domínio.
 * Não aceite actor de um payload público: use req.user do middleware autentica.
 */
function record(req, action, module, entity, { before = null, after = null, summary = '' } = {}) {
  const actor = req?.user;
  if (!actor || !Number.isInteger(actor.id)) throw new Error('Autoria do audit log indisponível.');
  if (actor.id !== req.user.id) throw new Error('Autor de auditoria inválido.');
  if (!SAFE_ACTION.test(action) || !MODULES.includes(module)) throw new Error('Ação ou módulo de auditoria inválido.');
  const target = normalizeEntity(entity);
  if (!target.entity_type || !/^[a-z][a-z0-9_]{0,63}$/i.test(target.entity_type)) throw new Error('Entidade de auditoria inválida.');
  const created = new Date().toISOString();
  const beforeJson = snapshot(before);
  const afterJson = snapshot(after);
  const requestId = req?.requestId ? String(req.requestId).slice(0, 100) : null;
  const ipHash = req?.ip ? crypto.createHash('sha256').update(String(req.ip)).digest('hex') : null;
  const result = db.run(`INSERT INTO audit_logs
    (actor_user_id, actor_name, actor_role, action, module, entity_type, entity_id, entity_label,
     summary, before_json, after_json, request_id, ip_hash, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [
    actor.id, String(actor.name).slice(0, 160), String(actor.role).slice(0, 40), action, module,
    target.entity_type, target.entity_id, target.entity_label, String(summary || '').slice(0, 500),
    beforeJson, afterJson, requestId, ipHash, created,
  ]);
  return result.lastInsertRowid;
}

function mapRow(row) {
  let before = null; let after = null;
  try { before = row.before_json ? JSON.parse(row.before_json) : null; } catch { before = null; }
  try { after = row.after_json ? JSON.parse(row.after_json) : null; } catch { after = null; }
  return {
    id: row.id, actor_user_id: row.actor_user_id, actor_name: row.actor_name, actor_role: row.actor_role,
    action: row.action, module: row.module, entity_type: row.entity_type, entity_id: row.entity_id,
    entity_label: row.entity_label, summary: row.summary, before, after,
    request_id: row.request_id, created_at: row.created_at,
  };
}

function get(id) {
  const row = db.get('SELECT * FROM audit_logs WHERE id = ?', [Number(id)]);
  return row ? mapRow(row) : null;
}

/** Remove snapshots de dados (before/after) de um item para papéis sem
 *  permissão — metadados permanecem; snapshots_hidden sinaliza ao front que
 *  havia conteúdo que não foi exposto. */
function stripSnapshots(item) {
  if (!item) return item;
  const had = item.before !== null || item.after !== null;
  return { ...item, before: null, after: null, snapshots_hidden: had };
}

function meta() {
  const modules = db.all('SELECT DISTINCT module FROM audit_logs ORDER BY module');
  // 'pipeline' é apelido histórico do módulo 'leads' (registros antigos,
  // imutáveis). O filtro canônico 'leads' já cobre os dois; o meta não
  // oferece o apelido para não dividir a UI.
  const hasLeads = modules.some((m) => m.module === 'leads');
  return {
    actors: db.all('SELECT DISTINCT actor_user_id, actor_name, actor_role FROM audit_logs ORDER BY actor_name'),
    modules: hasLeads ? modules.filter((m) => m.module !== 'pipeline') : modules,
    actions: db.all('SELECT DISTINCT action FROM audit_logs ORDER BY action'),
  };
}

/** Converte o limite de período em ISO; erro do cliente vira ValidationError. */
function periodBoundary(value, field, endExclusive = false) {
  if (!value) return undefined;
  let date;
  if (value instanceof Date) date = value;
  else if (/^\d{4}-\d{2}-\d{2}$/.test(value)) date = new Date(`${value}T00:00:00Z`);
  else date = new Date(value);
  if (!date || Number.isNaN(date.getTime())) {
    throw new ValidationError({ [field]: 'Período inválido (use AAAA-MM-DD ou data ISO).' });
  }
  if (endExclusive && /^\d{4}-\d{2}-\d{2}$/.test(String(value))) {
    date.setUTCDate(date.getUTCDate() + 1); // fim de dia exclusivo para datas puras
  }
  return date.toISOString();
}

function list(filters = {}) {
  const where = []; const params = [];
  const add = (condition, value) => { where.push(condition); params.push(value); };
  if (filters.actor_user_id) add('actor_user_id = ?', Number(filters.actor_user_id));
  // 'leads' é canônico: traz também os registros históricos gravados como
  // 'pipeline' (imutáveis; a unificação vale para escritas novas).
  const moduleFilter = filters.module === 'leads' ? ['leads', 'pipeline'] : filters.module;
  if (Array.isArray(moduleFilter)) {
    where.push(`module IN (${moduleFilter.map(() => '?').join(', ')})`);
    params.push(...moduleFilter);
  } else if (moduleFilter) add('module = ?', moduleFilter);
  if (filters.action) add('action = ?', filters.action);
  if (filters.entity_type) add('entity_type = ?', filters.entity_type);
  if (filters.entity_id !== undefined && filters.entity_id !== null && filters.entity_id !== '') add('entity_id = ?', String(filters.entity_id));
  if (filters.q) {
    const q = `%${String(filters.q).replace(/[\\%_]/g, (c) => '\\' + c)}%`;
    where.push("(entity_label LIKE ? ESCAPE '\\' OR summary LIKE ? ESCAPE '\\' OR actor_name LIKE ? ESCAPE '\\')");
    params.push(q, q, q);
  }
  const from = periodBoundary(filters.from, 'from');
  if (from) add('created_at >= ?', from);
  const to = periodBoundary(filters.to, 'to', true);
  if (to) add('created_at < ?', to);
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const limit = Math.min(Math.max(Number(filters.limit) || 50, 1), 200);
  const offset = Math.max(Number(filters.offset) || 0, 0);
  const total = db.get(`SELECT COUNT(*) AS count FROM audit_logs ${whereSql}`, params)?.count || 0;
  const rows = db.all(`SELECT * FROM audit_logs ${whereSql} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`, [...params, limit, offset]);
  let items = rows.map(mapRow);
  // Snapshots de dados (before/after) só saem daqui quando o chamador
  // pede explicitamente (rota com papel autorizado). Padrão: sem snapshots.
  if (!filters.snapshots) items = items.map((i) => ({ ...i, before: null, after: null }));
  return { items, total, limit, offset };
}

module.exports = { ensureSchema, record, list, get, meta, mapRow, stripSnapshots, snapshot, scrub, MODULES };
