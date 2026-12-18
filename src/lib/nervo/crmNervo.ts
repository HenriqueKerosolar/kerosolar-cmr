// Este CRM como sistema do ecossistema (Nervo): publica o desfecho comercial do lead (lead.won / lead.lost)
// para o Mind Marketing, que já assina esses eventos e grava como conversão real (receita de verdade —
// hoje toda venda aparece "sem atribuição" do lado do Marketing). Tudo passa pelo Nervo Central (o Mind);
// nada de conector avulso. `lead.qualified` (15/11/2026): lead que passa da etapa "Financiamento pedido de
// documentos" — a regra fica em leadOutcome.ts.
//
// Pareamento automático (igual ao Mind Marketing): a única configuração é o endereço do Mind
// (NERVO_BASE_URL). O dono aceita UM pedido no painel do Mind e a credencial (Key, tenant, segredo de
// entrega) chega direto a este CRM, que a guarda cifrada no próprio banco (tabela `nervo_connection`).
//
// Durabilidade: a CONEXÃO pareada, a caixa de SAÍDA e a caixa de ENTRADA ficam em Postgres
// (`nervo_connection`, `nervo_outbox`, `nervo_inbox`). Desde as DMs da Meta (14/11/2026) a caixa de saída
// leva RESPOSTAS A CLIENTES (`social.message.send`): não pode se perder num reinício do Railway. O envio
// sai na hora do evento (`sendNow`); o que falhar fica pendente e sai no cron DIÁRIO de segurança
// (`tick()` — regra do dono: nada de cron em minutos).
import { createNervoConnection, createPostgresConnectionStore, createPostgresInbox, createPostgresOutbox, isNervoError, redact, type CallHandler, type Connection, type ConnectionStatus, type EventHandler, type FetchLike, type InboundRequest, type InboundResponse, type JsonValue, type PgQuery } from '@lib/nervo'
import type { MindAgentPort, MindResult } from '@/lib/agentes/janela'
import type { NervoConfig } from './config'

export const NERVO_PRODUCT_ID = 'kerosolar-crm'
export const NERVO_PRODUCT_NAME = 'KeroSolar CRM'
export const NERVO_PRODUCT_VERSION = '1.0.0'

type Log = (level: 'info' | 'warn' | 'error', message: string, meta?: Record<string, unknown>) => void

export interface CrmNervoDeps {
  config: NervoConfig
  query: PgQuery
  fetch?: FetchLike
  now?: () => number
  log?: Log
  /** Injetável nos testes. Padrão: `createNervoConnection` de verdade. */
  connection?: Pick<Connection, 'publish' | 'advance' | 'on' | 'receive'> & Partial<Pick<Connection, 'status' | 'tick' | 'handle' | 'nervo'>>
}

/** `social.message.send` v1 — contrato combinado com o Mind Marketing (bff/src/nervo/socialMessages.ts de lá). */
export interface SocialMessageSendPayload {
  clientAccountId: string
  channel: 'facebook' | 'instagram'
  pageId: string
  recipientId: string
  text: string
  /** Id ÚNICO do pedido (usamos o id da Message do CRM): o Marketing deduplica por ele e devolve no `social.message.sent`. */
  requestId: string
  replyToExternalId?: string
  /** 24/11/2026: anexo por URL PÚBLICA (link assinado do CRM — link-arquivo.ts). Com anexo, `text` (legenda) pode ser ''. */
  attachment?: { type: 'image' | 'video' | 'audio' | 'file'; url: string; name?: string }
}

/** `social.comment.reply` v1 — o atendente responde um comentário pelo CRM; o Marketing responde na Meta. */
export interface SocialCommentReplyPayload {
  clientAccountId: string
  channel: 'facebook' | 'instagram'
  /** externalId do comentário (o mesmo do `social.engagement.captured`). */
  commentId: string
  text: string
  /** id da SocialCommentReply do CRM: o Marketing deduplica por ele e devolve no `social.comment.replied`. */
  requestId: string
}

/** marketing.content.request v1 (01/12/2026) — o dono dá o TEMA no CRM; o Marketing cria; o CRM envia. */
export interface MarketingContentRequestPayload {
  clientAccountId: string
  requestId: string
  kind: 'propaganda' | 'sequencia'
  briefing: string
  formato: 'texto' | 'imagem' | 'video'
  quantidade: 1 | 3
  canal: 'whatsapp_template'
  limites: { textoMax: number; semQuebraDeLinha: true; imagem: { tipos: string[]; maxMB: number }; video: { tipos: string[]; maxMB: number; maxSegundos: number } }
}

