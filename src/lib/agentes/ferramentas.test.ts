// Ferramentas crm.* da equipe de IA (K1) no Postgres REAL (PGlite) com o esquema do CRM + a migração de verdade. Espelha
// packages/crm/test/pg/agents.pg.test.ts do Avendo:
//  - cliente: só a KeroSolar numa execução pedida pela janela deste CRM; senão unknown_client / run_closed;
//  - leitura sem nome/telefone/e-mail/documento; texto limpo e curto;
//  - rascunho e nota idempotentes pela chave, só na linha do tempo (nunca ao cliente);
//  - efeito externo SÓ com a decisão "aprovar" gravada para a mesma operação/alvo/parâmetros, uma vez, em nome de quem aprovou,
//    respeitando lista "não enviar", atendimento só humano e janela de 24 h.
import { beforeAll, describe, expect, it } from 'vitest'
import { paramsHash } from './contrato'
import { createAtendimentoTools, type AtendimentoToolDeps, type ToolHandler } from './ferramentas'
import { createPgAgentStore } from './registro'
import { AGORA, MIGRACAO_SQL, criarMundo, registrarPedido, type Mundo } from './__fixtures__/mundo'

const RUN = 'RUNK1AAAA'
const OUTRA = 'RUNK1BBBB'
const HASH = 'c'.repeat(64)
const CLIENTE = 'kerosolar'

let w: Mundo
let tools: Record<string, ToolHandler>
const moves: { leadId: string; stageId: string; actorUserId: string; note: string }[] = []
const sends: { conversationId: string; text: string; actorUserId: string }[] = []
let sendOutcome: { failedReason: string | null } = { failedReason: null }
let envioReal = true
let seqEnvio = 0

const read = (op: string, clientAccountId: unknown, runId = RUN) => tools[op]!({ clientAccountId }, { callId: `${runId}:tarefa:ctx:${op}` })
const write = (op: string, input: Record<string, unknown>, key: string, client: unknown = CLIENTE) => tools[op]!({ clientAccountId: client, idempotencyKey: key, ...input }, { callId: key })
const aprovar = (over: { approvalId: string; operation: string; target: string; params: unknown; decision?: 'approve' | 'reject'; decidedBy?: string; runId?: string }) =>
  createPgAgentStore(w.query).saveDecision({
    approvalId: over.approvalId,
    runId: over.runId ?? RUN,
    operation: over.operation,
    target: over.target,
    paramsHash: paramsHash(over.params),
    actionHash: HASH,
    summary: null,
    decision: over.decision ?? 'approve',
    status: 'deciding',
    decidedBy: over.decidedBy ?? 'u-ana',
    decidedAt: AGORA,
    performedKey: null,
    performedRef: null,
    performedAt: null,
    error: null,
  })
const rows = async (sql: string, params: unknown[] = []) => (await w.db.query(sql, params)).rows as Record<string, unknown>[]

beforeAll(async () => {
  w = await criarMundo()
  const deps: AtendimentoToolDeps = {
    query: w.query,
    now: () => AGORA,
    // caminho de sempre do CRM (em produção: moverLeadDeEtapa / dispatchOutbound) — aqui grava o efeito no banco de teste
    moveLeadStage: async (x) => {
      moves.push(x)
      await w.db.query(`UPDATE leads SET "stageId" = $2 WHERE id = $1`, [x.leadId, x.stageId])
      return 'moved'
    },
    sendMessage: async (x) => {
      sends.push(x)
      const id = `msg-out-${++seqEnvio}`
      await w.db.query(`INSERT INTO messages (id, "conversationId", direction, "senderType", "senderUserId", content, "failedReason") VALUES ($1, $2, 'outbound', 'human', $3, $4, $5)`, [id, x.conversationId, x.actorUserId, x.text, sendOutcome.failedReason])
      return { id, failedReason: sendOutcome.failedReason, delivered: !sendOutcome.failedReason }
    },
  }
  tools = createAtendimentoTools({ ...deps, realSendEnabled: () => envioReal })
  await registrarPedido(w.query, RUN)
  await registrarPedido(w.query, OUTRA)
}, 60_000)

