'use strict';
/* Projetos: CRUD integrado a clientes, tarefas e auditoria. */

const express = require('express');
const db = require('../db');
const { validateBody, schemas, escapeLike } = require('../validation');
const { mutate } = require('../audit-helper');
const audit = require('../audit');

const router = express.Router();
const LIST_SQL = `
  SELECT p.id, p.name, p.client_id, c.company AS client_company, p.description,
         p.value_cents, p.start_date, p.due_date, p.status,
         p.responsible_id, u.name AS responsible_name, p.created_at, p.updated_at,
         (SELECT COUNT(*) FROM tasks t WHERE t.project_id = p.id AND t.status = 'pendente') AS open_tasks,
         (SELECT COUNT(*) FROM tasks t WHERE t.project_id = p.id) AS total_tasks
  FROM projects p JOIN clients c ON c.id = p.client_id
  LEFT JOIN users u ON u.id = p.responsible_id`;
const entity = (row) => ({ id: row.id, entity_type: 'project', name: row.name });
const get = (id) => db.get(`${LIST_SQL} WHERE p.id = ?`, [id]);

function assertClientAndUser(data) {
  if (!db.get('SELECT id FROM clients WHERE id = ?', [data.client_id])) return { field: 'client_id', message: 'Cliente associado não existe.' };
  if (data.responsible_id && !db.get('SELECT id FROM users WHERE id = ? AND active=1', [data.responsible_id])) return { field: 'responsible_id', message: 'Responsável não existe ou está inativo.' };
  return null;
}

router.get('/', (req, res) => {
  const { status, q } = req.query; let sql = LIST_SQL; const params = []; const conds = [];
  if (status && ['planejamento', 'desenvolvimento', 'revisao', 'aguardando_cliente', 'concluido'].includes(status)) { conds.push('p.status = ?'); params.push(status); }
  if (q && typeof q === 'string' && q.trim()) {
    conds.push("(LOWER(p.name) LIKE ? ESCAPE '\\' OR LOWER(c.company) LIKE ? ESCAPE '\\')");
    const like = `%${escapeLike(q.trim().toLowerCase())}%`; params.push(like, like);
  }
  if (conds.length) sql += ' WHERE ' + conds.join(' AND ');
  sql += ' ORDER BY p.due_date IS NULL, p.due_date ASC'; res.json(db.all(sql, params));
});

router.post('/', (req, res) => {
  const data = validateBody(req.body, schemas.project); const bad = assertClientAndUser(data);
  if (bad) return res.status(422).json({ error: bad.message, fields: { [bad.field]: bad.message } });
  let id;
  mutate(req, {
    module: 'projects', action: 'created', entity: (result) => entity({ id: result.lastInsertRowid, ...data }),
    after: (result) => get(result.lastInsertRowid), summary: `Projeto ${data.name} criado.`,
  }, () => {
    const result = db.run('INSERT INTO projects (name, client_id, description, value_cents, start_date, due_date, status, responsible_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [data.name, data.client_id, data.description ?? null, data.value_cents, data.start_date ?? null,
       data.due_date ?? null, data.status ?? 'planejamento', data.responsible_id ?? null]);
    id = result.lastInsertRowid; return result;
  });
  res.status(201).json(get(id));
});

router.get('/:id', (req, res) => {
  const id = parseInt(req.params.id, 10); const project = get(id);
  if (!project) return res.status(404).json({ error: 'Projeto não encontrado.' });
  project.tasks = db.all('SELECT t.*, u.name AS assignee_name FROM tasks t LEFT JOIN users u ON u.id = t.assignee_id WHERE t.project_id = ? ORDER BY t.status, t.due_date IS NULL, t.due_date', [id]);
  project.finances = db.all('SELECT * FROM finances WHERE project_id = ? ORDER BY due_date', [id]);
  project.history = audit.list({ entity_type: 'project', entity_id: String(id), limit: 100 }).items;
  res.json(project);
});

router.put('/:id', (req, res) => {
  const id = parseInt(req.params.id, 10); const current = get(id);
  if (!current) return res.status(404).json({ error: 'Projeto não encontrado.' });
  const data = validateBody(req.body, schemas.project); const bad = assertClientAndUser(data);
  if (bad) return res.status(422).json({ error: bad.message, fields: { [bad.field]: bad.message } });
  mutate(req, {
    module: 'projects', action: data.status !== current.status ? 'status_changed' : 'updated', entity: entity(current),
    before: current, after: () => get(id), summary: `Projeto ${data.name} atualizado.`,
  }, () => db.run('UPDATE projects SET name=?, client_id=?, description=?, value_cents=?, start_date=?, due_date=?, status=?, responsible_id=?, updated_at=? WHERE id=?',
    [data.name, data.client_id, data.description ?? null, data.value_cents, data.start_date ?? null,
     data.due_date ?? null, data.status ?? 'planejamento', data.responsible_id ?? null, new Date().toISOString(), id]));
  res.json(get(id));
});

router.delete('/:id', (req, res) => {
  const id = parseInt(req.params.id, 10); const current = get(id);
  if (!current) return res.status(404).json({ error: 'Projeto não encontrado.' });
  const linkedFinances = db.get('SELECT COUNT(*) AS n FROM finances WHERE project_id = ?', [id]).n;
  const linkedCalendar = db.get('SELECT COUNT(*) AS n FROM calendar_events WHERE project_id = ?', [id]).n;
  if (linkedFinances > 0 || linkedCalendar > 0) return res.status(409).json({ error: 'Projeto possui movimentações financeiras ou eventos de calendário vinculados.' });
  mutate(req, { module: 'projects', action: 'deleted', entity: entity(current), before: current, summary: `Projeto #${id} excluído.` }, () => {
    db.run('UPDATE tasks SET project_id = NULL WHERE project_id = ?', [id]);
    return db.run('DELETE FROM projects WHERE id = ?', [id]);
  });
  res.status(204).end();
});

module.exports = router;
