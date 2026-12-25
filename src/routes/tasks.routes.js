'use strict';
/* Tarefas: CRUD + toggle, com histórico de conclusão e reabertura. */

const express = require('express');
const db = require('../db');
const { validateBody, schemas } = require('../validation');
const { mutate } = require('../audit-helper');

const router = express.Router();
const LIST_SQL = `
  SELECT t.*, u.name AS assignee_name, p.name AS project_name
  FROM tasks t LEFT JOIN users u ON u.id = t.assignee_id
  LEFT JOIN projects p ON p.id = t.project_id`;
const entity = (row) => ({ id: row.id, entity_type: 'task', name: row.title });
const get = (id) => db.get(`${LIST_SQL} WHERE t.id = ?`, [id]);

function assertRefs(data) {
  if (data.project_id && !db.get('SELECT id FROM projects WHERE id = ?', [data.project_id])) return { field: 'project_id', message: 'Projeto associado não existe.' };
  if (data.assignee_id && !db.get('SELECT id FROM users WHERE id = ? AND active=1', [data.assignee_id])) return { field: 'assignee_id', message: 'Responsável não existe ou está inativo.' };
  return null;
}

router.get('/', (req, res) => {
  const { project_id, assignee_id, status, priority } = req.query;
  let sql = LIST_SQL; const params = []; const conds = [];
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
  const bad = assertRefs(data); if (bad) return res.status(422).json({ error: bad.message, fields: { [bad.field]: bad.message } });
  let id;
  mutate(req, {
    module: 'tasks', action: 'created', entity: (result) => entity({ id: result.lastInsertRowid, ...data }),
    after: (result) => get(result.lastInsertRowid), summary: `Tarefa ${data.title} criada.`,
  }, () => {
    const result = db.run('INSERT INTO tasks (title, description, project_id, assignee_id, priority, due_date, status) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [data.title, data.description ?? null, data.project_id ?? null, data.assignee_id ?? null,
       data.priority ?? 'media', data.due_date ?? null, data.status ?? 'pendente']);
    id = result.lastInsertRowid; return result;
  });
  res.status(201).json(get(id));
});

router.put('/:id', (req, res) => {
  const id = parseInt(req.params.id, 10); const current = get(id);
  if (!current) return res.status(404).json({ error: 'Tarefa não encontrada.' });
  const data = validateBody(req.body, schemas.task);
  const bad = assertRefs(data); if (bad) return res.status(422).json({ error: bad.message, fields: { [bad.field]: bad.message } });
  // Ação de auditoria reflete a transição REAL de status, alinhada ao toggle:
  //   qualquer -> feito  = 'completed'    (entra no indicador de concluídas)
  //   feito   -> qualquer = 'reopened'    (reabertura, contada separadamente)
  //   outra mudança     = 'status_changed'; sem mudança = 'updated'
  // (assim a conclusão pela edição convencional também é contabilizada, sem
  //  contar edições que mantêm o mesmo status).
  const nextStatus = data.status ?? current.status;
  const statusChanged = nextStatus !== current.status;
  const action = !statusChanged ? 'updated'
    : nextStatus === 'feito' ? 'completed'
      : current.status === 'feito' ? 'reopened' : 'status_changed';
  const summary = action === 'completed' ? `Tarefa ${data.title} concluída.`
    : action === 'reopened' ? `Tarefa ${data.title} reaberta.`
      : `Tarefa ${data.title} atualizada.`;
  mutate(req, {
    module: 'tasks', action,
    entity: entity(current), before: current, after: () => get(id), summary,
  }, () => db.run(
    'UPDATE tasks SET title = ?, description = ?, project_id = ?, assignee_id = ?, priority = ?, due_date = ?, status = ?, updated_at = ? WHERE id = ?',
    [data.title, data.description ?? null, data.project_id ?? null, data.assignee_id ?? null,
     data.priority ?? 'media', data.due_date ?? null, data.status ?? 'pendente', new Date().toISOString(), id]));
  res.json(get(id));
});

router.patch('/:id/toggle', (req, res) => {
  const id = parseInt(req.params.id, 10); const current = get(id);
  if (!current) return res.status(404).json({ error: 'Tarefa não encontrada.' });
  const next = current.status === 'feito' ? 'pendente' : 'feito';
  mutate(req, {
    module: 'tasks', action: next === 'feito' ? 'completed' : 'reopened', entity: entity(current),
    before: current, after: () => get(id), summary: `Tarefa ${current.title} ${next === 'feito' ? 'concluída' : 'reaberta'}.`,
  }, () => db.run('UPDATE tasks SET status = ?, updated_at = ? WHERE id = ?', [next, new Date().toISOString(), id]));
  res.json(get(id));
});

router.delete('/:id', (req, res) => {
  const id = parseInt(req.params.id, 10); const current = get(id);
  if (!current) return res.status(404).json({ error: 'Tarefa não encontrada.' });
  mutate(req, { module: 'tasks', action: 'deleted', entity: entity(current), before: current, summary: `Tarefa #${id} excluída.` },
    () => db.run('DELETE FROM tasks WHERE id = ?', [id]));
  res.status(204).end();
});

module.exports = router;
