'use strict';
/* V2.1.2 — Tema claro/escuro com animação na troca (skill rockford-design-engineer):
   - preferência persistida (localStorage 'rb.theme') e aplicada ANTES do CSS
     (script anti-flash no <head> de TODAS as páginas);
   - troca animada em 3 caminhos leves: View Transitions (crossfade composto),
     fallback de opacidade do body, e troca instantânea com reduced-motion;
   - tokens claros coerentes ("Névoa & Azul Profundo"), chrome por variáveis,
     ícone sol/lua com morph transform/opacity;
   - responsivo: o toggle vive no topbar comum a todas as páginas (desktop e
     mobile), alvo de toque ≥ ícone-btn existente. */

const { test, describe, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const css = read('public/css/main.css');

/** Sandbox carregando utils+shell reais, com DOM stubado e controles de teste. */
function buildThemeSandbox({ hasVT = false, reduced = false } = {}) {
  const state = { meta: null, vtCalls: 0, paintedInsideVT: false, stored: {}, aria: null, bodyClasses: new Set() };
  const metaEl = { attrs: {}, setAttribute(k, v) { this.attrs[k] = v; state.meta = this.attrs; } };
  // Botão de tema real do teste: registra listeners e aria.
  const button = {
    listeners: {},
    attrs: {},
    addEventListener(type, fn) { this.listeners[type] = fn; },
    setAttribute(k, v) { this.attrs[k] = v; if (k === 'aria-label') state.aria = v; },
  };
  const sandbox = {
    RB: {},
    console,
    document: {
      addEventListener() {},
      documentElement: { dataset: {} },
      body: {
        classList: {
          add: (c) => state.bodyClasses.add(c),
          remove: (c) => state.bodyClasses.delete(c),
          contains: (c) => state.bodyClasses.has(c),
        },
      },
      head: { appendChild() {} },
      querySelector: () => null,
      createElement: (tag) => (tag === 'meta' ? metaEl : {}),
      getElementById: (id) => (id === 'themeToggle' ? button : null),
      startViewTransition: hasVT
        ? (paint) => { state.vtCalls += 1; paint(); state.paintedInsideVT = true; }
        : undefined,
    },
    window: { matchMedia: () => ({ matches: reduced }) },
    localStorage: {
      getItem: (k) => (k in state.stored ? state.stored[k] : null),
      setItem: (k, v) => { state.stored[k] = v; },
    },
    setTimeout: (fn, ms) => { fn(); return 0; }, // executa já: fallback determinístico
    setInterval: () => 0,
  };
  vm.createContext(sandbox);
  vm.runInContext(read('public/js/utils.js'), sandbox);
  vm.runInContext(read('public/js/shell.js'), sandbox);
  return { sandbox, state, button };
}

describe('módulo de tema: aplicação, persistência e animação da troca', () => {
  test('initTheme: escuro por padrão, meta theme-color e aria-label corretos', () => {
    const { sandbox, state, button } = buildThemeSandbox();
    sandbox.RB.shell.initTheme();
    assert.equal(sandbox.document.documentElement.dataset.theme, 'dark', 'tema padrão = escuro (identidade)');
    assert.equal(state.meta['content'], '#0B0F16', 'meta theme-color escuro');
    assert.equal(state.aria, 'Mudar para tema claro');
    assert.equal(typeof button.listeners.click, 'function', 'botão liga o toggle');
  });

  test('troca com View Transitions: crossfade chamado, tema light persistido', () => {
    const { sandbox, state } = buildThemeSandbox({ hasVT: true });
    sandbox.RB.shell.initTheme();
    sandbox.document.getElementById('themeToggle').listeners.click();
    assert.equal(state.vtCalls, 1, 'document.startViewTransition usado quando disponível');
    assert.equal(state.paintedInsideVT, true, 'pintura dentro da transição (crossfade real)');
    assert.equal(sandbox.document.documentElement.dataset.theme, 'light');
    assert.equal(state.meta['content'], '#F5F7FA', 'meta theme-color claro');
    assert.equal(state.stored['rb.theme'], 'light', 'preferência persistida');
    assert.equal(state.aria, 'Mudar para tema escuro');
  });

  test('fallback sem View Transitions: fade de opacidade do body (só opacity)', () => {
    const { sandbox, state } = buildThemeSandbox({ hasVT: false });
    sandbox.RB.shell.initTheme();
    sandbox.document.getElementById('themeToggle').listeners.click();
    assert.equal(state.vtCalls, 0);
    assert.equal(sandbox.document.documentElement.dataset.theme, 'light');
    assert.equal(state.stored['rb.theme'], 'light');
    assert.equal(state.bodyClasses.has('theme-fade'), false, 'classe removida ao final (setTimeout determinístico)');
    void state;
  });

  test('prefers-reduced-motion: troca INSTANTÂNEA, sem VT e sem fade', () => {
    const { sandbox, state } = buildThemeSandbox({ hasVT: true, reduced: true });
    sandbox.RB.shell.initTheme();
    sandbox.document.getElementById('themeToggle').listeners.click();
    assert.equal(state.vtCalls, 0, 'sem View Transitions para quem prefere menos movimento');
    assert.equal(sandbox.document.documentElement.dataset.theme, 'light');
    assert.equal(state.stored['rb.theme'], 'light');
  });

  test('voltar ao escuro: rb.theme=dark persistido (ida e volta)', () => {
    const { sandbox, state } = buildThemeSandbox({ hasVT: true });
    sandbox.RB.shell.initTheme();
    const btn = sandbox.document.getElementById('themeToggle');
    btn.listeners.click(); // → light
    btn.listeners.click(); // → dark
    assert.equal(sandbox.document.documentElement.dataset.theme, 'dark');
    assert.equal(state.stored['rb.theme'], 'dark');
  });
});

describe('HTML: anti-flash em todas as páginas (sem FOUC)', () => {
  const pages = fs.readdirSync(path.join(root, 'public')).filter((f) => f.endsWith('.html'));
  const styled = pages.filter((f) => f !== 'prospeccao.html');

  test('as 14 páginas estilizadas aplicam o tema ANTES do CSS principal', () => {
    for (const page of styled) {
      const html = read(`public/${page}`);
      const themePos = html.indexOf("rb.theme");
      const cssPos = html.indexOf('href="/css/main.css"');
      assert.ok(themePos !== -1 && cssPos !== -1 && themePos < cssPos, `${page}: anti-flash antes do CSS`);
      assert.ok(html.includes('name="theme-color"'), `${page}: meta theme-color`);
    }
  });

  test('prospeccao.html (redirect) tem apenas o theme-color', () => {
    const html = read('public/prospeccao.html');
    assert.ok(html.includes('name="theme-color"'));
    assert.ok(!html.includes('rb.theme'), 'redirect não precisa do script');
  });
});

describe('CSS: tema claro coerente, chrome por variáveis e animação conforme a skill', () => {
  test('tokens claros presentes (contraparte da Obsidiana & Azul Gelo)', () => {
    for (const token of ["[data-theme='light']", 'color-scheme:light', '--bg:#F5F7FA', '--panel:#FFFFFF',
      '--accent:#0284C7', '--accent-text:#FFFFFF', '--text:#0E1726']) {
      assert.ok(css.includes(token), `token claro ausente: ${token}`);
    }
  });

  test('chrome translúcido via variáveis (tema controla), cards opacos', () => {
    assert.match(css, /\.topbar\{[^}]*background:var\(--chrome-topbar\)/);
    assert.match(css, /\.overlay\{[^}]*background:var\(--chrome-overlay\)/);
    assert.match(css, /\.modal\{[^}]*background:var\(--chrome-modal\)/);
    assert.match(css, /\.toast\{[^}]*background:var\(--chrome-toast\)/);
    assert.match(css, /--chrome-topbar:rgba\(255,255,255,\.74\)/, 'glass claro definido');
  });

  test('morph do ícone e fallback usam só transform/opacity, com reduced-motion', () => {
    assert.match(css, /\.theme-toggle svg\{grid-area:1\/1;transition:transform \.22s ease,opacity \.22s ease\}/);
    assert.match(css, /html\[data-theme='light'\] \.theme-toggle \.ico-moon\{opacity:0;transform:rotate\(-90deg\) scale\(\.5\)\}/);
    assert.match(css, /body\.theme-fade\{opacity:\.35\}/);
    const reducedBlock = css.slice(css.indexOf('@media (prefers-reduced-motion:reduce){\n  .theme-toggle svg'));
    assert.ok(reducedBlock.includes('.theme-toggle svg{transition:none}'), 'morph desligado no reduced-motion');
    assert.ok(reducedBlock.includes('body{transition:none}'), 'fade desligado no reduced-motion');
  });

  test('sem remanescentes de hex antigos (tokenização completa do hover)', () => {
    assert.ok(!css.includes('#2e3542'), '.card:hover tokenizado');
    assert.match(css, /\.card:hover\{border-color:var\(--border-strong\)\}/);
  });
});
