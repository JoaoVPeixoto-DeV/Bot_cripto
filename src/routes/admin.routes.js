'use strict';
/* Administração: inventário e remoção SEGURA dos dados de demonstração.
   - Somente administrador (requireAdmin em todas as rotas).
   - Remoção transacional: ou remove tudo o que é is_demo=1, ou não remove
     nada — e o registro de auditoria é gravado NA MESMA transação, tornando
     impossível uma exclusão concluída sem o respectivo log.
   - NUNCA toca em registros reais: a seleção usa exclusivamente is_demo=1.
     Eventos reais de calendário que referenciam demos são apenas desvinculados.
   - Usuários demo são identificados pela coluna users.is_demo (não por
     e-mail): contas reais nunca são excluídas, mesmo que usem um e-mail
     conhecido de demonstração; contas demo continuam identificáveis mesmo
     se o e-mail for alterado depois.
   - O Audit Log é imutável e é PRESERVADO (histórico de demonstração também
     é histórico real de operações). */

const express = require('express');
const db = require('../db');
const audit = require('../audit');
const { requireAdmin } = require('../auth');
const router = express.Router();

const nowIso = () => new Date().toISOString();

const DEMO_TABLES = [
  { table: 'clients', label: 'Clientes' },
  { table: 'leads', label: 'Leads' },
  { table: 'projects', label: 'Projetos' },
  { table: 'tasks', label: 'Tarefas' },
  { table: 'finances', label: 'Financeiro' },
  { table: 'proposals', label: 'Propostas' },
  { table: 'calendar_events', label: 'Eventos de calendário' },
];

function demoCount(table) {
  return db.get(`SELECT COUNT(*) AS n FROM ${table} WHERE is_demo = 1`).n;
}

/** Usuários de demonstração presentes: identificados EXCLUSIVAMENTE pela
 *  coluna users.is_demo=1 (marca explícita do seed). A identificação NÃO
 *  depende de e-mail — uma conta real criada com um e-mail conhecido de demo
 *  (is_demo=0) nunca é tocada pela limpeza; e uma conta demo cujo e-mail foi
 *  alterado continua marcada. */
function demoUsers() {
  return db.all('SELECT id, name, email FROM users WHERE is_demo = 1');
}

function remainingReferences(userIds) {
  const placeholders = userIds.map(() => '?').join(', ');
  const checks = [
    ['projects.responsible_id', `SELECT COUNT(*) AS n FROM projects WHERE responsible_id IN (${placeholders})`],
    ['tasks.assignee_id', `SELECT COUNT(*) AS n FROM tasks WHERE assignee_id IN (${placeholders})`],
    ['leads.responsible_id', `SELECT COUNT(*) AS n FROM leads WHERE responsible_id IN (${placeholders})`],
    ['calendar_events.responsible_id', `SELECT COUNT(*) AS n FROM calendar_events WHERE responsible_id IN (${placeholders})`],
  ];
  const refs = [];
  for (const [label, sql] of checks) {
    const n = db.get(sql, userIds).n;
    if (n > 0) refs.push({ table: label, count: n });
  }
  return refs;
}

router.get('/demo-data', requireAdmin, (_req, res) => {
  const users = demoUsers();
  res.json({
    tables: DEMO_TABLES.map((t) => ({ table: t.table, label: t.label, demo_rows: demoCount(t.table) })),
    users: users.map((u) => ({ id: u.id, name: u.name, email: u.email })),
    blocked_references: users.length ? remainingReferences(users.map((u) => u.id)) : [],
    note: 'A remoção apaga apenas registros marcados como is_demo=1. Eventos REAIS de calendário que referenciam dados demo são preservados e apenas desvinculados. O histórico de auditoria é imutável e é preservado.',
  });
});

router.post('/demo-data/remove', requireAdmin, (req, res) => {
  const before = DEMO_TABLES.map((t) => ({ table: t.table, rows: demoCount(t.table) }));
  const users = demoUsers();
  const totalBefore = before.reduce((sum, t) => sum + t.rows, 0);
  if (totalBefore === 0 && users.length === 0) {
    return res.status(409).json({ error: 'Não há dados de demonstração marcados (is_demo=1) para remover.' });
  }

  // A auditoria é gravada DENTRO da transação: se o registro falhar, a
  // remoção inteira é desfeita — não existe exclusão concluída sem log.
  let removed = {};
  let removalSummary = '';
  db.transaction(() => {
    // 1) Eventos REAIS (is_demo=0) que referenciam entidades demo são
    //    preservados: apenas perdem os vínculos que apontam para demos.
    const unlinkLinks = [
      ['lead_id', 'leads'], ['client_id', 'clients'], ['project_id', 'projects'],
      ['task_id', 'tasks'], ['proposal_id', 'proposals'],
    ];
    removed.unlinked_calendar_events = 0;
    for (const [field, table] of unlinkLinks) {
      removed.unlinked_calendar_events += db.run(
        `UPDATE calendar_events SET ${field} = NULL, updated_at = ?
         WHERE is_demo = 0 AND ${field} IN (SELECT id FROM ${table} WHERE is_demo = 1)`,
        [nowIso()]
      ).changes;
    }

    // 2) Eventos de calendário de DEMONSTRAÇÃO (apenas is_demo=1).
    removed.calendar_events = db.run('DELETE FROM calendar_events WHERE is_demo = 1').changes;

    // 3) Ordem FK-segura: referenciadas por último.
    removed.finances = db.run('DELETE FROM finances WHERE is_demo = 1').changes;
    removed.proposals = db.run('DELETE FROM proposals WHERE is_demo = 1').changes;
    removed.tasks = db.run('DELETE FROM tasks WHERE is_demo = 1').changes;
    removed.projects = db.run('DELETE FROM projects WHERE is_demo = 1').changes;
    removed.leads = db.run('DELETE FROM leads WHERE is_demo = 1').changes;
    removed.clients = db.run('DELETE FROM clients WHERE is_demo = 1').changes;

    // 4) Usuários demo (is_demo=1), AVALIADOS POR USUÁRIO: uma referência
    //    REAL (projeto/tarefa/lead/evento) protege aquele usuário — não
    //    impede a remoção dos demais. O DELETE exige is_demo=1 no registro.
    removed.users = 0;
    for (const user of users) {
      if (remainingReferences([user.id]).length > 0) continue;
      db.run('DELETE FROM password_resets WHERE user_id = ?', [user.id]);
      removed.users += db.run('DELETE FROM users WHERE id = ? AND is_demo = 1', [user.id]).changes;
    }

    const summary = `Remoção de dados de demonstração: ${Object.entries(removed).map(([k, v]) => `${k}=${v}`).join(', ')}.`;
    audit.record(req, 'demo_removed', 'settings',
      { id: 1, entity_type: 'settings', name: 'Dados de demonstração' }, { summary });
    removalSummary = summary;
  });

  res.json({ removed, summary: removalSummary });
});

module.exports = router;