export interface LeadOutcomeInput {
  leadId: string
  contactPhone?: string | null
  /** Canal da conversa do lead (painel do Marketing compara custo/qualidade por canal). Opcional. */
  sourceChannel?: 'facebook' | 'instagram' | 'whatsapp' | null
  /** Anúncio de origem (id do anúncio da Meta). Opcional. */
  sourceAdId?: string | null
  /** Campanha de origem, quando conhecida (origem.ts: a Meta não manda a campanha no clique). Opcionais. */
  sourceCampaignId?: string | null
  sourceCampaignName?: string | null
  /** Motivo da perda (só no lead.lost; texto do CRM, sem dado pessoal). Opcional. */
  lossReason?: string | null
  /** Jornada do lead no funil (leadOutcome.ts → montarJornada). Opcional; só vai quando combinado com o Marketing. */
  journey?: Record<string, unknown> | null
}

export interface LeadWonInput extends LeadOutcomeInput {
  /** Valor da venda em reais (Lead.value do Prisma — já é reais, não centavos). */
  valueReais: number
}

export type FunnelLevel = 'top' | 'middle' | 'bottom'

/** `lead.stage.reached` (combinado com o Marketing, 15/11/2026): o nível vem da coluna `Stage.funnelLevel`. */
export interface LeadStageReachedInput {
  leadId: string
  funnelLevel: FunnelLevel
  stageName: string
  sourceChannel?: 'facebook' | 'instagram' | 'whatsapp' | null
  sourceAdId?: string | null
  sourceCampaignId?: string | null
  sourceCampaignName?: string | null
}

export interface GerarTextoInput { systemPrompt: string; text: string; timeoutMs: number; maxCostUsd: number; preferredProviderId?: string }

export interface CrmNervo {
  /** Melhor esforço: NUNCA lança. A troca de estágio no banco já aconteceu antes desta chamada. */
  publishLeadWon(input: LeadWonInput): Promise<void>
  /** Melhor esforço: NUNCA lança. */
  publishLeadLost(input: LeadOutcomeInput): Promise<void>
  /** Lead qualificado (uma vez por lead). NUNCA lança: `queued`, `unpaired` (CRM não conectado) ou `error`. */
  publishLeadQualified(input: LeadOutcomeInput): Promise<'queued' | 'unpaired' | 'error'>
  /** Lead chegou num NÍVEL do funil (topo/meio/fim), uma vez por nível por lead. NUNCA lança. */
  publishLeadStageReached(input: LeadStageReachedInput): Promise<'queued' | 'unpaired' | 'error'>
  /** Registra um handler pra um evento que o Mind entrega (ex.: `social.engagement.captured`). */
  on(type: string, handler: EventHandler): void
  /**
   * Registra uma OPERAÇÃO que o Mind chama neste CRM (ex.: as ferramentas `crm.*` da equipe de IA). Com a peça 0.4.3, toda
   * operação registrada vai no anúncio (`provides.operations`): o Mind só chama o que foi anunciado. Registre antes do 1º tick.
   */
  handle(operation: string, handler: CallHandler): void
  /** Pedidos ao Mind (equipe de IA: pedir, listar, decidir aprovação, cancelar) pela MESMA conexão (destino `mind`). */
  mind: MindAgentPort
  /** Texto pela IA do Mind (reserva da OpenAI — crm/ia-reserva.ts). `null` = CRM não conectado. LANÇA se o Mind recusar. */
  gerarTexto(input: GerarTextoInput): Promise<{ texto: string; provedor?: string; custoUsd?: number } | null>
  /** Ponto de entrada do que o Mind entrega — ligue à rota HTTP de inbound deste CRM. */
  receive(req: InboundRequest): Promise<InboundResponse>
  /**
   * Pede ao Marketing para entregar uma resposta na Meta. NUNCA lança: `queued` (sai assim que der — a caixa
   * de saída é durável), `unpaired` (CRM ainda não conectado ao Mind: a resposta NÃO sai) ou `error`.
   */
  publishSocialMessageSend(payload: SocialMessageSendPayload): Promise<'queued' | 'unpaired' | 'error'>
  /** Pede ao Marketing para RESPONDER um comentário (`social.comment.reply`). Mesmas garantias do envio de DM. */
  publishSocialCommentReply(payload: SocialCommentReplyPayload): Promise<'queued' | 'unpaired' | 'error'>
  /** Pede ao MARKETING para criar conteúdo (propaganda ou sequência; texto, imagem ou vídeo) — marketing.content.request. */
  publishMarketingContentRequest(payload: MarketingContentRequestPayload): Promise<'queued' | 'unpaired' | 'error'>
  /** Estado da conexão com o Mind SEM falar com ele (para a tela). */
  status(): Promise<ConnectionStatus | undefined>
  /** Um passo do pareamento (pede ao Mind / confere se o dono aceitou). `restart` = pedir de novo. */
  advance(restart?: boolean): Promise<ConnectionStatus | undefined>
  /** advance + envio do que ficou pendente: o cron DIÁRIO de segurança e o botão "Verificar agora". */
  tick(): Promise<void>
}

