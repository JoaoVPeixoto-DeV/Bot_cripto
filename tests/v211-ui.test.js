'use strict';
/* V2.1.1 — correções de UI (skill rockford-design-engineer):
   1) A "pílula âmbar vazia" no topo de todas as páginas: o banner de
      lembretes tinha `display:flex` (autor) sobrescrevendo o atributo
      `hidden` (UA) — com CSS `.reminders-banner[hidden]{display:none}` o
      estado vazio NUNCA renderiza. Testado executando o shell real no vm.
   2) Atividade e Usuários aparecem SOMENTE para administrador (menu + guarda
      de página por URL direta), via RB.shell.navFor(user). */

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

/** Sandbox com stubs mínimos de DOM para carregar utils.js + shell.js. */
function buildSandbox({ reminderHost = null } = {}) {
  const dismissHandlers = [];
  const storedKeys = [];
  const storage = {};
  const host = reminderHost || {
    id: 'remindersBanner', hidden: false, innerHTML: '', className: '',
    querySelectorAll: () => dismissHandlers.length ? dismissHandlers.map((h) => h.btn) : [],
    addEventListener() {},
  };
  const sandbox = {
    RB: {},
    console,
    document: {
      addEventListener() {},
      visibilityState: 'visible',
      getElementById: (id) => (id === 'remindersBanner' ? host : null),
      querySelector: () => null,
      body: { dataset: {} },
    },
    window: { matchMedia: () => ({ matches: false }) },
    localStorage: {
      getItem: (k) => (k in storage ? storage[k] : null),
      setItem: (k) => { storage[k] = '1'; storedKeys.push(k); },
    },
    setInterval: () => 0,
    setTimeout: () => 0,
  };
  vm.createContext(sandbox);
  vm.runInContext(read('public/js/utils.js'), sandbox);
  vm.runInContext(read('public/js/shell.js'), sandbox);
  return { sandbox, host, dismissHandlers, storedKeys };
}

describe('navegação: Atividade e Usuários são exclusivos do admin', () => {
  const { sandbox } = buildSandbox();
  const shell = sandbox.RB.shell;

  test('a entrada Atividade está marcada como adminOnly', () => {
    const atividade = shell.NAV.find((n) => n.href === '/atividade.html');
    assert.equal(atividade.adminOnly, true);
    const usuarios = shell.NAV.find((n) => n.href === '/usuarios.html');
    assert.equal(usuarios.adminOnly, true, 'link Usuários também é adminOnly');
  });

  test('funcionário NÃO vê Atividade, Usuários nem o grupo Administração', () => {
    const items = shell.navFor({ role: 'operador' });
    assert.ok(!items.some((n) => n.href === '/atividade.html'), 'Atividade fora do menu do funcionário');
    assert.ok(!items.some((n) => n.href === '/usuarios.html'), 'Usuários fora do menu do funcionário');
    assert.ok(!items.some((n) => n.group === 'Administração'), 'grupo Administração fora do menu');
    assert.ok(items.some((n) => n.href === '/dashboard.html'), 'dashboard segue visível');
    assert.ok(items.some((n) => n.href === '/pipeline.html') && items.some((n) => n.href === '/calendario.html'),
      'módulos operacionais preservados');
  });

  test('admin vê o menu completo (Atividade e Usuários incluídos)', () => {
    const items = shell.navFor({ role: 'admin' });
    assert.ok(items.some((n) => n.href === '/atividade.html'));
    assert.ok(items.some((n) => n.href === '/usuarios.html'));
    assert.ok(items.some((n) => n.group === 'Administração'));
  });

  test('guarda de página cobre atividade E usuarios (URL direta)', () => {
    const src = read('public/js/shell.js');
    assert.match(src, /page === 'usuarios' \|\| page === 'atividade'/, 'guarda dupla no init()');
    assert.match(src, /Acesso restrito/);
  });
});

