'use strict';
/* Dados de demonstração: roda APENAS se a tabela users estiver vazia.
   Convencões: valores em CENTAVOS (ex.: 890000 = R$ 8.900,00), datas fixas
   de 2026 e empresas fictícias brasileiras, interligadas por IDs
   (projeto -> cliente, tarefa -> projeto, financeiro -> cliente/projeto).
   O usuário joaoovpeixoto@gmail.com entra aqui, com senha de JOAO_PASSWORD. */

/**
 * Popula o banco apenas se ele estiver vazio (primeira execução).
 * Empresas fictícias brasileiras; valores em centavos; datas em 2026.
 */
const db = require('./db');
const config = require('./config');
const { hashPassword } = require('./auth');

// Administrador inicial: sempre criado. Os demais usuários e os dados de
// demonstração só entram com SEED_DEMO=true (padrão: banco limpo, sem exemplos).
const ADMIN_USER = { name: 'João Peixoto', email: 'joaoovpeixoto@gmail.com', role: 'admin', password: config.joaoPassword };
const DEMO_USERS = [
  { name: 'Ana Ribeiro', email: 'ana@rockford.dev', role: 'operador' },
  { name: 'Carlos Mendes', email: 'carlos@rockford.dev', role: 'operador' },
  { name: 'Beatriz Lima', email: 'beatriz@rockford.dev', role: 'operador' },
];

const CLIENTS = [
  ['Fernanda Duarte', 'Barbearia Navalha de Ouro', 'fernanda@navalhadeouro.com.br', '(11) 4023-1187', 'Itu/SP', 'ativo', 'instagram', 'Cliente desde a primeira versão do site. Precisa de agendamento online.'],
  ['João Pedro Almeida', 'Restaurante Sabor da Serra', 'joao@saboraserra.com.br', '(11) 2715-8842', 'Itu/SP', 'ativo', 'indicacao', 'Cardápio digital e reservas.'],
  ['Marcos Vieira', 'Vieira Auto Center', 'contato@vieiraautocenter.com.br', '(11) 4024-5531', 'Salto/SP', 'ativo', 'google', 'Busca orçamento para site com catálogo de serviços.'],
  ['Camila Prado', 'Pet Shop Patinhas Felizes', 'camila@patinhasfelizes.com.br', '(19) 3801-2290', 'Itupeva/SP', 'ativo', 'instagram', 'Loja online de rações e agendamento de banho.'],
  ['Roberto Stein', 'Hotel Vale Verde', 'reservas@hotevaleverde.com.br', '(11) 2429-7710', 'Itu/SP', 'ativo', 'feira', 'Portal de reservas próprio para reduzir comissão de OTA.'],
  ['Luciana Moraes', 'Studio Moraes Design', 'lu@studiomoraes.com.br', '(11) 99712-4455', 'São Paulo/SP', 'ativo', 'indicacao', 'Landing pages para campanhas.'],
  ['Paulo Henriques', 'Pizzaria Forno Alto', 'paulo@fornoalto.com.br', '(11) 4022-9901', 'Itu/SP', 'prospect', 'google', 'Aguardando retorno sobre proposta de delivery.'],
  ['Ana Clara Souza', 'Clínica Sorriso', 'contato@clinicasorriso.com.br', '(11) 2715-3340', 'Itu/SP', 'prospect', 'instagram', 'Site institucional e área do paciente.'],
  ['Diego Ferreira', 'Ferreira Contabilidade', 'diego@ferrecontab.com.br', '(11) 4023-7788', 'Salto/SP', 'inativo', 'feira', 'Pausou o projeto; reavaliar em 2027.'],
  ['Tatiana Ribeiro', 'Empório Casa Verde', 'tatiana@casaverde.com.br', '(11) 99887-2210', 'Cabreúva/SP', 'ativo', 'instagram', 'E-commerce de produtos regionais.'],
];

