'use strict';
/* V2.1 — correções remanescentes:
   A) formStageOptions REAL: formulário renderiza (sem ReferenceError), só
      etapas operacionais, etapa atual mantida em fechado/perdido, criação e
      edição de leads testadas na API;
   B) stalled=false filtra as NÃO paradas (true/ausente preservados);
   C) perda pela edição: diálogo ANTES de qualquer persistência e UMA única
      requisição (dados + etapa + motivo em transação atômica no backend);
      cancelamento não altera nada (fluxo simulado com mocks que registram
      a ordem das chamadas);
   D) usuários demo identificados pela COLUNA users.is_demo (não por e-mail):
      conta real com e-mail de demo é preservada; demo renomeado segue
      identificável; referência real impede a exclusão do usuário;
   E) filtros do calendário: responsável/pesquisa/intervalo/datas (SP) com 422. */

process.env.NODE_ENV = 'test';
process.env.DB_PATH = require('path').join(require('os').tmpdir(), `rbos-v21-${process.pid}.db`);
process.env.SESSION_SECRET = 'test-secret';
process.env.SEED_USER_PASSWORD = 'rockford2026';
process.env.SEED_DEMO = 'true';
process.env.JOAO_PASSWORD = 'rockford2026';
delete process.env.SMTP_HOST; delete process.env.SMTP_USER; delete process.env.SMTP_PASS;
delete process.env.BREVO_API_KEY; delete process.env.EMAIL_FROM;

const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('node:vm');
const { start } = require('../server');
const db = require('../src/db');

let base = '';
let server;
const admin = { cookie: '', csrfToken: '' };

