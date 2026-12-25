'use strict';

/* Somente leitura: não existem endpoints de edição/exclusão de logs. */
const express = require('express');
const audit = require('../audit');
const { ValidationError } = require('../validation');
const { TIME_ZONE, zonedDayStart, zonedDayEnd } = require('../time');

/** Snapshots de dados (before/after) contêm conteúdo comercial, financeiro e
 *  pessoal completo: apenas administradores os consultam. Operadores seguem
 *  vendo todo o metadado (autor, módulo, ação, registro, resumo, quando). */
const canSeeSnapshots = (req) => req.user && req.user.role === 'admin';

const router = express.Router();

function dateFilter(value, field, end = false) {
  if (!value) return undefined;
  let date;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    date = end ? zonedDayEnd(value, TIME_ZONE) : zonedDayStart(value, TIME_ZONE);
  } else date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new ValidationError({ [field]: 'Período inválido.' });
  return date.toISOString();
}

router.get('/meta', (_req, res) => res.json(audit.meta()));

router.get('/', (req, res) => {
  const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 200);
  const page = Math.max(Number(req.query.page) || 1, 1);
  const result = audit.list({
    actor_user_id: req.query.actor_user_id || req.query.funcionario,
    module: req.query.module,
    action: req.query.action || req.query.tipo,
    entity_type: req.query.entity_type,
    entity_id: req.query.entity_id || req.query.registro,
    q: req.query.q,
    from: dateFilter(req.query.from, 'from'),
    to: dateFilter(req.query.to, 'to', true),
    limit,
    offset: (page - 1) * limit,
    snapshots: canSeeSnapshots(req),
  });
  res.json({ ...result, page, pages: Math.max(1, Math.ceil(result.total / limit)) });
});

router.get('/:id', (req, res) => {
  const item = audit.get(req.params.id);
  if (!item) return res.status(404).json({ error: 'Registro de atividade não encontrado.' });
  res.json(canSeeSnapshots(req) ? item : audit.stripSnapshots(item));
});

router.all('*', (req, res) => {
  res.set('Allow', 'GET');
  res.status(405).json({ error: 'O histórico é imutável e somente permite leitura.' });
});

module.exports = router;
