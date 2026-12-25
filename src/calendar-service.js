'use strict';

const db = require('./db');
const {
  TIME_ZONE, parseTimestamp, zonedDateTimeToUtc, formatZoned,
  zonedDayKey, zonedDayStart, zonedDayEnd, nextDay,
} = require('./time');

const STORE_SQL = `
  SELECT e.*, u.name AS responsible_name
  FROM calendar_events e LEFT JOIN users u ON u.id = e.responsible_id`;

function date(value) { return value instanceof Date ? value : parseTimestamp(value); }
function iso(value) { const d = date(value); return d && !Number.isNaN(d.getTime()) ? d.toISOString() : null; }
function addMinutes(value, minutes) { const d = date(value); return d ? new Date(d.getTime() + minutes * 60000) : null; }
function dayStart(value) { return zonedDayStart(value, TIME_ZONE); }
function dayEnd(value) { return zonedDayEnd(value, TIME_ZONE); }

function localEventFields(startAt, endAt, allDay) {
  let endDate = endAt ? zonedDayKey(endAt, TIME_ZONE) : null;
  // No banco, o fim de um dia inteiro é exclusivo (meia-noite do dia seguinte).
  // Na API, end_date é inclusivo para facilitar a leitura e a edição.
  if (allDay && endDate && endAt) {
    const inclusive = new Date(`${endDate}T00:00:00Z`);
    inclusive.setUTCDate(inclusive.getUTCDate() - 1);
    endDate = inclusive.toISOString().slice(0, 10);
  }
  return {
    start_local: startAt ? formatZoned(startAt, TIME_ZONE) : null,
    end_local: endAt ? formatZoned(endAt, TIME_ZONE) : null,
    start_date: startAt ? zonedDayKey(startAt, TIME_ZONE) : null,
    end_date: endDate,
    all_day: Boolean(allDay),
  };
}

function storedEvent(row) {
  if (!row) return null;
  const start = iso(row.start_at); const end = iso(row.end_at);
  return {
    ...row,
    id: Number(row.id), stored_id: Number(row.id), virtual: false, read_only: false,
    start_at: start, end_at: end,
    all_day: Number(row.all_day) === 1,
    is_demo: Number(row.is_demo) === 1,
    // Horário local de São Paulo do lembrete: o front usa este campo (nunca
    // o UTC) para preencher campos datetime-local sem deslocar +3h.
    reminder_local: row.reminder_at ? formatZoned(row.reminder_at, TIME_ZONE) : null,
    ...localEventFields(start, end, row.all_day),
    source: 'calendario',
  };
}

function virtualEvent(base) {
  const start = iso(base.start_at); const end = iso(base.end_at);
  return {
    ...base,
    id: base.id, stored_id: null, virtual: true, read_only: true,
    start_at: start, end_at: end,
    ...localEventFields(start, end, base.all_day),
    is_demo: false,
  };
}

function allDayVirtual(id, title, day, extra) {
  const start = dayStart(day); const end = dayEnd(day);
  if (!start || !end) return null;
  return virtualEvent({ id, title, start_at: start, end_at: end, all_day: true, ...extra });
}

function timedVirtual(id, title, start, extra) {
  const end = addMinutes(start, 30);
  if (!start || !end) return null;
  return virtualEvent({ id, title, start_at: start, end_at: end, all_day: false, ...extra });
}

/** Projeções não persistem linhas: uma tarefa, lead, projeto ou proposta gera
 *  no máximo um evento virtual por responsável/data de origem. */
