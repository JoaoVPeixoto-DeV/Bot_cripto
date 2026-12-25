'use strict';
/* Autenticação e recuperação de senha.
   - Login renova a sessão e só aceita usuário ativo.
   - Recuperação guarda só o hash do token, válido por 1h e de uso único.
   - O token nunca vai para logs; em dev, o link de teste pode voltar na resposta. */

const express = require('express');
const crypto = require('crypto');
const db = require('../db');
const config = require('../config');
const { sendPasswordResetEmail } = require('../mailer');
const { hashPassword, verifyPassword, requireAuth, ensureCsrfToken, safeUser } = require('../auth');
const { mutate } = require('../audit-helper');
const audit = require('../audit');

const router = express.Router();

/** Express 4 não captura rejeições em handlers async: sem este wrapper,
    uma exceção assíncrona pendura a requisição em vez de responder 500. */
const wrap = (handler) => (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);

/** Evento de auditoria de autenticação: falha de log NUNCA derruba o fluxo
    de login/logout, mas é registrada no console (nada é escondido). */
function auditAuth(req, action, user, summary) {
  try {
    req.user = safeUser(user);
    audit.record(req, action, 'auth', { id: user.id, entity_type: 'auth', name: user.name }, { summary });
  } catch (err) {
    console.error(`[audit] Falha ao registrar evento de autenticação (${action}):`, err.message);
  }
}

/** Rate limit simples em memória (por IP), com limpeza de janelas expiradas. */
function createRateLimit(limit, windowMs, message) {
  const attempts = new Map(); // ip -> { count, resetAt }
  return function rateLimit(req, res, next) {
    const ip = req.ip || 'desconhecido';
    const now = Date.now();
    if (attempts.size > 10000) {
      for (const [key, entry] of attempts) if (now > entry.resetAt) attempts.delete(key);
    }
    let entry = attempts.get(ip);
    if (!entry || now > entry.resetAt) {
      entry = { count: 0, resetAt: now + windowMs };
      attempts.set(ip, entry);
    }
    entry.count += 1;
    if (entry.count > limit) {
      return res.status(429).json({ error: message });
    }
    return next();
  };
}

const loginRateLimit = createRateLimit(20, 15 * 60 * 1000,
  'Muitas tentativas de login. Tente novamente em alguns minutos.');
const resetRateLimit = createRateLimit(10, 15 * 60 * 1000,
  'Muitas tentativas de redefinição. Tente novamente em alguns minutos.');

const sha256 = (text) => crypto.createHash('sha256').update(text).digest('hex');

function validNewPassword(password) {
  return typeof password === 'string' && password.length >= 8 && password.length <= 128;
}

router.post('/login', loginRateLimit, wrap(async (req, res) => {
  const { email, password } = req.body || {};
  if (!email || !password || typeof email !== 'string' || typeof password !== 'string') {
    return res.status(422).json({ error: 'Informe e-mail e senha.' });
  }
  const user = db.get('SELECT * FROM users WHERE LOWER(email) = LOWER(?) AND active = 1',
    [email.trim()]);
  if (!user || !(await verifyPassword(password, user.password_hash))) {
    return res.status(401).json({ error: 'E-mail ou senha incorretos.' });
  }
  // Regenera a sessão antes de autenticar (defesa contra fixação de sessão).
  req.session.regenerate((err) => {
    if (err) return res.status(500).json({ error: 'Erro interno do servidor.' });
    req.session.userId = user.id;
    req.session.csrfToken = crypto.randomBytes(32).toString('hex');
    auditAuth(req, 'login', user, `Login efetuado por ${user.email}.`);
    return res.json({ user: safeUser(user), csrfToken: req.session.csrfToken });
  });
}));

router.post('/logout', (req, res) => {
  const user = req.session && req.session.userId
    ? db.get('SELECT * FROM users WHERE id = ?', [req.session.userId]) : null;
  if (user) auditAuth(req, 'logout', user, `Logout de ${user.email}.`);
  req.session.destroy(() => {
    res.clearCookie('connect.sid');
    return res.json({ ok: true });
  });
});

