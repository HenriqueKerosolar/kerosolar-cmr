// JANELA da equipe de IA no CRM da KeroSolar (pedido K1): pedir a equipe ao Mind, ver o andamento, decidir as aprovações e
// cancelar — pela MESMA conexão do Nervo (`calls.invoke("mind", ...)`). Adaptado do Avendo (`createAgentWindow`), sem a
// carteira: a KeroSolar é empresa do grupo do dono, vai ao Mind como `billing: "house"` (isenta, sem limite de crédito) e o
// custo REAL é só medido (gravado no fim, `agent.run.finished`).
import { randomUUID } from 'node:crypto'
import { ATENDIMENTO_TEAM, KEROSOLAR_CLIENT_ACCOUNT_ID, NOT_CONNECTED_MESSAGE, RECONNECT_MESSAGE, paramsHash, type AgentRunRecord, type AgentRunStatus } from './contrato'
import type { AgentStore } from './registro'

export type MindResult = { ok: true; data: unknown } | { ok: false; error: { code: string; message: string; retryable?: boolean } }
export type MindOperation = 'agent.teams.list' | 'agent.run.request' | 'agent.runs.list' | 'agent.approval.resolve' | 'agent.run.cancel'
/** Porta para o Mind (pelo Nervo). Falha TÉCNICA (rede, Mind fora) lança; recusa e falta de permissão voltam como `ok: false`. */
export interface MindAgentPort {
  invoke(operation: MindOperation, input: Record<string, unknown>, callId: string): Promise<MindResult>
}

export type AgentResult<T> = { ok: true; data: T } | { ok: false; code: string; message: string; status: number }

export interface AgentWindowDeps {
  store: AgentStore
  mind: MindAgentPort
  now?: () => number
  newId?: () => string
  log?: (level: 'info' | 'warn' | 'error', message: string, meta?: Record<string, unknown>) => void
}

const TERMINAL: ReadonlySet<string> = new Set(['SUCCEEDED', 'PARTIAL', 'FAILED', 'CANCELLED'])
const MIND_STATUS: Readonly<Record<string, AgentRunStatus>> = {
  QUEUED: 'queued', PLANNED: 'queued', DRAFT: 'queued', RUNNING: 'running', REVIEW: 'running', AWAITING_APPROVAL: 'awaiting_approval',
  BLOCKED: 'blocked', SUCCEEDED: 'succeeded', PARTIAL: 'partial', FAILED: 'failed', CANCELLED: 'cancelled',
}
export const mindStatus = (s: string): AgentRunStatus => MIND_STATUS[s] ?? 'running'
export const toCents = (brl: number) => {
  const v = Math.ceil(brl * 100 - 1e-9)
  return Number.isFinite(v) && v > 0 ? v : 0
}
/** callId do Nervo: 8-128 caracteres simples, único por tentativa (o pedido em si é idempotente pela chave no Mind). */
const callIdFor = (kind: string, ref: string) => `ks-${kind}-${ref.replace(/[^A-Za-z0-9_.:-]/g, '').slice(0, 60)}-${randomUUID().slice(0, 8)}`

function fromMind(error: { code: string; message: string }, fallbackStatus: number): { ok: false; code: string; message: string; status: number } {
  if (error.code === 'reconnect_required') return { ok: false, code: error.code, message: RECONNECT_MESSAGE, status: 403 }
  if (error.code === 'not_connected') return { ok: false, code: error.code, message: NOT_CONNECTED_MESSAGE, status: 503 }
  if (error.code === 'agent_factory_disabled') return { ok: false, code: error.code, message: error.message, status: 503 }
  return { ok: false, code: error.code, message: error.message.slice(0, 300), status: fallbackStatus }
}
const MIND_DOWN = { ok: false as const, code: 'mind_unavailable', message: 'O Mind não respondeu agora. Nada foi pedido; tente de novo em instantes.', status: 503 }

export interface TeamView {
  id: string
  version: string
  agents: { id: string; mission: string }[]
  minimumBudgetBrl: number
}

interface MindRun { runId: string; status: string; spentBrl: number; [k: string]: unknown }
interface MindApproval { id: string; runId: string; summary?: string; action?: { type?: unknown; target?: unknown; params?: unknown }; actionHash?: string; [k: string]: unknown }

