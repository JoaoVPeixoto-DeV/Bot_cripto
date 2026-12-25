'use strict';
/* Tarefas: filtros por status, prioridade, responsável e projeto;
   checkbox para concluir/reabrir (PATCH /toggle) e CRUD completo. */

/* Tarefas: filtros, marcação rápida e CRUD. */

RB.views = RB.views || {};
const U = RB.utils;

function taskFormFields(t, refs) {
  const v = (k) => U.esc(t ? t[k] ?? '' : '');
  return `
    <div class="field"><label>Título *</label><input name="title" value="${v('title')}" required><span class="err"></span></div>
    <div class="form-row">
      <div class="field"><label>Responsável</label>
        <select name="assignee_id"><option value="">Sem responsável</option>
          ${refs.users.map((u) => `<option value="${u.id}" ${t && t.assignee_id === u.id ? 'selected' : ''}>${U.esc(u.name)}</option>`).join('')}</select></div>
      <div class="field"><label>Projeto (opcional)</label>
        <select name="project_id"><option value="">Sem projeto</option>
          ${refs.projects.map((p) => `<option value="${p.id}" ${t && t.project_id === p.id ? 'selected' : ''}>${U.esc(p.name)}</option>`).join('')}</select></div>
    </div>
    <div class="form-row">
      <div class="field"><label>Prioridade</label>
        <select name="priority">${['alta', 'media', 'baixa'].map((p) => `<option value="${p}" ${p === (t ? t.priority : 'media') ? 'selected' : ''}>${U.label(U.taskPriority, p)}</option>`).join('')}</select></div>
      <div class="field"><label>Prazo</label><input name="due_date" type="date" value="${t && t.due_date ? t.due_date.slice(0, 10) : ''}"><span class="err"></span></div>
    </div>
    <div class="field"><label>Status</label>
      <select name="status">${Object.keys(U.taskStatus).map((s) => `<option value="${s}" ${s === (t ? t.status : 'pendente') ? 'selected' : ''}>${U.label(U.taskStatus, s)}</option>`).join('')}</select></div>
    <div class="field"><label>Descrição</label><textarea name="description" rows="2">${v('description')}</textarea><span class="err"></span></div>`;
}

