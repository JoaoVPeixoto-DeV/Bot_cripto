# Rockford Business OS

Sistema interno de gestão comercial e operacional da **Rockford** — CRM, prospecção,
projetos, financeiro, tarefas e propostas em um único ambiente.

## Pré-requisitos

- Node.js **18+** e npm (testado com Node 20.20 / npm 10.8)
- Banco SQLite local; nenhum banco externo é obrigatório.

## Instalação

```bash
cd rockford-business-os
npm install
```

Defina as variáveis listadas em `.env.example` no ambiente. O app **não lê `.env` automaticamente**.
Em produção, defina `NODE_ENV=production`, `SESSION_SECRET` com pelo menos 16
caracteres, `APP_BASE_URL` como URL pública HTTPS e `JOAO_PASSWORD` forte antes
do primeiro seed. O boot recusa configuração ausente ou placeholder.

## Execução

```bash
npm start        # http://localhost:3000
npm run dev      # desenvolvimento com reload automático
npm test         # suíte de testes (node:test)
```

Na primeira execução o banco SQLite é criado em `data/rockford.db` com **apenas
o administrador inicial** — nenhum dado de exemplo. Para carregar os dados de
demonstração (empresas fictícias brasileiras, valores em reais, datas de 2026),
defina `SEED_DEMO=true` no ambiente antes da primeira execução.

### Acesso inicial

| Usuário | E-mail | Senha |
|---|---|---|
| **João Peixoto (administrador)** | **joaoovpeixoto@gmail.com** | `JOAO_PASSWORD` (padrão local `rockford2026`; produção exige valor forte) |

Com `SEED_DEMO=true` também entram Ana Ribeiro, Carlos Mendes e Beatriz Lima
(usuários `operador`, senha `SEED_USER_PASSWORD`). **Troque as senhas e defina
um `SESSION_SECRET` próprio** antes de usar fora de demonstração.

### Esqueci minha senha

Na tela de login, **“Esqueci minha senha”** gera um link válido por 1 hora e de
uso único. O envio principal é a **API HTTPS do Brevo** (`BREVO_API_KEY` +
`EMAIL_FROM`); o SMTP é opcional para desenvolvimento local. Sem provedor, o
link de teste aparece somente na resposta de desenvolvimento. Em produção, o
link não é retornado nem registrado nos logs. Configure o provedor e o
remetente verificado para receber o e-mail. Quem está logado também pode usar
**Trocar senha** no menu do usuário.

## Funcionalidades

### 01 · Dashboard
Faturamento do mês no calendário **UTC-3**, receita pendente, clientes ativos,
projetos em andamento, propostas enviadas e taxa de conversão (fechados ÷ total
de leads) — com gráfico dos últimos 6 meses, pipeline, atividades e tarefas.

### 02 · CRM (Clientes)
Cadastro, edição e exclusão com confirmação (bloqueio se houver projetos, propostas
ou lançamentos financeiros vinculados), busca por nome/empresa/e-mail, filtro por
status, detalhe com contadores, origem do cliente e observações.

### 03 · Pipeline (Kanban de leads)
Pipeline de 8 etapas (Novo → Primeiro contato → Qualificado → Reunião/Briefing →
Proposta → Negociação → Fechado/Perdido) com **transições válidas** por etapa
(movimento inválido é rejeitado com 409 e explicado), arrastar e soltar (com
fallback por select), filtros por busca, responsável e "somente parados",
**alertas de leads parados** com regra explícita, valores por etapa (ausente
fica `—`, nunca zero fabricado), detalhes com histórico daquele registro e
**conversão explícita em cliente** — reutiliza cliente pelo e-mail ou razão
social e nunca duplica cadastro; marcar como "ganho" exige passar pela conversão.

A etapa legada `pesquisa` (de bancos antigos) é migrada automaticamente para
**Novo**, com `stage_original='pesquisa'` preservado e sem qualificação automática.

### 04 · Calendário
Grade mensal com eventos **armazenados** (CRUD completo: título, descrição,
início/fim, dia inteiro com fim inclusivo, responsável, categoria, status e
lembrete) e eventos **derivados** — follow-ups de leads, prazos de tarefas,
marcos de projetos e validades de propostas são projetados na grade em tempo
real, **sem duplicar registros no banco** e marcados como **somente leitura**
(ícone de cadeado; edição acontece na origem). Inclui próximos compromissos,
atrasados (fuso America/Sao_Paulo) e **conflitos de agenda** do mesmo responsável.

