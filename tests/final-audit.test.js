'use strict';
/* Auditoria final — testes dos problemas corrigidos:
   A) is_demo do calendário é controlado EXCLUSIVAMENTE pelo backend
      (criação/edição com is_demo=true/false não alteram a classificação);
   D) conclusão de tarefas conta por TODOS os fluxos (PUT e toggle),
      reabertura separada, edições sem mudança de status não contam;
   E) snapshots do Audit Log (dados comerciais/financeiros/pessoais) só para
      administrador; operador vê metadados; dashboard segue funcionando;
   F) evento manual com vínculos MÚLTIPLOS suprime derivados de todas as
      origens no mesmo dia (e restaura ao ser excluído);
   G) filtros de pipeline/leads rejeitam entrada inválida com 422;
   H) remoção demo é atômica com a auditoria: falha no log desfaz tudo. */

process.env.NODE_ENV = 'test';
process.env.DB_PATH = require('path').join(require('os').tmpdir(), `rbos-final-${process.pid}.db`);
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

let base = '';
let cookie = '';
let csrfToken = '';
let server;

/** Sessões separadas: admin (joão) e operador (carlos). */
const admin = { cookie: '', csrfToken: '' };
const operator = { cookie: '', csrfToken: '' };

async function login(session, email) {
  const res = await fetch(base + '/api/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: 'rockford2026' }),
  });
  const data = await res.json().catch(() => null);
  session.cookie = (res.headers.get('set-cookie') || '').split(';')[0];
  session.csrfToken = data && data.csrfToken;
  return res.status;
}

async function reqAs(method, path, body, session) {
  const headers = { 'Content-Type': 'application/json', ...(session.cookie ? { Cookie: session.cookie } : {}) };
  if (session.cookie && session.csrfToken && !['GET', 'HEAD', 'OPTIONS'].includes(method)) headers['X-CSRF-Token'] = session.csrfToken;
  const res = await fetch(base + path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => null);
  if (data && data.csrfToken) session.csrfToken = data.csrfToken;
  return { status: res.status, data };
}

async function req(method, path, body) {
  return reqAs(method, path, body, admin);
}

before(async () => {
  fs.rmSync(process.env.DB_PATH, { force: true });
  ({ server } = await start(0));
  base = `http://localhost:${server.address().port}`;
  assert.equal(await login(admin, 'joaoovpeixoto@gmail.com'), 200);
  assert.equal(await login(operator, 'carlos@rockford.dev'), 200);
});

after(async () => {
  server.close();
  db.close();
  fs.rmSync(process.env.DB_PATH, { force: true });
});

describe('A) is_demo do calendário é controlado pelo backend', () => {
  test('criação com is_demo=true grava evento REAL (is_demo=false)', async () => {
    const r = await req('POST', '/api/calendar/events', {
      title: 'Tentativa de disfarçar como demo', start_at: '2027-06-01T09:00', end_at: '2027-06-01T10:00',
      category: 'interno', is_demo: true,
    });
    assert.equal(r.status, 201);
    assert.equal(r.data.is_demo, false, 'payload is_demo=true é ignorado: evento real');
  });

  test('criação com is_demo=false também nasce real e edição NÃO altera classificação', async () => {
    const real = await req('POST', '/api/calendar/events', {
      title: 'Evento real do usuário', start_at: '2027-06-02T09:00', end_at: '2027-06-02T10:00', category: 'interno',
    });
    assert.equal(real.status, 201);
    // tentativa de marcar um evento REAL como demo
    const promote = await req('PUT', `/api/calendar/events/${real.data.id}`, {
      title: 'Evento real do usuário', start_at: '2027-06-02T09:00', end_at: '2027-06-02T10:00',
      category: 'interno', is_demo: true,
    });
    assert.equal(promote.status, 200);
    assert.equal(promote.data.is_demo, false, 'evento real não pode virar demo via API');

    // evento de DEMONSTRAÇÃO (criado pelo seed, is_demo=1): tentativa de
    // "limpar" a marcação pelo frontend não altera a classificação.
    const demoEvent = db.get('SELECT id FROM calendar_events WHERE is_demo = 1 LIMIT 1');
    assert.ok(demoEvent, 'seed cria eventos de demonstração');
    const demote = await reqAs('PUT', `/api/calendar/events/${demoEvent.id}`, {
      title: 'Apresentação de proposta — Clínica Sorriso', start_at: '2027-01-20T14:00', end_at: '2027-01-20T15:00',
      category: 'comercial', is_demo: false,
    }, admin);
    assert.equal(demote.status, 200);
    assert.equal(demote.data.is_demo, true, 'evento demo segue identificável');

    // operador comum também não consegue alterar
    const asOperator = await reqAs('PUT', `/api/calendar/events/${demoEvent.id}`, {
      title: 'Apresentação de proposta — Clínica Sorriso', start_at: '2027-01-20T14:00', end_at: '2027-01-20T15:00',
      category: 'comercial', is_demo: false,
    }, operator);
    assert.equal(asOperator.status, 200);
    assert.equal(asOperator.data.is_demo, true);
    void promote;
  });
});

