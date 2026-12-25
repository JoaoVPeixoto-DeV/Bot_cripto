'use strict';
/* Testes automatizados (node:test, sem dependências externas).
   Sobem o servidor numa porta efêmera com banco temporário (DB_PATH),
   fazem login de verdade e exercitam: auth, CRUD, busca, filtros,
   relacionamentos, cálculos do dashboard, reset de senha e persistência
   (reabre o arquivo do banco e confere os dados). Rode com: npm test */

/* Testes de API do Rockford Business OS.
 * Uso: npm test — sobe o servidor em porta efêmera com banco temporário. */
process.env.NODE_ENV = 'test';
process.env.DB_PATH = require('path').join(require('os').tmpdir(), `rbos-test-${process.pid}.db`);
process.env.SESSION_SECRET = 'test-secret';
process.env.SEED_USER_PASSWORD = 'rockford2026';
// Suíte principal usa os dados de demonstração; o banco limpo é validado
// separadamente em tests/clean-seed.test.js (processo filho).
process.env.SEED_DEMO = 'true';
process.env.JOAO_PASSWORD = 'rockford2026';
delete process.env.SMTP_HOST; delete process.env.SMTP_USER; delete process.env.SMTP_PASS;
delete process.env.BREVO_API_KEY; delete process.env.EMAIL_FROM;

const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const { start } = require('../server');
const db = require('../src/db');

let base = '';
let cookie = '';
let csrfToken = '';
let server;

