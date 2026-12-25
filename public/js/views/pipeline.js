'use strict';
/* Pipeline (Kanban): colunas server-side via /api/pipeline/summary, filtros
   completos (busca, etapa, responsável, período, valor, parados), detalhes
   com propostas relacionadas, CRUD completo, transições válidas, coleta
   OBRIGATÓRIA de loss_reason ao mover para Perdido e conversão explícita
   em cliente. Pré-preenchimento de data usa *_local (nunca UTC cru). */

/* Pipeline: quadro Kanban com filtros, detalhes, transições e conversão. */

RB.views = RB.views || {};
const U = RB.utils;

const STAGES = Object.keys(U.leadStage);

// Etapas oferecidas pelo formulário genérico: derivadas de U.leadStage,
// EXCLUINDO as dedicadas — ganho ('fechado') só pelo fluxo "Converter em
// cliente"; perda ('perdido') só pelo diálogo obrigatório de justificativa.
// Editar um lead já fechado/perdido mantém a etapa atual selecionada (não
// oferece transição indevida). Compatível com U.leadStage (rótulos) e com
// U.leadTransitions (menu "Mover para" dos cards usa os fluxos dedicados).
function formStageOptions(lead) {
  const current = lead ? lead.stage : 'novo';
  // Etapa terminal (fechado/perdido): o formulário mantém SOMELA — sair
  // dela usa os fluxos dedicados (conversão / reativação via "Mover para").
  if (current === 'fechado' || current === 'perdido') {
    return `<option value="${current}" selected>${U.label(U.leadStage, current)}</option>`;
  }
  const operational = Object.keys(U.leadStage).filter((s) => s !== 'fechado' && s !== 'perdido');
  return operational.map((s) => `<option value="${s}" ${s === current ? 'selected' : ''}>${U.label(U.leadStage, s)}</option>`).join('');
}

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
      <div class="field"><label>Etapa</label><select name="stage">${formStageOptions(l)}</select><span class="small muted">Ganho: “Converter em cliente” · Perda: botão dedicado com motivo</span><span class="err"></span></div>
    </div>
    <div class="form-row">
      <div class="field"><label>Potencial comercial (0–100)</label><input name="score" type="number" min="0" max="100" value="${l ? l.score ?? 0 : 50}"><span class="err"></span></div>
      <div class="field"><label>Origem</label><input name="source" value="${v('source')}" placeholder="instagram, google, indicação…"><span class="err"></span></div>
    </div>
    <div class="form-row">
      <div class="field"><label>Valor estimado (R$)</label><input name="estimated_value" type="number" min="0" step="0.01" value="${l && l.estimated_value_cents ? l.estimated_value_cents / 100 : ''}"><span class="err"></span></div>
      <div class="field"><label>Valor negociado (R$)</label><input name="negotiated_value" type="number" min="0" step="0.01" value="${l && l.negotiated_value_cents ? l.negotiated_value_cents / 100 : ''}"><span class="err"></span></div>
    </div>
    <div class="form-row">
      <div class="field"><label>Responsável</label><select name="responsible_id"><option value="">—</option>${(RB.views.pipeline.users || []).map((u) => `<option value="${u.id}" ${l && l.responsible_id === u.id ? 'selected' : ''}>${U.esc(u.name)}</option>`).join('')}</select><span class="err"></span></div>
      <div class="field"><label>Próximo contato</label><input name="next_contact_at" type="datetime-local" value="${l ? U.localInput(l.next_contact_local) : ''}"><span class="err"></span></div>
    </div>
    <div class="field"><label>Necessidades identificadas</label><textarea name="needs" rows="2" placeholder="Ex.: site com agendamento, cardápio digital…">${v('needs')}</textarea><span class="err"></span></div>
    <div class="field"><label>Observações</label><textarea name="notes" rows="2">${v('notes')}</textarea><span class="err"></span></div>`;
}

function leadPayload(data) {
  return {
    name: data.name, company: data.company, email: data.email || null, phone: data.phone || null,
    city: data.city || null, stage: data.stage, score: data.score === '' ? 0 : Number(data.score),
    source: data.source || null, needs: data.needs || null, notes: data.notes || null,
    estimated_value_cents: data.estimated_value === '' ? null : Math.round(Number(data.estimated_value) * 100),
    negotiated_value_cents: data.negotiated_value === '' ? null : Math.round(Number(data.negotiated_value) * 100),
    responsible_id: data.responsible_id ? Number(data.responsible_id) : null,
    // campo vazio = limpar explicitamente (o backend diferencia omitido × vazio)
    next_contact_at: data.next_contact_at || null,
  };
}

RB.views.pipeline = {
  users: [],
  leads: [],

  async render(el) {
    el.innerHTML = `
      <div class="page-head">
        <div><h1>Pipeline</h1><p>Arraste os cards entre etapas válidas ou use o menu do card. Conversão em cliente é sempre explícita.</p></div>
        <button class="btn primary" id="btnNew">+ Novo lead</button>
      </div>
      <div class="toolbar filters">
        <div class="search">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/></svg>
          <input id="q" type="search" placeholder="Contato, empresa ou e-mail…" aria-label="Buscar leads">
        </div>
        <select id="stage" class="select" aria-label="Etapa"><option value="">Todas as etapas</option>${STAGES.map((s) => `<option value="${s}">${U.label(U.leadStage, s)}</option>`).join('')}</select>
        <select id="responsible" class="select" aria-label="Responsável"><option value="">Todos os responsáveis</option></select>
        <select id="valueRange" class="select" aria-label="Faixa de valor">
          <option value="">Qualquer valor</option>
          <option value="0:50000">Até R$ 500</option>
          <option value="50000:500000">R$ 500 – R$ 5.000</option>
          <option value="500000:2000000">R$ 5.000 – R$ 20.000</option>
          <option value="2000000:">Acima de R$ 20.000</option>
          <option value="custom:">Personalizado…</option>
        </select>
        <span id="valueCustom" class="value-custom" hidden>
          <input id="valueMin" type="number" min="0" placeholder="R$ mín" aria-label="Valor mínimo">
          <input id="valueMax" type="number" min="0" placeholder="R$ máx" aria-label="Valor máximo">
        </span>
        <input id="from" type="date" class="select" aria-label="Criado a partir de" title="Criado a partir de">
        <input id="to" type="date" class="select" aria-label="Criado até" title="Criado até">
        <label class="small muted check-inline"><input type="checkbox" id="stalled"> Somente parados</label>
        <button class="btn sm ghost" id="clearFilters">Limpar</button>
        <span class="spacer"></span>
        <span class="muted small" id="boardStats"></span>
      </div>
      <div id="board">${RB.components.skeleton(4)}</div>`;

    try {
      const [users] = await Promise.all([RB.api.get('/users')]);
      RB.views.pipeline.users = users;
      const sel = el.querySelector('#responsible');
      sel.innerHTML += users.map((u) => `<option value="${u.id}">${U.esc(u.name)}</option>`).join('');
    } catch (err) { /* segue sem lista de responsáveis */ }

    await this.reload(el);

    const refresh = U.debounce(() => this.reload(el), 350);
    el.querySelector('#q').addEventListener('input', refresh);
    ['stage', 'responsible', 'valueRange', 'from', 'to'].forEach((id) => {
      el.querySelector(`#${id}`).addEventListener('change', () => this.reload(el));
    });
    ['valueMin', 'valueMax'].forEach((id) => {
      el.querySelector(`#${id}`).addEventListener('input', U.debounce(() => this.reload(el), 400));
    });
    el.querySelector('#stalled').addEventListener('change', () => this.reload(el));
    el.querySelector('#valueRange').addEventListener('change', () => {
      el.querySelector('#valueCustom').hidden = el.querySelector('#valueRange').value !== 'custom:';
    });
    el.querySelector('#clearFilters').addEventListener('click', () => {
      ['q', 'stage', 'responsible', 'valueMin', 'valueMax', 'from', 'to'].forEach((id) => { el.querySelector(`#${id}`).value = ''; });
      el.querySelector('#valueRange').value = '';
      el.querySelector('#valueCustom').hidden = true;
      el.querySelector('#stalled').checked = false;
      this.reload(el);
    });
    el.querySelector('#btnNew').addEventListener('click', () => this.openForm());
  },

  query(el) {
    const params = new URLSearchParams();
    const value = (id) => el.querySelector(`#${id}`).value.trim();
    if (value('q')) params.set('q', value('q'));
    if (value('stage')) params.set('stage', value('stage'));
    if (value('responsible')) params.set('responsible_id', value('responsible'));
    if (value('from')) params.set('from', value('from'));
    if (value('to')) params.set('to', value('to'));
    if (value('stalled') || el.querySelector('#stalled').checked) params.set('stalled', 'true');
    const range = el.querySelector('#valueRange').value;
    if (range && range !== 'custom:') {
      const [min, max] = range.split(':');
      if (min) params.set('valueMin', min);
      if (max) params.set('valueMax', max);
    } else if (range === 'custom:') {
      if (value('valueMin')) params.set('valueMin', String(Math.round(Number(value('valueMin')) * 100)));
      if (value('valueMax')) params.set('valueMax', String(Math.round(Number(value('valueMax')) * 100)));
    }
    const qs = params.toString();
    return qs ? `?${qs}` : '';
  },

  async reload(el) {
    const board = el.querySelector('#board');
    board.innerHTML = RB.components.skeleton(4);
    try {
      const qs = this.query(el);
      const [summary, leads] = await Promise.all([
        RB.api.get('/pipeline/summary' + qs),
        RB.api.get('/pipeline/leads' + qs),
      ]);
      this.leads = leads;
      this.paintBoard(el, summary);
    } catch (err) {
      board.innerHTML = RB.components.empty('Erro ao carregar o pipeline', err.error || '');
    }
  },

  paintBoard(el, summary) {
    const board = el.querySelector('#board');
    const stalledCount = summary.stalled.length;
    el.querySelector('#boardStats').textContent =
      `${summary.total} lead(s) · ${summary.open_count} em andamento · ` +
      `pipeline ${U.fmtBRL(summary.open_value_cents)}${summary.open_value_cents === null ? ' (valores não informados)' : ''} · ` +
      `${stalledCount} parado${stalledCount === 1 ? '' : 's'}`;
    board.innerHTML = `<div class="kanban wide">${summary.stages.map((col) => {
      const ids = new Set(col.items);
      const cards = this.leads.filter((lead) => ids.has(lead.id));
      return `<div class="k-col" data-stage="${col.stage}">
        <div class="k-head"><h3>${U.label(U.leadStage, col.stage)}</h3><span class="count">${col.count}</span></div>
        <div class="k-value small muted">${col.value_cents === null ? 'sem valores' : U.fmtBRL(col.value_cents)}${col.value_count && col.value_count < col.count ? ` · ${col.value_count}/${col.count} informados` : ''}</div>
        <div class="k-cards" data-drop="${col.stage}">
          ${cards.map((lead) => this.card(lead)).join('') || '<p class="small muted" style="margin:6px 2px">Vazio</p>'}
        </div>
      </div>`;
    }).join('')}</div>`;
    this.bindBoard(el, board);
  },

  card(lead) {
    const stalled = lead.is_stalled ? `<span class="pill red" title="${U.esc(U.label(U.stalledReason, lead.stalled_reason))}">parado</span>` : '';
    const next = lead.next_contact_at ? `<div class="small muted">Próx. contato: ${U.fmtDateTime(lead.next_contact_at)}</div>` : '';
    return `<article class="k-card" draggable="true" data-id="${lead.id}" data-stage="${lead.stage}">
      <div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start">
        <div><div class="company">${U.esc(lead.company)}</div><div class="person">${U.esc(lead.name)}</div></div>
        <span class="score ${lead.score >= 70 ? 'high' : lead.score >= 45 ? 'mid' : 'low'}">${lead.score}</span>
      </div>
      ${lead.needs ? `<div class="needs">${U.esc(lead.needs)}</div>` : ''}
      <div class="meta">
        <span class="small muted">${U.esc(lead.responsible_name || 'sem responsável')}</span>
        <span class="spacer"></span>${stalled}
      </div>
      ${next}
      <div class="meta">
        <span class="small">${lead.value_cents === null ? '<span class="muted">valor —</span>' : `<b>${U.fmtBRL(lead.value_cents)}</b>`}</span>
        <span class="small muted">· ${lead.days_in_stage}d na etapa</span>
        <span class="spacer"></span>
        <button class="btn sm" data-open="${lead.id}">Detalhes</button>
      </div>
      <label class="small muted" for="mv-${lead.id}">Mover para</label>
      <select id="mv-${lead.id}" data-move="${lead.id}">
        <option value="">Manter em ${U.label(U.leadStage, lead.stage)}</option>
        ${U.leadTransitions[lead.stage].map((s) => `<option value="${s}">${U.label(U.leadStage, s)}</option>`).join('')}
      </select>
    </article>`;
  },

  bindBoard(el, board) {
    board.querySelectorAll('[data-open]').forEach((b) => b.addEventListener('click', async (e) => {
      e.stopPropagation();
      this.openDetail(Number(b.dataset.open));
    }));
    // Mover via select: Perdido abre o diálogo obrigatório de motivo.
    board.querySelectorAll('[data-move]').forEach((sel) => sel.addEventListener('change', async () => {
      if (!sel.value) return;
      const id = Number(sel.dataset.move);
      const lead = this.leads.find((l) => l.id === id);
      if (sel.value === 'perdido' && lead) {
        sel.value = '';
        await this.markLost(lead);
        return;
      }
      await this.moveLead(el, id, sel.value);
    }));
    let draggingId = null;
    board.querySelectorAll('.k-card').forEach((card) => {
      card.addEventListener('dragstart', (e) => {
        draggingId = Number(card.dataset.id);
        card.classList.add('dragging');
        e.dataTransfer.setData('text/plain', String(draggingId));
      });
      card.addEventListener('dragend', () => card.classList.remove('dragging'));
    });
    board.querySelectorAll('[data-drop]').forEach((zone) => {
      zone.addEventListener('dragover', (e) => { e.preventDefault(); zone.parentElement.classList.add('drop-target'); });
      zone.addEventListener('dragleave', () => zone.parentElement.classList.remove('drop-target'));
      zone.addEventListener('drop', async (e) => {
        e.preventDefault();
        zone.parentElement.classList.remove('drop-target');
        const id = Number(e.dataTransfer.getData('text/plain')) || draggingId;
        if (!id) return;
        const lead = this.leads.find((l) => l.id === id);
        const target = zone.dataset.drop;
        if (lead && lead.stage === target) return;
        if (lead && !U.leadTransitions[lead.stage].includes(target)) {
          RB.components.toast(`Não é possível ir de “${U.label(U.leadStage, lead.stage)}” para “${U.label(U.leadStage, target)}” diretamente.`, 'error');
          return;
        }
        if (target === 'perdido' && lead) {
          await this.markLost(lead);
          return;
        }
        await this.moveLead(el, id, target);
      });
    });
  },

  async moveLead(el, id, stage) {
    try {
      await RB.api.patch(`/leads/${id}/stage`, { stage });
      RB.components.toast(`Lead movido para “${U.label(U.leadStage, stage)}”.`, 'success');
    } catch (err) {
      RB.components.toast(err.error || 'Transição não permitida.', 'error');
    }
    this.reload(el);
  },

  /** Diálogo obrigatório de motivo da perda. Cancelar = nada acontece. */
  /** Coleta o motivo da perda SEM persistir nada: devolve o motivo validado
   *  ou null se o usuário cancelou. Nenhuma requisição acontece aqui. */
  async requestLossReason(lead) {
    let collected = null;
    await RB.components.openForm({
      title: `Marcar “${lead.company}” como perdida`,
      submitLabel: 'Marcar como perdida',
      fieldsHTML: `
        <div class="field">
          <label>Motivo da perda *</label>
          <select name="reason_preset">
            <option value="">— Escolha ou escreva abaixo —</option>
            <option value="Cliente decidiu adiar o projeto.">Cliente decidiu adiar</option>
            <option value="Orçamento abaixo do aceitável.">Orçamento abaixo do aceitável</option>
            <option value="Escolheu outro fornecedor.">Escolheu outro fornecedor</option>
            <option value="Sem resposta do cliente.">Sem resposta do cliente</option>
            <option value="Sem verba no momento.">Sem verba no momento</option>
          </select>
        </div>
        <div class="field"><label>Detalhe do motivo *</label><textarea name="loss_reason" rows="3" required placeholder="Ex.: cliente adiou para 2027; contrato abaixo do mínimo."></textarea><span class="err"></span></div>`,
      // Motivo predefinido preenche automaticamente o detalhe — que segue
      // livre para edição personalizada antes de salvar.
      onMount: (form) => {
        const preset = form.querySelector('[name="reason_preset"]');
        const detail = form.querySelector('[name="loss_reason"]');
        preset.addEventListener('change', () => { if (preset.value) detail.value = preset.value; });
      },
      onSubmit: async (data, form) => {
        void form;
        const reason = String(data.loss_reason || '').trim() || String(data.reason_preset || '').trim();
        if (!reason) throw { fields: { loss_reason: 'Informe o motivo da perda.' }, error: 'Informe o motivo da perda.' };
        collected = reason;
      },
    });
    return collected;
  },

  /** Fluxo dedicado de perda (cards/detalhe): coleta o motivo e, só depois
   *  de confirmado, faz UMA requisição PATCH (etapa + motivo em transação). */
  async markLost(lead) {
    const reason = await this.requestLossReason(lead);
    if (!reason) return false; // cancelado: lead permanece na etapa anterior
    await RB.api.patch(`/leads/${lead.id}/stage`, { stage: 'perdido', loss_reason: reason });
    RB.components.toast('Lead marcado como perdido.', 'success');
    const el = document.getElementById('content');
    if (el && document.body.dataset.page === 'pipeline') this.reload(el);
    return true;
  },

  async openForm(lead) {
    await RB.components.openForm({
      title: lead ? 'Editar lead' : 'Novo lead',
      wide: true,
      fieldsHTML: leadFormFields(lead),
      onSubmit: async (data) => {
        const payload = leadPayload(data);
        if (lead) {
          // Direcionamento das etapas dedicadas (consistência com backend):
          if (data.stage === 'fechado' && lead.stage !== 'fechado') {
            throw { fields: { stage: 'Para marcar como ganho, use a ação “Converter em cliente”.' }, error: 'Para marcar como ganho, use a ação “Converter em cliente”.' };
          }
          if (data.stage === 'perdido' && lead.stage !== 'perdido') {
            // Perda só pelo fluxo de justificativa — e o diálogo vem ANTES de
            // qualquer persistência: cancelar ⇒ nenhuma alteração desta
            // submissão é salva (nada fica parcialmente atualizado).
            const reason = await this.requestLossReason(lead);
            if (!reason) return false;
            // ÚNICA requisição: dados editados + etapa + motivo; o backend
            // valida transição/motivo e grava tudo numa transação atômica
            // com auditoria — falha no backend não deixa estado intermediário.
            await RB.api.put(`/leads/${lead.id}`, { ...payload, stage: 'perdido', loss_reason: reason });
            RB.components.toast('Lead marcado como perdido.', 'success');
            const el = document.getElementById('content');
            if (el && document.body.dataset.page === 'pipeline') this.reload(el);
            return;
          }
          await RB.api.put(`/leads/${lead.id}`, payload);
        } else await RB.api.post('/leads', payload);
        RB.components.toast(lead ? 'Lead atualizado.' : 'Lead criado.', 'success');
        const el = document.getElementById('content');
        if (el && document.body.dataset.page === 'pipeline') this.reload(el);
      },
    });
  },
};
