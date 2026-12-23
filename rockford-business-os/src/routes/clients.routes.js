'use strict';
/* CRM de clientes: CRUD + busca por nome/empresa/e-mail + filtro de status.
   Regra de integridade: cliente COM projetos ou propostas vinculadas NÃO
   pode ser excluído (HTTP 409) — evita órfãos no banco. */

const express = require('express');
const db = require('../db');
const { validateBody, schemas, escapeLike } = require('../validation');

const router = express.Router();
const COLS = 'id, name, company, email, phone, city, status, origin, notes, created_at, updated_at';

router.get('/', (req, res) => {
  const { q, status } = req.query;
  let sql = `SELECT ${COLS} FROM clients`;
  const params = [];
  const conds = [];
  if (q && typeof q === 'string' && q.trim()) {
    conds.push("(LOWER(name) LIKE ? ESCAPE '\\' OR LOWER(company) LIKE ? ESCAPE '\\' OR LOWER(COALESCE(email, '')) LIKE ? ESCAPE '\\')");
    const like = `%${escapeLike(q.trim().toLowerCase())}%`;
    params.push(like, like, like);
  }
  if (status && ['ativo', 'prospect', 'inativo'].includes(status)) {
    conds.push('status = ?'); params.push(status);
  }
  if (conds.length) sql += ' WHERE ' + conds.join(' AND ');
  sql += ' ORDER BY updated_at DESC, name ASC';
  res.json(db.all(sql, params));
});

router.post('/', (req, res) => {
  const data = validateBody(req.body, schemas.client);
  const r = db.run(
    'INSERT INTO clients (name, company, email, phone, city, status, origin, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    [data.name, data.company, data.email ?? null, data.phone ?? null, data.city ?? null,
     data.status ?? 'ativo', data.origin ?? 'outro', data.notes ?? null]);
  res.status(201).json(db.get(`SELECT ${COLS} FROM clients WHERE id = ?`, [r.lastInsertRowid]));
});

router.get('/:id', (req, res) => {
  const id = parseInt(req.params.id, 10);
  const client = db.get(`SELECT ${COLS} FROM clients WHERE id = ?`, [id]);
  if (!client) return res.status(404).json({ error: 'Cliente não encontrado.' });
  client.projectsCount = db.get('SELECT COUNT(*) AS n FROM projects WHERE client_id = ?', [id]).n;
  client.proposalsCount = db.get('SELECT COUNT(*) AS n FROM proposals WHERE client_id = ?', [id]).n;
  res.json(client);
});

router.put('/:id', (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (!db.get('SELECT id FROM clients WHERE id = ?', [id])) {
    return res.status(404).json({ error: 'Cliente não encontrado.' });
  }
  const data = validateBody(req.body, schemas.client);
  db.run(
    'UPDATE clients SET name = ?, company = ?, email = ?, phone = ?, city = ?, status = ?, origin = ?, notes = ?, updated_at = datetime(\'now\') WHERE id = ?',
    [data.name, data.company, data.email ?? null, data.phone ?? null, data.city ?? null,
     data.status ?? 'ativo', data.origin ?? 'outro', data.notes ?? null, id]);
  res.json(db.get(`SELECT ${COLS} FROM clients WHERE id = ?`, [id]));
});

router.delete('/:id', (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (!db.get('SELECT id FROM clients WHERE id = ?', [id])) {
    return res.status(404).json({ error: 'Cliente não encontrado.' });
  }
  const linked = db.get('SELECT COUNT(*) AS n FROM projects WHERE client_id = ?', [id]).n
    + db.get('SELECT COUNT(*) AS n FROM proposals WHERE client_id = ?', [id]).n;
  if (linked > 0) {
    return res.status(409).json({ error: 'Cliente possui projetos ou propostas vinculados e não pode ser excluído.' });
  }
  db.run('DELETE FROM clients WHERE id = ?', [id]);
  res.status(204).end();
});

module.exports = router;
