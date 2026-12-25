'use strict';
/* Dashboard: KPIs com contagem animada, gráfico de barras agrupado
   (receita × despesa, 6 meses), pipeline por etapa, ATIVIDADE REAL do
   Audit Log (feed, estatísticas, tarefas concluídas por responsável),
   alertas de leads parados e tarefas prioritárias. Dados de /dashboard/summary.
   Nada é fabricado: o que aparece aqui foi operação registrada no sistema. */

/* Dashboard: KPIs, receita mensal, pipeline, atividade real e tarefas. */

RB.views = RB.views || {};

RB.views.dashboard = {
  async render(el) {
    el.innerHTML = RB.components.skeleton(4);
    let data;
    try {
      data = await RB.api.get('/dashboard/summary');
    } catch (err) {
      el.innerHTML = RB.components.empty('Não foi possível carregar o painel', err.error || '');
      return;
    }
    const U = RB.utils;

    // KPI com contagem animada: data-count + data-format (brl | int | pct).
    const kpi = (label, count, format, sub) => `
      <div class="kpi"><div class="label">${U.esc(label)}</div>
      <div class="value num-tabular" data-count="${count}" data-format="${format}">0</div><div class="sub">${sub || ''}</div></div>`;

    // Gráfico de barras agrupado (SVG, sem biblioteca externa):
    // receita (laranja, cor da marca) × despesa (cinza) nos últimos 6 meses.
    const max = Math.max(1, ...data.series.flatMap((s) => [s.receita, s.despesa]));
    const monthNames = { '01': 'Jan', '02': 'Fev', '03': 'Mar', '04': 'Abr', '05': 'Mai', '06': 'Jun', '07': 'Jul', '08': 'Ago', '09': 'Set', '10': 'Out', '11': 'Nov', '12': 'Dez' };
    const bars = data.series.map((s, idx) => {
      const rh = Math.max(3, Math.round((s.receita / max) * 118));
      const dh = Math.max(3, Math.round((s.despesa / max) * 118));
      const x = 14 + idx * 54;
      const label = `${monthNames[s.month.slice(5)]}/${s.month.slice(2, 4)}`;
      return `<g>
        <rect class="chart-bar" x="${x}" y="${136 - rh}" width="20" height="${rh}" rx="4" fill="var(--accent)" style="transition-delay:${idx * 60}ms">
          <title>${label} — receita: ${U.fmtBRL(s.receita)}</title></rect>
        <rect class="chart-bar" x="${x + 24}" y="${136 - dh}" width="20" height="${dh}" rx="4" fill="#64748B" style="transition-delay:${idx * 60 + 90}ms">
          <title>${label} — despesa: ${U.fmtBRL(s.despesa)}</title></rect>
        <text x="${x + 22}" y="156" fill="#97a1b1" font-size="11" text-anchor="middle">${monthNames[s.month.slice(5)]}</text>
      </g>`;
    }).join('');

    const stageRows = Object.keys(U.leadStage).map((stage) => {
      const row = data.pipeline.find((p) => p.stage === stage) || { n: 0 };
      const pct = data.totalLeads ? Math.round((row.n / data.totalLeads) * 100) : 0;
      return `<div class="bar-row">
        <span>${U.esc(U.label(U.leadStage, stage))}</span>
        <span class="bar-track"><span class="bar-fill" style="width:${pct}%"></span></span>
        <span class="mono">${row.n}</span></div>`;
    }).join('');

    // Atividade REAL (Audit Log): feed + estatísticas por período.
    const stats = data.activityStats || {};
    const statChips = [
      ['Hoje', stats.today], ['Na semana', stats.week],
      ['Tarefas concluídas hoje', stats.tasks_completed_today], ['Tarefas concluídas na semana', stats.tasks_completed_week],
      ['Pessoas ativas na semana', stats.active_users_week],
    ].map(([label, value]) => `<div class="stat-chip"><span class="stat-value num-tabular">${Number(value) || 0}</span><span class="small muted">${U.esc(label)}</span></div>`).join('');

    const feed = (data.activity || []).map((item) => `
      <div class="activity-item">
        <span class="activity-dot"></span>
        <div style="min-width:0">
          <div style="font-weight:600">${U.esc(item.summary || U.label(U.auditAction, item.action))}</div>
          <div class="small muted">${U.esc(U.label(U.auditModule, item.module))} · ${U.esc(U.label(U.auditAction, item.action))} · ${U.esc(item.actor_name || 'Sistema')} · ${U.fmtDateTime(item.created_at)}</div>
        </div>
      </div>`).join('') || RB.components.empty('Sem atividades registradas', 'As operações reais (criações, edições, conversões) aparecem aqui à medida que acontecem.');

    const perUser = (data.tasksCompletedByUser || []).filter((u) => u.today > 0 || u.week > 0);
    const perUserRows = perUser.length
      ? perUser.map((u) => `<div class="bar-row"><span>${U.esc(u.name)}</span><span class="bar-track"><span class="bar-fill green" style="width:${Math.min(100, (u.week / Math.max(1, Math.max(...perUser.map((x) => x.week)))) * 100)}%"></span></span><span class="mono" title="Hoje / semana">${u.today}/${u.week}</span></div>`).join('')
      : '<p class="small muted">Nenhuma tarefa concluída hoje ou nesta semana — os números aparecem quando alguém conclui tarefas de verdade.</p>';

    const stalled = data.stalled_leads || [];
    const stalledRows = stalled.length
      ? stalled.map((lead) => `
          <div class="activity-item">
            <span class="activity-dot red"></span>
            <div style="min-width:0;flex:1">
              <div style="font-weight:600">${U.esc(lead.company)} <span class="small muted">· ${U.esc(U.label(U.leadStage, lead.stage))} · ${lead.days_in_stage}d</span></div>
              <div class="small muted">${U.esc(U.label(U.stalledReason, lead.stalled_reason))}${lead.next_contact_at ? ` · próximo contato ${U.fmtDateTime(lead.next_contact_at)}` : ''}</div>
            </div>
            <a class="btn sm" href="/pipeline.html">Abrir pipeline</a>
          </div>`).join('')
      : '<p class="small muted">Nenhum lead parado no momento — nenhum alerta é inventado: a regra (contato vencido, 7 dias sem próximo contato ou 14 dias sem movimentação) roda no servidor.</p>';

    const taskRows = data.priorityTasks.map((t) => `
      <div class="task-row">
        <button class="check-btn" data-toggle="${t.id}" aria-label="Marcar tarefa como concluída"></button>
        <div style="flex:1;min-width:0">
          <div style="font-weight:600">${U.esc(t.title)}</div>
          <div class="small muted">${U.esc(t.assignee_name || 'Sem responsável')}${t.project_name ? ' · ' + U.esc(t.project_name) : ''}</div>
        </div>
        <span class="pill ${t.priority === 'alta' ? 'red' : t.priority === 'media' ? 'amber' : 'gray'}">${U.esc(U.label(U.taskPriority, t.priority))}</span>
        <span class="small ${t.due_date && t.due_date < U.todayISO() ? 'overdue' : 'muted'}">${U.fmtDate(t.due_date)}</span>
      </div>`).join('') || RB.components.empty('Nenhuma tarefa pendente', 'Tudo em dia.');

    el.innerHTML = `
      <div class="page-head">
        <div><h1>Visão geral</h1><p>Como está a Rockford hoje, em um só lugar — só números com fonte real.</p></div>
        <a class="btn primary" href="/pipeline.html">Novo lead</a>
      </div>
      <div class="kpis">
        ${kpi('Faturamento do mês', data.monthlyRevenue, 'brl', 'Receitas recebidas')}
        ${kpi('Receita pendente', data.pendingRevenue, 'brl', 'A receber')}
        ${kpi('Pipeline aberto', data.open_pipeline_value_cents ?? 0, 'brl', `${data.open_leads} oportunidade(s) em andamento`)}
        ${kpi('Leads parados', stalled.length, 'int', 'Com alerta de estagnação')}
        ${kpi('Clientes ativos', data.activeClients, 'int', 'Ativos + prospects')}
        ${kpi('Projetos em andamento', data.activeProjects, 'int', 'Exclui concluídos')}
        ${kpi('Propostas enviadas', data.proposalsSent, 'int', 'Enviadas e aceitas')}
        ${kpi('Conversão comercial', data.conversionRate, 'pct', `${data.closedLeads} de ${data.totalLeads} leads fechados`)}
      </div>
      ${stalled.length ? `<div class="card" style="margin-bottom:14px"><h2>⚠ Leads parados</h2>${stalledRows}</div>` : ''}
      <div class="grid-3" style="margin-bottom:14px">
        <div class="card">
          <h2>Receita × despesa — últimos 6 meses</h2>
          <div id="chartBox">
            <svg viewBox="0 0 340 170" width="100%" role="img" aria-label="Gráfico de barras agrupadas: receita recebida e despesa paga nos últimos 6 meses">
              <line x1="8" y1="140" x2="332" y2="140" stroke="#242a34"/>
              ${bars}
            </svg>
          </div>
          <p class="small muted" style="margin:8px 0 0">
            <span style="color:var(--accent)">■</span> Receita recebida &nbsp;
            <span style="color:#64748B">■</span> Despesa paga
          </p>
        </div>
        <div class="card">
          <h2>Pipeline de leads</h2>
          ${stageRows}
        </div>
      </div>
      <div class="grid-2" style="margin-bottom:14px">
        <div class="card">
          <h2>Atividade da equipe <span class="small muted">(histórico real)</span></h2>
          <div class="stat-chips">${statChips}</div>
          ${feed}
        </div>
        <div class="card"><h2>Tarefas prioritárias</h2>${taskRows}</div>
      </div>
      <div class="card">
        <h2>Tarefas concluídas por responsável <span class="small muted">(hoje / semana)</span></h2>
        ${perUserRows}
      </div>`;

    el.querySelectorAll('[data-toggle]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          await RB.api.patch(`/tasks/${btn.dataset.toggle}/toggle`);
          RB.components.toast('Tarefa atualizada.', 'success');
          RB.views.dashboard.render(el);
        } catch (err) {
          RB.components.toast(err.error || 'Erro ao atualizar tarefa.', 'error');
        }
      });
    });

    // Dispara a animação das barras no próximo frame (scaleY via CSS).
    const chart = el.querySelector('#chartBox');
    if (chart) requestAnimationFrame(() => requestAnimationFrame(() => chart.classList.add('chart-in')));

    // Contagem animada dos KPIs (respeita prefers-reduced-motion).
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.querySelectorAll('.kpi .value[data-count]').forEach((node) => {
      const target = Number(node.dataset.count);
      const format = node.dataset.format;
      const renderValue = (n) => {
        node.textContent = format === 'brl' ? U.fmtBRL(Math.round(n))
          : format === 'pct' ? n.toLocaleString('pt-BR', { minimumFractionDigits: 1 }) + '%'
          : Math.round(n).toLocaleString('pt-BR');
      };
      if (reduce) { renderValue(target); return; }
      const start = performance.now();
      const tick = (now) => {
        const t = Math.min(1, (now - start) / 700);
        renderValue(target * (1 - Math.pow(1 - t, 3))); // ease-out cúbico
        if (t < 1) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
  },
};