describe('D) conclusão de tarefas conta em todos os fluxos', () => {
  const auditTasks = async () => (await req('GET', '/api/audit?module=tasks&limit=100')).data.items;

  test('PUT pendente→feito registra completed e entra no indicador', async () => {
    const task = (await req('POST', '/api/tasks', { title: 'D: concluir via PUT', due_date: '2027-04-01' })).data;
    const before = (await req('GET', '/api/dashboard/summary')).data.tasksCompletedByUser;
    const r = await req('PUT', `/api/tasks/${task.id}`, { title: 'D: concluir via PUT', status: 'feito' });
    assert.equal(r.status, 200);
    const actions = (await auditTasks()).filter((i) => i.entity_id === String(task.id)).map((i) => i.action);
    assert.ok(actions.includes('completed'), `PUT pendente→feito → completed (viu: ${actions})`);
    const after = (await req('GET', '/api/dashboard/summary')).data.tasksCompletedByUser;
    const mine = (user) => after.find((u) => u.name === user.name) || { today: 0 };
    const delta = (u) => mine(u).today - (before.find((b) => b.name === u.name) || { today: 0 }).today;
    assert.ok(after.some((u) => delta(u) === 1), 'indicador soma a conclusão via PUT');
  });

  test('PUT feito→pendente registra reopened e NÃO soma concluída', async () => {
    const task = (await req('POST', '/api/tasks', { title: 'D: reabrir via PUT', status: 'feito' })).data;
    const r = await req('PUT', `/api/tasks/${task.id}`, { title: 'D: reabrir via PUT', status: 'pendente' });
    assert.equal(r.status, 200);
    const actions = (await auditTasks()).filter((i) => i.entity_id === String(task.id)).map((i) => i.action);
    assert.ok(actions.includes('reopened'), 'reabertura registrada separadamente');
    assert.ok(!actions.includes('completed'), 'reabertura não é concluída');
  });

  test('PUT sem mudança de status registra updated e não conta', async () => {
    const task = (await req('POST', '/api/tasks', { title: 'D: edição neutra' })).data;
    const r = await req('PUT', `/api/tasks/${task.id}`, { title: 'D: edição neutra (renomeada)', status: 'pendente' });
    assert.equal(r.status, 200);
    const actions = (await auditTasks()).filter((i) => i.entity_id === String(task.id)).map((i) => i.action);
    assert.ok(actions.includes('updated'), 'edição sem mudança de status → updated');
    assert.ok(!actions.includes('completed') && !actions.includes('status_changed'));
  });

  test('toggle segue registrando completed (sem dupla contagem)', async () => {
    const task = (await req('POST', '/api/tasks', { title: 'D: toggle' })).data;
    const r = await req('PATCH', `/api/tasks/${task.id}/toggle`, {});
    assert.equal(r.status, 200);
    const actions = (await auditTasks()).filter((i) => i.entity_id === String(task.id)).map((i) => i.action);
    assert.equal(actions.filter((a) => a === 'completed').length, 1, 'exatamente um log completed');
  });
});

