'use strict';
/* Utilitários compartilhados:
   - fmtBRL(centavos) -> "R$ 1.234,56" (o banco guarda centavos; aqui converte).
   - fmtDate('AAAA-MM-DD') -> "dd/mm/aaaa" (pt-BR).
   - esc(): escapa HTML — toda string do usuário renderizada passa por esc()
     para impedir XSS.
   - labels: tradução de enums para o usuário (ex.: 'aguardando_cliente' -> 'Aguardando cliente').
   - pillClass(): cor do selo de status (verde/âmbar/vermelho/azul). */

/* Utilitários: moeda, datas, escape, debounce. */

RB.utils = {
  esc(value) {
    if (value === null || value === undefined) return '';
    return String(value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  },
  fmtBRL(cents) {
    if (cents === null || cents === undefined || cents === '') return '—';
    const n = Number(cents) / 100;
    return Number.isFinite(n) ? n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }) : '—';
  },
  fmtDate(iso) {
    if (!iso) return '—';
    const [y, m, d] = iso.slice(0, 10).split('-');
    return `${d}/${m}/${y}`;
  },
  fmtDateTime(iso) {
    if (!iso) return '—';
    const text = String(iso);
    if (/Z$|[+-]\d{2}:\d{2}$/.test(text)) {
      const d = new Date(text);
      if (!Number.isNaN(d.getTime())) {
        return new Intl.DateTimeFormat('pt-BR', {
          timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric',
          hour: '2-digit', minute: '2-digit', hour12: false,
        }).format(d);
      }
    }
    return this.fmtDate(text) + ' ' + text.slice(11, 16);
  },
  todayISO() {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit',
    }).formatToParts(new Date());
    const get = (type) => parts.find((p) => p.type === type).value;
    return `${get('year')}-${get('month')}-${get('day')}`;
  },
  // Converte timestamp ISO (UTC) para o valor de um input datetime-local
  // em horário de São Paulo: use sempre com *_local vindo da API — nunca
  // fatie o UTC direto (era a causa do deslocamento de +3h por edição).
  localInput(localValue) {
    if (!localValue) return '';
    return String(localValue).slice(0, 16);
  },
  initials(name) {
    return String(name || '?').trim().split(/\s+/).slice(0, 2).map((w) => w[0].toUpperCase()).join('');
  },
  debounce(fn, ms) {
    let t;
    return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
  },
  // Mapeia valor de enum para rótulo legível.
  label(map, value) {
    return (map && map[value]) || value || '—';
  },
  // Rótulos de status por domínio.
  clientStatus: { ativo: 'Ativo', prospect: 'Prospect', inativo: 'Inativo' },
  leadStage: {
    novo: 'Novo', contato: 'Primeiro contato', qualificado: 'Qualificado',
    reuniao_briefing: 'Reunião/Briefing', proposta: 'Proposta enviada',
    negociacao: 'Negociação', fechado: 'Fechado', perdido: 'Perdido',
  },
  // Transições válidas por etapa (espelha src/pipeline.js; a fonte da verdade
  // continua sendo o servidor, que rejeita movimentos inválidos com 422).
  leadTransitions: {
    novo: ['contato', 'qualificado', 'perdido'],
    contato: ['novo', 'qualificado', 'reuniao_briefing', 'perdido'],
    qualificado: ['contato', 'reuniao_briefing', 'proposta', 'perdido'],
    reuniao_briefing: ['qualificado', 'proposta', 'negociacao', 'perdido'],
    proposta: ['reuniao_briefing', 'negociacao', 'fechado', 'perdido'],
    negociacao: ['proposta', 'fechado', 'perdido'],
    fechado: ['negociacao'],
    perdido: ['novo', 'contato'],
  },
  stalledReason: {
    proximo_contato_atrasado: 'Próximo contato atrasado',
    sem_proximo_contato: 'Sem próximo contato definido (7+ dias)',
    sem_movimentacao: 'Sem movimentação (14+ dias)',
  },
  calendarCategory: { comercial: 'Comercial', projeto: 'Projeto', tarefa: 'Tarefa', interno: 'Interno' },
  calendarStatus: { agendado: 'Agendado', confirmado: 'Confirmado', concluido: 'Concluído', cancelado: 'Cancelado' },
  auditModule: { clients: 'Clientes', leads: 'Pipeline', pipeline: 'Pipeline (histórico)', calendar: 'Calendário', tasks: 'Tarefas', projects: 'Projetos', finance: 'Financeiro', proposals: 'Propostas', users: 'Usuários', auth: 'Autenticação', settings: 'Configurações' },
  auditAction: {
    created: 'Criação', updated: 'Atualização', deleted: 'Exclusão', status_changed: 'Mudança de status',
    converted: 'Conversão', stage_changed: 'Mudança de etapa', completed: 'Conclusão', reopened: 'Reabertura',
    role_changed: 'Mudança de papel', access_changed: 'Mudança de acesso', password_reset: 'Redefinição de senha',
    password_changed: 'Senha alterada', rescheduled: 'Reagendado',
  },
  projectStatus: {
    planejamento: 'Planejamento', desenvolvimento: 'Em desenvolvimento',
    revisao: 'Em revisão', aguardando_cliente: 'Aguardando cliente', concluido: 'Concluído',
  },
  taskPriority: { baixa: 'Baixa', media: 'Média', alta: 'Alta' },
  taskStatus: { pendente: 'Pendente', feito: 'Feito' },
  financeStatus: { pendente: 'Pendente', recebido: 'Recebido', pago: 'Pago', cancelado: 'Cancelado' },
  proposalStatus: { rascunho: 'Rascunho', enviada: 'Enviada', aceita: 'Aceita', recusada: 'Recusada' },
  financeCategories: {
    receita: ['desenvolvimento', 'design', 'consultoria', 'outros'],
    despesa: ['hospedagem', 'ferramentas', 'marketing', 'impostos', 'equipamentos', 'servicos', 'outros'],
  },
  // Classes de pill por status.
  pillClass(map) {
    const green = ['ativo', 'feito', 'recebido', 'pago', 'aceita', 'fechado', 'concluido'];
    const amber = ['prospect', 'pendente', 'proposta', 'aguardando_cliente', 'negociacao', 'enviada', 'revisao'];
    const red = ['inativo', 'perdido', 'cancelado', 'recusada'];
    if (green.includes(map)) return 'green';
    if (amber.includes(map)) return 'amber';
    if (red.includes(map)) return 'red';
    return 'blue';
  },
};
