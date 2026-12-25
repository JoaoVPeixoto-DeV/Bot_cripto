'use strict';
/* Projetos: lista com busca/filtro e detalhe (/projetos-detalhe.html?id=)
   com tarefas do projeto (marcar concluída) e movimentações financeiras
   vinculadas. O valor do formulário vem em reais e vira centavos aqui. */

/* Projetos: lista, detalhe (tarefas + financeiro) e CRUD. */

RB.views = RB.views || {};
const U = RB.utils;

async function loadRefs() {
  const [clients, users] = await Promise.all([RB.api.get('/clients'), RB.api.get('/users')]);
  return { clients, users };
}

function projectFormFields(p, refs) {
  const v = (k) => U.esc(p ? p[k] ?? '' : '');
  return `
    <div class="field"><label>Nome do projeto *</label><input name="name" value="${v('name')}" required><span class="err"></span></div>
    <div class="form-row">
      <div class="field"><label>Cliente *</label>
        <select name="client_id" required>
          <option value="">Selecione…</option>
          ${refs.clients.map((c) => `<option value="${c.id}" ${p && p.client_id === c.id ? 'selected' : ''}>${U.esc(c.company)}</option>`).join('')}
        </select><span class="err"></span></div>
      <div class="field"><label>Responsável</label>
        <select name="responsible_id">
          <option value="">Sem responsável</option>
          ${refs.users.map((u) => `<option value="${u.id}" ${p && p.responsible_id === u.id ? 'selected' : ''}>${U.esc(u.name)}</option>`).join('')}
        </select><span class="err"></span></div>
    </div>
    <div class="form-row">
      <div class="field"><label>Valor contratado (R$) *</label>
        <input name="value_reais" type="number" min="0" step="0.01" value="${p ? (p.value_cents / 100).toFixed(2) : ''}" required placeholder="Ex.: 8900.00"><span class="err"></span></div>
      <div class="field"><label>Status</label>
        <select name="status">${Object.keys(U.projectStatus).map((s) => `<option value="${s}" ${s === (p ? p.status : 'planejamento') ? 'selected' : ''}>${U.label(U.projectStatus, s)}</option>`).join('')}</select><span class="err"></span></div>
    </div>
    <div class="form-row">
      <div class="field"><label>Início</label><input name="start_date" type="date" value="${p && p.start_date ? p.start_date.slice(0, 10) : ''}"><span class="err"></span></div>
      <div class="field"><label>Prazo de entrega</label><input name="due_date" type="date" value="${p && p.due_date ? p.due_date.slice(0, 10) : ''}"><span class="err"></span></div>
    </div>
    <div class="field"><label>Descrição</label><textarea name="description" rows="3">${v('description')}</textarea><span class="err"></span></div>`;
}

