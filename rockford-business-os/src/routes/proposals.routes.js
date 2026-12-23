'use strict';
/* Propostas comerciais: CRUD com cliente, escopo, entregáveis, prazo,
   valor, condições e validade. A lista/detalhe fazem JOIN com o cliente. */

const express = require('express');
const db = require('../db');
const { validateBody, schemas, escapeLike } = require('../validation');

const router = express.Router();
const COLS = 'p.*, c.company AS client_company, c.name AS client_name, c.email AS client_email';

router.get('/', (req, res) => {
  const { status, q } = req.query;
  let sql = `SELECT ${COLS} FROM proposals p JOIN clients c ON c.id = p.client_id`;
  const params = [];
  const conds = [];
  if (status && ['rascunho', 'enviada', 'aceita', 'recusada'].includes(status)) {
    conds.push('p.status = ?'); params.push(status);
  }
  if (q && typeof q === 'string' && q.trim()) {
    conds.push("(LOWER(p.title) LIKE ? ESCAPE '\\' OR LOWER(c.company) LIKE ? ESCAPE '\\')");
    const like = `%${escapeLike(q.trim().toLowerCase())}%`; params.push(like, like);
  }
  if (conds.length) sql += ' WHERE ' + conds.join(' AND ');
  sql += ' ORDER BY p.valid_until IS NULL, p.valid_until ASC';
  res.json(db.all(sql, params));
});

router.post('/', (req, res) => {
  const data = validateBody(req.body, schemas.proposal);
  if (!db.get('SELECT id FROM clients WHERE id = ?', [data.client_id])) {
    return res.status(422).json({ error: 'Cliente associado não existe.', fields: { client_id: 'Cliente associado não existe.' } });
  }
  const r = db.run(
    'INSERT INTO proposals (client_id, title, service, scope, deliverables, estimated_days, value_cents, terms, valid_until, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [data.client_id, data.title, data.service, data.scope ?? null, data.deliverables ?? null,
     data.estimated_days ?? null, data.value_cents, data.terms ?? null, data.valid_until ?? null,
     data.status ?? 'rascunho']);
  res.status(201).json(db.all(`SELECT ${COLS} FROM proposals p JOIN clients c ON c.id = p.client_id WHERE p.id = ?`, [r.lastInsertRowid])[0]);
});

router.get('/:id', (req, res) => {
  const p = db.all(`SELECT ${COLS} FROM proposals p JOIN clients c ON c.id = p.client_id WHERE p.id = ?`, [parseInt(req.params.id, 10)])[0];
  if (!p) return res.status(404).json({ error: 'Proposta não encontrada.' });
  res.json(p);
});

router.put('/:id', (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (!db.get('SELECT id FROM proposals WHERE id = ?', [id])) {
    return res.status(404).json({ error: 'Proposta não encontrada.' });
  }
  const data = validateBody(req.body, schemas.proposal);
  if (!db.get('SELECT id FROM clients WHERE id = ?', [data.client_id])) {
    return res.status(422).json({ error: 'Cliente associado não existe.', fields: { client_id: 'Cliente associado não existe.' } });
  }
  db.run(
    'UPDATE proposals SET client_id = ?, title = ?, service = ?, scope = ?, deliverables = ?, estimated_days = ?, value_cents = ?, terms = ?, valid_until = ?, status = ?, updated_at = datetime(\'now\') WHERE id = ?',
    [data.client_id, data.title, data.service, data.scope ?? null, data.deliverables ?? null,
     data.estimated_days ?? null, data.value_cents, data.terms ?? null, data.valid_until ?? null,
     data.status ?? 'rascunho', id]);
  res.json(db.all(`SELECT ${COLS} FROM proposals p JOIN clients c ON c.id = p.client_id WHERE p.id = ?`, [id])[0]);
});

router.delete('/:id', (req, res) => {
  const id = parseInt(req.params.id, 10);
  const result = db.run('DELETE FROM proposals WHERE id = ?', [id]);
  if (result.changes === 0) return res.status(404).json({ error: 'Proposta não encontrada.' });
  res.status(204).end();
});

module.exports = router;
