import 'server-only'
import { prisma } from '@/lib/prisma'
import { saudacaoAgora, comCumprimento } from './saudacao'
import { dispatchOutbound, moveLeadToStage } from './flow'

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * Motor de fluxo por blocos (estilo Salesbot do Kommo, em lista sequencial).
 * O fluxo de uma etapa fica em stage.flow.blocks (array). Executa bloco a bloco;
 * blocos que esperam (wait/question) pausam e retomam depois.
 *
 * Estado em conversation.flowState = { stageId, index, waitingField }
 */

export type FlowBlock =
  | { id: string; type: 'message'; text: string; mediaUrl?: string; mediaType?: 'image' | 'video' | 'document' }
  | { id: string; type: 'wait'; minutes: number }
  | { id: string; type: 'question'; text: string; field: string }
  | { id: string; type: 'condition'; source: 'field' | 'reply'; field?: string; op: 'contains' | 'equals'; value: string; gotoId: string }
  | { id: string; type: 'move_stage'; targetStageId: string }
  | { id: string; type: 'task'; title: string }
  | { id: string; type: 'notify' }
  | { id: string; type: 'ai' }
  | { id: string; type: 'handoff' }

type FlowState = { stageId: string; index: number; waitingField: string | null }

const norm = (s: string) => (s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim()

async function getBlocks(stageId: string): Promise<FlowBlock[]> {
  const stage = await prisma.stage.findUnique({ where: { id: stageId } })
  const flow = stage?.flow as { blocks?: FlowBlock[] } | null
  return flow?.blocks ?? []
}

type NoReply = { minutes: number; message?: string; targetStageName?: string; moveImmediately?: boolean }
async function getNoReply(stageId: string): Promise<NoReply | null> {
  const stage = await prisma.stage.findUnique({ where: { id: stageId } })
  const flow = stage?.flow as { noReply?: NoReply } | null
  return flow?.noReply && flow.noReply.minutes > 0 ? flow.noReply : null
}

/** Agenda a checagem "sem resposta" (em pergunta de bloco OU após resposta da IA). */
export async function scheduleNoReply(leadId: string, conversationId: string, stageId: string, isSimulator = false, aPartirDe?: Date) {
  if (isSimulator) return
  const nr = await getNoReply(stageId)
  if (!nr) return
  await prisma.scheduledAction.updateMany({ where: { leadId, type: 'flow_noreply', done: false }, data: { done: true } })
  // aPartirDe (guardião): conta o prazo desde a última movimentação do lead na etapa — quem já passou do prazo vai já
  const base = aPartirDe ? aPartirDe.getTime() : Date.now()
  const runAt = new Date(Math.max(base + nr.minutes * 60000, Date.now() + 60_000))
  // createdAt = a base: o handler só cancela se o cliente escrever DEPOIS dela
  await prisma.scheduledAction.create({
    data: { leadId, conversationId, stageId, type: 'flow_noreply', payload: { step: 1 } as any, runAt, ...(aPartirDe ? { createdAt: aPartirDe } : {}) },
  })
}

/** Última movimentação do lead: entrada na etapa atual ou a última mensagem (do cliente ou nossa), o que for mais recente. */
async function ultimaMovimentacao(leadId: string, stageId: string): Promise<Date> {
  const stage = await prisma.stage.findUnique({ where: { id: stageId }, select: { name: true } })
  const entrada = stage ? await prisma.note.findFirst({
    where: { leadId, OR: [{ content: { contains: `"${stage.name}"` } }] }, orderBy: { createdAt: 'desc' }, select: { createdAt: true },
  }) : null
  const msg = await prisma.message.findFirst({ where: { conversation: { leadId } }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } })
  const t = Math.max(entrada?.createdAt.getTime() ?? 0, msg?.createdAt.getTime() ?? 0)
  return t ? new Date(Math.min(t, Date.now())) : new Date()
}

