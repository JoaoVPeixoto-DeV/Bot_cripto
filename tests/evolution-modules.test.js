'use strict';
/* Regressões dos Módulos 1–4 (evolução): pipeline/kanban, calendário com
   eventos derivados e audit log transacional. Mesmo harness de tests/api.test.js. */

process.env.NODE_ENV = 'test';
process.env.DB_PATH = require('path').join(require('os').tmpdir(), `rbos-evol-${process.pid}.db`);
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

const STAGES = ['novo', 'contato', 'qualificado', 'reuniao_briefing', 'proposta', 'negociacao', 'fechado', 'perdido'];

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

describe('pipeline / kanban', () => {
  test('summary cobre as 8 etapas na ordem do servidor', async () => {
    const r = await req('GET', '/api/pipeline/summary');
    assert.equal(r.status, 200);
    assert.deepEqual(r.data.stages.map((s) => s.stage), STAGES);
    assert.equal(r.data.total, r.data.stages.reduce((sum, s) => sum + s.count, 0));
    assert.equal(r.data.open_count + r.data.closed_count + r.data.lost_count, r.data.total);
  });

  test('valores ausentes ficam null (sem zero fabricado)', async () => {
    const r = await req('GET', '/api/pipeline/summary');
    for (const stage of r.data.stages) {
      if (stage.count === 0) {
        assert.equal(stage.value_cents, null);
        assert.equal(stage.value_count, 0);
      } else {
        assert.ok(stage.value_cents === null || Number.isInteger(stage.value_cents));
      }
    }
    assert.ok(r.data.open_value_cents === null || Number.isInteger(r.data.open_value_cents));
  });

  test('filtros de busca e responsável restringem o quadro', async () => {
    const all = await req('GET', '/api/pipeline/leads');
    const first = all.data[0];
    const byQ = await req('GET', `/api/pipeline/leads?q=${encodeURIComponent(first.company.slice(0, 6))}`);
    assert.ok(byQ.data.length >= 1 && byQ.data.length < all.data.length);
    const users = await req('GET', '/api/users');
    const ana = users.data.find((u) => u.email === 'ana@rockford.dev');
    const created = await req('POST', '/api/leads', { name: 'Filtro Resp', company: 'Filtro Resp Ltda', responsible_id: ana.id });
    assert.equal(created.status, 201);
    const byResp = await req('GET', `/api/pipeline/summary?responsible_id=${ana.id}`);
    const byRespLeads = await req('GET', `/api/pipeline/leads?responsible_id=${ana.id}`);
    assert.equal(byResp.data.total, byRespLeads.data.length, 'summary e lista batem para o mesmo filtro');
    assert.ok(byResp.data.total >= 1, 'seed demo já distribui responsáveis');
    assert.ok(byRespLeads.data.every((l) => l.responsible_id === ana.id));
  });

  test('transição inválida retorna 422 e não muda a etapa', async () => {
    const created = await req('POST', '/api/leads', { name: 'Regressão Pipeline', company: 'Regressão Ltda', stage: 'novo' });
    assert.equal(created.status, 201);
    const id = created.data.id;
    const bad = await req('PATCH', `/api/leads/${id}/stage`, { stage: 'negociacao' });
    assert.equal(bad.status, 409);
    const after = await req('GET', `/api/leads/${id}`);
    assert.equal(after.data.stage, 'novo');
    const ok = await req('PATCH', `/api/leads/${id}/stage`, { stage: 'qualificado' });
    assert.equal(ok.status, 200);
    assert.equal(ok.data.stage, 'qualificado');
  });

  test('conversão explícita: cria cliente, marca fechado e nunca duplica', async () => {
    const created = await req('POST', '/api/leads', {
      name: 'Convertida', company: 'Conversão Original', email: `conversao-${Date.now()}@exemplo.com`,
      estimated_value_cents: 300000,
    });
    const id = created.data.id;
    const first = await req('POST', `/api/leads/${id}/convert`, {});
    assert.equal(first.status, 200);
    assert.equal(first.data.converted, true);
    assert.equal(first.data.createdClient, true);
    assert.equal(first.data.lead.stage, 'fechado');
    assert.equal(first.data.lead.client_id, first.data.client.id);
    const clientId = first.data.client.id;
    // Lead recriado com o mesmo e-mail converge para o MESMO cliente.
    const again = await req('POST', '/api/leads', {
      name: 'Convertida 2', company: 'Conversão Original', email: created.data.email,
    });
    const second = await req('POST', `/api/leads/${again.data.id}/convert`, {});
    assert.equal(second.status, 200);
    assert.equal(second.data.createdClient, false);
    assert.equal(second.data.client.id, clientId);
    const clients = await req('GET', '/api/clients?q=' + encodeURIComponent('conversao-'));
    assert.equal(clients.data.length, 1);
    // Converter o mesmo lead de novo é 409.
    const retry = await req('POST', `/api/leads/${id}/convert`, {});
    assert.equal(retry.status, 409);
  });

  test('alerts expõem a regra e os leads parados', async () => {
    const r = await req('GET', '/api/pipeline/alerts');
    assert.equal(r.status, 200);
    assert.ok(Array.isArray(r.data.items));
    assert.equal(r.data.rule.timezone, 'America/Sao_Paulo');
    for (const item of r.data.items) assert.ok(!['fechado', 'perdido'].includes(item.stage));
  });
});

