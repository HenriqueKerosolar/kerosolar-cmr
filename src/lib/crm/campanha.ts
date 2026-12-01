import 'server-only'
// 📣 CAMPANHAS (dono, 01/12/2026): "te dou o tema, o Marketing faz e você envia".
//  • PROPAGANDA: o dono dá o tema no CRM → pedido `marketing.content.request` ao Marketing (Nervo) → o Marketing cria
//    (texto, imagem ou vídeo) → volta em `marketing.content.ready` → o dono aprova e dispara para TODOS com WhatsApp
//    (menos "não enviar"/PARAR e a etapa Profissionais). Cada contato recebe cada propaganda uma vez só.
//  • SEQUÊNCIA de "Leads adquiridos": 3 mensagens criadas pelo Marketing (uma vez), uma por mês a partir da entrada na
//    etapa; depois disso nunca mais. Quem sai de "Leads adquiridos" (respondeu) para de receber.
//  • MOTOR: fila de ações agendadas, pausas de 30–90 s em ordem sorteada, horário comercial, no máximo LIMITE_DIA por
//    dia (somando propaganda + sequência); o que não couber vai para o dia seguinte. Fora da janela de 24 h só sai
//    template aprovado: texto (kerosolar_novidade), com imagem (…_imagem) ou com vídeo (…_video).
import { prisma } from '@/lib/prisma'

export const LIMITE_DIA = 50   // dono, 01/12/2026: "faz só para 50 por dia"
const DIA = 24 * 60 * 60 * 1000
export const CORPO_TEMPLATE = 'Olá {{1}}! Aqui é da KeroSolar ☀️\n\n{{2}}\n\nSe quiser saber mais, é só responder esta mensagem.\n\nPara não receber mais mensagens, responda PARAR.'
export type Formato = 'texto' | 'imagem' | 'video'
export const TEMPLATES: Record<Formato, string> = { texto: 'kerosolar_novidade', imagem: 'kerosolar_novidade_imagem', video: 'kerosolar_novidade_video' }
/** compatibilidade com a 1ª versão */
export const TEMPLATE_CAMPANHA = TEMPLATES.texto

export type ItemConteudo = { ordem: number; texto: string; midia?: { tipo: 'image' | 'video'; url: string } }
export type Pedido = {
  requestId: string; kind: 'propaganda' | 'sequencia'; formato: Formato; briefing: string
  status: 'aguardando' | 'pronto' | 'erro' | 'aprovado' | 'disparado'; criadoEm: string; erro?: string; itens?: ItemConteudo[]
  disparadoEm?: string; agendados?: number
}

// ── armazenamento simples (SystemConfig) ────────────────────────────────────────────────────────────────
async function lerJson<T>(chave: string, padrao: T): Promise<T> {
  const r = await prisma.systemConfig.findUnique({ where: { key: chave } })
  try { return r?.value ? JSON.parse(r.value) as T : padrao } catch { return padrao }
}
async function salvarJson(chave: string, v: unknown) {
  const value = JSON.stringify(v)
  await prisma.systemConfig.upsert({ where: { key: chave }, create: { key: chave, value }, update: { value } })
}
export const lerPedidos = () => lerJson<Pedido[]>('marketing_pedidos', [])
const salvarPedidos = (p: Pedido[]) => salvarJson('marketing_pedidos', p.slice(-30))
export const lerSequencia = () => lerJson<{ requestId: string; formato: Formato; itens: ItemConteudo[] } | null>('campanha_sequencia', null)

/** A Meta não aceita quebra de linha, tabulação nem 4+ espaços seguidos dentro de uma variável. */
export function limparPropaganda(texto: string): string {
  return (texto || '').replace(/\r?\n+/g, ' ').replace(/\t/g, ' ').replace(/ {4,}/g, '   ').trim().slice(0, 900)
}