describe('E) snapshots do Audit Log: só administrador', () => {
  test('operador lista sem snapshots; admin com snapshots', async () => {
    const asOperator = await reqAs('GET', '/api/audit?limit=20', undefined, operator);
    assert.equal(asOperator.status, 200);
    assert.ok(asOperator.data.items.length > 0);
    assert.ok(asOperator.data.items.every((i) => i.before === null && i.after === null), 'operador não vê dados brutos');
    const asAdmin = await req('GET', '/api/audit?limit=20');
    assert.ok(asAdmin.data.items.some((i) => i.before !== null || i.after !== null), 'admin vê snapshots');
  });

  test('operador no detalhe recebe snapshots_hidden (alternativa: metadados completos)', async () => {
    const withSnapshot = (await req('GET', '/api/audit?limit=50')).data.items.find((i) => i.before || i.after);
    assert.ok(withSnapshot, 'existe registro com snapshot');
    const adminDetail = await req('GET', `/api/audit/${withSnapshot.id}`);
    assert.ok(adminDetail.data.before !== null || adminDetail.data.after !== null);
    const operatorDetail = await reqAs('GET', `/api/audit/${withSnapshot.id}`, undefined, operator);
    assert.equal(operatorDetail.status, 200);
    assert.equal(operatorDetail.data.before, null);
    assert.equal(operatorDetail.data.after, null);
    assert.equal(operatorDetail.data.snapshots_hidden, true);
    // metadados permanecem para o operador
    assert.equal(operatorDetail.data.summary, withSnapshot.summary);
    assert.equal(operatorDetail.data.actor_name, withSnapshot.actor_name);
  });

  test('histórico continua imutável e sem escrita (405)', async () => {
    const item = (await req('GET', '/api/audit?limit=1')).data.items[0];
    assert.equal((await req('PUT', `/api/audit/${item.id}`, { summary: 'mexeu' })).status, 405);
    assert.equal((await req('DELETE', `/api/audit/${item.id}`)).status, 405);
  });

  test('dashboard continua recebendo o feed necessário (operador)', async () => {
    const dash = await reqAs('GET', '/api/dashboard/summary', undefined, operator);
    assert.equal(dash.status, 200);
    assert.ok(Array.isArray(dash.data.activity) && dash.data.activity.length >= 1);
    assert.ok(dash.data.activity.every((i) => i.before === undefined || i.before === null), 'feed sem dados brutos');
    assert.ok(dash.data.activityStats.today >= 1);
    assert.ok(Array.isArray(dash.data.tasksCompletedByUser));
  });
});

describe('F) vínculos múltiplos: supressão e restauração', () => {
  test('manual ligado a lead+task no mesmo dia suprime AMBOS os derivados; excluir restaura', async () => {
    const day = '2027-05-10';
    const lead = (await req('POST', '/api/leads', { name: 'F Multi', company: 'F Multi Ltda', next_contact_at: `${day}T10:00` })).data;
    const task = (await req('POST', '/api/tasks', { title: 'F: prazo multi', due_date: day })).data;
    const has = async (needle) => (await req('GET', '/api/calendar')).data.events.some((e) => e.id === needle);
    assert.ok(await has(`lead:${lead.id}:followup`), 'derivado do lead existe antes');
    assert.ok(await has(`task:${task.id}:due`), 'derivado da task existe antes');

    // manual com DOIS vínculos no mesmo dia → suprime os dois derivados
    const manual = await req('POST', '/api/calendar/events', {
      title: 'Reunião única com lead e prazo', start_at: `${day}T11:00`, end_at: `${day}T12:00`,
      category: 'comercial', lead_id: lead.id, task_id: task.id,
    });
    assert.equal(manual.status, 201);
    assert.equal(manual.data.virtual, false, 'manual é editável');
    assert.ok(!await has(`lead:${lead.id}:followup`), 'derivado do lead suprimido');
    assert.ok(!await has(`task:${task.id}:due`), 'derivado da task suprimido');
    assert.ok((await req('GET', '/api/calendar')).data.events.some((e) => e.title === 'Reunião única com lead e prazo'), 'manual visível');

    // excluir o manual do mesmo dia restaura os derivados
    await req('DELETE', `/api/calendar/events/${manual.data.id}`);
    assert.ok(await has(`lead:${lead.id}:followup`), 'restaurado após excluir o manual');
    assert.ok(await has(`task:${task.id}:due`), 'restaurado após excluir o manual');

    // manual nos MESMOS vínculos em OUTRO dia não esconde os derivados
    const other = await req('POST', '/api/calendar/events', {
      title: 'Outro dia, mesmos vínculos', start_at: '2027-05-11T11:00', end_at: '2027-05-11T12:00',
      category: 'comercial', lead_id: lead.id, task_id: task.id,
    });
    assert.equal(other.status, 201);
    assert.ok(await has(`lead:${lead.id}:followup`), 'derivado do lead segue visível (manual de outro dia não suprime)');
    assert.ok(await has(`task:${task.id}:due`), 'derivado da task segue visível');
    await req('DELETE', `/api/calendar/events/${other.data.id}`);
  });
});