describe('banner de lembretes: estado vazio nunca aparece (fim da oval vazia)', () => {
  test('sem lembretes pendentes: host fica hidden e VAZIO', async () => {
    const { sandbox, host } = buildSandbox();
    sandbox.RB.api = { get: async () => ({ items: [] }) };
    sandbox.RB.shell.startReminders({ id: 1 });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(host.hidden, true, 'banner oculto quando nada a avisar');
    assert.equal(host.innerHTML, '', 'sem conteúdo: nada de pílula vazia');
  });

  test('com lembrete pendente: banner VISÍVEL e com conteúdo honesto', async () => {
    const { sandbox, host } = buildSandbox();
    sandbox.RB.api = { get: async () => ({ items: [{ id: 'e1', title: 'Reunião de alinhamento', reminder_at: '2027-01-12T12:00:00.000Z' }] }) };
    sandbox.RB.shell.startReminders({ id: 1 });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(host.hidden, false, 'banner aparece com lembrete real');
    assert.ok(host.innerHTML.includes('Reunião de alinhamento'), 'título do lembrete');
    assert.ok(/sem envio externo/i.test(host.innerHTML), 'nota honesta preservada');
  });

  test('dispensar o único lembrete esconde o banner de novo', async () => {
    const btn = {
      dataset: { dismiss: 'e1|2027-01-12T12:00:00.000Z' },
      addEventListener(type, fn) { btn.handler = fn; },
    };
    const { sandbox, host, storedKeys } = buildSandbox({
      reminderHost: {
        id: 'remindersBanner', hidden: false, innerHTML: '', className: '',
        querySelectorAll: () => [btn],
        addEventListener() {},
      },
    });
    sandbox.RB.api = { get: async () => ({ items: [{ id: 'e1', title: 'Reunião de alinhamento', reminder_at: '2027-01-12T12:00:00.000Z' }] }) };
    sandbox.RB.shell.startReminders({ id: 1 });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(host.hidden, false);
    btn.handler(); // clique em Dispensar → render(pending) reavalia
    assert.equal(host.hidden, true, 'após dispensar, banner some (sem oval vazia)');
    assert.equal(storedKeys.length, 1, 'dispensa persistida');
    assert.match(storedKeys[0], /rb\.reminder\.dismissed\.1\.e1\./, 'chave composta (usuário+evento+horário)');
  });

  test('CSS: o estado [hidden] sobrescreve o display:flex (correção raiz)', () => {
    const css = read('public/css/main.css');
    assert.match(css, /\.reminders-banner\[hidden\]\{display:none\}/, 'regra explícita para o estado oculto');
    assert.match(css, /\.num-tabular\{font-variant-numeric:tabular-nums\}/, 'utilitário de números tabulares da skill');
  });

  test('re-tema Obsidiana & Azul Gelo: tokens da skill presentes, laranja extinto', () => {
    const css = read('public/css/main.css');
    // paleta exata da skill
    for (const token of ['#38BDF8', '#0B0F16', '#121822', '#18202D', '#E6ECF5', '#07131D',
      'color-scheme:dark', 'rgba(56,189,248,.12)']) {
      assert.ok(css.includes(token), `token da skill ausente: ${token}`);
    }
    // nenhum remanescente das paletas anteriores
    for (const remnant of ['#f97316', '#ea6a0d', '249,115,22', '#60a5fa', '96,165,250',
      '#3ecf8e', '#ef6461', '#e8b339', '232,179,57']) {
      assert.ok(!css.toLowerCase().includes(remnant.toLowerCase()), `paleta antiga remanescente: ${remnant}`);
    }
    // texto dentro do acento nunca branco (skill: --accent-text)
    assert.ok(!css.includes('background:var(--accent);border-color:var(--accent);color:#fff'),
      'CTA primário não pode ter texto branco');
    assert.match(css, /\.btn\.primary\{[^}]*color:var\(--accent-text\)/);
  });

  test('glassmorphism restrito ao chrome, com fallback sólido', () => {
    const css = read('public/css/main.css');
    assert.match(css, /\.topbar\{[^}]*backdrop-filter:blur\(14px\) saturate\(140%\)/, 'topbar com glass');
    assert.match(css, /@supports not/, 'fallback sólido para navegadores sem blur');
    // 6 usos reais (topbar/overlay/toast, webkit+standard) + 4 feature-tests @supports
    assert.ok(css.split('backdrop-filter:blur').length - 1 === 10, 'glass contido (chrome: topbar/overlay/toast, nunca cards)');
    // cards/tabelas/kanban permanecem opacos (fluidez de rolagem)
    assert.match(css, /^\.card\{background:var\(--panel\)/m, 'cards opacos');
  });

  test('KPIs e estatísticas usam números tabulares (skill)', () => {
    const dash = read('public/js/views/dashboard.js');
    assert.match(dash, /class="value num-tabular" data-count/, 'valores de KPI com num-tabular');
    assert.match(dash, /stat-value num-tabular/, 'chips de estatística com num-tabular');
  });
});
