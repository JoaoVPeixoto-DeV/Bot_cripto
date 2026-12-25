'use strict';
/* Etapa 2/3 — correções de contrato e robustez:
   pipeline 422 (sem 500), wrappers async de auth, audit.list defensivo e
   alias leads×pipeline, fluxo de perda (loss_reason), limpar vs. omitir
   next_contact_at, sair de perdido limpa o motivo, filtro de parados
   consistente, dashboard no feed real (sem 'recent'), reminder_local,
   supressão precisa de derivados, conflitos sem falsos positivos,
   auditoria de autenticação e permissão do endpoint admin. */

process.env.NODE_ENV = 'test';
process.env.DB_PATH = require('path').join(require('os').tmpdir(), `rbos-contract-${process.pid}.db`);
process.env.SESSION_SECRET = 'test-secret';
process.env.SEED_USER_PASSWORD = 'rockford2026';
process.env.SEED_DEMO = 'true';
process.env.JOAO_PASSWORD = 'rockford2026';
delete process.env.SMTP_HOST; delete process.env.SMTP_USER; delete process.env.SMTP_PASS;
delete process.env.BREVO_API_KEY; delete process.env.EMAIL_FROM;

const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const { start } = require('../server');
const db = require('../src/db');
const audit = require('../src/audit');
const { ValidationError } = require('../src/validation');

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
  return { status: res.status, data, headers: res.headers };
}

/** Sessão isolada (não mexe na global). */
async function loginAs(email, password) {
  const res = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) });
  const data = await res.json().catch(() => null);
  return { status: res.status, data, cookie: (res.headers.get('set-cookie') || '').split(';')[0], csrfToken: data && data.csrfToken };
}

async function reqAs(method, path, body, session) {
  const headers = { 'Content-Type': 'application/json', ...(session.cookie ? { Cookie: session.cookie } : {}) };
  if (session.cookie && session.csrfToken && !['GET', 'HEAD', 'OPTIONS'].includes(method)) headers['X-CSRF-Token'] = session.csrfToken;
  const res = await fetch(base + path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => null);
  if (data && data.csrfToken) session.csrfToken = data.csrfToken;
  return { status: res.status, data };
}

before(async () => {
  fs.rmSync(process.env.DB_PATH, { force: true });
  ({ server } = await start(0));
  base = `http://localhost:${server.address().port}`;
  const login = await req('POST', '/api/auth/login', { email: 'ana@rockford.dev', password: 'rockford2026' });
  assert.equal(login.status, 200);
});

after(async () => {
  server.close();
  db.close();
  fs.rmSync(process.env.DB_PATH, { force: true });
});

describe('pipeline: erro de filtro é 422, nunca 500', () => {
  for (const route of ['/api/pipeline/summary', '/api/pipeline/leads', '/api/pipeline/alerts']) {
    test(`GET ${route}?stage=banana → 422 com campos, sem stack`, async () => {
      const r = await req('GET', `${route}?stage=banana`);
      assert.equal(r.status, 422);
      assert.equal(r.data.error, 'Dados inválidos.');
      assert.ok(r.data.fields && r.data.fields.stage, 'erro identificado no campo stage');
      assert.equal(r.data.stack, undefined);
    });
  }
});

describe('healthcheck real', () => {
  test('GET /api/health responde 200 com banco vivo (público)', async () => {
    const res = await fetch(base + '/api/health');
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ok: true });
  });
});

describe('robustez assíncrona em auth.routes', () => {
  test('exceção assíncrona no login responde 500 JSON (não pendura a requisição)', async () => {
    // bcryptjs não lança com hash malformado (retorna false); para exercitar o
    // wrapper async simulamos uma falha real de infraestrutura no compare.
    const bcryptjs = require('bcryptjs');
    const original = bcryptjs.compare;
    bcryptjs.compare = async () => { throw new Error('falha simulada de infraestrutura'); };
    try {
      const res = await fetch(base + '/api/auth/login', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'ana@rockford.dev', password: 'rockford2026' }),
      });
      assert.equal(res.status, 500);
      const data = await res.json().catch(() => null);
      assert.equal(data.error, 'Erro interno do servidor.');
      assert.equal(data.stack, undefined);
    } finally {
      bcryptjs.compare = original;
    }
    // login volta a funcionar após restaurar o compare
    const ok = await loginAs('ana@rockford.dev', 'rockford2026');
    assert.equal(ok.status, 200);
  });

  test('audit.record exige identidade vinda da sessão (nunca do body)', () => {
    assert.throws(() => audit.record({}, 'login', 'auth', { id: 1, entity_type: 'auth', name: 'x' }),
      /Autoria do audit log indisponível/);
  });

  test('audit.list com datas inválidas lança ValidationError (não RangeError)', () => {
    assert.throws(() => audit.list({ from: 'banana' }), ValidationError);
    assert.throws(() => audit.list({ to: '13/13/2026' }), ValidationError);
    const ok = audit.list({ from: '2026-01-01', to: '2030-01-01', limit: 5 });
    assert.ok(Array.isArray(ok.items));
  });
});

