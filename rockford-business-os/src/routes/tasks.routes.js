'use strict';
/* Tarefas: CRUD + PATCH /:id/toggle (conclui/reabre de um clique).
   Ordenação padrão: prioridade (alta -> baixa) e depois prazo mais próximo.
   project_id e assignee_id são opcionais, mas validados quando informados. */

const express = require('express');
const db = require('../db');
const { validateBody, schemas } = require('../validation');

const router = express.Router();
const LIST_SQL = `
  SELECT t.*, u.name AS assignee_name, p.name AS project_name
  FROM tasks t
  LEFT JOIN users u ON u.id = t.assignee_id
  LEFT JOIN projects p ON p.id = t.project_id`;

function assertRefs(data) {
  if (data.project_id && !db.get('SELECT id FROM projects WHERE id = ?', [data.project_id])) {
    return { field: 'project_id', message: 'Projeto associado não existe.' };
  }
  if (data.assignee_id && !db.get('SELECT id FROM users WHERE id = ?', [data.assignee_id])) {
    return { field: 'assignee_id', message: 'Responsável não existe.' };
  }
  return null;
}

router.get('/', (req, res) => {
  const { project_id, assignee_id, status, priority } = req.query;
  let sql = LIST_SQL;
  const params = [];
  const conds = [];
  if (project_id && /^\d+$/.test(project_id)) { conds.push('t.project_id = ?'); params.push(parseInt(project_id, 10)); }
  if (assignee_id && /^\d+$/.test(assignee_id)) { conds.push('t.assignee_id = ?'); params.push(parseInt(assignee_id, 10)); }
  if (status && ['pendente', 'feito'].includes(status)) { conds.push('t.status = ?'); params.push(status); }
  if (priority && ['baixa', 'media', 'alta'].includes(priority)) { conds.push('t.priority = ?'); params.push(priority); }
  if (conds.length) sql += ' WHERE ' + conds.join(' AND ');
  sql += " ORDER BY CASE t.priority WHEN 'alta' THEN 0 WHEN 'media' THEN 1 ELSE 2 END, t.due_date IS NULL, t.due_date ASC";
  res.json(db.all(sql, params));
});

router.post('/', (req, res) => {
  const data = validateBody(req.body, schemas.task);
  const bad = assertRefs(data);
  if (bad) return res.status(422).json({ error: bad.message, fields: { [bad.field]: bad.message } });
  const r = db.run(
    'INSERT INTO tasks (title, description, project_id, assignee_id, priority, due_date, status) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [data.title, data.description ?? null, data.project_id ?? null, data.assignee_id ?? null,
     data.priority ?? 'media', data.due_date ?? null, data.status ?? 'pendente']);
  res.status(201).json(db.all(LIST_SQL + ' WHERE t.id = ?', [r.lastInsertRowid])[0]);
});

router.put('/:id', (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (!db.get('SELECT id FROM tasks WHERE id = ?', [id])) {
    return res.status(404).json({ error: 'Tarefa não encontrada.' });
  }
  const data = validateBody(req.body, schemas.task);
  const bad = assertRefs(data);
  if (bad) return res.status(422).json({ error: bad.message, fields: { [bad.field]: bad.message } });
  db.run(
    'UPDATE tasks SET title = ?, description = ?, project_id = ?, assignee_id = ?, priority = ?, due_date = ?, status = ?, updated_at = datetime(\'now\') WHERE id = ?',
    [data.title, data.description ?? null, data.project_id ?? null, data.assignee_id ?? null,
     data.priority ?? 'media', data.due_date ?? null, data.status ?? 'pendente', id]);
  res.json(db.all(LIST_SQL + ' WHERE t.id = ?', [id])[0]);
});

router.patch('/:id/toggle', (req, res) => {
  const id = parseInt(req.params.id, 10);
  const current = db.get('SELECT status FROM tasks WHERE id = ?', [id]);
  if (!current) return res.status(404).json({ error: 'Tarefa não encontrada.' });
  const next = current.status === 'feito' ? 'pendente' : 'feito';
  db.run("UPDATE tasks SET status = ?, updated_at = datetime('now') WHERE id = ?", [next, id]);
  res.json(db.all(LIST_SQL + ' WHERE t.id = ?', [id])[0]);
});

router.delete('/:id', (req, res) => {
  const id = parseInt(req.params.id, 10);
  const result = db.run('DELETE FROM tasks WHERE id = ?', [id]);
  if (result.changes === 0) return res.status(404).json({ error: 'Tarefa não encontrada.' });
  res.status(204).end();
});

module.exports = router;
