'use strict';

const express = require('express');
const db = require('../db');
const audit = require('../audit');
const config = require('../config');
const { validateBody, schemas, ValidationError } = require('../validation');
const {
  TIME_ZONE, zonedDateTimeToUtc, zonedDayStart, zonedDayEnd, nextDay,
  formatZoned, zonedDayKey, parseTimestamp,
} = require('../time');
const service = require('../calendar-service');

const router = express.Router();
const LINK_FIELDS = [
  ['lead_id', 'lead', 'leads'], ['client_id', 'client', 'clients'],
  ['project_id', 'project', 'projects'], ['task_id', 'task', 'tasks'],
  ['proposal_id', 'proposal', 'proposals'],
];

function idOf(value) { const id = Number(value); return Number.isInteger(id) && id > 0 ? id : null; }
function nowIso() { return new Date().toISOString(); }

function invalid(message, field) { throw new ValidationError(field ? { [field]: message } : { body: message }); }

function boundary(value, end = false) {
  if (!value) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const result = end ? service.dayEnd(value) : service.dayStart(value);
    if (!result) invalid('Data inválida.', end ? 'to' : 'from');
    return result;
  }
  const parsed = parseTimestamp(value);
  if (!parsed) invalid('Período inválido.', end ? 'to' : 'from');
  return parsed;
}

function queryFilters(req) {
  const { category, responsible_id, status, q, from, to } = req.query;
  if (category && !config.enums.calendarCategory.includes(category)) invalid('Categoria inválida.', 'category');
  if (status && !config.enums.calendarStatus.includes(status)) invalid('Status inválido.', 'status');
  // Responsável: inteiro positivo — nunca cruza NaN/lixo para os filtros.
  let responsible = null;
  if (responsible_id !== undefined && responsible_id !== null && String(responsible_id).trim() !== '') {
    if (!/^\d+$/.test(String(responsible_id).trim()) || Number(responsible_id) < 1) {
      invalid('Responsável inválido.', 'responsible_id');
    }
    responsible = Number(responsible_id);
  }
  // Pesquisa textual: limitada, sem curingas cegos.
  let query = null;
  if (q !== undefined && q !== null && String(q).trim() !== '') {
    const text = String(q).trim();
    if (text.length > 120) invalid('Pesquisa com no máximo 120 caracteres.', 'q');
    query = text;
  }
  // Datas puras são interpretadas em America/Sao_Paulo (boundary usa
  // dayStart/dayEnd do fuso); inválidas/inexistentes (31/02) já viram 422.
  const fromBoundary = boundary(from);
  const toBoundary = boundary(to, true);
  if (fromBoundary && toBoundary && fromBoundary > toBoundary) invalid('Data inicial posterior à final.', 'from');
  return {
    category, responsible_id: responsible, status, q: query,
    from: fromBoundary, to: toBoundary,
  };
}

function assertReferences(data) {
  if (data.responsible_id && !db.get('SELECT id FROM users WHERE id=? AND active=1', [data.responsible_id])) {
    invalid('Responsável não existe ou está inativo.', 'responsible_id');
  }
  for (const [field, , table] of LINK_FIELDS) {
    if (data[field] && !db.get(`SELECT id FROM ${table} WHERE id=?`, [data[field]])) invalid('Vínculo não existe.', field);
  }
}

function sourceFor(data) {
  const links = LINK_FIELDS.filter(([field]) => data[field]);
  if (links.length !== 1) return [null, null];
  const [field, type] = links[0];
  return [type, String(data[field])];
}

