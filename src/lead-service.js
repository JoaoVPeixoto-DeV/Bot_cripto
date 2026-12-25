'use strict';

const db = require('./db');
const { parseTimestamp, zonedParts, formatZoned, TIME_ZONE } = require('./time');
const { openValue, isTerminalStage, LEAD_STAGES } = require('./pipeline');

const LIST_SQL = `
  SELECT l.*, u.name AS responsible_name
  FROM leads l LEFT JOIN users u ON u.id = l.responsible_id`;

function asDate(value) {
  const date = parseTimestamp(value);
  return date && !Number.isNaN(date.getTime()) ? date : null;
}

function decorate(lead, now = new Date()) {
  if (!lead) return null;
  const entered = asDate(lead.stage_entered_at || lead.updated_at || lead.created_at);
  const daysInStage = entered ? Math.max(0, Math.floor((now.getTime() - entered.getTime()) / 86400000)) : null;
  const next = asDate(lead.next_contact_at);
  const terminal = isTerminalStage(lead.stage);
  let stalledReason = null;
  if (!terminal) {
    // Códigos ASCII (estáveis para filtros/SQL); rótulos legíveis ficam na UI.
    if (next && next.getTime() < now.getTime()) stalledReason = 'proximo_contato_atrasado';
    else if (!next && daysInStage !== null && daysInStage >= 7) stalledReason = 'sem_proximo_contato';
    else if (daysInStage !== null && daysInStage >= 14) stalledReason = 'sem_movimentacao';
  }
  return {
    ...lead,
    value_cents: lead.negotiated_value_cents ?? lead.estimated_value_cents ?? null,
    days_in_stage: daysInStage,
    is_stalled: Boolean(stalledReason),
    stalled_reason: stalledReason,
    is_terminal: terminal,
    next_contact_local: next ? formatZoned(next, TIME_ZONE) : null,
    timezone: TIME_ZONE,
  };
}

function getLead(id) {
  const row = db.get(`${LIST_SQL} WHERE l.id = ?`, [id]);
  return row ? decorate(row) : null;
}

/** Normaliza e valida os filtros de leads/pipeline usados pelas rotas.
 *  Erro do cliente → ValidationError (422); nunca cruza valores inválidos
 *  para o SQL (datas não-ISO, NaN, min>max, identificadores ruins).
 *  Datas puras (AAAA-MM-DD) são interpretadas no fuso de São Paulo e
 *  convertidas para o intervalo UTC correspondente. */
function normalizeLeadFilters(query = {}) {
  const { ValidationError } = require('./validation');
  const { zonedDayStart, zonedDayEnd } = require('./time');
  const invalid = (field, message) => { throw new ValidationError({ [field]: message }); };

  const filters = {};
  const stage = query.stage ? require('./pipeline').normalizeLeadStage(query.stage) : null;
  if (query.stage && !stage) invalid('stage', 'Etapa inválida.');
  filters.stage = stage;

  if (query.responsible_id === undefined || query.responsible_id === null || query.responsible_id === '') {
    filters.responsible_id = null;
  } else if (!/^\d+$/.test(String(query.responsible_id).trim()) || Number(query.responsible_id) < 1) {
    invalid('responsible_id', 'Responsável inválido.');
  } else filters.responsible_id = Number(query.responsible_id);

  // Pesquisa textual: texto livre, sem curingas SQL, tamanho limitado.
  if (query.q === undefined || query.q === null || query.q === '') filters.q = null;
  else {
    const q = String(query.q).trim().slice(0, 120);
    if (q.length === 0) filters.q = null;
    else if (String(query.q).trim().length > 120) invalid('q', 'Pesquisa com no máximo 120 caracteres.');
    else filters.q = q;
  }

  const isoBoundary = (value, field, end) => {
    if (value === undefined || value === null || value === '') return null;
    const text = String(value).trim();
    let date;
    if (/^\d{4}-\d{2}-\d{2}$/.test(text)) date = end ? zonedDayEnd(text, TIME_ZONE) : zonedDayStart(text, TIME_ZONE);
    else if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(text)) date = new Date(text);
    if (!date || Number.isNaN(date.getTime())) invalid(field, 'Data inválida (use AAAA-MM-DD).');
    return date.toISOString();
  };
  filters.from = isoBoundary(query.from, 'from', false);
  filters.to = isoBoundary(query.to, 'to', true);
  if (filters.from && filters.to && filters.from > filters.to) invalid('from', 'Data inicial posterior à final.');

  const money = (value, field) => {
    if (value === undefined || value === null || value === '') return null;
    const text = String(value).trim();
    if (!/^\d{1,15}$/.test(text)) invalid(field, 'Valor inválido (use centavos, número inteiro).');
    return Number(text);
  };
  filters.valueMin = money(query.valueMin, 'valueMin');
  filters.valueMax = money(query.valueMax, 'valueMax');
  if (filters.valueMin !== null && filters.valueMax !== null && filters.valueMin > filters.valueMax) {
    invalid('valueMin', 'Valor mínimo maior que o máximo.');
  }

  if (query.stalled === undefined || query.stalled === null || query.stalled === '') filters.stalled = null;
  else if (query.stalled === 'true') filters.stalled = 'true';
  else if (query.stalled === 'false') filters.stalled = 'false';
  else invalid('stalled', 'Parado deve ser true ou false.');

  return filters;
}

