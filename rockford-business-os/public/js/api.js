'use strict';
/* Cliente HTTP fino: RB.api.get/post/put/patch/del.
   Erros viram { status, error, fields } para as views exibirem mensagens
   (inclusive os campos inválidos vindos do 422 do backend). */

/* Cliente HTTP da API. Lança { status, error, fields } em caso de erro. */
window.RB = window.RB || {};

RB.api = {
  async request(method, path, body) {
    const opts = { method, credentials: 'same-origin', headers: {} };
    if (!['GET', 'HEAD', 'OPTIONS'].includes(method) && RB.csrfToken) {
      opts.headers['X-CSRF-Token'] = RB.csrfToken;
    }
    if (body !== undefined) {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    let res;
    try {
      res = await fetch('/api' + path, opts);
    } catch (e) {
      throw { status: 0, error: 'Sem conexão com o servidor. Verifique se ele está rodando.' };
    }
    if (res.status === 204) return null;
    const data = await res.json().catch(() => ({}));
    if (data && typeof data === 'object' && data.csrfToken) RB.csrfToken = data.csrfToken;
    if (!res.ok) {
      throw { status: res.status, error: data.error || 'Erro inesperado (' + res.status + ').', fields: data.fields || null };
    }
    return data;
  },
  get(path) { return this.request('GET', path); },
  post(path, body) { return this.request('POST', path, body); },
  put(path, body) { return this.request('PUT', path, body); },
  patch(path, body) { return this.request('PATCH', path, body); },
  del(path) { return this.request('DELETE', path); },
};
