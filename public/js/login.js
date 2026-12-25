'use strict';
/* Tela de login em 3 estados: entrar, "esqueci minha senha" e redefinição
   (quando a URL traz ?token=...). Sem shell: é a única página pública. */

/**
 * Tela de login: três estados — login, "esqueci minha senha" e redefinição
 * (quando a URL traz ?token=...). Sem backend, o shell não é carregado aqui.
 */
(function () {
  const U = RB.utils;
  const app = document.getElementById('app');

  function shell(content) {
    return `<div class="login-screen"><div class="login-card">
      <div class="brand">
        <div class="brand-mark">R</div>
        <div class="brand-name">ROCKFORD<small>BUSINESS OS</small></div>
      </div>${content}</div></div><div id="toasts"></div>`;
  }

  function showLogin() {
    app.innerHTML = shell(`
      <h1 style="font-size:20px;margin-bottom:6px">Entrar no sistema</h1>
      <p class="muted" style="margin:0 0 20px">Use as credenciais da equipe.</p>
      <div class="login-error" id="loginError" role="alert"></div>
      <form id="loginForm" novalidate>
        <div class="field"><label for="email">E-mail</label><input id="email" name="email" type="email" autocomplete="username" required autofocus></div>
        <div class="field"><label for="password">Senha</label><input id="password" name="password" type="password" autocomplete="current-password" required></div>
        <button class="btn primary" type="submit" style="width:100%">Entrar</button>
      </form>
      <p style="margin-top:14px"><button class="btn ghost" id="toForgot" type="button">Esqueci minha senha</button></p>`);
    app.querySelector('#toForgot').addEventListener('click', showForgot);
    app.querySelector('#loginForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const errEl = app.querySelector('#loginError');
      errEl.classList.remove('show');
      const form = e.target;
      const btn = form.querySelector('button');
      btn.disabled = true; btn.textContent = 'Entrando…';
      try {
        await RB.api.post('/auth/login', { email: form.email.value.trim(), password: form.password.value });
        location.replace('/dashboard.html');
      } catch (err) {
        btn.disabled = false; btn.textContent = 'Entrar';
        errEl.textContent = err.status === 404
          ? 'Backend não encontrado (404). Rode o servidor com "npm start" e acesse http://localhost:3000.'
          : (err.error || 'Falha no login.');
        errEl.classList.add('show');
      }
    });
  }

  function showForgot() {
    app.innerHTML = shell(`
      <h1 style="font-size:20px;margin-bottom:6px">Redefinir senha</h1>
      <p class="muted" style="margin:0 0 20px">Informe o e-mail cadastrado. Se ele existir, geraremos um link de redefinição válido por 1 hora.</p>
      <div class="login-error" id="forgotMsg" role="alert"></div>
      <div id="forgotResult" style="display:none;margin-bottom:14px">
        <p class="muted small" style="margin:0 0 8px">Link de teste (apenas em desenvolvimento, sem envio por e-mail):</p>
        <p style="margin:0;word-break:break-all"><a href="#" id="resetLink"></a></p>
      </div>
      <form id="forgotForm" novalidate>
        <div class="field"><label for="email">E-mail</label><input id="email" name="email" type="email" required autofocus></div>
        <button class="btn primary" type="submit" style="width:100%">Gerar link de redefinição</button>
      </form>
      <p style="margin-top:14px"><button class="btn ghost" id="backLogin" type="button">Voltar ao login</button></p>`);
    app.querySelector('#backLogin').addEventListener('click', showLogin);
    app.querySelector('#forgotForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const form = e.target;
      const btn = form.querySelector('button');
      btn.disabled = true; btn.textContent = 'Gerando…';
      try {
        const data = await RB.api.post('/auth/forgot-password', { email: form.email.value.trim() });
        btn.disabled = false; btn.textContent = 'Gerar link de redefinição';
        if (data.resetUrl) {
          const link = app.querySelector('#resetLink');
          link.href = data.resetUrl;
          link.textContent = data.resetUrl;
          app.querySelector('#forgotResult').style.display = 'block';
        } else {
          const msg = app.querySelector('#forgotMsg');
          msg.textContent = data.message;
          msg.classList.add('show');
        }
      } catch (err) {
        btn.disabled = false; btn.textContent = 'Gerar link de redefinição';
        const msg = app.querySelector('#forgotMsg');
        msg.textContent = err.error || 'Não foi possível gerar o link.';
        msg.classList.add('show');
      }
    });
  }

  function showReset(token) {
    app.innerHTML = shell(`
      <h1 style="font-size:20px;margin-bottom:6px">Nova senha</h1>
      <p class="muted" style="margin:0 0 20px">Defina a nova senha da sua conta (mínimo de 8 caracteres).</p>
      <div class="login-error" id="resetMsg" role="alert"></div>
      <form id="resetForm" novalidate>
        <div class="field"><label for="newPassword">Nova senha</label><input id="newPassword" name="newPassword" type="password" required autofocus></div>
        <div class="field"><label for="confirmPassword">Confirmar nova senha</label><input id="confirmPassword" name="confirmPassword" type="password" required></div>
        <button class="btn primary" type="submit" style="width:100%">Redefinir senha</button>
      </form>
      <p style="margin-top:14px"><button class="btn ghost" id="backLogin" type="button">Voltar ao login</button></p>`);
    app.querySelector('#backLogin').addEventListener('click', showLogin);
    app.querySelector('#resetForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const form = e.target;
      const msg = app.querySelector('#resetMsg');
      msg.classList.remove('show');
      if (form.newPassword.value !== form.confirmPassword.value) {
        msg.textContent = 'As senhas não coincidem.'; msg.classList.add('show'); return;
      }
      try {
        const data = await RB.api.post('/auth/reset-password', { token, password: form.newPassword.value });
        RB.components.toast(data.message || 'Senha redefinida.', 'success');
        showLogin();
      } catch (err) {
        msg.textContent = err.error || 'Não foi possível redefinir a senha.';
        msg.classList.add('show');
      }
    });
  }

  document.addEventListener('DOMContentLoaded', async () => {
    const token = new URLSearchParams(location.search).get('token');
    if (token) { showReset(token); return; }
    // Já autenticado? Não mostrar login (e não deixar a tela pública
    // disparar POSTs sem CSRF com cookie de sessão ativo).
    try {
      await RB.api.get('/auth/me');
      location.replace('/dashboard.html');
      return;
    } catch { /* sem sessão: segue para o formulário de login */ }
    showLogin();
  });
})();