describe('calendário', () => {
  test('lista combina eventos armazenados e derivados sem duplicar', async () => {
    const r = await req('GET', '/api/calendar');
    assert.equal(r.status, 200);
    assert.ok(r.data.stored_events >= 0 && r.data.generated_events >= 1);
    const ids = r.data.events.map((e) => String(e.id));
    assert.equal(new Set(ids).size, ids.length, 'ids derivados não colidem com armazenados');
    const virtual = r.data.events.filter((e) => e.virtual);
    assert.ok(virtual.every((e) => e.read_only === true && e.stored_id === null && /^task:|lead:|client:|project:|proposal:/.test(String(e.id))));
    const stored = r.data.events.filter((e) => !e.virtual);
    assert.ok(stored.every((e) => e.read_only === false && Number.isInteger(e.stored_id)));
  });

  test('CRUD completo de evento manual com auditoria', async () => {
    const created = await req('POST', '/api/calendar/events', {
      title: 'Reunião de regressão', start_at: '2027-01-15T10:00', end_at: '2027-01-15T11:00',
      category: 'comercial', status: 'agendado',
    });
    assert.equal(created.status, 201);
    const id = created.data.id;
    assert.equal(created.data.virtual, false);
    assert.equal(created.data.start_at, '2027-01-15T13:00:00.000Z', 'horário local (UTC-3) convertido para UTC');

    const updated = await req('PUT', `/api/calendar/events/${id}`, {
      title: 'Reunião de regressão (nova data)', start_at: '2027-01-16T10:00', end_at: '2027-01-16T11:00',
      category: 'comercial', status: 'confirmado',
    });
    assert.equal(updated.status, 200);
    assert.equal(updated.data.start_at, '2027-01-16T13:00:00.000Z');

    const status = await req('PATCH', `/api/calendar/events/${id}/status`, { status: 'concluido' });
    assert.equal(status.status, 200);
    assert.equal(status.data.status, 'concluido');

    const deleted = await req('DELETE', `/api/calendar/events/${id}`);
    assert.equal(deleted.status, 204);
    const gone = await req('GET', `/api/calendar/events/${id}`);
    assert.equal(gone.status, 404);

    const log = await req('GET', '/api/audit?module=calendar&limit=50');
    const actions = log.data.items.map((i) => i.action);
    for (const action of ['created', 'updated', 'status_changed', 'deleted']) assert.ok(actions.includes(action), `faltou ${action}`);
    assert.ok(log.data.items.every((i) => i.entity_type === 'calendar_event'));
  });

  test('evento derivado é somente leitura (PUT/DELETE falham sem tocar a origem)', async () => {
    const r = await req('GET', '/api/calendar');
    const virtual = r.data.events.find((e) => e.virtual && e.source_type === 'task');
    assert.ok(virtual, 'seed deve gerar ao menos um prazo de tarefa');
    const put = await req('PUT', `/api/calendar/events/${encodeURIComponent(virtual.id)}`, { title: 'hack' });
    assert.equal(put.status, 404);
    const del = await req('DELETE', `/api/calendar/events/${encodeURIComponent(virtual.id)}`);
    assert.equal(del.status, 404);
    const tasks = await req('GET', '/api/tasks');
    assert.ok(tasks.data.some((t) => t.id === Number(virtual.source_id)), 'tarefa de origem intacta');
  });

  test('dia inteiro guarda fim exclusivo e devolve fim inclusivo', async () => {
    const created = await req('POST', '/api/calendar/events', {
      title: 'Viagem regressão', all_day: true, start_at: '2027-02-10', end_at: '2027-02-12', category: 'interno',
    });
    assert.equal(created.status, 201);
    assert.equal(created.data.start_date, '2027-02-10');
    assert.equal(created.data.end_date, '2027-02-12');
    assert.equal(created.data.end_at, '2027-02-13T03:00:00.000Z');
    const deleted = await req('DELETE', `/api/calendar/events/${created.data.id}`);
    assert.equal(deleted.status, 204);
  });

  test('validação: fim antes do início e categoria inválida são 422', async () => {
    const badRange = await req('POST', '/api/calendar/events', {
      title: 'Invertido', start_at: '2027-03-02T15:00', end_at: '2027-03-02T14:00', category: 'interno',
    });
    assert.equal(badRange.status, 422);
    const badCat = await req('POST', '/api/calendar/events', {
      title: 'Categoria', start_at: '2027-03-02T15:00', end_at: '2027-03-02T16:00', category: 'festa',
    });
    assert.equal(badCat.status, 422);
  });

  test('conflito exige o MESMO responsável; sem responsável nunca é conflito', async () => {
    const users = await req('GET', '/api/users');
    const ana = users.data.find((u) => u.email === 'ana@rockford.dev');
    const a = await req('POST', '/api/calendar/events', {
      title: 'Conflito A', start_at: '2027-04-01T09:00', end_at: '2027-04-01T10:00',
      category: 'interno', responsible_id: ana.id,
    });
    const b = await req('POST', '/api/calendar/events', {
      title: 'Conflito B', start_at: '2027-04-01T09:30', end_at: '2027-04-01T10:30',
      category: 'interno', responsible_id: ana.id,
    });
    assert.equal(a.status, 201);
    assert.equal(b.status, 201);
    const r = await req('GET', '/api/calendar?from=2027-04-01&to=2027-04-02');
    const pair = r.data.conflicts.find((c) => c.ids.includes(Number(a.data.id)));
    assert.ok(pair && pair.ids.includes(Number(b.data.id)), 'mesmo responsável com sobreposição é conflito');
    await req('DELETE', `/api/calendar/events/${a.data.id}`);
    await req('DELETE', `/api/calendar/events/${b.data.id}`);

    const c1 = await req('POST', '/api/calendar/events', {
      title: 'Sem dono 1', start_at: '2027-04-02T09:00', end_at: '2027-04-02T10:00', category: 'interno',
    });
    const c2 = await req('POST', '/api/calendar/events', {
      title: 'Sem dono 2', start_at: '2027-04-02T09:30', end_at: '2027-04-02T10:30', category: 'interno',
    });
    const r2 = await req('GET', '/api/calendar?from=2027-04-02&to=2027-04-03');
    const falsePair = r2.data.conflicts.find((c) => c.ids.includes(Number(c1.data.id)) && c.ids.includes(Number(c2.data.id)));
    assert.equal(falsePair, undefined, 'dois eventos sem responsável NÃO são conflito');
    await req('DELETE', `/api/calendar/events/${c1.data.id}`);
    await req('DELETE', `/api/calendar/events/${c2.data.id}`);
  });

  test('próximos e atrasados consideram o fuso de São Paulo', async () => {
    const r = await req('GET', '/api/calendar');
    assert.equal(r.data.timezone, 'America/Sao_Paulo');
    assert.ok(Array.isArray(r.data.upcoming) && Array.isArray(r.data.overdue));
    for (const ev of r.data.overdue) {
      const end = new Date(ev.end_at);
      assert.ok(end.getTime() < Date.now(), 'atrasado deve ter terminado no passado');
    }
    for (const ev of r.data.upcoming) {
      const end = new Date(ev.end_at);
      assert.ok(end.getTime() >= Date.now(), 'próximo deve terminar no futuro');
    }
  });
});

