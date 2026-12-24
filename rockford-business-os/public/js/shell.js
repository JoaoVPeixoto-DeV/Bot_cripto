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
    { group: 'Comercial' },
    { href: '/clientes.html', label: 'Clientes', icon: '<circle cx="9" cy="8" r="4"/><path d="M2 20c0-3.3 3.1-5 7-5s7 1.7 7 5"/><path d="M17 8h5M19.5 5.5v5"/>' },
    { href: '/prospeccao.html', label: 'Prospecção', icon: '<path d="M4 5h6M4 12h10M4 19h14"/><circle cx="18" cy="5" r="2"/><circle cx="16" cy="12" r="2"/><circle cx="20" cy="19" r="2"/>' },
    { href: '/propostas.html', label: 'Propostas', icon: '<path d="M6 3h9l5 5v13H6z"/><path d="M15 3v5h5M9 13h7M9 17h5"/>' },
    { group: 'Operação' },
    { href: '/projetos.html', label: 'Projetos', icon: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18M8 4v6"/>' },
    { href: '/tarefas.html', label: 'Tarefas', icon: '<path d="M9 6h11M9 12h11M9 18h11"/><path d="M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2"/>' },
    { group: 'Financeiro' },
    { href: '/financeiro.html', label: 'Financeiro', icon: '<path d="M4 20V10M12 20V4M20 20v-7"/>' },
    { group: 'Administração', adminOnly: true },
    { href: '/usuarios.html', label: 'Usuários', icon: '<circle cx="9" cy="8" r="4"/><path d="M2 20c0-3.3 3.1-5 7-5s7 1.7 7 5"/><path d="M16 4.5h6M19 2v5"/>' },
  ],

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

    const navItems = user.role === 'admin'
      ? RB.shell.NAV
      : RB.shell.NAV.filter((item) => !item.adminOnly && item.group !== 'Administração');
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

    // Despacha a view da página.
    const content = document.getElementById('content');
    if (page === 'usuarios' && user.role !== 'admin') {
      content.innerHTML = RB.components.empty('Acesso restrito', 'A gestão de usuários é exclusiva do administrador.');
      return;
    }
    const id = Number(new URLSearchParams(location.search).get('id')) || null;
    const dispatch = {
      dashboard: () => RB.views.dashboard.render(content),
      clientes: () => RB.views.clientes.render(content),
      prospeccao: () => RB.views.prospeccao.render(content),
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
