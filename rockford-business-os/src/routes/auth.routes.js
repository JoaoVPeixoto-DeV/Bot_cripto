'use strict';
/* Login, logout, sessão, redefinição e alteração de senha.
   - login: rate limit por IP (20 tentativas / 15 min), regeneração da sessão
     (anti-fixação) e token CSRF novo; apenas usuários ativos entram.
   - forgot-password: gera token aleatório, guarda SÓ o hash SHA-256,
     validade de 1h, uso único e invalida tokens anteriores do usuário;
     resposta sempre genérica (anti-enumeração). Em dev/teste o link volta
     na resposta; em produção ele deve ir por e-mail (integração pendente).
   - reset-password: consome o token e invalida os demais do usuário.
   - change-password: exige a senha atual (usuário autenticado e ativo). */

const express = require('express');
const crypto = require('crypto');
const db = require('../db');
const config = require('../config');
const { sendPasswordResetEmail } = require('../mailer');
const { hashPassword, verifyPassword, requireAuth, ensureCsrfToken, safeUser } = require('../auth');

const router = express.Router();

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

router.post('/login', loginRateLimit, async (req, res) => {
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
    return res.json({ user: safeUser(user), csrfToken: req.session.csrfToken });
  });
});

router.post('/logout', (req, res) => {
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

/** Solicita redefinição de senha. Resposta sempre genérica (anti-enumeração).
 *  O link é enviado por e-mail (SMTP). Sem SMTP configurado, em desenvolvimento
 *  o link volta na resposta para teste local; em produção, nunca é exposto. */
router.post('/forgot-password', resetRateLimit, async (req, res) => {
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
    // Sem SMTP: o link NÃO vai na resposta de produção (evitaria vazamento).
    // Fallback do responsável pelo deploy: o link fica apenas nos logs do
    // servidor (privados) para recuperação manual, válido por 1h.
    console.warn('[auth] E-mail de redefinição não enviado (SMTP não configurado). Link de recuperação (1h):', resetUrl);
    if (!config.isProduction) payload.resetUrl = resetUrl;
  }
  return res.json(payload);
});

/** Redefine a senha com o token recebido. */
router.post('/reset-password', resetRateLimit, async (req, res) => {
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
});

/** Usuário autenticado altera a própria senha (exige a senha atual). */
router.post('/change-password', requireAuth, async (req, res) => {
  const { currentPassword, newPassword } = req.body || {};
  if (!validNewPassword(newPassword)) {
    return res.status(422).json({ error: 'A nova senha precisa ter ao menos 8 caracteres.' });
  }
  const user = db.get('SELECT * FROM users WHERE id = ?', [req.session.userId]);
  if (!user || !(await verifyPassword(currentPassword || '', user.password_hash))) {
    return res.status(401).json({ error: 'Senha atual incorreta.' });
  }
  db.run('UPDATE users SET password_hash = ? WHERE id = ?', [await hashPassword(newPassword), user.id]);
  req.session.csrfToken = crypto.randomBytes(32).toString('hex');
  return res.json({ message: 'Senha alterada com sucesso.', csrfToken: req.session.csrfToken });
});

module.exports = router;
