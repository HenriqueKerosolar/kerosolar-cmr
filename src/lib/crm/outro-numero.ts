import 'server-only'
// 📲 "Me chama no meu outro número" (dono, 30/11/2026): o operador informa o outro número do cliente; o CRM liga esse
// número AO MESMO LEAD (nova conversa de WhatsApp do lead) e abre a conversa com o template APROVADO
// "kerosolar_retomada_atendimento" (Utilidade, com o texto do operador em {{2}}) — número novo não tem janela de
// 24 h, então texto livre não sai. Daí em diante o que o operador escreve vai para esse número (é a conversa mais
// recente do lead) e a resposta do cliente cai no mesmo lead.
import { prisma } from '@/lib/prisma'

export const TEMPLATE_OUTRO_NUMERO = 'kerosolar_retomada_atendimento'
export const TEXTO_PADRAO_OUTRO_NUMERO = 'Conforme você pediu, estou te chamando por este número para continuar o seu atendimento.'
export const TEXTO_PADRAO_ENCAMINHAR = 'Conforme combinado, estou te chamando por este número para falar sobre a proposta de energia solar. Assim que você responder esta mensagem, eu te envio a proposta por aqui.'

/** Só dígitos, com DDI 55. null se não parece celular/fixo brasileiro (ou internacional com DDI). */
export function normalizarTelefone(bruto: string): string | null {
  let d = (bruto || '').replace(/\D/g, '').replace(/^0+/, '')
  if (d.length === 10 || d.length === 11) d = `55${d}`
  if (d.length < 12 || d.length > 15) return null
  return d
}

export type ResultadoOutroNumero = { ok: true; telefone: string } | { ok: false; erro: string }

export async function chamarEmOutroNumero(leadId: string, telefoneBruto: string, texto?: string, userId?: string, propostasIds: string[] = [], nomeOutro?: string): Promise<ResultadoOutroNumero> {
  const tel = normalizarTelefone(telefoneBruto)
  if (!tel) return { ok: false, erro: 'Número inválido. Use DDD + número, ex.: 21 99999-8888.' }
  const lead = await prisma.lead.findUnique({ where: { id: leadId }, include: { contact: true } })
  if (!lead) return { ok: false, erro: 'Lead não encontrado.' }
  const { numeroNaLista } = await import('./lists')
  if (await numeroNaLista(tel, 'no_receive').catch(() => false)) return { ok: false, erro: 'Esse número está na lista de "não enviar".' }

  const tmpl = await prisma.whatsappTemplate.findFirst({ where: { name: TEMPLATE_OUTRO_NUMERO, metaStatus: 'APPROVED' } })
  if (!tmpl) return { ok: false, erro: `O template "${TEMPLATE_OUTRO_NUMERO}" não está aprovado na Meta.` }
  const account = await prisma.whatsappAccount.findFirst({ where: { provider: 'cloud', cloudPhoneNumberId: { not: null } } })
  if (!account?.cloudPhoneNumberId) return { ok: false, erro: 'WhatsApp Cloud não configurado.' }

  // contato do número: o já existente (mesmo whatsappId) ou um novo com o nome do cliente
  // nome de quem vai receber (ex.: o marido); sem nome = o do cliente
  const nome = (nomeOutro ?? '').trim() || lead.contact?.name || null
  let contato = await prisma.contact.findFirst({ where: { OR: [{ whatsappId: tel }, { phone: tel }] } })
    ?? await prisma.contact.create({ data: { name: nome, phone: tel, whatsappId: tel, customFields: { outroNumeroDe: lead.contactId } as object } })
  if (contato.id === lead.contactId) return { ok: false, erro: 'Esse já é o número deste cliente.' }
  // número que já existia no CRM: passa a responder neste lead
  const cfAtual = (contato.customFields as Record<string, unknown> | null) ?? {}
  if (cfAtual.outroNumeroDe !== lead.contactId) {
    contato = await prisma.contact.update({ where: { id: contato.id }, data: { customFields: { ...cfAtual, outroNumeroDe: lead.contactId } as object } })
  }
  const conv = await prisma.conversation.upsert({
    where: { channel_contactId: { channel: 'whatsapp', contactId: contato.id } },
    update: { leadId, resolvedAt: null },
    create: { channel: 'whatsapp', contactId: contato.id, leadId, accountId: account.id, externalId: tel },
  })

  // 📎 propostas a encaminhar quando a pessoa responder (só PDFs enviados neste lead)
  const propostas = propostasIds.length ? await prisma.message.findMany({
    where: { id: { in: propostasIds }, mediaType: 'document', direction: 'outbound', mediaUrl: { not: null }, conversation: { leadId } },
    orderBy: { createdAt: 'asc' }, select: { mediaUrl: true, content: true },
  }) : []
  if (propostas.length) {
    const cfC = (contato.customFields as Record<string, unknown> | null) ?? {}
    await prisma.contact.update({ where: { id: contato.id }, data: { customFields: { ...cfC, outroNumeroDe: cfC.outroNumeroDe ?? lead.contactId, encaminharAoResponder: propostas.map((p, i) => ({ arquivo: p.mediaUrl, nome: `Proposta-KeroSolar-${i + 1}.pdf`, caption: (p.content || '').slice(0, 900) })) } as object } })
  }

  const primeiroNome = (nome ?? '').trim().split(/\s+/)[0] || 'tudo bem'
  const corpoLivre = (texto ?? '').trim() || (propostas.length ? TEXTO_PADRAO_ENCAMINHAR : TEXTO_PADRAO_OUTRO_NUMERO)
  const nVars = new Set([...tmpl.bodyText.matchAll(/\{\{(\d+)\}\}/g)].map((m) => m[1])).size
  const corpo = [primeiroNome, corpoLivre].slice(0, nVars)
  const { componentesDeEnvio } = await import('./template-meta')
  const { sendCloudTemplate } = await import('./cloud-api')
  const id = await sendCloudTemplate(account.cloudPhoneNumberId, tel, tmpl.name, tmpl.language || 'pt_BR', componentesDeEnvio(tmpl, corpo))
  if (!id) return { ok: false, erro: 'A Meta não aceitou o envio do template para esse número.' }

  const conteudo = tmpl.bodyText.replace(/\{\{1\}\}/g, primeiroNome).replace(/\{\{2\}\}/g, corpoLivre)
  const agora = new Date()
  await prisma.message.create({ data: { conversationId: conv.id, direction: 'outbound', senderType: 'human', senderUserId: userId ?? null, content: conteudo, externalId: id } })
  await prisma.conversation.update({ where: { id: conv.id }, data: { lastMessageAt: agora } })
  await prisma.lead.update({ where: { id: leadId }, data: { lastMessageAt: agora } })
  await prisma.note.create({ data: { leadId, type: 'system', content: `📲 Cliente pediu para ser chamado em outro número: +${tel}. Conversa aberta nesse número com o template "${tmpl.displayName ?? tmpl.name}" — as próximas mensagens do CRM vão para ele.${propostas.length ? ` 📎 ${propostas.length} proposta(s) serão encaminhadas assim que esse número responder (regra do WhatsApp: PDF só depois da resposta).` : ''}` } })
  return { ok: true, telefone: tel }
}

