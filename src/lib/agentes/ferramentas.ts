// As FERRAMENTAS `crm.*` que a equipe de IA do Mind (avendo.atendimento) chama neste CRM pelo Nervo — pedido K1 (29/11/2026).
// Todas sobre as estruturas que o CRM JÁ tem (leads, etapas, conversas, mensagens, notas, tarefas, listas de números); nenhuma
// tabela de atendimento nova. Mesmo contrato do Avendo (B8):
//   entrada `{ clientAccountId, target?, params?, idempotencyKey?, approvalRef? }`;
//   resposta `{ ok: true, data }` (gravação devolve `data.id`) ou `{ ok: false, error: { code, message, retryable } }` (recusa
//   de negócio); falha técnica LANÇA (o Nervo devolve erro e o Mind trata como falha da chamada).
//
// Cliente: só a KeroSolar (`KEROSOLAR_CLIENT_ACCOUNT_ID`), e só numa execução que ESTE CRM pediu ao Mind (o id dela vem no
// começo da chave `<runId>:...`). Senão `unknown_client`.
//
// Privacidade: nada de nome, telefone, e-mail ou documento sai para o Mind; texto de conversa sai limpo (`scrubText` + o nome
// do contato trocado por [nome]) e curto. Rascunho e nota ficam DENTRO do CRM (linha do tempo do lead) e nunca vão ao cliente.
//
// Efeito externo (`crm.lead.qualify`, `crm.message.send`): só com uma decisão "aprovar" gravada na janela deste CRM por um
// ADMINISTRADOR para a MESMA operação, alvo e parâmetros (hash), ainda não usada por outra chamada (uma aprovação = uma
// execução; a mesma chamada repetida devolve o mesmo resultado sem repetir o efeito). A ação roda em nome de quem aprovou
// (que precisa continuar administrador ativo) e respeita as regras de envio de sempre (janela de 24 h, lista de bloqueio,
// cliente que pediu atendimento só humano).
import { createHash } from 'node:crypto'
import type { PgQuery } from '@lib/nervo'
import { normalizarNumero } from '@/lib/crm/numero'
import {
  KEROSOLAR_CLIENT_ACCOUNT_ID,
  normName,
  SEND_DISABLED_MESSAGE,
  paramsHash,
  reasonCode,
  reasonParam,
  refuse,
  runIdOf,
  scrubText,
  stageParam,
  textParam,
  type AgentApprovalRecord,
  type ToolRefusal,
  type ToolResult,
} from './contrato'
import { approvalOf } from './registro'

type Row = Record<string, unknown>
const num = (v: unknown) => Number(v)
const numOrNull = (v: unknown) => (v === null || v === undefined ? null : Number(v))
const DAY = 86_400_000
/** Prazo para a ação aprovada ser executada (o Mind tem o mesmo limite de validade da aprovação). */
const APPROVAL_WINDOW_MS = 7 * DAY
/** Pedido ainda sem o número da execução (o Mind respondeu e a gravação local está a caminho). */
const REQUESTING_GRACE_MS = 15 * 60_000
/** Janela de atendimento do WhatsApp/Meta: a mesma margem de `janelaAberta` (flow.ts). */
const WINDOW_MS = (24 * 60 - 10) * 60_000
/** Tempo (ms desde 1970, UTC) de uma coluna TIMESTAMP(3) do Prisma, que guarda UTC sem fuso. */
const ms = (col: string) => `floor(extract(epoch from ${col}) * 1000)::float8`

export interface AtendimentoToolDeps {
  query: PgQuery
  now?: () => number
  /** Troca de etapa pelo caminho de sempre do CRM (`moverLeadDeEtapa`: status, nota, automação da etapa, desfecho ao Marketing). */
  moveLeadStage(input: { leadId: string; stageId: string; actorUserId: string; note: string }): Promise<'moved' | 'unchanged' | 'not_found'>
  /**
   * Envio pelo caminho de sempre (`dispatchOutbound` como atendente, em nome de quem aprovou). Devolve a mensagem gravada:
   * `id` nulo = nada foi gravado; `failedReason` = o canal recusou (ex.: janela de 24 h).
   */
  sendMessage(input: { conversationId: string; text: string; actorUserId: string }): Promise<{ id: string | null; failedReason: string | null; delivered: boolean }>
  /**
   * Envio REAL ligado? (produção: `AGENTES_ENVIO_REAL=ligado`). Ausente = DESLIGADO: `crm.message.send` devolve a recusa
   * `send_disabled` (simulado), não chama `sendMessage` e não gasta a aprovação.
   */
  realSendEnabled?: () => boolean
  log?: (level: 'info' | 'warn' | 'error', message: string, meta?: Record<string, unknown>) => void
}

