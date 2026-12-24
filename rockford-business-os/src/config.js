'use strict';
/* Configuração central: lê as variáveis de ambiente e guarda os ENUMS
   (status de cliente, etapa do lead, status de projeto...).
   Por que enums aqui? Fonte ÚNICA de verdade: o backend valida com eles e o
   front pode espelhar os rótulos sem duplicar regras de negócio. */


const path = require('path');

module.exports = {
  port: parseInt(process.env.PORT || '3000', 10),
  isProduction: process.env.NODE_ENV === 'production',
  sessionSecret: process.env.SESSION_SECRET || 'dev-secret-troque-em-producao',
  dbPath: process.env.DB_PATH || path.join(__dirname, '..', 'data', 'rockford.db'),
  // true apenas para carregar os dados de demonstração (ex.: testes locais).
  // Padrão false: banco limpo, só o administrador João, sem exemplos.
  seedDemo: process.env.SEED_DEMO === 'true',
  seedPassword: process.env.SEED_USER_PASSWORD || 'rockford2026',
  // Senha inicial do usuário joaoovpeixoto@gmail.com (definida no seed).
  // Trocar via variável de ambiente em produção; o usuário pode redefinir
  // sozinho pelo fluxo "Esqueci minha senha" (token de uso único).
  joaoPassword: process.env.JOAO_PASSWORD || process.env.SEED_USER_PASSWORD || 'rockford2026',
  publicDir: path.join(__dirname, '..', 'public'),
  // Envio do link de redefinição por e-mail (SMTP). Sem estas variáveis,
  // o fluxo de "esqueci minha senha" não envia e-mail (ver src/mailer.js).
  appBaseUrl: process.env.APP_BASE_URL || '',
  mail: {
    host: process.env.SMTP_HOST || '',
    port: parseInt(process.env.SMTP_PORT || '587', 10),
    secure: process.env.SMTP_SECURE === 'true',
    user: process.env.SMTP_USER || '',
    pass: process.env.SMTP_PASS || '',
    from: process.env.MAIL_FROM || process.env.SMTP_USER || 'Rockford Business OS <no-reply@rockford.local>',
  },

  // Enums centralizados: fonte única de verdade para front (via API) e back.
  enums: {
    // Papéis de acesso. O administrador inicial é o João
    // (joaoovpeixoto@gmail.com); demais membros entram como funcionários.
    userRoles: ['admin', 'operador'],
    clientStatus: ['ativo', 'prospect', 'inativo'],
    clientOrigin: ['instagram', 'indicacao', 'google', 'feira', 'outro'],
    leadStage: ['novo', 'pesquisa', 'contato', 'negociacao', 'proposta', 'fechado', 'perdido'],
    projectStatus: ['planejamento', 'desenvolvimento', 'revisao', 'aguardando_cliente', 'concluido'],
    taskPriority: ['baixa', 'media', 'alta'],
    taskStatus: ['pendente', 'feito'],
    financeType: ['receita', 'despesa'],
    financeStatus: ['pendente', 'recebido', 'pago', 'cancelado'],
    proposalStatus: ['rascunho', 'enviada', 'aceita', 'recusada'],
    financeCategories: {
      receita: ['desenvolvimento', 'design', 'consultoria', 'outros'],
      despesa: ['hospedagem', 'ferramentas', 'marketing', 'impostos', 'equipamentos', 'servicos', 'outros'],
    },
  },
};
