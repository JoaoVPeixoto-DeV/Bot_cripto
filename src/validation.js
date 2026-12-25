'use strict';
/* Validação server-side com WHITELIST: aceita só os campos do schema,
   confere tipo, tamanho, formato de data/e-mail e valores de enum.
   Qualquer erro vira ValidationError (HTTP 422) com { campo: mensagem }.
   O front valida para UX, mas é o BACKEND que decide o que é válido. */

/**
 * Validação server-side. Princípio: whitelist de campos + tipos + enums + tamanhos.
 * Nada do que chega no corpo da requisição é confiável.
 */
const config = require('./config');

class ValidationError extends Error {
  constructor(fields) {
    super('Dados inválidos');
    this.status = 422;
    this.fields = fields; // { campo: mensagem }
  }
}

function isEmail(v) { return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v); }

/**
 * Escapa os curingas do LIKE (% e _) para que a busca literal não vire
 * varredura de dados: usa-se com `LIKE ? ESCAPE '\'` nas consultas.
 */
function escapeLike(v) {
  return String(v).replace(/[\\%_]/g, (ch) => '\\' + ch);
}
function isDate(v) {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(v + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

function isDateTimeLocal(v) {
  if (typeof v !== 'string') return false;
  const match = v.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (!match || !isDate(match[1])) return false;
  return Number(match[2]) <= 23 && Number(match[3]) <= 59 && Number(match[4] || 0) <= 59;
}

/**
 * Sanitiza e valida um corpo conforme um schema:
 * { campo: { required, type: 'string'|'int'|'date'|'enum', max, min, values, nullable } }
 * Retorna o objeto limpo (somente campos do schema).
 */
function validateBody(body, schema) {
  const errors = {};
  const out = {};
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new ValidationError({ body: 'Corpo da requisição inválido.' });
  }
  for (const [field, rule] of Object.entries(schema)) {
    let v = body[field];
    if (v === undefined || v === null || (typeof v === 'string' && v.trim() === '')) {
      if (rule.required) errors[field] = 'Campo obrigatório.';
      else if (rule.nullable) out[field] = null;
      continue;
    }
    if (rule.type === 'string') {
      if (typeof v !== 'string') { errors[field] = 'Deve ser texto.'; continue; }
      v = v.trim();
      if (rule.minLength && v.length < rule.minLength) { errors[field] = `Mínimo de ${rule.minLength} caracteres.`; continue; }
      if (rule.max && v.length > rule.max) { errors[field] = `Máximo de ${rule.max} caracteres.`; continue; }
      if (rule.email && !isEmail(v)) { errors[field] = 'E-mail inválido.'; continue; }
      out[field] = v;
    } else if (rule.type === 'boolean') {
      if (typeof v === 'boolean') out[field] = v;
      else if (v === 1 || v === '1' || v === 'true') out[field] = true;
      else if (v === 0 || v === '0' || v === 'false') out[field] = false;
      else errors[field] = 'Deve ser verdadeiro ou falso.';
    } else if (rule.type === 'int') {
      const n = Number(v);
      if (!Number.isInteger(n)) { errors[field] = 'Deve ser um número inteiro.'; continue; }
      if (rule.min !== undefined && n < rule.min) { errors[field] = `Valor mínimo: ${rule.min}.`; continue; }
      if (rule.max !== undefined && n > rule.max) { errors[field] = `Valor máximo: ${rule.max}.`; continue; }
      out[field] = n;
    } else if (rule.type === 'date') {
      if (!isDate(v)) { errors[field] = 'Data inválida (use AAAA-MM-DD).'; continue; }
      out[field] = v;
    } else if (rule.type === 'datetime') {
      if (!isDateTimeLocal(v)) { errors[field] = 'Data/hora inválida (use AAAA-MM-DDTHH:MM).'; continue; }
      out[field] = v;
    } else if (rule.type === 'enum') {
      if (!rule.values.includes(v)) { errors[field] = 'Valor não permitido.'; continue; }
      out[field] = v;
    }
  }
  if (Object.keys(errors).length) throw new ValidationError(errors);
  return out;
}

const schemas = {
  userCreate: {
    name:     { required: true, type: 'string', max: 120 },
    email:    { required: true, type: 'string', max: 160, email: true },
    password: { required: true, type: 'string', minLength: 8, max: 128 },
    role:     { type: 'enum', values: config.enums.userRoles },
  },
  userUpdate: {
    name:   { required: true, type: 'string', max: 120 },
    email:  { required: true, type: 'string', max: 160, email: true },
    role:   { required: true, type: 'enum', values: config.enums.userRoles },
    active: { required: true, type: 'boolean' },
  },
  userPassword: {
    password: { required: true, type: 'string', minLength: 8, max: 128 },
  },
  client: {
    name:    { required: true, type: 'string', max: 120 },
    company: { required: true, type: 'string', max: 120 },
    email:   { type: 'string', max: 160, email: true, nullable: true },
    phone:   { type: 'string', max: 30, nullable: true },
    city:    { type: 'string', max: 80, nullable: true },
    status:  { type: 'enum', values: config.enums.clientStatus, nullable: true },
    origin:  { type: 'enum', values: config.enums.clientOrigin, nullable: true },
    notes:   { type: 'string', max: 2000, nullable: true },
  },
  lead: {
    name:             { required: true, type: 'string', max: 120 },
    company:          { required: true, type: 'string', max: 120 },
    email:            { type: 'string', max: 160, email: true, nullable: true },
    phone:            { type: 'string', max: 30, nullable: true },
    city:             { type: 'string', max: 80, nullable: true },
    stage:            { type: 'enum', values: config.enums.leadStage, nullable: true },
    score:            { type: 'int', min: 0, max: 100, nullable: true },
    estimated_value_cents:  { type: 'int', min: 0, nullable: true },
    negotiated_value_cents: { type: 'int', min: 0, nullable: true },
    responsible_id:   { type: 'int', min: 1, nullable: true },
    next_contact_at:  { type: 'datetime', nullable: true },
    loss_reason:      { type: 'string', max: 2000, nullable: true },
    service_desired:  { type: 'string', max: 2000, nullable: true },
    source:           { type: 'string', max: 80, nullable: true },
    digital_eval:      { type: 'string', max: 2000, nullable: true },
    needs:            { type: 'string', max: 2000, nullable: true },
    first_contact_at:  { type: 'date', nullable: true },
    notes:            { type: 'string', max: 2000, nullable: true },
  },
  project: {
    name:           { required: true, type: 'string', max: 140 },
    client_id:      { required: true, type: 'int', min: 1 },
    description:    { type: 'string', max: 3000, nullable: true },
    value_cents:     { required: true, type: 'int', min: 0 },
    start_date:      { type: 'date', nullable: true },
    due_date:        { type: 'date', nullable: true },
    status:          { type: 'enum', values: config.enums.projectStatus, nullable: true },
    responsible_id:  { type: 'int', min: 1, nullable: true },
  },
  task: {
    title:        { required: true, type: 'string', max: 160 },
    description:  { type: 'string', max: 2000, nullable: true },
    project_id:   { type: 'int', min: 1, nullable: true },
    assignee_id:  { type: 'int', min: 1, nullable: true },
    priority:     { type: 'enum', values: config.enums.taskPriority, nullable: true },
    due_date:     { type: 'date', nullable: true },
    status:       { type: 'enum', values: config.enums.taskStatus, nullable: true },
  },
  finance: {
    type:         { required: true, type: 'enum', values: config.enums.financeType },
    category:     { required: true, type: 'string', max: 60 },
    description:  { required: true, type: 'string', max: 200 },
    amount_cents: { required: true, type: 'int', min: 1 },
    status:       { type: 'enum', values: config.enums.financeStatus, nullable: true },
    due_date:     { type: 'date', nullable: true },
    paid_date:    { type: 'date', nullable: true },
    client_id:    { type: 'int', min: 1, nullable: true },
    project_id:   { type: 'int', min: 1, nullable: true },
  },
  calendarEvent: {
    title:          { required: true, type: 'string', max: 160 },
    description:    { type: 'string', max: 3000, nullable: true },
    start_at:       { type: 'datetime', nullable: true },
    end_at:         { type: 'datetime', nullable: true },
    start_date:     { type: 'date', nullable: true },
    end_date:       { type: 'date', nullable: true },
    all_day:        { type: 'boolean', nullable: true },
    responsible_id: { type: 'int', min: 1, nullable: true },
    category:       { type: 'enum', values: config.enums.calendarCategory, nullable: true },
    status:         { type: 'enum', values: config.enums.calendarStatus, nullable: true },
    reminder_at:    { type: 'datetime', nullable: true },
    lead_id:        { type: 'int', min: 1, nullable: true },
    client_id:      { type: 'int', min: 1, nullable: true },
    project_id:     { type: 'int', min: 1, nullable: true },
    task_id:        { type: 'int', min: 1, nullable: true },
    proposal_id:    { type: 'int', min: 1, nullable: true },
    is_demo:        { type: 'boolean', nullable: true },
  },
  proposal: {
    client_id:      { required: true, type: 'int', min: 1 },
    lead_id:        { type: 'int', min: 1, nullable: true },
    title:          { required: true, type: 'string', max: 140 },
    service:        { required: true, type: 'string', max: 200 },
    scope:          { type: 'string', max: 3000, nullable: true },
    deliverables:   { type: 'string', max: 3000, nullable: true },
    estimated_days: { type: 'int', min: 1, max: 3650, nullable: true },
    value_cents:     { required: true, type: 'int', min: 0 },
    terms:          { type: 'string', max: 2000, nullable: true },
    valid_until:     { type: 'date', nullable: true },
    status:         { type: 'enum', values: config.enums.proposalStatus, nullable: true },
  },
};

module.exports = { ValidationError, validateBody, schemas, isEmail, isDate, isDateTimeLocal, escapeLike };
