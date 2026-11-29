// Janela da equipe de IA (K1) com o registro REAL (PGlite + migração): pedido ao Mind como 'house' (grupo do dono, sem
// carteira), idempotência, recusa, Mind fora, avisos do Mind (custo medido uma vez), lista só do que este CRM pediu e a
// decisão de aprovação gravada ANTES de ir ao Mind (espelha a parte da janela de packages/crm/test/agents.test.ts do Avendo).
import { beforeEach, describe, expect, it } from 'vitest'
import { paramsHash } from './contrato'
import { createAgentWindow, type MindAgentPort, type MindResult } from './janela'
import { createPgAgentStore, type AgentStore } from './registro'
import { AGORA, criarMundo } from './__fixtures__/mundo'

const HASH = 'a'.repeat(64)
type Handler = (input: Record<string, unknown>) => MindResult | Promise<MindResult>
function fakeMind(handlers: Partial<Record<string, Handler>>) {
  const calls: { op: string; input: Record<string, unknown>; callId: string }[] = []
  const port: MindAgentPort = {
    async invoke(op, input, callId) {
      calls.push({ op, input, callId })
      const h = handlers[op]
      if (!h) throw new Error('Mind fora do ar')
      return h(input)
    },
  }
  return { port, calls }
}
const REQ = { objective: 'Revisar os leads parados e preparar o follow-up', autonomy: 2 as const, budgetBrl: 4.8, idempotencyKey: 'pedido-0001', actor: 'u-ana' }

let store: AgentStore
beforeEach(async () => {
  store = createPgAgentStore((await criarMundo()).query)
})

describe('pedido ao Mind', () => {
  it('vai como cliente KeroSolar e billing house; repetir a chave devolve o mesmo pedido sem pedir de novo', async () => {
    const mind = fakeMind({ 'agent.run.request': () => ({ ok: true, data: { runId: 'RUN1', duplicate: false } }) })
    const win = createAgentWindow({ store, mind: mind.port, now: () => AGORA })
    expect(await win.request(REQ)).toEqual({ ok: true, data: { runId: 'RUN1', duplicate: false } })
    expect(mind.calls[0]).toMatchObject({ op: 'agent.run.request', input: { team: 'avendo.atendimento', clientAccountId: 'kerosolar', budgetBrl: 4.8, autonomy: 2, idempotencyKey: 'pedido-0001', billing: 'house' } })
    expect(await store.findByRunId('RUN1')).toMatchObject({ status: 'queued', budgetCents: 480, createdBy: 'u-ana', costCents: null })
    expect(await win.request(REQ)).toMatchObject({ ok: true, data: { runId: 'RUN1', duplicate: true } })
    expect(mind.calls).toHaveLength(1)
  })

  it('recusa do Mind fica registrada; Mind fora deixa o pedido esperando e a nova tentativa continua', async () => {
    const refusing = createAgentWindow({ store, mind: fakeMind({ 'agent.run.request': () => ({ ok: false, error: { code: 'pilot_not_allowed', message: 'cliente fora do piloto' } }) }).port })
    expect(await refusing.request(REQ)).toMatchObject({ ok: false, code: 'pilot_not_allowed', status: 422 })
    expect(await store.findByKey(REQ.idempotencyKey)).toMatchObject({ status: 'refused', note: 'cliente fora do piloto' })
    expect(await refusing.request(REQ)).toMatchObject({ ok: false, code: 'refused', status: 409 })

    const down = createAgentWindow({ store, mind: fakeMind({}).port })
    const req2 = { ...REQ, idempotencyKey: 'pedido-0002' }
    expect(await down.request(req2)).toMatchObject({ ok: false, code: 'mind_unavailable', status: 503 })
    expect(await store.findByKey('pedido-0002')).toMatchObject({ status: 'requesting', runId: null })
    const up = createAgentWindow({ store, mind: fakeMind({ 'agent.run.request': () => ({ ok: true, data: { runId: 'RUN2', duplicate: true } }) }).port })
    expect(await up.request(req2)).toMatchObject({ ok: true, data: { runId: 'RUN2' } })
  })

  it('conexão sem o escopo agents:run: pede para o dono reconectar', async () => {
    const win = createAgentWindow({ store, mind: fakeMind({ 'agent.teams.list': () => ({ ok: false, error: { code: 'reconnect_required', message: '403' } }) }).port })
    expect(await win.teams()).toMatchObject({ ok: false, code: 'reconnect_required', status: 403 })
  })
})

