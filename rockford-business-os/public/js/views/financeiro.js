'use strict';
/* Financeiro: KPIs calculados a partir da lista filtrada (recebido, pago,
   saldo e pendentes), filtros por tipo/status/período (vencimento) e ação
   rápida "Receber/Pagar" que marca paid_date com a data de hoje. */

/* Financeiro: KPIs calculados, filtros por período/tipo/status e CRUD. */

RB.views = RB.views || {};
const U = RB.utils;

function financeFormFields(f, refs) {
  const v = (k) => U.esc(f ? f[k] ?? '' : '');
  const type = f ? f.type : 'receita';
  const cats = U.financeCategories[type] || [];
  return `
    <div class="form-row">
      <div class="field"><label>Tipo *</label>
        <select name="type" id="f-type">
          <option value="receita" ${type === 'receita' ? 'selected' : ''}>Receita</option>
          <option value="despesa" ${type === 'despesa' ? 'selected' : ''}>Despesa</option>
        </select><span class="err"></span></div>
      <div class="field"><label>Status</label>
        <select name="status" id="f-status">
          ${['pendente', type === 'receita' ? 'recebido' : 'pago', 'cancelado'].map((s) => `<option value="${s}" ${s === (f ? f.status : 'pendente') ? 'selected' : ''}>${U.label(U.financeStatus, s)}</option>`).join('')}
        </select><span class="err"></span></div>
    </div>
    <div class="form-row">
      <div class="field"><label>Categoria *</label>
        <select name="category" id="f-category">${cats.map((c) => `<option value="${c}" ${c === (f ? f.category : '') ? 'selected' : ''}>${U.esc(c)}</option>`).join('')}</select><span class="err"></span></div>
      <div class="field"><label>Valor (R$) *</label>
        <input name="amount_reais" type="number" min="0.01" step="0.01" value="${f ? (f.amount_cents / 100).toFixed(2) : ''}" required placeholder="Ex.: 4500.00"><span class="err"></span></div>
    </div>
    <div class="field"><label>Descrição *</label><input name="description" value="${v('description')}" required><span class="err"></span></div>
    <div class="form-row">
      <div class="field"><label>Vencimento</label><input name="due_date" type="date" value="${f && f.due_date ? f.due_date.slice(0, 10) : ''}"><span class="err"></span></div>
      <div class="field"><label>Data de pagamento</label><input name="paid_date" type="date" value="${f && f.paid_date ? f.paid_date.slice(0, 10) : ''}"><span class="err"></span></div>
    </div>
    <div class="form-row">
      <div class="field"><label>Cliente (opcional)</label>
        <select name="client_id"><option value="">Sem cliente</option>${refs.clients.map((c) => `<option value="${c.id}" ${f && f.client_id === c.id ? 'selected' : ''}>${U.esc(c.company)}</option>`).join('')}</select></div>
      <div class="field"><label>Projeto (opcional)</label>
        <select name="project_id"><option value="">Sem projeto</option>${refs.projects.map((p) => `<option value="${p.id}" ${f && f.project_id === p.id ? 'selected' : ''}>${U.esc(p.name)}</option>`).join('')}</select></div>
    </div>`;
}

