import 'server-only'
// 🌐→🟢 Lead do SITE com telefone (dono, 01/12/2026): o CRM chama no WhatsApp na hora, avisando que recebeu o contato
// pelo site e que o atendimento continua pelo WhatsApp. Número novo não tem janela de 24 h → vai o template APROVADO
// "kerosolar_retomada_atendimento" (Utilidade) com o texto em {{2}}. A conversa de WhatsApp fica no MESMO lead e entra
// no funil da etapa (3 h sem resposta → "Não respondeu o anúncio"). Nunca lança.
import { prisma } from '@/lib/prisma'

export const TEXTO_SITE_WHATSAPP = 'Recebemos a sua mensagem pelo nosso site. A partir de agora o seu atendimento continua por aqui, pelo WhatsApp. Para eu preparar o seu orçamento, me envie uma foto da sua conta de luz ou o seu consumo médio em kWh.'

export async function chamarNoWhatsappDoSite(leadId: string): Promise<'enviado' | 'sem-telefone' | 'ja-tem-whatsapp' | 'erro'> {
  try {
    const lead = await prisma.lead.findUnique({ where: { id: leadId }, include: { contact: true } })
    if (!lead?.contact) return 'erro'
    const { normalizarTelefone, TEMPLATE_OUTRO_NUMERO } = await import('./outro-numero')
    const tel = normalizarTelefone(lead.contact.whatsappId || lead.contact.phone || '')
    if (!tel) return 'sem-telefone'
    if (await prisma.conversation.findFirst({ where: { leadId, channel: 'whatsapp' }, select: { id: true } })) return 'ja-tem-whatsapp'
    const { numeroNaLista } = await import('./lists')
    if (await numeroNaLista(tel, 'no_receive').catch(() => false)) return 'erro'

    // o número já é de outro contato (cliente antigo do WhatsApp) → liga aquele contato a este lead (outro-numero.ts)
    const outro = await prisma.contact.findFirst({ where: { whatsappId: tel, NOT: { id: lead.contact.id } }, select: { id: true } })
    if (outro) {
      const { chamarEmOutroNumero } = await import('./outro-numero')
      const r = await chamarEmOutroNumero(leadId, tel, TEXTO_SITE_WHATSAPP)
      if (r.ok) await agendarSemResposta(leadId)
      return r.ok ? 'enviado' : 'erro'
    }

    const tmpl = await prisma.whatsappTemplate.findFirst({ where: { name: TEMPLATE_OUTRO_NUMERO, metaStatus: 'APPROVED' } })
    const account = await prisma.whatsappAccount.findFirst({ where: { provider: 'cloud', cloudPhoneNumberId: { not: null } } })
    if (!tmpl || !account?.cloudPhoneNumberId) return 'erro'
    const contato = await prisma.contact.update({ where: { id: lead.contact.id }, data: { whatsappId: tel, phone: lead.contact.phone || tel } })
    const conv = await prisma.conversation.upsert({
      where: { channel_contactId: { channel: 'whatsapp', contactId: contato.id } },
      update: { leadId },
      create: { channel: 'whatsapp', contactId: contato.id, leadId, accountId: account.id, externalId: tel },
    })
    const primeiroNome = (contato.name ?? '').trim().split(/\s+/)[0] || 'tudo bem'
    const nVars = new Set([...tmpl.bodyText.matchAll(/\{\{(\d+)\}\}/g)].map((m) => m[1])).size
    const { componentesDeEnvio } = await import('./template-meta')
    const { sendCloudTemplate } = await import('./cloud-api')
    const id = await sendCloudTemplate(account.cloudPhoneNumberId, tel, tmpl.name, tmpl.language || 'pt_BR', componentesDeEnvio(tmpl, [primeiroNome, TEXTO_SITE_WHATSAPP].slice(0, nVars)))
    if (!id) {
      await prisma.note.create({ data: { leadId, type: 'system', content: `⚠️ Não consegui chamar no WhatsApp (+${tel}): a Meta recusou o template.` } }).catch(() => {})
      return 'erro'
    }
    const agora = new Date()
    await prisma.message.create({ data: { conversationId: conv.id, direction: 'outbound', senderType: 'ai', content: tmpl.bodyText.replace(/\{\{1\}\}/g, primeiroNome).replace(/\{\{2\}\}/g, TEXTO_SITE_WHATSAPP), externalId: id } })
    await prisma.conversation.update({ where: { id: conv.id }, data: { lastMessageAt: agora } })
    await prisma.lead.update({ where: { id: leadId }, data: { lastMessageAt: agora } })
    await prisma.note.create({ data: { leadId, type: 'system', content: `🟢 Lead do site chamado no WhatsApp (+${tel}): o atendimento continua por lá.` } }).catch(() => {})
    await agendarSemResposta(leadId)
    return 'enviado'
  } catch (e) {
    console.error('[site whatsapp] falhou:', e instanceof Error ? e.message : e)
    return 'erro'
  }
}

/** Liga o relógio de "sem resposta" da etapa atual (3 h → "Não respondeu o anúncio"), na conversa de WhatsApp. */
async function agendarSemResposta(leadId: string) {
  const lead = await prisma.lead.findUnique({ where: { id: leadId }, select: { stageId: true } })
  const conv = await prisma.conversation.findFirst({ where: { leadId, channel: 'whatsapp' }, orderBy: { lastMessageAt: 'desc' }, select: { id: true } })
  if (!lead || !conv) return
  const { scheduleNoReply } = await import('./flow-blocks')
  await scheduleNoReply(leadId, conv.id, lead.stageId).catch(() => {})
}