function errorText(error: unknown): string {
  return redact(error instanceof Error ? error.message : String(error))
}

export function createCrmNervo(deps: CrmNervoDeps): CrmNervo {
  const { config } = deps
  const log: Log = deps.log ?? (() => undefined)
  const connection =
    deps.connection ??
    createNervoConnection({
      mindUrl: config.baseUrl,
      product: { id: NERVO_PRODUCT_ID, name: NERVO_PRODUCT_NAME, version: NERVO_PRODUCT_VERSION, environment: config.environment },
      installationId: config.installationId,
      inbound: { url: config.inboundUrl },
      store: createPostgresConnectionStore(deps.query),
      outbox: createPostgresOutbox(deps.query),
      inbox: createPostgresInbox(deps.query),
      provides: { events: [{ type: 'lead.stage.reached' }, { type: 'lead.qualified' },{ type: 'lead.won' }, { type: 'lead.lost' }, { type: 'social.message.send' }, { type: 'social.comment.reply' }, { type: 'marketing.content.request' }] },
      seal: { secrets: config.sealSecrets },
      timeoutMs: 8_000,
      retries: 1,
      breakerThreshold: 0,
      ...(deps.fetch ? { fetch: deps.fetch } : {}),
      ...(deps.now ? { now: deps.now } : {}),
      log,
    })

  /** Publica um pedido ao Marketing (resposta de DM ou de comentário). Nunca lança. */
  async function pedir(type: string, payload: object, requestId: string): Promise<'queued' | 'unpaired' | 'error'> {
    try {
      await connection.publish(type, payload, { correlationId: requestId })
      return 'queued'
    } catch (error) {
      if (isNervoError(error) && error.code === 'NERVO_UNPAIRED') {
        log('warn', `Nervo: ${type} NÃO enviado — o CRM não está conectado ao Mind`, { requestId })
        return 'unpaired'
      }
      log('error', `Nervo: falha ao enfileirar ${type}`, { error: errorText(error), requestId })
      return 'error'
    }
  }

  async function publish(type: 'lead.qualified' | 'lead.won' | 'lead.lost', input: LeadOutcomeInput, valueCents: number | undefined): Promise<'queued' | 'unpaired' | 'error'> {
    try {
      // Avança o pareamento (1º pedido ao Mind, ou confere se o dono já aceitou) antes de publicar: é o
      // único gatilho "por evento" deste CRM — sem isso, nada jamais pede o pareamento ao Mind. Melhor
      // esforço: uma falha aqui não impede a tentativa de publicar (que vai cair em NERVO_UNPAIRED).
      await connection.advance().catch(() => undefined)
      await connection.publish(
        type,
        {
          clientAccountId: config.mindMarketingClientAccountId,
          leadId: input.leadId,
          // valueCents (contrato antigo, o Marketing usa) e valueBrl (pedido do Mind, 10/12/2026): o mesmo valor
          ...(valueCents !== undefined ? { valueCents, valueBrl: valueCents / 100, currency: 'BRL' } : {}),
          occurredAt: new Date().toISOString(),
          ...(input.contactPhone ? { contactPhone: input.contactPhone } : {}),
          ...(input.sourceChannel ? { sourceChannel: input.sourceChannel } : {}),
          ...(input.sourceAdId ? { sourceAdId: input.sourceAdId } : {}),
          ...(input.sourceCampaignId ? { sourceCampaignId: input.sourceCampaignId } : {}),
          ...(input.sourceCampaignName ? { sourceCampaignName: input.sourceCampaignName } : {}),
          ...(type === 'lead.lost' && input.lossReason ? { lossReason: input.lossReason } : {}),
          ...(input.journey ? { journey: input.journey } : {}),
        },
        { correlationId: `${input.leadId}:${type}` },
      )
      return 'queued'
    } catch (error) {
      if (isNervoError(error) && error.code === 'NERVO_UNPAIRED') {
        // Esperado enquanto o dono não aceitou o pedido no Mind (ou depois de uma revogação): a peça não enfileira sem tenant.
        log('info', `Nervo: ${type} não enviado porque o CRM ainda não está conectado ao Mind (o lead já foi movido aqui)`, { leadId: input.leadId })
        return 'unpaired'
      }
      log('warn', `Nervo: não consegui publicar ${type} (o lead já foi movido no CRM; o evento não foi enviado)`, { error: errorText(error), leadId: input.leadId })
      return 'error'
    }
  }

  const notConnected: MindResult = { ok: false, error: { code: 'not_connected', message: 'CRM não conectado ao Mind' } }
  const mind: MindAgentPort = {
    async invoke(operation, input, callId) {
      const n = connection.nervo ? await connection.nervo() : undefined
      if (!n) return notConnected
      try {
        const r = await n.calls.invoke('mind', operation, input as JsonValue, { callId })
        if (r && typeof r === 'object' && !Array.isArray(r) && typeof (r as { ok?: unknown }).ok === 'boolean') return r as unknown as MindResult
        return { ok: false, error: { code: 'invalid_response', message: 'O Mind respondeu fora do contrato da equipe de IA.' } }
      } catch (e) {
        // 403 = a conexão não tem o escopo agents:run (o dono precisa reconectar); 404 = Mind sem a operação; sem conexão = não pareado
        if (isNervoError(e) && e.code === 'NERVO_FORBIDDEN') return { ok: false, error: { code: 'reconnect_required', message: errorText(e) } }
        if (isNervoError(e) && (e.code === 'NERVO_UNPAIRED' || e.code === 'NERVO_AUTH')) return notConnected
        if (isNervoError(e) && e.code === 'NERVO_NOT_FOUND') return { ok: false, error: { code: 'not_supported', message: 'O Mind desta instalação ainda não atende a equipe de IA.' } }
        if (isNervoError(e) && e.code === 'NERVO_REJECTED' && !e.retryable) return { ok: false, error: { code: 'rejected', message: errorText(e) } }
        throw e
      }
    },
  }

  return {
    handle: (operation, handler) => {
      if (!connection.handle) throw new Error('Nervo: esta conexão não aceita operações (peça @lib/nervo 0.4.3+)')
      connection.handle(operation, handler)
    },
    mind,
    async gerarTexto({ timeoutMs, maxCostUsd, ...corpo }) {
      const n = connection.nervo ? await connection.nervo() : undefined
      if (!n) return null
      const r = await n.ai.execute('text_generation', { ...corpo, timeoutMs }, { timeoutMs, maxCostUsd })
      return { texto: (r.text ?? '').trim(), provedor: r.providerId, custoUsd: r.costUsd }
    },
    publishLeadWon: async (input) => { await publish('lead.won', input, Math.round(input.valueReais * 100)) },
    publishLeadLost: async (input) => { await publish('lead.lost', input, undefined) },
    publishLeadQualified: (input) => publish('lead.qualified', input, undefined),
    publishLeadStageReached: async (input) => {
      await connection.advance().catch(() => undefined)
      return pedir('lead.stage.reached', {
        clientAccountId: config.mindMarketingClientAccountId,
        leadId: input.leadId,
        occurredAt: new Date().toISOString(),
        funnelLevel: input.funnelLevel,
        stageName: input.stageName.trim().slice(0, 80),
        ...(input.sourceChannel ? { sourceChannel: input.sourceChannel } : {}),
        ...(input.sourceAdId ? { sourceAdId: input.sourceAdId } : {}),
        ...(input.sourceCampaignId ? { sourceCampaignId: input.sourceCampaignId } : {}),
        ...(input.sourceCampaignName ? { sourceCampaignName: input.sourceCampaignName } : {}),
      }, `${input.leadId}:stage.${input.funnelLevel}`)
    },
    on: (type, handler) => connection.on(type, handler),
    receive: (req) => connection.receive(req),
    publishSocialMessageSend: (payload) => pedir('social.message.send', payload, payload.requestId),
    publishSocialCommentReply: (payload) => pedir('social.comment.reply', payload, payload.requestId),
    publishMarketingContentRequest: async (payload) => { await connection.advance().catch(() => undefined); return pedir('marketing.content.request', payload, payload.requestId) },
    status: async () => (connection.status ? connection.status().catch(() => undefined) : undefined),
    advance: async (restart) => connection.advance(restart ? { restart: true } : undefined).catch(() => undefined),
    tick: async () => {
      if (connection.tick) await connection.tick().catch((e: unknown) => log('warn', 'Nervo: tick falhou', { error: errorText(e) }))
    },
  }
}