RB.views.financeiro = {
  async render(el) {
    const [clients, projects] = await Promise.all([RB.api.get('/clients'), RB.api.get('/projects')]);
    const refs = { clients, projects };

    el.innerHTML = `
      <div class="page-head">
        <div><h1>Financeiro</h1><p>Receitas, despesas e pendências — sem integração bancária.</p></div>
        <button class="btn primary" id="btnNew">+ Nova movimentação</button>
      </div>
      <div class="kpis" id="kpis"></div>
      <div class="toolbar">
        <select class="select" id="typeFilter" aria-label="Tipo">
          <option value="">Todos os tipos</option><option value="receita">Receitas</option><option value="despesa">Despesas</option>
        </select>
        <select class="select" id="statusFilter" aria-label="Status">
          <option value="">Todos os status</option>
          ${Object.keys(U.financeStatus).map((s) => `<option value="${s}">${U.label(U.financeStatus, s)}</option>`).join('')}
        </select>
        <input class="select" type="date" id="fromDate" aria-label="De">
        <span class="muted">até</span>
        <input class="select" type="date" id="toDate" aria-label="Até">
        <span class="spacer"></span>
        <span class="muted small">Período filtra pelo vencimento.</span>
      </div>
      <div id="listArea">${RB.components.skeleton(5)}</div>`;

    let state = { type: '', status: '', from: '', to: '' };
    const area = el.querySelector('#listArea');

    async function load() {
      area.innerHTML = RB.components.skeleton(4);
      const params = new URLSearchParams();
      Object.entries(state).forEach(([k, val]) => { if (val) params.set(k, val); });
      try {
        const rows = await RB.api.get('/finances' + (params.toString() ? '?' + params : ''));
        const sum = (pred) => rows.filter(pred).reduce((s, r) => s + r.amount_cents, 0);
        const received = sum((r) => r.type === 'receita' && r.status === 'recebido');
        const paid = sum((r) => r.type === 'despesa' && r.status === 'pago');
        const pending = sum((r) => r.status === 'pendente');
        el.querySelector('#kpis').innerHTML = `
          <div class="kpi"><div class="label">Receitas recebidas</div><div class="value">${U.fmtBRL(received)}</div><div class="sub">No período filtrado</div></div>
          <div class="kpi"><div class="label">Despesas pagas</div><div class="value">${U.fmtBRL(paid)}</div><div class="sub">No período filtrado</div></div>
          <div class="kpi"><div class="label">Saldo</div><div class="value" style="color:${received - paid < 0 ? 'var(--red)' : 'var(--green)'}">${U.fmtBRL(received - paid)}</div><div class="sub">Recebido − pago</div></div>
          <div class="kpi"><div class="label">Pendentes</div><div class="value">${U.fmtBRL(pending)}</div><div class="sub">A vencer</div></div>`;

        if (!rows.length) {
          area.innerHTML = RB.components.empty('Nenhuma movimentação', 'Lance a primeira receita ou despesa.', '<button class="btn primary" data-new>Nova movimentação</button>');
          area.querySelector('[data-new]')?.addEventListener('click', () => openForm());
          return;
        }
        area.innerHTML = `
          <div class="table-wrap"><table>
            <thead><tr><th>Descrição</th><th>Tipo</th><th>Categoria</th><th>Valor</th><th>Status</th><th>Vencimento</th><th>Cliente / Projeto</th><th style="text-align:right">Ações</th></tr></thead>
            <tbody>${rows.map((r) => `
              <tr>
                <td><b>${U.esc(r.description)}</b></td>
                <td><span class="pill ${r.type === 'receita' ? 'green' : 'red'}">${r.type === 'receita' ? 'Receita' : 'Despesa'}</span></td>
                <td class="muted">${U.esc(r.category)}</td>
                <td class="mono">${U.fmtBRL(r.amount_cents)}</td>
                <td><span class="pill ${U.pillClass(r.status)}"><i></i>${U.label(U.financeStatus, r.status)}</span></td>
                <td class="muted ${r.status === 'pendente' && r.due_date && r.due_date < U.todayISO() ? 'overdue' : ''}">${U.fmtDate(r.due_date)}</td>
                <td class="muted small">${U.esc(r.client_company || r.project_name || '—')}</td>
                <td><div class="row-actions">
                  ${r.status === 'pendente' ? `<button class="btn sm" data-pay="${r.id}">${r.type === 'receita' ? 'Receber' : 'Pagar'}</button>` : ''}
                  <button class="btn sm" data-edit="${r.id}">Editar</button>
                  <button class="btn sm danger" data-del="${r.id}">Excluir</button>
                </div></td>
              </tr>`).join('')}</tbody>
          </table></div>`;
        area.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () => {
          openForm(rows.find((r) => r.id === Number(b.dataset.edit)));
        }));
        area.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', async () => {
          const yes = await RB.components.confirm('Excluir movimentação?', 'Esta ação não pode ser desfeita.', 'Excluir');
          if (!yes) return;
          try { await RB.api.del('/finances/' + b.dataset.del); RB.components.toast('Movimentação excluída.', 'success'); load(); }
          catch (err) { RB.components.toast(err.error || 'Não foi possível excluir.', 'error'); }
        }));
        area.querySelectorAll('[data-pay]').forEach((b) => b.addEventListener('click', async () => {
          const r = rows.find((x) => x.id === Number(b.dataset.pay));
          try {
            await RB.api.put('/finances/' + r.id, { ...r, status: r.type === 'receita' ? 'recebido' : 'pago', paid_date: U.todayISO() });
            RB.components.toast(r.type === 'receita' ? 'Receita confirmada.' : 'Despesa paga.', 'success');
            load();
          } catch (err) { RB.components.toast(err.error || 'Erro ao atualizar.', 'error'); }
        }));
      } catch (err) {
        area.innerHTML = RB.components.empty('Erro ao carregar financeiro', err.error || '');
      }
    }

    async function openForm(f) {
      await RB.components.openForm({
        title: f ? 'Editar movimentação' : 'Nova movimentação',
        fieldsHTML: financeFormFields(f, refs),
        submitLabel: f ? 'Salvar alterações' : 'Registrar',
        onSubmit: async (data) => {
          const payload = {
            ...data,
            amount_cents: Math.round(parseFloat(data.amount_reais || 0) * 100),
            client_id: data.client_id ? Number(data.client_id) : null,
            project_id: data.project_id ? Number(data.project_id) : null,
          };
          delete payload.amount_reais;
          if (f) await RB.api.put(`/finances/${f.id}`, payload);
          else await RB.api.post('/finances', payload);
          RB.components.toast(f ? 'Movimentação atualizada.' : 'Movimentação registrada.', 'success');
          await load();
        },
      });
    }

    el.querySelector('#btnNew').addEventListener('click', () => openForm());
    el.querySelector('#typeFilter').addEventListener('change', (e) => { state.type = e.target.value; load(); });
    el.querySelector('#statusFilter').addEventListener('change', (e) => { state.status = e.target.value; load(); });
    el.querySelector('#fromDate').addEventListener('change', (e) => { state.from = e.target.value; load(); });
    el.querySelector('#toDate').addEventListener('change', (e) => { state.to = e.target.value; load(); });
    load();
  },
};