function derivedEvents() {
  const events = [];
  for (const lead of db.all("SELECT * FROM leads WHERE next_contact_at IS NOT NULL AND stage NOT IN ('fechado','perdido')")) {
    const event = timedVirtual(`lead:${lead.id}:followup`, `Follow-up — ${lead.company}`, lead.next_contact_at, {
      description: lead.needs || lead.notes || 'Próximo contato da oportunidade.',
      responsible_id: lead.responsible_id, category: 'comercial', status: 'agendado',
      lead_id: lead.id, source_type: 'lead', source_id: String(lead.id), source_label: 'Lead',
    });
    if (event) events.push(event);
  }
  for (const task of db.all('SELECT * FROM tasks WHERE due_date IS NOT NULL')) {
    const event = allDayVirtual(`task:${task.id}:due`, `Prazo — ${task.title}`, task.due_date, {
      description: task.description || 'Prazo da tarefa.',
      responsible_id: task.assignee_id, category: 'tarefa',
      status: task.status === 'feito' ? 'concluido' : 'agendado', task_id: task.id,
      source_type: 'task', source_id: String(task.id), source_label: 'Tarefa',
    });
    if (event) events.push(event);
  }
  for (const project of db.all('SELECT * FROM projects WHERE due_date IS NOT NULL')) {
    const event = allDayVirtual(`project:${project.id}:deadline`, `Marco/entrega — ${project.name}`, project.due_date, {
      description: project.description || 'Prazo ou marco do projeto.',
      responsible_id: project.responsible_id, category: 'projeto',
      status: project.status === 'concluido' ? 'concluido' : 'agendado',
      project_id: project.id, client_id: project.client_id,
      source_type: 'project', source_id: String(project.id), source_label: 'Projeto',
    });
    if (event) events.push(event);
  }
  for (const proposal of db.all('SELECT * FROM proposals WHERE valid_until IS NOT NULL')) {
    const event = allDayVirtual(`proposal:${proposal.id}:followup`, `Acompanhamento — ${proposal.title}`, proposal.valid_until, {
      description: 'Validade ou acompanhamento da proposta comercial.',
      responsible_id: null, category: 'comercial',
      status: proposal.status === 'aceita' ? 'concluido' : proposal.status === 'recusada' ? 'cancelado' : 'agendado',
      proposal_id: proposal.id, client_id: proposal.client_id,
      source_type: 'proposal', source_id: String(proposal.id), source_label: 'Proposta',
    });
    if (event) events.push(event);
  }
  return events;
}

/** Chave de supressão: origem + DIA em São Paulo. Um evento manual vinculado
 *  a uma tarefa só esconde o evento derivado daquela tarefa no mesmo dia —
 *  um reagendamento em outra data nunca apaga o prazo original. */
function suppressionKey(event) {
  if (!event.source_type || !event.source_id) return null;
  const day = zonedDayKey(event.start_at, TIME_ZONE);
  return `${event.source_type}:${event.source_id}:${day}`;
}

/** TODAS as chaves de supressão de um evento: além da origem única
 *  (source_type/source_id), cada vínculo presente (lead/task/project/proposal)
 *  suprime o derivado correspondente no mesmo dia. Assim um compromisso
 *  manual ligado a várias entidades evita duplicação de TODOS os derivados
 *  daquele dia — sem esconder derivados de outras origens. */
const DERIVED_LINKS = [
  ['lead_id', 'lead'],
  ['task_id', 'task'],
  ['project_id', 'project'],
  ['proposal_id', 'proposal'],
];

function suppressionKeys(event) {
  const keys = [];
  const key = suppressionKey(event);
  if (key) keys.push(key);
  const day = zonedDayKey(event.start_at, TIME_ZONE);
  if (day) {
    for (const [field, type] of DERIVED_LINKS) {
      if (event[field] !== undefined && event[field] !== null) keys.push(`${type}:${event[field]}:${day}`);
    }
  }
  return keys;
}

function allEvents() {
  const stored = db.all(STORE_SQL).map(storedEvent);
  const storedKeys = new Set(stored.flatMap(suppressionKeys));
  const derived = derivedEvents().filter((event) => !storedKeys.has(suppressionKey(event)));
  return [...stored, ...derived].sort((a, b) => String(a.start_at).localeCompare(String(b.start_at)) || String(a.id).localeCompare(String(b.id)));
}