function normalizeEvent(data, current = null) {
  const allDay = data.all_day !== undefined ? data.all_day : current ? Boolean(current.all_day) : false;
  let start = null; let end = null; let startDate = null; let endDate = null;
  if (allDay) {
    startDate = data.start_date || (data.start_at ? data.start_at.slice(0, 10) : null) || current?.start_date || null;
    endDate = data.end_date || (data.end_at ? data.end_at.slice(0, 10) : null) || current?.end_date || startDate;
    if (!startDate || !endDate || endDate < startDate) invalid('Informe um período de dia inteiro válido.', 'start_date');
    start = zonedDayStart(startDate, TIME_ZONE);
    end = zonedDayEnd(endDate, TIME_ZONE);
  } else {
    const startLocal = data.start_at || current?.start_local;
    const endLocal = data.end_at || current?.end_local;
    if (!startLocal || !endLocal) invalid('Informe início e fim do evento.', 'start_at');
    start = zonedDateTimeToUtc(startLocal, TIME_ZONE);
    end = zonedDateTimeToUtc(endLocal, TIME_ZONE);
    if (!start || !end || end <= start) invalid('O fim deve ser posterior ao início.', 'end_at');
  }
  if (!start || !end) invalid('Data/hora inválida.', 'start_at');
  const reminder = data.reminder_at !== undefined ? data.reminder_at : current?.reminder_local || null;
  const reminderAt = reminder ? zonedDateTimeToUtc(reminder, TIME_ZONE) : null;
  if (reminder && !reminderAt) invalid('Lembrete inválido.', 'reminder_at');
  return {
    title: data.title || current?.title,
    description: data.description !== undefined ? data.description : current?.description || null,
    start_at: start.toISOString(), end_at: end.toISOString(), all_day: allDay ? 1 : 0,
    start_date: startDate || zonedDayKey(start, TIME_ZONE),
    end_date: endDate || zonedDayKey(end, TIME_ZONE),
    responsible_id: data.responsible_id !== undefined ? data.responsible_id : current?.responsible_id || null,
    category: data.category || current?.category || 'comercial',
    status: data.status || current?.status || 'agendado',
    reminder_at: reminderAt ? reminderAt.toISOString() : null,
    reminder_local: reminderAt ? formatZoned(reminderAt, TIME_ZONE) : null,
    lead_id: data.lead_id !== undefined ? data.lead_id : current?.lead_id || null,
    client_id: data.client_id !== undefined ? data.client_id : current?.client_id || null,
    project_id: data.project_id !== undefined ? data.project_id : current?.project_id || null,
    task_id: data.task_id !== undefined ? data.task_id : current?.task_id || null,
    proposal_id: data.proposal_id !== undefined ? data.proposal_id : current?.proposal_id || null,
    // Classificação demo é do backend: criação sempre real (0); edição
    // preserva a marcação existente. Payload is_demo é ignorado.
    is_demo: current ? current.is_demo : 0,
  };
}

function eventEntity(event) {
  return { id: event.stored_id || event.id, entity_type: 'calendar_event', name: event.title };
}

function eventValues(event) {
  return [
    event.title, event.description, event.start_at, event.end_at, event.all_day,
    event.responsible_id, event.category, event.status, event.reminder_at,
    event.lead_id, event.client_id, event.project_id, event.task_id, event.proposal_id,
  ];
}

router.get('/events', (req, res) => {
  const events = service.filterEvents(service.allEvents(), queryFilters(req));
  res.json(events);
});

router.get('/', (req, res) => {
  const filters = queryFilters(req);
  const events = service.filterEvents(service.allEvents(), filters);
  const now = new Date();
  res.json({
    events,
    upcoming: service.upcoming(events, now),
    conflicts: service.findConflicts(events),
    overdue: service.overdue(events, now),
    timezone: TIME_ZONE,
    generated_events: events.filter((event) => event.virtual).length,
    stored_events: events.filter((event) => !event.virtual).length,
    filters: { category: filters.category || null, responsible_id: filters.responsible_id || null, status: filters.status || null, q: filters.q || null },
  });
});

/** Lembretes do dia/vencidos recentes (banner in-app). Honesto: lista
 *  lembretes CONFIGURADOS — nunca afirma que algo foi enviado por e-mail. */
router.get('/reminders', (req, res) => {
  const events = service.allEvents();
  res.json({
    items: service.reminders(events, new Date()),
    generated_at: new Date().toISOString(),
    note: 'Aviso exibido apenas dentro do aplicativo; nenhum envio externo foi executado.',
    timezone: TIME_ZONE,
  });
});

