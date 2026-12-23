'use strict';
/* Configuração central: lê as variáveis de ambiente e guarda os ENUMS
   (status de cliente, etapa do lead, status de projeto...).
   Por que enums aqui? Fonte ÚNICA de verdade: o backend valida com eles e o
   front pode espelhar os rótulos sem duplicar regras de negócio. */

const path = require('path');

const ROOT = path.join(__dirname, '..');

// Carrega o .env da raiz do projeto. Variáveis já definidas no ambiente
// (ex.: no painel da hospedagem) têm prioridade sobre o arquivo.
require('dotenv').config({ path: path.join(ROOT, '.env'), quiet: true });

const isProduction = process.env.NODE_ENV === 'production';

// Valores de exemplo, públicos no repositório: nunca valem em produção.
const EXAMPLE_VALUES = ['dev-secret-troque-em-producao', 'troque-esta-chave-em-producao', 'rockford2026'];

/** Em produção, recusa variáveis ausentes ou com o valor de exemplo. */
function requireInProduction(names) {
  if (!isProduction) return;
  const invalid = names.filter((name) => !process.env[name] || EXAMPLE_VALUES.includes(process.env[name]));
  if (invalid.length) {
    throw new Error(`Defina um valor próprio para ${invalid.join(' e ')} antes de rodar em produção.`);
  }
}

module.exports = {
  isProduction,
  requireInProduction,
  // Quantos proxies existem na frente do app (0 = nenhum). Atrás de HTTPS
  // terminado em proxy, sem isto o cookie seguro não é enviado e o login falha.
  trustProxy: parseInt(process.env.TRUST_PROXY || '0', 10) || 0,
  // Cabeçalho com o IP real do visitante, usado no rate limit. Só defina se a
  // hospedagem SOBRESCREVE esse cabeçalho (ex.: cf-connecting-ip na Cloudflare).
  clientIpHeader: process.env.CLIENT_IP_HEADER || '',
  port: parseInt(process.env.PORT || '3000', 10),
  sessionSecret: process.env.SESSION_SECRET || 'dev-secret-troque-em-producao',
  dbPath: path.resolve(ROOT, process.env.DB_PATH || 'data/rockford.db'),
  seedPassword: process.env.SEED_USER_PASSWORD || 'rockford2026',
  // Senha inicial do usuário joaoovpeixoto@gmail.com (definida no seed).
  // Trocar via variável de ambiente em produção; o usuário pode redefinir
  // sozinho pelo fluxo "Esqueci minha senha" (token de uso único).
  joaoPassword: process.env.JOAO_PASSWORD || process.env.SEED_USER_PASSWORD || 'rockford2026',
  publicDir: path.join(ROOT, 'public'),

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