async function req(method, path, body) {
  const headers = { 'Content-Type': 'application/json', ...(admin.cookie ? { Cookie: admin.cookie } : {}) };
  if (admin.cookie && admin.csrfToken && !['GET', 'HEAD', 'OPTIONS'].includes(method)) headers['X-CSRF-Token'] = admin.csrfToken;
  const res = await fetch(base + path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  const setCookie = res.headers.get('set-cookie');
  if (setCookie) admin.cookie = setCookie.split(';')[0];
  const data = await res.json().catch(() => null);
  if (data && data.csrfToken) admin.csrfToken = data.csrfToken;
  return { status: res.status, data };
}

before(async () => {
  fs.rmSync(process.env.DB_PATH, { force: true });
  ({ server } = await start(0));
  base = `http://localhost:${server.address().port}`;
  const login = await req('POST', '/api/auth/login', { email: 'joaoovpeixoto@gmail.com', password: 'rockford2026' });
  assert.equal(login.status, 200);
});

after(async () => {
  server.close();
  db.close();
  fs.rmSync(process.env.DB_PATH, { force: true });
});

describe('A) formulário de leads: renderização real e fluxos de criação/edição', () => {
  const sandbox = { RB: {}, console };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'utils.js'), 'utf8'), sandbox);
  const pipelineSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'views', 'pipeline.js'), 'utf8');
  vm.runInContext(`${pipelineSrc}\nthis.__v21 = { formStageOptions, leadFormFields, leadPayload };`, sandbox);
  const { formStageOptions, leadFormFields, leadPayload } = sandbox.__v21;

  test('leadFormFields executa SEM ReferenceError (regressão do bug reportado)', () => {
    const html = leadFormFields({ company: 'Cliente Teste', stage: 'novo' });
    assert.ok(html.includes('name="stage"'), 'select de etapa presente');
    assert.ok(html.includes('value="novo" selected'));
    assert.ok(!html.includes('value="fechado"') && !html.includes('value="perdido"'));
  });

  test('etapa atual mantida ao editar lead fechado/perdido (sem transições indevidas)', () => {
    assert.ok(/value="perdido" selected/.test(formStageOptions({ stage: 'perdido' })));
    assert.ok(/value="fechado" selected/.test(formStageOptions({ stage: 'fechado' })));
    assert.ok(!/value="(contato|novo)"/.test(formStageOptions({ stage: 'fechado' })), 'fechado não oferece transições');
  });

  test('leadPayload compatível com o contrato do backend (centavos, nulls)', () => {
    const payload = leadPayload({ name: 'X', company: 'X', stage: 'novo', score: '', estimated_value: '1500.50', negotiated_value: '', responsible_id: '2', next_contact_at: '2027-01-10T10:00' });
    assert.equal(payload.estimated_value_cents, 150050);
    assert.equal(payload.negotiated_value_cents, null);
    assert.equal(payload.responsible_id, 2);
    assert.equal(payload.next_contact_at, '2027-01-10T10:00');
  });

  test('API: criação e edição de lead funcionam', async () => {
    const created = await req('POST', '/api/leads', { name: 'V21 A', company: 'V21 A Ltda', stage: 'novo' });
    assert.equal(created.status, 201);
    const edited = await req('PUT', `/api/leads/${created.data.id}`, { name: 'V21 A Editado', company: 'V21 A Ltda', stage: 'contato' });
    assert.equal(edited.status, 200);
    assert.equal(edited.data.name, 'V21 A Editado');
    assert.equal(edited.data.stage, 'contato');
  });

  test('API: ganho pelo formulário genérico é bloqueado com direcionamento', async () => {
    const created = await req('POST', '/api/leads', { name: 'V21 Ganho', company: 'V21 Ganho Ltda' });
    const r = await req('PUT', `/api/leads/${created.data.id}`, { name: 'V21 Ganho', company: 'V21 Ganho Ltda', stage: 'fechado' });
    assert.equal(r.status, 409);
    assert.match(r.data.error, /Converter em cliente/);
  });

  test('API: transição inválida sem motivo de perda → 409 com mensagem clara', async () => {
    const created = await req('POST', '/api/leads', { name: 'V21 Sem Motivo', company: 'V21 SM Ltda' });
    const r = await req('PUT', `/api/leads/${created.data.id}`, { name: 'V21 Sem Motivo', company: 'V21 SM Ltda', stage: 'perdido' });
    assert.equal(r.status, 409);
    assert.match(r.data.error, /motivo da perda/);
  });

  test('API: PUT ÚNICO com dados + stage=perdido + motivo é atômico e auditado', async () => {
    const created = await req('POST', '/api/leads', { name: 'V21 Perda Única', company: 'V21 PU Ltda', estimated_value_cents: 100000 });
    const r = await req('PUT', `/api/leads/${created.data.id}`, {
      name: 'V21 Perda Única (editado)', company: 'V21 PU Ltda', stage: 'perdido', loss_reason: 'Escolheu outro fornecedor.',
    });
    assert.equal(r.status, 200);
    assert.equal(r.data.stage, 'perdido');
    assert.equal(r.data.name, 'V21 Perda Única (editado)', 'dados editados gravados na MESMA operação');
    assert.equal(r.data.loss_reason, 'Escolheu outro fornecedor.');
    const log = (await req('GET', '/api/audit?module=leads&limit=50')).data.items.filter((i) => i.entity_id === String(created.data.id));
    assert.ok(log.some((i) => i.action === 'stage_changed' && /perdido/.test(i.summary)), 'perda auditada');
    const stageChange = log.find((i) => i.action === 'stage_changed' && i.after);
    assert.equal(stageChange.after.name, 'V21 Perda Única (editado)', 'snapshot único reflete dados + etapa');
  });
});

