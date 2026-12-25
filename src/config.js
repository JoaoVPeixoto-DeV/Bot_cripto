'use strict';
/* Configuração lida de process.env. */

const path = require('path');

function validateProductionConfig({ seed = false } = {}) {
  if (process.env.NODE_ENV !== 'production') return;
  const problems = [];
  const sessionSecret = process.env.SESSION_SECRET || '';
  const placeholderSecrets = ['dev-secret-troque-em-producao', 'troque-esta-chave-em-producao'];
  if (sessionSecret.length < 16 || placeholderSecrets.includes(sessionSecret)) {
    problems.push('SESSION_SECRET forte (mínimo de 16 caracteres)');
  }
  if (!/^https:\/\/[^\s]+$/i.test(process.env.APP_BASE_URL || '')) {
    problems.push('APP_BASE_URL como URL pública HTTPS');
  }
  if (seed) {
    const password = process.env.JOAO_PASSWORD || '';
    if (password.length < 12 || ['rockford2026', 'troque-esta-senha'].includes(password)) {
      problems.push('JOAO_PASSWORD com senha inicial forte');
    }
  }
  if (problems.length) throw new Error(`Produção requer ${problems.join('; ')}.`);
}

module.exports = {
  port: parseInt(process.env.PORT || '3000', 10),
  isProduction: process.env.NODE_ENV === 'production',
  sessionSecret: process.env.SESSION_SECRET || 'dev-secret-troque-em-producao',
  dbPath: process.env.DB_PATH || path.join(__dirname, '..', 'data', 'rockford.db'),
  // Padrão false: banco limpo, só o administrador.
  seedDemo: process.env.SEED_DEMO === 'true',
  seedPassword: process.env.SEED_USER_PASSWORD || 'rockford2026',
  // Senha inicial do administrador; produção exige valor forte no primeiro seed.
  joaoPassword: process.env.JOAO_PASSWORD || process.env.SEED_USER_PASSWORD || 'rockford2026',
  publicDir: path.join(__dirname, '..', 'public'),
  // URL pública HTTPS obrigatória em produção.
  appBaseUrl: process.env.APP_BASE_URL || '',
  // SMTP opcional para desenvolvimento local.
  mail: {
    host: process.env.SMTP_HOST || '',
    port: parseInt(process.env.SMTP_PORT || '587', 10),
    secure: process.env.SMTP_SECURE === 'true',
    user: process.env.SMTP_USER || '',
    pass: process.env.SMTP_PASS || '',
    from: process.env.MAIL_FROM || process.env.SMTP_USER || 'Rockford Business OS <no-reply@rockford.local>',
  },

  // Valores permitidos pelas rotas do backend.
  enums: {
    // Papéis: administrador inicial e funcionários.
    userRoles: ['admin', 'operador'],
    clientStatus: ['ativo', 'prospect', 'inativo'],
    clientOrigin: ['instagram', 'indicacao', 'google', 'feira', 'outro'],
    leadStage: ['novo', 'contato', 'qualificado', 'reuniao_briefing', 'proposta', 'negociacao', 'fechado', 'perdido'],
    projectStatus: ['planejamento', 'desenvolvimento', 'revisao', 'aguardando_cliente', 'concluido'],
    taskPriority: ['baixa', 'media', 'alta'],
    taskStatus: ['pendente', 'feito'],
    financeType: ['receita', 'despesa'],
    financeStatus: ['pendente', 'recebido', 'pago', 'cancelado'],
    proposalStatus: ['rascunho', 'enviada', 'aceita', 'recusada'],
    calendarCategory: ['comercial', 'projeto', 'tarefa', 'interno'],
    calendarStatus: ['agendado', 'confirmado', 'concluido', 'cancelado'],
  },
  validateProductionConfig,
};
