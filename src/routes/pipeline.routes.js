'use strict';

const express = require('express');
const { listLeads, pipelineSummary, normalizeLeadFilters } = require('../lead-service');

const router = express.Router();

function filters(req) {
  // Validação completa e compartilhada com GET /api/leads: etapa, responsável,
  // pesquisa, período (fuso SP), valores (centavos, min<=max) e stalled.
  // Erro do cliente → ValidationError → 422 pelo handler global.
  return normalizeLeadFilters(req.query);
}

router.get('/summary', (req, res) => {
  res.json(pipelineSummary(filters(req)));
});

router.get('/alerts', (req, res) => {
  const summary = pipelineSummary(filters(req));
  res.json({ items: summary.stalled, total: summary.stalled.length, rule: summary.rule });
});

router.get('/leads', (req, res) => {
  res.json(listLeads(filters(req)));
});

module.exports = router;
