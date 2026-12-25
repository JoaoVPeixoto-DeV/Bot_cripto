'use strict';
/* Regressões da auditoria: token, cliente e fuso.
   Banco e servidor temporários; nenhum dado persistente é alterado. */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const DB_PATH = path.join(os.tmpdir(), `rbos-regressions-${process.pid}.db`);
process.env.DB_PATH = DB_PATH;
process.env.NODE_ENV = 'production';
process.env.SEED_DEMO = 'false';
process.env.JOAO_PASSWORD = 'temporary-regression-password';
process.env.SESSION_SECRET = 'temporary-regression-secret';
process.env.APP_BASE_URL = 'https://example.invalid';
delete process.env.BREVO_API_KEY;
delete process.env.EMAIL_FROM;
delete process.env.SMTP_HOST;
delete process.env.SMTP_USER;
delete process.env.SMTP_PASS;

const db = require('../src/db');
const { seed } = require('../src/seed');
const { createApp } = require('../server');

const originalFetch = global.fetch;
let server;
let base = '';
let cookie = '';
let csrfToken = '';

async function request(method, route, body) {
  const headers = { 'X-Forwarded-Proto': 'https' };
  if (cookie) headers.Cookie = cookie;
  if (csrfToken && !['GET', 'HEAD', 'OPTIONS'].includes(method)) {
    headers['X-CSRF-Token'] = csrfToken;
  }
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await originalFetch(base + route, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const setCookie = response.headers.get('set-cookie');
  if (setCookie) cookie = setCookie.split(';')[0];
  const data = await response.json().catch(() => null);
  if (data?.csrfToken) csrfToken = data.csrfToken;
  return { status: response.status, data };
}

before(async () => {
  fs.rmSync(DB_PATH, { force: true });
  await db.init();
  await seed();
  server = createApp().listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  const login = await request('POST', '/api/auth/login', {
    email: 'joaoovpeixoto@gmail.com',
    password: 'temporary-regression-password',
  });
  assert.equal(login.status, 200);
  assert.ok(cookie);
  assert.ok(csrfToken);
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  db.close();
  fs.rmSync(DB_PATH, { force: true });
  fs.rmSync(`${DB_PATH}.tmp`, { force: true });
});

test('falha do Brevo não registra o token nem o link', async () => {
  const logs = [];
  const originalConsole = { log: console.log, warn: console.warn, error: console.error };
  let token = '';
  process.env.BREVO_API_KEY = 'simulated-key';
  process.env.EMAIL_FROM = 'sender@example.invalid';
  for (const method of ['log', 'warn', 'error']) {
    console[method] = (...args) => logs.push(args.map(String).join(' '));
  }
  global.fetch = async (url, opts) => {
    if (String(url).includes('api.brevo.com')) {
      const body = JSON.parse(opts.body);
      token = body.htmlContent.match(/token=([a-f0-9]{64})/)?.[1] || '';
      return { ok: false, status: 401, text: async () => `{"message":"simulated failure ${token}"}` };
    }
    return originalFetch(url, opts);
  };
  let response;
  try {
    response = await request('POST', '/api/auth/forgot-password', {
      email: 'joaoovpeixoto@gmail.com',
    });
  } finally {
    global.fetch = originalFetch;
    for (const method of ['log', 'warn', 'error']) console[method] = originalConsole[method];
    delete process.env.BREVO_API_KEY;
    delete process.env.EMAIL_FROM;
  }
  assert.equal(response.status, 200);
  assert.equal(response.data.resetUrl, undefined);
  assert.ok(token, 'o teste precisa capturar o token enviado ao Brevo');
  const allLogs = logs.join('\n');
  assert.ok(!allLogs.includes(token), 'o token apareceu nos logs');
  assert.ok(!allLogs.includes('login.html?token='), 'o link apareceu nos logs');
});

test('cliente com financeiro retorna 409 e permanece no banco', async () => {
  const created = await request('POST', '/api/clients', {
    name: 'Cliente com financeiro', company: 'Empresa com financeiro',
  });
  assert.equal(created.status, 201);
  const id = created.data.id;
  const finance = await request('POST', '/api/finances', {
    type: 'receita', category: 'outros', description: 'Receita vinculada',
    amount_cents: 1000, status: 'pendente', client_id: id,
  });
  assert.equal(finance.status, 201);
  const blocked = await request('DELETE', `/api/clients/${id}`);
  assert.equal(blocked.status, 409);
  assert.match(blocked.data.error, /financeiro/i);
  assert.equal((await request('GET', `/api/clients/${id}`)).status, 200);

  const free = await request('POST', '/api/clients', {
    name: 'Cliente livre', company: 'Empresa livre',
  });
  assert.equal(free.status, 201);
  assert.equal((await request('DELETE', `/api/clients/${free.data.id}`)).status, 204);
});

test('dashboard usa UTC-3 na virada do mês e na série', async (t) => {
  db.run("INSERT INTO finances (type, category, description, amount_cents, status, paid_date) VALUES ('receita', 'outros', 'Regressão novembro', 100000, 'recebido', '2026-11-30')");
  db.run("INSERT INTO finances (type, category, description, amount_cents, status, paid_date) VALUES ('receita', 'outros', 'Regressão dezembro', 200000, 'recebido', '2026-12-01')");
  db.run("INSERT INTO finances (type, category, description, amount_cents, status, paid_date) VALUES ('receita', 'outros', 'Regressão virada de ano', 300000, 'recebido', '2026-12-31')");
  db.run("INSERT INTO finances (type, category, description, amount_cents, status, paid_date) VALUES ('receita', 'outros', 'Regressão janeiro', 400000, 'recebido', '2027-01-01')");
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-01T00:30:00Z') });
  try {
    const response = await request('GET', '/api/dashboard/summary');
    assert.equal(response.status, 200);
    assert.equal(response.data.monthlyRevenue, 100000);
    assert.equal(response.data.series.length, 6);
    assert.equal(response.data.series[0].month, '2026-06');
    assert.equal(response.data.series.at(-1).month, '2026-11');
    assert.equal(response.data.series.at(-1).receita, 100000);

    // 01/01/2027 02:30 UTC ainda é 31/12/2026 23:30 em São Paulo.
    t.mock.timers.setTime(Date.parse('2027-01-01T02:30:00Z'));
    const yearLogin = await request('POST', '/api/auth/login', {
      email: 'joaoovpeixoto@gmail.com', password: 'temporary-regression-password',
    });
    assert.equal(yearLogin.status, 200);
    const yearResponse = await request('GET', '/api/dashboard/summary');
    assert.equal(yearResponse.status, 200);
    assert.equal(yearResponse.data.monthlyRevenue, 500000);
    assert.equal(yearResponse.data.series.at(-1).month, '2026-12');
    assert.equal(yearResponse.data.series.at(-1).receita, 500000);
  } finally {
    t.mock.timers.reset();
    db.run("DELETE FROM finances WHERE description IN ('Regressão novembro', 'Regressão dezembro', 'Regressão virada de ano', 'Regressão janeiro')");
  }
});