const LEADS = [
  // [nome, empresa, email, telefone, cidade, stage, score, source, digital_eval, needs, first_contact, notes]
  ['Rafael Costa', 'Barbearia Corte Prime', 'rafael@barberiaprime.com.br', '(11) 97654-3321', 'Itu/SP', 'novo', 45, 'instagram', 'Só Instagram; sem site.', 'Site com agendamento online.', null, 'Postou buscando barbeiro; não tem site.'],
  ['Mariana Lopes', 'Café Aroma da Serra', 'mariana@aromadaserra.com.br', '(11) 4022-1180', 'Itu/SP', 'pesquisa', 62, 'google', 'Site desatualizado desde 2019, sem cardápio.', 'Cardápio digital e reservas.', '2026-12-15', 'Site lento e sem cardápio.'],
  ['Thiago Nunes', 'Oficina do Tio Zé', 'thiago@oficinatioze.com.br', '(11) 99871-5560', 'Itu/SP', 'contato', 58, 'indicacao', 'Apenas página de guia local.', 'Site institucional com serviços e orçamento.', '2026-12-12', 'Primeiro contato feito; retorno previsto em 2 dias.'],
  ['Juliana Castro', 'Clínica Vet Amigo', 'ju@vetamigo.com.br', '(11) 2715-6632', 'Itu/SP', 'negociacao', 84, 'instagram', 'Tem site, mas sem área de agendamento.', 'Agendamento e prontuário simples.', '2026-12-08', 'Negociando valor de implantação.'],
  ['Bruno Ferreira', 'Auto Peças Ferreira', 'bruno@autopferreira.com.br', '(11) 4024-9910', 'Salto/SP', 'proposta', 79, 'google', 'Sem site; vende só por balcão.', 'Catálogo online e pedido por WhatsApp.', '2026-12-05', 'Proposta enviada em 19/12.'],
  ['Patrícia Gomes', 'Pousada Alvorada', 'patricia@pousadaalvorada.com.br', '(11) 2429-3345', 'Itu/SP', 'pesquisa', 71, 'feira', 'Site com fotos antigas e sem reservas.', 'Portal de reservas.', '2026-12-18', 'Participou da feira de turismo de Itu.'],
  ['Leandro Pinto', 'Lanchonete Ponto Alto', 'leandro@pontoalto.com.br', '(11) 4023-4412', 'Itu/SP', 'novo', 38, 'outro', 'Cardápio só em foto no Instagram.', 'Cardápio digital e delivery.', null, ''],
  ['Vanessa Ribeiro', 'Studio VR Fotografia', 'vanessa@studiovr.com.br', '(11) 97654-8890', 'São Paulo/SP', 'contato', 66, 'instagram', 'Portfólio em plataforma paga cara.', 'Portfólio próprio e venda de pacotes.', '2026-12-14', ''],
  ['Felipe Santos', 'Mecânica Santos & Filhos', 'felipe@mecanicasantos.com.br', '(11) 4024-1120', 'Itu/SP', 'perdido', 30, 'google', 'Site ok, mas não quer investir agora.', 'Site institucional.', '2026-11-28', 'Decidiu adiar para 2027.'],
  ['Carla Mendes', 'Café & Livros', 'carla@cafeelivros.com.br', '(11) 2715-9921', 'Itu/SP', 'fechado', 92, 'indicacao', 'Sem site; dependia de delivery de terceiros.', 'Site + cardápio + reservas.', '2026-12-01', 'Contrato assinado; projeto criado.'],
  ['André Luiz', 'Lavanderia Limpa+Brilho', 'andre@limpabrilho.com.br', '(11) 4022-7755', 'Itu/SP', 'negociacao', 75, 'instagram', 'Instagram apenas.', 'Agendamento de coleta e entrega.', '2026-12-10', ''],
  ['Sofia Almeida', 'Sofia Cosméticos', 'sofia@sofiacosmeticos.com.br', '(11) 99765-1122', 'Itupeva/SP', 'proposta', 81, 'instagram', 'Loja em plataforma genérica, lenta.', 'Loja própria integrada.', '2026-12-09', 'Proposta enviada; aguardando retorno.'],
  ['Rodrigo Alves', 'Transportes Alves', 'rodrigo@transportesalves.com.br', '(11) 4024-2210', 'Salto/SP', 'novo', 41, 'google', 'Sem presença digital.', 'Site institucional e rastreio de pedidos.', null, ''],
  ['Beatriz Ramos', 'Espaço Bem-Estar BR', 'bia@bemestarbr.com.br', '(11) 97654-9900', 'Itu/SP', 'contato', 69, 'instagram', 'Site datado, sem agenda.', 'Agendamento de terapias.', '2026-12-16', ''],
  ['Gustavo Pires', 'Pires Advocacia', 'gustavo@piresadv.com.br', '(11) 4023-1122', 'Itu/SP', 'pesquisa', 57, 'google', 'Site com design de 2015.', 'Site institucional premium.', '2026-12-17', ''],
];

