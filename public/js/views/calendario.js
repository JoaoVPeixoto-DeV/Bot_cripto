'use strict';
/* Calendário: visualizações mês / semana / dia / agenda, navegação por
   período, filtros (categoria, responsável, status, busca), criação pelo
   clique no dia, edição/exclusão, vínculos com leads/clientes/projetos/
   tarefas/propostas e detalhes. Eventos armazenados são editáveis; eventos
   derivados (follow-ups, prazos, marcos) são somente leitura e NUNCA são
   duplicados no banco. Pré-preenchimento usa *_local (fuso São Paulo). */

/* Calendário: grade mensal + próximos + atrasados + conflitos. */

RB.views = RB.views || {};
const U = RB.utils;

const CAT_CLASS = { comercial: 'cat-comercial', projeto: 'cat-projeto', tarefa: 'cat-tarefa', interno: 'cat-interno' };
const WEEKDAYS = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'];
const VIEWS = [
  { id: 'month', label: 'Mês' },
  { id: 'week', label: 'Semana' },
  { id: 'day', label: 'Dia' },
  { id: 'agenda', label: 'Agenda' },
];

function addDays(isoDay, days) {
  const d = new Date(`${isoDay}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function monthStart(isoDay) {
  return `${isoDay.slice(0, 7)}-01`;
}

// Segunda-feira da semana do dia informado.
function weekStartOf(isoDay) {
  const d = new Date(`${isoDay}T00:00:00Z`);
  const shift = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - shift);
  return d.toISOString().slice(0, 10);
}

RB.views.calendario = {
  anchor: null, // dia âncora 'YYYY-MM-DD' (São Paulo)
  view: 'month',
  lists: null,  // listas de vínculos (leads/clients/...) carregadas sob demanda

  async render(el) {
    this.anchor = this.anchor || U.todayISO();
    el.innerHTML = `
      <div class="page-head">
        <div><h1>Calendário</h1><p>Compromissos da equipe e projeções de follow-ups, prazos e marcos — derivados são somente leitura.</p></div>
        <button class="btn primary" id="btnNewEvent">+ Novo evento</button>
      </div>
      <div class="toolbar">
        <button class="btn sm ghost" id="calPrev" aria-label="Anterior">←</button>
        <strong id="calLabel" style="min-width:170px;text-align:center"></strong>
        <button class="btn sm ghost" id="calNext" aria-label="Próximo">→</button>
        <button class="btn sm ghost" id="calToday">Hoje</button>
        <span class="spacer"></span>
        <div class="view-switch" role="group" aria-label="Visualização">
          ${VIEWS.map((v) => `<button class="btn sm ${v.id === this.view ? 'primary' : 'ghost'}" data-view="${v.id}">${v.label}</button>`).join('')}
        </div>
      </div>
      <div class="toolbar">
        <div class="search">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/></svg>
          <input id="calQ" type="search" placeholder="Buscar por título ou descrição…" aria-label="Buscar eventos">
        </div>
        <select id="calCategory" class="select" aria-label="Categoria">
          <option value="">Todas as categorias</option>
          ${Object.keys(U.calendarCategory).map((c) => `<option value="${c}">${U.calendarCategory[c]}</option>`).join('')}
        </select>
        <select id="calResponsible" class="select" aria-label="Responsável"><option value="">Todos os responsáveis</option></select>
        <select id="calStatus" class="select" aria-label="Status">
          <option value="">Todos os status</option>
          ${Object.keys(U.calendarStatus).map((s) => `<option value="${s}">${U.calendarStatus[s]}</option>`).join('')}
        </select>
        <span class="cal-legend">
          <span><i class="cat-dot cat-comercial"></i>Comercial</span>
          <span><i class="cat-dot cat-projeto"></i>Projeto</span>
          <span><i class="cat-dot cat-tarefa"></i>Tarefa</span>
          <span><i class="cat-dot cat-interno"></i>Interno</span>
        </span>
      </div>
      <div id="calConflicts"></div>
      <div class="cal-layout">
        <div class="card cal-card" id="calGrid">${RB.components.skeleton(4)}</div>
        <aside class="cal-side">
          <div class="card"><h3 class="small muted">Próximos compromissos</h3><div id="calUpcoming" class="cal-side-list"></div></div>
          <div class="card"><h3 class="small muted">Atrasados</h3><div id="calOverdue" class="cal-side-list"></div></div>
        </aside>
      </div>`;

    el.querySelector('#calPrev').addEventListener('click', () => { this.step(-1); this.load(el); });
    el.querySelector('#calNext').addEventListener('click', () => { this.step(1); this.load(el); });
    el.querySelector('#calToday').addEventListener('click', () => { this.anchor = U.todayISO(); this.load(el); });
    el.querySelectorAll('[data-view]').forEach((b) => b.addEventListener('click', () => {
      this.view = b.dataset.view;
      el.querySelectorAll('[data-view]').forEach((x) => { x.classList.toggle('primary', x.dataset.view === this.view); x.classList.toggle('ghost', x.dataset.view !== this.view); });
      this.load(el);
    }));
    const refresh = U.debounce(() => this.load(el), 350);
    el.querySelector('#calQ').addEventListener('input', refresh);
    ['calCategory', 'calResponsible', 'calStatus'].forEach((id) => {
      el.querySelector(`#${id}`).addEventListener('change', () => this.load(el));
    });
    el.querySelector('#btnNewEvent').addEventListener('click', () => this.openForm());

    try {
      const users = await RB.api.get('/users');
      RB.views.pipeline.users = users;
      el.querySelector('#calResponsible').innerHTML += users.map((u) => `<option value="${u.id}">${U.esc(u.name)}</option>`).join('');
    } catch { /* segue sem lista */ }

    this.load(el);
  },

  step(direction) {
    if (this.view === 'month') {
      const d = new Date(`${monthStart(this.anchor)}T00:00:00Z`);
      d.setUTCMonth(d.getUTCMonth() + direction);
      this.anchor = d.toISOString().slice(0, 10);
    } else if (this.view === 'week') {
      this.anchor = addDays(this.anchor, 7 * direction);
    } else {
      this.anchor = addDays(this.anchor, direction);
    }
  },

  range() {
    if (this.view === 'month') {
      const first = new Date(`${monthStart(this.anchor)}T00:00:00Z`);
      const shift = (first.getUTCDay() + 6) % 7;
      const start = new Date(first); start.setUTCDate(start.getUTCDate() - shift);
      const end = new Date(start); end.setUTCDate(end.getUTCDate() + 42);
      return { start: start.toISOString().slice(0, 10), end: end.toISOString().slice(0, 10) };
    }
    if (this.view === 'week') return { start: weekStartOf(this.anchor), end: addDays(weekStartOf(this.anchor), 7) };
    if (this.view === 'day') return { start: this.anchor, end: addDays(this.anchor, 1) };
    return { start: this.anchor, end: addDays(this.anchor, 30) }; // agenda: 30 dias
  },

  label() {
    const fmt = (iso, opts) => new Intl.DateTimeFormat('pt-BR', { timeZone: 'UTC', ...opts }).format(new Date(`${iso}T00:00:00Z`));
    if (this.view === 'month') {
      const text = fmt(monthStart(this.anchor), { month: 'long', year: 'numeric' });
      return text.charAt(0).toUpperCase() + text.slice(1);
    }
    if (this.view === 'week') {
      const s = weekStartOf(this.anchor); const e = addDays(s, 6);
      return `${fmt(s, { day: '2-digit', month: '2-digit' })} – ${fmt(e, { day: '2-digit', month: '2-digit', year: 'numeric' })}`;
    }
    if (this.view === 'day') return fmt(this.anchor, { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' });
    const e = addDays(this.anchor, 29);
    return `Agenda: ${fmt(this.anchor, { day: '2-digit', month: '2-digit' })} – ${fmt(e, { day: '2-digit', month: '2-digit', year: 'numeric' })}`;
  },

  filters(el) {
    const params = new URLSearchParams();
    const value = (id) => el.querySelector(`#${id}`).value.trim();
    if (value('calQ')) params.set('q', value('calQ'));
    if (value('calCategory')) params.set('category', value('calCategory'));
    if (value('calResponsible')) params.set('responsible_id', value('calResponsible'));
    if (value('calStatus')) params.set('status', value('calStatus'));
    return params.toString();
  },

  async load(el) {
    el.querySelector('#calLabel').textContent = this.label();
    const grid = el.querySelector('#calGrid');
    grid.innerHTML = RB.components.skeleton(4);
    const { start, end } = this.range();
    const qs = this.filters(el);
    try {
      const data = await RB.api.get(`/calendar?from=${start}&to=${end}${qs ? '&' + qs : ''}`);
      this.data = data;
      this.paint(el);
      this.paintSide(el);
      this.paintConflicts(el);
    } catch (err) {
      grid.innerHTML = RB.components.empty('Erro ao carregar o calendário', err.error || '');
    }
  },

  paint(el) {
    if (this.view === 'month') return this.paintMonth(el);
    if (this.view === 'week') return this.paintWeek(el);
    if (this.view === 'day') return this.paintDay(el);
    return this.paintAgenda(el);
  },

  byDay(events) {
    const map = {};
    for (const ev of events) {
      if (!ev.start_date) continue;
      let key = ev.start_date;
      const lastKey = ev.end_date || ev.start_date;
      for (let i = 0; i < 62 && key <= lastKey; i += 1) {
        (map[key] = map[key] || []).push(ev);
        key = addDays(key, 1);
      }
    }
    return map;
  },

  paintMonth(el) {
    const { start, end } = this.range();
    const todayKey = U.todayISO();
    const byDay = this.byDay(this.data.events);
    const cells = [];
    const cursor = new Date(`${start}T00:00:00Z`);
    while (cursor < new Date(`${end}T00:00:00Z`)) {
      const key = cursor.toISOString().slice(0, 10);
      const inMonth = cursor.getUTCMonth() === Number(monthStart(this.anchor).slice(5, 7)) - 1;
      const events = (byDay[key] || []).sort((a, b) => String(a.start_at).localeCompare(String(b.start_at)));
      cells.push(`
        <div class="cal-cell ${inMonth ? '' : 'outside'} ${key === todayKey ? 'today' : ''}" data-date="${key}" role="button" tabindex="0" aria-label="Criar evento em ${U.fmtDate(key)}">
          <div class="cal-daynum">${cursor.getUTCDate()}</div>
          ${events.slice(0, 4).map((ev) => this.chip(ev)).join('')}
          ${events.length > 4 ? `<span class="small muted">+ ${events.length - 4} evento(s)</span>` : ''}
        </div>`);
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
    el.querySelector('#calGrid').innerHTML = `
      <div class="cal-weekdays">${WEEKDAYS.map((d) => `<span>${d}</span>`).join('')}</div>
      <div class="cal-grid">${cells.join('')}</div>
      <p class="small muted" style="margin:8px 2px 0">
        ${this.data.stored_events} evento(s) armazenado(s) · ${this.data.generated_events} derivado(s) de tarefas, follow-ups e marcos (somente leitura) · fuso ${U.esc(this.data.timezone)} · clique em um dia para criar evento
      </p>`;
    this.bindChips(el);
    el.querySelectorAll('.cal-cell').forEach((cell) => {
      const create = () => this.openForm({ __prefillDay: cell.dataset.date });
      cell.addEventListener('click', create);
      cell.addEventListener('keydown', (e) => { if (e.key === 'Enter') create(); });
    });
  },

  paintWeek(el) {
    const start = weekStartOf(this.anchor);
    const todayKey = U.todayISO();
    const byDay = this.byDay(this.data.events);
    const days = [];
    for (let i = 0; i < 7; i += 1) {
      const key = addDays(start, i);
      const events = (byDay[key] || []).sort((a, b) => String(a.start_at).localeCompare(String(b.start_at)));
      const label = new Intl.DateTimeFormat('pt-BR', { timeZone: 'UTC', weekday: 'short', day: '2-digit', month: '2-digit' }).format(new Date(`${key}T00:00:00Z`));
      days.push(`
        <div class="cal-col ${key === todayKey ? 'today' : ''}" data-date="${key}" role="button" tabindex="0" aria-label="Criar evento em ${U.fmtDate(key)}">
          <div class="cal-col-head"><b>${label}</b>${key === todayKey ? '<span class="pill">hoje</span>' : ''}</div>
          ${events.map((ev) => this.chip(ev, true)).join('') || '<p class="small muted" style="margin:4px 0">—</p>'}
        </div>`);
    }
    el.querySelector('#calGrid').innerHTML = `
      <div class="cal-week">${days.join('')}</div>
      <p class="small muted" style="margin:8px 2px 0">${this.data.events.length} evento(s) no período · clique em um dia para criar evento</p>`;
    this.bindChips(el);
    el.querySelectorAll('.cal-col').forEach((col) => {
      const create = () => this.openForm({ __prefillDay: col.dataset.date });
      col.addEventListener('click', create);
      col.addEventListener('keydown', (e) => { if (e.key === 'Enter') create(); });
    });
  },

  paintDay(el) {
    const todayKey = U.todayISO();
    const events = this.data.events.slice().sort((a, b) => String(a.start_at).localeCompare(String(b.start_at)));
    el.querySelector('#calGrid').innerHTML = `
      <div class="cal-dayview">
        ${events.map((ev) => `
          <button type="button" class="cal-row" data-id="${U.esc(ev.id)}">
            <span class="cal-row-time">${ev.all_day ? 'dia todo' : String(ev.start_local || '').slice(11, 16)}${ev.all_day ? '' : '–' + String(ev.end_local || '').slice(11, 16)}</span>
            <span class="cal-chip ${CAT_CLASS[ev.category] || 'cat-interno'} ${ev.status === 'cancelado' ? 'canceled' : ''}" style="flex:1">
              ${ev.read_only ? '<svg class="lock" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>' : ''}
              <span class="cal-chip-title">${U.esc(ev.title)}</span>
              <span class="small muted">${U.label(U.calendarStatus, ev.status)}${ev.responsible_name ? ' · ' + U.esc(ev.responsible_name) : ''}</span>
            </span>
          </button>`).join('') || RB.components.empty('Nenhum compromisso neste dia', 'Clique em “+ Novo evento” para criar.')}
      </div>
      <p class="small muted" style="margin:8px 2px 0">${events.length} evento(s) · fuso ${U.esc(this.data.timezone)}</p>`;
    this.bindChips(el);
  },

  paintAgenda(el) {
    const byDay = this.byDay(this.data.events);
    const todayKey = U.todayISO();
    const days = Object.keys(byDay).sort().filter((key) => (byDay[key] || []).length);
    el.querySelector('#calGrid').innerHTML = `
      <div class="cal-agenda">
        ${days.map((key) => `
          <div class="cal-agenda-day ${key === todayKey ? 'today' : ''}">
            <h3 class="cal-agenda-title">${U.fmtDate(key)}${key === todayKey ? ' <span class="pill">hoje</span>' : ''}</h3>
            ${byDay[key].map((ev) => `<button type="button" class="cal-agenda-item" data-id="${U.esc(ev.id)}">
              <span class="pill ${U.pillClass(ev.status === 'cancelado' ? 'cancelado' : ev.status)}">${U.label(U.calendarStatus, ev.status)}</span>
              <span class="small"><b>${U.esc(ev.title)}</b> · ${ev.all_day ? 'dia todo' : String(ev.start_local || '').slice(11, 16)} · ${U.esc(U.label(U.calendarCategory, ev.category))}${ev.responsible_name ? ' · ' + U.esc(ev.responsible_name) : ''}</span>
            </button>`).join('')}
          </div>`).join('') || RB.components.empty('Nada na agenda deste período', 'Navegue para outros períodos ou crie um evento.')}
      </div>
      <p class="small muted" style="margin:8px 2px 0">Próximos 30 dias a partir de ${U.fmtDate(this.anchor)} · ${this.data.events.length} evento(s)</p>`;
    this.bindChips(el);
  },

  chip(ev, withTime = false) {
    const time = ev.all_day ? '<span class="small muted">dia todo</span>' : `<span class="small muted">${String(ev.start_local || '').slice(11, 16)}</span>`;
    const lock = ev.read_only ? '<svg class="lock" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-label="somente leitura"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>' : '';
    return `<button type="button" class="cal-chip ${CAT_CLASS[ev.category] || 'cat-interno'} ${ev.status === 'cancelado' ? 'canceled' : ''}" data-id="${U.esc(ev.id)}" title="${U.esc(ev.title)}">
      ${lock}<span class="cal-chip-title">${U.esc(ev.title)}</span>${withTime ? time : ''}
    </button>`;
  },

  bindChips(el) {
    el.querySelectorAll('.cal-chip[data-id], .cal-row[data-id], .cal-agenda-item[data-id]').forEach((chip) => {
      chip.addEventListener('click', (e) => {
        e.stopPropagation();
        this.openDetail(chip.dataset.id);
      });
    });
  },

  paintSide(el) {
    const render = (list) => (list.length ? list.map((ev) => `
      <button type="button" class="cal-side-item" data-id="${U.esc(ev.id)}">
        <span class="pill ${U.pillClass(ev.status === 'cancelado' ? 'cancelado' : ev.status)}">${U.label(U.calendarStatus, ev.status)}</span>
        <span class="small"><b>${U.esc(ev.title)}</b><br>${U.fmtDateTime(ev.start_at)}</span>
      </button>`).join('') : '<p class="small muted">Nada por aqui.</p>');
    const up = el.querySelector('#calUpcoming');
    const over = el.querySelector('#calOverdue');
    up.innerHTML = render(this.data.upcoming);
    over.innerHTML = render(this.data.overdue);
    [...up.querySelectorAll('.cal-side-item'), ...over.querySelectorAll('.cal-side-item')].forEach((item) => {
      item.addEventListener('click', () => this.openDetail(item.dataset.id));
    });
  },

  paintConflicts(el) {
    const host = el.querySelector('#calConflicts');
    const conflicts = this.data.conflicts || [];
    if (!conflicts.length) { host.innerHTML = ''; return; }
    host.innerHTML = `<div class="card warn-card"><b>⚠ Conflito(s) de agenda</b><p class="small" style="margin:4px 0 0">${conflicts.map((c) => `“${U.esc(c.titles[0])}” × “${U.esc(c.titles[1])}”`).join(' · ')}</p><p class="small muted" style="margin:4px 0 0">Eventos do mesmo responsável que se sobrepõem no horário.</p></div>`;
  },

  async openDetail(id) {
    let ev;
    try {
      ev = (this.data.events || []).find((item) => String(item.id) === String(id))
        || await RB.api.get(`/calendar/events/${encodeURIComponent(id)}`);
    } catch (err) {
      RB.components.toast(err.error || 'Evento não encontrado.', 'error');
      return;
    }
    const originRows = {
      task: { label: 'Tarefa', page: '/tarefas.html' },
      lead: { label: 'Lead', page: '/pipeline.html' },
      client: { label: 'Cliente', page: '/clientes.html' },
      project: { label: 'Projeto', page: '/projetos.html' },
      proposal: { label: 'Proposta', page: '/propostas.html' },
    };
    const origin = ev.source_type ? originRows[ev.source_type] : null;
    const rows = [
      ['Início', ev.all_day ? `${U.fmtDate(ev.start_date)} (dia todo)` : U.fmtDateTime(ev.start_at)],
      ['Fim', ev.all_day ? `${U.fmtDate(ev.end_date)} (inclusive)` : U.fmtDateTime(ev.end_at)],
      ['Categoria', U.label(U.calendarCategory, ev.category)],
      ['Status', U.label(U.calendarStatus, ev.status)],
      ['Responsável', ev.responsible_name || '—'],
      ['Lembrete', ev.reminder_at ? `${U.fmtDateTime(ev.reminder_at)} (aviso in-app)` : '—'],
      ['Origem', ev.source_label || 'Evento manual'],
    ];
    const overlay = document.createElement('div');
    overlay.className = 'overlay';
    overlay.innerHTML = `
      <div class="modal" role="dialog" aria-modal="true" aria-label="Detalhes do evento">
        <div class="modal-head"><h2>${U.esc(ev.title)}</h2>
          <button class="icon-btn" data-close aria-label="Fechar"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 6l12 12M18 6L6 18"/></svg></button>
        </div>
        <div class="modal-body">
          ${ev.read_only ? '<p class="small" style="color:var(--amber)">🔒 Evento derivado de ' + U.esc(origin ? origin.label.toLowerCase() : 'outra entidade') + ' — editável apenas na origem.</p>' : ''}
          <div class="detail-grid">${rows.map(([k, v]) => `<div><span class="muted small">${k}</span><div>${U.esc(v)}</div></div>`).join('')}</div>
          ${ev.description ? `<p class="small"><b>Descrição:</b> ${U.esc(ev.description)}</p>` : ''}
        </div>
        <div class="modal-foot">
          <span class="spacer"></span>
          <button class="btn" data-close>Fechar</button>
          ${origin ? `<a class="btn" href="${origin.page}">Abrir ${U.esc(origin.label.toLowerCase())}</a>` : ''}
          ${!ev.read_only && ev.status !== 'concluido' ? '<button class="btn" data-done>Marcar concluído</button>' : ''}
          ${!ev.read_only ? '<button class="btn" data-edit>Editar</button>' : ''}
          ${!ev.read_only ? '<button class="btn danger" data-delete>Excluir</button>' : ''}
        </div>
      </div>`;
    document.body.appendChild(overlay);
    const close = () => overlay.remove();
    overlay.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', close));
    overlay.addEventListener('mousedown', (e) => { if (e.target === overlay) close(); });
    const doneBtn = overlay.querySelector('[data-done]');
    if (doneBtn) doneBtn.addEventListener('click', async () => {
      try {
        await RB.api.patch(`/calendar/events/${ev.stored_id}/status`, { status: 'concluido' });
        RB.components.toast('Evento concluído.', 'success');
        close();
        this.load(document.getElementById('content'));
      } catch (err) {
        RB.components.toast(err.error || 'Não foi possível atualizar.', 'error');
      }
    });
    const editBtn = overlay.querySelector('[data-edit]');
    if (editBtn) editBtn.addEventListener('click', async () => { close(); await this.openForm(ev); });
    const delBtn = overlay.querySelector('[data-delete]');
    if (delBtn) delBtn.addEventListener('click', async () => {
      const ok = await RB.components.confirm('Excluir evento', `Excluir “${ev.title}”? Esta ação é registrada no histórico.`, 'Excluir');
      if (!ok) return;
      try {
        await RB.api.del(`/calendar/events/${ev.stored_id}`);
        RB.components.toast('Evento excluído.', 'success');
        close();
        this.load(document.getElementById('content'));
      } catch (err) {
        RB.components.toast(err.error || 'Não foi possível excluir.', 'error');
      }
    });
  },

  async ensureLists() {
    if (this.lists) return this.lists;
    const fetches = [
      RB.api.get('/leads').catch(() => []),
      RB.api.get('/clients').catch(() => []),
      RB.api.get('/projects').catch(() => []),
      RB.api.get('/tasks').catch(() => []),
      RB.api.get('/proposals').catch(() => []),
    ];
    const [leads, clients, projects, tasks, proposals] = await Promise.all(fetches);
    this.lists = {
      lead: leads.map((x) => ({ id: x.id, label: `${x.company} (${U.label(U.leadStage, x.stage)})` })),
      client: clients.map((x) => ({ id: x.id, label: x.company })),
      project: projects.map((x) => ({ id: x.id, label: x.name })),
      task: tasks.map((x) => ({ id: x.id, label: x.title })),
      proposal: proposals.map((x) => ({ id: x.id, label: x.title })),
    };
    return this.lists;
  },

  async openForm(ev) {
    const users = RB.views.pipeline.users || [];
    if (!users.length) {
      try { RB.views.pipeline.users = await RB.api.get('/users'); } catch { /* segue sem lista */ }
    }
    const lists = await this.ensureLists();
    const isEdit = Boolean(ev && ev.stored_id);
    const prefillDay = ev && ev.__prefillDay;
    const v = (k) => U.esc(ev ? ev[k] ?? '' : '');
    const linkSelect = (name, items, current) => `
      <select name="${name}"><option value="">—</option>
        ${items.map((x) => `<option value="${x.id}" ${current && Number(current) === x.id ? 'selected' : ''}>${U.esc(x.label)}</option>`).join('')}
      </select>`;
    const usersHTML = (RB.views.pipeline.users || []).map((u) => `<option value="${u.id}" ${ev && ev.responsible_id === u.id ? 'selected' : ''}>${U.esc(u.name)}</option>`).join('');
    await RB.components.openForm({
      title: isEdit ? 'Editar evento' : 'Novo evento',
      wide: true,
      fieldsHTML: `
        <div class="field"><label>Título *</label><input name="title" value="${v('title')}" required><span class="err"></span></div>
        <div class="field"><label>Descrição</label><textarea name="description" rows="2">${v('description')}</textarea><span class="err"></span></div>
        <div class="form-row">
          <div class="field"><label>Início *</label><input name="start_at" type="datetime-local" value="${isEdit ? U.localInput(ev.start_local) : (prefillDay ? `${prefillDay}T09:00` : '')}" required><span class="err"></span></div>
          <div class="field"><label>Fim *</label><input name="end_at" type="datetime-local" value="${isEdit ? U.localInput(ev.end_local) : (prefillDay ? `${prefillDay}T10:00` : '')}" required><span class="err"></span></div>
        </div>
        <div class="field"><label><input type="checkbox" name="all_day" value="1" ${ev && ev.all_day ? 'checked' : ''}> Dia inteiro (fim é o último dia, inclusive)</label></div>
        <div class="form-row">
          <div class="field"><label>Categoria</label><select name="category">${Object.keys(U.calendarCategory).map((c) => `<option value="${c}" ${ev && ev.category === c ? 'selected' : ''}>${U.calendarCategory[c]}</option>`).join('')}</select><span class="err"></span></div>
          <div class="field"><label>Status</label><select name="status">${Object.keys(U.calendarStatus).map((s) => `<option value="${s}" ${ev && ev.status === s ? 'selected' : ''}>${U.calendarStatus[s]}</option>`).join('')}</select><span class="err"></span></div>
        </div>
        <div class="form-row">
          <div class="field"><label>Responsável</label><select name="responsible_id"><option value="">—</option>${usersHTML}</select><span class="err"></span></div>
          <div class="field"><label>Lembrete (aviso in-app)</label><input name="reminder_at" type="datetime-local" value="${isEdit ? U.localInput(ev.reminder_local) : ''}"><span class="err"></span></div>
        </div>
        <div class="form-row">
          <div class="field"><label>Vincular a lead</label>${linkSelect('lead_id', lists.lead, ev && ev.lead_id)}</div>
          <div class="field"><label>Vincular a cliente</label>${linkSelect('client_id', lists.client, ev && ev.client_id)}</div>
        </div>
        <div class="form-row">
          <div class="field"><label>Vincular a projeto</label>${linkSelect('project_id', lists.project, ev && ev.project_id)}</div>
          <div class="field"><label>Vincular a tarefa</label>${linkSelect('task_id', lists.task, ev && ev.task_id)}</div>
        </div>
        <div class="field"><label>Vincular a proposta</label>${linkSelect('proposal_id', lists.proposal, ev && ev.proposal_id)}</div>`,
      onSubmit: async (data) => {
        const payload = {
          title: data.title,
          description: data.description || null,
          start_at: data.all_day ? (data.start_at || '').slice(0, 10) : data.start_at,
          end_at: data.all_day ? (data.end_at || data.start_at || '').slice(0, 10) : data.end_at,
          all_day: Boolean(data.all_day),
          category: data.category,
          status: data.status,
          responsible_id: data.responsible_id ? Number(data.responsible_id) : null,
          reminder_at: data.reminder_at || null,
          lead_id: data.lead_id ? Number(data.lead_id) : null,
          client_id: data.client_id ? Number(data.client_id) : null,
          project_id: data.project_id ? Number(data.project_id) : null,
          task_id: data.task_id ? Number(data.task_id) : null,
          proposal_id: data.proposal_id ? Number(data.proposal_id) : null,
        };
        if (isEdit) await RB.api.put(`/calendar/events/${ev.stored_id}`, payload);
        else await RB.api.post('/calendar/events', payload);
        RB.components.toast(isEdit ? 'Evento atualizado.' : 'Evento criado.', 'success');
        const el = document.getElementById('content');
        if (el && document.body.dataset.page === 'calendario') this.load(el);
      },
    });
  },
};