describe('auditoria de autenticação e módulo canônico de leads', () => {
  test('login e logout são registrados com o autor da sessão', async () => {
    const session = await loginAs('carlos@rockford.dev', 'rockford2026');
    assert.equal(session.status, 200);
    await reqAs('GET', '/api/leads', undefined, session);
    await reqAs('POST', '/api/auth/logout', undefined, session);
    const log = await req('GET', '/api/audit?module=auth&limit=20');
    const actions = log.data.items.map((i) => i.action);
    assert.ok(actions.includes('login'), 'login auditado');
    assert.ok(actions.includes('logout'), 'logout auditado');
    const loginRow = log.data.items.find((i) => i.action === 'login');
    assert.equal(loginRow.actor_name, 'Carlos Mendes');
    assert.ok(!JSON.stringify(loginRow).includes('password'));
  });

  test('transições e conversão novas gravam module=leads; filtro canônico traz o histórico', async () => {
    const created = await req('POST', '/api/leads', { name: 'Canônico', company: 'Canônico Ltda', stage: 'novo' });
    const id = created.data.id;
    await req('PATCH', `/api/leads/${id}/stage`, { stage: 'contato' });
    await req('POST', `/api/leads/${id}/convert`, {});
    const log = await req('GET', '/api/audit?module=leads&limit=50');
    const mine = log.data.items.filter((i) => i.entity_type === 'lead' && i.entity_id === String(id));
    const actions = mine.map((i) => i.action);
    for (const action of ['created', 'stage_changed', 'converted']) assert.ok(actions.includes(action), `faltou ${action}`);
    assert.ok(mine.every((i) => i.module === 'leads'), 'escritas novas usam módulo canônico');
    const meta = await req('GET', '/api/audit/meta');
    assert.ok(meta.data.modules.some((m) => m.module === 'leads'));
    assert.ok(!meta.data.modules.some((m) => m.module === 'pipeline'), 'apelido não é oferecido quando canônico existe');
  });
});

describe('fluxo de perda (loss_reason)', () => {
  test('sem motivo → 409; com motivo → 200 e motivo visível depois', async () => {
    const created = await req('POST', '/api/leads', { name: 'Perda Fluxo', company: 'Perda Fluxo Ltda' });
    const id = created.data.id;
    const noReason = await req('PATCH', `/api/leads/${id}/stage`, { stage: 'perdido' });
    assert.equal(noReason.status, 409);
    const withReason = await req('PATCH', `/api/leads/${id}/stage`, { stage: 'perdido', loss_reason: 'Cliente adiou para 2028.' });
    assert.equal(withReason.status, 200);
    const detail = await req('GET', `/api/leads/${id}`);
    assert.equal(detail.data.loss_reason, 'Cliente adiou para 2028.');
  });

  test('sair de perdido limpa o motivo (PATCH e PUT)', async () => {
    const created = await req('POST', '/api/leads', { name: 'Perda Volta', company: 'Perda Volta Ltda' });
    const id = created.data.id;
    await req('PATCH', `/api/leads/${id}/stage`, { stage: 'perdido', loss_reason: 'Sem verba.' });
    const back = await req('PATCH', `/api/leads/${id}/stage`, { stage: 'novo' });
    assert.equal(back.status, 200);
    assert.equal(back.data.loss_reason, null, 'PATCH para novo limpa o motivo');
    // PUT: sair de perdido também limpa
    const created2 = await req('POST', '/api/leads', { name: 'Perda Volta 2', company: 'Perda Volta 2 Ltda' });
    const id2 = created2.data.id;
    await req('PATCH', `/api/leads/${id2}/stage`, { stage: 'perdido', loss_reason: 'Escolheu concorrente.' });
    const put = await req('PUT', `/api/leads/${id2}`, { name: 'Perda Volta 2', company: 'Perda Volta 2 Ltda', stage: 'contato' });
    assert.equal(put.status, 200);
    assert.equal(put.data.loss_reason, null, 'PUT saindo de perdido limpa o motivo');
    // Permanecer em perdido sem informar motivo preserva o atual
    const put2 = await req('PUT', `/api/leads/${id2}`, { name: 'Perda Volta 2', company: 'Perda Volta 2 Ltda', stage: 'contato' });
    await req('PATCH', `/api/leads/${id2}/stage`, { stage: 'perdido', loss_reason: 'Motivo novo.' });
    const put3 = await req('PUT', `/api/leads/${id2}`, { name: 'Perda Volta 2', company: 'Perda Volta 2 Ltda', stage: 'perdido' });
    assert.equal(put3.data.loss_reason, 'Motivo novo.');
    void put2;
  });
});