function listLeads(filters = {}) {
  const where = []; const params = [];
  if (filters.stage) { where.push('l.stage = ?'); params.push(filters.stage); }
  if (filters.responsible_id) { where.push('l.responsible_id = ?'); params.push(Number(filters.responsible_id)); }
  // Período comparado em epoch (strftime): funciona tanto para created_at
  // no formato SQLite (CURRENT_TIMESTAMP) quanto para ISO com T/Z.
  if (filters.from) { where.push("CAST(strftime('%s', l.created_at) AS INTEGER) >= CAST(strftime('%s', ?) AS INTEGER)"); params.push(filters.from); }
  if (filters.to) { where.push("CAST(strftime('%s', l.created_at) AS INTEGER) < CAST(strftime('%s', ?) AS INTEGER)"); params.push(filters.to); }
  if (filters.valueMin !== undefined && filters.valueMin !== null && filters.valueMin !== '') {
    where.push('COALESCE(l.negotiated_value_cents, l.estimated_value_cents) >= ?'); params.push(Number(filters.valueMin));
  }
  if (filters.valueMax !== undefined && filters.valueMax !== null && filters.valueMax !== '') {
    where.push('COALESCE(l.negotiated_value_cents, l.estimated_value_cents) <= ?'); params.push(Number(filters.valueMax));
  }
  if (filters.q) {
    where.push("(LOWER(l.name) LIKE ? ESCAPE '\\' OR LOWER(l.company) LIKE ? ESCAPE '\\' OR LOWER(COALESCE(l.email,'')) LIKE ? ESCAPE '\\')");
    const q = `%${String(filters.q).replace(/[\\%_]/g, (c) => '\\' + c).toLowerCase()}%`;
    params.push(q, q, q);
  }
  const sql = `${LIST_SQL}${where.length ? ` WHERE ${where.join(' AND ')}` : ''} ORDER BY l.updated_at DESC, l.id DESC`;
  const rows = db.all(sql, params).map((row) => decorate(row));
  // O filtro de parados aplica a MESMA regra dos alertas (tempo real na
  // etapa e próximo contato vencido), avaliada após a decoração.
  // true → somente paradas; false → somente NÃO paradas; ausente → todas.
  if (filters.stalled === 'true') return rows.filter((row) => row.is_stalled);
  if (filters.stalled === 'false') return rows.filter((row) => !row.is_stalled);
  return rows;
}

function pipelineSummary(filters = {}, now = new Date()) {
  const rows = listLeads(filters);
  const stages = LEAD_STAGES.map((stage) => {
    const items = rows.filter((row) => row.stage === stage);
    const valued = items.filter((row) => row.value_cents !== null && row.value_cents !== undefined);
    return {
      stage,
      count: items.length,
      value_cents: valued.length ? valued.reduce((sum, row) => sum + Number(row.value_cents), 0) : null,
      value_count: valued.length,
      items: items.map((row) => row.id),
    };
  });
  const open = rows.filter((row) => !isTerminalStage(row.stage));
  const decoratedOpen = open.map((row) => decorate(row, now));
  const openValued = open.filter((row) => row.value_cents !== null && row.value_cents !== undefined);
  return {
    stages,
    total: rows.length,
    open_count: open.length,
    open_value_cents: openValued.length ? openValued.reduce((sum, row) => sum + Number(row.value_cents), 0) : null,
    open_value_count: openValued.length,
    closed_count: rows.filter((row) => row.stage === 'fechado').length,
    lost_count: rows.filter((row) => row.stage === 'perdido').length,
    stalled: decoratedOpen.filter((row) => row.is_stalled).map((row) => ({
      id: row.id, company: row.company, name: row.name, stage: row.stage,
      next_contact_at: row.next_contact_at, days_in_stage: row.days_in_stage,
      stalled_reason: row.stalled_reason,
    })),
    rule: {
      period_field: 'created_at',
      value_field: 'COALESCE(negotiated_value_cents, estimated_value_cents)',
      open_stages: LEAD_STAGES.filter((stage) => !['fechado', 'perdido'].includes(stage)),
      stalled: 'next_contact_at no passado; ou sem próximo contato há 7 dias; ou 14 dias sem movimentação',
      timezone: TIME_ZONE,
    },
  };
}

module.exports = { normalizeLeadFilters, LIST_SQL, decorate, getLead, listLeads, pipelineSummary, asDate };
