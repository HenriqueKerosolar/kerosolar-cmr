// Monta o Nervo deste CRM a partir do ambiente (uma vez por processo). Chamado pelo hook de mudança de
// estágio (moveLeadStage). `undefined` quando o Nervo está desligado (sem NERVO_BASE_URL) ou incompleto
// — nunca lança, nunca impede o resto do CRM de funcionar.
import 'server-only'
import { prisma } from '@/lib/prisma'
import { createCrmNervo, type CrmNervo } from './crmNervo'
import { loadNervoConfig } from './config'
import { createPrismaQuery } from './prismaQuery'
import { ligarEquipeDeIa } from '@/lib/agentes/ligacao'
import type { AgentWindow } from '@/lib/agentes/janela'
import { createSocialEngagementHandler } from './socialEngagementHandler'
import { commentPush, type SocialEngagementRow } from './socialEngagement'
import { SOCIAL_COMMENT_REPLIED, SOCIAL_MESSAGE_RECEIVED, SOCIAL_MESSAGE_SENT, createSocialCommentRepliedHandler, createSocialMessageReceivedHandler, createSocialMessageSentHandler } from './socialMessages'

type Log = (level: 'info' | 'warn' | 'error', message: string, meta?: Record<string, unknown>) => void

const log: Log = (level, message, meta) => console[level === 'info' ? 'log' : level](`[nervo] ${message}`, meta ?? '')

const globalForNervo = globalThis as unknown as { crmNervo?: CrmNervo | null; janelaAgentes?: AgentWindow | null }

/** Janela da equipe de IA do Mind (pedido K1): `undefined` quando o Nervo está desligado. */
export function getJanelaAgentes(): AgentWindow | undefined {
  getCrmNervo()
  return globalForNervo.janelaAgentes ?? undefined
}

export function getCrmNervo(): CrmNervo | undefined {
  if (globalForNervo.crmNervo !== undefined) return globalForNervo.crmNervo ?? undefined

  const result = loadNervoConfig(process.env, { publicAppUrl: process.env.NEXT_PUBLIC_APP_URL, sealSecret: process.env.SESSION_SECRET })
  if (result.status === 'disabled') {
    globalForNervo.crmNervo = null
    return undefined
  }
  if (result.status === 'incomplete') {
    log('warn', `Nervo desligado: faltam ou estão inválidas as variáveis ${result.missing.join(', ')}`)
    globalForNervo.crmNervo = null
    return undefined
  }
  try {
    const query = createPrismaQuery(prisma)
    const nervo = createCrmNervo({ config: result.config, query, log })
    // 🤖 Equipe de IA do Mind (pedido K1, 29/11/2026): as 7 ferramentas crm.* anunciadas ao Mind + avisos agent.* + a janela.
    //    Registrado ANTES do 1º tick, para o Mind saber das operações desde o anúncio. Tabelas: scripts/migrar-agentes-mind.mjs.
    globalForNervo.janelaAgentes = ligarEquipeDeIa(nervo, query, log, { clientAccountIds: [result.config.mindMarketingClientAccountId] })
    // 📣 Conteúdo criado pelo MARKETING (propaganda / sequência) — campanha.ts. Só da conta pareada; idempotente.
    nervo.on('marketing.content.ready', async (event) => {
      const p = event.payload as { clientAccountId?: string; requestId?: string; ok?: boolean; error?: string; itens?: unknown }
      if (!p?.requestId || p.clientAccountId !== result.config.mindMarketingClientAccountId) return
      const itens = Array.isArray(p.itens) ? (p.itens as Array<Record<string, unknown>>).filter((i) => typeof i?.texto === 'string').map((i, n) => {
        const m = i.midia as { tipo?: string; url?: string } | undefined
        const midia = m && (m.tipo === 'image' || m.tipo === 'video') && typeof m.url === 'string' && /^https:\/\//.test(m.url) ? { tipo: m.tipo, url: m.url } as const : undefined
        return { ordem: Number(i.ordem) || n + 1, texto: String(i.texto), ...(midia ? { midia } : {}) }
      }) : []
      const { receberConteudo } = await import('@/lib/crm/campanha')
      await receberConteudo({ requestId: String(p.requestId), ok: !!p.ok && itens.length > 0, error: p.error, itens })
    })
    // 💬 Mensagens diretas (Messenger / Instagram Direct) da KeroSolar, vindas do Mind Marketing (14/11/2026):
    // o CRM atende igual ao WhatsApp e devolve a resposta pelo Nervo. Ver dmBridge.ts e socialMessages.ts.
    const clientAccountId = result.config.mindMarketingClientAccountId
    nervo.on(SOCIAL_MESSAGE_RECEIVED, createSocialMessageReceivedHandler({
      clientAccountId,
      process: async (input) => (await import('./dmBridge')).processarDmRecebida(input),
      log,
    }))
    nervo.on(SOCIAL_MESSAGE_SENT, createSocialMessageSentHandler({
      clientAccountId,
      markResult: async (r) => (await import('./dmBridge')).marcarResultadoEnvio(r),
    }))
    // ✍️ Resposta a comentário escrita no CRM: o Marketing confirma se publicou na Meta.
    nervo.on(SOCIAL_COMMENT_REPLIED, createSocialCommentRepliedHandler({
      clientAccountId,
      markResult: async (r) => (await import('./commentReplies')).marcarRespostaComentario(r),
    }))
    // Comentário do Facebook/Instagram, publicado pelo Mind Marketing — só leitura (quem responde é o
    // Marketing). DM não entra aqui: chega pelo social.message.received acima (ver socialEngagementHandler.ts).
    // `externalId` único: reentrega do Nervo nunca duplica a linha.
    nervo.on(
      'social.engagement.captured',
      createSocialEngagementHandler({
        upsert: async (row: SocialEngagementRow) => {
          const existia = await prisma.socialEngagement.findUnique({ where: { externalId: row.externalId }, select: { id: true } })
          await prisma.socialEngagement.upsert({
            where: { externalId: row.externalId },
            create: row,
            update: { authorName: row.authorName, text: row.text, postPermalink: row.postPermalink, postThumbnailUrl: row.postThumbnailUrl },
          })
          return !existia
        },
        // 🔔 Comentário novo → aviso no celular (igual mensagem nova no Inbox). A EVA do dono lê esse aviso.
        notify: async (row: SocialEngagementRow) => {
          if (row.kind !== 'comment') return
          const { enviarPush } = await import('@/lib/crm/push')
          await enviarPush(commentPush(row)).catch(() => {})
          // 🤖 IA responde o comentário novo (dono, 28/11/2026). Em segundo plano: não segura o recebimento.
          const { responderComentarioComIa } = await import('./comentarioIa')
          void responderComentarioComIa(row.externalId)
        },
      }),
    )
    globalForNervo.crmNervo = nervo
  } catch (error) {
    log('warn', `Nervo desligado: a configuração foi recusada (${error instanceof Error ? error.message : String(error)})`)
    globalForNervo.crmNervo = null
  }
  return globalForNervo.crmNervo ?? undefined
}