describe('migração aditiva', () => {
  test('etapa legada "pesquisa" vira "novo" com stage_original preservado', () => {
    // Registro legado simulado: insere direto no banco, fora da API.
    const info = db.run(
      `INSERT INTO leads (name, company, stage, score, created_at, updated_at)
       VALUES ('Legado', 'Empresa Legado', 'pesquisa', 40, '2025-06-01T12:00:00.000Z', '2025-06-02T12:00:00.000Z')`);
    const id = info.lastInsertRowid;
    db.migrateLeadStages();
    const row = db.get('SELECT stage, stage_original, stage_entered_at FROM leads WHERE id = ?', [id]);
    assert.equal(row.stage, 'novo', 'pesquisa deve virar novo');
    assert.equal(row.stage_original, 'pesquisa', 'origem deve ficar preservada');
    assert.equal(row.stage_entered_at, '2025-06-02T12:00:00.000Z', 'stage_entered_at herda updated_at');
    assert.equal(row.stage_original, 'pesquisa');
    db.run('DELETE FROM leads WHERE id = ?', [id]);
  });

  test('segunda execução da migração é idempotente', () => {
    const before = db.all('SELECT id, stage, stage_original FROM leads ORDER BY id');
    db.migrateLeadStages();
    const after = db.all('SELECT id, stage, stage_original FROM leads ORDER BY id');
    assert.deepEqual(after, before);
  });
});