describe('migração (scripts/agentes-mind.sql)', () => {
  it('é idempotente e guarda as invariantes', async () => {
    await w.db.exec(MIGRACAO_SQL)
    await expect(w.db.query(`INSERT INTO agent_approvals (approval_id, run_id, operation, target, params_hash, action_hash, decision, status, decided_by, decided_at) VALUES ('x', 'r', 'o', 't', 'h', 'a', 'talvez', 'deciding', 'u', 1)`)).rejects.toThrow()
    await expect(w.db.query(`INSERT INTO agent_approvals (approval_id, run_id, operation, target, params_hash, action_hash, decision, status, decided_by, decided_at, performed_key) VALUES ('y', 'r', 'o', 't', 'h', 'a', 'reject', 'deciding', 'u', 1, 'k')`)).rejects.toThrow()
  })
})

describe('cliente da chamada: só a KeroSolar numa execução pedida por este CRM', () => {
  it('outro cliente, execução desconhecida ou chave sem execução: recusa', async () => {
    for (const [client, runId] of [['outro-cliente', RUN], [CLIENTE, 'RUNINEXISTENTE'], [undefined, RUN], ['9b1f177e-9bcf-44da-93e9-53aa994ab9ae', RUN]] as const) {
      expect(await read('crm.leads.list', client, runId), `${client}/${runId}`).toMatchObject({ ok: false, error: { code: 'unknown_client', retryable: false } })
    }
    expect(await tools['crm.leads.list']!({ clientAccountId: CLIENTE }, { callId: '../x' })).toMatchObject({ ok: false, error: { code: 'unknown_client' } })
  })

  it('execução cancelada/recusada no CRM não lê mais nada; pedido ainda sem número (recém-feito) lê', async () => {
    await registrarPedido(w.query, 'RUNCANCEL1', { status: 'cancelled' })
    expect(await read('crm.leads.list', CLIENTE, 'RUNCANCEL1')).toMatchObject({ ok: false, error: { code: 'run_closed' } })
    await registrarPedido(w.query, null, { status: 'requesting', key: 'pedido-sem-numero' })
    expect((await read('crm.leads.list', CLIENTE, 'RUNNOVINHO')).ok).toBe(true)
    await w.db.query(`DELETE FROM agent_runs WHERE idempotency_key = 'pedido-sem-numero'`)
    expect(await read('crm.leads.list', CLIENTE, 'RUNNOVINHO')).toMatchObject({ ok: false, error: { code: 'unknown_client' } })
  })
})

