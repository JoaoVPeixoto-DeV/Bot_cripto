'use strict';
/* Propostas: lista com busca/filtro e detalhe (/propostas-detalhe.html?id=)
   com botão Imprimir/PDF (o CSS @media print oculta o chrome da app). */

/* Propostas comerciais: lista, detalhe imprimível e CRUD. */

RB.views = RB.views || {};
const U = RB.utils;

function proposalFormFields(p, clients) {
  const v = (k) => U.esc(p ? p[k] ?? '' : '');
  return `
    <div class="form-row">
      <div class="field"><label>Cliente *</label>
        <select name="client_id" required>
          <option value="">Selecione…</option>
          ${clients.map((c) => `<option value="${c.id}" ${p && p.client_id === c.id ? 'selected' : ''}>${U.esc(c.company)}</option>`).join('')}
        </select><span class="err"></span></div>
      <div class="field"><label>Status</label>
        <select name="status">${Object.keys(U.proposalStatus).map((s) => `<option value="${s}" ${s === (p ? p.status : 'rascunho') ? 'selected' : ''}>${U.label(U.proposalStatus, s)}</option>`).join('')}</select></div>
    </div>
    <div class="field"><label>Título *</label><input name="title" value="${v('title')}" required><span class="err"></span></div>
    <div class="field"><label>Serviço *</label><input name="service" value="${v('service')}" required><span class="err"></span></div>
    <div class="form-row">
      <div class="field"><label>Valor (R$) *</label>
        <input name="value_reais" type="number" min="0" step="0.01" value="${p ? (p.value_cents / 100).toFixed(2) : ''}" required><span class="err"></span></div>
      <div class="field"><label>Prazo estimado (dias)</label>
        <input name="estimated_days" type="number" min="1" max="3650" value="${p && p.estimated_days ? p.estimated_days : ''}"><span class="err"></span></div>
    </div>
    <div class="field"><label>Validade</label><input name="valid_until" type="date" value="${p && p.valid_until ? p.valid_until.slice(0, 10) : ''}"><span class="err"></span></div>
    <div class="field"><label>Escopo</label><textarea name="scope" rows="3">${v('scope')}</textarea><span class="err"></span></div>
    <div class="field"><label>Entregáveis</label><textarea name="deliverables" rows="3">${v('deliverables')}</textarea><span class="err"></span></div>
    <div class="field"><label>Condições comerciais</label><textarea name="terms" rows="2">${v('terms')}</textarea><span class="err"></span></div>`;
}