async function req(method, path, body, useCookie = true) {
  const headers = { 'Content-Type': 'application/json' };
  if (useCookie && cookie) headers.Cookie = cookie;
  if (useCookie && cookie && csrfToken && !['GET', 'HEAD', 'OPTIONS'].includes(method)) {
    headers['X-CSRF-Token'] = csrfToken;
  }
  const res = await fetch(base + path, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const setCookie = res.headers.get('set-cookie');
  if (setCookie) cookie = setCookie.split(';')[0];
  const data = await res.json().catch(() => null);
  if (data && data.csrfToken) csrfToken = data.csrfToken;
  return { status: res.status, data };
}

/** Login isolado (não altera a sessão global): usado nos testes de papéis. */
async function loginAs(email, password) {
  const res = await fetch(base + '/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const data = await res.json().catch(() => null);
  const setCookie = res.headers.get('set-cookie');
  return {
    status: res.status,
    data,
    cookie: setCookie ? setCookie.split(';')[0] : '',
    csrfToken: (data && data.csrfToken) || '',
  };
}

/** Requisição com uma sessão explícita { cookie, csrfToken }. */
async function reqAs(method, path, body, session) {
  const headers = { 'Content-Type': 'application/json' };
  if (session && session.cookie) headers.Cookie = session.cookie;
  if (session && session.cookie && session.csrfToken && !['GET', 'HEAD', 'OPTIONS'].includes(method)) {
    headers['X-CSRF-Token'] = session.csrfToken;
  }
  const res = await fetch(base + path, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const setCookie = res.headers.get('set-cookie');
  if (setCookie && session) session.cookie = setCookie.split(';')[0];
  const data = await res.json().catch(() => null);
  if (data && data.csrfToken && session) session.csrfToken = data.csrfToken;
  return { status: res.status, data };
}

before(async () => {
  fs.rmSync(process.env.DB_PATH, { force: true });
  ({ server } = await start(0));
  base = `http://localhost:${server.address().port}`;
  const login = await req('POST', '/api/auth/login',
    { email: 'ana@rockford.dev', password: 'rockford2026' }, false);
  assert.equal(login.status, 200);
  assert.ok(cookie, 'sessão deve gerar cookie');
});

after(async () => {
  server.close();
  db.close();
  fs.rmSync(process.env.DB_PATH, { force: true });
});

describe('autenticação', () => {
  test('senha errada retorna 401', async () => {
    const r = await req('POST', '/api/auth/login', { email: 'ana@rockford.dev', password: 'errada' }, false);
    assert.equal(r.status, 401);
  });
  test('rota protegida sem sessão retorna 401', async () => {
    const r = await req('GET', '/api/clients', undefined, false);
    assert.equal(r.status, 401);
  });
  test('seed criou 4 usuários (equipe + João)', async () => {
    const r = await req('GET', '/api/users');
    assert.equal(r.data.length, 4);
  });
});

describe('clientes', () => {
  let id;
  test('seed tem 10 clientes', async () => {
    assert.equal((await req('GET', '/api/clients')).data.length, 10);
  });
  test('cadastro válido retorna 201', async () => {
    const r = await req('POST', '/api/clients', { name: 'Teste', company: 'Empresa Teste', email: 't@teste.com', city: 'Itu/SP' });
    assert.equal(r.status, 201);
    id = r.data.id;
  });
  test('cadastro inválido retorna 422 com campos', async () => {
    const r = await req('POST', '/api/clients', { name: '' });
    assert.equal(r.status, 422);
    assert.ok(r.data.fields.name);
  });
  test('busca por empresa', async () => {
    const r = await req('GET', '/api/clients?q=Empresa%20Teste');
    assert.equal(r.data.length, 1);
  });
  test('busca com curingas/SQL não vaza a base inteira', async () => {
    const r = await req('GET', '/api/clients?q=%25%20OR%201%3D1');
    assert.equal(r.status, 200);
    assert.equal(r.data.length, 0);
  });
  test('filtro por status', async () => {
    const r = await req('GET', '/api/clients?status=ativo');
    assert.ok(r.data.every((c) => c.status === 'ativo'));
  });
  test('edição persiste', async () => {
    const r = await req('PUT', `/api/clients/${id}`, { name: 'Teste Editado', company: 'Empresa Teste', status: 'inativo' });
    assert.equal(r.data.name, 'Teste Editado');
    assert.equal(r.data.status, 'inativo');
  });
  test('cliente com projeto não pode ser excluído (409)', async () => {
    const all = (await req('GET', '/api/clients')).data;
    const withProject = all.find((c) => c.company === 'Hotel Vale Verde');
    const r = await req('DELETE', `/api/clients/${withProject.id}`);
    assert.equal(r.status, 409);
  });
  test('exclusão de cliente livre', async () => {
    const r = await req('DELETE', `/api/clients/${id}`);
    assert.equal(r.status, 204);
  });
});

describe('leads / pipeline', () => {
  test('seed tem 15 leads', async () => {
    assert.equal((await req('GET', '/api/leads')).data.length, 15);
  });
  test('mover etapa via PATCH', async () => {
    const leads = (await req('GET', '/api/leads?stage=novo')).data;
    const r = await req('PATCH', `/api/leads/${leads[0].id}/stage`, { stage: 'contato' });
    assert.equal(r.data.stage, 'contato');
  });
  test('etapa inválida retorna 422', async () => {
    const r = await req('PATCH', '/api/leads/1/stage', { stage: 'inexistente' });
    assert.equal(r.status, 422);
  });
  test('score fora do intervalo retorna 422', async () => {
    const r = await req('POST', '/api/leads', { name: 'X', company: 'Y', score: 150 });
    assert.equal(r.status, 422);
  });
});

describe('projetos e tarefas', () => {
  test('seed tem 5 projetos e 20 tarefas', async () => {
    assert.equal((await req('GET', '/api/projects')).data.length, 5);
    assert.equal((await req('GET', '/api/tasks')).data.length, 20);
  });
  test('criar projeto com cliente inexistente retorna 422', async () => {
    const r = await req('POST', '/api/projects', { name: 'X', client_id: 99999, value_cents: 1000 });
    assert.equal(r.status, 422);
  });
  test('alternar tarefa muda o status', async () => {
    const tasks = (await req('GET', '/api/tasks?status=pendente')).data;
    const before = tasks[0].status;
    const r = await req('PATCH', `/api/tasks/${tasks[0].id}/toggle`);
    assert.notEqual(r.data.status, before);
  });
  test('detalhe do projeto inclui tarefas e financeiro', async () => {
    const projects = (await req('GET', '/api/projects')).data;
    const detail = await req('GET', `/api/projects/${projects[0].id}`);
    assert.ok(Array.isArray(detail.data.tasks));
    assert.ok(Array.isArray(detail.data.finances));
  });
});

describe('financeiro e cálculos', () => {
  test('dashboard: faturamento e pendências batem com o seed', async () => {
    const d = (await req('GET', '/api/dashboard/summary')).data;
    assert.equal(d.monthlyRevenue, 2065000); // 1.200.000 + 420.000 + 445.000 (dez/2026)
    assert.equal(d.pendingRevenue, 1200000); // 875.000 + 325.000
    assert.equal(d.activeClients, 9);
    assert.equal(d.activeProjects, 4);
    assert.equal(d.conversionRate, 6.7); // 1 de 15 leads
    assert.equal(d.series.length, 6);
  });
  test('status inválido para receita retorna 422', async () => {
    const r = await req('POST', '/api/finances', {
      type: 'receita', category: 'desenvolvimento', description: 'Teste', amount_cents: 1000, status: 'pago',
    });
    assert.equal(r.status, 422);
  });
  test('valor negativo retorna 422', async () => {
    const r = await req('POST', '/api/finances', {
      type: 'despesa', category: 'outros', description: 'Teste', amount_cents: 0,
    });
    assert.equal(r.status, 422);
  });
});

describe('propostas', () => {
  test('seed tem 5 propostas', async () => {
    assert.equal((await req('GET', '/api/proposals')).data.length, 5);
  });
  test('criar proposta com cliente válido', async () => {
    const clients = (await req('GET', '/api/clients')).data;
    const r = await req('POST', '/api/proposals', {
      client_id: clients[0].id, title: 'Teste', service: 'desenvolvimento', value_cents: 500000,
    });
    assert.equal(r.status, 201);
    assert.equal(r.data.status, 'rascunho');
  });
});

describe('administração de usuários (RBAC)', () => {
  test('João é o administrador e a lista de admin não expõe hash', async () => {
    const joao = await loginAs('joaoovpeixoto@gmail.com', 'rockford2026');
    assert.equal(joao.status, 200);
    assert.equal(joao.data.user.role, 'admin');
    const list = await reqAs('GET', '/api/users/admin', undefined, joao);
    assert.equal(list.status, 200);
    assert.equal(list.data.length, 4);
    assert.ok(list.data.every((u) => !('password_hash' in u)));
    assert.ok(list.data.find((u) => u.email === 'ana@rockford.dev').role === 'operador');
  });

  test('funcionário não acessa a área de admin', async () => {
    const bia = await loginAs('beatriz@rockford.dev', 'rockford2026');
    assert.equal(bia.status, 200);
    assert.equal((await reqAs('GET', '/api/users/admin', undefined, bia)).status, 403);
    assert.equal((await reqAs('POST', '/api/users',
      { name: 'Inválido', email: 'invalido@rockford.dev', password: 'senhaSegura123', role: 'operador' }, bia)).status, 403);
    assert.equal((await reqAs('GET', '/api/users/admin', undefined, { cookie: '', csrfToken: '' })).status, 401);
  });

  test('requisição mutável sem CSRF retorna 403', async () => {
    const bia = await loginAs('beatriz@rockford.dev', 'rockford2026');
    const semToken = await reqAs('POST', '/api/clients',
      { name: 'Sem Token', company: 'Sem Token' }, { cookie: bia.cookie, csrfToken: '' });
    assert.equal(semToken.status, 403);
  });

  test('admin cria, edita e reativa funcionário; duplicado e papel inválido falham', async () => {
    const joao = await loginAs('joaoovpeixoto@gmail.com', 'rockford2026');
    const created = await reqAs('POST', '/api/users',
      { name: 'Funcionário Teste', email: 'func.teste@rockford.dev', password: 'senhaSegura123', role: 'operador' }, joao);
    assert.equal(created.status, 201);
    assert.equal(created.data.active, true);
    assert.ok(!('password_hash' in created.data));
    const id = created.data.id;

    assert.equal((await reqAs('POST', '/api/users',
      { name: 'Duplicado', email: 'func.teste@rockford.dev', password: 'senhaSegura123', role: 'operador' }, joao)).status, 409);
    assert.equal((await reqAs('POST', '/api/users',
      { name: 'Papel ruim', email: 'papel.ruim@rockford.dev', password: 'senhaSegura123', role: 'super' }, joao)).status, 422);
    assert.equal((await reqAs('POST', '/api/users',
      { name: 'Senha fraca', email: 'senha.fraca@rockford.dev', password: '1234567', role: 'operador' }, joao)).status, 422);

    const edited = await reqAs('PUT', `/api/users/${id}`,
      { name: 'Funcionário Editado', email: 'func.teste@rockford.dev', role: 'operador', active: false }, joao);
    assert.equal(edited.status, 200);
    assert.equal(edited.data.active, false);

    // Desativado não consegue mais entrar.
    assert.equal((await loginAs('func.teste@rockford.dev', 'senhaSegura123')).status, 401);

    // Admin redefine a senha e reativa o acesso.
    assert.equal((await reqAs('POST', `/api/users/${id}/reset-password`, { password: 'novaSenhaFuncionario123' }, joao)).status, 200);
    const reactivated = await reqAs('PUT', `/api/users/${id}`,
      { name: 'Funcionário Editado', email: 'func.teste@rockford.dev', role: 'operador', active: true }, joao);
    assert.equal(reactivated.status, 200);
    assert.equal((await loginAs('func.teste@rockford.dev', 'novaSenhaFuncionario123')).status, 200);

    // Admin remove o usuário criado (sem vínculos) e ele some da lista.
    assert.equal((await reqAs('DELETE', `/api/users/${id}`, undefined, joao)).status, 204);
    const after = await reqAs('GET', '/api/users/admin', undefined, joao);
    assert.equal(after.data.length, 4);
  });

  test('admin não se exclui nem se despromove (último administrador)', async () => {
    const joao = await loginAs('joaoovpeixoto@gmail.com', 'rockford2026');
    assert.equal((await reqAs('DELETE', `/api/users/${joao.data.user.id}`, undefined, joao)).status, 409);
    assert.equal((await reqAs('PUT', `/api/users/${joao.data.user.id}`,
      { name: 'João Peixoto', email: 'joaoovpeixoto@gmail.com', role: 'operador', active: true }, joao)).status, 409);
  });
});

describe('cadastro do João e redefinição de senha', () => {
  test('usuário joaoovpeixoto@gmail.com existe e entra com a senha padrão', async () => {
    const r = await req('POST', '/api/auth/login',
      { email: 'joaoovpeixoto@gmail.com', password: 'rockford2026' }, false);
    assert.equal(r.status, 200);
    assert.equal(r.data.user.email, 'joaoovpeixoto@gmail.com');
  });

  test('forgot-password é genérico para e-mail inexistente (sem enumeração)', async () => {
    const r = await req('POST', '/api/auth/forgot-password', { email: 'ninguem@exemplo.com' }, false);
    assert.equal(r.status, 200);
    assert.ok(!r.data.resetUrl);
  });

  test('fluxo completo: gerar token → reset → login com nova senha', async () => {
    const forgot = await req('POST', '/api/auth/forgot-password', { email: 'carlos@rockford.dev' }, false);
    assert.equal(forgot.status, 200);
    assert.ok(forgot.data.resetUrl, 'dev/teste deve devolver o link de reset');
    const token = new URL(forgot.data.resetUrl, 'http://x').searchParams.get('token');
    const reset = await req('POST', '/api/auth/reset-password', { token, password: 'novaSenha123' }, false);
    assert.equal(reset.status, 200);
    // Token de uso único: segunda tentativa deve falhar.
    const again = await req('POST', '/api/auth/reset-password', { token, password: 'outraSenha123' }, false);
    assert.equal(again.status, 400);
    // Login com a nova senha funciona.
    const login = await req('POST', '/api/auth/login', { email: 'carlos@rockford.dev', password: 'novaSenha123' }, false);
    assert.equal(login.status, 200);
  });

  test('forgot-password funciona mesmo com sessão ativa (sem header CSRF)', async () => {
    // Regressão: a tela de login não tem token CSRF; se a pessoa ainda tem
    // cookie de sessão, o POST não pode cair no 403 de CSRF.
    const joao = await loginAs('joaoovpeixoto@gmail.com', 'rockford2026');
    assert.equal(joao.status, 200);
    const res = await fetch(base + '/api/auth/forgot-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: joao.cookie },
      body: JSON.stringify({ email: 'joaoovpeixoto@gmail.com' }),
    });
    assert.equal(res.status, 200);
    // E o CSRF continua valendo para endpoints protegidos com sessão ativa.
    const protectedRes = await fetch(base + '/api/clients', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: joao.cookie },
      body: JSON.stringify({ name: 'Sem CSRF', company: 'X', email: 'x@x.com' }),
    });
    assert.equal(protectedRes.status, 403);
  });

  test('change-password exige senha atual correta', async () => {
    const bad = await req('POST', '/api/auth/change-password', { currentPassword: 'errada', newPassword: 'senhaNova456' });
    assert.equal(bad.status, 401);
    // A sessão atual é a do Carlos (login do teste anterior), cuja senha é 'novaSenha123'.
    const ok = await req('POST', '/api/auth/change-password', { currentPassword: 'novaSenha123', newPassword: 'senhaNova456' });
    assert.equal(ok.status, 200);
  });
});

