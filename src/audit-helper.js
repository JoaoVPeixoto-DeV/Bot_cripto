'use strict';

/* Executa operação + log na mesma transação. Os valores podem ser funções do
   resultado da operação; nunca aceite autor ou payload sensível do cliente. */
const db = require('./db');
const audit = require('./audit');

function mutate(req, options, work) {
  return db.transaction(() => {
    const result = work();
    const resolve = (value) => typeof value === 'function' ? value(result) : value;
    const entity = resolve(options.entity) || result;
    const action = resolve(options.action);
    audit.record(req, action, options.module, entity, {
      before: resolve(options.before) || null,
      after: resolve(options.after) || null,
      summary: resolve(options.summary) || '',
    });
    return result;
  });
}

module.exports = { mutate };
