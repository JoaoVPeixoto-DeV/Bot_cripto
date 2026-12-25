'use strict';
/* Financeiro em centavos, com filters e auditoria das movimentações. */

const express = require('express');
const db = require('../db');
const { validateBody, schemas } = require('../validation');
const { mutate } = require('../audit-helper');
const audit = require('../audit');

const router = express.Router();
const LIST_SQL = `
  SELECT f.*, c.company AS client_company, p.name AS project_name
  FROM finances f LEFT JOIN clients c ON c.id = f.client_id
  LEFT JOIN projects p ON p.id = f.project_id`;
const entity = (row) => ({ id: row.id, entity_type: 'finance', name: row.description });
const get = (id) => db.get(`${LIST_SQL} WHERE f.id = ?`, [id]);

function assertRefs(data) {
  if (data.client_id && !db.get('SELECT id FROM clients WHERE id = ?', [data.client_id])) return { field: 'client_id', message: 'Cliente associado não existe.' };
  if (data.project_id && !db.get('SELECT id FROM projects WHERE id = ?', [data.project_id])) return { field: 'project_id', message: 'Projeto associado não existe.' };
  if (data.type && data.status && data.type === 'receita' && !['pendente', 'recebido', 'cancelado'].includes(data.status)) return { field: 'status', message: 'Status inválido para receita.' };
  if (data.type && data.status && data.type === 'despesa' && !['pendente', 'pago', 'cancelado'].includes(data.status)) return { field: 'status', message: 'Status inválido para despesa.' };
  return null;
}

router.get('/', (req, res) => {
  const { type, status, category, from, to } = req.query; let sql = LIST_SQL; const params = []; const conds = [];
  if (type && ['receita', 'despesa'].includes(type)) { conds.push('f.type = ?'); params.push(type); }
  if (status && ['pendente', 'recebido', 'pago', 'cancelado'].includes(status)) { conds.push('f.status = ?'); params.push(status); }
  if (category && typeof category === 'string') { conds.push('f.category = ?'); params.push(category); }
  if (from && /^\d{4}-\d{2}-\d{2}$/.test(from)) { conds.push('f.due_date >= ?'); params.push(from); }
  if (to && /^\d{4}-\d{2}-\d{2}$/.test(to)) { conds.push('f.due_date <= ?'); params.push(to); }
  if (conds.length) sql += ' WHERE ' + conds.join(' AND ');
  sql += ' ORDER BY f.due_date IS NULL, f.due_date DESC'; res.json(db.all(sql, params));
});

router.post('/', (req, res) => {
  const data = validateBody(req.body, schemas.finance); const bad = assertRefs(data);
  if (bad) return res.status(422).json({ error: bad.message, fields: { [bad.field]: bad.message } });
  let id;
  mutate(req, {
    module: 'finance', action: 'created', entity: (result) => entity({ id: result.lastInsertRowid, ...data }),
    after: (result) => get(result.lastInsertRowid), summary: `Lançamento ${data.description} criado.`,
  }, () => {
    const result = db.run('INSERT INTO finances (type, category, description, amount_cents, status, due_date, paid_date, client_id, project_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [data.type, data.category, data.description, data.amount_cents, data.status ?? 'pendente', data.due_date ?? null,
       data.paid_date ?? null, data.client_id ?? null, data.project_id ?? null]);
    id = result.lastInsertRowid; return result;
  });
  res.status(201).json(get(id));
});

router.get('/:id', (req, res) => {
  const row = get(parseInt(req.params.id, 10));
  if (!row) return res.status(404).json({ error: 'Movimentação não encontrada.' });
  row.history = audit.list({ entity_type: 'finance', entity_id: String(row.id), limit: 100 }).items;
  res.json(row);
});

router.put('/:id', (req, res) => {
  const id = parseInt(req.params.id, 10); const current = get(id);
  if (!current) return res.status(404).json({ error: 'Movimentação não encontrada.' });
  const data = validateBody(req.body, schemas.finance); const bad = assertRefs(data);
  if (bad) return res.status(422).json({ error: bad.message, fields: { [bad.field]: bad.message } });
  mutate(req, {
    module: 'finance', action: data.status !== current.status ? 'status_changed' : 'updated', entity: entity(current),
    before: current, after: () => get(id), summary: `Lançamento ${data.description} atualizado.`,
  }, () => db.run('UPDATE finances SET type=?, category=?, description=?, amount_cents=?, status=?, due_date=?, paid_date=?, client_id=?, project_id=?, updated_at=? WHERE id=?',
    [data.type, data.category, data.description, data.amount_cents, data.status ?? 'pendente', data.due_date ?? null,
     data.paid_date ?? null, data.client_id ?? null, data.project_id ?? null, new Date().toISOString(), id]));
  res.json(get(id));
});

router.delete('/:id', (req, res) => {
  const id = parseInt(req.params.id, 10); const current = get(id);
  if (!current) return res.status(404).json({ error: 'Movimentação não encontrada.' });
  mutate(req, { module: 'finance', action: 'deleted', entity: entity(current), before: current, summary: `Lançamento #${id} excluído.` },
    () => db.run('DELETE FROM finances WHERE id = ?', [id]));
  res.status(204).end();
});

module.exports = router;
