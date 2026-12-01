import 'server-only'
// 📣 CAMPANHA para "Leads adquiridos" há mais de 30 dias (dono, 01/12/2026). Uma propaganda (texto livre) vai pelo
// template APROVADO "kerosolar_novidade" (Marketing, {{1}} nome + {{2}} propaganda) — fora da janela de 24 h só sai
// template. Cada cliente recebe UMA vez por CICLO; "Novo ciclo" libera todos de novo. Envio espaçado (30–90 s,
// ordem sorteada), só em horário comercial e no máximo LIMITE_DIA por dia, pela fila de ações agendadas (sobrevive a
// reinício). Respeita a lista "não enviar" / PARAR. O disparo é sempre do dono (botão na tela Campanhas).
import { prisma } from '@/lib/prisma'

export const TEMPLATE_CAMPANHA = 'kerosolar_novidade'
export const LIMITE_DIA = 50   // dono, 01/12/2026: "faz só para 50 por dia"
const CHAVE = 'campanha'
const DIA = 24 * 60 * 60 * 1000
export const CORPO_TEMPLATE = 'Olá {{1}}! Aqui é da KeroSolar ☀️\n\n{{2}}\n\nSe quiser saber mais, é só responder esta mensagem.\n\nPara não receber mais mensagens, responda PARAR.'

type Config = { ciclo: number; texto: string; disparadoEm?: string | null }

export async function lerConfig(): Promise<Config> {
  const r = await prisma.systemConfig.findUnique({ where: { key: CHAVE } })
  try { return { ciclo: 1, texto: '', ...(r?.value ? JSON.parse(r.value) : {}) } } catch { return { ciclo: 1, texto: '' } }
}
async function salvarConfig(c: Config) {
  const value = JSON.stringify(c)
  await prisma.systemConfig.upsert({ where: { key: CHAVE }, create: { key: CHAVE, value }, update: { value } })
}

/** A Meta não aceita quebra de linha, tabulação nem 4+ espaços seguidos dentro de uma variável. */
export function limparPropaganda(texto: string): string {
  return (texto || '').replace(/\r?\n+/g, ' ').replace(/\t/g, ' ').replace(/ {4,}/g, '   ').trim().slice(0, 900)
}

/** Leads elegíveis: em "Leads adquiridos" há 30+ dias, com WhatsApp, fora da lista "não enviar", sem receber neste ciclo. */
export async function elegiveis(ciclo?: number): Promise<Array<{ leadId: string; contactId: string; telefone: string; nome: string; conversationId: string | null }>> {
  const c = ciclo ?? (await lerConfig()).ciclo
  const etapa = await prisma.stage.findFirst({ where: { name: { contains: 'adquiridos', mode: 'insensitive' } }, select: { id: true, name: true } })
  if (!etapa) return []
  const leads = await prisma.lead.findMany({
    where: { stageId: etapa.id },
    select: {
      id: true, createdAt: true, lastMessageAt: true,
      contact: { select: { id: true, name: true, phone: true, whatsappId: true, customFields: true } },
      notes: { where: { content: { contains: `"${etapa.name}"` } }, orderBy: { createdAt: 'desc' }, take: 1, select: { createdAt: true } },
      conversations: { where: { channel: 'whatsapp' }, orderBy: { lastMessageAt: 'desc' }, take: 1, select: { id: true } },
    },
  })
  const { numeroNaLista } = await import('./lists')
  const corte = Date.now() - 30 * DIA
  const vistos = new Set<string>()
  const out: Array<{ leadId: string; contactId: string; telefone: string; nome: string; conversationId: string | null }> = []
  for (const l of leads) {
    if (!l.contact) continue
    const tel = (l.contact.whatsappId || l.contact.phone || '').replace(/\D/g, '')
    if (tel.length < 12 || vistos.has(tel)) continue
    const entrou = (l.notes[0]?.createdAt ?? l.lastMessageAt ?? l.createdAt).getTime()
    if (entrou > corte) continue
    const cf = (l.contact.customFields as Record<string, unknown> | null) ?? {}
    if (Number(cf.campanhaCiclo) === c) continue
    if (await numeroNaLista(tel, 'no_receive').catch(() => false)) continue
    vistos.add(tel)
    out.push({ leadId: l.id, contactId: l.contact.id, telefone: tel, nome: (l.contact.name ?? '').trim(), conversationId: l.conversations[0]?.id ?? null })
  }
  return out
}