/** Processa a checagem "sem resposta" (chamado pelo agendador). 2 passos: msg → mover etapa. */
export async function handleFlowNoReply(action: { leadId: string; conversationId: string; stageId: string | null; payload: unknown; createdAt: Date }) {
  if (!action.stageId) return
  const lead = await prisma.lead.findUnique({ where: { id: action.leadId } })
  // 01/12/2026 (dono): "mesmo que esteja desabilitada a IA tem que ir, e quando chegar na nova etapa habilita a IA
  // novamente" → IA desligada / atendente assumiu NÃO segura mais o lead na etapa. Só não vai se já mudou de etapa.
  if (!lead || lead.stageId !== action.stageId) return

  // Cliente respondeu depois que a checagem foi agendada? → cancela
  const inbound = await prisma.message.count({
    where: { conversationId: action.conversationId, direction: 'inbound', createdAt: { gt: action.createdAt } },
  })
  if (inbound > 0) return

  const nr = await getNoReply(action.stageId)
  if (!nr) return

  // ⚠️ As travas abaixo valem SÓ quando o destino é "Não respondeu o anúncio" — esse balde
  // é exclusivo de quem entrou e NÃO respondeu nada. Para outros destinos (ex.: Repescagem,
  // que recebe inclusive quem já tem orçamento e sumiu) NÃO bloqueamos o movimento.
  const ehNaoRespondeu = /n[aã]o respondeu/i.test(nr.targetStageName || '')
  if (ehNaoRespondeu) {
    // 2+ mensagens = lead ativo (fez perguntas, enviou conta) → não joga no "não respondeu"
    const totalInbound = await prisma.message.count({
      where: { conversationId: action.conversationId, direction: 'inbound' },
    })
    if (totalInbound > 1) return
    // já tem qualificação solar (conta, kWh, orçamento) → também não joga nesse balde
    const cf = (lead.customFields as Record<string, unknown> | null) ?? {}
    if (cf.solar || cf.billValue || cf.consumoKwh) return
  }
  const step = (action.payload as { step?: number })?.step ?? 1
  // moveImmediately: 1 passo só (transfere direto, sem mensagem intermediária)
  if (step === 1 && !nr.moveImmediately) {
    if (nr.message) await dispatchOutbound(action.conversationId, nr.message, undefined, 'ai')
    await prisma.scheduledAction.create({
      data: { leadId: action.leadId, conversationId: action.conversationId, stageId: action.stageId, type: 'flow_noreply', payload: { step: 2 } as any, runAt: new Date(Date.now() + nr.minutes * 60000) },
    })
  } else {
    // ainda sem resposta (ou transferência direta) → move pra etapa de destino
    await setState(action.conversationId, null)
    if (nr.targetStageName) {
      const target = await prisma.stage.findFirst({ where: { name: { equals: nr.targetStageName, mode: 'insensitive' } } })
      if (target) {
        // 📞 Lead que JÁ recebeu orçamento e sumiu é valioso → antes de "arquivar" na Repescagem,
        //    cria uma TAREFA e marca prioridade pra um humano tentar retomar o contato.
        const cf = (lead.customFields as Record<string, unknown> | null) ?? {}
        if (cf.solar || cf.billValue || cf.consumoKwh) {
          await prisma.lead.update({ where: { id: action.leadId }, data: { highPriority: true } }).catch(() => {})
          await prisma.task.create({
            data: { leadId: action.leadId, title: '📞 Orçamento sem retorno — retomar contato com o cliente', type: 'call', dueAt: new Date() },
          }).catch(() => {})
        }
        // IA volta a ficar LIGADA na etapa nova (regra do dono, 01/12/2026) — antes de entrar, para a mensagem da etapa sair
        if (!lead.aiEnabled || lead.humanOnly) {
          await prisma.lead.update({ where: { id: action.leadId }, data: { aiEnabled: true, humanOnly: false } }).catch(() => {})
          await prisma.conversation.updateMany({ where: { leadId: action.leadId }, data: { aiEnabled: true } }).catch(() => {})
          await prisma.note.create({ data: { leadId: action.leadId, type: 'system', content: 'IA religada ao mudar de etapa por falta de resposta (regra do dono).' } }).catch(() => {})
        }
        await moveLeadToStage(action.leadId, target.id, `Sem resposta — movido para "${target.name}".`)
      }
    }
  }
}

async function setState(conversationId: string, state: FlowState | null) {
  await prisma.conversation.update({ where: { id: conversationId }, data: { flowState: state as any } })
}

/** Inicia o fluxo de blocos da etapa (quando o lead entra). */
export async function startBlockFlow(leadId: string, conversationId: string, stageId: string, isSimulator = false) {
  const blocks = await getBlocks(stageId)
  if (!blocks.length) return false
  await runFrom(leadId, conversationId, stageId, 0, null, isSimulator)
  return true
}

