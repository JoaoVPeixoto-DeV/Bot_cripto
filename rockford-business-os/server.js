'use strict';
/* Ponto de entrada do sistema.
   Fluxo de boot: 1) init do banco (SQLite via sql.js) -> 2) seed, se o banco
   estiver vazio -> 3) sobe o Express.
   O Express aplica helmet com CSP estrita, JSON (limite 1MB), sessão de
   cookie httpOnly + SameSite=lax, proteção CSRF, rotas de auth (públicas) e
   APIs protegidas (requireAuth; gestão de usuários exige admin), arquivos
   estáticos de public/ e tratamento centralizado de erros (422 para
   validação, 500 genérico para o resto — sem stack ao cliente). */

const express = require('express');
const session = require('express-session');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');

const config = require('./src/config');
const db = require('./src/db');
const { seed } = require('./src/seed');
const { requireAuth, csrfProtection } = require('./src/auth');
const { ValidationError } = require('./src/validation');

function createApp() {
  const app = express();
  app.disable('x-powered-by');

  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"], // atributos style="..." das views
        imgSrc: ["'self'", 'data:'],
        fontSrc: ["'self'"],
        connectSrc: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        frameAncestors: ["'none'"],
        formAction: ["'self'"],
      },
    },
    referrerPolicy: { policy: 'no-referrer' },
    crossOriginOpenerPolicy: { policy: 'same-origin' },
  }));

  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());
  // Em produção o app costuma ficar atrás de proxy HTTPS (Render/Heroku):
  // confiar no X-Forwarded-Proto para que `req.secure` seja true e o
  // cookie de sessão Secure seja emitido.
  if (process.env.NODE_ENV === 'production') app.set('trust proxy', 1);
  app.use(session({
    secret: config.sessionSecret,
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      maxAge: 8 * 60 * 60 * 1000,
    },
  }));
  app.use(csrfProtection);

  app.get('/api/health', (_req, res) => res.json({ ok: true }));

  const authRoutes = require('./src/routes/auth.routes');
  app.use('/api/auth', authRoutes);

  const protectedApi = [
    ['/api/users', require('./src/routes/users.routes')],
    ['/api/clients', require('./src/routes/clients.routes')],
    ['/api/leads', require('./src/routes/leads.routes')],
    ['/api/projects', require('./src/routes/projects.routes')],
    ['/api/tasks', require('./src/routes/tasks.routes')],
    ['/api/finances', require('./src/routes/finances.routes')],
    ['/api/proposals', require('./src/routes/proposals.routes')],
    ['/api/dashboard', require('./src/routes/dashboard.routes')],
  ];
  for (const [mount, router] of protectedApi) {
    app.use(mount, requireAuth, router);
  }

  app.get('/', (_req, res) => res.redirect('/dashboard.html'));

  app.use(express.static(config.publicDir, {
    maxAge: 0,
    setHeaders: (res, filePath) => {
      if (String(filePath).endsWith('.html')) res.setHeader('Cache-Control', 'no-store');
    },
  }));

  app.use('/api', (_req, res) => res.status(404).json({ error: 'Recurso não encontrado.' }));
  app.use((_req, res) => res.status(404).send('Página não encontrada.'));

  // Erros: validação vira 422 com campos; demais viram 500 genérico (sem stack ao cliente).
  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => {
    if (err instanceof ValidationError) {
      return res.status(422).json({ error: 'Dados inválidos.', fields: err.fields });
    }
    if (err.type === 'entity.parse.failed') {
      return res.status(400).json({ error: 'JSON inválido.' });
    }
    if (err.type === 'entity.too.large' || err.status === 413) {
      return res.status(413).json({ error: 'Conteúdo muito grande.' });
    }
    // eslint-disable-next-line no-console
    console.error(err);
    return res.status(500).json({ error: 'Erro interno do servidor.' });
  });

  return app;
}

async function start(port = config.port) {
  await db.init();
  await seed(); // Já registra o que foi criado (admin ou demonstração).
  const app = createApp();
  const server = app.listen(port, () => {
    console.log(`[rockford] Servidor em http://localhost:${port}`);
  });
  return { app, server };
}

if (require.main === module) {
  start().catch((err) => {
    console.error('[rockford] Falha na inicialização:', err);
    process.exit(1);
  });
}

module.exports = { createApp, start };