describe('e-mail de redefinição (mailer)', () => {
  test('sem SMTP configurado, o envio falha sem lançar erro', async () => {
    const mailer = require('../src/mailer');
    assert.equal(mailer.isMailConfigured(), false);
    assert.equal(await mailer.sendPasswordResetEmail({
      to: 'alguem@exemplo.com', name: 'Alguém', resetUrl: 'http://localhost/login.html?token=x',
    }), false);
  });
});

describe('e-mail via API HTTPS (Brevo)', () => {
  test('envia pelo endpoint do Brevo quando BREVO_API_KEY está definida', async () => {
    const mailer = require('../src/mailer');
    const calls = [];
    const originalFetch = global.fetch;
    global.fetch = async (url, opts) => {
      calls.push({ url, opts });
      return { ok: true, text: async () => '{}' };
    };
    process.env.BREVO_API_KEY = 'xkeysib-teste';
    process.env.EMAIL_FROM = 'joaoovpeixoto@gmail.com';
    try {
      assert.equal(mailer.isMailConfigured(), true);
      const ok = await mailer.sendPasswordResetEmail({
        to: 'func@exemplo.com', name: 'Funcionário', resetUrl: 'https://rockford-os.onrender.com/login.html?token=abc',
      });
      assert.equal(ok, true);
      assert.equal(calls.length, 1);
      assert.equal(calls[0].url, 'https://api.brevo.com/v3/smtp/email');
      assert.equal(calls[0].opts.headers['api-key'], 'xkeysib-teste');
      const body = JSON.parse(calls[0].opts.body);
      assert.equal(body.sender.email, 'joaoovpeixoto@gmail.com');
      assert.equal(body.to[0].email, 'func@exemplo.com');
      assert.ok(body.htmlContent.includes('token=abc'));
    } finally {
      global.fetch = originalFetch;
      delete process.env.BREVO_API_KEY;
      delete process.env.EMAIL_FROM;
    }
    assert.equal(mailer.isMailConfigured(), false);
  });

  test('resposta de erro do Brevo (401) retorna false sem lançar', async () => {
    const mailer = require('../src/mailer');
    const originalFetch = global.fetch;
    global.fetch = async () => ({ ok: false, status: 401, text: async () => '{"message":"Unauthorized"}' });
    process.env.BREVO_API_KEY = 'xkeysib-invalida';
    process.env.EMAIL_FROM = 'joaoovpeixoto@gmail.com';
    try {
      assert.equal(await mailer.sendPasswordResetEmail({
        to: 'alguem@exemplo.com', resetUrl: 'https://x/login.html?token=abc',
      }), false);
    } finally {
      global.fetch = originalFetch;
      delete process.env.BREVO_API_KEY;
      delete process.env.EMAIL_FROM;
    }
  });
});

describe('persistência', () => {
  test('dados sobrevivem à reinicialização do banco', async () => {
    db.close();
    await db.init();
    const n = db.get('SELECT COUNT(*) AS n FROM clients').n;
    assert.equal(n, 10); // 10 do seed + 1 criado − 1 excluído
  });
});
