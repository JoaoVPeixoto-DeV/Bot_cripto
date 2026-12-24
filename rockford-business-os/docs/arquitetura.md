# Rockford Business OS — Arquitetura

> Etapa 0 do método definido no brief. Decisões tomadas **antes** da implementação.

## 1. Análise de requisitos

### 1.1 O que o sistema é
Sistema interno (não produto para clientes finais) de uma equipe de **3 pessoas** de desenvolvimento web, para centralizar: CRM, prospecção (pipeline), projetos, financeiro, tarefas e propostas — acompanhando uma oportunidade do primeiro contato ao recebimento do pagamento.

### 1.2 Ambiguidades encontradas e decisões

| # | Ambiguidade | Decisão |
|---|---|---|
| 1 | "Faturamento mensal" — mês atual? competência ou caixa? | **Caixa**: soma de receitas com `status = 'recebido'` e `paid_date` no mês corrente (UTC-3, fuso da equipe). Documentado na API. |
| 2 | "Taxa de conversão" — qual denominador? | **Fechados / total de leads** (inclui perdidos). Fórmula exibida no dashboard. |
| 3 | Login real ou tela fictícia? | **Autenticação real**: senha com hash `bcryptjs`, sessão de cookie `httpOnly`, rotas protegidas. Nada de login cenográfico. |
| 4 | "Banco relacional" com Node 20 | **SQLite** (relacional) via `sql.js` (WASM puro, sem compilação nativa). Arquivo `data/rockford.db`. Migração futura para PostgreSQL é isolada em `src/db.js`. |
| 5 | Responsável de projeto/tarefa | Referência a `users` (equipe de 3). |
| 6 | Proposta vinculada a quê? | `client_id` obrigatório (conversão lead→cliente é manual: ao fechar um lead, o operador cadastra o cliente). |
| 7 | Valores monetários | Armazenados como **centavos inteiros** (`amount_cents`, `value_cents`) — sem erro de ponto flutuante. |
| 8 | Prospecção → projeto | Sem conversão automática: fechar lead não cria projeto. Fluxo explícito evita dados órfãos. |
| 9 | Gráficos | SVG gerado à mão (sem CDN/biblioteca externa) — funciona offline e no preview. |
| 10 | Datas | ISO `YYYY-MM-DD` no banco; exibição `dd/mm/aaaa` no front (pt-BR). |

## 2. Arquitetura

```
┌──────────────┐     REST JSON      ┌─────────────────────────┐
│  public/     │  ───────────────▶  │  server.js (Express)    │
│  SPA vanilla │  ◀───────────────  │  routes/ (1 por módulo) │
│  HTML/CSS/JS │   sessão cookie    │  validation.js          │
└──────────────┘                    │  auth.js (middleware)   │
                                    └──────────┬──────────────┘
                                               │ sql.js (SQLite)
                                    ┌──────────▼──────────────┐
                                    │ data/rockford.db        │
                                    └─────────────────────────┘
```

- **Interface**: SPA em vanilla JS (sem framework), roteamento por hash, views por módulo em `public/js/views/`.
- **Lógica de negócio**: rotas + `validation.js` (validação server-side) + agregações do dashboard em SQL.
- **Persistência**: `src/db.js` (schema, conexão, gravação do arquivo). Nenhuma outra camada toca o banco diretamente.
- **Serviços/segurança**: `src/auth.js` (hash, sessão, `requireAuth`, `requireAdmin`, CSRF); `src/mailer.js` (envio do link de redefinição por SMTP, configurado por `SMTP_*`/`MAIL_FROM`; sem SMTP, o link só volta na resposta em desenvolvimento); escape de HTML no front; consultas parametrizadas. Papéis: `admin` (administrador inicial: joaoovpeixoto@gmail.com) gerencia usuários; `operador` é o funcionário.
- **Banco inicial**: `src/seed.js` cria, na primeira execução, apenas o administrador (senha via `JOAO_PASSWORD`). Os dados de demonstração (funcionários + 10 clientes, 15 leads, 5 projetos, 20 tarefas, 10 lançamentos, 5 propostas) só entram com `SEED_DEMO=true`.
- **Configuração**: `src/config.js` lendo `process.env` (porta, segredo de sessão, caminho do DB, senha inicial de seed). Nenhuma credencial em código.

### Fluxo de navegação
`#/login` → (autenticado) → `#/dashboard` | `#/clientes` | `#/prospeccao` | `#/projetos` | `#/financeiro` | `#/tarefas` | `#/propostas`
Sidebar fixa à esquerda; em telas < 900px vira gaveta com botão hambúrguer. Toda view carrega dados via API; estados: loading → conteúdo / vazio / erro.

## 3. Modelo de dados (SQLite)