router.get('/me', (req, res) => {
  if (!req.session || !req.session.userId) {
    return res.status(401).json({ error: 'Sessão não autenticada.' });
  }
  const user = db.get('SELECT id, name, email, role, active FROM users WHERE id = ?', [req.session.userId]);
  if (!user || Number(user.active ?? 1) !== 1) {
    return res.status(401).json({ error: 'Usuário não encontrado.' });
  }
  return res.json({ user: safeUser(user), csrfToken: ensureCsrfToken(req) });
});

/** Gera link por 1h e envia por e-mail.
 *  Em dev, o link de teste pode voltar na resposta. Em produção, falha não
 *  expõe nem registra o token. */
router.post('/forgot-password', resetRateLimit, wrap(async (req, res) => {
  const email = req.body && typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const user = email ? db.get('SELECT id, name FROM users WHERE LOWER(email) = LOWER(?) AND active = 1', [email]) : null;
  const payload = { message: 'Se o e-mail estiver cadastrado, um link de redefinição foi gerado.' };
  if (!user) return res.json(payload);

  // Invalida tokens anteriores do usuário: só o mais recente vale.
  db.run('DELETE FROM password_resets WHERE user_id = ? AND used_at IS NULL', [user.id]);

  const token = crypto.randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + 60 * 60 * 1000).toISOString(); // 1h
  db.run('INSERT INTO password_resets (user_id, token_hash, expires_at) VALUES (?, ?, ?)',
    [user.id, sha256(token), expiresAt]);

  // Link absoluto: APP_BASE_URL em produção; senão, a própria requisição.
  const base = config.appBaseUrl || `${req.protocol}://${req.get('host')}`;
  const resetUrl = `${base.replace(/\/$/, '')}/login.html?token=${token}`;

  const sent = await sendPasswordResetEmail({ to: email, name: user.name, resetUrl });
  if (!sent) {
    // O token permite trocar a senha: nunca escreva o link nos logs.
    // Em desenvolvimento, o link de teste pode voltar somente na resposta.
    console.warn('[auth] Falha ao enviar e-mail de redefinição. O link não foi registrado.');
    if (!config.isProduction) payload.resetUrl = resetUrl;
  }
  return res.json(payload);
}));

/** Redefine a senha com o token recebido. */
router.post('/reset-password', resetRateLimit, wrap(async (req, res) => {
  const { token, password } = req.body || {};
  if (!token || typeof token !== 'string' || !validNewPassword(password)) {
    return res.status(422).json({ error: 'Token inválido ou senha muito curta (mínimo de 8 caracteres).' });
  }
  const record = db.get(
    'SELECT * FROM password_resets WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?',
    [sha256(token), new Date().toISOString()]);
  if (!record) return res.status(400).json({ error: 'Link inválido ou expirado.' });

  db.run('UPDATE users SET password_hash = ? WHERE id = ?', [await hashPassword(password), record.user_id]);
  // Consome o token usado e invalida qualquer outro do usuário.
  db.run("UPDATE password_resets SET used_at = datetime('now') WHERE user_id = ? AND used_at IS NULL", [record.user_id]);
  return res.json({ message: 'Senha redefinida. Faça login com a nova senha.' });
}));

/** Usuário autenticado altera a própria senha (exige a senha atual). */
router.post('/change-password', requireAuth, wrap(async (req, res) => {
  const { currentPassword, newPassword } = req.body || {};
  if (!validNewPassword(newPassword)) {
    return res.status(422).json({ error: 'A nova senha precisa ter ao menos 8 caracteres.' });
  }
  const user = db.get('SELECT * FROM users WHERE id = ?', [req.session.userId]);
  if (!user || !(await verifyPassword(currentPassword || '', user.password_hash))) {
    return res.status(401).json({ error: 'Senha atual incorreta.' });
  }
  const nextHash = await hashPassword(newPassword);
  const safe = safeUser(user);
  mutate(req, {
    module: 'users', action: 'password_changed', entity: { id: user.id, entity_type: 'user', name: user.name },
    before: safe, after: safe, summary: 'Senha alterada pelo próprio usuário; credencial não registrada.',
  }, () => db.run('UPDATE users SET password_hash = ? WHERE id = ?', [nextHash, user.id]));
  req.session.csrfToken = crypto.randomBytes(32).toString('hex');
  return res.json({ message: 'Senha alterada com sucesso.', csrfToken: req.session.csrfToken });
}));

module.exports = router;
