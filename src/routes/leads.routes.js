'use strict';
/* Pipeline comercial: CRUD, transições, alertas e conversão explícita. */

const express = require('express');
const db = require('../db');
const audit = require('../audit');
const { validateBody, schemas, ValidationError } = require('../validation');
const { normalizeLeadStage, canTransition, isTerminalStage, LEAD_STAGES } = require('../pipeline');
const { normalizeLeadFilters } = require('../lead-service');
const { getLead, listLeads, decorate } = require('../lead-service');

const router = express.Router();

function idOf(value) {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
}

function nowIso() { return new Date().toISOString(); }

function assertResponsible(responsibleId) {
  if (!responsibleId) return null;
  return db.get('SELECT id FROM users WHERE id = ? AND active = 1', [responsibleId])
    ? null : 'Responsável não existe ou está inativo.';
}

function leadValues(data, current = {}) {
  const stage = data.stage || current.stage || 'novo';
  return {
    name: data.name,
    company: data.company,
    email: data.email ?? null,
    phone: data.phone ?? null,
    city: data.city ?? null,
    stage,
    score: data.score ?? current.score ?? 0,
    source: data.source ?? null,
    digital_eval: data.digital_eval ?? null,
    needs: data.needs ?? null,
    first_contact_at: data.first_contact_at ?? null,
    notes: data.notes ?? null,
    estimated_value_cents: data.estimated_value_cents ?? null,
    negotiated_value_cents: data.negotiated_value_cents ?? null,
    responsible_id: data.responsible_id ?? null,
    next_contact_at: data.next_contact_at ?? null,
    loss_reason: data.loss_reason ?? current.loss_reason ?? null,
    service_desired: data.service_desired ?? null,
  };
}

function localDateTimeToIso(value) {
  if (!value) return null;
  // O campo é local de São Paulo; o armazenamento fica em UTC.
  const { zonedDateTimeToUtc } = require('../time');
  return zonedDateTimeToUtc(value)?.toISOString() || null;
}

function validateLeadReferences(data) {
  const responsibleError = assertResponsible(data.responsible_id);
  if (responsibleError) return { responsible_id: responsibleError };
  return null;
}

function checkTransition(current, next, lossReason) {
  const from = normalizeLeadStage(current.stage || current);
  const to = normalizeLeadStage(next);
  if (!to || !LEAD_STAGES.includes(to)) return 'Etapa inválida.';
  if (from === to) return null;
  if (to === 'fechado') return 'Para marcar como ganho, use a ação Converter em cliente.';
  if (to === 'perdido' && !String(lossReason || '').trim()) return 'Informe o motivo da perda.';
  if (!canTransition(from, to)) return `Transição de ${from} para ${to} não permitida.`;
  return null;
}

function auditEntity(lead) {
  return { id: lead.id, entity_type: 'lead', name: lead.company || lead.name };
}

router.get('/', (req, res) => {
  // Mesma validação das rotas de pipeline (422 para filtros inválidos).
  const rows = listLeads(normalizeLeadFilters(req.query));
  res.json(rows);
});

