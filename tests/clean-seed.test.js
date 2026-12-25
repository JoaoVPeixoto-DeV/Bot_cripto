'use strict';
/* Banco limpo (SEED_DEMO ausente/false): sobe o servidor como processo
   separado em NODE_ENV=production e confirma que NADA de demonstração
   existe — apenas o administrador joaoovpeixoto@gmail.com — e que o
   forgot-password não vaza o link quando o SMTP não está configurado.
   Rode junto com a suíte principal: npm test. */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const PORT = 3199;
const DB_PATH = path.join(os.tmpdir(), `rbos-clean-${process.pid}.db`);
const BASE = `http://localhost:${PORT}`;

async function waitForHealth() {
  for (let i = 0; i < 50; i++) {
    try {
      const r = await fetch(`${BASE}/api/health`);
      if (r.ok) return;
    } catch { /* servidor ainda subindo */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('Servidor não respondeu /api/health a tempo');
}

test('banco limpo: só o administrador inicial, sem exemplos', async () => {
  fs.rmSync(DB_PATH, { force: true });

  // Produção sem segredos não inicia nem cria o banco.
  const invalidDb = `${DB_PATH}-invalid`;
  const invalid = spawnSync(process.execPath, ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: {
      ...process.env,
      PORT: '0', DB_PATH: invalidDb, NODE_ENV: 'production',
      SESSION_SECRET: '', APP_BASE_URL: '', JOAO_PASSWORD: 'senhaJoaoSegura123',
      SEED_DEMO: 'false',
    },
    encoding: 'utf8',
  });
  assert.notEqual(invalid.status, 0);
  assert.match(invalid.stderr, /SESSION_SECRET/);
  assert.match(invalid.stderr, /APP_BASE_URL/);
  assert.equal(fs.existsSync(invalidDb), false);
  fs.rmSync(invalidDb, { force: true });

  const passwordDb = `${DB_PATH}-password`;
  const weakPassword = spawnSync(process.execPath, ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: {
      ...process.env,
      PORT: '0', DB_PATH: passwordDb, NODE_ENV: 'production',
      SESSION_SECRET: 'clean-test-secret', APP_BASE_URL: 'https://example.invalid',
      JOAO_PASSWORD: '', SEED_USER_PASSWORD: '', SEED_DEMO: 'false',
    },
    encoding: 'utf8',
  });
  assert.notEqual(weakPassword.status, 0);
  assert.match(weakPassword.stderr, /JOAO_PASSWORD/);
  fs.rmSync(passwordDb, { force: true });
  fs.rmSync(`${passwordDb}.tmp`, { force: true });

  const child = spawn('node', ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: {
      ...process.env,
      PORT: String(PORT),
      DB_PATH,
      NODE_ENV: 'production',
      SESSION_SECRET: 'clean-test-secret',
      JOAO_PASSWORD: 'senhaJoaoSegura123',
      APP_BASE_URL: 'https://example.invalid',
      SEED_DEMO: 'false',
      // Sem SMTP: o forgot-password não pode vazar o link em produção.
      SMTP_HOST: '', SMTP_USER: '', SMTP_PASS: '',
      BREVO_API_KEY: '', EMAIL_FROM: '',
    },
    stdio: 'ignore',
  });

  try {
    await waitForHealth();

    // Login do administrador funciona com JOAO_PASSWORD. Em produção o
    // cookie é Secure: simula o proxy HTTPS do deploy (X-Forwarded-Proto).
    const login = await fetch(`${BASE}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-Proto': 'https' },
      body: JSON.stringify({ email: 'joaoovpeixoto@gmail.com', password: 'senhaJoaoSegura123' }),
    });
    assert.equal(login.status, 200);
    const loginBody = await login.json();
    assert.equal(loginBody.user.role, 'admin');
    const cookie = login.headers.get('set-cookie').split(';')[0];

    const get = async (p) => {
      const r = await fetch(`${BASE}${p}`, { headers: { Cookie: cookie } });
      return { status: r.status, body: await r.json().catch(() => null) };
    };

    // Zero exemplos em todos os módulos (listas devolvem array puro).
    for (const p of ['/api/clients', '/api/leads', '/api/projects', '/api/tasks', '/api/finances', '/api/proposals']) {
      const r = await get(p);
      assert.equal(r.status, 200, p);
      assert.ok(Array.isArray(r.body), `${p} deve devolver array`);
      assert.equal(r.body.length, 0, `${p} deve estar vazio`);
    }
    assert.equal((await get('/api/dashboard/summary')).body.monthlyRevenue, 0);

    // Administração lista apenas o João.
    const users = await get('/api/users/admin');
    assert.equal(users.body.length, 1);
    assert.equal(users.body[0].email, 'joaoovpeixoto@gmail.com');

    // Produção sem SMTP: resposta genérica e nenhum resetUrl vazo.
    const forgot = await fetch(`${BASE}/api/auth/forgot-password`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'joaoovpeixoto@gmail.com' }),
    });
    assert.equal(forgot.status, 200);
    assert.ok(!(await forgot.json()).resetUrl, 'em produção o link nunca volta na resposta');
  } finally {
    child.kill('SIGKILL');
    fs.rmSync(DB_PATH, { force: true });
  }
});