/** Quando o número extra responde: envia os PDFs que estavam esperando (uma vez só) e anota no lead. Nunca lança. */
export async function encaminharPendentes(contactId: string, conversationId: string, leadId: string): Promise<void> {
  const contato = await prisma.contact.findUnique({ where: { id: contactId }, select: { customFields: true } })
  const cf = (contato?.customFields as Record<string, unknown> | null) ?? {}
  const pend = Array.isArray(cf.encaminharAoResponder) ? cf.encaminharAoResponder as Array<{ arquivo: string; nome: string; caption?: string }> : []
  if (!pend.length) return
  // tira da fila ANTES de enviar (duas mensagens seguidas não mandam em dobro)
  const { encaminharAoResponder: _fila, ...resto } = cf
  void _fila
  await prisma.contact.update({ where: { id: contactId }, data: { customFields: resto as object } })
  const conv = await prisma.conversation.findUnique({ where: { id: conversationId }, include: { contact: true } })
  if (!conv) return
  const { lerMidiaSalva } = await import('./media')
  const { enviarArquivoNaConversa } = await import('./enviar-arquivo')
  let ok = 0
  const falhas: string[] = []
  for (const p of pend) {
    const buffer = lerMidiaSalva(p.arquivo)
    if (!buffer) { falhas.push(`${p.nome} (arquivo não está mais no CRM)`); continue }
    const r = await enviarArquivoNaConversa({ leadId, conv, buffer, nome: p.nome, mime: 'application/pdf', caption: p.caption ?? '', copiaLocal: p.arquivo })
    if (r.ok) ok++
    else falhas.push(`${p.nome} (${r.erro})`)
  }
  await prisma.note.create({ data: { leadId, type: 'system', content: `📎 Número extra respondeu → ${ok} proposta(s) encaminhada(s).${falhas.length ? ` ⚠️ Não foram: ${falhas.join('; ')}.` : ''}` } }).catch(() => {})
}