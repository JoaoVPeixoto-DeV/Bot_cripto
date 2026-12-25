'use strict';
/* Bootstrap: banco -> seed -> Express.
   Aplica segurança, sessão, CSRF, rotas e erros centralizados. */

const express = require('express');
const session = require('express-session');
const helmet = require('helmet');

const config = require('./src/config');
const db = require('./src/db');
const { seed } = require('./src/seed');
const { requireAuth, csrfProtection } = require('./src/auth');
const { ValidationError } = require('./src/validation');

function createApp() {
  config.validateProductionConfig();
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
  // O express-session lê o cookie; o proxy HTTPS habilita o cookie Secure.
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

  // Healthcheck real: verifica o banco com uma consulta leve.
  // 503 sem stack/detalhes internos quando indisponível.
  app.get('/api/health', (_req, res) => {
    try {
      db.get('SELECT 1 AS ok');
      return res.json({ ok: true });
    } catch {
      return res.status(503).json({ ok: false, error: 'Banco de dados indisponível.' });
    }
  });

  const authRoutes = require('./src/routes/auth.routes');
  app.use('/api/auth', authRoutes);

  const protectedApi = [
    ['/api/users', require('./src/routes/users.routes')],
    ['/api/admin', require('./src/routes/admin.routes')],
    ['/api/clients', require('./src/routes/clients.routes')],
    ['/api/leads', require('./src/routes/leads.routes')],
    ['/api/pipeline', require('./src/routes/pipeline.routes')],
    ['/api/projects', require('./src/routes/projects.routes')],
    ['/api/tasks', require('./src/routes/tasks.routes')],
    ['/api/finances', require('./src/routes/finances.routes')],
    ['/api/proposals', require('./src/routes/proposals.routes')],
    ['/api/calendar', require('./src/routes/calendar.routes')],
    ['/api/audit', require('./src/routes/audit.routes')],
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

  // Validação vira 422; demais erros respondem 500 sem stack ao cliente.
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
  config.validateProductionConfig();
  await db.init();
  await seed(); // Já registra o que foi criado (admin ou demonstração).
  const app = createApp();
  const server = app.listen(port, '0.0.0.0', () => {
    console.log(`[rockford] Servidor em http://localhost:${port}`);
  });
  if (!server.listening) {
    await new Promise((resolve, reject) => {
      server.once('listening', resolve);
      server.once('error', reject);
    });
  }
  return { app, server };
}

if (require.main === module) {
  start().catch((err) => {
    console.error('[rockford] Falha na inicialização:', err);
    process.exit(1);
  });
}

module.exports = { createApp, start };
