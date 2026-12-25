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
| 4 | "Banco relacional" com Node 20 | **SQLite** (relacional) via `sql.js` (WASM puro, sem compilação nativa). Arquivo `data/rockford.db`. PostgreSQL é apenas uma decisão de longo prazo, fora desta entrega. |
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
│  Multi-página │  ◀───────────────  │  routes/ (1 por módulo) │
│  HTML/CSS/JS │   sessão cookie    │  validation.js          │
└──────────────┘                    │  auth.js (middleware)   │
                                    └──────────┬──────────────┘
                                               │ sql.js (SQLite)
                                    ┌──────────▼──────────────┐
                                    │ data/rockford.db        │
                                    └─────────────────────────┘
```

- **Interface**: páginas HTML reais em vanilla JS, com views por módulo em `public/js/views/`.
- **Lógica de negócio**: rotas + `validation.js` (validação server-side) + agregações do dashboard em SQL.
- **Persistência**: `src/db.js` (schema, conexão, gravação do arquivo). Nenhuma outra camada toca o banco diretamente.
- **Serviços/segurança**: `src/auth.js` (hash, sessão, RBAC e CSRF); `src/mailer.js` (Brevo por API HTTPS ou SMTP local). O token de recuperação nunca vai para logs. Consultas são parametrizadas e o front escapa HTML.
- **Banco inicial**: `src/seed.js` cria, na primeira execução, apenas o administrador (senha via `JOAO_PASSWORD`). Os dados de demonstração (funcionários + 10 clientes, 15 leads, 5 projetos, 20 tarefas, 10 lançamentos, 5 propostas) só entram com `SEED_DEMO=true`.
- **Configuração**: `src/config.js` lê `process.env`. Em produção exige `SESSION_SECRET` forte, `APP_BASE_URL` HTTPS e `JOAO_PASSWORD` no primeiro seed. `SEED_DEMO=true` é bloqueado em produção; opt-in explícito com `ALLOW_DEMO_IN_PRODUCTION=true` + senha forte de operadores.
- **Convenção de datas**: `parseTimestamp()` (src/time.js) lê string ingênua como UTC — toda escrita de horário converte local (São Paulo) → UTC na rota; a API devolve `*_local` para formulários. Datas puras (AAAA-MM-DD) ficam sem fuso.
- **Audit Log**: autoria sempre da sessão (req.user), snapshots com scrub de segredos, operação+log na mesma transação, triggers SQL de imutabilidade. Leitura compartilhada para qualquer usuário autenticado (decisão para equipe de 3; documentada no README). Login/logout auditados em module=auth; falhas de login não são auditadas (anti-enumeração + rate limit).
- **Lembretes**: `reminder_at` alimenta aviso in-app (banner com dispensa em localStorage por usuário+evento+horário). Nenhuma entrega externa acontece — o sistema nunca afirma envio.

### Fluxo de navegação
`/login.html` → `/dashboard.html` | `/atividade.html` | `/clientes.html` | `/pipeline.html` | `/calendario.html` | `/projetos.html` | `/financeiro.html` | `/tarefas.html` | `/propostas.html`
A sidebar abre cada página real; em telas < 900px vira gaveta. As views carregam dados pela API. `/prospeccao.html` (link antigo) redireciona para `/pipeline.html`.

## 3. Modelo de dados (SQLite)

```sql
users      (id, name, email UNIQUE, password_hash, role, active, created_at)
clients    (id, name, company, email, phone, city, status, origin, notes, created_at, updated_at)
           status ∈ {ativo, prospect, inativo}
leads      (id, name, company, email, phone, city, stage, stage_original, stage_entered_at,
            score 0–100, source, digital_eval, needs, first_contact_at, notes,
            estimated_value_cents, negotiated_value_cents, responsible_id → users,
            next_contact_at, loss_reason, service_desired, client_id → clients (nullable),
            created_at, updated_at)
           stage ∈ {novo, contato, qualificado, reuniao_briefing, proposta, negociacao, fechado, perdido}
           (legado 'pesquisa' migra para 'novo' com stage_original='pesquisa')
projects   (id, name, client_id → clients, description, value_cents,
            start_date, due_date, status, responsible_id → users, created_at, updated_at)
           status ∈ {planejamento, desenvolvimento, revisao, aguardando_cliente, concluido}
tasks      (id, title, description, project_id → projects (nullable), assignee_id → users,
            priority ∈ {baixa, media, alta}, due_date, status ∈ {pendente, feito}, created_at, updated_at)
finances   (id, type ∈ {receita, despesa}, category, description, amount_cents,
            status ∈ {pendente, recebido, pago, cancelado}, due_date, paid_date,
            client_id (nullable), project_id (nullable), created_at, updated_at)