### 05 · Atividade (Audit Log)
Histórico real de todas as operações: autor autenticado, módulo, ação, registro
afetado e **snapshots antes/depois escritos na mesma transação** da operação
(ou nada é gravado). Filtros por autor, módulo, ação, período (fuso UTC-3),
busca com curingas tratados literalmente e paginação. O histórico é
**imutável**: não há edição ou exclusão via API (405) e segredos (senhas,
tokens) nunca entram nos snapshots. Sem dados, o feed fica vazio — nada é
fabricado a partir de `updated_at`.

### 06 · Projetos
CRUD completo com cliente, valor, datas, status e responsável. Detalhe com tarefas
do projeto (marcar concluída), movimentações financeiras vinculadas e edição.

### 07 · Financeiro
Receitas e despesas com categorias, status (pendente/recebido/pago/cancelado),
filtros por tipo, status e período (vencimento), KPIs calculados, ação rápida
"Receber/Pagar" e vínculo opcional com cliente e projeto. **Sem integração bancária.**

### 08 · Tarefas
Filtros por status, prioridade, responsável e projeto; marcação rápida por clique;
CRUD com prazo e prioridade.

### 09 · Propostas comerciais
CRUD com escopo, entregáveis, prazo estimado, valor, condições e validade.
Detalhe com botão **Imprimir / PDF** (folha de impressão limpa).

### 10 · Administração de usuários (somente administrador)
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
Comentários importantes ficam no topo dos módulos, de forma curta e direta.

### Dados de demonstração (SEED_DEMO) e isolamento
`SEED_DEMO=true` só popula bancos vazios e marca **todo** registro de
demonstração com `is_demo=1` em todos os módulos (clientes, leads, projetos,
tarefas, financeiro, propostas e eventos). Em produção o seed demo é
**bloqueado** (fail fast); para um ambiente de demonstração hospedado, use
`ALLOW_DEMO_IN_PRODUCTION=true` + `SEED_USER_PASSWORD` forte (nunca a padrão).
O administrador (`/api/admin/demo-data`) pode **inventariar e remover** os
dados demo de forma segura: transação única, apaga apenas `is_demo=1`
(incluindo eventos vinculados), preserva registros reais, usuários reais e o
histórico de auditoria — a remoção em si é auditada (`settings · demo_removed`).

### Perdas de oportunidade (Pipeline)
Marcar como **Perdida** exige motivo: o Kanban abre um diálogo obrigatório
(select com motivos comuns + detalhe). Cancelar não move o lead. O motivo
fica visível no detalhe do lead e é limpo automaticamente quando o lead sai
de `perdido`. Converter em cliente continua sendo a única porta para
`Fechado` — sem duplicar cadastros.

### Datas e fuso (America/Sao_Paulo)
Toda conversão local ↔ UTC passa por `src/time.js` (Intl, à prova de DST).
Horários são armazenados em UTC e a API devolve `*_local` para os formulários
(`next_contact_local`, `start_local`, `end_local`, `reminder_local`) — o
preenchimento de `datetime-local` nunca usa UTC cru (era a causa de
deslocamentos de +3h). **Convenção importante:** `parseTimestamp()` lê string
ingênua (sem fuso) como UTC; qualquer escrita nova DEVE converter local→UTC
na rota. Datas puras (AAAA-MM-DD) ficam sem fuso, como prazos.

### Lembretes do calendário — comportamento honesto
`reminder_at` gera um **aviso no aplicativo** (banner discreto no topo, com
dispensa persistida por usuário+evento+horário — editar o horário reativa o
aviso). O banner lista lembretes **configurados** que vencem em 24h ou
venceram há menos de 48h. **Nenhuma notificação externa é enviada** — o
sistema nunca diz que um lembrete "foi enviado"; entrega por e-mail/push é
fase futura (hospedagem).

