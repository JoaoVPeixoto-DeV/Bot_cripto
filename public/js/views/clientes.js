'use strict';
/* CRM: tabela com busca (nome/empresa/e-mail) e filtro de status.
   Modal de detalhe com contadores de projetos/propostas; exclusão pede
   confirmação e o backend bloqueia (409) se houver vínculos. */

/* CRM de clientes: busca, filtro por status, CRUD com confirmação de exclusão. */

RB.views = RB.views || {};
const U = RB.utils;

function clientFormFields(c) {
  const v = (k) => U.esc(c ? c[k] ?? '' : '');
  const opt = (list, cur) => list.map((x) => `<option value="${x}" ${x === cur ? 'selected' : ''}>${U.esc(U.label(list === U.clientStatus ? U.clientStatus : { instagram: 'Instagram', indicacao: 'Indicação', google: 'Google', feira: 'Feira / evento', outro: 'Outro' }, x))}</option>`).join('');
  return `
    <div class="form-row">
      <div class="field"><label for="f-name">Nome *</label><input id="f-name" name="name" value="${v('name')}" required><span class="err"></span></div>
      <div class="field"><label for="f-company">Empresa *</label><input id="f-company" name="company" value="${v('company')}" required><span class="err"></span></div>
    </div>
    <div class="form-row">
      <div class="field"><label for="f-email">E-mail</label><input id="f-email" name="email" type="email" value="${v('email')}"><span class="err"></span></div>
      <div class="field"><label for="f-phone">Telefone</label><input id="f-phone" name="phone" value="${v('phone')}"><span class="err"></span></div>
    </div>
    <div class="form-row">
      <div class="field"><label for="f-city">Cidade</label><input id="f-city" name="city" value="${v('city')}"><span class="err"></span></div>
      <div class="field"><label for="f-status">Status</label><select id="f-status" name="status">${opt(U.clientStatus, c ? c.status : 'ativo')}</select><span class="err"></span></div>
    </div>
    <div class="field"><label for="f-origin">Origem</label>
      <select id="f-origin" name="origin">
        ${[['instagram', 'Instagram'], ['indicacao', 'Indicação'], ['google', 'Google'], ['feira', 'Feira / evento'], ['outro', 'Outro']]
          .map(([x, l]) => `<option value="${x}" ${x === (c ? c.origin : 'outro') ? 'selected' : ''}>${l}</option>`).join('')}
      </select><span class="err"></span></div>
    <div class="field"><label for="f-notes">Observações</label><textarea id="f-notes" name="notes" rows="3">${v('notes')}</textarea><span class="err"></span></div>`;
}