describe('B) stalled=true/false/ausente nos três cenários', () => {
  let lateId; let freshId;
  before(async () => {
    const late = await req('POST', '/api/leads', { name: 'V21 Parada', company: 'V21 Parada Ltda', next_contact_at: '2020-06-01T10:00' });
    const fresh = await req('POST', '/api/leads', { name: 'V21 Em dia', company: 'V21 Em dia Ltda', next_contact_at: '2030-06-01T10:00' });
    lateId = late.data.id; freshId = fresh.data.id;
  });

  test('stalled=true → somente paradas (inclui seed parado)', async () => {
    const r = await req('GET', '/api/pipeline/leads?stalled=true');
    assert.equal(r.status, 200);
    assert.ok(r.data.some((l) => l.id === lateId));
    assert.ok(r.data.every((l) => l.is_stalled === true));
    assert.ok(r.data.length >= 4, 'seed já nasce com parados');
  });

  test('stalled=false → somente NÃO paradas', async () => {
    const r = await req('GET', '/api/pipeline/leads?stalled=false');
    assert.equal(r.status, 200);
    assert.ok(r.data.some((l) => l.id === freshId));
    assert.ok(!r.data.some((l) => l.id === lateId), 'parada não aparece com false');
    assert.ok(r.data.every((l) => l.is_stalled === false));
  });

  test('sem o parâmetro → todas (paradas e não paradas)', async () => {
    const r = await req('GET', '/api/pipeline/leads');
    assert.equal(r.status, 200);
    assert.ok(r.data.some((l) => l.id === lateId) && r.data.some((l) => l.id === freshId));
  });

  test('mesma lógica nos alertas: ids dos alertas == ids de stalled=true', async () => {
    const list = (await req('GET', '/api/pipeline/leads?stalled=true')).data.map((l) => l.id).sort((a, b) => a - b);
    const alerts = (await req('GET', '/api/pipeline/alerts')).data.items.map((i) => i.id).sort((a, b) => a - b);
    assert.deepEqual(alerts, list);
  });
});

describe('E) filtros do calendário validados (422 com campo)', () => {
  const cases = [
    ['responsible_id', 'banana'],
    ['responsible_id', '0'],
    ['q', 'x'.repeat(121)],
    ['category', 'banana'],
    ['status', 'banana'],
    ['from', '2027-02-31'],
    ['from', 'banana'],
    ['to', '31/12/2027'],
  ];
  for (const [field, value] of cases) {
    test(`${field}=${String(value).slice(0, 14)}… → 422`, async () => {
      const r = await req('GET', `/api/calendar?${field}=${encodeURIComponent(value)}`);
      assert.equal(r.status, 422, `esperava 422 para ${field}`);
      assert.ok(r.data.fields && r.data.fields[field], `erro aponta ${field}`);
    });
  }

  test('intervalo incoerente from>to → 422', async () => {
    const r = await req('GET', '/api/calendar?from=2027-05-10&to=2027-05-01');
    assert.equal(r.status, 422);
    assert.ok(r.data.fields && r.data.fields.from);
  });

  test('datas puras respeitam America/Sao_Paulo (evento de 09h SP entra no dia)', async () => {
    const ev = await req('POST', '/api/calendar/events', {
      title: 'V21 fuso', start_at: '2027-03-01T09:00', end_at: '2027-03-01T10:00', category: 'interno',
    });
    assert.equal(ev.status, 201);
    const r = await req('GET', '/api/calendar?from=2027-03-01&to=2027-03-01');
    assert.equal(r.status, 200);
    assert.ok(r.data.events.some((e) => e.id === ev.data.id), 'dia SP inclui 09h local');
    const nextDay = await req('GET', '/api/calendar?from=2027-03-02&to=2027-03-02');
    assert.ok(!nextDay.data.events.some((e) => e.id === ev.data.id), 'não vaza para o dia seguinte');
  });

  test('filtros válidos seguem funcionando (q/responsável)', async () => {
    const ok = await req('GET', `/api/calendar?q=${encodeURIComponent('x'.repeat(120))}`);
    assert.equal(ok.status, 200);
  });
});