function filterEvents(events, filters = {}) {
  const from = filters.from ? date(filters.from) : null;
  const to = filters.to ? date(filters.to) : null;
  return events.filter((event) => {
    if (filters.category && event.category !== filters.category) return false;
    if (filters.responsible_id && Number(event.responsible_id) !== Number(filters.responsible_id)) return false;
    if (filters.status && event.status !== filters.status) return false;
    if (filters.q) {
      const q = String(filters.q).toLowerCase();
      if (!`${event.title || ''} ${event.description || ''}`.toLowerCase().includes(q)) return false;
    }
    const start = date(event.start_at); const end = date(event.end_at);
    if (from && end && end < from) return false;
    if (to && start && start >= to) return false;
    return true;
  });
}

function overlaps(a, b) {
  const aStart = date(a.start_at)?.getTime(); const aEnd = date(a.end_at)?.getTime();
  const bStart = date(b.start_at)?.getTime(); const bEnd = date(b.end_at)?.getTime();
  if ([aStart, aEnd, bStart, bEnd].some((n) => n === undefined)) return false;
  return aStart < bEnd && bStart < aEnd;
}

function findConflicts(events) {
  const active = events.filter((event) => event.status !== 'cancelado');
  const conflicts = [];
  const seen = new Set();
  for (let i = 0; i < active.length; i += 1) {
    for (let j = i + 1; j < active.length; j += 1) {
      const a = active[i]; const b = active[j];
      // Só comparamos eventos do MESMO responsável identificado. Dois eventos
      // sem responsável (null) NÃO são conflito: não pertencem ao mesmo dono.
      if (a.responsible_id == null || b.responsible_id == null) continue;
      if (Number(a.responsible_id) !== Number(b.responsible_id)) continue;
      if (!overlaps(a, b)) continue;
      const key = [a.id, b.id].sort().join('|');
      if (seen.has(key)) continue;
      seen.add(key);
      conflicts.push({
        ids: [a.id, b.id], titles: [a.title, b.title], responsible_id: a.responsible_id || null,
        start_at: a.start_at < b.start_at ? a.start_at : b.start_at,
        end_at: a.end_at > b.end_at ? a.end_at : b.end_at,
      });
    }
  }
  return conflicts;
}

function upcoming(events, now = new Date(), limit = 8) {
  return events.filter((event) => event.status !== 'cancelado' && date(event.end_at) >= now)
    .sort((a, b) => String(a.start_at).localeCompare(String(b.start_at))).slice(0, limit);
}

function overdue(events, now = new Date()) {
  const today = zonedDayKey(now, TIME_ZONE);
  return events.filter((event) => {
    if (['cancelado', 'concluido'].includes(event.status)) return false;
    if (event.all_day) return event.end_date && event.end_date <= today && date(event.end_at) < now;
    return date(event.end_at) < now;
  }).sort((a, b) => String(a.end_at).localeCompare(String(b.end_at)));
}

/** Lembretes configurados que vencem nas próximas 24h ou venceram há menos
 *  de 48h, de eventos ainda em aberto. NÃO é uma lista de "notificações
 *  entregues" — nenhum envio externo acontece; a entrega in-app é o banner. */
function reminders(events, now = new Date()) {
  const min = now.getTime() - 48 * 3600000;
  const max = now.getTime() + 24 * 3600000;
  return events.filter((event) => {
    if (['cancelado', 'concluido'].includes(event.status)) return false;
    const at = date(event.reminder_at);
    if (!at) return false;
    return at.getTime() >= min && at.getTime() <= max;
  }).sort((a, b) => String(a.reminder_at).localeCompare(String(b.reminder_at)));
}

function getStored(id) { return storedEvent(db.get(`${STORE_SQL} WHERE e.id = ?`, [id])); }

module.exports = {
  STORE_SQL, storedEvent, derivedEvents, allEvents, filterEvents, findConflicts,
  upcoming, overdue, reminders, suppressionKey, suppressionKeys, getStored, dayStart, dayEnd, iso, date,
};