/** Retoma o fluxo quando o cliente responde uma pergunta. */
export async function resumeOnReply(conversationId: string, leadId: string, text: string): Promise<boolean> {
  const conv = await prisma.conversation.findUnique({ where: { id: conversationId } })
  const st = conv?.flowState as FlowState | null
  if (!st || !st.waitingField) return false
  // Estado preso de uma etapa antiga? (lead já foi movido) → limpa e deixa a IA responder.
  const leadNow = await prisma.lead.findUnique({ where: { id: leadId }, select: { stageId: true } })
  if (leadNow && st.stageId !== leadNow.stageId) {
    await setState(conversationId, null)
    return false
  }
  // cliente respondeu → cancela checagens "sem resposta" pendentes
  await prisma.scheduledAction.updateMany({ where: { leadId, type: 'flow_noreply', done: false }, data: { done: true } })
  // salva a resposta no campo do lead
  const isSimulator = conv?.channel === 'simulator'
  const lead = await prisma.lead.findUnique({ where: { id: leadId } })
  const cf = (lead?.customFields as Record<string, unknown> | null) ?? {}
  cf[st.waitingField] = text
  await prisma.lead.update({ where: { id: leadId }, data: { customFields: cf as any } })
  await runFrom(leadId, conversationId, st.stageId, st.index, text, isSimulator)
  return true
}

/** Retoma após um bloco "wait" (chamado pelo agendador). */
export async function resumeAfterWait(conversationId: string, leadId: string, stageId: string, index: number) {
  const conv = await prisma.conversation.findUnique({ where: { id: conversationId } })
  const st = conv?.flowState as FlowState | null
  // só retoma se ainda estiver no mesmo ponto (não mudou de etapa nem respondeu)
  if (!st || st.stageId !== stageId || st.index !== index || st.waitingField) return
  const isSimulator = conv?.channel === 'simulator'
  await runFrom(leadId, conversationId, stageId, index, null, isSimulator)
}

function findIndexById(blocks: FlowBlock[], id: string): number {
  return blocks.findIndex((b) => b.id === id)
}

/** Caminha pelos blocos a partir de `start`. lastReply = última resposta do cliente (p/ condição). */
async function runFrom(leadId: string, conversationId: string, stageId: string, start: number, lastReply: string | null, isSimulator = false) {
  const blocks = await getBlocks(stageId)
  let i = start
  let guard = 0
  while (i < blocks.length && guard++ < 100) {
    const b = blocks[i]
    switch (b.type) {
      case 'message': {
        const texto = await fill(b.text, leadId)
        await new Promise((r) => setTimeout(r, Math.min(6000, 700 + texto.length * 30))) // simula digitação
        await dispatchOutbound(conversationId, texto, b.mediaUrl ? { url: b.mediaUrl, type: b.mediaType ?? 'image' } : undefined, 'ai')
        i++
        break
      }
      case 'wait': {
        if (isSimulator) { i++; break } // no simulador: pula o delay e continua o fluxo
        await setState(conversationId, { stageId, index: i + 1, waitingField: null })
        await prisma.scheduledAction.create({
          data: { leadId, conversationId, stageId, type: 'flow_continue', payload: { stageId, index: i + 1 } as any, runAt: new Date(Date.now() + (b.minutes || 0) * 60000) },
        })
        return
      }
      case 'question': {
        await dispatchOutbound(conversationId, await fill(b.text, leadId), undefined, 'ai')
        await setState(conversationId, { stageId, index: i + 1, waitingField: b.field })
        await scheduleNoReply(leadId, conversationId, stageId, isSimulator)
        return // pausa esperando a resposta
      }
      case 'condition': {
        let base = ''
        if (b.source === 'reply') base = lastReply ?? ''
        else {
          const lead = await prisma.lead.findUnique({ where: { id: leadId } })
          const cf = (lead?.customFields as Record<string, unknown> | null) ?? {}
          base = String(cf[b.field ?? ''] ?? '')
        }
        const match = b.op === 'equals' ? norm(base) === norm(b.value) : norm(base).includes(norm(b.value))
        if (match) {
          const j = findIndexById(blocks, b.gotoId)
          i = j >= 0 ? j : i + 1
        } else i++
        break
      }
      case 'move_stage': {
        await setState(conversationId, null)
        await moveLeadToStage(leadId, b.targetStageId, 'Movido pelo fluxo (bloco).')
        return
      }
      case 'task': {
        await prisma.task.create({ data: { leadId, title: b.title || 'Tarefa do fluxo', type: 'followup', dueAt: new Date() } })
        i++
        break
      }
      case 'notify': {
        await prisma.lead.update({ where: { id: leadId }, data: { highPriority: true } })
        await prisma.task.create({ data: { leadId, title: '🔔 Lead sinalizado pelo fluxo', type: 'call', dueAt: new Date() } })
        i++
        break
      }
      case 'ai': {
        await setState(conversationId, null) // entrega pra IA: próximas mensagens vão pro agente
        // Se a etapa tem "sem resposta" (ex.: → Repescagem), arma o relógio aqui — senão o
        // lead silencioso ficaria parado pra sempre (não há bloco de pergunta pra armar).
        await scheduleNoReply(leadId, conversationId, stageId, isSimulator)
        return
      }
      case 'handoff': {
        await setState(conversationId, null)
        const { performHandoff } = await import('./handoff')
        await performHandoff(leadId, conversationId, 'Transferido pelo fluxo (bloco)')
        return
      }
      default:
        i++
    }
  }
  await setState(conversationId, null) // fim do fluxo
  // Fluxo terminou sem pausa/IA → ainda assim arma o "sem resposta" da etapa, se houver.
  await scheduleNoReply(leadId, conversationId, stageId, isSimulator)
}

