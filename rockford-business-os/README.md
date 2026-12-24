# Rockford Business OS

Sistema interno de gestão comercial e operacional da **Rockford** — CRM, prospecção,
projetos, financeiro, tarefas e propostas em um único ambiente.

## Pré-requisitos

- Node.js **18+** e npm (testado com Node 20.20 / npm 10.8)
- Nada além disso: sem compilação nativa, sem banco externo, sem chaves de API.

## Instalação

```bash
cd rockford-business-os
npm install
cp .env.example .env   # ajuste SESSION_SECRET e a senha de seed
```

## Execução

```bash
npm start        # produção: http://localhost:3000
npm run dev      # desenvolvimento com reload automático
npm test         # suíte de testes (node:test)
```

Na primeira execução o banco SQLite é criado em `data/rockford.db` com **apenas
o administrador inicial** — nenhum dado de exemplo. Para carregar os dados de
demonstração (empresas fictícias brasileiras, valores em reais, datas de 2026),
defina `SEED_DEMO=true` no `.env` antes da primeira execução.

### Acesso inicial

| Usuário | E-mail | Senha |
|---|---|---|
| **João Peixoto (administrador)** | **joaoovpeixoto@gmail.com** | `JOAO_PASSWORD` (padrão `rockford2026`) |

Com `SEED_DEMO=true` também entram Ana Ribeiro, Carlos Mendes e Beatriz Lima
(usuários `operador`, senha `SEED_USER_PASSWORD`). **Troque as senhas e defina
um `SESSION_SECRET` próprio** antes de usar fora de demonstração.

### Esqueci minha senha (autossuficiente)

Na tela de login, **“Esqueci minha senha”** gera um link de redefinição válido
por 1 hora e de uso único e **envia o link para o e-mail da pessoa** via SMTP
(`src/mailer.js`: `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`,
`SMTP_PASS`, `MAIL_FROM` — ver `.env.example`). Com o Gmail, `SMTP_PASS` deve
ser uma *senha de aplicativo* (Google Conta → Segurança), não a senha da conta.
Sem SMTP configurado, o link aparece na própria tela apenas em desenvolvimento
(`NODE_ENV` diferente de `production`); em produção ele nunca é exposto na
resposta. Quem está logado também pode usar **Trocar senha** no menu do usuário.
Nenhuma redefinição precisa passar pelo assistente.

## Funcionalidades

### 01 · Dashboard
Faturamento do mês, receita pendente, clientes ativos, projetos em andamento,
propostas enviadas e taxa de conversão (fechados ÷ total de leads) — com gráfico de
receita dos últimos 6 meses, pipeline por etapa, atividades recentes e tarefas
prioritárias com conclusão rápida.

### 02 · CRM (Clientes)
Cadastro, edição e exclusão com confirmação (bloqueio se houver projetos/propostas
vinculados), busca por nome/empresa/e-mail, filtro por status, detalhe com contadores
de projetos e propostas, origem do cliente e observações.

### 03 · Prospecção (Kanban)
Pipeline de 7 etapas (Novo lead → Pesquisa → Primeiro contato → Negociação →
Proposta → Fechado/Perdido), arrastar e soltar (com fallback por select no mobile),
pontuação de potencial (0–100), avaliação da presença digital e necessidades.

### 04 · Projetos
CRUD completo com cliente, valor, datas, status e responsável. Detalhe com tarefas
do projeto (marcar concluída), movimentações financeiras vinculadas e edição.

### 05 · Financeiro
Receitas e despesas com categorias, status (pendente/recebido/pago/cancelado),
filtros por tipo, status e período (vencimento), KPIs calculados, ação rápida
"Receber/Pagar" e vínculo opcional com cliente e projeto. **Sem integração bancária.**

### 06 · Tarefas
Filtros por status, prioridade, responsável e projeto; marcação rápida por clique;
CRUD com prazo e prioridade.

### 07 · Propostas comerciais
CRUD com escopo, entregáveis, prazo estimado, valor, condições e validade.
Detalhe com botão **Imprimir / PDF** (folha de impressão limpa).

### 08 · Administração de usuários (somente administrador)
A página **Usuários** (visível apenas para o administrador) permite ver todos os
acessos, criar funcionários, editar nome/e-mail/papel (administrador ou
funcionário), ativar/desativar, redefinir senha e excluir quando não houver
projetos ou tarefas vinculados. O administrador não pode excluir nem
despromover a si mesmo, e a equipe nunca fica sem administrador ativo.

### Segurança
Autenticação real (hash `bcryptjs` + sessão de cookie `httpOnly`/`SameSite=lax`),
rotas protegidas e **controle de papéis** (admin × funcionário), validação
server-side com whitelist de campos, consultas parametrizadas, escape de HTML
no front, erros genéricos ao cliente e segredos via variáveis de ambiente.
Login com **rate limit** (20 tentativas / 15 min por IP), **CSP estrita** do
Helmet, **proteção CSRF** com token de sessão e redefinição de senha por token
com hash SHA-256, validade de 1h e uso único (sem enumeração de e-mail).
Todo arquivo de código traz um cabeçalho explicativo com as variáveis e as
decisões relevantes.

## Estrutura

```
server.js            bootstrap (DB → seed → Express)
src/                 config, db, seed, validation, auth, routes/ (1 por módulo)
public/              11 páginas .html (multi-página: sidebar abre página real)
                     css/main.css · js/ (shell, api, utils, components, views/)
tests/api.test.js + clean-seed.test.js    38 testes automatizados
docs/arquitetura.md  análise, decisões, schema, riscos
```

A interface é **multi-página**: cada item da sidebar abre uma página HTML real
(`dashboard.html`, `clientes.html`, …). Os movimentos seguem a skill
`ui-motion-design`: só `transform`/`opacity`, IntersectionObserver para o
scroll reveal, animação de entrada da página, contadores animados e barras
de gráfico que crescem — tudo desativado com `prefers-reduced-motion`.

A arquitetura completa está em [`docs/arquitetura.md`](docs/arquitetura.md).

## Limitações conhecidas

- **Banco em memória com gravação no arquivo** (`sql.js`): uma única instância do
  servidor. Escala de 3 usuários é suficiente; para produção multi-instância, migrar
  para PostgreSQL (a camada `src/db.js` isola o acesso).
- **Sessões em memória**: reiniciar o servidor encerra as sessões ativas.
- **Sem envio de e-mail** (confirmações, lembretes) e **sem integração bancária** —
  deliberado nesta versão. O fluxo de “esqueci minha senha” já gera o token e o
  link; falta apenas o transporte por e-mail (em produção).
- **Sem conversão automática lead → cliente → projeto**: o fluxo é explícito, pelo operador.
- **Sem upload de arquivos**: propostas são texto; sem anexos.
- **Papéis**: há dois níveis — administrador (gestão de usuários) e funcionário
  (opera os módulos). Não há permissões finas por módulo.
- **Pesquisa de design do Pinterest**: o site bloqueou a leitura (HTTP 403); a
  referência visual usou Vercel, Apple e Figma (além de Linear/Stripe/Attio).
- Testes cobrem a **API** (38 testes); não há testes E2E do navegador (a UI foi
  verificada por inspeção de sintaxe/HTML e requisições HTTP reais).
