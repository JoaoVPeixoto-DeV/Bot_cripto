'use strict';
/* Kanban do pipeline: 7 colunas, drag & drop com HTML5 e fallback por
   select "Mover para" (mobile/acessibilidade). Cards mostram score,
   cidade e necessidades; editar abre o formulário completo do lead. */

/* Prospecção: pipeline Kanban com drag & drop e fallback por select. */

RB.views = RB.views || {};
const U = RB.utils;

function leadFormFields(l) {
  const v = (k) => U.esc(l ? l[k] ?? '' : '');
  return `
    <div class="form-row">
      <div class="field"><label>Nome do contato *</label><input name="name" value="${v('name')}" required><span class="err"></span></div>
      <div class="field"><label>Empresa *</label><input name="company" value="${v('company')}" required><span class="err"></span></div>
    </div>
    <div class="form-row">
      <div class="field"><label>E-mail</label><input name="email" type="email" value="${v('email')}"><span class="err"></span></div>
      <div class="field"><label>Telefone</label><input name="phone" value="${v('phone')}"><span class="err"></span></div>
    </div>
    <div class="form-row">
      <div class="field"><label>Cidade</label><input name="city" value="${v('city')}"><span class="err"></span></div>
      <div class="field"><label>Etapa</label><select name="stage">${Object.keys(U.leadStage).map((s) => `<option value="${s}" ${s === (l ? l.stage : 'novo') ? 'selected' : ''}>${U.label(U.leadStage, s)}</option>`).join('')}</select><span class="err"></span></div>
    </div>
    <div class="form-row">
      <div class="field"><label>Potencial comercial (0–100)</label><input name="score" type="number" min="0" max="100" value="${l ? l.score ?? 0 : 50}"><span class="err"></span></div>
      <div class="field"><label>Origem</label><input name="source" value="${v('source')}" placeholder="instagram, google, indicação…"><span class="err"></span></div>
    </div>
    <div class="field"><label>Data do primeiro contato</label><input name="first_contact_at" type="date" value="${l && l.first_contact_at ? l.first_contact_at.slice(0, 10) : ''}"><span class="err"></span></div>
    <div class="field"><label>Avaliação da presença digital</label><textarea name="digital_eval" rows="2" placeholder="Ex.: só Instagram, site desatualizado, sem reservas online…">${v('digital_eval')}</textarea><span class="err"></span></div>
    <div class="field"><label>Necessidades identificadas</label><textarea name="needs" rows="2" placeholder="Ex.: site com agendamento, cardápio digital…">${v('needs')}</textarea><span class="err"></span></div>
    <div class="field"><label>Observações</label><textarea name="notes" rows="2">${v('notes')}</textarea><span class="err"></span></div>`;
}