// ── 1) pedido ao Marketing ──────────────────────────────────────────────────────────────────────────────
export async function pedirAoMarketing(kind: 'propaganda' | 'sequencia', formato: Formato, briefing: string): Promise<Pedido> {
  const tema = (briefing || '').trim().slice(0, 2000)
  if (tema.length < 5) throw new Error('Escreva o tema da propaganda.')
  const { getCrmNervo } = await import('@/lib/nervo/fromEnv')
  const { loadNervoConfig } = await import('@/lib/nervo/config')
  const nervo = getCrmNervo()
  const cfg = loadNervoConfig(process.env, { publicAppUrl: process.env.NEXT_PUBLIC_APP_URL, sealSecret: process.env.SESSION_SECRET })
  if (!nervo || cfg.status !== 'ready') throw new Error('O CRM não está conectado ao Marketing (Nervo desligado).')
  const requestId = `mkt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
  const r = await nervo.publishMarketingContentRequest({
    clientAccountId: cfg.config.mindMarketingClientAccountId, requestId, kind, briefing: tema, formato,
    quantidade: kind === 'sequencia' ? 3 : 1, canal: 'whatsapp_template',
    limites: { textoMax: 900, semQuebraDeLinha: true, imagem: { tipos: ['image/jpeg', 'image/png'], maxMB: 5 }, video: { tipos: ['video/mp4'], maxMB: 16, maxSegundos: 60 } },
  })
  if (r !== 'queued') throw new Error(r === 'unpaired' ? 'O CRM ainda não está pareado com o Marketing.' : 'Falha ao falar com o Marketing. Tente de novo.')
  const pedido: Pedido = { requestId, kind, formato, briefing: tema, status: 'aguardando', criadoEm: new Date().toISOString() }
  await salvarPedidos([...(await lerPedidos()), pedido])
  return pedido
}

/** `marketing.content.ready` → guarda o conteúdo criado (idempotente). */
export async function receberConteudo(p: { requestId: string; ok: boolean; error?: string; itens?: ItemConteudo[] }): Promise<void> {
  const pedidos = await lerPedidos()
  const i = pedidos.findIndex((x) => x.requestId === p.requestId)
  if (i < 0 || pedidos[i].status !== 'aguardando') return
  pedidos[i] = p.ok && p.itens?.length
    ? { ...pedidos[i], status: 'pronto', itens: p.itens.map((it) => ({ ...it, texto: limparPropaganda(it.texto) })).sort((a, b) => a.ordem - b.ordem) }
    : { ...pedidos[i], status: 'erro', erro: p.error || 'O Marketing não conseguiu criar o conteúdo.' }
  await salvarPedidos(pedidos)
  const { enviarPush } = await import('./push')
  await enviarPush({ title: '📣 Conteúdo do Marketing pronto', body: pedidos[i].status === 'pronto' ? 'Abra Campanhas para aprovar.' : `Erro: ${pedidos[i].erro}`, url: '/campanhas', tag: `mkt-${p.requestId}` }).catch(() => {})
}

// ── templates (um por formato) ──────────────────────────────────────────────────────────────────────────
/** Garante o template do formato; imagem/vídeo usam a 1ª mídia do Marketing como exemplo para a aprovação. */
export async function garantirTemplate(formato: Formato, exemploMidia?: string): Promise<string> {
  const nome = TEMPLATES[formato]
  const existe = await prisma.whatsappTemplate.findUnique({ where: { name: nome } })
  if (existe?.metaStatus === 'APPROVED' || existe?.metaStatus === 'PENDING') return existe.metaStatus
  if (formato !== 'texto' && !exemploMidia && !existe?.headerUrl) return 'SEM_EXEMPLO'
  const t = existe ?? await prisma.whatsappTemplate.create({
    data: {
      name: nome, displayName: `Campanha — ${formato === 'texto' ? 'só texto' : `com ${formato}`}`, category: 'MARKETING', language: 'pt_BR',
      bodyText: CORPO_TEMPLATE, actionType: 'campanha',
      variables: [{ index: 1, description: 'nome do cliente' }, { index: 2, description: 'texto da propaganda' }] as object,
      ...(formato !== 'texto' ? { headerType: formato === 'imagem' ? 'IMAGE' : 'VIDEO', headerUrl: exemploMidia } : {}),
      metaStatus: 'NAO_ENVIADO',
    },
  })
  const { submeterTemplate } = await import('./template-meta')
  return (await submeterTemplate(t.id)).metaStatus ?? 'PENDING'
}
export async function criarTemplateCampanha() { return garantirTemplate('texto') }

// ── público ────────────────────────────────────────────────────────────────────────────────────────────
type Destino = { leadId: string; contactId: string; telefone: string; nome: string; conversationId: string }

/** Todos com WhatsApp, menos "não enviar"/PARAR e a etapa Profissionais; um por telefone; sem quem já recebeu esta propaganda. */
export async function publicoTodos(requestId?: string): Promise<Destino[]> {
  const convs = await prisma.conversation.findMany({
    where: { channel: 'whatsapp', leadId: { not: null } },
    select: { id: true, leadId: true, lastMessageAt: true, contact: { select: { id: true, name: true, phone: true, whatsappId: true, customFields: true } }, lead: { select: { status: true, stage: { select: { name: true } } } } },
    orderBy: { lastMessageAt: 'desc' },
  })
  const { numeroNaLista } = await import('./lists')
  const vistos = new Set<string>()
  const out: Destino[] = []
  for (const c of convs) {
    if (!c.contact || !c.leadId) continue
    if (/^profissionais$/i.test(c.lead?.stage?.name?.trim() ?? '')) continue
    const tel = (c.contact.whatsappId || c.contact.phone || '').replace(/\D/g, '')
    if (tel.length < 12 || vistos.has(tel)) continue
    vistos.add(tel)
    const cf = (c.contact.customFields as Record<string, unknown> | null) ?? {}
    if (requestId && Array.isArray(cf.propagandasRecebidas) && (cf.propagandasRecebidas as string[]).includes(requestId)) continue
    if (await numeroNaLista(tel, 'no_receive').catch(() => false)) continue
    out.push({ leadId: c.leadId, contactId: c.contact.id, telefone: tel, nome: (c.contact.name ?? '').trim(), conversationId: c.id })
  }
  return out
}

function embaralhar<T>(a: T[]): T[] {
  const b = [...a]
  for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [b[i], b[j]] = [b[j], b[i]] }
  return b
}

// ── 2) aprovar ─────────────────────────────────────────────────────────────────────────────────────────
/** Propaganda: agenda para todos (pausas, 50/dia). Sequência: passa a valer para "Leads adquiridos". */
export async function aprovarPedido(requestId: string): Promise<string> {
  const pedidos = await lerPedidos()
  const i = pedidos.findIndex((x) => x.requestId === requestId)
  const p = pedidos[i]
  if (!p || p.status !== 'pronto' || !p.itens?.length) throw new Error('Esse conteúdo não está pronto para aprovar.')
  const st = await garantirTemplate(p.formato, p.itens[0].midia?.url)
  if (st !== 'APPROVED') throw new Error(`O template de ${p.formato} ainda não está aprovado pela Meta (${st}). Mandei para aprovação — tente de novo quando a Meta aprovar.`)
  if (p.kind === 'sequencia') {
    await salvarJson('campanha_sequencia', { requestId, formato: p.formato, itens: p.itens.slice(0, 3) })
    pedidos[i] = { ...p, status: 'aprovado' }
    await salvarPedidos(pedidos)
    const n = await iniciarSequenciaParaTodos()
    return `Sequência aprovada: vale para quem entrar em "Leads adquiridos". ${n} leads que já estão lá começam a receber (1 por mês, 3 no total).`
  }
  const lista = embaralhar(await publicoTodos(requestId))
  if (!lista.length) throw new Error('Ninguém para receber essa propaganda.')
  const { nextAllowedSlot, respeitaHorarioGlobal, janelaDoFunil } = await import('./schedule-window')
  const janela = janelaDoFunil(null, null)
  let cursor = Date.now() + 60_000
  for (const d of lista) {
    const quando = nextAllowedSlot(respeitaHorarioGlobal(new Date(cursor)), janela)
    await prisma.scheduledAction.create({ data: { leadId: d.leadId, conversationId: d.conversationId, type: 'campanha_envio', payload: { requestId, contactId: d.contactId } as object, runAt: quando } })
    cursor = quando.getTime() + (30 + Math.floor(Math.random() * 61)) * 1000
  }
  pedidos[i] = { ...p, status: 'disparado', disparadoEm: new Date().toISOString(), agendados: lista.length }
  await salvarPedidos(pedidos)
  return `${lista.length} pessoas vão receber, até ${LIMITE_DIA} por dia, com pausas e só em horário comercial (cerca de ${Math.ceil(lista.length / LIMITE_DIA)} dia(s)).`
}

// ── sequência de "Leads adquiridos" ──────────────────────────────────────────────────────────────────────
/** Agenda o passo 1 (1 mês depois de entrar) para quem está em Leads adquiridos e ainda não começou/terminou. */
export async function iniciarSequencia(leadId: string): Promise<boolean> {
  if (!(await lerSequencia())) return false
  const lead = await prisma.lead.findUnique({ where: { id: leadId }, select: { stage: { select: { name: true } }, contact: { select: { customFields: true } }, notes: { where: { content: { contains: 'Leads adquiridos' } }, orderBy: { createdAt: 'desc' }, take: 1, select: { createdAt: true } }, lastMessageAt: true, createdAt: true } })
  if (!lead || !/adquiridos/i.test(lead.stage?.name ?? '')) return false
  const cf = (lead.contact?.customFields as Record<string, unknown> | null) ?? {}
  if (cf.sequenciaAdqFim) return false
  if (await prisma.scheduledAction.count({ where: { leadId, type: 'sequencia_adq', done: false } })) return false
  const conv = await prisma.conversation.findFirst({ where: { leadId, channel: 'whatsapp' }, orderBy: { lastMessageAt: 'desc' }, select: { id: true } })
  if (!conv) return false
  const passo = Math.min(3, Number(cf.sequenciaAdqPasso ?? 0) + 1)
  const entrou = (lead.notes[0]?.createdAt ?? lead.lastMessageAt ?? lead.createdAt).getTime()
  const runAt = new Date(Math.max(entrou + passo * 30 * DIA, Date.now() + 5 * 60_000))
  await prisma.scheduledAction.create({ data: { leadId, conversationId: conv.id, type: 'sequencia_adq', payload: { passo } as object, runAt } })
  return true
}
export async function iniciarSequenciaParaTodos(): Promise<number> {
  const leads = await prisma.lead.findMany({ where: { stage: { name: { contains: 'adquiridos', mode: 'insensitive' } } }, select: { id: true } })
  let n = 0
  for (const l of leads) if (await iniciarSequencia(l.id).catch(() => false)) n++
  return n
}

// ── 3) envio (agendador) ───────────────────────────────────────────────────────────────────────────────
/** Quantos envios de campanha já saíram hoje (propaganda + sequência). */
async function enviadosHoje(): Promise<number> {
  const dia = new Date().toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })
  const c = await lerJson<{ dia: string; n: number }>('campanha_contador', { dia, n: 0 })
  return c.dia === dia ? c.n : 0
}
async function contarEnvio() {
  const dia = new Date().toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })
  await salvarJson('campanha_contador', { dia, n: (await enviadosHoje()) + 1 })
}

/** Passou do limite do dia → devolve a próxima data (amanhã, no horário comercial, com sorteio de minutos). */
async function adiarSeLotado(): Promise<Date | null> {
  if ((await enviadosHoje()) < LIMITE_DIA) return null
  const { nextAllowedSlot, respeitaHorarioGlobal, janelaDoFunil } = await import('./schedule-window')
  const amanha = new Date(Date.now() + 14 * 60 * 60 * 1000 + Math.floor(Math.random() * 3 * 60 * 60 * 1000))
  return nextAllowedSlot(respeitaHorarioGlobal(amanha), janelaDoFunil(null, null))
}

async function enviarTemplate(contactId: string, conversationId: string | null, leadId: string, item: ItemConteudo, formato: Formato, rotulo: string): Promise<boolean> {
  const contato = await prisma.contact.findUnique({ where: { id: contactId } })
  if (!contato) return false
  const tel = (contato.whatsappId || contato.phone || '').replace(/\D/g, '')
  const { numeroNaLista } = await import('./lists')
  if (!tel || await numeroNaLista(tel, 'no_receive').catch(() => false)) return false
  const tmpl = await prisma.whatsappTemplate.findUnique({ where: { name: TEMPLATES[formato] } })
  const account = await prisma.whatsappAccount.findFirst({ where: { provider: 'cloud', cloudPhoneNumberId: { not: null } } })
  if (!tmpl || tmpl.metaStatus !== 'APPROVED' || !account?.cloudPhoneNumberId) return false
  const nome = (contato.name ?? '').trim().split(/\s+/)[0]?.replace(/[^\p{L}'-]/gu, '') || 'tudo bem'
  const comps: object[] = []
  if (formato !== 'texto' && item.midia?.url) comps.push({ type: 'header', parameters: [formato === 'imagem' ? { type: 'image', image: { link: item.midia.url } } : { type: 'video', video: { link: item.midia.url } }] })
  comps.push({ type: 'body', parameters: [{ type: 'text', text: nome }, { type: 'text', text: limparPropaganda(item.texto) }] })
  const { sendCloudTemplate } = await import('./cloud-api')
  const id = await sendCloudTemplate(account.cloudPhoneNumberId, tel, tmpl.name, tmpl.language || 'pt_BR', comps)
  if (!id) { console.error('[campanha] Meta recusou o envio (%s) para o lead %s', rotulo, leadId); return false }
  await contarEnvio()
  if (conversationId) {
    const conteudo = tmpl.bodyText.replace(/\{\{1\}\}/g, nome).replace(/\{\{2\}\}/g, limparPropaganda(item.texto))
    await prisma.message.create({ data: { conversationId, direction: 'outbound', senderType: 'ai', content: `📣 ${conteudo}`, externalId: id, ...(item.midia?.url ? { mediaUrl: item.midia.url, mediaType: item.midia.tipo } : {}) } }).catch(() => {})
  }
  await prisma.note.create({ data: { leadId, type: 'system', content: `📣 ${rotulo} enviada.` } }).catch(() => {})
  return true
}

/** Uma propaganda da fila. Devolve uma data quando precisa ADIAR (limite do dia). Nunca lança. */
export async function enviarUmaCampanha(a: { leadId: string; conversationId: string | null; payload: unknown }): Promise<Date | null> {
  try {
    const p = (a.payload as { requestId?: string; contactId?: string }) ?? {}
    if (!p.requestId || !p.contactId) return null
    const pedido = (await lerPedidos()).find((x) => x.requestId === p.requestId)
    if (!pedido?.itens?.length) return null
    const contato = await prisma.contact.findUnique({ where: { id: p.contactId }, select: { customFields: true } })
    const cf = (contato?.customFields as Record<string, unknown> | null) ?? {}
    const recebidas = Array.isArray(cf.propagandasRecebidas) ? cf.propagandasRecebidas as string[] : []
    if (recebidas.includes(p.requestId)) return null
    const adiar = await adiarSeLotado()
    if (adiar) return adiar
    await prisma.contact.update({ where: { id: p.contactId }, data: { customFields: { ...cf, propagandasRecebidas: [...recebidas, p.requestId].slice(-50) } as object } })
    await enviarTemplate(p.contactId, a.conversationId, a.leadId, pedido.itens[0], pedido.formato, 'Propaganda')
  } catch (e) { console.error('[campanha] erro (ignorado):', e instanceof Error ? e.message : e) }
  return null
}

/** Um passo da sequência de Leads adquiridos. Agenda o próximo (1 mês depois) até o 3º; depois, nunca mais. */
export async function enviarPassoSequencia(a: { leadId: string; conversationId: string | null; payload: unknown }): Promise<Date | null> {
  try {
    const seq = await lerSequencia()
    const passo = Number((a.payload as { passo?: number })?.passo ?? 1)
    const lead = await prisma.lead.findUnique({ where: { id: a.leadId }, select: { contactId: true, stage: { select: { name: true } }, contact: { select: { customFields: true } } } })
    if (!seq || !lead?.contactId || !/adquiridos/i.test(lead.stage?.name ?? '')) return null   // saiu da etapa: para
    const cf = (lead.contact?.customFields as Record<string, unknown> | null) ?? {}
    if (cf.sequenciaAdqFim || Number(cf.sequenciaAdqPasso ?? 0) >= passo) return null
    const adiar = await adiarSeLotado()
    if (adiar) return adiar
    const item = seq.itens[passo - 1]
    if (!item) return null
    await prisma.contact.update({ where: { id: lead.contactId }, data: { customFields: { ...cf, sequenciaAdqPasso: passo, ...(passo >= 3 ? { sequenciaAdqFim: true } : {}) } as object } })
    await enviarTemplate(lead.contactId, a.conversationId, a.leadId, item, seq.formato, `Sequência Leads adquiridos (${passo}/3)`)
    if (passo < 3 && a.conversationId) {
      await prisma.scheduledAction.create({ data: { leadId: a.leadId, conversationId: a.conversationId, type: 'sequencia_adq', payload: { passo: passo + 1 } as object, runAt: new Date(Date.now() + 30 * DIA) } })
    }
  } catch (e) { console.error('[sequencia adq] erro (ignorado):', e instanceof Error ? e.message : e) }
  return null
}

export async function cancelarCampanha(): Promise<number> {
  const r = await prisma.scheduledAction.updateMany({ where: { type: 'campanha_envio', done: false }, data: { done: true } })
  return r.count
}

export async function statusCampanha() {
  const [pedidos, seq, pendentes, pendSeq, hoje] = await Promise.all([
    lerPedidos(), lerSequencia(),
    prisma.scheduledAction.count({ where: { type: 'campanha_envio', done: false } }),
    prisma.scheduledAction.count({ where: { type: 'sequencia_adq', done: false } }),
    enviadosHoje(),
  ])
  const templates = await prisma.whatsappTemplate.findMany({ where: { name: { in: Object.values(TEMPLATES) } }, select: { name: true, metaStatus: true } })
  return { pedidos: [...pedidos].reverse(), sequenciaAtiva: !!seq, sequencia: seq, pendentes, pendSeq, hoje, templates }
}