proposals  (id, client_id → clients, lead_id → leads (nullable), title, service, scope,
            deliverables, estimated_days, value_cents, terms, valid_until,
            status ∈ {rascunho, enviada, aceita, recusada}, created_at, updated_at)
calendar_events (id, title, description, start_at, end_at, all_day, responsible_id → users,
            category ∈ {comercial, projeto, tarefa, interno},
            status ∈ {agendado, confirmado, concluido, cancelado}, reminder_at,
            lead_id/client_id/project_id/task_id/proposal_id (origem, nullable),
            source_type/source_id (preenchido só em eventos de demonstração),
            is_demo, created_at, updated_at)
audit_logs (id, ts, actor_user_id, actor_name, actor_role, module, action, entity_type,
            entity_id, entity_label, summary, before_json, after_json, request_id)
           módulos de leads: 'leads' (canônico) e 'pipeline' (histórico imutável;
           o filtro module=leads cobre os dois). Todas as tabelas de domínio têm
           is_demo INTEGER NOT NULL DEFAULT 0 — registros do seed vêm marcados.
```

Regras de integridade: cliente com projetos, propostas ou financeiro não pode ser excluído (409); transições de etapa de lead são validadas no servidor (`src/pipeline.js`, movimento inválido → 409; "fechado" só pela conversão explícita, que reutiliza cliente por e-mail/razão social sem duplicar); eventos derivados do calendário (follow-ups, prazos, marcos) são **projetados na leitura**, nunca copiados para `calendar_events`, e são somente leitura na API; cada operação grava o snapshot antes/depois em `audit_logs` **na mesma transação** — falha da operação, falha o log; o histórico é imutável (API só leitura, 405 em DELETE/PUT).

## 4. Estrutura de pastas

```
rockford-business-os/
├── README.md
├── package.json
├── .env.example
├── .gitignore
├── server.js                  # bootstrap: app, sessão, rotas, estáticos
├── src/
│   ├── config.js              # env + validação de produção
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
│       ├── users.routes.js
│       └── dashboard.routes.js
├── public/
│   ├── index.html             # redireciona para o dashboard
│   ├── css/main.css           # design system (tokens, componentes)
│   └── js/
│       ├── shell.js           # sidebar, sessão e views
│       ├── api.js            # cliente HTTP + tratamento de 401
│       ├── utils.js          # moeda, datas, escapeHtml, debounce
│       ├── components.js     # modal, confirm, toast, empty, skeleton
│       └── views/            # dashboard, clientes, prospeccao, projetos,
│                              # financeiro, tarefas, propostas
├── tests/                     # 179 testes: API, contrato, demo, permissões, UI/design system, tema, regressões
└── docs/arquitetura.md        # este documento
```

## 5. Riscos técnicos

| Risco | Impacto | Mitigação |
|---|---|---|
| `sql.js` mantém o banco em memória e grava o arquivo a cada escrita | Perda em queda ou escrita concorrente | Uma instância, gravação atômica (tmp + rename) e backup externo do arquivo. |
| Sessões em memória (`express-session` MemoryStore) | Sessões perdidas ao reiniciar | Documentado; próximo passo: store em SQLite. |
| JavaScript sem build: regressões | Erro quebra a view | `node --check` em todos os JS + testes de API. |
| Drag-and-drop do Kanban em mobile | UX ruim | Fallback: campo "mover para" em cada card. |
| `bcryptjs` é mais lento que nativo | Login ~200 ms | Aceitável (3 usuários). |
| Senha padrão de seed | Conta fraca se esquecida | Produção exige `JOAO_PASSWORD` forte no primeiro seed; troque antes de uso real. |
| Configuração de produção ausente | Segredo fraco ou link de reset incorreto | O boot valida `SESSION_SECRET`, `APP_BASE_URL` HTTPS e a senha inicial. |

## 6. Critérios de aceite mapeados

| Critério | Como será verificado |
|---|---|
| Funciona localmente | `npm start` + smoke test com `curl` |
| Persiste após reinício | DB em arquivo; teste reinicializa a conexão e relê os dados |
| Módulos integrados | FKs + joins (projeto→cliente, tarefa→projeto, financeiro→projeto/cliente) |
| Formulários funcionam | CRUD completo testado via API; interface verificada por smoke HTTP |
| Cálculos corretos | Testes de dashboard/financeiro, incluindo viradas de mês e ano em UTC-3 |
| Navegação completa | Páginas + sidebar; 401 → login |
| Responsivo | Layout adaptativo; sem teste E2E visual nesta versão |
| Assets e rotas | Referências locais e smoke HTTP das páginas/rotas |
| Expansível | Camadas separadas (routes/db/validation/views) |
