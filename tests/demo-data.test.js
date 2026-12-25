'use strict';
/* Isolamento e remoção SEGURA dos dados de demonstração:
   - seed marca is_demo=1 em todos os módulos;
   - inventário admin lista contagens e usuários demo;
   - remoção é transacional, apaga só is_demo=1, preserva o admin real e
     o histórico de auditoria;
   - SEED_DEMO=true é bloqueado em produção (fail fast) com opt-in explícito. */

process.env.NODE_ENV = 'test';
process.env.DB_PATH = require('path').join(require('os').tmpdir(), `rbos-demo-${process.pid}.db`);
process.env.SESSION_SECRET = 'test-secret';
process.env.SEED_USER_PASSWORD = 'rockford2026';
process.env.SEED_DEMO = 'true';
process.env.JOAO_PASSWORD = 'rockford2026';
delete process.env.SMTP_HOST; delete process.env.SMTP_USER; delete process.env.SMTP_PASS;
delete process.env.BREVO_API_KEY; delete process.env.EMAIL_FROM;

const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('node:child_process');
const { start } = require('../server');
const db = require('../src/db');

let base = '';
let cookie = '';
let csrfToken = '';
let server;

async function req(method, path, body) {
  const headers = { 'Content-Type': 'application/json' };
  if (cookie) headers.Cookie = cookie;
  if (cookie && csrfToken && !['GET', 'HEAD', 'OPTIONS'].includes(method)) headers['X-CSRF-Token'] = csrfToken;
  const res = await fetch(base + path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  const setCookie = res.headers.get('set-cookie');
  if (setCookie) cookie = setCookie.split(';')[0];
  const data = await res.json().catch(() => null);
  if (data && data.csrfToken) csrfToken = data.csrfToken;
  return { status: res.status, data };
}

before(async () => {
  fs.rmSync(process.env.DB_PATH, { force: true });
  ({ server } = await start(0));
  base = `http://localhost:${server.address().port}`;
  const login = await req('POST', '/api/auth/login', { email: 'joaoovpeixoto@gmail.com', password: 'rockford2026' });
  assert.equal(login.status, 200, 'admin entra com JOAO_PASSWORD');
});

after(async () => {
  server.close();
  db.close();
  fs.rmSync(process.env.DB_PATH, { force: true });
});

describe('marcação is_demo no seed', () => {
  test('todos os registros de demonstração nascem is_demo=1', async () => {
    const counts = await req('GET', '/api/admin/demo-data');
    assert.equal(counts.status, 200);
    const byTable = Object.fromEntries(counts.data.tables.map((t) => [t.table, t.demo_rows]));
    assert.equal(byTable.clients, 10);
    assert.equal(byTable.leads, 15);
    assert.equal(byTable.projects, 5);
    assert.equal(byTable.tasks, 20);
    assert.equal(byTable.finances, 10);
    assert.equal(byTable.proposals, 5);
    assert.equal(counts.data.users.length, 3, 'ana, carlos e beatriz são demo');
    // Nenhum registro real misturado: total da tabela == demo_rows
    const clients = await req('GET', '/api/clients');
    assert.equal(clients.data.length, 10);
  });

  test('leads demo têm responsável e os parados aparecem nos alertas', async () => {
    const leads = await req('GET', '/api/leads');
    assert.ok(leads.data.every((l) => l.responsible_id), 'todos os leads demo têm responsável');
    const alerts = await req('GET', '/api/pipeline/alerts');
    assert.ok(alerts.data.items.length >= 3, 'parados visíveis no primeiro dia');
    const lost = leads.data.find((l) => l.stage === 'perdido');
    assert.ok(lost && lost.loss_reason, 'lead perdido demo tem motivo');
  });

  test('registro real criado depois NÃO é tocado pela remoção', async () => {
    const real = await req('POST', '/api/leads', { name: 'Real', company: 'Cliente Real Ltda' });
    assert.equal(real.status, 201);
    const clients = await req('GET', '/api/clients');
    void clients;
  });
});

describe('remoção segura (transacional, admin)', () => {
  test('remove só is_demo=1 + eventos vinculados; preserva real, admin e auditoria', async () => {
    const auditBefore = (await req('GET', '/api/audit?limit=1')).data.total;
    // Evento REAL do usuário vinculado a um lead demo deve SOBREVIVER
    // (apenas desvinculado) — a limpeza nunca apaga dados reais.
    const leads = await req('GET', '/api/leads');
    const demoLead = leads.data.find((l) => l.company !== 'Cliente Real Ltda');
    const ev = await req('POST', '/api/calendar/events', {
      title: 'Reunião com lead demo', start_at: '2027-10-01T09:00', end_at: '2027-10-01T10:00',
      category: 'comercial', lead_id: demoLead.id,
    });
    assert.equal(ev.status, 201);

    const remove = await req('POST', '/api/admin/demo-data/remove', {});
    assert.equal(remove.status, 200);
    assert.equal(remove.data.removed.leads, 15);
    assert.equal(remove.data.removed.clients, 10);
    assert.ok(remove.data.removed.calendar_events >= 2, 'eventos DE DEMONSTRAÇÃO do seed vão junto');
    assert.ok(remove.data.removed.unlinked_calendar_events >= 1, 'eventos reais vinculados foram desvinculados');

    const after = await req('GET', '/api/admin/demo-data');
    assert.ok(after.data.tables.every((t) => t.demo_rows === 0), 'nada de demo sobra');
    assert.equal(after.data.users.length, 0, 'usuários demo removidos');

    const users = await req('GET', '/api/users/admin');
    assert.equal(users.data.length, 1, 'só o administrador real fica');
    assert.equal(users.data[0].email, 'joaoovpeixoto@gmail.com');

    const leadsAfter = await req('GET', '/api/leads');
    assert.equal(leadsAfter.data.length, 1);
    assert.equal(leadsAfter.data[0].company, 'Cliente Real Ltda');

    // O evento REAL sobrevive, sem vínculo para dados demo.
    const survivor = await req('GET', '/api/calendar/events/' + ev.data.id);
    assert.equal(survivor.status, 200, 'evento real NÃO é apagado pela limpeza');
    assert.equal(survivor.data.is_demo, false);
    assert.equal(survivor.data.lead_id, null, 'vínculo para lead demo removido');
    // Eventos de demonstração do seed foram apagados.
    const seedDemoEvent = db.get('SELECT COUNT(*) AS n FROM calendar_events WHERE is_demo = 1');
    assert.equal(seedDemoEvent.n, 0);

    const auditAfter = (await req('GET', '/api/audit?limit=1')).data.total;
    assert.ok(auditAfter >= auditBefore, 'histórico de auditoria preservado (imutável)');
    const demoLog = await req('GET', '/api/audit?action=demo_removed&limit=5');
    assert.equal(demoLog.data.items.length, 1, 'a remoção em si é auditada');
    assert.equal(demoLog.data.items[0].module, 'settings');
  });

  test('segunda remoção sem dados demo é 409 (nada a fazer)', async () => {
    const remove = await req('POST', '/api/admin/demo-data/remove', {});
    assert.equal(remove.status, 409);
  });
});

describe('SEED_DEMO bloqueado em produção (processos filhos)', () => {
  const script = `
    const { start } = require('./server');
    start().then(({ server }) => {
      server.close();
      console.log('STARTED_OK');
      process.exit(0);
    }).catch((err) => {
      console.error('GUARD_FAIL: ' + err.message);
      process.exit(1);
    });
  `;
  const childEnv = (extra) => ({
    ...process.env,
    NODE_ENV: 'production',
    PORT: '0',
    DB_PATH: path.join(os.tmpdir(), `rbos-guard-${process.pid}-${Math.random().toString(36).slice(2)}.db`),
    SESSION_SECRET: 'secreto-forte-suficiente-producao',
    APP_BASE_URL: 'https://demo.rockford.example.com',
    JOAO_PASSWORD: 'senha-inicial-forte-123',
    SEED_DEMO: 'true',
    ...extra,
  });

  test('SEED_DEMO=true em produção falha fast sem criar contas padrão', () => {
    const result = spawnSync(process.execPath, ['-e', script], { cwd: path.join(__dirname, '..'), env: childEnv({}), encoding: 'utf8', timeout: 30000 });
    assert.notEqual(result.status, 0, 'deve falhar');
    assert.ok(/SEED_DEMO/.test(result.stderr), `mensagem clara sobre SEED_DEMO: ${result.stderr.slice(0, 300)}`);
  });

  test('opt-in ALLOW_DEMO_IN_PRODUCTION=true exige senha forte de operadores', () => {
    const weak = spawnSync(process.execPath, ['-e', script], {
      cwd: path.join(__dirname, '..'),
      env: childEnv({ ALLOW_DEMO_IN_PRODUCTION: 'true', SEED_USER_PASSWORD: 'rockford2026' }),
      encoding: 'utf8', timeout: 30000,
    });
    assert.notEqual(weak.status, 0, 'senha padrão continua bloqueada mesmo com opt-in');
    assert.ok(/SEED_USER_PASSWORD/.test(weak.stderr));

    const strong = spawnSync(process.execPath, ['-e', script], {
      cwd: path.join(__dirname, '..'),
      env: childEnv({ ALLOW_DEMO_IN_PRODUCTION: 'true', SEED_USER_PASSWORD: 'demo-forte-12345678' }),
      encoding: 'utf8', timeout: 60000,
    });
    assert.equal(strong.status, 0, `opt-in com senha forte inicia: ${strong.stderr.slice(0, 300)}`);
    assert.ok(strong.stdout.includes('STARTED_OK'));
  });

  test('produção SEM SEED_DEMO inicia normalmente (guard não incomoda)', () => {
    const result = spawnSync(process.execPath, ['-e', script], {
      cwd: path.join(__dirname, '..'),
      env: childEnv({ SEED_DEMO: 'false' }),
      encoding: 'utf8', timeout: 60000,
    });
    assert.equal(result.status, 0);
    assert.ok(result.stdout.includes('STARTED_OK'));
  });
});
