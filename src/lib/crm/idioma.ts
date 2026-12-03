// 🌐 Cliente que escreve em OUTRO IDIOMA (dono, 03/12/2026: "Enrique" mandou "¡Hola! Me gustaría conseguir más
// información sobre esto." — "pode responder no idioma dele e mostrar uma tradução para mim?").
// - A língua do cliente fica no lead (customFields.idioma: 'es', 'en'...). Português = sem marca.
// - Tudo o que SAI para ele (IA, mensagens prontas, o operador escrevendo em português) é traduzido na hora do envio.
// - Na tela do CRM, cada mensagem dessa conversa ganha a tradução em português (Message.translation), só para o operador.
import 'server-only'
import { prisma } from '@/lib/prisma'
export { detectarIdioma, nomeIdioma, type Idioma } from './idioma-detectar'
import { detectarIdioma, nomeIdioma, type Idioma } from './idioma-detectar'

async function chamarIa(sistema: string, texto: string): Promise<string | null> {
  try {
    const { loadAiConfig, chat } = await import('./ai')
    const cfg = await loadAiConfig()
    if (!cfg.provider) return null
    const r = await chat(cfg, sistema, [{ role: 'user', content: texto }], 1200)
    const out = (r ?? '').trim().replace(/^"([\s\S]*)"$/, '$1').trim()
    return out || null
  } catch { return null }
}

/** Traduz mantendo emojis, *negrito*, links, números e quebras de linha. null se a IA falhar. */
export async function traduzir(texto: string, para: Idioma | 'pt'): Promise<string | null> {
  if (!texto.trim()) return null
  const lingua = para === 'pt' ? 'português do Brasil' : nomeIdioma(para)
  return chamarIa(
    `Você é um tradutor. Traduza a mensagem de WhatsApp abaixo para ${lingua}. Mantenha o tom, os emojis, a formatação ` +
    `(*negrito*, _itálico_), links, valores (R$), números e quebras de linha. Se já estiver em ${lingua}, devolva igual. ` +
    'Responda APENAS com a tradução, sem aspas e sem explicações.',
    texto,
  )
}

/** Idioma do cliente gravado no lead da conversa (null = português). */
export async function idiomaDaConversa(conversationId: string): Promise<Idioma | null> {
  const c = await prisma.conversation.findUnique({ where: { id: conversationId }, select: { lead: { select: { customFields: true } } } }).catch(() => null)
  const v = ((c?.lead?.customFields as Record<string, unknown> | null) ?? {}).idioma
  return v === 'es' || v === 'en' || v === 'outro' ? v : null
}

/** Mensagem do cliente chegou: grava/limpa o idioma do lead. Devolve o idioma valendo agora (null = português). */
export async function registrarIdiomaDaEntrada(leadId: string, texto: string): Promise<Idioma | null> {
  const lead = await prisma.lead.findUnique({ where: { id: leadId }, select: { customFields: true } }).catch(() => null)
  if (!lead) return null
  const cf = (lead.customFields as Record<string, unknown> | null) ?? {}
  const atual = (cf.idioma === 'es' || cf.idioma === 'en' || cf.idioma === 'outro') ? cf.idioma : null
  const visto = detectarIdioma(texto)
  if (visto && visto !== 'pt' && visto !== atual) {
    await prisma.lead.update({ where: { id: leadId }, data: { customFields: { ...cf, idioma: visto } as object } }).catch(() => {})
    await prisma.note.create({ data: { leadId, type: 'system', content: `🌐 Cliente escreve em ${nomeIdioma(visto)} — a IA responde nesse idioma e o CRM mostra a tradução em português.` } }).catch(() => {})
    return visto
  }
  if (visto === 'pt' && atual) {
    const { idioma: _i, ...resto } = cf
    await prisma.lead.update({ where: { id: leadId }, data: { customFields: resto as object } }).catch(() => {})
    return null
  }
  return atual
}

/** Texto que vai SAIR para um cliente de outro idioma: traduzido (e o original em português para a tela). */
export async function textoParaEnviar(conversationId: string, texto: string): Promise<{ texto: string; traducao: string | null }> {
  const idioma = await idiomaDaConversa(conversationId)
  if (!idioma || idioma === 'outro' || !texto.trim()) return { texto, traducao: null }
  if (detectarIdioma(texto) === idioma) return { texto, traducao: null }   // já está no idioma dele
  const t = await traduzir(texto, idioma)
  return t && t !== texto ? { texto: t, traducao: texto } : { texto, traducao: null }
}

/**
 * Preenche a tradução em português das mensagens recentes da conversa que ainda não têm (entrada do cliente e
 * respostas da IA geradas direto no idioma dele). Só em conversa de cliente de outro idioma. Nunca lança.
 */
export async function traduzirParaOperador(conversationId: string): Promise<void> {
  try {
    if (!(await idiomaDaConversa(conversationId))) return
    const msgs = await prisma.message.findMany({
      where: { conversationId, translation: null }, orderBy: { createdAt: 'desc' }, take: 12,
      select: { id: true, content: true },
    })
    for (const m of msgs) {
      const c = (m.content ?? '').trim()
      if (!c || /^\[.*\]$/.test(c) || detectarIdioma(c) === 'pt') continue
      const t = await traduzir(c, 'pt')
      if (t && t !== c) await prisma.message.update({ where: { id: m.id }, data: { translation: t } }).catch(() => {})
    }
  } catch (e) { console.error('[idioma] tradução para o operador falhou:', e instanceof Error ? e.message : e) }
}

/**
 * Respostas do MOTOR (texto pronto gravado pelo engine e enviado pelo chamador: webhook, ponte do Direct, resposta
 * garantida) para cliente de outro idioma: traduz reply/followUp/followUps e troca o texto gravado no banco (com o
 * original em português na tradução do operador). Mensagem que a IA já escreveu na língua dele passa igual.
 */
export async function traduzirResultadoDoMotor<R extends { conversationId: string; reply: string | null; followUp?: string | null; followUps?: string[] }>(r: R, desde: Date): Promise<R> {
  try {
    if (!r?.conversationId || !(await idiomaDaConversa(r.conversationId))) return r
    const trocar = async (orig: string | null | undefined): Promise<string | null | undefined> => {
      if (!orig?.trim()) return orig
      const t = await textoParaEnviar(r.conversationId, orig)
      if (!t.traducao) return orig
      await prisma.message.updateMany({
        where: { conversationId: r.conversationId, direction: 'outbound', content: orig, createdAt: { gte: desde } },
        data: { content: t.texto, translation: orig },
      }).catch(() => {})
      return t.texto
    }
    const out = { ...r }
    out.reply = (await trocar(r.reply)) ?? null
    if (r.followUp !== undefined) out.followUp = (await trocar(r.followUp)) ?? null
    if (r.followUps?.length) out.followUps = await Promise.all(r.followUps.map(async (f) => (await trocar(f)) ?? f))
    return out
  } catch { return r }
}
