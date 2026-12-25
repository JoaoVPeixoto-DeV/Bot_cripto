'use strict';
/* CRM de clientes: CRUD, busca e filtros, com auditoria transacional. */

const express = require('express');
const db = require('../db');
const { validateBody, schemas, escapeLike } = require('../validation');
const { mutate } = require('../audit-helper');

const router = express.Router();
const COLS = 'id, name, company, email, phone, city, status, origin, notes, created_at, updated_at';
const entity = (row) => ({ id: row.id, entity_type: 'client', name: row.company || row.name });

router.get('/', (req, res) => {
  const { q, status } = req.query;
  let sql = `SELECT ${COLS} FROM clients`;
  const params = []; const conds = [];
  if (q && typeof q === 'string' && q.trim()) {
    conds.push("(LOWER(name) LIKE ? ESCAPE '\\' OR LOWER(company) LIKE ? ESCAPE '\\' OR LOWER(COALESCE(email, '')) LIKE ? ESCAPE '\\')");
    const like = `%${escapeLike(q.trim().toLowerCase())}%`; params.push(like, like, like);
  }
  if (status && ['ativo', 'prospect', 'inativo'].includes(status)) { conds.push('status = ?'); params.push(status); }
  if (conds.length) sql += ' WHERE ' + conds.join(' AND ');
  sql += ' ORDER BY updated_at DESC, name ASC';
  res.json(db.all(sql, params));
});

router.post('/', (req, res) => {
  const data = validateBody(req.body, schemas.client);
  let id;
  mutate(req, {
    module: 'clients', action: 'created', entity: (result) => entity({ id: result.lastInsertRowid, ...data }),
    after: (result) => db.get(`SELECT ${COLS} FROM clients WHERE id=?`, [result.lastInsertRowid]),
    summary: `Cliente ${data.company} criado.`,
  }, () => {
    const result = db.run('INSERT INTO clients (name, company, email, phone, city, status, origin, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [data.name, data.company, data.email ?? null, data.phone ?? null, data.city ?? null,
       data.status ?? 'ativo', data.origin ?? 'outro', data.notes ?? null]);
    id = result.lastInsertRowid;
    return result;
  });
  res.status(201).json(db.get(`SELECT ${COLS} FROM clients WHERE id = ?`, [id]));
});

router.get('/:id', (req, res) => {
  const id = parseInt(req.params.id, 10);
  const client = db.get(`SELECT ${COLS} FROM clients WHERE id = ?`, [id]);
  if (!client) return res.status(404).json({ error: 'Cliente não encontrado.' });
  client.projectsCount = db.get('SELECT COUNT(*) AS n FROM projects WHERE client_id = ?', [id]).n;
  client.proposalsCount = db.get('SELECT COUNT(*) AS n FROM proposals WHERE client_id = ?', [id]).n;
  client.leadsCount = db.get('SELECT COUNT(*) AS n FROM leads WHERE client_id = ?', [id]).n;
  client.history = require('../audit').list({ entity_type: 'client', entity_id: String(id), limit: 100 }).items;
  res.json(client);
});

router.put('/:id', (req, res) => {
  const id = parseInt(req.params.id, 10);
  const current = db.get(`SELECT ${COLS} FROM clients WHERE id = ?`, [id]);
  if (!current) return res.status(404).json({ error: 'Cliente não encontrado.' });
  const data = validateBody(req.body, schemas.client);
  mutate(req, {
    module: 'clients', action: 'updated', entity: entity(current), before: current,
    after: () => db.get(`SELECT ${COLS} FROM clients WHERE id=?`, [id]),
    summary: `Cliente ${data.company} atualizado.`,
  }, () => db.run(
    'UPDATE clients SET name = ?, company = ?, email = ?, phone = ?, city = ?, status = ?, origin = ?, notes = ?, updated_at = ? WHERE id = ?',
    [data.name, data.company, data.email ?? null, data.phone ?? null, data.city ?? null,
     data.status ?? 'ativo', data.origin ?? 'outro', data.notes ?? null, new Date().toISOString(), id]));
  res.json(db.get(`SELECT ${COLS} FROM clients WHERE id = ?`, [id]));
});

router.delete('/:id', (req, res) => {
  const id = parseInt(req.params.id, 10);
  const current = db.get(`SELECT ${COLS} FROM clients WHERE id = ?`, [id]);
  if (!current) return res.status(404).json({ error: 'Cliente não encontrado.' });
  const linked = db.get('SELECT COUNT(*) AS n FROM projects WHERE client_id = ?', [id]).n
    + db.get('SELECT COUNT(*) AS n FROM proposals WHERE client_id = ?', [id]).n
    + db.get('SELECT COUNT(*) AS n FROM finances WHERE client_id = ?', [id]).n
    + db.get('SELECT COUNT(*) AS n FROM leads WHERE client_id = ?', [id]).n
    + db.get('SELECT COUNT(*) AS n FROM calendar_events WHERE client_id = ?', [id]).n;
  if (linked > 0) return res.status(409).json({ error: 'Cliente possui projetos, propostas, financeiro ou outros registros vinculados e não pode ser excluído.' });
  mutate(req, {
    module: 'clients', action: 'deleted', entity: entity(current), before: current,
    summary: `Cliente #${id} excluído.`,
  }, () => db.run('DELETE FROM clients WHERE id = ?', [id]));
  res.status(204).end();
});

module.exports = router;