describe('leitura (crm.leads.list, crm.conversations.list, crm.losses.list)', () => {
  it('leads em aberto sem nome, telefone, e-mail ou documento; marca opt-out e atendimento só humano', async () => {
    const r = await read('crm.leads.list', CLIENTE)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const leads = r.data.leads as { id: string; stage: string; stageKind: string; ageDays: number; hasConversation: boolean; optedOut: boolean; humanOnly: boolean }[]
    expect(leads.map((l) => l.id).sort()).toEqual(['lead-1', 'lead-bloq', 'lead-frio', 'lead-humano', 'lead-sc'])
    expect(r.data.total).toBe(5)
    expect(leads.find((l) => l.id === 'lead-1')).toMatchObject({ stage: 'Chegada', stageKind: 'top', ageDays: 10, hasConversation: true, optedOut: false, humanOnly: false })
    expect(leads.find((l) => l.id === 'lead-sc')).toMatchObject({ hasConversation: false })
    expect(leads.find((l) => l.id === 'lead-bloq')).toMatchObject({ optedOut: true })
    expect(leads.find((l) => l.id === 'lead-humano')).toMatchObject({ humanOnly: true })
    expect(JSON.stringify(r.data)).not.toMatch(/8888|6666|4444|3333|exemplo\.com|João|Maria|Bruna|"phone"|"email"|"name"/)
  })

  it('conversas recentes com as últimas mensagens LIMPAS (nome, e-mail, documento, telefone) e curtas', async () => {
    const r = await read('crm.conversations.list', CLIENTE)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const convs = r.data.conversations as { id: string; leadId: string; status: string; waitingMinutes: number; firstResponseMinutes: number | null; windowOpen: boolean; lastMessages: { from: string; text: string }[] }[]
    const c = convs.find((x) => x.id === 'conv-1')!
    expect(c).toMatchObject({ leadId: 'lead-1', status: 'aberta', waitingMinutes: 30, firstResponseMinutes: 20, windowOpen: true })
    expect(c.lastMessages.map((m) => m.from)).toEqual(['ia', 'cliente', 'atendente', 'cliente'])
    const all = JSON.stringify(c.lastMessages)
    for (const tag of ['[nome]', '[e-mail]', '[documento]', '[telefone]']) expect(all).toContain(tag)
    expect(all).not.toMatch(/João|Batista|joao@|123\.456|98888/)
    expect(all).toContain('10 placas')
    expect(convs.find((x) => x.id === 'conv-fria')).toMatchObject({ windowOpen: false })
  })

  it('perdas na janela: motivo (código e texto limpo), etapa de onde saiu, amostra pequena', async () => {
    const r = await read('crm.losses.list', CLIENTE)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.data.sample).toBe(1)
    expect(r.data.losses).toEqual([expect.objectContaining({ leadId: 'lead-perdido', reason: 'Preço alto, retornar no [telefone]', reasonCode: 'preco-alto-retornar-no-telefone', stage: 'Perdido', fromStage: 'Proposta' })])
    expect(r.data.byReason).toEqual([{ code: 'preco-alto-retornar-no-telefone', label: 'Preço alto, retornar no [telefone]', count: 1 }])
    expect(String(r.data.note)).toContain('amostra pequena')
  })
})

describe('rascunho e nota (sem aprovação; nunca ao cliente)', () => {
  it('follow-up vira nota na linha do tempo do lead, idempotente pela chave; nada sai ao cliente', async () => {
    const key = `${RUN}:followup:r0:0`
    const before = (await rows(`SELECT count(*)::int AS n FROM messages WHERE direction = 'outbound'`))[0]!.n
    const a = await write('crm.followup.draft', { target: 'conv-1', params: { texto: 'Oi! Conseguiu ver a proposta?', quando: 'amanhã cedo' } }, key)
    const b = await write('crm.followup.draft', { target: 'conv-1', params: { texto: 'Oi! Conseguiu ver a proposta?', quando: 'amanhã cedo' } }, key)
    expect(a).toMatchObject({ ok: true, data: { kind: 'internal_note', leadId: 'lead-1', sent: false } })
    expect(b.ok && a.ok && b.data.id).toBe(a.ok && a.data.id)
    const n = await rows(`SELECT "leadId", type, content FROM notes WHERE id = $1`, [a.ok ? a.data.id : ''])
    expect(n).toHaveLength(1)
    expect(n[0]).toMatchObject({ leadId: 'lead-1', type: 'ai_draft' })
    expect(String(n[0]!.content)).toContain('NÃO enviado')
    expect((await rows(`SELECT count(*)::int AS n FROM messages WHERE direction = 'outbound'`))[0]!.n).toBe(before)
    expect(sends).toHaveLength(0)
  })

  it('sem texto ou alvo desconhecido: recusa', async () => {
    expect(await write('crm.followup.draft', { target: 'lead-1', params: {} }, `${RUN}:followup:r0:3`)).toMatchObject({ ok: false, error: { code: 'invalid_params' } })
    expect(await write('crm.followup.draft', { target: 'nao-existe', params: { texto: 'x' } }, `${RUN}:followup:r0:4`)).toMatchObject({ ok: false, error: { code: 'target_not_found' } })
  })

  it('nota de supervisão vai para a linha do tempo do lead; sem alvo, vira tarefa da equipe', async () => {
    const r = await write('crm.supervision.note', { target: 'conv-1', params: { problema: 'Demorou 3 horas para responder', sugestao: 'Responder em até 15 min', gravidade: 'alta' } }, `${RUN}:supervisao:r0:0`)
    expect(r).toMatchObject({ ok: true, data: { kind: 'supervision_note', leadId: 'lead-1', sent: false } })
    expect(String((await rows(`SELECT content FROM notes WHERE id = $1`, [r.ok ? r.data.id : '']))[0]!.content)).toContain('Demorou 3 horas')
    const t = await write('crm.supervision.note', { params: { texto: 'Equipe responde devagar no fim de semana' } }, `${RUN}:supervisao:r0:1`)
    expect(t).toMatchObject({ ok: true, data: { kind: 'task', leadId: null } })
    expect((await rows(`SELECT type::text AS type, status::text AS status, "leadId" FROM tasks WHERE id = $1`, [t.ok ? t.data.id : '']))[0]).toEqual({ type: 'other', status: 'pending', leadId: null })
  })
})

