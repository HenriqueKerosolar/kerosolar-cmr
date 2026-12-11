# Equipe de IA do Mind no CRM (pedido K1 — 29/11/2026)

Autorizado pelo dono em 29/11/2026. A equipe de atendimento do Mind Agent Factory (`avendo.atendimento`) passa a trabalhar com os
dados REAIS deste CRM (antes: dados SIMULADOS e marcados no Mind). Mesmo contrato do Avendo (B8).

## O que existe

- **Nervo 0.4.3** (`vendor/lib-nervo-0.4.3.tgz`, `biblioteca.lock.json`): o CRM anuncia as operações registradas
  (`provides.operations`). O Mind só chama o que foi anunciado. O CRM também consome `agent.run.updated`,
  `agent.approval.requested`, `agent.artifact.ready`, `agent.run.finished`.
- **Ferramentas `crm.*`** (`src/lib/agentes/ferramentas.ts`), todas sobre tabelas que já existiam:

  | Ferramenta | Usa | Observação |
  |---|---|---|
  | `crm.leads.list` | `leads`, `stages`, `contacts`, `conversations`, `number_rules` | sem nome, telefone, e-mail ou documento; marca opt-out (lista "não enviar") e "só humano" |
  | `crm.conversations.list` | `conversations`, `messages` | 30 dias, últimas 6 mensagens, texto limpo (nome do contato, telefone, e-mail, CPF/CNPJ), 300 caracteres |
  | `crm.losses.list` | `leads` perdidos, `notes` (`stage_change`) | 90 dias, motivo (código + texto), etapa de onde saiu, amostra |
  | `crm.followup.draft` | nota `ai_draft` na linha do tempo do lead | nunca enviado ao cliente; idempotente pela chave |
  | `crm.supervision.note` | nota `ai_supervision` no lead (sem alvo: tarefa da equipe) | idempotente pela chave |
  | `crm.lead.qualify` | `moverLeadDeEtapa` (o mesmo da tela: nota, automação da etapa, desfecho para o Marketing) | só etapas em aberto; ganhar/perder fica com humano |
  | `crm.message.send` | `dispatchOutbound` como atendente | só dentro de conversa existente; respeita lista "não enviar", "só humano" e a janela de 24 h |

- **Janela** (menu **Equipe de IA**, `/agentes`, só administrador): pedir a equipe, ver tarefas/entregas/custo, aprovar ou recusar
  ações e cancelar. Pedidos vão ao Mind pela mesma conexão do Nervo (`agent.run.request` com `billing: "house"`).
- **Registro local** (`agent_runs`, `agent_approvals`): de qual pedido é cada execução, o custo medido e a decisão.

## Regras

- **Cliente**: o CRM atende um cliente só, `clientAccountId = "kerosolar"`. Toda chamada do Mind só vale se a execução (id no começo
  da chave `<runId>:...`) foi pedida pela janela deste CRM; senão `unknown_client`. Execução cancelada/recusada: `run_closed`.
- **Aprovação por hash**: `crm.lead.qualify` e `crm.message.send` só executam com uma decisão "aprovar" gravada na janela por um
  ADMINISTRADOR para a mesma operação, alvo e parâmetros (hash dos parâmetros, sem o `approvalRef` que o Mind acrescenta),
  usada uma vez. Se o Mind mandar `approvalRef`, ele tem de ser o id dessa aprovação. A ação roda em nome de quem aprovou (que
  precisa continuar administrador ativo) e deixa nota na linha do tempo do lead.
- **Envio real DESLIGADO por padrão (10/12/2026)**: `crm.message.send` só manda mensagem de verdade com a variável de ambiente
  `AGENTES_ENVIO_REAL=ligado` (valor exato; lida a cada chamada). Sem ela, a ferramenta devolve
  `{ ok: false, simulated: true, error: { code: "send_disabled", message: "SIMULADO: ..." } }`, nada sai para o cliente e a
  aprovação NÃO é gasta (se o dono ligar o envio, a mesma aprovação ainda vale). Ligar é decisão do dono, depois de ver as
  primeiras tarefas. `crm.followup.draft` nunca envia (só rascunho na linha do tempo).
- **Dinheiro**: KeroSolar é empresa do grupo do dono — `billing: "house"`, sem crédito pré-pago; o custo real é só medido.

## Diagnóstico do funil (10/12/2026)

- **`crm.funnel.summary`** (`src/lib/agentes/funil.ts`), anunciada pelo Nervo junto das outras. Entrada
  `{ clientAccountId, params: { from, to } }` (AAAA-MM-DD, horário de Brasília, até 400 dias). Só números agregados (nada de
  nome, telefone, e-mail ou id de lead), por isso não exige execução pedida pela janela: aceita `"kerosolar"` ou a conta da
  KeroSolar no Marketing (`mindMarketingClientAccountId`). Grupo = leads criados no período (sem simulador). Devolve
  `period`, `firstContactAt`, `stages[]` (`pipeline`, `name`, `level`/`levelLabel` topo/meio/fim, `order`, `kind`, `entered`,
  `current`, `stalled` = em aberto sem conversa há 7+ dias), `outcomes` (`leads`, `won`, `lost`, `open`, `wonValueBrl`,
  `lossReasons[]`) e `bySource[]` (`channel`, `campaignId`, `campaignName`, `adId`, `contacts`, `qualified`, `won`, `lost`,
  `valueBrl`). `entered` é um piso: etapa atual + etapa de entrada + trocas registradas na linha do tempo.
- **Eventos**: `lead.won` leva também `valueBrl` (além de `valueCents`); `lead.lost` leva `lossReason` (sem dado pessoal);
  `lead.won`, `lead.lost` e `lead.stage.reached` levam `sourceCampaignId`/`sourceCampaignName` quando conhecidos.
- **Campanha**: a Meta NÃO manda a campanha no clique do anúncio (só o anúncio). Vem do `referral.campaignId`/`campaignName`
  da DM entregue pelo Marketing (campos novos, opcionais) ou dos `utm_id`/`utm_campaign` do site; sem isso, fica de fora e
  o Marketing resolve pela `sourceAdId`. Lógica em `src/lib/nervo/origem.ts`.
- Nada de banco novo.

## Migração (aplicar ANTES de publicar o código)

Só acrescenta (`IF NOT EXISTS`); rodar duas vezes não estraga nada. SQL: `scripts/agentes-mind.sql`.

```bash
railway run node scripts/migrar-agentes-mind.mjs
```

Os models `AgentRun`/`AgentApproval` do `prisma/schema.prisma` têm exatamente as mesmas colunas e índices (um `prisma db push` não muda nada).

## Publicar (Railway)

1. Aplicar a migração (acima). Saída esperada: `OK — tabelas da equipe de IA prontas: agent_approvals, agent_runs`.
2. Publicar o código: `railway up --service kerosolar-crm --detach` (derruba o WhatsApp ~3 min, volta sozinho).
3. No CRM, **Insta/Face → Conexão com o Mind → Verificar agora**: o anúncio leva as 7 operações `crm.*` ao Mind.
4. No Mind, a conexão do CRM precisa do escopo **`agents:run`** (se a janela disser "reconectar", o dono reconecta o CRM no Mind).
5. Abrir **Equipe de IA** no CRM e fazer um pedido pequeno (autonomia 1) para conferir.

## Testes

`src/lib/agentes/*.test.ts` — Postgres real em memória (PGlite) com o esquema do CRM (`__fixtures__/crm-schema.sql`, gerado do Prisma)
e a migração de verdade, e o caminho inteiro pelo Central falso da peça 0.4.3.
