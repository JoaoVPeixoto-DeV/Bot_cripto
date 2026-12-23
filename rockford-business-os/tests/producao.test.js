'use strict';
/* Testes de configuração e produção: sobem o servidor em outro processo para
   variar o ambiente. Cobrem o carregamento do .env, a recusa de segredos de
   exemplo, o cookie seguro atrás de proxy HTTPS e o rate limit por visitante. */

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { spawn, execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SAFE = {
  NODE_ENV: 'production', SESSION_SECRET: 'segredo-proprio-de-teste',
  SEED_USER_PASSWORD: 'senhaPropria1', JOAO_PASSWORD: 'senhaPropria2',
};
const STRIP = ['PORT', 'DB_PATH', 'SESSION_SECRET', 'SEED_USER_PASSWORD', 'JOAO_PASSWORD',
  'NODE_ENV', 'TRUST_PROXY', 'CLIENT_IP_HEADER'];

function cleanEnv(extra) {
  const env = { ...process.env, ...extra };
  for (const key of STRIP) if (!(key in extra)) delete env[key];
  return env;
}

/** Sobe o servidor numa porta efêmera; resolve com { base } ou { exitCode, output }. */
function boot(t, extra) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rbos-prod-'));
  const code = "require('./server').start(0).then(({ server }) => console.log('PORTA=' + server.address().port))"
    + '.catch((err) => { console.error(err.message); process.exit(1); })';
  // Vazias em vez de ausentes: assim um .env local não preenche os valores.
  const blank = Object.fromEntries(STRIP.map((key) => [key, '']));
  const child = spawn(process.execPath, ['-e', code], {
    cwd: ROOT, env: cleanEnv({ ...blank, DB_PATH: path.join(dir, 'teste.db'), ...extra }),
  });
  t.after(async () => {
    if (child.exitCode === null) {
      child.kill();
      await new Promise((resolve) => child.once('exit', resolve));
    }
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return new Promise((resolve) => {
    let output = '';
    const onData = (chunk) => {
      output += chunk;
      const port = output.match(/PORTA=(\d+)/);
      if (port) resolve({ base: `http://localhost:${port[1]}` });
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('close', (exitCode) => resolve({ exitCode, output }));
  });
}

function login(base, password, headers = {}) {
  return fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ email: 'joaoovpeixoto@gmail.com', password }),
  });
}

describe('configuração', () => {
  test('.env da raiz é carregado e o ambiente tem prioridade', (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rbos-env-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    fs.mkdirSync(path.join(dir, 'src'));
    fs.copyFileSync(path.join(ROOT, 'src', 'config.js'), path.join(dir, 'src', 'config.js'));
    fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(dir, 'node_modules'), 'junction');
    fs.writeFileSync(path.join(dir, '.env'), 'PORT=4567\nJOAO_PASSWORD=doArquivo123\nDB_PATH=./data/x.db\n');
    const out = execFileSync(process.execPath,
      ['-e', "const c = require('./src/config'); console.log(JSON.stringify([c.port, c.joaoPassword, c.dbPath]))"],
      { cwd: dir, env: cleanEnv({ PORT: '9999' }), encoding: 'utf8' });
    assert.deepEqual(JSON.parse(out), [9999, 'doArquivo123', path.join(fs.realpathSync(dir), 'data', 'x.db')]);
  });
});

describe('produção', () => {
  test('recusa iniciar sem segredo próprio ou com senha de exemplo', async (t) => {
    const noSecret = await boot(t, { ...SAFE, SESSION_SECRET: '' });
    assert.equal(noSecret.exitCode, 1);
    assert.match(noSecret.output, /SESSION_SECRET/);
    const weak = await boot(t, { ...SAFE, JOAO_PASSWORD: 'rockford2026' });
    assert.equal(weak.exitCode, 1);
    assert.match(weak.output, /JOAO_PASSWORD/);
  });

  test('login atrás de proxy HTTPS entrega cookie seguro e a senha padrão não entra', async (t) => {
    const { base } = await boot(t, { ...SAFE, TRUST_PROXY: '1' });
    const ok = await login(base, SAFE.JOAO_PASSWORD, { 'X-Forwarded-Proto': 'https' });
    assert.equal(ok.status, 200);
    assert.match(ok.headers.get('set-cookie') || '', /Secure/);
    assert.equal((await login(base, 'rockford2026', { 'X-Forwarded-Proto': 'https' })).status, 401);
  });

  test('rate limit conta por visitante quando CLIENT_IP_HEADER está definido', async (t) => {
    const { base } = await boot(t, { ...SAFE, TRUST_PROXY: '1', CLIENT_IP_HEADER: 'cf-connecting-ip' });
    let last;
    for (let i = 0; i < 21; i++) last = await login(base, 'errada', { 'CF-Connecting-IP': '203.0.113.1' });
    assert.equal(last.status, 429);
    assert.equal((await login(base, 'errada', { 'CF-Connecting-IP': '203.0.113.2' })).status, 401);
  });
});