describe('avisos do Mind e lista', () => {
  it('agent.run.finished grava o custo REAL uma vez; aviso de outro cliente ou execução desconhecida é ignorado', async () => {
    const win = createAgentWindow({ store, mind: fakeMind({ 'agent.run.request': () => ({ ok: true, data: { runId: 'RUN3', duplicate: false } }) }).port })
    await win.request(REQ)
    await win.onMindEvent('agent.run.finished', { runId: 'RUN3', clientAccountId: 'outro', status: 'SUCCEEDED', spentBrl: 1 })
    await win.onMindEvent('agent.run.finished', { runId: 'NAO-E-MEU', clientAccountId: 'kerosolar', status: 'SUCCEEDED', spentBrl: 1 })
    expect(await store.findByRunId('RUN3')).toMatchObject({ status: 'queued', costCents: null })
    await win.onMindEvent('agent.run.updated', { runId: 'RUN3', clientAccountId: 'kerosolar', status: 'AWAITING_APPROVAL' })
    expect((await store.findByRunId('RUN3'))!.status).toBe('awaiting_approval')
    await win.onMindEvent('agent.run.finished', { runId: 'RUN3', clientAccountId: 'kerosolar', status: 'SUCCEEDED', spentBrl: 1.234 })
    expect(await store.findByRunId('RUN3')).toMatchObject({ status: 'succeeded', costCents: 124 })
    await win.onMindEvent('agent.run.finished', { runId: 'RUN3', clientAccountId: 'kerosolar', status: 'SUCCEEDED', spentBrl: 9 })
    expect((await store.findByRunId('RUN3'))!.costCents).toBe(124)
  })

  it('aviso perdido: abrir a janela mede pelo estado do Mind; só mostra as execuções pedidas por este CRM', async () => {
    const mind = fakeMind({
      'agent.run.request': () => ({ ok: true, data: { runId: 'RUN5', duplicate: false } }),
      'agent.runs.list': () => ({ ok: true, data: { runs: [{ runId: 'RUN5', status: 'SUCCEEDED', spentBrl: 0.42 }, { runId: 'DE-OUTRO', status: 'RUNNING', spentBrl: 3 }], approvals: [{ id: 'ap1', runId: 'DE-OUTRO', actionHash: HASH }] } }),
    })
    const win = createAgentWindow({ store, mind: mind.port })
    await win.request(REQ)
    const l = await win.list()
    expect(l.ok && l.data.runs.map((r) => (r as { runId: string }).runId)).toEqual(['RUN5'])
    expect(l.ok && l.data.runs[0]).toMatchObject({ billing: { house: true, budgetBrl: 4.8, costBrl: 0.42 } })
    expect(l.ok && l.data.approvals).toEqual([])
    expect(mind.calls.at(-1)).toMatchObject({ op: 'agent.runs.list', input: { clientAccountId: 'kerosolar' } })
  })
})

