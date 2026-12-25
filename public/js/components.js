'use strict';
/* Componentes de UI reutilizáveis:
   - toast(): feedback visual (sucesso/erro) no canto superior direito.
   - openForm(): modal com formulário; devolve true se salvou, false se cancelou.
     Erros de campo (422) são marcados no formulário automaticamente.
   - confirm(): diálogo de confirmação para ações destrutivas.
   - empty()/skeleton(): estados vazios e carregamento. */

/* Componentes de UI: toast, modal de formulário, confirmação, estados vazios. */

RB.components = {
  toast(message, type) {
    const host = document.getElementById('toasts');
    if (!host) return;
    const el = document.createElement('div');
    el.className = 'toast ' + (type || '');
    el.textContent = message;
    host.appendChild(el);
    setTimeout(() => { el.style.opacity = '0'; setTimeout(() => el.remove(), 300); }, 3600);
  },

  /**
   * Abre um modal com formulário. onSubmit(FormData -> objeto) deve retornar uma
   * Promise. Resolve true se salvou, false se cancelou.
   */
  openForm({ title, fieldsHTML, onSubmit, onMount, wide, submitLabel }) {
    return new Promise((resolve) => {
      const overlay = document.createElement('div');
      overlay.className = 'overlay';
      overlay.innerHTML = `
        <div class="modal ${wide ? 'wide' : ''}" role="dialog" aria-modal="true" aria-label="${RB.utils.esc(title)}">
          <div class="modal-head"><h2>${RB.utils.esc(title)}</h2>
            <button class="icon-btn" data-close aria-label="Fechar">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 6l12 12M18 6L6 18"/></svg>
            </button></div>
          <form class="modal-body" id="modalForm" novalidate>
            ${fieldsHTML}
            <p id="modalError" style="color:var(--red);font-size:13px;min-height:1em;margin:0"></p>
          </form>
          <div class="modal-foot">
            <button class="btn" data-close>Cancelar</button>
            <button class="btn primary" id="modalSubmit" type="submit" form="modalForm">${RB.utils.esc(submitLabel || 'Salvar')}</button>
          </div>
        </div>`;
      document.body.appendChild(overlay);
      const form = overlay.querySelector('#modalForm');
      const submitBtn = overlay.querySelector('#modalSubmit');
      // Hook opcional para wire-up de campos após o HTML entrar no DOM
      // (ex.: select que preenche outro campo). Recebe o form.
      if (typeof onMount === 'function') { try { onMount(form); } catch (err) { console.error(err); } }
      const done = (value) => { overlay.remove(); resolve(value); };
      overlay.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => done(false)));
      overlay.addEventListener('mousedown', (e) => { if (e.target === overlay) done(false); });
      const onEsc = (e) => { if (e.key === 'Escape') { document.removeEventListener('keydown', onEsc); done(false); } };
      document.addEventListener('keydown', onEsc);

      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        submitBtn.disabled = true;
        submitBtn.textContent = 'Salvando…';
        const data = {};
        new FormData(form).forEach((v, k) => { data[k] = v; });
        try {
          await onSubmit(data, form);
          document.removeEventListener('keydown', onEsc);
          done(true);
        } catch (err) {
          submitBtn.disabled = false;
          submitBtn.textContent = submitLabel || 'Salvar';
          const msgEl = overlay.querySelector('#modalError');
          if (err && err.fields) {
            for (const [field, message] of Object.entries(err.fields)) {
              const wrap = form.querySelector(`[name="${field}"]`)?.closest('.field');
              if (wrap) {
                wrap.classList.add('invalid');
                const errEl = wrap.querySelector('.err');
                if (errEl) errEl.textContent = message;
              }
            }
            msgEl.textContent = err.error || 'Corrija os campos destacados.';
          } else {
            msgEl.textContent = (err && err.error) || 'Não foi possível salvar.';
          }
        }
      });
      const first = form.querySelector('input, select, textarea');
      if (first) first.focus();
    });
  },

  confirm(title, message, confirmLabel) {
    return new Promise((resolve) => {
      const overlay = document.createElement('div');
      overlay.className = 'overlay';
      overlay.innerHTML = `
        <div class="modal" role="alertdialog" aria-modal="true" style="max-width:440px">
          <div class="modal-head"><h2>${RB.utils.esc(title)}</h2></div>
          <div class="modal-body"><p style="margin:0">${RB.utils.esc(message)}</p></div>
          <div class="modal-foot">
            <button class="btn" data-no>Cancelar</button>
            <button class="btn danger" data-yes>${RB.utils.esc(confirmLabel || 'Excluir')}</button>
          </div>
        </div>`;
      document.body.appendChild(overlay);
      overlay.querySelector('[data-no]').addEventListener('click', () => { overlay.remove(); resolve(false); });
      overlay.querySelector('[data-yes]').addEventListener('click', () => { overlay.remove(); resolve(true); });
      overlay.addEventListener('mousedown', (e) => { if (e.target === overlay) { overlay.remove(); resolve(false); } });
    });
  },

  empty(title, description, actionHTML) {
    return `<div class="empty"><b>${RB.utils.esc(title)}</b>${RB.utils.esc(description || '')}${actionHTML ? `<div style="margin-top:14px">${actionHTML}</div>` : ''}</div>`;
  },

  skeleton(count) {
    return Array.from({ length: count || 4 }).map(() => '<div class="skel"></div>').join('');
  },
};