RB.views.tarefas = {
  async render(el) {
    const [users, projects] = await Promise.all([RB.api.get('/users'), RB.api.get('/projects')]);
    const refs = { users, projects };

    el.innerHTML = `
      <div class="page-head">
        <div><h1>Tarefas</h1><p>Produtividade da equipe, com prazos e responsáveis.</p></div>
        <button class="btn primary" id="btnNew">+ Nova tarefa</button>
      </div>
      <div class="toolbar">
        <select class="select" id="statusFilter">
          <option value="">Todas</option><option value="pendente">Pendentes</option><option value="feito">Concluídas</option>
        </select>
        <select class="select" id="priorityFilter">
          <option value="">Todas as prioridades</option>
          ${['alta', 'media', 'baixa'].map((p) => `<option value="${p}">${U.label(U.taskPriority, p)}</option>`).join('')}
        </select>
        <select class="select" id="assigneeFilter">
          <option value="">Todos os responsáveis</option>
          ${users.map((u) => `<option value="${u.id}">${U.esc(u.name)}</option>`).join('')}
        </select>
        <select class="select" id="projectFilter">
          <option value="">Todos os projetos</option>
          ${projects.map((p) => `<option value="${p.id}">${U.esc(p.name)}</option>`).join('')}
        </select>
      </div>
      <div id="listArea">${RB.components.skeleton(5)}</div>`;

    let state = { status: '', priority: '', assignee_id: '', project_id: '' };
    const area = el.querySelector('#listArea');

    async function load() {
      area.innerHTML = RB.components.skeleton(4);
      const params = new URLSearchParams();
      Object.entries(state).forEach(([k, val]) => { if (val) params.set(k, val); });
      try {
        const rows = await RB.api.get('/tasks' + (params.toString() ? '?' + params : ''));
        if (!rows.length) {
          area.innerHTML = RB.components.empty('Nenhuma tarefa', 'Ajuste os filtros ou crie a primeira tarefa.', '<button class="btn primary" data-new>Nova tarefa</button>');
          area.querySelector('[data-new]')?.addEventListener('click', () => openForm());
          return;
        }
        const open = rows.filter((r) => r.status === 'pendente').length;
        area.innerHTML = `
          <div class="card">
            <p class="muted small" style="margin:0 0 8px">${rows.length} tarefa(s) · ${open} pendente(s)</p>
            ${rows.map((t) => `
              <div class="task-row">
                <button class="check-btn ${t.status === 'feito' ? 'done' : ''}" data-toggle="${t.id}" aria-label="Alternar conclusão">
                  ${t.status === 'feito' ? '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><path d="M5 13l4 4L19 7"/></svg>' : ''}
                </button>
                <div style="flex:1;min-width:0">
                  <div style="font-weight:600;${t.status === 'feito' ? 'text-decoration:line-through;color:var(--muted)' : ''}">${U.esc(t.title)}</div>
                  <div class="small muted">${U.esc(t.assignee_name || 'Sem responsável')}${t.project_name ? ' · ' + U.esc(t.project_name) : ''}${t.description ? ' — ' + U.esc(t.description) : ''}</div>
                </div>
                <span class="pill ${t.priority === 'alta' ? 'red' : t.priority === 'media' ? 'amber' : 'gray'}">${U.label(U.taskPriority, t.priority)}</span>
                <span class="small ${t.due_date && t.due_date < U.todayISO() && t.status !== 'feito' ? 'overdue' : 'muted'}">${U.fmtDate(t.due_date)}</span>
                <button class="btn sm" data-edit="${t.id}">Editar</button>
                <button class="btn sm danger" data-del="${t.id}">Excluir</button>
              </div>`).join('')}
          </div>`;
        area.querySelectorAll('[data-toggle]').forEach((b) => b.addEventListener('click', async () => {
          try { await RB.api.patch(`/tasks/${b.dataset.toggle}/toggle`); load(); }
          catch (err) { RB.components.toast(err.error || 'Erro ao atualizar.', 'error'); }
        }));
        area.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', async () => {
          const t = rows.find((r) => r.id === Number(b.dataset.edit));
          openForm(t);
        }));
        area.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', async () => {
          const yes = await RB.components.confirm('Excluir tarefa?', 'Esta ação não pode ser desfeita.', 'Excluir');
          if (!yes) return;
          try { await RB.api.del('/tasks/' + b.dataset.del); RB.components.toast('Tarefa excluída.', 'success'); load(); }
          catch (err) { RB.components.toast(err.error || 'Não foi possível excluir.', 'error'); }
        }));
      } catch (err) {
        area.innerHTML = RB.components.empty('Erro ao carregar tarefas', err.error || '');
      }
    }

    async function openForm(t) {
      await RB.components.openForm({
        title: t ? 'Editar tarefa' : 'Nova tarefa',
        fieldsHTML: taskFormFields(t, refs),
        submitLabel: t ? 'Salvar alterações' : 'Criar tarefa',
        onSubmit: async (data) => {
          const payload = {
            ...data,
            assignee_id: data.assignee_id ? Number(data.assignee_id) : null,
            project_id: data.project_id ? Number(data.project_id) : null,
          };
          if (t) await RB.api.put(`/tasks/${t.id}`, payload);
          else await RB.api.post('/tasks', payload);
          RB.components.toast(t ? 'Tarefa atualizada.' : 'Tarefa criada.', 'success');
          await load();
        },
      });
    }

    el.querySelector('#btnNew').addEventListener('click', () => openForm());
    const bind = (id, key) => el.querySelector('#' + id).addEventListener('change', (e) => { state[key] = e.target.value; load(); });
    bind('statusFilter', 'status'); bind('priorityFilter', 'priority');
    bind('assigneeFilter', 'assignee_id'); bind('projectFilter', 'project_id');
    load();
  },
};
