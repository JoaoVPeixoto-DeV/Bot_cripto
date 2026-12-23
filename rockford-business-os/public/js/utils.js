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
    const n = (Number(cents) || 0) / 100;
    return n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  },
  fmtDate(iso) {
    if (!iso) return '—';
    const [y, m, d] = iso.slice(0, 10).split('-');
    return `${d}/${m}/${y}`;
  },
  fmtDateTime(iso) {
    if (!iso) return '—';
    return this.fmtDate(iso) + ' ' + iso.slice(11, 16);
  },
  todayISO() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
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
    novo: 'Novo lead', pesquisa: 'Pesquisa realizada', contato: 'Primeiro contato',
    negociacao: 'Negociação', proposta: 'Proposta enviada', fechado: 'Fechado', perdido: 'Perdido',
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