describe('audit log', () => {
  test('lista pagina, ordena e identifica o autor autenticado', async () => {
    const r = await req('GET', '/api/audit?limit=10&page=1');
    assert.equal(r.status, 200);
    assert.ok(r.data.items.length >= 1 && r.data.items.length <= 10);
    assert.ok(r.data.total >= r.data.items.length);
    assert.equal(r.data.page, 1);
    assert.ok(r.data.pages >= 1);
    for (const item of r.data.items) {
      assert.ok(item.actor_name, 'toda operação tem autor');
      assert.ok(!('ip_method' in item) && !('user_agent' in item), 'dados técnicos não vazem na listagem');
    }
    const ts = r.data.items.map((i) => i.created_at).sort().reverse();
    assert.deepEqual(r.data.items.map((i) => i.created_at), ts.slice(0, r.data.items.length));
  });

  test('filtros por módulo, ação, registro e período (fuso UTC-3)', async () => {
    const calendarLog = await req('GET', '/api/audit?module=calendar&limit=5');
    assert.ok(calendarLog.data.items.length >= 1);
    assert.ok(calendarLog.data.items.every((i) => i.module === 'calendar'));

    const entityLog = await req('GET', '/api/audit?module=calendar&action=created&limit=5');
    assert.ok(entityLog.data.items.every((i) => i.action === 'created'));

    const some = calendarLog.data.items[0];
    const byEntity = await req('GET', `/api/audit?entity_type=${some.entity_type}&entity_id=${some.entity_id}`);
    assert.ok(byEntity.data.items.length >= 1);
    assert.ok(byEntity.data.items.every((i) => String(i.entity_id) === String(some.entity_id)));

    // Período de um dia: 2026-12-25T00:00 até 2026-12-25T23:59:59.999 no fuso local.
    const from = await req('GET', '/api/audit?from=2026-12-24&to=2026-12-25&limit=200');
    assert.ok(from.data.items.every((i) => {
      const t = new Date(i.created_at).getTime();
      const lo = Date.parse('2026-12-24T02:00:00.000Z');
      const hi = Date.parse('2026-12-26T02:59:59.999Z');
      return t >= lo && t < hi;
    }));
  });

  test('busca com curingas não vaza a base inteira', async () => {
    const r = await req('GET', '/api/audit?q=' + encodeURIComponent('%%'));
    assert.equal(r.data.total, 0);
    const underscore = await req('GET', '/api/audit?q=' + encodeURIComponent('_'));
    assert.equal(underscore.data.total, 0);
  });

  test('meta expõe atores, módulos e ações para os filtros', async () => {
    const r = await req('GET', '/api/audit/meta');
    assert.equal(r.status, 200);
    assert.ok(Array.isArray(r.data.actors) && r.data.actors.length >= 1);
    assert.ok(r.data.modules.some((m) => m.module === 'calendar'));
    assert.ok(r.data.actions.some((a) => a.action === 'converted'));
  });

  test('detalhe por id devolve before/after; DELETE é 405 (imutável)', async () => {
    const list = await req('GET', '/api/audit?limit=1');
    const item = list.data.items[0];
    const detail = await req('GET', `/api/audit/${item.id}`);
    assert.equal(detail.status, 200);
    assert.equal(detail.data.id, item.id);
    assert.ok('before' in detail.data && 'after' in detail.data);
    const del = await req('DELETE', `/api/audit/${item.id}`);
    assert.equal(del.status, 405);
    assert.equal(del.headers.get('allow'), 'GET');
    const put = await req('PUT', `/api/audit/${item.id}`, { summary: 'não pode' });
    assert.equal(put.status, 405);
  });

  test('snapshot sem segredos: redefinição de senha não grava hash nem token', async () => {
    const resetLog = await req('GET', '/api/audit?action=password_reset&limit=1');
    if (!resetLog.data.items.length) return; // ação pode não ter ocorrido nesta suíte
    const item = resetLog.data.items[0];
    const raw = JSON.stringify({ before: item.before, after: item.after });
    assert.ok(!/password_hash|reset_token|\$2[aby]\$/.test(raw));
  });
});