describe('next_contact_at: omitir mantém, null/"" limpa', () => {
  test('ciclo completo de edição sem deslocamento de fuso', async () => {
    const created = await req('POST', '/api/leads', { name: 'Fuso', company: 'Fuso Ltda', next_contact_at: '2027-06-01T10:00' });
    const id = created.data.id;
    assert.equal(created.data.next_contact_at, '2027-06-01T13:00:00.000Z', '10:00 local = 13:00 UTC');
    assert.equal(created.data.next_contact_local, '2027-06-01T10:00:00', 'API expõe horário local de São Paulo');
    // omitido → mantém
    const omit = await req('PUT', `/api/leads/${id}`, { name: 'Fuso', company: 'Fuso Ltda' });
    assert.equal(omit.data.next_contact_at, '2027-06-01T13:00:00.000Z');
    // salvar de novo SEM tocar no campo (front manda o mesmo local) → sem +3h
    const resave = await req('PUT', `/api/leads/${id}`, { name: 'Fuso', company: 'Fuso Ltda', next_contact_at: '2027-06-01T10:00' });
    assert.equal(resave.data.next_contact_at, '2027-06-01T13:00:00.000Z', 'sem deslocamento acumulado');
    // null → limpa
    const cleared = await req('PUT', `/api/leads/${id}`, { name: 'Fuso', company: 'Fuso Ltda', next_contact_at: null });
    assert.equal(cleared.data.next_contact_at, null);
    // "" → limpa também
    const refilled = await req('PUT', `/api/leads/${id}`, { name: 'Fuso', company: 'Fuso Ltda', next_contact_at: '2027-07-01T09:00' });
    const empty = await req('PUT', `/api/leads/${id}`, { name: 'Fuso', company: 'Fuso Ltda', next_contact_at: '' });
    assert.equal(empty.data.next_contact_at, null);
    void refilled;
  });
});

describe('filtro de leads parados consistente com os alertas', () => {
  test('atrasado entra; em dia não entra; seed demo já tem parados no dia 1', async () => {
    const late = await req('POST', '/api/leads', { name: 'Parado Vencido', company: 'Parado Vencido Ltda', next_contact_at: '2020-01-01T10:00' });
    const fresh = await req('POST', '/api/leads', { name: 'Em Dia', company: 'Em Dia Ltda', next_contact_at: '2030-01-01T10:00' });
    const filtered = await req('GET', '/api/pipeline/leads?stalled=true');
    assert.ok(filtered.data.some((l) => l.id === late.data.id));
    assert.ok(!filtered.data.some((l) => l.id === fresh.data.id));
    assert.ok(filtered.data.every((l) => l.is_stalled === true));
    const alerts = await req('GET', '/api/pipeline/alerts');
    assert.ok(alerts.data.items.length >= 3, 'seed demo nasce com leads parados');
    assert.ok(alerts.data.items.every((i) => /^proximo_contato_atrasado|sem_proximo_contato|sem_movimentacao$/.test(i.stalled_reason)), 'códigos ASCII');
  });
});

