'use strict';
/* Atividade (Audit Log): histórico real de operações — somente leitura.
   Filtros por autor, módulo, ação, período e busca; detalhe mostra o
   antes/depois da operação na mesma transação. Não existe edição. */

/* Atividade: histórico de auditoria com filtros, paginação e detalhe. */

RB.views = RB.views || {};
const U = RB.utils;

const STATE = { filters: {}, page: 1, limit: 25, meta: null };

function selectHTML(id, options, placeholder) {
  return `<select id="${id}" aria-label="${U.esc(placeholder)}"><option value="">${U.esc(placeholder)}</option>${options}</select>`;
}

RB.views.atividade = {
  async render(el) {
    el.innerHTML = `
      <div class="page-head">
        <div><h1>Atividade</h1><p>Histórico completo das operações reais no sistema. Somente leitura — nada é editado ou apagado.</p></div>
      </div>
      <div class="toolbar audit-toolbar">
        <div class="search">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/></svg>
          <input id="auditQ" type="search" placeholder="Buscar no resumo ou registro…" aria-label="Buscar">
        </div>
        ${selectHTML('auditActor', '', 'Autor')}
        ${selectHTML('auditModule', '', 'Módulo')}
        ${selectHTML('auditAction', '', 'Ação')}
        <input id="auditFrom" type="date" aria-label="De">
        <input id="auditTo" type="date" aria-label="Até">
        <button class="btn sm ghost" id="auditClear">Limpar</button>
      </div>
      <div class="table-wrap" id="auditTable">${RB.components.skeleton(5)}</div>
      <div class="pager">
        <button class="btn sm ghost" id="auditPrev">← Anterior</button>
        <span class="small muted" id="auditPage"></span>
        <button class="btn sm ghost" id="auditNext">Próxima →</button>
      </div>`;

    try {
      STATE.meta = await RB.api.get('/audit/meta');
    } catch (err) {
      el.querySelector('#auditTable').innerHTML = RB.components.empty('Erro ao carregar filtros', err.error || '');
      return;
    }
    el.querySelector('#auditActor').innerHTML += (STATE.meta.actors || [])
      .map((a) => `<option value="${a.actor_user_id ?? ''}">${U.esc(a.actor_name || 'Sistema')}</option>`).join('');
    el.querySelector('#auditModule').innerHTML += (STATE.meta.modules || [])
      .map((m) => `<option value="${U.esc(m.module)}">${U.esc(U.label(U.auditModule, m.module))}</option>`).join('');
    el.querySelector('#auditAction').innerHTML += (STATE.meta.actions || [])
      .map((a) => `<option value="${U.esc(a.action)}">${U.esc(U.label(U.auditAction, a.action))}</option>`).join('');

    const refresh = U.debounce(() => { STATE.page = 1; this.load(el); }, 350);
    el.querySelector('#auditQ').addEventListener('input', refresh);
    ['auditActor', 'auditModule', 'auditAction', 'auditFrom', 'auditTo'].forEach((id) => {
      el.querySelector(`#${id}`).addEventListener('change', () => { STATE.page = 1; this.load(el); });
    });
    el.querySelector('#auditClear').addEventListener('click', () => {
      el.querySelector('#auditQ').value = '';
      ['auditActor', 'auditModule', 'auditAction', 'auditFrom', 'auditTo'].forEach((id) => { el.querySelector(`#${id}`).value = ''; });
      STATE.page = 1;
      this.load(el);
    });
    el.querySelector('#auditPrev').addEventListener('click', () => { if (STATE.page > 1) { STATE.page -= 1; this.load(el); } });
    el.querySelector('#auditNext').addEventListener('click', () => { STATE.page += 1; this.load(el); });

    this.load(el);
  },

  async load(el) {
    const table = el.querySelector('#auditTable');
    table.innerHTML = RB.components.skeleton(4);
    const params = new URLSearchParams({ limit: String(STATE.limit), page: String(STATE.page) });
    const value = (id) => el.querySelector(`#${id}`).value.trim();
    if (value('auditQ')) params.set('q', value('auditQ'));
    if (value('auditActor')) params.set('actor_user_id', value('auditActor'));
    if (value('auditModule')) params.set('module', value('auditModule'));
    if (value('auditAction')) params.set('action', value('auditAction'));
    if (value('auditFrom')) params.set('from', value('auditFrom'));
    if (value('auditTo')) params.set('to', value('auditTo'));
    try {
      const data = await RB.api.get(`/audit?${params.toString()}`);
      if (!data.items.length) {
        table.innerHTML = RB.components.empty('Nenhum registro no período', 'Ajuste os filtros para ver mais resultados.');
      } else {
        table.innerHTML = `
          <table class="audit-table">
            <thead><tr><th>Quando</th><th>Autor</th><th>Operação</th><th>Registro</th><th>Resumo</th></tr></thead>
            <tbody>
              ${data.items.map((item) => `
                <tr class="audit-row" data-id="${item.id}" tabindex="0" role="button" aria-label="Detalhes do registro ${item.id}">
                  <td class="nowrap small">${U.fmtDateTime(item.created_at)}</td>
                  <td class="small">${U.esc(item.actor_name || 'Sistema')}<br><span class="muted">${U.esc(item.actor_role || '')}</span></td>
                  <td><span class="pill ${U.pillClass(item.action === 'deleted' ? 'perdido' : item.action === 'created' ? 'novo' : 'novo')}">${U.esc(U.label(U.auditModule, item.module))} · ${U.esc(U.label(U.auditAction, item.action))}</span></td>
                  <td class="small">${item.entity_type ? `${U.esc(item.entity_type)} #${U.esc(item.entity_id)}` : '—'}<br><span class="muted">${U.esc(item.entity_label || '')}</span></td>
                  <td class="small">${U.esc(item.summary || '')}</td>
                </tr>`).join('')}
            </tbody>
          </table>`;
        table.querySelectorAll('.audit-row').forEach((row) => {
          row.addEventListener('click', () => this.openDetail(row.dataset.id));
          row.addEventListener('keydown', (e) => { if (e.key === 'Enter') this.openDetail(row.dataset.id); });
        });
      }
      el.querySelector('#auditPage').textContent = `Página ${data.page} de ${data.pages} · ${data.total} registro(s)`;
      el.querySelector('#auditPrev').disabled = data.page <= 1;
      el.querySelector('#auditNext').disabled = data.page >= data.pages;
    } catch (err) {
      table.innerHTML = RB.components.empty('Erro ao carregar o histórico', err.error || '');
    }
  },

  async openDetail(id) {
    let item;
    try {
      item = await RB.api.get(`/audit/${id}`);
    } catch (err) {
      RB.components.toast(err.error || 'Registro não encontrado.', 'error');
      return;
    }
    const block = (label, value) => `
      <div class="audit-snapshot"><h3 class="small muted">${label}</h3>
        <pre>${U.esc(value === null || value === undefined ? '—' : JSON.stringify(value, null, 2))}</pre>
      </div>`;
    const meta = [
      ['Autor', `${item.actor_name || 'Sistema'}${item.actor_role ? ` (${item.actor_role})` : ''}`],
      ['Operação', `${U.label(U.auditModule, item.module)} · ${U.label(U.auditAction, item.action)}`],
      ['Registro', item.entity_type ? `${item.entity_type} #${item.entity_id}${item.entity_label ? ` — ${item.entity_label}` : ''}` : '—'],
      ['Quando', U.fmtDateTime(item.created_at)],
      ['Request', item.request_id || '—'],
    ];
    const overlay = document.createElement('div');
    overlay.className = 'overlay';
    overlay.innerHTML = `
      <div class="modal wide" role="dialog" aria-modal="true" aria-label="Detalhe do registro de atividade">
        <div class="modal-head"><h2>Registro #${item.id}</h2>
          <button class="icon-btn" data-close aria-label="Fechar"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 6l12 12M18 6L6 18"/></svg></button>
        </div>
        <div class="modal-body">
          <div class="detail-grid">${meta.map(([k, v]) => `<div><span class="muted small">${k}</span><div>${U.esc(v)}</div></div>`).join('')}</div>
          ${item.summary ? `<p class="small"><b>Resumo:</b> ${U.esc(item.summary)}</p>` : ''}
          ${item.snapshots_hidden
            ? '<p class="small muted">Snapshots de dados (antes/depois) disponíveis apenas para administradores.</p>'
            : `<div class="audit-snapshots">
            ${block('Antes', item.before)}
            ${block('Depois', item.after)}
          </div>`}
        </div>
        <div class="modal-foot"><span class="spacer"></span><button class="btn" data-close>Fechar</button></div>
      </div>`;
    document.body.appendChild(overlay);
    overlay.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => overlay.remove()));
    overlay.addEventListener('mousedown', (e) => { if (e.target === overlay) overlay.remove(); });
  },
};
