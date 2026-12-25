'use strict';
/* Shell multi-página: constrói a sidebar e o topbar em TODAS as páginas,
   valida a sessão (sem sessão -> /login.html), marca o item ativo do menu,
   abre/fecha a gaveta no mobile, abre o modal de "Alterar senha" e
   despacha a view conforme body[data-page]. Também observa .reveal para o
   scroll reveal (IntersectionObserver, só transform/opacity). */

/**
 * Shell da aplicação multi-página: constrói sidebar e topbar, valida a sessão
 * e despacha a view correta conforme o atributo data-page do <body>.
 * Cada módulo é uma página HTML independente (ex.: /clientes.html), o que
 * permite abrir, atualizar e compartilhar URLs reais.
 */
RB.shell = {
  NAV: [
    { group: 'Visão geral' },
    { href: '/dashboard.html', label: 'Dashboard', icon: '<path d="M3 13h8V4H3zM13 20h8V10h-8zM3 20h8v-6H3z"/>' },
    { href: '/atividade.html', label: 'Atividade', adminOnly: true, icon: '<path d="M12 8v4l3 3"/><circle cx="12" cy="12" r="9"/>' },
    { group: 'Comercial' },
    { href: '/clientes.html', label: 'Clientes', icon: '<circle cx="9" cy="8" r="4"/><path d="M2 20c0-3.3 3.1-5 7-5s7 1.7 7 5"/><path d="M17 8h5M19.5 5.5v5"/>' },
    { href: '/pipeline.html', label: 'Pipeline', icon: '<path d="M4 5h6M4 12h10M4 19h14"/><circle cx="18" cy="5" r="2"/><circle cx="16" cy="12" r="2"/><circle cx="20" cy="19" r="2"/>' },
    { href: '/propostas.html', label: 'Propostas', icon: '<path d="M6 3h9l5 5v13H6z"/><path d="M15 3v5h5M9 13h7M9 17h5"/>' },
    { group: 'Operação' },
    { href: '/calendario.html', label: 'Calendário', icon: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M8 3v4M16 3v4M3 10h18"/>' },
    { href: '/projetos.html', label: 'Projetos', icon: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18M8 4v6"/>' },
    { href: '/tarefas.html', label: 'Tarefas', icon: '<path d="M9 6h11M9 12h11M9 18h11"/><path d="M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2"/>' },
    { group: 'Financeiro' },
    { href: '/financeiro.html', label: 'Financeiro', icon: '<path d="M4 20V10M12 20V4M20 20v-7"/>' },
    { group: 'Administração', adminOnly: true },
    { href: '/usuarios.html', label: 'Usuários', adminOnly: true, icon: '<circle cx="9" cy="8" r="4"/><path d="M2 20c0-3.3 3.1-5 7-5s7 1.7 7 5"/><path d="M16 4.5h6M19 2v5"/>' },
  ],

  /** Itens do menu por papel: Atividade e Usuários são de ADMINISTRAÇÃO
   *  (auditoria e gestão de acessos) e NÃO aparecem para funcionários —
   *  nem seus grupos de menu. Usado pelo init() em todas as páginas. */
  navFor(user) {
    if (!user || user.role !== 'admin') {
      return RB.shell.NAV.filter((item) => !item.adminOnly && item.group !== 'Administração');
    }
    return RB.shell.NAV;
  },

  icon(svg) {
    return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${svg}</svg>`;
  },

  async init() {
    const page = document.body.dataset.page;
    // Guarda de autenticação: sem sessão, volta para o login.
    let user;
    let csrfToken;
    try {
      ({ user, csrfToken } = await RB.api.get('/auth/me'));
    } catch {
      location.replace('/login.html');
      return;
    }
    if (csrfToken) RB.csrfToken = csrfToken;
    RB.currentUser = user;
    const U = RB.utils;
    const current = page === 'projetos-detalhe' ? 'projetos' : page === 'propostas-detalhe' ? 'propostas' : page;
    const label = (RB.shell.NAV.find((n) => n.href && n.href.startsWith(`/${current}.html`)) || {}).label || 'Rockford Business OS';

    const navItems = RB.shell.navFor(user);
    document.getElementById('sidebar').innerHTML = `
      <div class="brand">
        <div class="brand-mark">R</div>
        <div class="brand-name">ROCKFORD<small>BUSINESS OS</small></div>
      </div>
      <nav class="nav" aria-label="Módulos">
        ${navItems.map((item) => item.group
          ? `<div class="nav-group">${U.esc(item.group)}</div>`
          : `<a class="nav-link ${item.href.startsWith(`/${current}.html`) ? 'active' : ''}" href="${item.href}">${RB.shell.icon(item.icon)}<span>${U.esc(item.label)}</span></a>`
        ).join('')}
      </nav>
      <div class="side-user">
        <div class="avatar">${U.esc(U.initials(user.name))}</div>
        <div style="min-width:0"><b>${U.esc(user.name)}</b><span>${U.esc(user.role === 'admin' ? 'Administrador' : 'Funcionário')}</span></div>
        <button class="logout-btn" id="logoutBtn" aria-label="Sair" title="Sair">
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/></svg>
        </button>
      </div>`;

    document.getElementById('topbar').innerHTML = `
      <button class="hamb" id="hamb" aria-label="Abrir menu">☰</button>
      <span class="crumb">${U.esc(label)}</span>
      <span class="spacer"></span>
      <button class="icon-btn theme-toggle" id="themeToggle" aria-label="Mudar para tema claro" title="Alternar tema claro/escuro">
        <svg class="ico-moon" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>
        <svg class="ico-sun" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>
      </button>
      <button class="btn sm ghost" id="changePassBtn">Alterar senha</button>
      <button class="icon-btn topbar-logout" id="topLogoutBtn" aria-label="Sair" title="Sair">
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/></svg>
      </button>
      <span class="muted small topbar-user">${U.esc(user.name)}</span>`;

    const sidebar = document.getElementById('sidebar');
    const scrim = document.getElementById('scrim');
    const toggle = (open) => { sidebar.classList.toggle('open', open); scrim.classList.toggle('show', open); };
    document.getElementById('hamb').addEventListener('click', () => toggle(!sidebar.classList.contains('open')));
    scrim.addEventListener('click', () => toggle(false));
    sidebar.querySelectorAll('.nav-link').forEach((link) => link.addEventListener('click', () => toggle(false)));
    const doLogout = async () => {
      await RB.api.post('/auth/logout').catch(() => {});
      location.replace('/login.html');
    };
    document.getElementById('logoutBtn').addEventListener('click', doLogout);
    const topLogout = document.getElementById('topLogoutBtn');
    if (topLogout) topLogout.addEventListener('click', doLogout);
    document.getElementById('changePassBtn').addEventListener('click', () => RB.shell.openChangePassword());
    RB.shell.initTheme();

    // Banner de lembretes (aviso in-app honesto — nada é "enviado").
    RB.shell.startReminders(user);

    // Despacha a view da página.
    const content = document.getElementById('content');
    // Guarda de página além do menu (URL direta): Atividade e Usuários
    // são exclusivos do administrador.
    if ((page === 'usuarios' || page === 'atividade') && user.role !== 'admin') {
      content.innerHTML = RB.components.empty('Acesso restrito', 'Atividade e Usuários são exclusivos do administrador.');
      return;
    }
    const id = Number(new URLSearchParams(location.search).get('id')) || null;
    const dispatch = {
      dashboard: () => RB.views.dashboard.render(content),
      atividade: () => RB.views.atividade.render(content),
      pipeline: () => RB.views.pipeline.render(content),
      calendario: () => RB.views.calendario.render(content),
      clientes: () => RB.views.clientes.render(content),
      prospeccao: () => RB.views.pipeline.render(content),
      projetos: () => RB.views.projetos.render(content),
      'projetos-detalhe': () => RB.views.projetos.detail(content, id),
      financeiro: () => RB.views.financeiro.render(content),
      tarefas: () => RB.views.tarefas.render(content),
      propostas: () => RB.views.propostas.render(content),
      'propostas-detalhe': () => RB.views.propostas.detail(content, id),
      usuarios: () => RB.views.usuarios.render(content),
    }[page];
    if (!dispatch) {
      content.innerHTML = RB.components.empty('Página não encontrada', 'Use o menu lateral para navegar.');
      return;
    }
    try {
      await dispatch();
      RB.shell.observeReveals(content);
    } catch (err) {
      content.innerHTML = RB.components.empty('Erro ao carregar o módulo', err.error || '');
    }
  },

  /**
   * Scroll reveal (skill de motion): observa blocos de conteúdo e os revela
   * com fade + translateY ao entrar na viewport. Só transform/opacity,
   * stagger curto (máx. 3 itens em sequência) e sem animação com
   * prefers-reduced-motion (CSS já desliga a transição).
   */
  observeReveals(root) {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const targets = root.querySelectorAll('.page-head, .kpis, .card, .toolbar, .table-wrap, .kanban, .detail-grid');
    const io = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add('in');
          io.unobserve(entry.target);
        }
      });
    }, { threshold: 0.12 });
    targets.forEach((el, i) => {
      el.classList.add('reveal');
      el.style.transitionDelay = `${(i % 4) * 60}ms`;
      io.observe(el);
    });
  },

  /**
   * Banner de lembretes do calendário (aviso IN-APP).
   * Honesto por construção: lista lembretes CONFIGURADOS que vencem nas
   * próximas 24h ou venceram há menos de 48h. NUNCA diz que algo foi
   * "enviado" — notificação externa (e-mail/push) é fase futura de
   * hospedagem. Dispensas ficam em localStorage com chave composta
   * (user + evento + horário do lembrete): editar o horário reativa o aviso.
   */
  startReminders(user) {
    const storageKey = (item) => `rb.reminder.dismissed.${user.id}.${item.id}.${item.reminder_at}`;
    const dismissed = (item) => {
      try { return Boolean(localStorage.getItem(storageKey(item))); } catch { return false; }
    };
    const render = (items) => {
      const host = document.getElementById('remindersBanner');
      if (!host) return;
      const pending = items.filter((item) => !dismissed(item));
      if (!pending.length) { host.innerHTML = ''; host.hidden = true; return; }
      host.hidden = false;
      host.innerHTML = pending.map((item) => `
        <div class="reminder-row">
          <span class="pill amber">lembrete</span>
          <span class="small" style="flex:1;min-width:0"><b>${RB.utils.esc(item.title)}</b> · aviso configurado para ${RB.utils.fmtDateTime(item.reminder_at)} (aviso in-app, sem envio externo)</span>
          <a class="btn sm" href="/calendario.html">Abrir</a>
          <button class="btn sm ghost" data-dismiss="${RB.utils.esc(item.id)}|${RB.utils.esc(item.reminder_at)}">Dispensar</button>
        </div>`).join('');
      host.querySelectorAll('[data-dismiss]').forEach((btn) => btn.addEventListener('click', () => {
        const [id, reminderAt] = btn.dataset.dismiss.split('|');
        const item = pending.find((x) => String(x.id) === id && x.reminder_at === reminderAt);
        if (item) { try { localStorage.setItem(storageKey(item), '1'); } catch { /* storage cheio/indisponível */ } }
        render(pending);
      }));
    };
    const load = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const data = await RB.api.get('/calendar/reminders');
        render(data.items || []);
      } catch { /* banner é acessório: falha silenciosa, sem inventar dados */ }
    };
    let host = document.getElementById('remindersBanner');
    if (!host) {
      host = document.createElement('div');
      host.id = 'remindersBanner';
      host.className = 'reminders-banner';
      host.hidden = true;
      const main = document.querySelector('.main') || document.body;
      main.insertBefore(host, document.getElementById('content'));
    }
    load();
    setInterval(() => { if (document.visibilityState === 'visible') load(); }, 60000);
  },

  /** Tema claro/escuro. Preferência em localStorage ('rb.theme'); o <head>
   *  de cada página aplica ANTES do CSS (sem flash). A troca anima em 3
   *  caminhos, todos leves (skill: USABILIDADE > EFEITOS):
   *  1. View Transitions (crossfade composto) quando disponível;
   *  2. fallback: mergulho de opacidade do body (só opacity, ~180ms);
   *  3. prefers-reduced-motion: troca instantânea, sem animação. */
  initTheme() {
    const metaColor = () => {
      let m = document.querySelector('meta[name="theme-color"]');
      if (!m) { m = document.createElement('meta'); m.setAttribute('name', 'theme-color'); document.head.appendChild(m); }
      return m;
    };
    const current = () => (document.documentElement.dataset.theme === 'light' ? 'light' : 'dark');
    const apply = (theme) => {
      document.documentElement.dataset.theme = theme;
      metaColor().setAttribute('content', theme === 'light' ? '#F5F7FA' : '#0B0F16');
      const toggle = document.getElementById('themeToggle');
      if (toggle) toggle.setAttribute('aria-label', theme === 'light' ? 'Mudar para tema escuro' : 'Mudar para tema claro');
    };
    apply(current());
    const toggle = document.getElementById('themeToggle');
    if (!toggle) return;
    toggle.addEventListener('click', () => {
      const next = current() === 'light' ? 'dark' : 'light';
      const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (reduced) apply(next);
      else if (typeof document.startViewTransition === 'function') document.startViewTransition(() => apply(next));
      else {
        document.body.classList.add('theme-fade');
        setTimeout(() => { apply(next); setTimeout(() => document.body.classList.remove('theme-fade'), 190); }, 170);
      }
      try { localStorage.setItem('rb.theme', next); } catch { /* storage indisponível */ }
    });
  },

  /** Modal de alteração de senha do próprio usuário. */
  async openChangePassword() {
    await RB.components.openForm({
      title: 'Alterar minha senha',
      submitLabel: 'Alterar senha',
      fieldsHTML: `
        <div class="field"><label>Senha atual</label><input name="currentPassword" type="password" required><span class="err"></span></div>
        <div class="field"><label>Nova senha (mín. 8 caracteres)</label><input name="newPassword" type="password" required><span class="err"></span></div>
        <div class="field"><label>Confirmar nova senha</label><input name="confirmPassword" type="password" required><span class="err"></span></div>`,
      onSubmit: async (data) => {
        if (data.newPassword !== data.confirmPassword) {
          throw { error: 'As senhas não coincidem.' };
        }
        await RB.api.post('/auth/change-password', {
          currentPassword: data.currentPassword,
          newPassword: data.newPassword,
        });
        RB.components.toast('Senha alterada com sucesso.', 'success');
      },
    });
  },
};

document.addEventListener('DOMContentLoaded', () => {
  if (document.body.dataset.page && document.body.dataset.page !== 'login') {
    RB.shell.init();
  }
});
