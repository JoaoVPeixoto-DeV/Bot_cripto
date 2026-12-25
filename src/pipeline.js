'use strict';
/* Regras do funil comercial. Os IDs antigos são mantidos por compatibilidade. */

const LEAD_STAGES = Object.freeze([
  'novo', 'contato', 'qualificado', 'reuniao_briefing',
  'proposta', 'negociacao', 'fechado', 'perdido',
]);

const STAGE_ALIASES = Object.freeze({
  novo: 'novo', pesquisa: 'novo',
  contato: 'contato', contato_iniciado: 'contato',
  qualificado: 'qualificado',
  reuniao: 'reuniao_briefing', reuniao_briefing: 'reuniao_briefing',
  proposta: 'proposta', proposta_enviada: 'proposta',
  negociacao: 'negociacao',
  fechado: 'fechado', ganho: 'fechado',
  perdido: 'perdido',
});

const TRANSITIONS = Object.freeze({
  novo: ['contato', 'qualificado', 'perdido'],
  contato: ['novo', 'qualificado', 'reuniao_briefing', 'perdido'],
  qualificado: ['contato', 'reuniao_briefing', 'proposta', 'perdido'],
  reuniao_briefing: ['qualificado', 'proposta', 'negociacao', 'perdido'],
  proposta: ['reuniao_briefing', 'negociacao', 'fechado', 'perdido'],
  negociacao: ['proposta', 'fechado', 'perdido'],
  fechado: ['negociacao'],
  perdido: ['novo', 'contato'],
});

function normalizeLeadStage(value) {
  if (typeof value !== 'string') return null;
  return STAGE_ALIASES[value.trim()] || null;
}

function isLeadStage(value) {
  return LEAD_STAGES.includes(value);
}

function allowedTransitions(stage) {
  const normalized = normalizeLeadStage(stage);
  return normalized ? [...TRANSITIONS[normalized]] : [];
}

function canTransition(from, to) {
  const current = normalizeLeadStage(from);
  const target = normalizeLeadStage(to);
  return Boolean(current && target && current !== target && TRANSITIONS[current].includes(target));
}

function isTerminalStage(stage) {
  return ['fechado', 'perdido'].includes(normalizeLeadStage(stage));
}

function openValue(lead) {
  if (!lead || isTerminalStage(lead.stage)) return null;
  return lead.negotiated_value_cents ?? lead.estimated_value_cents ?? null;
}

module.exports = {
  LEAD_STAGES, normalizeLeadStage, isLeadStage, allowedTransitions,
  canTransition, isTerminalStage, openValue,
};
