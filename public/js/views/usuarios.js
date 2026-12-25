'use strict';
/* Administração de usuários (somente admin).
   Lista todos os acessos (ativos e desativados), cria funcionários,
   edita nome/e-mail/papel/status, redefine senha e exclui quando não há
   projetos ou tarefas vinculados. A própria conta não pode ser
   despromovida/desativada/excluída (o backend reforça a regra). */

RB.views = RB.views || {};
const U = RB.utils;

const ROLE_LABEL = { admin: 'Administrador', operador: 'Funcionário' };

function userFormFields(u, { withPassword = false } = {}) {
  const v = (k) => U.esc(u ? u[k] ?? '' : '');
  return `
    <div class="field"><label>Nome *</label><input name="name" value="${v('name')}" required><span class="err"></span></div>
    <div class="field"><label>E-mail *</label><input name="email" type="email" value="${v('email')}" required><span class="err"></span></div>
    ${withPassword ? `<div class="field"><label>Senha inicial *</label><input name="password" type="password" required autocomplete="new-password"><span class="err"></span></div>` : ''}
    <div class="form-row">
      <div class="field"><label>Papel</label>
        <select name="role">${Object.keys(ROLE_LABEL).map((r) => `<option value="${r}" ${r === (u ? u.role : 'operador') ? 'selected' : ''}>${ROLE_LABEL[r]}</option>`).join('')}</select><span class="err"></span></div>
      ${withPassword ? '' : `<div class="field"><label>Acesso</label>
        <select name="active"><option value="1" ${(u ? u.active : true) ? 'selected' : ''}>Ativo</option><option value="0" ${u && !u.active ? 'selected' : ''}>Desativado</option></select><span class="err"></span></div>`}
    </div>`;
}

RB.views.usuarios = {
  async render(el) {
    el.innerHTML = `
      <div class="page-head">
        <div><h1>Usuários</h1><p>Quem pode entrar no sistema e com qual papel. Somente você (administrador) gerencia acessos.</p></div>
        <button class="btn primary" id="btnNew">+ Novo usuário</button>
      </div>
      <div class="toolbar">
        <div class="search">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/></svg>
          <input id="q" type="search" placeholder="Buscar por nome ou e-mail…" aria-label="Buscar usuários">
        </div>
      </div>
      <div id="listArea">${RB.components.skeleton(5)}</div>`;

    let all = [];
    const area = el.querySelector('#listArea');

    function draw(rows) {
      if (!rows.length) {
        area.innerHTML = RB.components.empty('Nenhum usuário encontrado', 'Ajuste a busca ou crie o primeiro acesso.', '<button class="btn primary" data-new>Novo usuário</button>');
        area.querySelector('[data-new]')?.addEventListener('click', () => openCreate());
        return;
      }
      area.innerHTML = `
        <div class="table-wrap"><table>
          <thead><tr><th>Usuário</th><th>E-mail</th><th>Papel</th><th>Status</th><th>Criado em</th><th style="text-align:right">Ações</th></tr></thead>
          <tbody>${rows.map((u) => `
            <tr>
              <td><b>${U.esc(u.name)}</b>${u.id === RB.currentUser?.id ? ' <span class="small muted">(você)</span>' : ''}</td>
              <td class="muted">${U.esc(u.email)}</td>
              <td><span class="pill ${u.role === 'admin' ? 'blue' : 'gray'}">${ROLE_LABEL[u.role] || U.esc(u.role)}</span></td>
              <td><span class="pill ${u.active ? 'green' : 'red'}"><i></i>${u.active ? 'Ativo' : 'Desativado'}</span></td>
              <td class="muted">${U.fmtDate((u.created_at || '').slice(0, 10))}</td>
              <td><div class="row-actions">
                <button class="btn sm" data-edit="${u.id}">Editar</button>
                <button class="btn sm" data-pass="${u.id}">Senha</button>
                <button class="btn sm danger" data-del="${u.id}">Excluir</button>
              </div></td>
            </tr>`).join('')}</tbody>
        </table></div>`;
      area.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () => openEdit(all.find((x) => x.id === Number(b.dataset.edit)))));
      area.querySelectorAll('[data-pass]').forEach((b) => b.addEventListener('click', () => openReset(all.find((x) => x.id === Number(b.dataset.pass)))));
      area.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', () => openDelete(all.find((x) => x.id === Number(b.dataset.del)))));
    }

    async function load() {
      area.innerHTML = RB.components.skeleton(4);
      try {
        all = await RB.api.get('/users/admin');
        draw(all);
      } catch (err) {
        area.innerHTML = RB.components.empty('Erro ao carregar usuários', err.error || '');
      }
    }

    async function openCreate() {
      await RB.components.openForm({
        title: 'Novo usuário',
        submitLabel: 'Criar usuário',
        fieldsHTML: userFormFields(null, { withPassword: true }),
        onSubmit: async (data) => {
          await RB.api.post('/users', {
            name: data.name,
            email: data.email,
            password: data.password,
            role: data.role || 'operador',
          });
          RB.components.toast('Usuário criado.', 'success');
          load();
        },
      });
    }

    async function openEdit(u) {
      if (!u) return;
      await RB.components.openForm({
        title: `Editar — ${u.name}`,
        submitLabel: 'Salvar alterações',
        fieldsHTML: userFormFields(u),
        onSubmit: async (data) => {
          // A própria conta mantém papel e status (o backend também bloqueia).
          const isSelf = u.id === RB.currentUser?.id;
          await RB.api.put(`/users/${u.id}`, {
            name: data.name,
            email: data.email,
            role: isSelf ? u.role : data.role,
            active: isSelf ? u.active : data.active === '1',
          });
          RB.components.toast('Usuário atualizado.', 'success');
          load();
        },
      });
    }

    async function openReset(u) {
      if (!u) return;
      await RB.components.openForm({
        title: `Redefinir senha — ${u.name}`,
        submitLabel: 'Redefinir senha',
        fieldsHTML: `
          <div class="field"><label>Nova senha (mín. 8 caracteres)</label><input name="password" type="password" required autocomplete="new-password"><span class="err"></span></div>
          <div class="field"><label>Confirmar nova senha</label><input name="confirmPassword" type="password" required autocomplete="new-password"><span class="err"></span></div>`,
        onSubmit: async (data) => {
          if (data.password !== data.confirmPassword) throw { error: 'As senhas não coincidem.' };
          await RB.api.post(`/users/${u.id}/reset-password`, { password: data.password });
          RB.components.toast('Senha redefinida.', 'success');
        },
      });
    }

    async function openDelete(u) {
      if (!u) return;
      const yes = await RB.components.confirm(
        'Excluir usuário?',
        `${u.name} perderá o acesso de forma permanente. Se houver projetos ou tarefas vinculados, desative o acesso em vez de excluir.`,
        'Excluir');
      if (!yes) return;
      try {
        await RB.api.del(`/users/${u.id}`);
        RB.components.toast('Usuário excluído.', 'success');
        load();
      } catch (err) {
        RB.components.toast(err.error || 'Não foi possível excluir.', 'error');
      }
    }

    el.querySelector('#btnNew').addEventListener('click', openCreate);
    el.querySelector('#q').addEventListener('input', U.debounce((e) => {
      const term = e.target.value.trim().toLowerCase();
      draw(term ? all.filter((u) => (u.name + ' ' + u.email).toLowerCase().includes(term)) : all);
    }, 200));
    load();
  },
};