### Atividade (Audit Log) — privacidade e limites
Snapshots passam por `scrub()` (senhas, tokens, segredos e afins viram
"[oculto]", limite de 32 KB), a autoria vem **sempre da sessão** e qualquer
falha de auditoria aborta a operação (nada é gravado pela metade). Hoje,
**qualquer usuário autenticado lê o histórico completo** — decisão assumida
para a equipe de 3 pessoas; restringir por módulo é mudança futura se a
equipe crescer. Limites do mecanismo: triggers SQLite impedem
UPDATE/DELETE no banco, mas protegem contra o próprio aplicativo — não são
criptografia nem resistência a quem manipular o arquivo diretamente.
Login/logout são auditados (`module=auth`); tentativas de login FALHAS não
são auditadas (evita enumerar e-mails; há rate limit). Registros antigos de
leads podem aparecer como `pipeline` (apelido histórico imutável) — o filtro
`leads` traz os dois automaticamente.

### Auditoria final — garantias reforçadas
- **`is_demo` é do backend**: criação/edição de eventos NUNCA aceita `is_demo` do cliente — a API grava `0` (novo) e preserva a marcação existente (edição). O seed marca via banco; a limpeza de demos remove **só** `is_demo=1`; eventos REAIS que referenciam demos são preservados e apenas desvinculados.
- **Remoção demo atômica com auditoria**: o registro `settings · demo_removed` é gravado NA MESMA transação — falha no log desfaz toda a exclusão.
- **Conclusão de tarefas**: toda transição real para `feito` (PUT ou toggle) registra `completed` e entra nos indicadores por responsável; reabertura é `reopened` (contada separadamente); edições sem mudança de status são `updated` (não contam).
- **Audit Log por papel**: operadores veem todo o metadado (autor, módulo, ação, registro, resumo, quando); snapshots de dados (antes/depois, com conteúdo comercial/financeiro/pessoal) são exclusivos de administradores — o detalhe informa quando estiverem ocultos. Escritas seguem 405 e a imutabilidade (triggers) é preservada.
- **Calendário com vínculos múltiplos**: um compromisso manual ligado a várias entidades (ex.: lead + tarefa) suprime os derivados de TODAS as origens no mesmo dia (São Paulo) e os restaura ao ser excluído — sem duplicar compromissos.
- **Filtros de Pipeline/Leads validados**: etapa, responsável, pesquisa (≤120), período (AAAA-MM-DD no fuso SP; comparação em epoch — corrigido o bug do formato `created_at` que excluíva o próprio dia), valores em centavos (inteiros, min ≤ max) e `stalled` booleano — entrada inválida devolve 422 com o campo apontado.
- **Formulário genérico do Pipeline**: não oferece `fechado`/`perdido` — ganho só pelo fluxo “Converter em cliente”; perda direciona ao diálogo obrigatório de motivo (select preenche o detalhe automaticamente, editável).

### V2.1 — estabilização
- **Formulário genérico de leads** (`formStageOptions`): oferece apenas etapas operacionais; lead fechado/perdido mantém SOMENTE a etapa atual (sem transições indevidas). Ganho = "Converter em cliente"; perda = diálogo obrigatório de motivo.
- **Perda pela edição é atômica e reversível**: o diálogo de justificativa abre ANTES de qualquer persistência — cancelar não salva nada; confirmar envia UMA única requisição (dados editados + etapa + motivo), que o backend valida e grava numa transação com auditoria (sem estado intermediário em falha).
- **Filtro de parados completo**: `stalled=true` → somente paradas; `stalled=false` → somente não paradas; ausente → todas; mesma regra usada pelos alertas.
- **Usuários de demonstração pela coluna `users.is_demo`** (migração aditiva; identificação nunca por e-mail): contas reais nunca são excluídas pela limpeza — mesmo com e-mail conhecido de demo; contas demo continuam identificáveis após renomeação; referência real (projeto/tarefa/lead/evento) protege aquele usuário, sem bloquear os demais.
- **Filtros do calendário validados**: categoria/status/enum, responsável inteiro, pesquisa ≤120, datas (inexistentes como 31/02 → 422) em America/Sao_Paulo e intervalo `from ≤ to` — inválido → 422 com o campo apontado.

