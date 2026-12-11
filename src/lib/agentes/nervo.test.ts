// O caminho inteiro pelo Nervo (Central falso da peça @lib/nervo 0.4.3) com o registro e as tabelas do CRM em PGlite:
// o CRM anuncia as 7 ferramentas crm.* e consome os avisos agent.*; o "Mind" chama a ferramenta e recebe só o que é da
// KeroSolar; o aviso de fim grava o custo medido do pedido.
import { describe, expect, it } from 'vitest'
import { createNervo, nervoPostgresSchemaSql } from '@lib/nervo'
import { createFakeCentral } from '@lib/nervo/testing'
import { createCrmNervo } from '@/lib/nervo/crmNervo'
import { CRM_TOOL_OPERATIONS, AGENT_EVENTS } from './contrato'
import { ligarEquipeDeIa } from './ligacao'
import { createPgAgentStore } from './registro'
import { criarMundo, registrarPedido } from './__fixtures__/mundo'

const WORKSPACE = 'sistemas-do-dono'
const KEY_MIND = 'kmk_teste_mind_simulado_000000'
const SECRET_MIND = 'segredo-de-entrega-do-mind-simulado-01'
const INSTALLATION = 'kerosolar-crm-teste'
const RUN = 'RUNNERVO1'

describe('equipe de IA pelo Nervo (Central falso da peça 0.4.3)', () => {
  it('anuncia as 7 ferramentas, atende a chamada do Mind só para a KeroSolar e grava o custo no aviso de fim', async () => {
    const w = await criarMundo()
    await w.db.exec(nervoPostgresSchemaSql())
    const central = createFakeCentral({ keys: { [KEY_MIND]: { installationId: 'mind-simulado', productId: 'mind-simulado', tenant: WORKSPACE } } })
    const crm = createCrmNervo({
      config: { baseUrl: 'https://mind.exemplo.test', installationId: INSTALLATION, environment: 'sandbox', inboundUrl: 'https://crm.exemplo.test/api/public/nervo/inbound', sealSecrets: ['segredo-base-local-do-crm-0123456789abc'], mindMarketingClientAccountId: '9b1f177e-9bcf-44da-93e9-53aa994ab9ae' },
      query: w.query,
      fetch: central.fetch,
    })
    ligarEquipeDeIa(crm, w.query, () => undefined, { clientAccountIds: ['9b1f177e-9bcf-44da-93e9-53aa994ab9ae'] })
    const mind = createNervo({ baseUrl: 'https://mind.exemplo.test', key: KEY_MIND, product: { id: 'mind-simulado', version: '1.0.0', environment: 'sandbox' }, installationId: 'mind-simulado', tenant: WORKSPACE, provides: { events: [{ type: 'agent.run.finished' }] }, inbound: { secrets: [SECRET_MIND] }, fetch: central.fetch, breakerThreshold: 0 })
    central.connectInbound('mind-simulado', SECRET_MIND, (r) => mind.receive(r))
    await mind.announce()

    expect((await crm.advance())?.state).toBe('pending')
    central.pairing.approve(central.pairing.list().find((p) => p.status === 'pending')!.pairingId, { workspaceId: WORKSPACE })
    expect((await crm.advance())?.state).toBe('paired')
    central.connectInbound(INSTALLATION, 'ignorado-no-pareamento', (r) => crm.receive(r))
    await crm.tick()

    const ann = central.state.announced.get(INSTALLATION)!
    for (const op of CRM_TOOL_OPERATIONS) expect(ann.operations).toContain(op)
    for (const t of AGENT_EVENTS) expect(ann.consumes.has(t)).toBe(true)
    expect(ann.operations).toContain('crm.funnel.summary')
    // resumo do funil: números agregados, aceito para a KeroSolar (id do CRM ou a conta dela no Marketing)
    const funil = (await mind.calls.invoke('kerosolar-crm', 'crm.funnel.summary', { clientAccountId: '9b1f177e-9bcf-44da-93e9-53aa994ab9ae', params: { from: '2026-11-01', to: '2026-11-29' } }, { callId: 'diag-funil-0001' })) as { ok: boolean; data: { outcomes: { leads: number } } }
    expect(funil).toMatchObject({ ok: true, data: { outcomes: { leads: 6 } } })
    expect(JSON.stringify(funil)).not.toMatch(/João|8888|exemplo\.com/)
    expect(await mind.calls.invoke('kerosolar-crm', 'crm.funnel.summary', { clientAccountId: 'outro-cliente', params: { from: '2026-11-01', to: '2026-11-29' } }, { callId: 'diag-funil-0002' })).toMatchObject({ ok: false, error: { code: 'unknown_client' } })

    // pedido feito pela janela do CRM: só esta execução lê
    await registrarPedido(w.query, RUN)
    const ok = (await mind.calls.invoke('kerosolar-crm', 'crm.leads.list', { clientAccountId: 'kerosolar' }, { callId: `${RUN}:qualificacao:ctx:crm.leads.list` })) as { ok: boolean; data: { leads: unknown[] } }
    expect(ok.ok).toBe(true)
    expect(ok.data.leads.length).toBe(5)
    expect(JSON.stringify(ok)).not.toMatch(/João|8888|exemplo\.com/)
    const foreign = await mind.calls.invoke('kerosolar-crm', 'crm.leads.list', { clientAccountId: 'outro-cliente' }, { callId: `${RUN}:qualificacao:ctx:crm.leads.lis2` })
    expect(foreign).toMatchObject({ ok: false, error: { code: 'unknown_client' } })

    // aviso de fim: cliente errado é ignorado; o certo grava o custo medido (casa: nada cobrado)
    await mind.events.publish('agent.run.finished', { runId: RUN, clientAccountId: 'outro-cliente', status: 'SUCCEEDED', spentBrl: 9 })
    expect(await createPgAgentStore(w.query).findByRunId(RUN)).toMatchObject({ costCents: null })
    await mind.events.publish('agent.run.finished', { runId: RUN, clientAccountId: 'kerosolar', status: 'SUCCEEDED', spentBrl: 0.42 })
    expect(await createPgAgentStore(w.query).findByRunId(RUN)).toMatchObject({ status: 'succeeded', costCents: 42 })

    // os comandos da janela vão para o destino "mind" pela mesma conexão (o Central falso não tem o Mind: resposta honesta, sem lançar)
    const teams = await crm.mind.invoke('agent.teams.list', {}, 'ks-teams-teste-0001')
    expect(teams.ok).toBe(false)
  }, 60_000)
})