RB.views.prospeccao = {
  async render(el) {
    el.innerHTML = `
      <div class="page-head">
        <div><h1>Prospecção</h1><p>Do primeiro contato ao fechamento — arraste os cards entre as etapas.</p></div>
        <button class="btn primary" id="btnNew">+ Novo lead</button>
      </div>
      <div class="toolbar">
        <div class="search">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/></svg>
          <input id="q" type="search" placeholder="Buscar por nome ou empresa…" aria-label="Buscar leads">
        </div>
        <span class="muted small" id="boardStats"></span>
      </div>
      <div id="board">${RB.components.skeleton(4)}</div>`;

    let q = '';
    const board = el.querySelector('#board');

    async function load() {
      board.innerHTML = RB.components.skeleton(4);
      try {
        const rows = await RB.api.get('/leads' + (q ? '?q=' + encodeURIComponent(q) : ''));
        if (!rows.length) {
          board.innerHTML = RB.components.empty('Nenhum lead por aqui', 'Cadastre o primeiro lead para montar o pipeline.', '<button class="btn primary" data-new>Novo lead</button>');
          board.querySelector('[data-new]')?.addEventListener('click', () => openForm());
          return;
        }
        const active = rows.filter((r) => !['fechado', 'perdido'].includes(r.stage)).length;
        el.querySelector('#boardStats').textContent = `${rows.length} leads · ${active} em andamento`;
        board.innerHTML = `<div class="kanban">${Object.keys(U.leadStage).map((stage) => {
          const cards = rows.filter((r) => r.stage === stage);
          return `<div class="k-col" data-stage="${stage}">
            <div class="k-head"><h3>${U.label(U.leadStage, stage)}</h3><span class="count">${cards.length}</span></div>
            ${cards.map((lead) => `
              <article class="k-card" draggable="true" data-id="${lead.id}">
                <div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start">
                  <div><div class="company">${U.esc(lead.company)}</div><div class="person">${U.esc(lead.name)}</div></div>
                  <span class="score ${lead.score >= 70 ? 'high' : lead.score >= 45 ? 'mid' : 'low'}">${lead.score}</span>
                </div>
                ${lead.needs ? `<div class="needs">${U.esc(lead.needs)}</div>` : ''}
                <div class="meta">
                  <span class="small muted">${U.esc(lead.city || '—')}</span>
                  <span class="spacer"></span>
                  <button class="btn sm" data-edit="${lead.id}">Editar</button>
                </div>
                <label class="small muted" for="mv-${lead.id}">Mover para</label>
                <select id="mv-${lead.id}" data-move="${lead.id}">
                  ${Object.keys(U.leadStage).map((s) => `<option value="${s}" ${s === stage ? 'selected' : ''}>${U.label(U.leadStage, s)}</option>`).join('')}
                </select>
              </article>`).join('') || '<p class="small muted" style="margin:6px 2px">Sem leads nesta etapa.</p>'}
          </div>`;
        }).join('')}</div>`;

        // Edição
        board.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', async () => {
          openForm(await RB.api.get('/leads/' + b.dataset.edit));
        }));
        // Mover por select (fallback acessível/mobile)
        board.querySelectorAll('[data-move]').forEach((sel) => sel.addEventListener('change', async () => {
          try {
            await RB.api.patch(`/leads/${sel.dataset.move}/stage`, { stage: sel.value });
            RB.components.toast('Lead movido para “' + U.label(U.leadStage, sel.value) + '”.', 'success');
            load();
          } catch (err) {
            RB.components.toast(err.error || 'Erro ao mover lead.', 'error');
            load();
          }
        }));
        // Drag & drop
        let draggingId = null;
        board.querySelectorAll('.k-card').forEach((card) => {
          card.addEventListener('dragstart', () => { draggingId = card.dataset.id; card.classList.add('dragging'); });
          card.addEventListener('dragend', () => card.classList.remove('dragging'));
        });
        board.querySelectorAll('.k-col').forEach((col) => {
          col.addEventListener('dragover', (e) => { e.preventDefault(); col.classList.add('drop-target'); });
          col.addEventListener('dragleave', () => col.classList.remove('drop-target'));
          col.addEventListener('drop', async (e) => {
            e.preventDefault();
            col.classList.remove('drop-target');
            if (!draggingId) return;
            const target = col.dataset.stage;
            const lead = (await RB.api.get('/leads/' + draggingId));
            if (lead.stage === target) { draggingId = null; return; }
            try {
              await RB.api.patch(`/leads/${draggingId}/stage`, { stage: target });
              RB.components.toast('Lead movido para “' + U.label(U.leadStage, target) + '”.', 'success');
            } catch (err) {
              RB.components.toast(err.error || 'Erro ao mover lead.', 'error');
            }
            draggingId = null;
            load();
          });
        });
      } catch (err) {
        board.innerHTML = RB.components.empty('Erro ao carregar o pipeline', err.error || '');
      }
    }

    async function openForm(lead) {
      const ok = await RB.components.openForm({
        title: lead ? 'Editar lead' : 'Novo lead',
        fieldsHTML: leadFormFields(lead),
        submitLabel: lead ? 'Salvar alterações' : 'Cadastrar lead',
        wide: true,
        onSubmit: async (data) => {
          const payload = { ...data, score: Number(data.score || 0) };
          if (lead) await RB.api.put(`/leads/${lead.id}`, payload);
          else await RB.api.post('/leads', payload);
          RB.components.toast(lead ? 'Lead atualizado.' : 'Lead cadastrado.', 'success');
          await load();
        },
      });
      return ok;
    }

    el.querySelector('#btnNew').addEventListener('click', () => openForm());
    el.querySelector('#q').addEventListener('input', U.debounce((e) => { q = e.target.value; load(); }, 300));
    load();
  },
};
