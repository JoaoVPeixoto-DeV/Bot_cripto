'use strict';
/* Gestão de usuários — área de administrador.
   - GET / (qualquer usuário autenticado): só usuários ATIVOS, com campos
     mínimos, para os selects de "responsável" do front.
   - GET /admin, POST /, PUT /:id, POST /:id/reset-password e DELETE /:id:
     somente role=admin (requireAdmin). Nunca expõe o hash da senha.
   Regras de integridade: não excluir/despromover/desativar a si mesmo,
   não deixar a equipe sem administrador ativo e não excluir usuário que
   já é responsável por projetos ou tarefas (nesse caso, desativar). */

const express = require('express');
const db = require('../db');
const { hashPassword, requireAdmin, safeUser } = require('../auth');
const { validateBody, schemas } = require('../validation');

const router = express.Router();
const SAFE_COLS = 'id, name, email, role, active, created_at';

function parseId(value) {
  const id = parseInt(value, 10);
  return Number.isInteger(id) && id > 0 ? id : null;
}

function activeAdminCount() {
  return db.get("SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND active = 1").n;
}

function getUser(id) {
  return db.get(`SELECT ${SAFE_COLS} FROM users WHERE id = ?`, [id]);
}

// Selects de responsável: somente quem tem acesso liberado.
router.get('/', (_req, res) => {
  res.json(db.all('SELECT id, name, email, role FROM users WHERE active = 1 ORDER BY name'));
});

// Lista completa do administrador (inclui desativados).
router.get('/admin', requireAdmin, (_req, res) => {
  res.json(db.all(`SELECT ${SAFE_COLS} FROM users ORDER BY created_at DESC, name ASC`).map(safeUser));
});

router.post('/', requireAdmin, (req, res, next) => {
  // validateBody fora de async: o throw síncrono cai no error handler (422).
  const data = validateBody(req.body, schemas.userCreate);
  const email = data.email.trim().toLowerCase();
  if (db.get('SELECT id FROM users WHERE LOWER(email) = LOWER(?)', [email])) {
    return res.status(409).json({ error: 'Já existe um usuário com este e-mail.', fields: { email: 'E-mail já cadastrado.' } });
  }
  hashPassword(data.password)
    .then((hash) => {
      const r = db.run('INSERT INTO users (name, email, password_hash, role, active) VALUES (?, ?, ?, ?, 1)',
        [data.name, email, hash, data.role || 'operador']);
      return res.status(201).json(safeUser(getUser(r.lastInsertRowid)));
    })
    .catch(next);
});

router.put('/:id', requireAdmin, (req, res) => {
  const id = parseId(req.params.id);
  const target = id ? getUser(id) : null;
  if (!target) return res.status(404).json({ error: 'Usuário não encontrado.' });

  const data = validateBody(req.body, schemas.userUpdate);
  const email = data.email.trim().toLowerCase();
  const duplicate = db.get('SELECT id FROM users WHERE LOWER(email) = LOWER(?) AND id != ?', [email, id]);
  if (duplicate) {
    return res.status(409).json({ error: 'Já existe um usuário com este e-mail.', fields: { email: 'E-mail já cadastrado.' } });
  }

  const isSelf = req.user.id === id;
  if (isSelf && (data.role !== 'admin' || data.active === false)) {
    return res.status(409).json({ error: 'Você não pode remover seu próprio acesso de administrador.' });
  }
  const removesAdmin = target.role === 'admin' && target.active === 1
    && (data.role !== 'admin' || data.active === false);
  if (removesAdmin && activeAdminCount() <= 1) {
    return res.status(409).json({ error: 'A equipe precisa de ao menos um administrador ativo.' });
  }

  db.run('UPDATE users SET name = ?, email = ?, role = ?, active = ? WHERE id = ?',
    [data.name, email, data.role, data.active ? 1 : 0, id]);
  return res.json(safeUser(getUser(id)));
});

router.post('/:id/reset-password', requireAdmin, (req, res, next) => {
  const id = parseId(req.params.id);
  const target = id ? getUser(id) : null;
  if (!target) return res.status(404).json({ error: 'Usuário não encontrado.' });

  const data = validateBody(req.body, schemas.userPassword);
  hashPassword(data.password)
    .then((hash) => {
      db.run('UPDATE users SET password_hash = ? WHERE id = ?', [hash, id]);
      // Invalida tokens de redefinição pendentes do usuário.
      db.run("UPDATE password_resets SET used_at = datetime('now') WHERE user_id = ? AND used_at IS NULL", [id]);
      return res.json({ message: 'Senha redefinida para o usuário.' });
    })
    .catch(next);
});

router.delete('/:id', requireAdmin, (req, res) => {
  const id = parseId(req.params.id);
  const target = id ? getUser(id) : null;
  if (!target) return res.status(404).json({ error: 'Usuário não encontrado.' });

  if (req.user.id === id) {
    return res.status(409).json({ error: 'Você não pode excluir a si mesmo.' });
  }
  if (target.role === 'admin' && target.active === 1 && activeAdminCount() <= 1) {
    return res.status(409).json({ error: 'A equipe precisa de ao menos um administrador ativo.' });
  }
  const linked = db.get('SELECT COUNT(*) AS n FROM projects WHERE responsible_id = ?', [id]).n
    + db.get('SELECT COUNT(*) AS n FROM tasks WHERE assignee_id = ?', [id]).n;
  if (linked > 0) {
    return res.status(409).json({
      error: 'Usuário possui projetos ou tarefas vinculados. Desative o acesso em vez de excluir.',
    });
  }

  db.run('DELETE FROM password_resets WHERE user_id = ?', [id]);
  db.run('DELETE FROM users WHERE id = ?', [id]);
  return res.status(204).end();
});

module.exports = router;
