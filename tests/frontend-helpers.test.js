'use strict';
/* Testes leves dos helpers puros de front-end (public/js/utils.js),
   executados em Node via vm — sem DOM e sem dependências novas.
   Foco: pré-preenchimento de datetime-local SEM deslocamento (+3h),
   rótulos dos códigos de parado (ASCII) e transições do Kanban
   espelhando o contrato do servidor (src/pipeline.js). */

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('node:vm');

const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'utils.js'), 'utf8');
const sandbox = { RB: {}, console };
vm.createContext(sandbox);
vm.runInContext(src, sandbox);
const U = sandbox.RB.utils;
assert.ok(U, 'utils.js avalia e define RB.utils');

const pipeline = require('../src/pipeline');
const time = require('../src/time');

describe('RB.utils.localInput (fuso)', () => {
  test('fatia o horário LOCAL vindo da API, nunca o UTC cru', () => {
    assert.equal(U.localInput('2027-01-10T10:00:00'), '2027-01-10T10:00');
    assert.equal(U.localInput(''), '');
    assert.equal(U.localInput(undefined), '');
    assert.equal(U.localInput(null), '');
  });

  test('fmtDateTime converte UTC para São Paulo (anti +3h)', () => {
    const normalize = (text) => String(text).replace(/\s*,\s*/, ' ');
    assert.equal(normalize(U.fmtDateTime('2027-01-10T13:00:00.000Z')), '10/01/2027 10:00');
    assert.equal(normalize(U.fmtDateTime('2027-01-10T02:00:00.000Z')), '09/01/2027 23:00');
  });

  test('todayISO do front bate com o dia de São Paulo do backend', () => {
    assert.equal(U.todayISO(), time.zonedDayKey(new Date(), time.TIME_ZONE));
  });
});

describe('mapas de UI consistentes com o backend', () => {
  test('stalled_reason usa códigos ASCII (sem acentos)', () => {
    assert.deepEqual(Object.keys(U.stalledReason).sort(),
      ['proximo_contato_atrasado', 'sem_movimentacao', 'sem_proximo_contato'].sort());
  });

  test('8 etapas no Kanban, na ordem do servidor', () => {
    assert.deepEqual(Object.keys(U.leadStage), pipeline.LEAD_STAGES);
  });

  test('transições do front espelham canTransition do servidor', () => {
    for (const from of pipeline.LEAD_STAGES) {
      const allowed = pipeline.LEAD_STAGES.filter((to) => to !== from && pipeline.canTransition(from, to));
      assert.deepEqual([...U.leadTransitions[from]].sort(), [...allowed].sort(), `transições de ${from}`);
    }
  });

  test('rótulos de auditoria cobrem módulos canônicos e auth', () => {
    for (const module of ['clients', 'leads', 'calendar', 'tasks', 'projects', 'finance', 'proposals', 'users', 'auth', 'settings']) {
      assert.ok(U.auditModule[module], `rótulo para ${module}`);
    }
  });
});

describe('pipeline.js: formulário genérico não oferece etapas dedicadas (C)', () => {
  const pipelineSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'views', 'pipeline.js'), 'utf8');
  // O módulo é strict (funções de topo não vazam ao global): capturamos a
  // referência local apendando uma exportação de teste ao código executado.
  vm.runInContext(`${pipelineSrc}\nthis.__pipelineTest = { formStageOptions };`, sandbox);
  const formStageOptions = sandbox.__pipelineTest && sandbox.__pipelineTest.formStageOptions;
  assert.equal(typeof formStageOptions, 'function', 'pipeline.js avalia no contexto RB');

  test('etapas operacionais apenas: sem fechado e sem perdido', () => {
    const html = formStageOptions({ stage: 'novo' });
    assert.ok(html.includes('value="novo"') && html.includes('value="negociacao"'));
    assert.ok(!html.includes('value="fechado"'), 'ganho não passa pelo formulário genérico');
    assert.ok(!html.includes('value="perdido"'), 'perda não passa pelo formulário genérico');
  });

  test('lead já perdido mantém a etapa atual (sem forçar alteração ao editar)', () => {
    const html = formStageOptions({ stage: 'perdido' });
    assert.ok(html.includes('value="perdido" selected'), 'etapa atual permanece selecionada');
    assert.ok(!html.includes('value="fechado"'));
  });

  test('submit direciona: perda → markLost; ganho → mensagem de conversão (estático)', () => {
    assert.match(pipelineSrc, /markLost\(lead\)/);
    assert.match(pipelineSrc, /Converter em cliente/);
  });
});

describe('markLost: motivo predefinido preenche o detalhe (B)', () => {
  const pipelineSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'views', 'pipeline.js'), 'utf8');
  test('wire-up do reason_preset está presente (onMount + change + fallback)', () => {
    assert.match(pipelineSrc, /onMount: \(form\) =>/, 'openForm recebe onMount para wire-up');
    assert.match(pipelineSrc, /reason_preset.*addEventListener|querySelector\('\[name="reason_preset"\]'\)/, 'select de preset é ligado');
    assert.match(pipelineSrc, /data\.reason_preset/, 'fallback usa o motivo predefinido quando o detalhe vem vazio');
  });
});
