'use strict';
/* Dashboard: totais e indicadores.
   O mês de caixa segue o calendário de São Paulo (helpers Intl de time.js).
   A série mostra receita recebida e despesa paga dos últimos 6 meses.
   "Atividade" vem do Audit Log real — nada é fabricado de updated_at. */

const express = require('express');
const db = require('../db');
const audit = require('../audit');
const { TIME_ZONE, zonedDayKey, zonedDayStart } = require('../time');
const { pipelineSummary } = require('../lead-service');

// O financeiro usa o calendário da equipe (America/Sao_Paulo) via helpers
// Intl de src/time.js — sem offset fixo, à prova de qualquer mudança de fuso.
const router = express.Router();

/** Resumo do dashboard. Definições (documentadas em docs/arquitetura.md):
 *  - faturamento mensal: receitas recebidas com paid_date no mês corrente;
 *  - receita pendente: receitas com status 'pendente';
 *  - conversão: leads fechados / total de leads. */
router.get('/summary', (req, res) => {
  const now = new Date();
  // "Hoje" conforme São Paulo; o mês de caixa segue esse calendário.
  const todayKey = zonedDayKey(now, TIME_ZONE);
  const ym = todayKey.slice(0, 7);
  const [year, month] = ym.split('-').map(Number);
  const firstDay = `${ym}-01`;
  const lastDay = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);

  const monthlyRevenue = db.get(
    "SELECT COALESCE(SUM(amount_cents),0) AS total FROM finances WHERE type='receita' AND status='recebido' AND paid_date BETWEEN ? AND ?",
    [firstDay, lastDay]).total;

  const pendingRevenue = db.get(
    "SELECT COALESCE(SUM(amount_cents),0) AS total FROM finances WHERE type='receita' AND status='pendente'").total;

  const activeClients = db.get(
    "SELECT COUNT(*) AS n FROM clients WHERE status IN ('ativo','prospect')").n;

  const activeProjects = db.get(
    "SELECT COUNT(*) AS n FROM projects WHERE status IN ('planejamento','desenvolvimento','revisao','aguardando_cliente')").n;

  const proposalsSent = db.get(
    "SELECT COUNT(*) AS n FROM proposals WHERE status IN ('enviada','aceita')").n;

  const totalLeads = db.get('SELECT COUNT(*) AS n FROM leads').n;
  const closedLeads = db.get("SELECT COUNT(*) AS n FROM leads WHERE stage='fechado'").n;
  const conversionRate = totalLeads > 0 ? Math.round((closedLeads / totalLeads) * 1000) / 10 : 0;

  // Série dos últimos 6 meses: receita recebida e despesa paga por mês.
  const series = [];
  for (let i = 5; i >= 0; i--) {
    const d = new Date(Date.UTC(year, month - 1 - i, 1));
    const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    const start = `${key}-01`;
    const end = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
    const receita = db.get(
      "SELECT COALESCE(SUM(amount_cents),0) AS total FROM finances WHERE type='receita' AND status='recebido' AND paid_date BETWEEN ? AND ?",
      [start, end]).total;
    const despesa = db.get(
      "SELECT COALESCE(SUM(amount_cents),0) AS total FROM finances WHERE type='despesa' AND status='pago' AND paid_date BETWEEN ? AND ?",
      [start, end]).total;
    series.push({ month: key, receita, despesa });
  }

  // Leads por etapa (pipeline)
  const pipeline = db.all(
    'SELECT stage, COUNT(*) AS n, COALESCE(SUM(score),0) AS score_sum FROM leads GROUP BY stage');

  const priorityTasks = db.all(`
    SELECT t.*, u.name AS assignee_name, p.name AS project_name
    FROM tasks t LEFT JOIN users u ON u.id = t.assignee_id
    LEFT JOIN projects p ON p.id = t.project_id
    WHERE t.status = 'pendente'
    ORDER BY CASE t.priority WHEN 'alta' THEN 0 WHEN 'media' THEN 1 ELSE 2 END,
             t.due_date IS NULL, t.due_date ASC LIMIT 6`);

  // Atividade real persistida: nunca fabrica eventos a partir de updated_at.
  const actualNow = new Date();
  const today = zonedDayKey(actualNow, TIME_ZONE);
  const todayStart = zonedDayStart(today, TIME_ZONE).toISOString();
  const weekday = new Date(`${today}T00:00:00Z`).getUTCDay();
  const monday = new Date(`${today}T00:00:00Z`);
  monday.setUTCDate(monday.getUTCDate() - ((weekday + 6) % 7));
  const weekStart = zonedDayStart(monday.toISOString().slice(0, 10), TIME_ZONE).toISOString();
  const activity = audit.list({ limit: 8 }).items;
  const countSince = (since, action = null, module = null) => db.get(
    `SELECT COUNT(*) AS n FROM audit_logs WHERE created_at >= ?
     ${action ? 'AND action = ?' : ''} ${module ? 'AND module = ?' : ''}`,
    [since, ...(action ? [action] : []), ...(module ? [module] : [])]).n;
  const users = db.all('SELECT id, name FROM users WHERE active = 1 ORDER BY name');
  const tasksCompletedByUser = users.map((user) => ({
    user_id: user.id, name: user.name,
    today: db.get("SELECT COUNT(*) AS n FROM audit_logs WHERE actor_user_id=? AND module='tasks' AND action='completed' AND created_at>=?", [user.id, todayStart]).n,
    week: db.get("SELECT COUNT(*) AS n FROM audit_logs WHERE actor_user_id=? AND module='tasks' AND action='completed' AND created_at>=?", [user.id, weekStart]).n,
  }));
  const activityStats = {
    today: countSince(todayStart),
    week: countSince(weekStart),
    tasks_completed_today: countSince(todayStart, 'completed', 'tasks'),
    tasks_completed_week: countSince(weekStart, 'completed', 'tasks'),
    active_users_week: db.get('SELECT COUNT(DISTINCT actor_user_id) AS n FROM audit_logs WHERE created_at>=?', [weekStart]).n,
    period: { today_start: todayStart, week_start: weekStart, timezone: TIME_ZONE },
  };
  const pipelineMetrics = pipelineSummary({}, actualNow);
  const conversion = {
    numerator: closedLeads, denominator: totalLeads, rate: conversionRate,
    definition: 'leads na etapa fechado dividido por todos os leads atuais; não mede receita confirmada',
  };

  res.json({
    monthlyRevenue, pendingRevenue, activeClients, activeProjects,
    proposalsSent, conversionRate, conversion, totalLeads, closedLeads,
    series, pipeline, priorityTasks,
    activity, activityStats, tasksCompletedByUser,
    open_pipeline_value_cents: pipelineMetrics.open_value_cents,
    open_leads: pipelineMetrics.open_count,
    stalled_leads: pipelineMetrics.stalled,
    timezone: TIME_ZONE,
  });
});

module.exports = router;
