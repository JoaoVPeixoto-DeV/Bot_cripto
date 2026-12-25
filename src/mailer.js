'use strict';
/* Recuperação por Brevo (HTTPS) ou SMTP local.
   Tokens e links nunca são registrados em logs. */

const nodemailer = require('nodemailer');
const config = require('./config');

const BREVO_API_URL = 'https://api.brevo.com/v3/smtp/email';

function isMailConfigured() {
  return Boolean(process.env.BREVO_API_KEY || (config.mail.host && config.mail.user && config.mail.pass));
}

function createTransporter() {
  return nodemailer.createTransport({
    host: config.mail.host,
    port: config.mail.port,
    secure: config.mail.secure,
    auth: { user: config.mail.user, pass: config.mail.pass },
    // Timeouts evitam requisições presas por SMTP indisponível.
    connectionTimeout: 8000,
    greetingTimeout: 8000,
    socketTimeout: 15000,
  });
}

function resetEmailContent({ name, resetUrl }) {
  const greeting = name ? `Olá${`, ${name}`}` : 'Olá';
  return {
    subject: 'Redefina sua senha — Rockford Business OS',
    text:
      `${greeting}.\n\n` +
      'Recebemos um pedido de redefinição de senha para a sua conta no Rockford Business OS.\n\n' +
      'Use o link abaixo (válido por 1 hora):\n' + resetUrl + '\n\n' +
      'Se você não fez este pedido, ignore este e-mail. Nenhuma alteração foi feita.\n',
    html:
      `<p>${greeting}.</p>` +
      '<p>Recebemos um pedido de redefinição de senha para a sua conta no <strong>Rockford Business OS</strong>.</p>' +
      `<p><a href="${resetUrl}">Redefinir minha senha</a> (válido por 1 hora).</p>` +
      '<p style="color:#5b6878;font-size:13px">Se você não fez este pedido, ignore este e-mail. Nenhuma alteração foi feita.</p>',
  };
}

/** Envia pelo Brevo; retorna false em caso de falha. */
async function sendViaBrevo({ to, name, resetUrl }) {
  const content = resetEmailContent({ name, resetUrl });
  // O remetente precisa estar verificado na conta Brevo.
  const senderEmail = process.env.EMAIL_FROM || config.mail.user;
  if (!senderEmail) {
    console.warn('[mailer] Brevo configurado, mas EMAIL_FROM/SMTP_USER ausente; e-mail não enviado para', to);
    return false;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const res = await fetch(BREVO_API_URL, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'api-key': process.env.BREVO_API_KEY,
        'Content-Type': 'application/json',
        accept: 'application/json',
      },
      body: JSON.stringify({
        sender: { name: 'Rockford Business OS', email: senderEmail },
        to: [{ email: to, ...(name ? { name } : {}) }],
        subject: content.subject,
        htmlContent: content.html,
        textContent: content.text,
      }),
    });
    if (!res.ok) {
      // Não registre o corpo da resposta.
      console.error(`[mailer] Falha ao enviar e-mail (Brevo, status ${res.status}).`);
      return false;
    }
    return true;
  } catch {
    console.error('[mailer] Falha ao enviar e-mail (Brevo).');
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/** Retorna true somente se o provedor aceitou; falhas não lançam. */
async function sendPasswordResetEmail({ to, name, resetUrl }) {
  if (process.env.BREVO_API_KEY) return sendViaBrevo({ to, name, resetUrl });
  if (!isMailConfigured()) {
    console.warn('[mailer] SMTP não configurado; link de redefinição não enviado para', to);
    return false;
  }
  try {
    const content = resetEmailContent({ name, resetUrl });
    await createTransporter().sendMail({
      from: config.mail.from,
      to,
      subject: content.subject,
      text: content.text,
      html: content.html,
    });
    return true;
  } catch {
    console.error('[mailer] Falha ao enviar e-mail SMTP.');
    return false;
  }
}

module.exports = { isMailConfigured, sendPasswordResetEmail };