export async function statusCampanha() {
  const cfg = await lerConfig()
  const tmpl = await prisma.whatsappTemplate.findUnique({ where: { name: TEMPLATE_CAMPANHA }, select: { metaStatus: true } })
  const [pendentes, faltam] = await Promise.all([
    prisma.scheduledAction.count({ where: { type: 'campanha_envio', done: false } }),
    elegiveis(cfg.ciclo),
  ])
  const enviadosNoCiclo = await prisma.contact.count({ where: { customFields: { path: ['campanhaCiclo'], equals: cfg.ciclo } } })
  return { ciclo: cfg.ciclo, texto: cfg.texto, disparadoEm: cfg.disparadoEm ?? null, template: tmpl?.metaStatus ?? 'NAO_CRIADO', pendentes, enviadosNoCiclo, elegiveis: faltam.length }
}

/** Cria o template "kerosolar_novidade" e manda para aprovação da Meta (uma vez). */
export async function criarTemplateCampanha(): Promise<string> {
  const existe = await prisma.whatsappTemplate.findUnique({ where: { name: TEMPLATE_CAMPANHA } })
  const t = existe ?? await prisma.whatsappTemplate.create({
    data: {
      name: TEMPLATE_CAMPANHA, displayName: 'Campanha — propaganda livre (Leads adquiridos)', category: 'MARKETING', language: 'pt_BR',
      bodyText: CORPO_TEMPLATE, actionType: 'campanha',
      variables: [{ index: 1, description: 'nome do cliente' }, { index: 2, description: 'texto da propaganda' }] as object,
      metaStatus: 'NAO_ENVIADO',
    },
  })
  if (t.metaStatus === 'APPROVED' || t.metaStatus === 'PENDING') return t.metaStatus
  const { submeterTemplate } = await import('./template-meta')
  const r = await submeterTemplate(t.id)
  return r.metaStatus ?? 'PENDING'
}

/** Ordem sorteada (Fisher-Yates). */
function embaralhar<T>(a: T[]): T[] {
  const b = [...a]
  for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [b[i], b[j]] = [b[j], b[i]] }
  return b
}

/** Agenda o envio da propaganda para os elegíveis deste ciclo, com pausas e limite diário. */
export async function dispararCampanha(textoBruto: string): Promise<{ agendados: number; primeiro: Date | null; ultimo: Date | null }> {
  const texto = limparPropaganda(textoBruto)
  if (texto.length < 10) throw new Error('Escreva a propaganda (pelo menos 10 letras).')
  const tmpl = await prisma.whatsappTemplate.findUnique({ where: { name: TEMPLATE_CAMPANHA } })
  if (tmpl?.metaStatus !== 'APPROVED') throw new Error('O template da campanha ainda não foi aprovado pela Meta. Aguarde a aprovação e tente de novo.')
  if (await prisma.scheduledAction.count({ where: { type: 'campanha_envio', done: false } })) throw new Error('Já há uma campanha em andamento. Espere terminar ou cancele.')
  const cfg = await lerConfig()
  const lista = embaralhar(await elegiveis(cfg.ciclo))
  if (!lista.length) throw new Error('Ninguém para receber neste ciclo (todos já receberam ou nenhum lead tem 30+ dias em Leads adquiridos). Use "Começar novo ciclo".')
  const { nextAllowedSlot, respeitaHorarioGlobal, janelaDoFunil } = await import('./schedule-window')
  const janela = janelaDoFunil(null, null)
  let cursor = Date.now() + 60_000
  const porDia = new Map<string, number>()
  let primeiro: Date | null = null, ultimo: Date | null = null
  for (const d of lista) {
    let quando = nextAllowedSlot(respeitaHorarioGlobal(new Date(cursor)), janela)
    let dia = quando.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })
    while ((porDia.get(dia) ?? 0) >= LIMITE_DIA) {   // estourou o dia → começo do próximo horário permitido
      quando = nextAllowedSlot(respeitaHorarioGlobal(new Date(quando.getTime() + 12 * 60 * 60 * 1000)), janela)
      dia = quando.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })
    }
    porDia.set(dia, (porDia.get(dia) ?? 0) + 1)
    await prisma.scheduledAction.create({
      data: { leadId: d.leadId, conversationId: d.conversationId ?? '', type: 'campanha_envio', payload: { ciclo: cfg.ciclo, contactId: d.contactId } as object, runAt: quando },
    })
    primeiro ??= quando
    ultimo = quando
    cursor = quando.getTime() + (30 + Math.floor(Math.random() * 61)) * 1000   // 30–90 s até o próximo
  }
  await salvarConfig({ ...cfg, texto, disparadoEm: new Date().toISOString() })
  return { agendados: lista.length, primeiro, ultimo }
}