describe('C) perda pela edição: diálogo antes de persistir, UMA requisição', () => {
  const sandbox = { RB: {}, console,
    document: { getElementById: () => null, body: { dataset: { page: 'pipeline' } } } };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'utils.js'), 'utf8'), sandbox);

  const order = [];
  let apiCalls = [];
  let capturedEditSubmit = null;
  let lossDecision = 'confirm'; // 'confirm' | 'cancel'
  sandbox.RB.api = {
    async patch(url, body) { apiCalls.push(['patch', url, body]); order.push('patch'); return {}; },
    async put(url, body) { apiCalls.push(['put', url, body]); order.push('put'); return {}; },
    async post(url, body) { apiCalls.push(['post', url, body]); order.push('post'); return {}; },
  };
  sandbox.RB.components = {
    toast() {},
    async openForm(opts) {
      order.push('dialog');
      if (opts.fieldsHTML.includes('reason_preset')) {
        // diálogo de justificativa
        if (lossDecision === 'cancel') return false;
        await opts.onSubmit({ loss_reason: 'Cliente decidiu adiar o projeto.', reason_preset: '' });
        return true;
      }
      // formulário de edição: expõe o onSubmit para o teste disparar
      capturedEditSubmit = opts.onSubmit;
      return true;
    },
    confirm: async () => true,
    empty: () => '',
    skeleton: () => '',
  };
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'views', 'pipeline.js'), 'utf8'), sandbox);
  const view = sandbox.RB.views.pipeline;

  test('confirmada: diálogo abre ANTES de qualquer requisição; PUT ÚNICO com dados+etapa+motivo', async () => {
    order.length = 0; apiCalls = []; capturedEditSubmit = null; lossDecision = 'confirm';
    const lead = { id: 777, company: 'Fluxo Edit', stage: 'novo', score: 50 };
    await view.openForm(lead);
    assert.equal(capturedEditSubmit !== null, true, 'form de edição capturado');
    const data = {
      name: 'Fluxo Edit', company: 'Fluxo Edit Ltda', stage: 'perdido', score: '50',
      email: '', phone: '', city: '', source: '', needs: '', notes: '',
      estimated_value: '', negotiated_value: '', responsible_id: '', next_contact_at: '',
    };
    await capturedEditSubmit(data);
    assert.deepEqual(order, ['dialog', 'dialog', 'put'], `diálogos antes da requisição (ordem: ${order})`);
    assert.equal(apiCalls.length, 1, 'exatamente UMA requisição');
    const [method, url, body] = apiCalls[0];
    assert.equal(method, 'put');
    assert.match(url, /\/leads\/777$/);
    assert.equal(body.stage, 'perdido');
    assert.ok(body.loss_reason, 'motivo vai no MESMO request');
    assert.equal(body.company, 'Fluxo Edit Ltda', 'campos editados vão no mesmo request');
    assert.equal(body.name, 'Fluxo Edit');
  });

  test('cancelada: NENHUMA requisição — nada é persistido', async () => {
    order.length = 0; apiCalls = []; capturedEditSubmit = null; lossDecision = 'cancel';
    const lead = { id: 888, company: 'Fluxo Cancel', stage: 'contato', score: 50 };
    await view.openForm(lead);
    const data = {
      name: 'Fluxo Cancel', company: 'Fluxo Cancel Ltda', stage: 'perdido', score: '50',
      email: '', phone: '', city: '', source: '', needs: '', notes: '',
      estimated_value: '', negotiated_value: '', responsible_id: '', next_contact_at: '',
    };
    await capturedEditSubmit(data);
    assert.deepEqual(order, ['dialog', 'dialog'], 'só os diálogos, nenhuma chamada de API');
    assert.equal(apiCalls.length, 0);
  });

  test('markLost dedicado: coleta motivo e faz UMA requisição PATCH', async () => {
    order.length = 0; apiCalls = []; lossDecision = 'confirm';
    await view.markLost({ id: 999, company: 'Fluxo Kanban' });
    assert.deepEqual(order, ['dialog', 'patch']);
    assert.equal(apiCalls.length, 1);
    assert.equal(apiCalls[0][2].stage, 'perdido');
    assert.ok(apiCalls[0][2].loss_reason);
  });
});