describe('dashboard usa o feed real de auditoria', () => {
  test('payload expõe activity/activityStats/tarefas por usuário e não tem "recent"', async () => {
    const r = await req('GET', '/api/dashboard/summary');
    assert.equal(r.status, 200);
    assert.ok(Array.isArray(r.data.activity) && r.data.activity.length >= 1);
    assert.ok(r.data.activityStats.today >= 1);
    assert.ok(Array.isArray(r.data.tasksCompletedByUser));
    assert.equal(typeof r.data.open_leads, 'number');
    assert.ok(Array.isArray(r.data.stalled_leads));
    assert.equal('recent' in r.data, false, 'histórico fabricado foi removido');
    assert.equal(r.data.timezone, 'America/Sao_Paulo');
  });
});

describe('calendário: reminder_local, supressão precisa e lembretes', () => {
  test('evento armazenado expõe reminder_local sem deslocamento', async () => {
    const ev = await req('POST', '/api/calendar/events', {
      title: 'Com lembrete', start_at: '2027-08-01T09:00', end_at: '2027-08-01T10:00',
      category: 'interno', reminder_at: '2027-08-01T08:30',
    });
    assert.equal(ev.status, 201);
    assert.equal(ev.data.reminder_local, '2027-08-01T08:30:00');
    const detail = await req('GET', `/api/calendar/events/${ev.data.id}`);
    assert.equal(detail.data.reminder_local, '2027-08-01T08:30:00');
    await req('DELETE', `/api/calendar/events/${ev.data.id}`);
  });

  test('GET /api/calendar/reminders lista lembretes configurados (aviso in-app)', async () => {
    const ev = await req('POST', '/api/calendar/events', {
      title: 'Lembrete próximo', start_at: '2027-08-02T09:00', end_at: '2027-08-02T10:00',
      category: 'interno', reminder_at: '2027-08-02T08:00',
    });
    // O lembrete é em 2027: fora da janela de 48h — só a estrutura é garantida.
    const r = await req('GET', '/api/calendar/reminders');
    assert.equal(r.status, 200);
    assert.ok(Array.isArray(r.data.items));
    assert.ok(/não|nunca|apenas/i.test(r.data.note), 'nota honesta sobre não-envio');
    await req('DELETE', `/api/calendar/events/${ev.data.id}`);
  });

  test('evento manual suprime derivado SOMENTE na mesma origem+dia (São Paulo)', async () => {
    const tasks = await req('GET', '/api/tasks');
    const task = tasks.data.find((t) => t.due_date && t.status === 'pendente');
    assert.ok(task, 'seed tem tarefa com prazo');
    const before = await req('GET', `/api/calendar`);
    assert.ok(before.data.events.some((e) => e.id === `task:${task.id}:due`), 'derivado existe antes');
    // manual no MESMO dia (São Paulo) → suprime o derivado daquele dia
    const sameDay = await req('POST', '/api/calendar/events', {
      title: `Compromisso da tarefa ${task.id}`, start_at: `${task.due_date}T09:00`, end_at: `${task.due_date}T10:00`,
      category: 'tarefa', task_id: task.id,
    });
    assert.equal(sameDay.status, 201);
    const during = await req('GET', '/api/calendar');
    assert.ok(!during.data.events.some((e) => e.id === `task:${task.id}:due`), 'derivado suprimido no mesmo dia');
    // manual em OUTRO dia (mesma origem) → derivado continua
    const otherDay = await req('POST', '/api/calendar/events', {
      title: `Reagendou ${task.id}`, start_at: '2027-09-15T09:00', end_at: '2027-09-15T10:00',
      category: 'tarefa', task_id: task.id,
    });
    const duringOther = await req('GET', '/api/calendar');
    assert.ok(!duringOther.data.events.some((e) => e.id === `task:${task.id}:due`), 'manual do mesmo dia ainda suprime, mesmo com manual em outro dia');
    // Excluir o manual do MESMO dia → derivado volta (o manual de outro dia não suprime).
    await req('DELETE', `/api/calendar/events/${sameDay.data.id}`);
    const after = await req('GET', '/api/calendar');
    assert.ok(after.data.events.some((e) => e.id === `task:${task.id}:due`), 'derivado de volta ao excluir o manual do dia');
    await req('DELETE', `/api/calendar/events/${otherDay.data.id}`);
    const restored = await req('GET', '/api/calendar');
    assert.ok(restored.data.events.some((e) => e.id === `task:${task.id}:due`), 'derivado permanece');
  });
});

describe('permissão do endpoint admin', () => {
  test('operador recebe 403 em /api/admin/demo-data', async () => {
    const r = await req('GET', '/api/admin/demo-data');
    assert.equal(r.status, 403);
  });
});