describe('G) filtros de pipeline/leads rejeitam entrada inválida (422)', () => {
  const cases = [
    ['/api/pipeline/summary', 'responsible_id', 'banana'],
    ['/api/pipeline/summary', 'responsible_id', '0'],
    ['/api/pipeline/leads', 'responsible_id', '2x'],
    ['/api/pipeline/leads', 'from', 'banana'],
    ['/api/pipeline/leads', 'to', '31/02/2027'],
    ['/api/pipeline/alerts', 'valueMin', 'abc'],
    ['/api/pipeline/alerts', 'valueMax', '-5'],
    ['/api/pipeline/leads', 'valueMax', '99999999999999999999999999'],
    ['/api/pipeline/leads', 'valueMin', '1.5'],
    ['/api/pipeline/leads', 'stalled', 'maybe'],
    ['/api/leads', 'q', 'a'.repeat(121)],
    ['/api/leads', 'from', '2027-13-40'],
  ];
  for (const [route, field, value] of cases) {
    test(`${route}?${field}=${String(value).slice(0, 12)}… → 422 com campo identificado`, async () => {
      const r = await req('GET', `${route}?${field}=${encodeURIComponent(value)}`);
      assert.equal(r.status, 422, `esperava 422 para ${field}`);
      assert.equal(r.data.error, 'Dados inválidos.');
      assert.ok(r.data.fields && r.data.fields[field], `erro aponta ${field}`);
      assert.equal(r.data.stack, undefined);
    });
  }

  test('intervalo incoerente de datas: from>to → 422', async () => {
    const r = await req('GET', '/api/pipeline/summary?from=2027-01-10&to=2027-01-01');
    assert.equal(r.status, 422);
    assert.ok(r.data.fields && r.data.fields.from, 'erro aponta o intervalo');
  });

  test('filtros válidos seguem funcionando (dia de São Paulo inclui registros de hoje)', async () => {
    const lead = (await req('POST', '/api/leads', { name: 'G válido', company: 'G válido Ltda', estimated_value_cents: 600000 })).data;
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
    const byDay = await req('GET', `/api/pipeline/leads?from=${today}&to=${today}`);
    assert.equal(byDay.status, 200);
    assert.ok(byDay.data.some((l) => l.id === lead.id), 'created_at de hoje cai dentro do dia SP');
    const byValue = await req('GET', '/api/pipeline/leads?valueMin=500000&valueMax=700000');
    assert.ok(byValue.data.some((l) => l.id === lead.id));
    const stalled = await req('GET', '/api/pipeline/alerts?stalled=true');
    assert.equal(stalled.status, 200);
    assert.ok(Array.isArray(stalled.data.items));
  });
});

describe('H) remoção demo: auditoria atômica com a exclusão', () => {
  test('falha na auditoria DESFAZ a remoção (nada é apagado sem log)', async () => {
    const inventory = () => req('GET', '/api/admin/demo-data');
    const before = await inventory();
    const beforeCount = before.data.tables.reduce((sum, t) => sum + t.demo_rows, 0);
    assert.ok(beforeCount > 0, 'banco tem dados demo para remover');

    const original = audit.record;
    audit.record = () => { throw new Error('falha simulada de auditoria'); };
    let status = 0;
    try {
      const res = await req('POST', '/api/admin/demo-data/remove', {});
      status = res.status;
    } catch { /* rede fechada? não deve ocorrer */ } finally {
      audit.record = original;
    }
    assert.equal(status, 500, 'exclusão sem possibilidade de log falha');
    const after = await inventory();
    const afterCount = after.data.tables.reduce((sum, t) => sum + t.demo_rows, 0);
    assert.equal(afterCount, beforeCount, 'NENHUM registro demo foi removido sem auditoria');
    const usersAfter = after.data.users.length;
    assert.equal(usersAfter, 3, 'usuários demo intactos após falha');
  });
});