### V2.1.1 — refinamentos de UI (skill rockford-design-engineer)
- **Novo tema aplicado**: paleta "Obsidiana & Azul Gelo" da skill substitui o laranja (acento `#38BDF8`), com glassmorphism contido no chrome.
- **Fim da "pílula âmbar vazia"**: o banner de lembretes só aparece QUANDO há lembrete real; o estado oculto agora sobrescreve explicitamente o `display:flex` (antes, o estilo de autor anulava o `hidden` e desenhava uma oval vazia no topo de todas as páginas).
- **Atividade e Usuários são do administrador**: saem do menu dos funcionários (inclusive o grupo Administração) e URLs diretas recebem tela de "Acesso restrito". A API segue disponível para o Dashboard (que consome o feed honestamente).
- **Números tabulares** (`.num-tabular`) nos KPIs e chips de estatística — dígitos alinhados em coluna.

### Tema claro/escuro com animação (V2.1.2)
- **Alternador no topbar** (comum a todas as páginas, desktop e mobile): sol/lua com morph de `transform/opacity` (~220ms).
- **Preferência persistida** (`localStorage` `rb.theme`) e aplicada por script anti-flash no `<head>` de cada página — **sem flash** ao navegar.
- **Animação da troca em 3 caminhos leves** (skill: USABILIDADE > EFEITOS): View Transitions (crossfade composto) quando disponível; fallback de opacidade do body (~180ms, só `opacity`); `prefers-reduced-motion` troca instantaneamente.
- **Tema claro "Névoa & Azul Profundo"**: mesma estrutura 60-30-10; acento escurecido (`#0284C7`) para contraste AA, texto dentro do acento branco, chrome translúcido por variáveis e `color-scheme` trocando controles nativos.
- O tema padrão é o **escuro** (identidade Obsidiana & Azul Gelo).

### Identidade visual
Tema **dark premium** com acento **laranja** usado com moderação (ações
primárias, marca, foco), estados semânticos discretos e tipografia/hierarquia
padronizadas em todos os módulos. Preferências de movimento respeitam
`prefers-reduced-motion`; impressão da proposta continua em folha clara.

## Estrutura

```
server.js            bootstrap (DB → seed → Express)
src/                 config, db, seed, validation, auth, routes/ (1 por módulo)
public/              páginas HTML multi-página (sidebar abre página real)
                     css/main.css · js/ (shell, api, utils, components, views/)
tests/                 179 testes automatizados (API, contrato, demo, permissões, UI/design system, tema, regressões)
docs/arquitetura.md  análise, decisões, schema, riscos
```

A interface é **multi-página**: cada item da sidebar abre uma página HTML real
(`dashboard.html`, `clientes.html`, …). Os movimentos seguem a skill
`ui-motion-design`: só `transform`/`opacity`, IntersectionObserver para o
scroll reveal, animação de entrada da página, contadores animados e barras
de gráfico que crescem — tudo desativado com `prefers-reduced-motion`.

A arquitetura completa está em [`docs/arquitetura.md`](docs/arquitetura.md).

## Limitações conhecidas

- **Banco em memória com gravação no arquivo** (`sql.js`): use uma única instância
  e evite escrita concorrente. Faça backup externo do arquivo; PostgreSQL é uma
  decisão de longo prazo, não uma migração desta entrega.
- **Sessões em memória**: reiniciar o servidor encerra as sessões ativas.
- **Recuperação de senha**: usa Brevo ou SMTP local; sem provedor, a produção não
  envia. Confirmações, lembretes e integração bancária não estão incluídos.
- **Sem conversão automática lead → cliente → projeto**: o fluxo é explícito, pelo operador.
- **Sem upload de arquivos**: propostas são texto; sem anexos.
- **Papéis**: há dois níveis — administrador (gestão de usuários) e funcionário
  (opera os módulos). Não há permissões finas por módulo.
- **Pesquisa de design do Pinterest**: o site bloqueou a leitura (HTTP 403); a
  referência visual usou Vercel, Apple e Figma (além de Linear/Stripe/Attio).
- Testes cobrem a **API, contratos, permissões e regressões** (179 executados pela suíte `npm test`, que descobre os 8 arquivos de `tests/` via `node --test tests/` — compatível com Node 20.20.2); não há testes E2E no
  navegador. A interface foi verificada por sintaxe, HTML e requisições HTTP.
