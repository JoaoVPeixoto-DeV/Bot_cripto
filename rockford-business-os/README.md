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
cp .env.example .env   # ajuste SESSION_SECRET e as senhas ANTES do primeiro npm start
```

## Execução

```bash
npm start        # produção: http://localhost:3000
npm run dev      # desenvolvimento com reload automático
npm test         # suíte de testes (node:test)
```

Na primeira execução o banco SQLite é criado em `data/rockford.db` e populado com
dados de demonstração (empresas fictícias brasileiras, valores em reais, datas de 2026).

### Acesso inicial

| Usuário | E-mail | Senha |
|---|---|---|
| **João Peixoto (administrador)** | **joaoovpeixoto@gmail.com** | `JOAO_PASSWORD` (padrão `rockford2026`) |
| Ana Ribeiro (funcionária) | ana@rockford.dev | `rockford2026` |
| Carlos Mendes (funcionário) | carlos@rockford.dev | `rockford2026` |
| Beatriz Lima (funcionária) | beatriz@rockford.dev | `rockford2026` |

As senhas vêm das variáveis `SEED_USER_PASSWORD` e `JOAO_PASSWORD`
(padrão `rockford2026`), lidas do `.env` ou do ambiente. Elas só valem quando o
banco é criado: depois disso, use **Alterar senha** no topo da tela. Com
`NODE_ENV=production`, o servidor **não inicia** se `SESSION_SECRET` ou as senhas
estiverem ausentes ou com o valor de exemplo.

### Esqueci minha senha (autossuficiente)

Na tela de login, **“Esqueci minha senha”** gera um link de redefinição válido
por 1 hora e de uso único. O link aparece **somente no terminal/log do servidor**
(linha `[reset]`), nunca na tela, para que um visitante não consiga tomar a conta
de outra pessoa. O administrador repassa o link; o envio por e-mail é uma
integração pendente.
Quem está logado também pode usar **Alterar senha** no topo da tela.
Nenhuma redefinição precisa passar pelo assistente.

## Publicar na internet (Render)

O arquivo `render.yaml`, na raiz do repositório, já traz toda a configuração.

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/JoaoVPeixoto-DeV/Bot_cripto)

1. Clique no botão, entre com sua conta do Render e confirme.
2. Abra o serviço criado: o endereço público aparece no topo da página.
3. Em **Environment**, copie `JOAO_PASSWORD`: é a senha do administrador.

**No plano grátis os dados não ficam salvos.** O site dorme após 15 minutos sem
visitas e volta com os dados de demonstração. Para uso real, siga os comentários do
`render.yaml` (plano pago com disco). Domínio próprio: **Settings → Custom Domains**.

| Variável | Para que serve |
|---|---|
| `NODE_ENV=production` | Cookie só por HTTPS e recusa de segredos de exemplo |
| `TRUST_PROXY=1` | Obrigatória atrás de HTTPS por proxy; sem ela ninguém consegue entrar |
| `CLIENT_IP_HEADER` | Cabeçalho com o IP do visitante, para o rate limit. Só use se a hospedagem sobrescreve esse cabeçalho |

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
tests/               39 testes automatizados (API, configuração e produção)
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
  deliberado nesta versão. O link de “esqueci minha senha” sai no log do servidor
  até existir o envio por e-mail.
- **Sem conversão automática lead → cliente → projeto**: o fluxo é explícito, pelo operador.
- **Sem upload de arquivos**: propostas são texto; sem anexos.
- **Papéis**: há dois níveis — administrador (gestão de usuários) e funcionário
  (opera os módulos). Não há permissões finas por módulo.
- **Pesquisa de design do Pinterest**: o site bloqueou a leitura (HTTP 403); a
  referência visual usou Vercel, Apple e Figma (além de Linear/Stripe/Attio).
- Testes cobrem a **API** e a configuração (39 testes); não há testes E2E do navegador (a UI foi
  verificada por inspeção de sintaxe/HTML e requisições HTTP reais).