router.post('/', (req, res) => {
  const data = validateBody(req.body, schemas.lead);
  const stage = data.stage || 'novo';
  if (stage === 'fechado') return res.status(409).json({ error: 'Para marcar como ganho, use a ação Converter em cliente.' });
  if (stage === 'perdido' && !String(data.loss_reason || '').trim()) return res.status(422).json({ error: 'Informe o motivo da perda.' });
  const refError = validateLeadReferences(data);
  if (refError) return res.status(422).json({ error: 'Referência inválida.', fields: refError });
  const values = leadValues(data);
  values.next_contact_at = localDateTimeToIso(values.next_contact_at);
  let id;
  db.transaction(() => {
    const result = db.run(`INSERT INTO leads
      (name, company, email, phone, city, stage, score, source, digital_eval, needs,
       first_contact_at, notes, estimated_value_cents, negotiated_value_cents, responsible_id,
       next_contact_at, loss_reason, service_desired, stage_entered_at, stage_original, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [
      values.name, values.company, values.email, values.phone, values.city, values.stage, values.score,
      values.source, values.digital_eval, values.needs, values.first_contact_at, values.notes,
      values.estimated_value_cents, values.negotiated_value_cents, values.responsible_id,
      values.next_contact_at, values.loss_reason, values.service_desired, nowIso(), values.stage, nowIso(),
    ]);
    id = result.lastInsertRowid;
    const created = getLead(id);
    audit.record(req, 'created', 'leads', auditEntity(created), {
      after: created, summary: `Lead ${created.company} criado em ${created.stage}.`,
    });
  });
  res.status(201).json(getLead(id));
});

router.get('/:id', (req, res) => {
  const id = idOf(req.params.id);
  const lead = id ? getLead(id) : null;
  if (!lead) return res.status(404).json({ error: 'Lead não encontrado.' });
  lead.proposals = db.all('SELECT * FROM proposals WHERE lead_id = ? ORDER BY updated_at DESC', [id]);
  lead.client = lead.client_id ? db.get('SELECT id, name, company, email, phone, city, status FROM clients WHERE id = ?', [lead.client_id]) : null;
  lead.history = audit.list({ entity_type: 'lead', entity_id: String(id), limit: 100 }).items;
  lead.allowed_transitions = LEAD_STAGES.filter((stage) => stage !== lead.stage && canTransition(lead.stage, stage));
  res.json(lead);
});

router.put('/:id', (req, res) => {
  const id = idOf(req.params.id);
  const current = id ? getLead(id) : null;
  if (!current) return res.status(404).json({ error: 'Lead não encontrado.' });
  const data = validateBody(req.body, schemas.lead);
  const values = leadValues(data, current);
  const transitionError = checkTransition(current, values.stage, values.loss_reason);
  if (transitionError) return res.status(409).json({ error: transitionError });
  const refError = validateLeadReferences(data);
  if (refError) return res.status(422).json({ error: 'Referência inválida.', fields: refError });
  // Campo omitido mantém o valor atual; null ou "" limpa (permite remover
  // o próximo contato sem apagar outros dados do lead).
  if (req.body && Object.prototype.hasOwnProperty.call(req.body, 'next_contact_at')) {
    values.next_contact_at = data.next_contact_at ? localDateTimeToIso(data.next_contact_at) : null;
  } else {
    values.next_contact_at = current.next_contact_at;
  }
  // Sair de perdido limpa o motivo da perda (a perda terminou).
  if (current.stage === 'perdido' && values.stage !== 'perdido') values.loss_reason = null;
  db.transaction(() => {
    db.run(`UPDATE leads SET name=?, company=?, email=?, phone=?, city=?, stage=?, score=?, source=?,
      digital_eval=?, needs=?, first_contact_at=?, notes=?, estimated_value_cents=?, negotiated_value_cents=?,
      responsible_id=?, next_contact_at=?, loss_reason=?, service_desired=?, stage_entered_at=?, updated_at=?
      WHERE id=?`, [
      values.name, values.company, values.email, values.phone, values.city, values.stage, values.score,
      values.source, values.digital_eval, values.needs, values.first_contact_at, values.notes,
      values.estimated_value_cents, values.negotiated_value_cents, values.responsible_id,
      values.next_contact_at, values.loss_reason, values.service_desired,
      values.stage !== current.stage ? nowIso() : current.stage_entered_at, nowIso(), id,
    ]);
    const updated = getLead(id);
    audit.record(req, values.stage !== current.stage ? 'stage_changed' : 'updated', 'leads', auditEntity(updated), {
      before: current, after: updated,
      summary: values.stage !== current.stage ? `Etapa alterada de ${current.stage} para ${values.stage}.` : `Lead ${updated.company} atualizado.`,
    });
  });
  res.json(getLead(id));
});

router.patch('/:id/stage', (req, res) => {
  const id = idOf(req.params.id);
  const current = id ? getLead(id) : null;
  if (!current) return res.status(404).json({ error: 'Lead não encontrado.' });
  const stage = normalizeLeadStage(req.body && req.body.stage);
  if (!stage) return res.status(422).json({ error: 'Etapa inválida.' });
  let lossReason = req.body && req.body.loss_reason !== undefined ? req.body.loss_reason : current.loss_reason;
  if (current.stage === 'perdido' && stage !== 'perdido') lossReason = null;
  const error = checkTransition(current, stage, lossReason);
  if (error) return res.status(409).json({ error: error });
  if (stage === current.stage) return res.json(current);
  db.transaction(() => {
    db.run('UPDATE leads SET stage=?, loss_reason=?, stage_entered_at=?, updated_at=? WHERE id=?', [stage, lossReason || null, nowIso(), nowIso(), id]);
    const updated = getLead(id);
    audit.record(req, 'stage_changed', 'leads', auditEntity(updated), {
      before: current, after: updated, summary: `Etapa alterada de ${current.stage} para ${stage}.`,
    });
  });
  res.json(getLead(id));
});

/** Conversão explícita: reutiliza cliente por ID ou correspondência exata. */
router.post('/:id/convert', (req, res) => {
  const id = idOf(req.params.id);
  const lead = id ? getLead(id) : null;
  if (!lead) return res.status(404).json({ error: 'Lead não encontrado.' });
  if (lead.client_id) return res.status(409).json({ error: 'Este lead já está vinculado a um cliente.' });
  const data = validateBody(req.body || {}, {
    client_id: { type: 'int', min: 1, nullable: true },
    negotiated_value_cents: { type: 'int', min: 0, nullable: true },
    name: { type: 'string', max: 120, nullable: true },
    company: { type: 'string', max: 120, nullable: true },
    email: { type: 'string', max: 160, email: true, nullable: true },
    phone: { type: 'string', max: 30, nullable: true },
    city: { type: 'string', max: 80, nullable: true },
  });
  let client = null;
  let createdClient = false;
  db.transaction(() => {
    if (data.client_id) {
      client = db.get('SELECT * FROM clients WHERE id = ?', [data.client_id]);
      if (!client) throw new ValidationError({ client_id: 'Cliente associado não existe.' });
    } else {
      const email = data.email || lead.email;
      const company = data.company || lead.company;
      client = email
        ? db.get('SELECT * FROM clients WHERE LOWER(email) = LOWER(?) LIMIT 1', [email])
        : db.get('SELECT * FROM clients WHERE LOWER(company) = LOWER(?) LIMIT 1', [company]);
      if (!client && !email) client = db.get('SELECT * FROM clients WHERE LOWER(company) = LOWER(?) LIMIT 1', [company]);
      if (!client) {
        const result = db.run(`INSERT INTO clients (name, company, email, phone, city, status, origin, notes)
          VALUES (?, ?, ?, ?, ?, 'ativo', 'outro', ?)`, [
          data.name || lead.name, company, email || null, data.phone || lead.phone || null,
          data.city || lead.city || null, `Convertido do lead #${lead.id}.`,
        ]);
        client = db.get('SELECT * FROM clients WHERE id = ?', [result.lastInsertRowid]);
        createdClient = true;
      }
    }
    const value = data.negotiated_value_cents ?? lead.negotiated_value_cents ?? lead.estimated_value_cents;
    db.run(`UPDATE leads SET stage='fechado', client_id=?, negotiated_value_cents=?, loss_reason=NULL,
      stage_entered_at=?, updated_at=? WHERE id=?`, [client.id, value ?? null, nowIso(), nowIso(), id]);
    const updated = getLead(id);
    audit.record(req, 'converted', 'leads', auditEntity(updated), {
      before: { lead, client_id: lead.client_id }, after: { lead: updated, client },
      summary: `Lead #${id} convertido explicitamente no cliente #${client.id}.`,
    });
  });
  res.json({ converted: true, createdClient, lead: getLead(id), client: db.get('SELECT id, name, company, email, phone, city, status FROM clients WHERE id = ?', [client.id]) });
});

router.delete('/:id', (req, res) => {
  const id = idOf(req.params.id);
  const current = id ? getLead(id) : null;
  if (!current) return res.status(404).json({ error: 'Lead não encontrado.' });
  const linked = db.get('SELECT COUNT(*) AS n FROM proposals WHERE lead_id = ?', [id]).n + (current.client_id ? 1 : 0);
  if (linked > 0) return res.status(409).json({ error: 'Lead possui cliente ou proposals vinculadas; preserve o histórico.' });
  db.transaction(() => {
    db.run('DELETE FROM leads WHERE id = ?', [id]);
    audit.record(req, 'deleted', 'leads', auditEntity(current), { before: current, summary: `Lead #${id} excluído.` });
  });
  res.status(204).end();
});

module.exports = router;