export function createAgentWindow(deps: AgentWindowDeps) {
  const now = deps.now ?? Date.now
  const newId = deps.newId ?? randomUUID
  const log = deps.log ?? (() => undefined)

  async function call(op: MindOperation, input: Record<string, unknown>, ref: string): Promise<MindResult | null> {
    try {
      return await deps.mind.invoke(op, input, callIdFor(op.split('.').pop()!, ref))
    } catch (e) {
      log('warn', 'Equipe de IA: o Mind não respondeu', { op, error: e instanceof Error ? e.name : typeof e })
      return null
    }
  }

  /** Catálogo: só a equipe de atendimento (o Mind já filtra por produto; conferimos de novo). */
  async function teams(): Promise<AgentResult<{ enabled: boolean; teams: TeamView[] }>> {
    const out = await call('agent.teams.list', {}, 'catalogo')
    if (!out) return MIND_DOWN
    if (!out.ok) return fromMind(out.error, 502)
    const d = (out.data ?? {}) as { enabled?: unknown; teams?: unknown }
    const list = Array.isArray(d.teams) ? (d.teams as Record<string, unknown>[]) : []
    return {
      ok: true,
      data: {
        enabled: d.enabled === true,
        teams: list.filter((t) => t.id === ATENDIMENTO_TEAM).map((t) => {
          const agents = Array.isArray(t.agents) ? (t.agents as Record<string, unknown>[]) : []
          return { id: String(t.id), version: String(t.version ?? ''), agents: agents.map((a) => ({ id: String(a.id ?? ''), mission: String(a.mission ?? '').slice(0, 600) })), minimumBudgetBrl: Number(t.minimumBudgetBrl) || 0 }
        }),
      },
    }
  }

  async function request(input: { objective: string; autonomy: 1 | 2; budgetBrl: number; idempotencyKey: string; actor: string }): Promise<AgentResult<{ runId: string; duplicate: boolean }>> {
    const existing = await deps.store.findByKey(input.idempotencyKey)
    if (existing?.runId) return { ok: true, data: { runId: existing.runId, duplicate: true } }
    if (existing?.status === 'refused') return { ok: false, code: 'refused', message: existing.note ?? 'Este pedido já foi recusado. Faça um novo pedido.', status: 409 }
    let record = existing
    if (!record) {
      const t = now()
      const fresh: AgentRunRecord = {
        id: newId(),
        idempotencyKey: input.idempotencyKey,
        runId: null,
        team: ATENDIMENTO_TEAM,
        objective: input.objective.trim().slice(0, 2000),
        autonomy: input.autonomy,
        budgetCents: toCents(input.budgetBrl),
        status: 'requesting',
        costCents: null,
        note: null,
        createdBy: input.actor,
        createdAt: t,
        updatedAt: t,
      }
      // corrida com outra aba (mesma chave): segue com o registro que ficou
      if ((await deps.store.insert(fresh)) === 'duplicate') return request(input)
      record = fresh
    }
    // idempotente pela chave no Mind: repetir depois de uma queda devolve a mesma execução. KeroSolar = grupo do dono: 'house'.
    const out = await call('agent.run.request', { objective: record.objective, team: ATENDIMENTO_TEAM, autonomy: input.autonomy, budgetBrl: input.budgetBrl, clientAccountId: KEROSOLAR_CLIENT_ACCOUNT_ID, idempotencyKey: input.idempotencyKey, billing: 'house' }, input.idempotencyKey)
    // Mind fora: o pedido fica "requesting"; repetir com a mesma chave continua de onde parou
    if (!out) return MIND_DOWN
    if (!out.ok) {
      const refusal = fromMind(out.error, 422)
      await deps.store.update(record.id, { status: 'refused', note: refusal.message.slice(0, 300), updatedAt: now() })
      return refusal
    }
    const data = (out.data ?? {}) as { runId?: unknown; duplicate?: unknown }
    if (typeof data.runId !== 'string' || !/^[A-Za-z0-9_.-]{1,64}$/.test(data.runId)) return { ok: false, code: 'invalid_response', message: 'O Mind respondeu sem o número da execução. Tente de novo.', status: 502 }
    await deps.store.update(record.id, { runId: data.runId, status: 'queued', updatedAt: now() })
    return { ok: true, data: { runId: data.runId, duplicate: data.duplicate === true } }
  }

  /** Fim da execução: estado final e o custo REAL medido (uma vez só). Isenta: nada é cobrado. */
  async function finish(record: AgentRunRecord, status: string, spentBrl: number): Promise<void> {
    await deps.store.update(record.id, { status: mindStatus(status), updatedAt: now() })
    await deps.store.recordCost(record.id, toCents(Math.max(0, Number.isFinite(spentBrl) ? spentBrl : 0)), now())
  }

  /** Aviso do Mind pelo Nervo. Só confia no `runId` que ESTE CRM registrou e no cliente KeroSolar. */
  async function onMindEvent(type: string, payload: Record<string, unknown>): Promise<void> {
    const runId = typeof payload.runId === 'string' ? payload.runId : undefined
    if (!runId) return
    const record = await deps.store.findByRunId(runId)
    if (!record) return
    if (payload.clientAccountId !== KEROSOLAR_CLIENT_ACCOUNT_ID) {
      log('warn', 'Equipe de IA: aviso do Mind com cliente diferente (ignorado)', { runId })
      return
    }
    if (type === 'agent.run.finished') await finish(record, String(payload.status ?? 'SUCCEEDED'), Number(payload.spentBrl ?? 0))
    else if (type === 'agent.run.updated' && typeof payload.status === 'string') await deps.store.update(record.id, { status: mindStatus(payload.status), updatedAt: now() })
    else if (type === 'agent.approval.requested') await deps.store.update(record.id, { status: 'awaiting_approval', updatedAt: now() })
    else if (type === 'agent.artifact.ready') await deps.store.update(record.id, { updatedAt: now() })
  }

  async function mindView(): Promise<AgentResult<{ runs: MindRun[]; approvals: MindApproval[] }>> {
    const out = await call('agent.runs.list', { clientAccountId: KEROSOLAR_CLIENT_ACCOUNT_ID }, 'lista')
    if (!out) return MIND_DOWN
    if (!out.ok) return fromMind(out.error, 502)
    const d = (out.data ?? {}) as { runs?: unknown; approvals?: unknown }
    const runs = (Array.isArray(d.runs) ? d.runs : []).filter((r): r is MindRun => !!r && typeof r === 'object' && typeof (r as MindRun).runId === 'string')
    const approvals = (Array.isArray(d.approvals) ? d.approvals : []).filter((a): a is MindApproval => !!a && typeof a === 'object' && typeof (a as MindApproval).id === 'string')
    return { ok: true, data: { runs, approvals } }
  }

  /** Estado: execuções do Mind (tarefas, entregas, aprovações) + o custo medido. Mede o que terminou sem aviso (aviso perdido). */
  async function list(): Promise<AgentResult<{ runs: unknown[]; approvals: unknown[] }>> {
    const view = await mindView()
    if (!view.ok) return view
    const local = new Map((await deps.store.list(100)).filter((r) => r.runId).map((r) => [r.runId!, r]))
    for (const run of view.data.runs) {
      const rec = local.get(run.runId)
      if (rec && rec.costCents === null && TERMINAL.has(run.status)) await finish(rec, run.status, Number(run.spentBrl))
    }
    const fresh = new Map((await deps.store.list(100)).filter((r) => r.runId).map((r) => [r.runId!, r]))
    // só as execuções que ESTE CRM pediu (e as aprovações delas)
    return {
      ok: true,
      data: {
        runs: view.data.runs.filter((r) => fresh.has(r.runId)).map((run) => {
          const rec = fresh.get(run.runId)!
          return { ...run, billing: { house: true, budgetBrl: rec.budgetCents / 100, costBrl: rec.costCents === null ? null : rec.costCents / 100 } }
        }),
        approvals: view.data.approvals.filter((a) => fresh.has(a.runId)),
      },
    }
  }

  /**
   * Decisão do administrador sobre uma ação proposta. A ação vem do MIND (nunca do navegador); o navegador só diz qual aprovação
   * e o hash que mostrou. A decisão é gravada ANTES de ir ao Mind: ao aprovar, o Mind já chama a ferramenta neste CRM durante a
   * resposta, e a ferramenta só executa a ação que está gravada aqui como aprovada.
   */
  async function decide(input: { approvalId: string; actionHash: string; decision: 'approve' | 'reject'; actor: string; note?: string }): Promise<AgentResult<unknown>> {
    const view = await mindView()
    if (!view.ok) return view
    const a = view.data.approvals.find((x) => x.id === input.approvalId)
    const rec = a ? await deps.store.findByRunId(a.runId) : null
    if (!a || !rec) return { ok: false, code: 'approval_not_found', message: 'Esta aprovação não existe mais (já foi decidida ou venceu). Atualize a tela.', status: 404 }
    if (a.actionHash !== input.actionHash) return { ok: false, code: 'action_changed', message: 'A proposta mudou depois que você abriu a tela. Atualize e confira de novo.', status: 409 }
    const op = typeof a.action?.type === 'string' ? a.action.type : ''
    const target = typeof a.action?.target === 'string' ? a.action.target : ''
    if (!/^crm\.[a-z][a-z0-9_.]{1,60}$/.test(op) || !target || target.length > 200 || !/^[0-9a-f]{64}$/.test(input.actionHash)) {
      return { ok: false, code: 'invalid_action', message: 'A ação proposta não é uma ação do CRM que este sistema saiba executar.', status: 422 }
    }
    const saved = await deps.store.saveDecision({
      approvalId: a.id,
      runId: a.runId,
      operation: op,
      target,
      paramsHash: paramsHash(a.action?.params),
      actionHash: input.actionHash,
      summary: typeof a.summary === 'string' ? a.summary.slice(0, 500) : null,
      decision: input.decision,
      status: 'deciding',
      decidedBy: input.actor,
      decidedAt: now(),
      performedKey: null,
      performedRef: null,
      performedAt: null,
      error: null,
    })
    if (saved === 'already_decided') return { ok: false, code: 'already_decided', message: 'Esta aprovação já foi decidida.', status: 409 }
    const out = await call('agent.approval.resolve', { approvalId: a.id, actionHash: input.actionHash, decision: input.decision, actor: input.actor, clientAccountId: KEROSOLAR_CLIENT_ACCOUNT_ID, ...(input.note ? { note: input.note.slice(0, 500) } : {}) }, a.id)
    // Mind fora: fica "deciding" (o Mind pode ter recebido); decidir de novo é seguro (o Mind responde "já decidida")
    if (!out) return MIND_DOWN
    if (!out.ok) {
      // a ação aprovada falhou ao executar: o motivo real é o que a ferramenta deste CRM registrou (ex.: fora da janela de 24 h)
      const local = await deps.store.getApproval(a.id)
      const message = out.error.code === 'perform_failed' && local?.error ? `A ação não foi feita: ${local.error}` : out.error.code === 'action_changed' ? 'A proposta mudou depois que você abriu a tela. Atualize e confira de novo.' : out.error.message
      await deps.store.updateApproval(a.id, { status: 'failed', error: (local?.error ?? message).slice(0, 300) })
      return fromMind({ code: out.error.code, message }, out.error.code === 'approval_not_found' ? 404 : 409)
    }
    await deps.store.updateApproval(a.id, { status: 'decided' })
    return { ok: true, data: out.data }
  }

  async function cancel(input: { runId: string; reason?: string }): Promise<AgentResult<unknown>> {
    const rec = await deps.store.findByRunId(input.runId)
    if (!rec) return { ok: false, code: 'run_not_found', message: 'Execução não encontrada neste CRM.', status: 404 }
    const out = await call('agent.run.cancel', { runId: input.runId, clientAccountId: KEROSOLAR_CLIENT_ACCOUNT_ID, ...(input.reason ? { reason: input.reason.slice(0, 300) } : {}) }, input.runId)
    if (!out) return MIND_DOWN
    if (!out.ok) return fromMind(out.error, out.error.code === 'run_not_found' ? 404 : 409)
    await deps.store.update(rec.id, { status: 'cancelled', updatedAt: now() })
    return { ok: true, data: out.data }
  }

  return { teams, request, list, decide, cancel, onMindEvent }
}

export type AgentWindow = ReturnType<typeof createAgentWindow>