RB.views.projetos = {
  async render(el, params) {
    if (params && params.id) return RB.views.projetos.detail(el, parseInt(params.id, 10));
    // Integração: Proposta aceita entrega prefill via sessionStorage.
    let handoff = null;
    try {
      handoff = JSON.parse(sessionStorage.getItem('rb.project.prefill') || 'null');
      sessionStorage.removeItem('rb.project.prefill');
    } catch { handoff = null; }
    const willCreate = Boolean(handoff);
    el.innerHTML = `
      <div class="page-head">
        <div><h1>Projetos</h1><p>Trabalhos contratados, prazos e responsáveis.</p></div>
        <button class="btn primary" id="btnNew">+ Novo projeto</button>
      </div>
      <div class="toolbar">
        <div class="search">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/></svg>
          <input id="q" type="search" placeholder="Buscar por projeto ou cliente…" aria-label="Buscar projetos">
        </div>
        <select class="select" id="statusFilter" aria-label="Filtrar por status">
          <option value="">Todos os status</option>
          ${Object.keys(U.projectStatus).map((s) => `<option value="${s}">${U.label(U.projectStatus, s)}</option>`).join('')}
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
        const rows = await RB.api.get('/projects' + (params.toString() ? '?' + params : ''));
        if (!rows.length) {
          area.innerHTML = RB.components.empty('Nenhum projeto encontrado', 'Cadastre o primeiro projeto contratado.', '<button class="btn primary" data-new>Novo projeto</button>');
          area.querySelector('[data-new]')?.addEventListener('click', () => openForm());
          return;
        }
        area.innerHTML = `
          <div class="table-wrap"><table>
            <thead><tr><th>Projeto</th><th>Cliente</th><th>Valor</th><th>Prazo</th><th>Status</th><th>Tarefas</th><th style="text-align:right">Ações</th></tr></thead>
            <tbody>${rows.map((p) => `
              <tr>
                <td><a href="/projetos-detalhe.html?id=${p.id}"><b>${U.esc(p.name)}</b></a></td>
                <td>${U.esc(p.client_company)}</td>
                <td class="mono">${U.fmtBRL(p.value_cents)}</td>
                <td class="muted ${p.due_date && p.due_date < U.todayISO() && p.status !== 'concluido' ? 'overdue' : ''}">${U.fmtDate(p.due_date)}</td>
                <td><span class="pill ${U.pillClass(p.status)}"><i></i>${U.label(U.projectStatus, p.status)}</span></td>
                <td class="muted">${p.total_tasks ? `${p.total_tasks - p.open_tasks}/${p.total_tasks} feitas` : '—'}</td>
                <td><div class="row-actions">
                  <button class="btn sm" data-edit="${p.id}">Editar</button>
                  <button class="btn sm danger" data-del="${p.id}">Excluir</button>
                </div></td>
              </tr>`).join('')}</tbody>
          </table></div>`;
        area.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', async () => {
          const [p, refs] = await Promise.all([RB.api.get('/projects/' + b.dataset.edit), loadRefs()]);
          openForm(p, refs);
        }));
        area.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', async () => {
          const yes = await RB.components.confirm('Excluir projeto?', 'O projeto será removido. Tarefas vinculadas ficam sem projeto.', 'Excluir');
          if (!yes) return;
          try {
            await RB.api.del('/projects/' + b.dataset.del);
            RB.components.toast('Projeto excluído.', 'success');
            load();
          } catch (err) { RB.components.toast(err.error || 'Não foi possível excluir.', 'error'); }
        }));
      } catch (err) {
        area.innerHTML = RB.components.empty('Erro ao carregar projetos', err.error || '');
      }
    }

    async function openForm(p, refs) {
      refs = refs || await loadRefs();
      await RB.components.openForm({
        title: p ? 'Editar projeto' : 'Novo projeto',
        fieldsHTML: projectFormFields(p, refs),
        submitLabel: p ? 'Salvar alterações' : 'Criar projeto',
        onSubmit: async (data) => {
          const payload = {
            ...data,
            value_cents: Math.round(parseFloat(data.value_reais || 0) * 100),
            responsible_id: data.responsible_id ? Number(data.responsible_id) : null,
            client_id: Number(data.client_id),
          };
          delete payload.value_reais;
          if (p) await RB.api.put(`/projects/${p.id}`, payload);
          else await RB.api.post('/projects', payload);
          RB.components.toast(p ? 'Projeto atualizado.' : 'Projeto criado.', 'success');
          await load();
        },
      });
    }

    el.querySelector('#btnNew').addEventListener('click', () => openForm());
    el.querySelector('#q').addEventListener('input', U.debounce((e) => { state.q = e.target.value; load(); }, 300));
    el.querySelector('#statusFilter').addEventListener('change', (e) => { state.status = e.target.value; load(); });
    load();
    if (willCreate && handoff) {
      openForm({
        name: handoff.name || '',
        client_id: handoff.client_id,
        description: handoff.description || '',
        value_cents: handoff.value_cents || '',
      });
      RB.components.toast('Projeto pré-preenchido com os dados da proposta aceita.', 'success');
    }
  },

  async detail(el, id) {
    el.innerHTML = RB.components.skeleton(4);
    let p;
    try {
      p = await RB.api.get('/projects/' + id);
    } catch (err) {
      el.innerHTML = RB.components.empty('Projeto não encontrado', err.error || '');
      return;
    }
    const financeTotal = (p.finances || []).reduce((s, f) => s + f.amount_cents, 0);
    el.innerHTML = `
      <div class="page-head">
        <div>
          <p style="margin:0 0 6px"><a href="/projetos.html">← Projetos</a></p>
          <h1>${U.esc(p.name)}</h1>
          <p>${U.esc(p.client_company)} · ${U.esc(p.responsible_name || 'Sem responsável')}</p>
        </div>
        <div style="display:flex;gap:10px">
          <button class="btn" id="btnEdit">Editar</button>
          <button class="btn primary" id="btnTask">+ Tarefa</button>
        </div>
      </div>
      <div class="kpis">
        <div class="kpi"><div class="label">Valor contratado</div><div class="value">${U.fmtBRL(p.value_cents)}</div></div>
        <div class="kpi"><div class="label">Status</div><div class="value" style="font-size:19px"><span class="pill ${U.pillClass(p.status)}"><i></i>${U.label(U.projectStatus, p.status)}</span></div></div>
        <div class="kpi"><div class="label">Início</div><div class="value" style="font-size:19px">${U.fmtDate(p.start_date)}</div></div>
        <div class="kpi"><div class="label">Prazo</div><div class="value ${p.due_date && p.due_date < U.todayISO() && p.status !== 'concluido' ? 'overdue' : ''}" style="font-size:19px">${U.fmtDate(p.due_date)}</div></div>
      </div>
      ${p.description ? `<div class="card" style="margin-bottom:14px"><h2>Descrição</h2><p style="margin:0;white-space:pre-wrap">${U.esc(p.description)}</p></div>` : ''}
      <div class="grid-2">
        <div class="card">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
            <h2 style="margin:0">Tarefas (${p.tasks.filter((t) => t.status === 'feito').length}/${p.tasks.length} feitas)</h2>
          </div>
          ${p.tasks.map((t) => `
            <div class="task-row">
              <button class="check-btn ${t.status === 'feito' ? 'done' : ''}" data-toggle="${t.id}" aria-label="Alternar conclusão">
                ${t.status === 'feito' ? '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><path d="M5 13l4 4L19 7"/></svg>' : ''}
              </button>
              <div style="flex:1;min-width:0">
                <div style="font-weight:600;${t.status === 'feito' ? 'text-decoration:line-through;color:var(--muted)' : ''}">${U.esc(t.title)}</div>
                <div class="small muted">${U.esc(t.assignee_name || 'Sem responsável')}</div>
              </div>
              <span class="pill ${t.priority === 'alta' ? 'red' : t.priority === 'media' ? 'amber' : 'gray'}">${U.label(U.taskPriority, t.priority)}</span>
              <span class="small ${t.due_date && t.due_date < U.todayISO() && t.status !== 'feito' ? 'overdue' : 'muted'}">${U.fmtDate(t.due_date)}</span>
            </div>`).join('') || RB.components.empty('Sem tarefas', 'Adicione a primeira tarefa deste projeto.')}
        </div>
        <div class="card">
          <h2>Movimentações do projeto</h2>
          ${p.finances.map((f) => `
            <div class="activity-item">
              <span class="activity-dot" style="background:${f.type === 'receita' ? 'var(--green)' : 'var(--red)'}"></span>
              <div style="flex:1"><div style="font-weight:600">${U.esc(f.description)}</div>
              <div class="small muted">${U.label(U.financeStatus, f.status)} · vence ${U.fmtDate(f.due_date)}</div></div>
              <b class="mono">${U.fmtBRL(f.amount_cents)}</b>
            </div>`).join('') || RB.components.empty('Sem movimentações', 'Lance receitas e despesas deste projeto no Financeiro.')}
          ${p.finances.length ? `<p class="small muted" style="margin-top:10px">Total lançado: <b class="mono" style="color:var(--text)">${U.fmtBRL(financeTotal)}</b></p>` : ''}
        </div>
      </div>`;

    el.querySelector('#btnEdit').addEventListener('click', async () => {
      const refs = await loadRefs();
      const fresh = await RB.api.get('/projects/' + id);
      await RB.components.openForm({
        title: 'Editar projeto',
        fieldsHTML: projectFormFields(fresh, refs),
        submitLabel: 'Salvar alterações',
        onSubmit: async (data) => {
          const payload = { ...data, value_cents: Math.round(parseFloat(data.value_reais || 0) * 100), responsible_id: data.responsible_id ? Number(data.responsible_id) : null, client_id: Number(data.client_id) };
          delete payload.value_reais;
          await RB.api.put('/projects/' + id, payload);
          RB.components.toast('Projeto atualizado.', 'success');
          RB.views.projetos.detail(el, id);
        },
      });
    });
    el.querySelector('#btnTask').addEventListener('click', async () => {
      const users = await RB.api.get('/users');
      await RB.components.openForm({
        title: 'Nova tarefa neste projeto',
        fieldsHTML: `
          <div class="field"><label>Título *</label><input name="title" required><span class="err"></span></div>
          <div class="form-row">
            <div class="field"><label>Responsável</label><select name="assignee_id"><option value="">Sem responsável</option>${users.map((u) => `<option value="${u.id}">${U.esc(u.name)}</option>`).join('')}</select><span class="err"></span></div>
            <div class="field"><label>Prioridade</label><select name="priority"><option value="alta">Alta</option><option value="media" selected>Média</option><option value="baixa">Baixa</option></select></div>
          </div>
          <div class="field"><label>Prazo</label><input name="due_date" type="date"><span class="err"></span></div>
          <div class="field"><label>Descrição</label><textarea name="description" rows="2"></textarea><span class="err"></span></div>`,
        submitLabel: 'Criar tarefa',
        onSubmit: async (data) => {
          await RB.api.post('/tasks', { ...data, project_id: id, assignee_id: data.assignee_id ? Number(data.assignee_id) : null });
          RB.components.toast('Tarefa criada.', 'success');
          RB.views.projetos.detail(el, id);
        },
      });
    });
    el.querySelectorAll('[data-toggle]').forEach((b) => b.addEventListener('click', async () => {
      await RB.api.patch(`/tasks/${b.dataset.toggle}/toggle`);
      RB.views.projetos.detail(el, id);
    }));
  },
};
