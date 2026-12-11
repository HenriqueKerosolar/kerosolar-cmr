// Liga a equipe de IA do Mind (pedido K1) ao Nervo deste CRM: as 7 ferramentas `crm.*` viram operações anunciadas
// (o Mind só chama o que foi anunciado), os avisos do Mind (`agent.*`) atualizam o registro local, e a janela pede/decide
// pela mesma conexão. As portas de efeito usam os caminhos de SEMPRE do CRM (troca de etapa e envio do atendente).
import 'server-only'
import type { JsonValue, PgQuery } from '@lib/nervo'
import type { CrmNervo } from '@/lib/nervo/crmNervo'
import { AGENT_EVENTS, realSendEnabled } from './contrato'
import { createAtendimentoTools } from './ferramentas'
import { createFunnelSummaryTool, FUNNEL_SUMMARY_OPERATION } from './funil'
import { createAgentWindow, type AgentWindow } from './janela'
import { createPgAgentStore } from './registro'

type Log = (level: 'info' | 'warn' | 'error', message: string, meta?: Record<string, unknown>) => void

/** `clientAccountIds`: ids de cliente aceitos no resumo do funil além de "kerosolar" (a conta da KeroSolar no Marketing). */
export function ligarEquipeDeIa(nervo: CrmNervo, query: PgQuery, log: Log, opts: { clientAccountIds?: readonly string[] } = {}): AgentWindow {
  const tools = createAtendimentoTools({
    query,
    log,
    // envio real só com AGENTES_ENVIO_REAL=ligado (decisão do dono); lido a cada chamada, sem precisar republicar o código
    realSendEnabled: () => realSendEnabled(process.env),
    moveLeadStage: async ({ leadId, stageId, actorUserId, note }) => (await import('@/lib/crm/mover-etapa')).moverLeadDeEtapa(leadId, stageId, { authorId: actorUserId, nota: note }),
    sendMessage: async ({ conversationId, text, actorUserId }) => {
      const { prisma } = await import('@/lib/prisma')
      const { dispatchOutbound } = await import('@/lib/crm/flow')
      const desde = new Date(Date.now() - 1000)
      // como ATENDENTE (quem aprovou): sem cumprimento automático, sem trava de horário de disparo; a janela de 24 h vale igual
      await dispatchOutbound(conversationId, text, undefined, 'human', actorUserId)
      const m = await prisma.message.findFirst({
        where: { conversationId, direction: 'outbound', senderType: 'human', senderUserId: actorUserId, content: text, createdAt: { gte: desde } },
        orderBy: { createdAt: 'desc' },
        select: { id: true, failedReason: true, externalId: true },
      })
      if (m && !m.failedReason) {
        const conv = await prisma.conversation.findUnique({ where: { id: conversationId }, select: { leadId: true } })
        if (conv?.leadId) await prisma.lead.update({ where: { id: conv.leadId }, data: { lastMessageAt: new Date() } }).catch(() => {})
      }
      return { id: m?.id ?? null, failedReason: m?.failedReason ?? null, delivered: !!m?.externalId }
    },
  })
  for (const [op, handler] of Object.entries(tools)) nervo.handle(op, async (input, ctx) => (await handler(input, ctx)) as unknown as JsonValue)
  // resumo do funil para o diagnóstico (só números agregados; 10/12/2026)
  const funil = createFunnelSummaryTool({ query, ...(opts.clientAccountIds ? { clientAccountIds: opts.clientAccountIds } : {}) })
  nervo.handle(FUNNEL_SUMMARY_OPERATION, async (input) => (await funil(input)) as unknown as JsonValue)

  const janela = createAgentWindow({ store: createPgAgentStore(query), mind: nervo.mind, log })
  for (const type of AGENT_EVENTS) nervo.on(type, (e) => janela.onMindEvent(type, (e.payload && typeof e.payload === 'object' && !Array.isArray(e.payload) ? e.payload : {}) as Record<string, unknown>))
  return janela
}