describe('D) usuários demo pela coluna is_demo (não por e-mail)', () => {
  test('inventário lista os 3 usuários demo pela COLUNA', async () => {
    const inv = await req('GET', '/api/admin/demo-data');
    assert.equal(inv.status, 200);
    assert.equal(inv.data.users.length, 3);
    assert.ok(inv.data.users.every((u) => db.get('SELECT is_demo FROM users WHERE id = ?', [u.id]).is_demo === 1));
  });

  test('conta demo RENOMEADA continua identificável (e-mail não decide)', async () => {
    const demoAna = db.get("SELECT id FROM users WHERE email = 'ana@rockford.dev'");
    const renamed = await req('PUT', `/api/users/${demoAna.id}`, {
      name: 'Ana Ribeiro (reaproveitada)', email: 'ana-reaproveitada@rockford.dev', role: 'operador', active: true,
    });
    assert.equal(renamed.status, 200);
    const inv = await req('GET', '/api/admin/demo-data');
    assert.ok(inv.data.users.some((u) => u.email === 'ana-reaproveitada@rockford.dev'), 'marca is_demo segue na coluna');
  });

  test('CONTA REAL criada com e-mail conhecido de demo é is_demo=0', async () => {
    const real = await req('POST', '/api/users', { name: 'Ana Real', email: 'ana@rockford.dev', password: 'senha-forte-123', role: 'operador' });
    assert.equal(real.status, 201, 'e-mail ficou livre após renomear a demo');
    assert.equal(db.get('SELECT is_demo FROM users WHERE id = ?', [real.data.id]).is_demo, 0, 'conta real não nasce demo');
    const inv = await req('GET', '/api/admin/demo-data');
    assert.ok(!inv.data.users.some((u) => u.email === 'ana@rockford.dev'), 'conta real NÃO entra no inventário demo');
  });

  test('remoção: conta real com e-mail de demo é PRESERVADA; referência real protege usuário demo', async () => {
    const carlos = db.get("SELECT id FROM users WHERE email = 'carlos@rockford.dev'");
    const realLead = await req('POST', '/api/leads', { name: 'V21 Real', company: 'V21 Real Ltda', responsible_id: carlos.id });
    assert.equal(realLead.status, 201);

    const remove = await req('POST', '/api/admin/demo-data/remove', {});
    assert.equal(remove.status, 200);
    assert.equal(remove.data.removed.leads, 15, 'só os leads demo');
    assert.equal(remove.data.removed.users, 2, 'ana renomeada + beatriz; carlos protegido por referência real');

    const inv = await req('GET', '/api/admin/demo-data');
    assert.ok(inv.data.tables.every((t) => t.demo_rows === 0), 'nada demo sobra');
    assert.deepEqual(inv.data.users.map((u) => u.email), ['carlos@rockford.dev'], 'usuário demo com referência real permanece');

    const adminList = (await req('GET', '/api/users/admin')).data;
    assert.ok(adminList.some((u) => u.email === 'ana@rockford.dev'), 'conta REAL com e-mail de demo sobrevive à limpeza');
    assert.ok(adminList.some((u) => u.email === 'carlos@rockford.dev'));
    const leadAfter = await req('GET', `/api/leads/${realLead.data.id}`);
    assert.equal(leadAfter.status, 200);
    assert.equal(leadAfter.data.responsible_name, 'Carlos Mendes', 'referência real intacta');
    assert.equal(Number(leadAfter.data.is_demo), 0, 'lead real não é marcado como demo');
  });

  test('audit da remoção foi registrado (transacional)', async () => {
    const log = (await req('GET', '/api/audit?action=demo_removed&limit=5')).data;
    assert.equal(log.items.length, 1);
    assert.match(log.items[0].summary, /users=2/);
  });
});
