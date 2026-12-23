'use strict';
/* Autenticação, autorização e proteção CSRF.
   - Senhas com hash bcrypt (nunca em texto puro); sessão de cookie httpOnly.
   - requireAuth verifica a sessão E o usuário no banco (ativo), então um
     funcionário desativado perde o acesso mesmo com a sessão antiga.
   - requireAdmin é o portão das rotas de gestão de usuários.
   - csrfProtection exige o token da sessão em requisições mutáveis de API;
     o token é gerado no login e devolvido em /me para o front (RB.csrfToken). */

const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const config = require('./config');
const db = require('./db');

async function hashPassword(plain) {
  return bcrypt.hash(plain, 10);
}

async function verifyPassword(plain, hash) {
  return bcrypt.compare(plain, hash);
}

/** Projeção pública de um usuário: nunca inclui o hash da senha. */
function safeUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    active: row.active === undefined ? true : Number(row.active) === 1,
    ...(row.created_at ? { created_at: row.created_at } : {}),
  };
}

function loadSessionUser(req) {
  if (!req.session || !req.session.userId) return null;
  const user = db.get('SELECT id, name, email, role, active FROM users WHERE id = ?', [req.session.userId]);
  return user && Number(user.active ?? 1) === 1 ? user : null;
}

function requireAuth(req, res, next) {
  const user = loadSessionUser(req);
  if (!user) {
    if (req.session) req.session.destroy(() => {});
    return res.status(401).json({ error: 'Sessão não autenticada.' });
  }
  req.user = safeUser(user);
  return next();
}

function requireAdmin(req, res, next) {
  const user = loadSessionUser(req);
  if (!user) {
    if (req.session) req.session.destroy(() => {});
    return res.status(401).json({ error: 'Sessão não autenticada.' });
  }
  if (user.role !== 'admin') {
    return res.status(403).json({ error: 'Acesso restrito ao administrador.' });
  }
  req.user = safeUser(user);
  return next();
}

function currentUser(req) {
  return req.user || null;
}

function ensureCsrfToken(req) {
  if (!req.session) return null;
  if (!req.session.csrfToken) {
    req.session.csrfToken = crypto.randomBytes(32).toString('hex');
  }
  return req.session.csrfToken;
}

function csrfProtection(req, res, next) {
  const method = (req.method || 'GET').toUpperCase();
  if (['GET', 'HEAD', 'OPTIONS'].includes(method)) return next();
  // Endpoints públicos de auth (login, esqueci minha senha, redefinição)
  // não têm sessão ainda; o cookie SameSite=lax já dificulta CSRF aqui.
  // Qualquer requisição mutável com sessão exige o token.
  if (!req.session || !req.session.userId) return next();
  const expected = req.session.csrfToken || '';
  const provided = req.get('x-csrf-token') || '';
  const ok = expected.length > 0 && provided.length === expected.length
    && crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(provided));
  if (!ok) return res.status(403).json({ error: 'Token de segurança inválido. Recarregue a página e tente de novo.' });
  return next();
}

module.exports = {
  hashPassword,
  verifyPassword,
  requireAuth,
  requireAdmin,
  currentUser,
  safeUser,
  ensureCsrfToken,
  csrfProtection,
  config,
};