router.get('/events/:id', (req, res) => {
  const event = service.allEvents().find((item) => String(item.id) === String(req.params.id));
  if (!event) return res.status(404).json({ error: 'Evento não encontrado.' });
  res.json(event);
});

/** Eventos de dia inteiro podem chegar com data pura em start_at/end_at;
    move para start_date/end_date antes da validação (que exige hora). */
function prenormalize(data) {
  if (data && typeof data === 'object' && data.all_day) {
    if (typeof data.start_at === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(data.start_at)) {
      data.start_date = data.start_date || data.start_at;
      delete data.start_at;
    }
    if (typeof data.end_at === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(data.end_at)) {
      data.end_date = data.end_date || data.end_at;
      delete data.end_at;
    }
  }
  return data;
}

router.post('/events', (req, res) => {
  const data = validateBody(prenormalize({ ...req.body }), schemas.calendarEvent);
  const event = normalizeEvent(data);
  assertReferences(event);
  const [sourceType, sourceId] = sourceFor(event);
  let id;
  db.transaction(() => {
    const result = db.run(`INSERT INTO calendar_events
      (title, description, start_at, end_at, all_day, responsible_id, category, status, reminder_at,
       lead_id, client_id, project_id, task_id, proposal_id, source_type, source_id, is_demo, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [
      ...eventValues(event), sourceType, sourceId, event.is_demo, nowIso(), nowIso(),
    ]);
    id = result.lastInsertRowid;
    const created = service.getStored(id);
    audit.record(req, 'created', 'calendar', eventEntity(created), { after: created, summary: `Evento ${created.title} criado.` });
  });
  res.status(201).json(service.getStored(id));
});

router.put('/events/:id', (req, res) => {
  const id = idOf(req.params.id);
  const current = id ? service.getStored(id) : null;
  if (!current) return res.status(404).json({ error: 'Evento não encontrado.' });
  const data = validateBody(prenormalize({ ...req.body }), schemas.calendarEvent);
  const event = normalizeEvent(data, current);
  assertReferences(event);
  const [sourceType, sourceId] = sourceFor(event);
  db.transaction(() => {
    db.run(`UPDATE calendar_events SET title=?, description=?, start_at=?, end_at=?, all_day=?, responsible_id=?,
      category=?, status=?, reminder_at=?, lead_id=?, client_id=?, project_id=?, task_id=?, proposal_id=?,
      source_type=?, source_id=?, is_demo=?, updated_at=? WHERE id=?`, [
      ...eventValues(event), sourceType, sourceId, event.is_demo, nowIso(), id,
    ]);
    const updated = service.getStored(id);
    audit.record(req, 'updated', 'calendar', eventEntity(updated), { before: current, after: updated, summary: `Evento ${updated.title} atualizado.` });
  });
  res.json(service.getStored(id));
});

router.patch('/events/:id/status', (req, res) => {
  const id = idOf(req.params.id);
  const current = id ? service.getStored(id) : null;
  if (!current) return res.status(404).json({ error: 'Evento não encontrado.' });
  const status = req.body && req.body.status;
  if (!config.enums.calendarStatus.includes(status)) return res.status(422).json({ error: 'Status inválido.' });
  db.transaction(() => {
    db.run('UPDATE calendar_events SET status=?, updated_at=? WHERE id=?', [status, nowIso(), id]);
    const updated = service.getStored(id);
    audit.record(req, 'status_changed', 'calendar', eventEntity(updated), { before: current, after: updated, summary: `Status do evento alterado para ${status}.` });
  });
  res.json(service.getStored(id));
});

router.delete('/events/:id', (req, res) => {
  const id = idOf(req.params.id);
  const current = id ? service.getStored(id) : null;
  if (!current) return res.status(404).json({ error: 'Evento não encontrado.' });
  db.transaction(() => {
    db.run('DELETE FROM calendar_events WHERE id=?', [id]);
    audit.record(req, 'deleted', 'calendar', eventEntity(current), { before: current, summary: `Evento #${id} excluído.` });
  });
  res.status(204).end();
});

module.exports = router;