describe('decisão de aprovação', () => {
  const action = { type: 'crm.message.send', target: 'conv-1', params: { texto: 'Oi! Posso ajudar?' } }
  async function setup(resolve: Handler) {
    const seen: unknown[] = []
    const mind = fakeMind({
      'agent.run.request': () => ({ ok: true, data: { runId: 'RUN9', duplicate: false } }),
      'agent.runs.list': () => ({ ok: true, data: { runs: [{ runId: 'RUN9', status: 'AWAITING_APPROVAL', spentBrl: 0.5 }], approvals: [{ id: 'agap_1', runId: 'RUN9', effect: 'external', summary: 'mandar mensagem', action, actionHash: HASH }] } }),
      'agent.approval.resolve': async (input) => {
        // a decisão JÁ está gravada aqui quando o Mind executa a ação (dentro desta resposta)
        seen.push(await store.getApproval(String(input.approvalId)))
        return resolve(input)
      },
    })
    const win = createAgentWindow({ store, mind: mind.port, now: () => AGORA })
    await win.request(REQ)
    return { win, mind, seen }
  }

  it('grava a decisão (ação vinda do Mind) antes de mandar; confirma depois; não decide de novo', async () => {
    const { win, mind, seen } = await setup(() => ({ ok: true, data: { ok: true } }))
    expect((await win.decide({ approvalId: 'agap_1', actionHash: HASH, decision: 'approve', actor: 'u-ana' })).ok).toBe(true)
    expect(seen[0]).toMatchObject({ status: 'deciding', operation: 'crm.message.send', target: 'conv-1', paramsHash: paramsHash(action.params), decidedBy: 'u-ana', decidedAt: AGORA })
    expect(await store.getApproval('agap_1')).toMatchObject({ status: 'decided' })
    expect(mind.calls.at(-1)).toMatchObject({ op: 'agent.approval.resolve', input: { approvalId: 'agap_1', actionHash: HASH, decision: 'approve', actor: 'u-ana', clientAccountId: 'kerosolar' } })
    expect(await win.decide({ approvalId: 'agap_1', actionHash: HASH, decision: 'reject', actor: 'u-ana' })).toMatchObject({ ok: false, code: 'already_decided' })
  })

  it('hash diferente do mostrado ou aprovação desconhecida: recusa sem gravar', async () => {
    const { win } = await setup(() => ({ ok: true, data: {} }))
    expect(await win.decide({ approvalId: 'agap_1', actionHash: 'b'.repeat(64), decision: 'approve', actor: 'u-ana' })).toMatchObject({ ok: false, code: 'action_changed', status: 409 })
    expect(await win.decide({ approvalId: 'agap_x', actionHash: HASH, decision: 'approve', actor: 'u-ana' })).toMatchObject({ ok: false, code: 'approval_not_found' })
    expect(await store.getApproval('agap_1')).toBeNull()
  })

  it('ação aprovada recusada pelo CRM: a tela mostra o motivo real registrado pela ferramenta', async () => {
    const { win } = await setup(async () => {
      await store.updateApproval('agap_1', { error: 'fora da janela de 24 h desde a última mensagem do cliente' })
      return { ok: false, error: { code: 'perform_failed', message: 'perform_failed', retryable: true } }
    })
    const r = await win.decide({ approvalId: 'agap_1', actionHash: HASH, decision: 'approve', actor: 'u-ana' })
    expect(r).toMatchObject({ ok: false, code: 'perform_failed', message: 'A ação não foi feita: fora da janela de 24 h desde a última mensagem do cliente' })
    expect(await store.getApproval('agap_1')).toMatchObject({ status: 'failed' })
  })

  it('cancelar só execução pedida por este CRM', async () => {
    const mind = fakeMind({ 'agent.run.request': () => ({ ok: true, data: { runId: 'RUNC', duplicate: false } }), 'agent.run.cancel': () => ({ ok: true, data: { cancelled: true } }) })
    const win = createAgentWindow({ store, mind: mind.port })
    await win.request(REQ)
    expect(await win.cancel({ runId: 'OUTRA' })).toMatchObject({ ok: false, code: 'run_not_found' })
    expect(await win.cancel({ runId: 'RUNC', reason: 'mudou o plano' })).toMatchObject({ ok: true })
    expect(await store.findByRunId('RUNC')).toMatchObject({ status: 'cancelled' })
    expect(mind.calls.at(-1)).toMatchObject({ op: 'agent.run.cancel', input: { runId: 'RUNC', clientAccountId: 'kerosolar', reason: 'mudou o plano' } })
  })
})