/** Substitui variáveis no texto: {nome} (1º nome do contato) e {SAUDACAO} (Bom dia/tarde/noite). */
async function fill(text: string, leadId: string): Promise<string> {
  const lead = await prisma.lead.findUnique({ where: { id: leadId }, include: { contact: true } })
  const nome = lead?.contact?.name?.split(' ')[0] ?? ''
  const spHour = Number(new Intl.DateTimeFormat('pt-BR', { hour: 'numeric', hour12: false, timeZone: 'America/Sao_Paulo' }).format(new Date()))
  const saud = saudacaoAgora()
  return (text || '').replace(/\{nome\}/gi, nome).replace(/\{saudacao\}/gi, saud)
}

// 🛡️ GUARDIÃO DO FUNIL (dono, 01/12/2026: "quando acabar o tempo programado nessa etapa manda para repescagem para
// continuar o fluxo"). Lead ABERTO numa etapa que tem relógio (noReply) e SEM nenhuma automação pendente = parado para
// sempre (ex.: a mensagem de reengajamento não saiu, a IA estava desligada, o fluxo de blocos terminou). Aqui o
// relógio da etapa é religado → no fim do prazo ele segue para a etapa seguinte (handleFlowNoReply).
const TIPOS_QUE_SEGURAM = ['flow_noreply', 'no_reply', 'reengage', 'flow_continue', 'send_message', 'budget_followup', 'budget_validity', 'chegada_followup', 'after_hours_resume', 'adiada_horario', 'ac_followup', 'send_template']

export async function garantirRelogio(leadId: string): Promise<boolean> {
  const lead = await prisma.lead.findUnique({ where: { id: leadId }, select: { status: true, stageId: true } })
  if (!lead || lead.status !== 'open') return false
  if (!(await getNoReply(lead.stageId))) return false
  const pendentes = await prisma.scheduledAction.count({ where: { leadId, done: false, type: { in: TIPOS_QUE_SEGURAM } } })
  if (pendentes) return false
  const conv = await prisma.conversation.findFirst({ where: { leadId }, orderBy: { lastMessageAt: 'desc' }, select: { id: true, channel: true } })
  if (!conv || conv.channel === 'simulator') return false
  // a última mensagem é do CLIENTE (está esperando a gente) → não é "sem resposta": não mexe (a resposta-garantida cuida)
  const ultima = await prisma.message.findFirst({ where: { conversation: { leadId } }, orderBy: { createdAt: 'desc' }, select: { direction: true } })
  if (ultima?.direction === 'inbound') return false
  // prazo contado desde a última movimentação (dono, 01/12/2026: quem já está há dias parado na Repescagem vai logo
  // para "Leads adquiridos", sem esperar mais 24 h a partir de hoje)
  await scheduleNoReply(leadId, conv.id, lead.stageId, false, await ultimaMovimentacao(leadId, lead.stageId))
  return true
}

/** Varredura de todos os leads abertos (a cada 6 h pelo agendador e no início). Devolve quantos relógios religou. */
export async function varrerRelogios(): Promise<number> {
  const leads = await prisma.lead.findMany({ where: { status: 'open' }, select: { id: true } })
  let n = 0
  for (const l of leads) if (await garantirRelogio(l.id).catch(() => false)) n++
  if (n) console.log(`[guardião do funil] ${n} lead(s) parado(s) voltaram a ter relógio de etapa`)
  return n
}