describe('efeito externo SÓ com a aprovação gravada na janela', () => {
  it('mudar etapa: sem aprovação recusa; aprovada roda UMA vez em nome de quem aprovou; repetir não repete', async () => {
    const params = { etapa: 'Qualificando', motivo: 'pediu orçamento' }
    const key = `${RUN}:qualificacao:r0:0`
    expect(await write('crm.lead.qualify', { target: 'lead-1', params }, key)).toMatchObject({ ok: false, error: { code: 'approval_required' } })
    // parâmetros diferentes do aprovado, decisão "recusar" e aprovação de OUTRA execução não liberam
    expect(await aprovar({ approvalId: 'agap_q0', operation: 'crm.lead.qualify', target: 'lead-1', params: { etapa: 'Proposta' } })).toBe('saved')
    expect(await aprovar({ approvalId: 'agap_qr', operation: 'crm.lead.qualify', target: 'lead-1', params, decision: 'reject' })).toBe('saved')
    expect(await aprovar({ approvalId: 'agap_qo', operation: 'crm.lead.qualify', target: 'lead-1', params, runId: OUTRA })).toBe('saved')
    expect(await write('crm.lead.qualify', { target: 'lead-1', params }, key)).toMatchObject({ ok: false, error: { code: 'approval_required' } })
    expect(await aprovar({ approvalId: 'agap_q1', operation: 'crm.lead.qualify', target: 'lead-1', params })).toBe('saved')
    // o Mind manda a referência da aprovação dentro dos params e ao lado: o hash é o mesmo e a referência tem de bater
    const ok = await write('crm.lead.qualify', { target: 'lead-1', params: { ...params, approvalRef: 'agap_q1' }, approvalRef: 'agap_q1' }, key)
    expect(ok).toMatchObject({ ok: true, data: { id: 'lead-1', stageId: 'st-qual', stage: 'Qualificando' } })
    expect(moves).toEqual([expect.objectContaining({ leadId: 'lead-1', stageId: 'st-qual', actorUserId: 'u-ana' })])
    expect(moves[0]!.note).toContain('aprovado por Ana Admin')
    expect(await write('crm.lead.qualify', { target: 'lead-1', params }, key)).toMatchObject({ ok: true, data: { id: 'lead-1', duplicate: true } })
    expect(moves).toHaveLength(1)
    // a mesma aprovação não serve para outra chamada
    expect(await write('crm.lead.qualify', { target: 'lead-1', params }, `${RUN}:qualificacao:r0:9`)).toMatchObject({ ok: false, error: { code: 'approval_required' } })
    expect((await rows(`SELECT performed_key, performed_ref FROM agent_approvals WHERE approval_id = 'agap_q1'`))[0]).toEqual({ performed_key: key, performed_ref: 'lead-1' })
    // trilha na linha do tempo do lead
    expect((await rows(`SELECT content, "authorId" FROM notes WHERE "leadId" = 'lead-1' AND type = 'system' AND content LIKE '%agap_q1%'`))[0]).toMatchObject({ authorId: 'u-ana' })
  })

  it('referência de aprovação diferente, ganhar/perder, aprovador que deixou de ser admin: recusa', async () => {
    await aprovar({ approvalId: 'agap_q2', operation: 'crm.lead.qualify', target: 'lead-bloq', params: { etapa: 'Proposta' } })
    expect(await write('crm.lead.qualify', { target: 'lead-bloq', params: { etapa: 'Proposta' }, approvalRef: 'agap_outra' }, `${RUN}:qualificacao:r0:2`)).toMatchObject({ ok: false, error: { code: 'approval_required' } })
    await aprovar({ approvalId: 'agap_q3', operation: 'crm.lead.qualify', target: 'lead-bloq', params: { etapa: 'Ganho' } })
    expect(await write('crm.lead.qualify', { target: 'lead-bloq', params: { etapa: 'Ganho' } }, `${RUN}:qualificacao:r0:3`)).toMatchObject({ ok: false, error: { code: 'terminal_stage' } })
    await aprovar({ approvalId: 'agap_q4', operation: 'crm.lead.qualify', target: 'lead-frio', params: { etapa: 'Qualificando' }, decidedBy: 'u-caio' })
    expect(await write('crm.lead.qualify', { target: 'lead-frio', params: { etapa: 'Qualificando' } }, `${RUN}:qualificacao:r0:4`)).toMatchObject({ ok: false, error: { code: 'approver_without_access' } })
    await aprovar({ approvalId: 'agap_q5', operation: 'crm.lead.qualify', target: 'lead-frio', params: { etapa: 'Qualificando' }, decidedBy: 'u-beto' })
    expect(await write('crm.lead.qualify', { target: 'lead-frio', params: { etapa: 'Qualificando' } }, `${RUN}:qualificacao:r0:5`)).toMatchObject({ ok: false, error: { code: 'approver_without_access' } })
    expect(moves).toHaveLength(1)
    // a outra execução também não usa a aprovação desta
    expect(await write('crm.lead.qualify', { target: 'lead-bloq', params: { etapa: 'Proposta' } }, `${OUTRA}:qualificacao:r0:0`)).toMatchObject({ ok: false, error: { code: 'approval_required' } })
  })

  it('envio real DESLIGADO (padrão de produção): recusa "simulado", nada sai e a aprovação continua valendo', async () => {
    const params = { texto: 'Mensagem com o envio desligado' }
    const key = `${RUN}:followup:r9:0`
    await aprovar({ approvalId: 'agap_off', operation: 'crm.message.send', target: 'conv-1', params })
    envioReal = false
    try {
      const r = await write('crm.message.send', { target: 'conv-1', params }, key)
      expect(r).toMatchObject({ ok: false, simulated: true, error: { code: 'send_disabled', retryable: false } })
      expect((r as { error: { message: string } }).error.message).toMatch(/^SIMULADO/)
      // cliente errado continua sendo recusado como cliente desconhecido (o isolamento vem antes)
      expect(await write('crm.message.send', { target: 'conv-1', params }, key, 'outro-cliente')).toMatchObject({ ok: false, error: { code: 'unknown_client' } })
      // sem a dependência (fábrica usada sem a chave): também desligado
      const semChave = createAtendimentoTools({ query: w.query, now: () => AGORA, moveLeadStage: async () => 'moved', sendMessage: async () => { throw new Error('não pode enviar') } })
      expect(await semChave['crm.message.send']!({ clientAccountId: CLIENTE, idempotencyKey: key, target: 'conv-1', params }, { callId: key })).toMatchObject({ ok: false, error: { code: 'send_disabled' } })
      // rascunho continua funcionando e nunca envia
      expect(await write('crm.followup.draft', { target: 'conv-1', params }, `${RUN}:followup:r9:1`)).toMatchObject({ ok: true, data: { sent: false } })
    } finally {
      envioReal = true
    }
    expect(sends).toHaveLength(0)
    expect((await rows(`SELECT performed_key, error FROM agent_approvals WHERE approval_id = 'agap_off'`))[0]).toMatchObject({ performed_key: null, error: null })
    // o dono liga o envio: a MESMA aprovação vale e a mensagem sai uma vez
    expect(await write('crm.message.send', { target: 'conv-1', params }, key)).toMatchObject({ ok: true, data: { conversationId: 'conv-1' } })
    expect(sends).toHaveLength(1)
    sends.length = 0
  })

  it('mandar mensagem: aprovada sai pelo caminho de sempre em nome de quem aprovou; repetir não manda de novo', async () => {
    const params = { texto: 'Olá! Vi que você pediu orçamento. Posso ajudar?' }
    const key = `${RUN}:followup:r1:0`
    expect(await write('crm.message.send', { target: 'conv-1', params }, key)).toMatchObject({ ok: false, error: { code: 'approval_required' } })
    await aprovar({ approvalId: 'agap_m1', operation: 'crm.message.send', target: 'conv-1', params })
    const sent = await write('crm.message.send', { target: 'conv-1', params }, key)
    expect(sent).toMatchObject({ ok: true, data: { status: 'sent', conversationId: 'conv-1' } })
    expect(sends).toEqual([{ conversationId: 'conv-1', text: params.texto, actorUserId: 'u-ana' }])
    expect(await write('crm.message.send', { target: 'conv-1', params }, key)).toMatchObject({ ok: true, data: { duplicate: true } })
    expect(sends).toHaveLength(1)
  })

  it('lista "não enviar", atendimento só humano, fora da janela de 24 h e lead sem conversa: recusa e nada sai', async () => {
    const casos: [string, string, string][] = [
      ['conv-bloq', 'agap_m2', 'blocked_number'],
      ['conv-humano', 'agap_m3', 'human_only'],
      ['conv-fria', 'agap_m4', 'outside_window'],
      ['lead-sc', 'agap_m5', 'no_conversation'],
    ]
    for (const [i, [target, approvalId, code]] of casos.entries()) {
      const params = { texto: `Mensagem ${code}` }
      await aprovar({ approvalId, operation: 'crm.message.send', target, params })
      expect(await write('crm.message.send', { target, params }, `${RUN}:followup:r2:${i}`), code).toMatchObject({ ok: false, error: { code } })
      expect((await rows(`SELECT error FROM agent_approvals WHERE approval_id = $1`, [approvalId]))[0]!.error).toBeTruthy()
    }
    expect(sends).toHaveLength(1)
  })

  it('o canal recusou (ex.: janela da Meta): a falha volta como recusa e fica registrada', async () => {
    const params = { texto: 'Mensagem que o canal recusa' }
    await aprovar({ approvalId: 'agap_m6', operation: 'crm.message.send', target: 'conv-1', params })
    sendOutcome = { failedReason: 'janela_24h_sem_template' }
    try {
      expect(await write('crm.message.send', { target: 'conv-1', params }, `${RUN}:followup:r3:0`)).toMatchObject({ ok: false, error: { code: 'send_failed' } })
    } finally {
      sendOutcome = { failedReason: null }
    }
    expect(String((await rows(`SELECT error FROM agent_approvals WHERE approval_id = 'agap_m6'`))[0]!.error)).toContain('janela_24h_sem_template')
  })
})
