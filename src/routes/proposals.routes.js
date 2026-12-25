'use strict';
/* Propostas comerciais: CRUD, vínculo opcional com lead e auditoria. */

const express = require('express');
const db = require('../db');
const { validateBody, schemas, escapeLike } = require('../validation');
const { mutate } = require('../audit-helper');
const audit = require('../audit');

const router = express.Router();
const COLS = 'p.*, c.company AS client_company, c.name AS client_name, c.email AS client_email';
const get = (id) => db.get(`SELECT ${COLS} FROM proposals p JOIN clients c ON c.id = p.client_id WHERE p.id = ?`, [id]);
const entity = (row) => ({ id: row.id, entity_type: 'proposal', name: row.title });

function assertRefs(data) {
  if (!db.get('SELECT id FROM clients WHERE id = ?', [data.client_id])) return { field: 'client_id', message: 'Cliente associado não existe.' };
  if (data.lead_id && !db.get('SELECT id FROM leads WHERE id = ?', [data.lead_id])) return { field: 'lead_id', message: 'Lead associado não existe.' };
  return null;
}

router.get('/', (req, res) => {
  const { status, q } = req.query; let sql = `SELECT ${COLS} FROM proposals p JOIN clients c ON c.id = p.client_id`;
  const params = []; const conds = [];
  if (status && ['rascunho', 'enviada', 'aceita', 'recusada'].includes(status)) { conds.push('p.status = ?'); params.push(status); }
  if (q && typeof q === 'string' && q.trim()) {
    conds.push("(LOWER(p.title) LIKE ? ESCAPE '\\' OR LOWER(c.company) LIKE ? ESCAPE '\\')");
    const like = `%${escapeLike(q.trim().toLowerCase())}%`; params.push(like, like);
  }
  if (conds.length) sql += ' WHERE ' + conds.join(' AND ');
  sql += ' ORDER BY p.valid_until IS NULL, p.valid_until ASC'; res.json(db.all(sql, params));
});

router.post('/', (req, res) => {
  const data = validateBody(req.body, schemas.proposal); const bad = assertRefs(data);
  if (bad) return res.status(422).json({ error: bad.message, fields: { [bad.field]: bad.message } });
  let id;
  mutate(req, {
    module: 'proposals', action: 'created', entity: (result) => entity({ id: result.lastInsertRowid, ...data }),
    after: (result) => get(result.lastInsertRowid), summary: `Proposta ${data.title} criada.`,
  }, () => {
    const result = db.run('INSERT INTO proposals (client_id, lead_id, title, service, scope, deliverables, estimated_days, value_cents, terms, valid_until, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [data.client_id, data.lead_id ?? null, data.title, data.service, data.scope ?? null, data.deliverables ?? null,
       data.estimated_days ?? null, data.value_cents, data.terms ?? null, data.valid_until ?? null, data.status ?? 'rascunho']);
    id = result.lastInsertRowid; return result;
  });
  res.status(201).json(get(id));
});

router.get('/:id', (req, res) => {
  const proposal = get(parseInt(req.params.id, 10));
  if (!proposal) return res.status(404).json({ error: 'Proposta não encontrada.' });
  proposal.history = audit.list({ entity_type: 'proposal', entity_id: String(proposal.id), limit: 100 }).items;
  res.json(proposal);
});

router.put('/:id', (req, res) => {
  const id = parseInt(req.params.id, 10); const current = get(id);
  if (!current) return res.status(404).json({ error: 'Proposta não encontrada.' });
  const data = validateBody(req.body, schemas.proposal); const bad = assertRefs(data);
  if (bad) return res.status(422).json({ error: bad.message, fields: { [bad.field]: bad.message } });
  mutate(req, {
    module: 'proposals', action: data.status !== current.status ? 'status_changed' : 'updated', entity: entity(current),
    before: current, after: () => get(id), summary: `Proposta ${data.title} atualizada.`,
  }, () => db.run('UPDATE proposals SET client_id=?, lead_id=?, title=?, service=?, scope=?, deliverables=?, estimated_days=?, value_cents=?, terms=?, valid_until=?, status=?, updated_at=? WHERE id=?',
    [data.client_id, data.lead_id ?? null, data.title, data.service, data.scope ?? null, data.deliverables ?? null,
     data.estimated_days ?? null, data.value_cents, data.terms ?? null, data.valid_until ?? null, data.status ?? 'rascunho', new Date().toISOString(), id]));
  res.json(get(id));
});

router.delete('/:id', (req, res) => {
  const id = parseInt(req.params.id, 10); const current = get(id);
  if (!current) return res.status(404).json({ error: 'Proposta não encontrada.' });
  const linkedCalendar = db.get('SELECT COUNT(*) AS n FROM calendar_events WHERE proposal_id = ?', [id]).n;
  if (linkedCalendar > 0) return res.status(409).json({ error: 'Proposta possui eventos de calendário vinculados.' });
  mutate(req, { module: 'proposals', action: 'deleted', entity: entity(current), before: current, summary: `Proposta #${id} excluída.` },
    () => db.run('DELETE FROM proposals WHERE id = ?', [id]));
  res.status(204).end();
});

module.exports = router;
