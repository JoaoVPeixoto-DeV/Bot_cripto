'use strict';
/* Financeiro: receitas e despesas em CENTAVOS (sem ponto flutuante).
   Regra de status por tipo: receita -> recebido; despesa -> pago.
   Filtros: tipo, status, categoria e período (por due_date/vencimento). */

const express = require('express');
const db = require('../db');
const { validateBody, schemas } = require('../validation');

const router = express.Router();
const LIST_SQL = `
  SELECT f.*, c.company AS client_company, p.name AS project_name
  FROM finances f
  LEFT JOIN clients c ON c.id = f.client_id
  LEFT JOIN projects p ON p.id = f.project_id`;

function assertRefs(data) {
  if (data.client_id && !db.get('SELECT id FROM clients WHERE id = ?', [data.client_id])) {
    return { field: 'client_id', message: 'Cliente associado não existe.' };
  }
  if (data.project_id && !db.get('SELECT id FROM projects WHERE id = ?', [data.project_id])) {
    return { field: 'project_id', message: 'Projeto associado não existe.' };
  }
  if (data.type && data.status && data.type === 'receita' && !['pendente', 'recebido', 'cancelado'].includes(data.status)) {
    return { field: 'status', message: 'Status inválido para receita.' };
  }
  if (data.type && data.status && data.type === 'despesa' && !['pendente', 'pago', 'cancelado'].includes(data.status)) {
    return { field: 'status', message: 'Status inválido para despesa.' };
  }
  return null;
}

router.get('/', (req, res) => {
  const { type, status, category, from, to } = req.query;
  let sql = LIST_SQL;
  const params = [];
  const conds = [];
  if (type && ['receita', 'despesa'].includes(type)) { conds.push('f.type = ?'); params.push(type); }
  if (status && ['pendente', 'recebido', 'pago', 'cancelado'].includes(status)) { conds.push('f.status = ?'); params.push(status); }
  if (category && typeof category === 'string') { conds.push('f.category = ?'); params.push(category); }
  if (from && /^\d{4}-\d{2}-\d{2}$/.test(from)) { conds.push('f.due_date >= ?'); params.push(from); }
  if (to && /^\d{4}-\d{2}-\d{2}$/.test(to)) { conds.push('f.due_date <= ?'); params.push(to); }
  if (conds.length) sql += ' WHERE ' + conds.join(' AND ');
  sql += ' ORDER BY f.due_date IS NULL, f.due_date DESC';
  res.json(db.all(sql, params));
});

router.post('/', (req, res) => {
  const data = validateBody(req.body, schemas.finance);
  const bad = assertRefs(data);
  if (bad) return res.status(422).json({ error: bad.message, fields: { [bad.field]: bad.message } });
  const r = db.run(
    'INSERT INTO finances (type, category, description, amount_cents, status, due_date, paid_date, client_id, project_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [data.type, data.category, data.description, data.amount_cents,
     data.status ?? 'pendente', data.due_date ?? null, data.paid_date ?? null,
     data.client_id ?? null, data.project_id ?? null]);
  res.status(201).json(db.all(LIST_SQL + ' WHERE f.id = ?', [r.lastInsertRowid])[0]);
});

router.put('/:id', (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (!db.get('SELECT id FROM finances WHERE id = ?', [id])) {
    return res.status(404).json({ error: 'Movimentação não encontrada.' });
  }
  const data = validateBody(req.body, schemas.finance);
  const bad = assertRefs(data);
  if (bad) return res.status(422).json({ error: bad.message, fields: { [bad.field]: bad.message } });
  db.run(
    'UPDATE finances SET type = ?, category = ?, description = ?, amount_cents = ?, status = ?, due_date = ?, paid_date = ?, client_id = ?, project_id = ?, updated_at = datetime(\'now\') WHERE id = ?',
    [data.type, data.category, data.description, data.amount_cents,
     data.status ?? 'pendente', data.due_date ?? null, data.paid_date ?? null,
     data.client_id ?? null, data.project_id ?? null, id]);
  res.json(db.all(LIST_SQL + ' WHERE f.id = ?', [id])[0]);
});

router.delete('/:id', (req, res) => {
  const id = parseInt(req.params.id, 10);
  const result = db.run('DELETE FROM finances WHERE id = ?', [id]);
  if (result.changes === 0) return res.status(404).json({ error: 'Movimentação não encontrada.' });
  res.status(204).end();
});

module.exports = router;