RB.views.propostas = {
  async render(el, params) {
    if (params && params.id) return RB.views.propostas.detail(el, parseInt(params.id, 10));
    // Integração: Pipeline entrega prefill via sessionStorage ("Nova proposta"
    // no lead convertido) e o formulário abre já preenchido.
    let handoff = null;
    try {
      handoff = JSON.parse(sessionStorage.getItem('rb.proposal.prefill') || 'null');
      sessionStorage.removeItem('rb.proposal.prefill');
    } catch { handoff = null; }
    const willCreate = Boolean(handoff);
    el.innerHTML = `
      <div class="page-head">
        <div><h1>Propostas comerciais</h1><p>Crie, envie e acompanhe propostas para clientes.</p></div>
        <button class="btn primary" id="btnNew">+ Nova proposta</button>
      </div>
      <div class="toolbar">
        <div class="search">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/></svg>
          <input id="q" type="search" placeholder="Buscar por título ou cliente…" aria-label="Buscar propostas">
        </div>
        <select class="select" id="statusFilter" aria-label="Filtrar por status">
          <option value="">Todos os status</option>
          ${Object.keys(U.proposalStatus).map((s) => `<option value="${s}">${U.label(U.proposalStatus, s)}</option>`).join('')}
        </select>
      </div>
      <div id="listArea">${RB.components.skeleton(5)}</div>`;

    let state = { q: '', status: '' };
    const area = el.querySelector('#listArea');

    async function load() {
      area.innerHTML = RB.components.skeleton(4);
      const params = new URLSearchParams();
      if (state.q) params.set('q', state.q);
      if (state.status) params.set('status', state.status);
      try {
        const rows = await RB.api.get('/proposals' + (params.toString() ? '?' + params : ''));
        if (!rows.length) {
          area.innerHTML = RB.components.empty('Nenhuma proposta', 'Crie a primeira proposta comercial.', '<button class="btn primary" data-new>Nova proposta</button>');
          area.querySelector('[data-new]')?.addEventListener('click', () => openForm());
          return;
        }
        area.innerHTML = `
          <div class="table-wrap"><table>
            <thead><tr><th>Proposta</th><th>Cliente</th><th>Serviço</th><th>Valor</th><th>Validade</th><th>Status</th><th style="text-align:right">Ações</th></tr></thead>
            <tbody>${rows.map((p) => `
              <tr>
                <td><a href="/propostas-detalhe.html?id=${p.id}"><b>${U.esc(p.title)}</b></a></td>
                <td>${U.esc(p.client_company)}</td>
                <td class="muted">${U.esc(p.service)}</td>
                <td class="mono">${U.fmtBRL(p.value_cents)}</td>
                <td class="muted ${p.valid_until && p.valid_until < U.todayISO() && p.status === 'enviada' ? 'overdue' : ''}">${U.fmtDate(p.valid_until)}</td>
                <td><span class="pill ${U.pillClass(p.status)}"><i></i>${U.label(U.proposalStatus, p.status)}</span></td>
                <td><div class="row-actions">
                  ${p.status === 'aceita' ? `<button class="btn sm primary" data-to-project="${p.id}" title="Criar projeto com os dados desta proposta">Criar projeto</button>` : ''}
                  <button class="btn sm" data-edit="${p.id}">Editar</button>
                  <button class="btn sm danger" data-del="${p.id}">Excluir</button>
                </div></td>
              </tr>`).join('')}</tbody>
          </table></div>`;
        area.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', async () => {
          const [p, clients] = await Promise.all([RB.api.get('/proposals/' + b.dataset.edit), RB.api.get('/clients')]);
          openForm(p, clients);
        }));
        area.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', async () => {
          const yes = await RB.components.confirm('Excluir proposta?', 'Esta ação não pode ser desfeita.', 'Excluir');
          if (!yes) return;
          try { await RB.api.del('/proposals/' + b.dataset.del); RB.components.toast('Proposta excluída.', 'success'); load(); }
          catch (err) { RB.components.toast(err.error || 'Não foi possível excluir.', 'error'); }
        }));
        // Integração: proposta aceita -> criar projeto preenchido.
        area.querySelectorAll('[data-to-project]').forEach((b) => b.addEventListener('click', async () => {
          const proposal = await RB.api.get('/proposals/' + b.dataset.toProject);
          sessionStorage.setItem('rb.project.prefill', JSON.stringify({
            name: proposal.title,
            client_id: proposal.client_id,
            description: proposal.scope || '',
            value_cents: proposal.value_cents,
          }));
          location.href = '/projetos.html';
        }));
      } catch (err) {
        area.innerHTML = RB.components.empty('Erro ao carregar propostas', err.error || '');
      }
    }

    async function openForm(p, clients) {
      clients = clients || await RB.api.get('/clients');
      await RB.components.openForm({
        title: p ? 'Editar proposta' : 'Nova proposta',
        fieldsHTML: proposalFormFields(p, clients),
        submitLabel: p ? 'Salvar alterações' : 'Criar proposta',
        wide: true,
        onSubmit: async (data) => {
          const payload = {
            ...data,
            client_id: Number(data.client_id),
            value_cents: Math.round(parseFloat(data.value_reais || 0) * 100),
            estimated_days: data.estimated_days ? Number(data.estimated_days) : null,
          };
          delete payload.value_reais;
          if (p) await RB.api.put(`/proposals/${p.id}`, payload);
          else await RB.api.post('/proposals', payload);
          RB.components.toast(p ? 'Proposta atualizada.' : 'Proposta criada.', 'success');
          await load();
        },
      });
    }

    el.querySelector('#btnNew').addEventListener('click', () => openForm());
    el.querySelector('#q').addEventListener('input', U.debounce((e) => { state.q = e.target.value; load(); }, 300));
    el.querySelector('#statusFilter').addEventListener('change', (e) => { state.status = e.target.value; load(); });
    load();
    if (willCreate && handoff) {
      // Converte o prefill no formato que openForm espera (value_cents).
      openForm({
        client_id: handoff.client_id,
        title: handoff.title || '',
        service: handoff.service || '',
        value_cents: handoff.value_reais ? Math.round(Number(handoff.value_reais) * 100) : '',
      });
    }
  },

  async detail(el, id) {
    el.innerHTML = RB.components.skeleton(4);
    let p;
    try {
      p = await RB.api.get('/proposals/' + id);
    } catch (err) {
      el.innerHTML = RB.components.empty('Proposta não encontrada', err.error || '');
      return;
    }
    el.innerHTML = `
      <div class="page-head no-print">
        <div>
          <p style="margin:0 0 6px"><a href="/propostas.html">← Propostas</a></p>
          <h1>${U.esc(p.title)}</h1>
          <p>${U.esc(p.client_company)} · ${U.label(U.proposalStatus, p.status)}</p>
        </div>
        <div style="display:flex;gap:10px">
          <button class="btn" id="btnEdit">Editar</button>
          <button class="btn primary" id="btnPrint">Imprimir / PDF</button>
        </div>
      </div>
      <div class="card">
        <div class="detail-grid">
          <div class="item"><label>Cliente</label>${U.esc(p.client_company)}<br><span class="muted">${U.esc(p.client_name)} · ${U.esc(p.client_email || '')}</span></div>
          <div class="item"><label>Serviço</label>${U.esc(p.service)}</div>
          <div class="item"><label>Valor</label><b style="font-size:20px">${U.fmtBRL(p.value_cents)}</b></div>
          <div class="item"><label>Prazo estimado</label>${p.estimated_days ? p.estimated_days + ' dias' : '—'}</div>
          <div class="item"><label>Validade</label>${U.fmtDate(p.valid_until)}</div>
          <div class="item"><label>Status</label><span class="pill ${U.pillClass(p.status)}"><i></i>${U.label(U.proposalStatus, p.status)}</span></div>
        </div>
        ${p.scope ? `<div style="margin:18px 0"><h2>Escopo</h2><p style="white-space:pre-wrap;margin:0">${U.esc(p.scope)}</p></div>` : ''}
        ${p.deliverables ? `<div style="margin:18px 0"><h2>Entregáveis</h2><p style="white-space:pre-wrap;margin:0">${U.esc(p.deliverables)}</p></div>` : ''}
        ${p.terms ? `<div style="margin:18px 0"><h2>Condições comerciais</h2><p style="white-space:pre-wrap;margin:0">${U.esc(p.terms)}</p></div>` : ''}
        <p class="small muted no-print" style="border-top:1px solid var(--border);padding-top:14px">
          Proposta gerada pela Rockford Business OS · ${U.fmtDateTime(p.created_at)}.
        </p>
      </div>`;
    el.querySelector('#btnPrint').addEventListener('click', () => window.print());
    el.querySelector('#btnEdit').addEventListener('click', async () => {
      const clients = await RB.api.get('/clients');
      await RB.components.openForm({
        title: 'Editar proposta',
        fieldsHTML: proposalFormFields(p, clients),
        submitLabel: 'Salvar alterações',
        wide: true,
        onSubmit: async (data) => {
          const payload = {
            ...data, client_id: Number(data.client_id),
            value_cents: Math.round(parseFloat(data.value_reais || 0) * 100),
            estimated_days: data.estimated_days ? Number(data.estimated_days) : null,
          };
          delete payload.value_reais;
          await RB.api.put('/proposals/' + id, payload);
          RB.components.toast('Proposta atualizada.', 'success');
          RB.views.propostas.detail(el, id);
        },
      });
    });
  },
};