async function seed() {
  const count = db.get('SELECT COUNT(*) AS n FROM users').n;
  if (count > 0) return false;

  // Grava o arquivo do banco uma única vez ao final (evita ~100 escritas).
  db.setDeferPersist(true);
  try {
  const userIds = {};
  const initialUsers = config.seedDemo ? [ADMIN_USER, ...DEMO_USERS] : [ADMIN_USER];
  for (const u of initialUsers) {
    // Hash individual: o usuário do João usa JOAO_PASSWORD (se definida).
    const passwordHash = await hashPassword(u.password || config.seedPassword);
    const r = db.run('INSERT INTO users (name, email, password_hash, role, active) VALUES (?, ?, ?, ?, 1)',
      [u.name, u.email, passwordHash, u.role]);
    userIds[u.email] = r.lastInsertRowid;
  }
  if (!config.seedDemo) {
    console.log('[seed] Banco limpo criado — apenas o administrador inicial.');
    return true;
  }
  const [ana, carlos, bia] = [userIds['ana@rockford.dev'], userIds['carlos@rockford.dev'], userIds['beatriz@rockford.dev']];

  const clientIds = {};
  for (const c of CLIENTS) {
    const r = db.run(
      'INSERT INTO clients (name, company, email, phone, city, status, origin, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', c);
    clientIds[c[1]] = r.lastInsertRowid;
  }

  for (const l of LEADS) {
    db.run(
      'INSERT INTO leads (name, company, email, phone, city, stage, score, source, digital_eval, needs, first_contact_at, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      l);
  }

  // Projetos (5) — ligados a clientes reais do seed.
  const projects = [
    ['Site institucional — Barbearia Navalha de Ouro', 'Barbearia Navalha de Ouro', 'Site institucional com agendamento online, galeria e página de serviços.', 890000, '2026-12-01', '2026-12-29', 'desenvolvimento', ana],
    ['Cardápio e reservas — Restaurante Sabor da Serra', 'Restaurante Sabor da Serra', 'Cardápio digital, reservas de mesa e integração com Instagram.', 650000, '2026-12-05', '2027-01-12', 'planejamento', carlos],
    ['Portal de reservas — Hotel Vale Verde', 'Hotel Vale Verde', 'Portal de reservas próprio com pagamento e gestão de diárias.', 2400000, '2026-11-20', '2027-02-20', 'revisao', bia],
    ['E-commerce — Empório Casa Verde', 'Empório Casa Verde', 'Loja virtual de produtos regionais com catálogo e checkout.', 1750000, '2026-12-10', '2027-01-30', 'aguardando_cliente', ana],
    ['Landing page — Studio Moraes Design', 'Studio Moraes Design', 'Landing pages para campanhas de clientes do estúdio.', 420000, '2026-11-15', '2026-12-18', 'concluido', carlos],
  ];
  const projectIds = {};
  for (const p of projects) {
    const r = db.run(
      'INSERT INTO projects (name, client_id, description, value_cents, start_date, due_date, status, responsible_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [p[0], clientIds[p[1]], p[2], p[3], p[4], p[5], p[6], p[7]]);
    projectIds[p[0]] = r.lastInsertRowid;
  }

  // Tarefas (20) — 15 ligadas a projetos, 5 operacionais.
  const tasks = [
    ['Revisar layout da página inicial', 'Ajustar tipografia e espaçamentos conforme feedback.', projectIds['Site institucional — Barbearia Navalha de Ouro'], ana, 'alta', '2026-12-24', 'pendente'],
    ['Configurar agendamento online', 'Integrar calendário e confirmação por e-mail.', projectIds['Site institucional — Barbearia Navalha de Ouro'], carlos, 'alta', '2026-12-26', 'pendente'],
    ['Cadastrar cardápio do almoço', 'Fotos e preços fornecidos pelo cliente.', projectIds['Cardápio e reservas — Restaurante Sabor da Serra'], bia, 'media', '2026-12-27', 'pendente'],
    ['Testar fluxo de reserva', 'Validar reserva com 2, 4 e 8 pessoas.', projectIds['Cardápio e reservas — Restaurante Sabor da Serra'], ana, 'media', '2026-12-28', 'pendente'],
    ['Revisar telas de pagamento', 'Ajustar mensagens de erro de cartão.', projectIds['Portal de reservas — Hotel Vale Verde'], bia, 'alta', '2026-12-23', 'pendente'],
    ['Aprovar textos com o hotel', 'Envio de rascunho para aprovação.', projectIds['Portal de reservas — Hotel Vale Verde'], ana, 'baixa', '2026-12-25', 'pendente'],
    ['Migrar catálogo para a nova loja', 'Importar 120 produtos do catálogo antigo.', projectIds['E-commerce — Empório Casa Verde'], carlos, 'alta', '2026-12-30', 'pendente'],
    ['Testar checkout em mobile', 'Verificar pagamento em Android e iOS.', projectIds['E-commerce — Empório Casa Verde'], ana, 'media', '2026-12-29', 'pendente'],
    ['Publicar landing page do estúdio', 'Deploy e verificação de links.', projectIds['Landing page — Studio Moraes Design'], carlos, 'baixa', '2026-12-18', 'feito'],
    ['Fazer backup do banco de produção', 'Rotina semanal de backup.', null, ana, 'media', '2026-12-22', 'feito'],
    ['Responder leads da feira de turismo', 'Contato inicial com 4 leads.', null, bia, 'alta', '2026-12-23', 'pendente'],
    ['Atualizar preços da tabela comercial', 'Revisar pacotes de site e loja.', null, ana, 'baixa', '2026-12-27', 'pendente'],
    ['Organizar pastas de entregas', 'Renomear arquivos dos últimos projetos.', null, carlos, 'baixa', '2027-01-02', 'pendente'],
    ['Preparar proposta — Auto Peças Ferreira', 'Escopo e condições comerciais.', null, ana, 'alta', '2026-12-19', 'feito'],
    ['Reunião de kickoff — Sabor da Serra', 'Alinhar escopo e cronograma.', projectIds['Cardápio e reservas — Restaurante Sabor da Serra'], ana, 'alta', '2026-12-05', 'feito'],
    ['Criar ícones da identidade visual', 'Set de ícones para o site da barbearia.', projectIds['Site institucional — Barbearia Navalha de Ouro'], bia, 'media', '2026-12-25', 'pendente'],
    ['Corrigir formulário de contato', 'E-mail de confirmação não chegava.', projectIds['Portal de reservas — Hotel Vale Verde'], carlos, 'alta', '2026-12-22', 'feito'],
    ['Gravar vídeo de demonstração', 'Demonstração de 2 minutos do painel.', projectIds['E-commerce — Empório Casa Verde'], bia, 'baixa', '2027-01-05', 'pendente'],
    ['Enviar relatório mensal ao cliente', 'Resumo de acessos e pedidos.', projectIds['Landing page — Studio Moraes Design'], ana, 'media', '2026-12-20', 'feito'],
    ['Planejar campanha de janeiro', 'Meta: 12 leads qualificados.', null, bia, 'media', '2027-01-05', 'pendente'],
  ];
  for (const t of tasks) {
    db.run('INSERT INTO tasks (title, description, project_id, assignee_id, priority, due_date, status) VALUES (?, ?, ?, ?, ?, ?, ?)', t);
  }

  // Financeiro (10) — receitas ligadas a projetos, despesas operacionais.
  const finances = [
    ['receita', 'desenvolvimento', 'Sinal — Portal de reservas (Hotel Vale Verde)', 1200000, 'recebido', '2026-12-10', '2026-12-10', clientIds['Hotel Vale Verde'], projectIds['Portal de reservas — Hotel Vale Verde']],
    ['receita', 'desenvolvimento', 'Pagamento total — Landing page Studio Moraes', 420000, 'recebido', '2026-12-18', '2026-12-18', clientIds['Studio Moraes Design'], projectIds['Landing page — Studio Moraes Design']],
    ['receita', 'desenvolvimento', 'Parcela 1 — Site Barbearia Navalha de Ouro', 445000, 'recebido', '2026-12-08', '2026-12-08', clientIds['Barbearia Navalha de Ouro'], projectIds['Site institucional — Barbearia Navalha de Ouro']],
    ['receita', 'desenvolvimento', 'Parcela 1 — E-commerce Empório Casa Verde', 875000, 'pendente', '2026-12-28', null, clientIds['Empório Casa Verde'], projectIds['E-commerce — Empório Casa Verde']],
    ['receita', 'desenvolvimento', 'Sinal — Cardápio Sabor da Serra', 325000, 'pendente', '2026-12-26', null, clientIds['Restaurante Sabor da Serra'], projectIds['Cardápio e reservas — Restaurante Sabor da Serra']],
    ['despesa', 'hospedagem', 'VPS de produção (mensal)', 8900, 'pago', '2026-12-01', '2026-12-01', null, null],
    ['despesa', 'ferramentas', 'Assinatura de ferramentas de design', 24900, 'pago', '2026-12-05', '2026-12-05', null, null],
    ['despesa', 'marketing', 'Anúncios — campanha de prospecção', 45000, 'pago', '2026-12-12', '2026-12-12', null, null],
    ['despesa', 'impostos', 'DAS — Simples Nacional (dezembro)', 31200, 'pendente', '2026-12-20', null, null, null],
    ['receita', 'consultoria', 'Consultoria de identidade visual', 150000, 'recebido', '2026-11-28', '2026-11-28', clientIds['Pet Shop Patinhas Felizes'], null],
  ];
  for (const f of finances) {
    db.run(
      'INSERT INTO finances (type, category, description, amount_cents, status, due_date, paid_date, client_id, project_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      f);
  }

  // Propostas (5)
  const proposals = [
    [clientIds['Barbearia Navalha de Ouro'], 'Site institucional com agendamento', 'desenvolvimento', 'Site de 6 páginas, agendamento online, galeria e página de serviços.', 'Páginas: início, serviços, galeria, agendamento e contato. Treinamento de 1h.', 30, 890000, '50% na assinatura e 50% na entrega. Garantia de 30 dias.', '2026-12-31', 'aceita'],
    [clientIds['Pizzaria Forno Alto'], 'Site + delivery integrado', 'desenvolvimento', 'Site com cardápio online, pedido por WhatsApp e página de promoções.', 'Cardápio digital, botão de pedido, mapa de entrega e integração com redes sociais.', 25, 720000, '50% na assinatura e 50% na entrega.', '2026-12-30', 'enviada'],
    [clientIds['Clínica Sorriso'], 'Site institucional e área do paciente', 'desenvolvimento', 'Site com agendamento, área do paciente e blog de conteúdos.', 'Páginas institucionais, formulário de agendamento e área logada.', 45, 980000, '3 parcelas mensais sem juros.', '2027-01-15', 'enviada'],
    [clientIds['Hotel Vale Verde'], 'Portal de reservas próprio', 'desenvolvimento', 'Portal de reservas com pagamento, gestão de diárias e canal direto.', 'Reservas online, painel do hotel, confirmações por e-mail e relatórios.', 60, 2400000, 'Sinal de 50% e saldo em 3 parcelas.', '2027-01-10', 'aceita'],
    [clientIds['Pet Shop Patinhas Felizes'], 'Loja online de rações', 'e-commerce', 'Loja virtual com catálogo, carrinho e pagamento.', 'Catálogo, checkout, frete por bairro e agendamento de banho.', 40, 1250000, '50% na assinatura e 50% na entrega.', '2026-12-29', 'rascunho'],
  ];
  for (const p of proposals) {
    db.run(
      'INSERT INTO proposals (client_id, title, service, scope, deliverables, estimated_days, value_cents, terms, valid_until, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      p);
  }

  } finally {
    db.setDeferPersist(false);
    db.persist();
  }
  console.log('[seed] Banco inicializado com dados de demonstração (SEED_DEMO=true).');
  return true;
}

module.exports = { seed };
