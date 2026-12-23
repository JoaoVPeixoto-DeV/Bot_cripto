'use strict';
/* Agregações do dashboard (SQL, não JS):
   - Faturamento do mês = receitas RECEBIDAS com paid_date no mês (caixa).
   - Receita pendente = receitas com status 'pendente'.
   - Conversão = leads fechados / total de leads.
   - series: receita recebida × despesa paga dos últimos 6 meses (gráfico). */

const express = require('express');
const db = require('../db');

const router = express.Router();

/** Resumo do dashboard. Definições (documentadas em docs/arquitetura.md):
 *  - faturamento mensal: receitas recebidas com paid_date no mês corrente;
 *  - receita pendente: receitas com status 'pendente';
 *  - conversão: leads fechados / total de leads. */
router.get('/summary', (req, res) => {
  const now = new Date();
  const ym = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
  const firstDay = `${ym}-01`;
  const lastDay = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);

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
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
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

  // Atividades recentes: últimas movimentações + propostas + projetos, unidas por data
  const recent = [
    ...db.all("SELECT 'finance' AS kind, description AS title, updated_at, status FROM finances ORDER BY updated_at DESC LIMIT 4"),
    ...db.all("SELECT 'proposal' AS kind, title, updated_at, status FROM proposals ORDER BY updated_at DESC LIMIT 4"),
    ...db.all("SELECT 'project' AS kind, name AS title, updated_at, status FROM projects ORDER BY updated_at DESC LIMIT 4"),
  ].sort((a, b) => b.updated_at.localeCompare(a.updated_at)).slice(0, 8);

  const priorityTasks = db.all(`
    SELECT t.*, u.name AS assignee_name, p.name AS project_name
    FROM tasks t LEFT JOIN users u ON u.id = t.assignee_id
    LEFT JOIN projects p ON p.id = t.project_id
    WHERE t.status = 'pendente'
    ORDER BY CASE t.priority WHEN 'alta' THEN 0 WHEN 'media' THEN 1 ELSE 2 END,
             t.due_date IS NULL, t.due_date ASC LIMIT 6`);

  res.json({
    monthlyRevenue, pendingRevenue, activeClients, activeProjects,
    proposalsSent, conversionRate, totalLeads, closedLeads,
    series, pipeline, recent, priorityTasks,
  });
});

module.exports = router;