export type CallCtx = { callId: string; tenant?: string }
export type ToolHandler = (input: unknown, ctx: CallCtx) => Promise<ToolResult>

interface Verified {
  runId: string
}

/** Id determinístico a partir da chave (gravação idempotente: a mesma chamada nunca grava duas vezes). */
const keyId = (op: string, key: string) => `agt-${createHash('sha256').update(`${op}|${key}`).digest('hex').slice(0, 40)}`
const iso = (t: number | null) => (t === null ? null : new Date(t).toISOString())
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Troca as partes do nome do contato (3+ letras) por [nome] antes de limpar telefone/e-mail/documento. */
function scrubWithName(text: unknown, name: string | null, max: number): string {
  let t = typeof text === 'string' ? text : ''
  for (const part of (name ?? '').split(/\s+/).filter((p) => p.length >= 3)) t = t.replace(new RegExp(`(?<![\\p{L}])${escapeRe(part)}(?![\\p{L}])`, 'giu'), '[nome]')
  return scrubText(t, max)
}

export function createAtendimentoTools(deps: AtendimentoToolDeps): Record<string, ToolHandler> {
  const { query } = deps
  const now = deps.now ?? Date.now
  const log = deps.log ?? (() => undefined)

  /**
   * O cliente é a KeroSolar e a execução que chama foi pedida PELA janela deste CRM (o id dela vem na chave). Execução
   * desconhecida, cancelada ou recusada: recusa. Nada do pedido vem do Mind além desses dois ids.
   */
  async function verify(input: unknown, key: unknown): Promise<Verified | ToolRefusal> {
    const o = input && typeof input === 'object' ? (input as Record<string, unknown>) : {}
    const runId = runIdOf(key)
    if (o.clientAccountId !== KEROSOLAR_CLIENT_ACCOUNT_ID || !runId) return refuse('unknown_client', 'cliente desconhecido neste CRM')
    const rows = await query(
      `SELECT run_id, status FROM agent_runs
        WHERE run_id = $1 OR (run_id IS NULL AND status = 'requesting' AND created_at >= $2)
        ORDER BY (run_id = $1) DESC NULLS LAST LIMIT 1`,
      [runId, now() - REQUESTING_GRACE_MS],
    )
    const r = rows.rows[0]
    if (!r) return refuse('unknown_client', 'cliente desconhecido neste CRM (nenhum pedido desta execução feito pela janela do CRM)')
    if (r.status === 'cancelled' || r.status === 'refused') return refuse('run_closed', 'a execução foi cancelada ou recusada no CRM')
    return { runId }
  }
  const refused = (v: Verified | ToolRefusal): v is ToolRefusal => (v as ToolRefusal).ok === false

  /** Alvo da ação: conversa ou lead (com a conversa mais recente dele, se houver). */
  async function resolveTarget(target: unknown): Promise<{ leadId: string | null; conversationId: string | null } | null> {
    if (typeof target !== 'string' || !target.trim() || target.length > 200) return null
    const t = target.trim()
    const c = await query(`SELECT id, "leadId" FROM conversations WHERE id = $1`, [t])
    if (c.rows[0]) return { leadId: (c.rows[0].leadId as string | null) ?? null, conversationId: String(c.rows[0].id) }
    const l = await query(`SELECT id FROM leads WHERE id = $1`, [t])
    if (!l.rows[0]) return null
    const lc = await query(`SELECT id FROM conversations WHERE "leadId" = $1 ORDER BY coalesce("lastMessageAt", "createdAt") DESC LIMIT 1`, [t])
    return { leadId: t, conversationId: (lc.rows[0]?.id as string | undefined) ?? null }
  }

  /** Números (normalizados) de um contato que estão na lista "não enviar" (opt-out, reclamação, bloqueio manual). */
  async function blockedPhones(contacts: { phone: unknown; whatsappId: unknown }[]): Promise<Set<string>> {
    const all = [...new Set(contacts.flatMap((c) => [c.phone, c.whatsappId]).filter((v): v is string => typeof v === 'string').map((v) => normalizarNumero(v.split('@')[0] ?? '')).filter(Boolean))]
    if (!all.length) return new Set()
    const r = await query(`SELECT phone FROM number_rules WHERE kind = 'no_send' AND phone = ANY($1::text[])`, [all])
    return new Set(r.rows.map((x) => String(x.phone)))
  }
  const isBlocked = (blocked: Set<string>, c: { phone: unknown; whatsappId: unknown }) =>
    [c.phone, c.whatsappId].some((v) => typeof v === 'string' && blocked.has(normalizarNumero(v.split('@')[0] ?? '')))

  // ---------------------------------------------------------------- leitura

  async function leadsList(input: unknown, ctx: CallCtx): Promise<ToolResult> {
    const v = await verify(input, ctx.callId)
    if (refused(v)) return v
    const t = now()
    const rows = await query(
      `SELECT l.id, l.source, l."humanOnly", l."highPriority", s.name AS stage, s."isWon", s."isLost", s."funnelLevel",
              ${ms('l."createdAt"')} AS created_ms, ${ms('coalesce(l."lastMessageAt", l."updatedAt")')} AS last_ms,
              c.phone, c."whatsappId", c."utmReferral" ->> 'utm_source' AS utm_source, (c."adReferral" IS NOT NULL) AS from_ad,
              EXISTS (SELECT 1 FROM conversations cv WHERE cv."leadId" = l.id) AS has_conversation
         FROM leads l
         JOIN stages s ON s.id = l."stageId"
         LEFT JOIN contacts c ON c.id = l."contactId"
        WHERE l.status = 'open'
        ORDER BY coalesce(l."lastMessageAt", l."updatedAt") DESC, l.id LIMIT 50`,
    )
    const total = await query(`SELECT count(*)::int AS n FROM leads WHERE status = 'open'`)
    const blocked = await blockedPhones(rows.rows as { phone: unknown; whatsappId: unknown }[])
    // SÓ o que o agente precisa: nada de nome, telefone, e-mail ou documento
    const leads = rows.rows.map((r) => ({
      id: String(r.id),
      stage: String(r.stage),
      stageKind: r.isWon ? 'won' : r.isLost ? 'lost' : ((r.funnelLevel as string | null) ?? 'open'),
      ageDays: Math.max(0, Math.floor((t - num(r.created_ms)) / DAY)),
      source: [r.source ?? null, r.from_ad ? 'anuncio' : null, r.utm_source ? scrubText(r.utm_source, 40) : null].filter(Boolean).join(':') || null,
      lastContactAt: iso(num(r.last_ms)),
      daysSinceLastContact: Math.max(0, Math.floor((t - num(r.last_ms)) / DAY)),
      hasConversation: r.has_conversation === true,
      highPriority: r.highPriority === true,
      // pediu para não receber (lista "não enviar"): o agente não propõe follow-up
      optedOut: isBlocked(blocked, r as { phone: unknown; whatsappId: unknown }),
      // recusou o robô: só pessoas falam com ele
      humanOnly: r.humanOnly === true,
    }))
    return { ok: true, data: { leads, total: num(total.rows[0]?.n ?? leads.length), shown: leads.length, asOf: iso(t) } }
  }

  async function conversationsList(input: unknown, ctx: CallCtx): Promise<ToolResult> {
    const v = await verify(input, ctx.callId)
    if (refused(v)) return v
    const t = now()
    const since = t - 30 * DAY
    const convs = await query(
      `SELECT cv.id, cv."leadId", cv.channel::text AS channel, (cv."resolvedAt" IS NULL) AS open, ct.name AS contact_name,
              ${ms('cv."createdAt"')} AS opened_ms,
              (SELECT ${ms('max(m."createdAt")')} FROM messages m WHERE m."conversationId" = cv.id AND m.direction = 'inbound') AS last_in_ms,
              (SELECT ${ms('max(m."createdAt")')} FROM messages m WHERE m."conversationId" = cv.id AND m.direction = 'outbound') AS last_out_ms,
              (SELECT ${ms('min(m."createdAt")')} FROM messages m WHERE m."conversationId" = cv.id AND m.direction = 'inbound') AS first_in_ms
         FROM conversations cv
         JOIN contacts ct ON ct.id = cv."contactId"
        WHERE coalesce(cv."lastMessageAt", cv."createdAt") >= to_timestamp($1::float8 / 1000) AT TIME ZONE 'UTC'
        ORDER BY coalesce(cv."lastMessageAt", cv."createdAt") DESC, cv.id LIMIT 20`,
      [since],
    )
    const ids = convs.rows.map((c) => String(c.id))
    const msgs = ids.length
      ? await query(
          `SELECT "conversationId", direction::text AS direction, "senderType"::text AS sender, content, "failedReason", ${ms('"createdAt"')} AS at_ms FROM (
             SELECT m.*, row_number() OVER (PARTITION BY m."conversationId" ORDER BY m."createdAt" DESC, m.id DESC) AS rn
               FROM messages m WHERE m."conversationId" = ANY($1::text[])
           ) x WHERE rn <= 6 ORDER BY "conversationId", "createdAt", id`,
          [ids],
        )
      : { rows: [] as Row[] }
    // primeira resposta: a primeira mensagem nossa depois da primeira do cliente
    const firstOut = ids.length
      ? await query(
          `SELECT m."conversationId", ${ms('min(m."createdAt")')} AS first_out_ms FROM messages m
            WHERE m."conversationId" = ANY($1::text[]) AND m.direction = 'outbound'
              AND m."createdAt" > (SELECT min(i."createdAt") FROM messages i WHERE i."conversationId" = m."conversationId" AND i.direction = 'inbound')
            GROUP BY m."conversationId"`,
          [ids],
        )
      : { rows: [] as Row[] }
    const firstOutOf = new Map(firstOut.rows.map((r) => [String(r.conversationId), num(r.first_out_ms)]))
    const byConv = new Map<string, Row[]>()
    for (const m of msgs.rows) byConv.set(String(m.conversationId), [...(byConv.get(String(m.conversationId)) ?? []), m])
    const conversations = convs.rows.map((c) => {
      const lin = numOrNull(c.last_in_ms)
      const lout = numOrNull(c.last_out_ms)
      const fin = numOrNull(c.first_in_ms)
      const fout = firstOutOf.get(String(c.id)) ?? null
      const waiting = c.open === true && lin !== null && (lout === null || lin > lout) ? Math.floor((t - lin) / 60_000) : 0
      const name = (c.contact_name as string | null) ?? null
      return {
        id: String(c.id),
        leadId: (c.leadId as string | null) ?? null,
        channel: String(c.channel),
        status: c.open === true ? 'aberta' : 'resolvida',
        waitingMinutes: Math.max(0, waiting),
        firstResponseMinutes: fin === null || fout === null ? null : Math.max(0, Math.round((fout - fin) / 60_000)),
        windowOpen: lin !== null && t - lin < WINDOW_MS,
        lastMessages: (byConv.get(String(c.id)) ?? []).map((m) => ({
          from: m.direction === 'inbound' ? 'cliente' : m.sender === 'human' ? 'atendente' : m.sender === 'ai' ? 'ia' : 'sistema',
          at: iso(num(m.at_ms)),
          text: scrubWithName(m.content, name, 300),
          ...(m.failedReason ? { notDelivered: true } : {}),
        })),
      }
    })
    return { ok: true, data: { conversations, window: { from: iso(since), to: iso(t), days: 30 } } }
  }

  async function lossesList(input: unknown, ctx: CallCtx): Promise<ToolResult> {
    const v = await verify(input, ctx.callId)
    if (refused(v)) return v
    const t = now()
    const days = 90
    const since = t - days * DAY
    const rows = await query(
      `SELECT l.id, l."lossReason", s.name AS stage, ${ms('coalesce(l."closedAt", l."updatedAt")')} AS closed_ms
         FROM leads l JOIN stages s ON s.id = l."stageId"
        WHERE l.status = 'lost' AND coalesce(l."closedAt", l."updatedAt") >= to_timestamp($1::float8 / 1000) AT TIME ZONE 'UTC'
        ORDER BY coalesce(l."closedAt", l."updatedAt") DESC, l.id LIMIT 200`,
      [since],
    )
    // etapa de onde o lead saiu para a perda: a penúltima troca de etapa da linha do tempo (notas 'stage_change': ...para "X")
    const ids = rows.rows.map((r) => String(r.id))
    const moves = ids.length
      ? await query(
          `SELECT "leadId", content FROM (
             SELECT n."leadId", n.content, row_number() OVER (PARTITION BY n."leadId" ORDER BY n."createdAt" DESC, n.id DESC) AS rn
               FROM notes n WHERE n."leadId" = ANY($1::text[]) AND n.type = 'stage_change'
           ) x WHERE rn = 2`,
          [ids],
        )
      : { rows: [] as Row[] }
    const fromOf = new Map(moves.rows.map((r) => [String(r.leadId), /para "([^"]{1,80})"/.exec(String(r.content))?.[1] ?? null]))
    const losses = rows.rows.map((r) => {
      const label = r.lossReason ? scrubText(r.lossReason, 120) : 'sem motivo informado'
      return { leadId: String(r.id), reasonCode: reasonCode(label), reason: label, stage: String(r.stage), fromStage: fromOf.get(String(r.id)) ?? null, date: iso(num(r.closed_ms)) }
    })
    const count = <K extends string>(key: (x: (typeof losses)[number]) => K) => {
      const m = new Map<K, number>()
      for (const x of losses) m.set(key(x), (m.get(key(x)) ?? 0) + 1)
      return [...m].sort((a, b) => b[1] - a[1])
    }
    const labels = new Map(losses.map((x) => [x.reasonCode, x.reason]))
    return {
      ok: true,
      data: {
        window: { from: iso(since), to: iso(t), days },
        sample: losses.length,
        byReason: count((x) => x.reasonCode).map(([code, n]) => ({ code, label: labels.get(code) ?? code, count: n })),
        byStage: count((x) => x.fromStage ?? 'desconhecida').map(([stage, n]) => ({ stage, count: n })),
        losses,
        note: losses.length < 10 ? 'amostra pequena (menos de 10 perdas na janela): não dá para concluir' : 'amostra suficiente para uma leitura inicial',
      },
    }
  }

  // ---------------------------------------------------------------- rascunho e nota (sem aprovação; nunca chegam ao cliente)

  const writeKey = (input: unknown, ctx: CallCtx) => {
    const k = input && typeof input === 'object' ? (input as Record<string, unknown>).idempotencyKey : undefined
    return typeof k === 'string' && k.length >= 8 && k.length <= 200 ? k : ctx.callId
  }

  /** Nota na linha do tempo do lead ou, sem lead, tarefa da equipe; id determinístico pela chave (idempotente). */
  async function saveNote(op: string, key: string, leadId: string | null, note: { type: string; text: string; taskTitle: string; taskType: 'followup' | 'other' }) {
    const id = keyId(op, key)
    if (leadId) {
      await query(`INSERT INTO notes (id, "leadId", type, content) VALUES ($1,$2,$3,$4) ON CONFLICT (id) DO NOTHING RETURNING id`, [id, leadId, note.type, note.text.slice(0, 4096)])
      return { id, kind: note.type === 'ai_supervision' ? 'supervision_note' : 'internal_note', leadId }
    }
    await query(
      `INSERT INTO tasks (id, "leadId", title, type, status, "updatedAt") VALUES ($1, NULL, $2, $3::"TaskType", 'pending', now()) ON CONFLICT (id) DO NOTHING RETURNING id`,
      [id, `${note.taskTitle}: ${note.text}`.slice(0, 500), note.taskType],
    )
    return { id, kind: 'task', leadId: null }
  }

  async function followupDraft(input: unknown, ctx: CallCtx): Promise<ToolResult> {
    const key = writeKey(input, ctx)
    const v = await verify(input, key)
    if (refused(v)) return v
    const o = input as Record<string, unknown>
    const text = textParam(o.params)
    if (!text) return refuse('invalid_params', 'o rascunho precisa do texto da mensagem (params.texto)')
    const where = await resolveTarget(o.target)
    if (!where?.leadId) return refuse('target_not_found', 'contato não encontrado neste CRM')
    const quando = (o.params as Record<string, unknown>)?.quando
    const when = typeof quando === 'string' ? ` (quando: ${quando.slice(0, 80)})` : ''
    const saved = await saveNote('crm.followup.draft', key, where.leadId, {
      type: 'ai_draft',
      text: `🤖 Rascunho de follow-up sugerido pela equipe de IA — NÃO enviado ao cliente${when}:\n\n${text}`,
      taskTitle: 'Follow-up sugerido pela IA (rascunho, não enviado)',
      taskType: 'followup',
    })
    return { ok: true, data: { ...saved, sent: false } }
  }

  async function supervisionNote(input: unknown, ctx: CallCtx): Promise<ToolResult> {
    const key = writeKey(input, ctx)
    const v = await verify(input, key)
    if (refused(v)) return v
    const o = input as Record<string, unknown>
    const p = (o.params ?? {}) as Record<string, unknown>
    const parts = [
      typeof p.problema === 'string' ? `Ponto: ${p.problema.trim().slice(0, 300)}` : null,
      typeof p.sugestao === 'string' ? `Sugestão: ${p.sugestao.trim().slice(0, 300)}` : null,
      typeof p.gravidade === 'string' ? `Gravidade: ${p.gravidade.trim().slice(0, 20)}` : null,
      textParam(p, 1500) ?? (typeof p.nota === 'string' ? p.nota.trim().slice(0, 1500) : null),
    ].filter(Boolean)
    if (!parts.length) return refuse('invalid_params', 'a nota precisa de texto (params.texto ou params.problema/sugestao)')
    // lead conhecido: nota na linha do tempo dele; sem alvo conhecido: tarefa da equipe
    const where = await resolveTarget(o.target)
    const saved = await saveNote('crm.supervision.note', key, where?.leadId ?? null, {
      type: 'ai_supervision',
      text: `🧭 Nota de supervisão da equipe de IA (interna, nunca enviada ao cliente):\n\n${parts.join('\n')}`,
      taskTitle: 'Supervisão (IA)',
      taskType: 'other',
    })
    return { ok: true, data: { ...saved, sent: false } }
  }

  // ---------------------------------------------------------------- efeito externo (só com aprovação gravada na janela)

  /**
   * Reserva para ESTA chamada a aprovação gravada na janela para a mesma operação/alvo/parâmetros (uma aprovação = uma
   * execução). Se o Mind mandou a referência da aprovação (`approvalRef`), ela tem de ser exatamente essa.
   */
  async function claimApproval(v: Verified, op: string, input: Record<string, unknown>, key: string): Promise<AgentApprovalRecord | null> {
    const target = typeof input.target === 'string' ? input.target : ''
    const ref = typeof input.approvalRef === 'string' ? input.approvalRef : null
    const r = await query(
      `UPDATE agent_approvals SET performed_key = $1, performed_at = coalesce(performed_at, $2)
        WHERE approval_id = (
          SELECT approval_id FROM agent_approvals
           WHERE run_id = $6 AND operation = $3 AND target = $4 AND params_hash = $5 AND decision = 'approve'
             AND status IN ('deciding','decided','failed') AND decided_at >= $7 AND (performed_key IS NULL OR performed_key = $1)
             AND ($8::text IS NULL OR approval_id = $8::text)
           ORDER BY (performed_key IS NOT DISTINCT FROM $1) DESC, decided_at, approval_id
           LIMIT 1 FOR UPDATE)
        RETURNING *`,
      [key, now(), op, target, paramsHash(input.params), v.runId, now() - APPROVAL_WINDOW_MS, ref],
    )
    return r.rows[0] ? approvalOf(r.rows[0]) : null
  }
  async function markApproval(id: string, p: { ref?: string; error?: string | null }) {
    await query(`UPDATE agent_approvals SET performed_ref = coalesce($2, performed_ref), error = $3 WHERE approval_id = $1 RETURNING approval_id`, [
      id,
      p.ref ?? null,
      p.error === undefined || p.error === null ? null : p.error.slice(0, 300),
    ])
  }

  /** Quem aprovou, SE ainda é administrador ativo do CRM. */
  async function approverOf(a: AgentApprovalRecord): Promise<{ id: string; name: string } | null> {
    const r = await query(`SELECT id, name FROM users WHERE id = $1 AND role = 'admin' AND "isActive" = true`, [a.decidedBy])
    return r.rows[0] ? { id: String(r.rows[0].id), name: String(r.rows[0].name) } : null
  }

  /**
   * Moldura das duas ferramentas de efeito externo: confere o cliente, exige a aprovação da janela, roda em nome de quem aprovou,
   * registra resultado/recusa na aprovação e na linha do tempo do lead.
   */
  async function external(op: string, input: unknown, ctx: CallCtx, act: (x: { input: Record<string, unknown>; actor: { id: string; name: string }; approval: AgentApprovalRecord }) => Promise<ToolResult & { leadId?: string | null }>): Promise<ToolResult> {
    const key = writeKey(input, ctx)
    const v = await verify(input, key)
    if (refused(v)) return v
    // envio real desligado (padrão): recusa clara ANTES de tocar na aprovação, que continua valendo se o dono ligar o envio
    if (op === 'crm.message.send' && !(deps.realSendEnabled?.() === true)) {
      log('info', 'Equipe de IA: envio real desligado; mensagem não enviada (simulado)', { op })
      return { ok: false, error: { code: 'send_disabled', message: SEND_DISABLED_MESSAGE, retryable: false }, simulated: true }
    }
    const o = input as Record<string, unknown>
    const approval = await claimApproval(v, op, o, key)
    if (!approval) return refuse('approval_required', 'esta ação não foi aprovada na janela do CRM por um administrador (ou já foi usada)')
    // repetição da MESMA chamada depois de ter dado certo: devolve o mesmo resultado, sem repetir o efeito
    if (approval.performedRef) return { ok: true, data: { id: approval.performedRef, duplicate: true, approvalId: approval.approvalId } }
    const actor = await approverOf(approval)
    if (!actor) {
      await markApproval(approval.approvalId, { error: 'quem aprovou não é mais administrador ativo do CRM' })
      return refuse('approver_without_access', 'quem aprovou não é mais administrador ativo do CRM')
    }
    const out = await act({ input: o, actor, approval })
    if (out.ok) await markApproval(approval.approvalId, { ref: String(out.data.id ?? 'ok'), error: null })
    else {
      await markApproval(approval.approvalId, { error: out.error.message })
      log('info', 'Equipe de IA: ação aprovada recusada pelo CRM', { op, code: out.error.code })
    }
    // trilha na linha do tempo do lead (o CRM não tem tabela de auditoria: as notas são a trilha)
    if (out.leadId) {
      const what = op === 'crm.message.send' ? 'mensagem ao cliente' : 'mudança de etapa'
      const text = out.ok ? `🤖 Equipe de IA: ${what} aprovada por ${actor.name} e executada (aprovação ${approval.approvalId}).` : `🤖 Equipe de IA: ${what} aprovada por ${actor.name} NÃO foi feita — ${out.error.message} (aprovação ${approval.approvalId}).`
      await query(`INSERT INTO notes (id, "leadId", type, content, "authorId") VALUES ($1,$2,'system',$3,$4) ON CONFLICT (id) DO NOTHING RETURNING id`, [keyId(`${op}:trilha`, key), out.leadId, text, actor.id])
    }
    const { leadId: _ignored, ...result } = out as ToolResult & { leadId?: unknown }
    void _ignored
    return result as ToolResult
  }

  async function leadQualify(input: unknown, ctx: CallCtx): Promise<ToolResult> {
    return external('crm.lead.qualify', input, ctx, async ({ input: o, actor }) => {
      const wanted = stageParam(o.params)
      if (!wanted) return refuse('invalid_params', 'a mudança de etapa precisa da etapa (params.etapa)')
      const where = await resolveTarget(o.target)
      if (!where?.leadId) return refuse('target_not_found', 'contato não encontrado neste CRM')
      const lead = (await query(`SELECT id, status::text AS status, "stageId", "pipelineId" FROM leads WHERE id = $1`, [where.leadId])).rows[0]
      if (!lead) return refuse('target_not_found', 'contato não encontrado neste CRM')
      const leadId = String(lead.id)
      if (lead.status !== 'open') return { ...refuse('lead_closed', 'este contato já foi encerrado (ganho ou perdido)'), leadId }
      const stages = (await query(`SELECT id, name, "isWon", "isLost" FROM stages WHERE "pipelineId" = $1 ORDER BY "sortOrder", id`, [lead.pipelineId])).rows
      const stage = stages.find((s) => s.id === wanted) ?? stages.find((s) => normName(String(s.name)) === normName(wanted))
      if (!stage) return { ...refuse('unknown_stage', `etapa "${wanted.slice(0, 60)}" não existe no funil deste contato`), leadId }
      // ganhar ou perder o negócio é decisão humana: a equipe de IA só move entre as etapas em aberto
      if (stage.isWon || stage.isLost) return { ...refuse('terminal_stage', 'a equipe de IA não marca venda ganha nem perdida; isso fica com a equipe humana'), leadId }
      if (lead.stageId === stage.id) return { ok: true, data: { id: leadId, stage: String(stage.name), unchanged: true }, leadId }
      const motivo = reasonParam(o.params)
      const r = await deps.moveLeadStage({ leadId, stageId: String(stage.id), actorUserId: actor.id, note: `Movido para "${String(stage.name)}" pela equipe de IA (aprovado por ${actor.name})${motivo ? ` — ${motivo}` : ''}.` })
      if (r === 'not_found') return refuse('target_not_found', 'contato não encontrado neste CRM')
      return { ok: true, data: { id: leadId, stage: String(stage.name), stageId: String(stage.id) }, leadId }
    })
  }

  async function messageSend(input: unknown, ctx: CallCtx): Promise<ToolResult> {
    return external('crm.message.send', input, ctx, async ({ input: o, actor }) => {
      const text = textParam(o.params, 4096)
      if (!text) return refuse('invalid_params', 'a mensagem precisa de texto (params.texto)')
      const where = await resolveTarget(o.target)
      if (!where) return refuse('target_not_found', 'contato não encontrado neste CRM')
      const leadId = where.leadId
      if (!where.conversationId) return { ...refuse('no_conversation', 'este contato não tem conversa no CRM; a equipe de IA só manda mensagem dentro de uma conversa existente'), leadId }
      const conv = (
        await query(
          `SELECT cv.id, cv."leadId", c.phone, c."whatsappId", l."humanOnly",
                  (SELECT ${ms('max(m."createdAt")')} FROM messages m WHERE m."conversationId" = cv.id AND m.direction = 'inbound') AS last_in_ms
             FROM conversations cv JOIN contacts c ON c.id = cv."contactId" LEFT JOIN leads l ON l.id = cv."leadId"
            WHERE cv.id = $1`,
          [where.conversationId],
        )
      ).rows[0]
      if (!conv) return refuse('target_not_found', 'conversa não encontrada neste CRM')
      // lista "não enviar" (opt-out PARAR, reclamação, bloqueio manual): nada sai
      if (isBlocked(await blockedPhones([conv as { phone: unknown; whatsappId: unknown }]), conv as { phone: unknown; whatsappId: unknown })) {
        return { ...refuse('blocked_number', 'o número deste contato está na lista "não enviar" do CRM'), leadId }
      }
      // cliente que recusou o robô: só pessoas falam com ele
      if (conv.humanOnly === true) return { ...refuse('human_only', 'o cliente pediu atendimento só com pessoas; a equipe de IA não escreve para ele'), leadId }
      // janela de atendimento (24 h desde a última mensagem do cliente): fora dela, texto livre não sai (template é decisão humana)
      const lastIn = numOrNull(conv.last_in_ms)
      if (lastIn === null || now() - lastIn >= WINDOW_MS) return { ...refuse('outside_window', 'fora da janela de 24 h desde a última mensagem do cliente: texto livre não pode ser enviado'), leadId }
      // envio pelo caminho de sempre do CRM, como atendente (quem aprovou)
      const m = await deps.sendMessage({ conversationId: where.conversationId, text, actorUserId: actor.id })
      if (!m.id) return { ...refuse('send_blocked', 'a mensagem não foi enviada pelas regras de envio do CRM'), leadId }
      if (m.failedReason) return { ...refuse('send_failed', `o envio falhou: ${scrubText(m.failedReason, 200)}`), leadId }
      return { ok: true, data: { id: m.id, status: m.delivered ? 'sent' : 'queued', conversationId: where.conversationId }, leadId }
    })
  }

  return {
    'crm.leads.list': leadsList,
    'crm.conversations.list': conversationsList,
    'crm.losses.list': lossesList,
    'crm.followup.draft': followupDraft,
    'crm.supervision.note': supervisionNote,
    'crm.lead.qualify': leadQualify,
    'crm.message.send': messageSend,
  }
}
