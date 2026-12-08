import 'server-only'
import { prisma } from '@/lib/prisma'

/**
 * Contato QUALIFICADO de anúncio de WhatsApp → evento na Meta, uma vez por lead (dono, 08/12/2026: até então a Meta só
 * sabia das vendas e aprendia quem gosta de conversar). Vai só o identificador do clique (ctwa_clid), sem telefone.
 * Melhor esforço: nunca lança.
 */
export async function qualificadoParaMeta(leadId: string): Promise<void> {
  try {
    const lead = await prisma.lead.findUnique({
      where: { id: leadId },
      include: { contact: true, conversations: { where: { channel: 'whatsapp' }, include: { account: true }, take: 1 } },
    })
    const cf = (lead?.customFields as Record<string, unknown> | null) ?? {}
    const clid = (lead?.contact as { ctwaClid?: string | null } | null)?.ctwaClid
    if (!lead || !clid || cf.qualificadoMetaEm) return
    const { sendCapiEvent } = await import('./capi')
    const ok = await sendCapiEvent({ eventName: 'QualifiedLead', ctwaClid: clid, wabaId: lead.conversations[0]?.account?.cloudWabaId ?? null, eventId: `${leadId}:qualified` })
    if (!ok) return
    const atual = await prisma.lead.findUnique({ where: { id: leadId }, select: { customFields: true } })
    await prisma.lead.update({ where: { id: leadId }, data: { customFields: { ...((atual?.customFields as Record<string, unknown> | null) ?? {}), qualificadoMetaEm: new Date().toISOString() } as object } })
  } catch (e) {
    console.error('[capi] qualificado falhou (ignorado):', e)
  }
}