RB.views.clientes = {
  async render(el) {
    el.innerHTML = `
      <div class="page-head">
        <div><h1>Clientes</h1><p>Base de clientes e histórico comercial.</p></div>
        <button class="btn primary" id="btnNew">+ Novo cliente</button>
      </div>
      <div class="toolbar">
        <div class="search">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/></svg>
          <input id="q" type="search" placeholder="Buscar por nome, empresa ou e-mail…" aria-label="Buscar clientes">
        </div>
        <select class="select" id="statusFilter" aria-label="Filtrar por status">
          <option value="">Todos os status</option>
          ${U.clientStatus.map((s) => `<option value="${s}">${U.label(U.clientStatus, s)}</option>`).join('')}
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
        const rows = await RB.api.get('/clients' + (params.toString() ? '?' + params : ''));
        if (!rows.length) {
          area.innerHTML = RB.components.empty('Nenhum cliente encontrado', 'Ajuste a busca ou cadastre o primeiro cliente.', '<button class="btn primary" data-new>Novo cliente</button>');
          area.querySelector('[data-new]')?.addEventListener('click', () => openForm());
          return;
        }
        area.innerHTML = `
          <div class="table-wrap"><table>
            <thead><tr><th>Cliente</th><th>Empresa</th><th>Contato</th><th>Cidade</th><th>Status</th><th>Cadastro</th><th style="text-align:right">Ações</th></tr></thead>
            <tbody>${rows.map((c) => `
              <tr>
                <td><b>${U.esc(c.name)}</b></td>
                <td>${U.esc(c.company)}</td>
                <td class="muted small">${U.esc(c.email || '—')}<br>${U.esc(c.phone || '—')}</td>
                <td>${U.esc(c.city || '—')}</td>
                <td><span class="pill ${U.pillClass(c.status)}"><i></i>${U.label(U.clientStatus, c.status)}</span></td>
                <td class="muted">${U.fmtDate(c.created_at.slice(0, 10))}</td>
                <td><div class="row-actions">
                  <button class="btn sm" data-detail="${c.id}">Detalhes</button>
                  <button class="btn sm" data-edit="${c.id}">Editar</button>
                  <button class="btn sm danger" data-del="${c.id}">Excluir</button>
                </div></td>
              </tr>`).join('')}</tbody>
          </table></div>`;
        bindRows();
      } catch (err) {
        area.innerHTML = RB.components.empty('Erro ao carregar clientes', err.error || '');
      }
    }

    async function openForm(client) {
      const ok = await RB.components.openForm({
        title: client ? 'Editar cliente' : 'Novo cliente',
        fieldsHTML: clientFormFields(client),
        submitLabel: client ? 'Salvar alterações' : 'Cadastrar',
        onSubmit: async (data) => {
          const payload = { ...data, status: data.status || 'ativo', origin: data.origin || 'outro' };
          if (client) await RB.api.put(`/clients/${client.id}`, payload);
          else await RB.api.post('/clients', payload);
          RB.components.toast(client ? 'Cliente atualizado.' : 'Cliente cadastrado.', 'success');
          await load();
        },
      });
      return ok;
    }

    function bindRows() {
      area.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', async () => {
        const c = await RB.api.get('/clients/' + b.dataset.edit);
        openForm(c);
      }));
      area.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', async () => {
        const c = await RB.api.get('/clients/' + b.dataset.del);
        const yes = await RB.components.confirm('Excluir cliente?', `${c.company} será removido permanentemente. Clientes com projetos ou propostas não podem ser excluídos.`, 'Excluir');
        if (!yes) return;
        try {
          await RB.api.del('/clients/' + c.id);
          RB.components.toast('Cliente excluído.', 'success');
          load();
        } catch (err) {
          RB.components.toast(err.error || 'Não foi possível excluir.', 'error');
        }
      }));
      area.querySelectorAll('[data-detail]').forEach((b) => b.addEventListener('click', async () => {
        const c = await RB.api.get('/clients/' + b.dataset.detail);
        const overlay = document.createElement('div');
        overlay.className = 'overlay';
        overlay.innerHTML = `
          <div class="modal" role="dialog" aria-modal="true" style="max-width:520px">
            <div class="modal-head"><h2>${U.esc(c.company)}</h2>
              <button class="icon-btn" data-close aria-label="Fechar"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>
            <div class="modal-body">
              <div class="detail-grid">
                <div class="item"><label>Responsável</label>${U.esc(c.name)}</div>
                <div class="item"><label>E-mail</label>${U.esc(c.email || '—')}</div>
                <div class="item"><label>Telefone</label>${U.esc(c.phone || '—')}</div>
                <div class="item"><label>Cidade</label>${U.esc(c.city || '—')}</div>
                <div class="item"><label>Status</label>${U.label(U.clientStatus, c.status)}</div>
                <div class="item"><label>Origem</label>${U.esc(c.origin || '—')}</div>
                <div class="item"><label>Projetos</label>${c.projectsCount ?? 0}</div>
                <div class="item"><label>Propostas</label>${c.proposalsCount ?? 0}</div>
              </div>
              ${c.notes ? `<p class="muted" style="white-space:pre-wrap">${U.esc(c.notes)}</p>` : ''}
              <div style="display:flex;gap:10px;margin-top:16px">
                <button class="btn primary" data-edit>Editar</button>
                <button class="btn danger" data-del>Excluir</button>
              </div>
            </div>
          </div>`;
        document.body.appendChild(overlay);
        overlay.querySelector('[data-close]').addEventListener('click', () => overlay.remove());
        overlay.addEventListener('mousedown', (e) => { if (e.target === overlay) overlay.remove(); });
        overlay.querySelector('[data-edit]').addEventListener('click', () => { overlay.remove(); openForm(c); });
        overlay.querySelector('[data-del]').addEventListener('click', async () => {
          overlay.remove();
          const yes = await RB.components.confirm('Excluir cliente?', `${c.company} será removido permanentemente.`, 'Excluir');
          if (!yes) return;
          try { await RB.api.del('/clients/' + c.id); RB.components.toast('Cliente excluído.', 'success'); load(); }
          catch (err) { RB.components.toast(err.error || 'Não foi possível excluir.', 'error'); }
        });
      }));
    }

    el.querySelector('#btnNew').addEventListener('click', () => openForm());
    el.querySelector('#q').addEventListener('input', U.debounce((e) => { state.q = e.target.value; load(); }, 300));
    el.querySelector('#statusFilter').addEventListener('change', (e) => { state.status = e.target.value; load(); });
    load();
  },
};
