'use strict';
/* Prospecção: CRUD de leads e o pipeline de 7 etapas.
   PATCH /:id/stage move o card no Kanban (drag & drop ou select no front).
   score (0-100) é o potencial comercial; a lista vem ordenada por score. */

const express = require('express');
const db = require('../db');
const { validateBody, schemas, escapeLike } = require('../validation');
const config = require('../config');

const router = express.Router();
const COLS = 'id, name, company, email, phone, city, stage, score, source, digital_eval, needs, first_contact_at, notes, created_at, updated_at';

router.get('/', (req, res) => {
  const { stage, q } = req.query;
  let sql = `SELECT ${COLS} FROM leads`;
  const params = [];
  const conds = [];
  if (stage && config.enums.leadStage.includes(stage)) { conds.push('stage = ?'); params.push(stage); }
  if (q && typeof q === 'string' && q.trim()) {
    conds.push("(LOWER(name) LIKE ? ESCAPE '\\' OR LOWER(company) LIKE ? ESCAPE '\\')");
    const like = `%${escapeLike(q.trim().toLowerCase())}%`; params.push(like, like);
  }
  if (conds.length) sql += ' WHERE ' + conds.join(' AND ');
  sql += ' ORDER BY score DESC, updated_at DESC';
  res.json(db.all(sql, params));
});

router.post('/', (req, res) => {
  const data = validateBody(req.body, schemas.lead);
  const r = db.run(
    'INSERT INTO leads (name, company, email, phone, city, stage, score, source, digital_eval, needs, first_contact_at, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [data.name, data.company, data.email ?? null, data.phone ?? null, data.city ?? null,
     data.stage ?? 'novo', data.score ?? 0, data.source ?? null, data.digital_eval ?? null,
     data.needs ?? null, data.first_contact_at ?? null, data.notes ?? null]);
  res.status(201).json(db.get(`SELECT ${COLS} FROM leads WHERE id = ?`, [r.lastInsertRowid]));
});

router.get('/:id', (req, res) => {
  const lead = db.get(`SELECT ${COLS} FROM leads WHERE id = ?`, [parseInt(req.params.id, 10)]);
  if (!lead) return res.status(404).json({ error: 'Lead não encontrado.' });
  res.json(lead);
});

router.put('/:id', (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (!db.get('SELECT id FROM leads WHERE id = ?', [id])) {
    return res.status(404).json({ error: 'Lead não encontrado.' });
  }
  const data = validateBody(req.body, schemas.lead);
  db.run(
    'UPDATE leads SET name = ?, company = ?, email = ?, phone = ?, city = ?, stage = ?, score = ?, source = ?, digital_eval = ?, needs = ?, first_contact_at = ?, notes = ?, updated_at = datetime(\'now\') WHERE id = ?',
    [data.name, data.company, data.email ?? null, data.phone ?? null, data.city ?? null,
     data.stage ?? 'novo', data.score ?? 0, data.source ?? null, data.digital_eval ?? null,
     data.needs ?? null, data.first_contact_at ?? null, data.notes ?? null, id]);
  res.json(db.get(`SELECT ${COLS} FROM leads WHERE id = ?`, [id]));
});

/** Kanban: move um lead para outra etapa. */
router.patch('/:id/stage', (req, res) => {
  const id = parseInt(req.params.id, 10);
  const stage = req.body && req.body.stage;
  if (!config.enums.leadStage.includes(stage)) {
    return res.status(422).json({ error: 'Etapa inválida.' });
  }
  const result = db.run("UPDATE leads SET stage = ?, updated_at = datetime('now') WHERE id = ?", [stage, id]);
  if (result.changes === 0) return res.status(404).json({ error: 'Lead não encontrado.' });
  res.json(db.get(`SELECT ${COLS} FROM leads WHERE id = ?`, [id]));
});

router.delete('/:id', (req, res) => {
  const id = parseInt(req.params.id, 10);
  const result = db.run('DELETE FROM leads WHERE id = ?', [id]);
  if (result.changes === 0) return res.status(404).json({ error: 'Lead não encontrado.' });
  res.status(204).end();
});

module.exports = router;
