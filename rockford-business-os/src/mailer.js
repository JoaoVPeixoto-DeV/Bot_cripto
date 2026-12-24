'use strict';
/* Envio de e-mail transacional (hoje: link de redefinição de senha).
   Usa SMTP via nodemailer, configurado por variáveis de ambiente
   (SMTP_HOST, SMTP_PORT, SMTP_SECURE, SMTP_USER, SMTP_PASS, MAIL_FROM).
   Exemplo Gmail: host smtp.gmail.com, porta 587, secure=false e
   SMTP_PASS deve ser uma "senha de aplicativo" do Google (não a senha da conta).
   Se o SMTP não estiver configurado, sendPasswordResetEmail() retorna false
   sem lançar erro — a rota responde de forma genérica e o token fica criado;
   em desenvolvimento (NODE_ENV != production) a rota ainda devolve o link
   para testes locais. */

const nodemailer = require('nodemailer');
const config = require('./config');

function isMailConfigured() {
  return Boolean(config.mail.host && config.mail.user && config.mail.pass);
}

function createTransporter() {
  return nodemailer.createTransport({
    host: config.mail.host,
    port: config.mail.port,
    secure: config.mail.secure,
    auth: { user: config.mail.user, pass: config.mail.pass },
    // Timeouts curtos de propósito: sem eles, um SMTP que aceita a conexão
    // mas não responde deixa a requisição pendurada por minutos e a tela
    // fica presa em "Gerando…". Com isso, no máximo ~23s no pior caso.
    connectionTimeout: 8000,
    greetingTimeout: 8000,
    socketTimeout: 15000,
  });
}

/**
 * Envia o link de redefinição para o e-mail da pessoa.
 * Retorna true somente se o e-mail foi aceito pelo servidor SMTP.
 * Nunca lança: falhas são registradas no log do servidor.
 */
async function sendPasswordResetEmail({ to, name, resetUrl }) {
  if (!isMailConfigured()) {
    console.warn('[mailer] SMTP não configurado; link de redefinição não enviado para', to);
    return false;
  }
  try {
    await createTransporter().sendMail({
      from: config.mail.from,
      to,
      subject: 'Redefina sua senha — Rockford Business OS',
      text:
        `Olá${name ? `, ${name}` : ''}.\n\n` +
        'Recebemos um pedido de redefinição de senha para a sua conta no Rockford Business OS.\n\n' +
        'Use o link abaixo (válido por 1 hora):\n' + resetUrl + '\n\n' +
        'Se você não fez este pedido, ignore este e-mail. Nenhuma alteração foi feita.\n',
      html:
        `<p>Olá${name ? `, <strong>${name}</strong>` : ''}.</p>` +
        '<p>Recebemos um pedido de redefinição de senha para a sua conta no <strong>Rockford Business OS</strong>.</p>' +
        `<p><a href="${resetUrl}">Redefinir minha senha</a> (válido por 1 hora).</p>` +
        '<p style="color:#5b6878;font-size:13px">Se você não fez este pedido, ignore este e-mail. Nenhuma alteração foi feita.</p>',
    });
    return true;
  } catch (err) {
    console.error('[mailer] Falha ao enviar e-mail de redefinição:', err.message);
    return false;
  }
}

module.exports = { isMailConfigured, sendPasswordResetEmail };
