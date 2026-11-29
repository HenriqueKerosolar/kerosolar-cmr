// Registro LOCAL da equipe de IA (tabelas agent_runs / agent_approvals, scripts/agentes-mind.sql): de qual pedido é cada
// execução do Mind, o custo medido e a decisão da supervisão. SQL puro pela porta `PgQuery` (a mesma do Nervo: Prisma em
// produção, PGlite nos testes). Valores sempre por parâmetro.
import type { PgQuery } from '@lib/nervo'
import type { AgentApprovalRecord, AgentRunRecord } from './contrato'

type Row = Record<string, unknown>
const num = (v: unknown) => Number(v)
const numOrNull = (v: unknown) => (v === null || v === undefined ? null : Number(v))
const strOrNull = (v: unknown) => (v === null || v === undefined ? null : String(v))

const runOf = (r: Row): AgentRunRecord => ({
  id: String(r.id),
  idempotencyKey: String(r.idempotency_key),
  runId: strOrNull(r.run_id),
  team: String(r.team),
  objective: String(r.objective),
  autonomy: num(r.autonomy) as 1 | 2,
  budgetCents: num(r.budget_cents),
  status: String(r.status) as AgentRunRecord['status'],
  costCents: numOrNull(r.cost_cents),
  note: strOrNull(r.note),
  createdBy: String(r.created_by),
  createdAt: num(r.created_at),
  updatedAt: num(r.updated_at),
})

export const approvalOf = (r: Row): AgentApprovalRecord => ({
  approvalId: String(r.approval_id),
  runId: String(r.run_id),
  operation: String(r.operation),
  target: String(r.target),
  paramsHash: String(r.params_hash),
  actionHash: String(r.action_hash),
  summary: strOrNull(r.summary),
  decision: String(r.decision) as AgentApprovalRecord['decision'],
  status: String(r.status) as AgentApprovalRecord['status'],
  decidedBy: String(r.decided_by),
  decidedAt: num(r.decided_at),
  performedKey: strOrNull(r.performed_key),
  performedRef: strOrNull(r.performed_ref),
  performedAt: numOrNull(r.performed_at),
  error: strOrNull(r.error),
})

export interface AgentStore {
  findByKey(idempotencyKey: string): Promise<AgentRunRecord | null>
  findByRunId(runId: string): Promise<AgentRunRecord | null>
  insert(r: AgentRunRecord): Promise<'inserted' | 'duplicate'>
  update(id: string, patch: Partial<Pick<AgentRunRecord, 'runId' | 'status' | 'note' | 'updatedAt'>>): Promise<void>
  /** Custo REAL medido no fim, gravado uma vez só (aviso do Mind e a tela podem chegar juntos). */
  recordCost(id: string, costCents: number, updatedAt: number): Promise<boolean>
  list(limit: number): Promise<AgentRunRecord[]>
  getApproval(approvalId: string): Promise<AgentApprovalRecord | null>
  /** Grava a decisão ANTES de mandar ao Mind; `already_decided` se já foi confirmada pelo Mind ou já foi usada. */
  saveDecision(r: AgentApprovalRecord): Promise<'saved' | 'already_decided'>
  updateApproval(approvalId: string, patch: Partial<Pick<AgentApprovalRecord, 'status' | 'error'>>): Promise<void>
}

export function createPgAgentStore(query: PgQuery): AgentStore {
  return {
    async findByKey(key) {
      const r = await query(`SELECT * FROM agent_runs WHERE idempotency_key = $1`, [key])
      return r.rows[0] ? runOf(r.rows[0]) : null
    },
    async findByRunId(runId) {
      const r = await query(`SELECT * FROM agent_runs WHERE run_id = $1`, [runId])
      return r.rows[0] ? runOf(r.rows[0]) : null
    },
    async insert(x) {
      const r = await query(
        `INSERT INTO agent_runs (id, idempotency_key, run_id, team, objective, autonomy, budget_cents, status, cost_cents, note, created_by, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) ON CONFLICT (idempotency_key) DO NOTHING RETURNING id`,
        [x.id, x.idempotencyKey, x.runId, x.team, x.objective, x.autonomy, x.budgetCents, x.status, x.costCents, x.note, x.createdBy, x.createdAt, x.updatedAt],
      )
      return r.rows.length ? 'inserted' : 'duplicate'
    },
    async update(id, p) {
      const sets: string[] = []
      const args: unknown[] = [id]
      if (p.runId !== undefined) sets.push(`run_id = $${args.push(p.runId)}`)
      if (p.status !== undefined) sets.push(`status = $${args.push(p.status)}`)
      if (p.note !== undefined) sets.push(`note = $${args.push(p.note)}`)
      if (p.updatedAt !== undefined) sets.push(`updated_at = $${args.push(p.updatedAt)}`)
      if (!sets.length) return
      await query(`UPDATE agent_runs SET ${sets.join(', ')} WHERE id = $1 RETURNING id`, args)
    },
    async recordCost(id, costCents, updatedAt) {
      const r = await query(`UPDATE agent_runs SET cost_cents = $2, updated_at = $3 WHERE id = $1 AND cost_cents IS NULL RETURNING id`, [id, costCents, updatedAt])
      return r.rows.length > 0
    },
    async list(limit) {
      const r = await query(`SELECT * FROM agent_runs ORDER BY created_at DESC, id LIMIT $1`, [Math.min(Math.max(limit, 1), 200)])
      return r.rows.map(runOf)
    },
    async getApproval(id) {
      const r = await query(`SELECT * FROM agent_approvals WHERE approval_id = $1`, [id])
      return r.rows[0] ? approvalOf(r.rows[0]) : null
    },
    async saveDecision(a) {
      // decisão confirmada pelo Mind (decided) ou aprovação já usada por uma chamada (performed_key): não muda mais
      const r = await query(
        `INSERT INTO agent_approvals (approval_id, run_id, operation, target, params_hash, action_hash, summary, decision, status, decided_by, decided_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'deciding',$9,$10)
         ON CONFLICT (approval_id) DO UPDATE SET decision = EXCLUDED.decision, status = 'deciding', decided_by = EXCLUDED.decided_by,
           decided_at = EXCLUDED.decided_at, error = NULL
         WHERE agent_approvals.status <> 'decided' AND agent_approvals.performed_key IS NULL
         RETURNING approval_id`,
        [a.approvalId, a.runId, a.operation, a.target, a.paramsHash, a.actionHash, a.summary, a.decision, a.decidedBy, a.decidedAt],
      )
      return r.rows.length ? 'saved' : 'already_decided'
    },
    async updateApproval(id, p) {
      const sets: string[] = []
      const args: unknown[] = [id]
      if (p.status !== undefined) sets.push(`status = $${args.push(p.status)}`)
      if (p.error !== undefined) sets.push(`error = $${args.push(p.error)}`)
      if (!sets.length) return
      await query(`UPDATE agent_approvals SET ${sets.join(', ')} WHERE approval_id = $1 RETURNING approval_id`, args)
    },
  }
}