```sql
users      (id, name, email UNIQUE, password_hash, role, active, created_at)
clients    (id, name, company, email, phone, city, status, origin, notes, created_at, updated_at)
           status ∈ {ativo, prospect, inativo}
leads      (id, name, company, email, phone, city, stage, score 0–100, source,
            digital_eval, needs, first_contact_at, notes, created_at, updated_at)
           stage ∈ {novo, pesquisa, contato, negociacao, proposta, fechado, perdido}
projects   (id, name, client_id → clients, description, value_cents,
            start_date, due_date, status, responsible_id → users, created_at, updated_at)
           status ∈ {planejamento, desenvolvimento, revisao, aguardando_cliente, concluido}
tasks      (id, title, description, project_id → projects (nullable), assignee_id → users,
            priority ∈ {baixa, media, alta}, due_date, status ∈ {pendente, feito}, created_at, updated_at)
finances   (id, type ∈ {receita, despesa}, category, description, amount_cents,
            status ∈ {pendente, recebido, pago, cancelado}, due_date, paid_date,
            client_id (nullable), project_id (nullable), created_at, updated_at)
proposals  (id, client_id → clients, title, service, scope, deliverables, estimated_days,
            value_cents, terms, valid_until, status ∈ {rascunho, enviada, aceita, recusada},
            created_at, updated_at)
```

Regras de integridade aplicadas no front e no back: clientes com projetos não podem ser excluídos (retorna 409); leads `fechado`/`perdido` saem do funil ativo; financeiro aceita `client_id`/`project_id` apenas se existirem.

## 4. Estrutura de pastas

```
rockford-business-os/
├── README.md
├── package.json
├── .env.example
├── .gitignore
├── server.js                  # bootstrap: app, sessão, rotas, estáticos
├── src/
│   ├── config.js              # env + constantes
│   ├── db.js                  # SQLite (sql.js), schema, persist()
│   ├── seed.js                # usuários + dados de demonstração
│   ├── validation.js          # validadores server-side
│   ├── auth.js                # bcrypt + middleware requireAuth
│   └── routes/
│       ├── auth.routes.js
│       ├── clients.routes.js
│       ├── leads.routes.js
│       ├── projects.routes.js
│       ├── tasks.routes.js
│       ├── finances.routes.js
│       ├── proposals.routes.js
│       └── dashboard.routes.js
├── public/
│   ├── index.html             # shell: sidebar, topbar, <main>
│   ├── css/main.css           # design system (tokens, componentes)
│   └── js/
│       ├── app.js             # roteador + layout
│       ├── api.js            # cliente HTTP + tratamento de 401
│       ├── utils.js          # moeda, datas, escapeHtml, debounce
│       ├── components.js     # modal, confirm, toast, empty, skeleton
│       └── views/            # dashboard, clientes, prospeccao, projetos,
│                              # financeiro, tarefas, propostas
├── tests/api.test.js          # node:test + fetch (CRUD, cálculos, auth)
└── docs/arquitetura.md        # este documento
```

## 5. Riscos técnicos

| Risco | Impacto | Mitigação |
|---|---|---|
| `sql.js` mantém o banco em memória e grava o arquivo a cada escrita | Perda se o processo cair no meio da gravação | Gravação síncrona + escrita atômica (tmp + rename). Aceitável para v1 (3 usuários). |
| Sessões em memória (`express-session` MemoryStore) | Sessões perdidas ao reiniciar | Documentado; próximo passo: store em SQLite. |
| SPA sem build: regressões de JS | Erro quebra a view | `node --check` em todos os JS + testes de API. |
| Drag-and-drop do Kanban em mobile | UX ruim | Fallback: campo "mover para" em cada card. |
| `bcryptjs` é mais lento que nativo | Login ~200 ms | Aceitável (3 usuários). |
| Senha padrão de seed | Conta fraca se esquecida | `.env` define `SEED_USER_PASSWORD`; README exige troca. |

## 6. Critérios de aceite mapeados

| Critério | Como será verificado |
|---|---|
| Funciona localmente | `npm start` + smoke test com `curl` |
| Persiste após reinício | DB em arquivo; teste reinicializa a conexão e relê os dados |
| Módulos integrados | FKs + joins (projeto→cliente, tarefa→projeto, financeiro→projeto/cliente) |
| Formulários funcionam | CRUD completo testado via API e exercido no front |
| Cálculos corretos | Testes de dashboard/financeiro com valores esperados |
| Navegação completa | Roteador + sidebar; 401 → login |
| Responsivo | Layout adaptativo + teste visual em 390px |
| Sem botões mortos | Auditoria manual view a view |
| Expansível | Camadas separadas (routes/db/validation/views) |