export async function novoCiclo(): Promise<number> {
  const cfg = await lerConfig()
  await salvarConfig({ ...cfg, ciclo: cfg.ciclo + 1, disparadoEm: null })
  return cfg.ciclo + 1
}

export async function cancelarCampanha(): Promise<number> {
  const r = await prisma.scheduledAction.updateMany({ where: { type: 'campanha_envio', done: false }, data: { done: true } })
  return r.count
}

/** Executa UM envio da fila (chamado pelo agendador). Nunca lança. */
export async function enviarUmaCampanha(a: { leadId: string; conversationId: string | null; payload: unknown }): Promise<void> {
  try {
    const p = (a.payload as { ciclo?: number; contactId?: string }) ?? {}
    const cfg = await lerConfig()
    if (!p.contactId || p.ciclo !== cfg.ciclo || !cfg.texto) return
    const contato = await prisma.contact.findUnique({ where: { id: p.contactId } })
    if (!contato) return
    const cf = (contato.customFields as Record<string, unknown> | null) ?? {}
    if (Number(cf.campanhaCiclo) === cfg.ciclo) return
    const tel = (contato.whatsappId || contato.phone || '').replace(/\D/g, '')
    const { numeroNaLista } = await import('./lists')
    if (!tel || await numeroNaLista(tel, 'no_receive').catch(() => false)) return
    const tmpl = await prisma.whatsappTemplate.findUnique({ where: { name: TEMPLATE_CAMPANHA } })
    const account = await prisma.whatsappAccount.findFirst({ where: { provider: 'cloud', cloudPhoneNumberId: { not: null } } })
    if (!tmpl || tmpl.metaStatus !== 'APPROVED' || !account?.cloudPhoneNumberId) return
    const nome = (contato.name ?? '').trim().split(/\s+/)[0]?.replace(/[^\p{L}'-]/gu, '') || 'tudo bem'
    const { componentesDeEnvio } = await import('./template-meta')
    const { sendCloudTemplate } = await import('./cloud-api')
    const id = await sendCloudTemplate(account.cloudPhoneNumberId, tel, tmpl.name, tmpl.language || 'pt_BR', componentesDeEnvio(tmpl, [nome, cfg.texto]))
    // marca mesmo se a Meta recusar: não insiste no mesmo cliente neste ciclo
    await prisma.contact.update({ where: { id: contato.id }, data: { customFields: { ...cf, campanhaCiclo: cfg.ciclo, campanhaEm: new Date().toISOString(), campanhaOk: !!id } as object } })
    if (!id) { console.error('[campanha] Meta recusou o envio para o lead %s', a.leadId); return }
    if (a.conversationId) {
      const conteudo = tmpl.bodyText.replace(/\{\{1\}\}/g, nome).replace(/\{\{2\}\}/g, cfg.texto)
      await prisma.message.create({ data: { conversationId: a.conversationId, direction: 'outbound', senderType: 'ai', content: `📣 ${conteudo}`, externalId: id } }).catch(() => {})
    }
    await prisma.note.create({ data: { leadId: a.leadId, type: 'system', content: `📣 Campanha (ciclo ${cfg.ciclo}) enviada.` } }).catch(() => {})
  } catch (e) {
    console.error('[campanha] erro (ignorado):', e instanceof Error ? e.message : e)
  }
}
