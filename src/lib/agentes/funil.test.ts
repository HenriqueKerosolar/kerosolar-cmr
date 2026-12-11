// crm.funnel.summary (10/12/2026) no Postgres REAL (PGlite) com o esquema do CRM: só a KeroSolar, janela validada, números
// agregados sem dado pessoal, etapas (entraram / agora / parados), resultados e conta por origem (canal, campanha, anúncio).
import { beforeAll, describe, expect, it } from 'vitest'
import { createFunnelSummaryTool } from './funil'
import { AGORA, criarMundo, type Mundo } from './__fixtures__/mundo'

const MARKETING_ID = '9b1f177e-9bcf-44da-93e9-53aa994ab9ae'
const DIA = 86_400_000
const ts = (ms: number) => new Date(ms).toISOString().replace('T', ' ').replace('Z', '')
let w: Mundo
let tool: ReturnType<typeof createFunnelSummaryTool>
const call = (clientAccountId: unknown, params: unknown) => tool({ clientAccountId, params })

type Data = {
  period: { days: number }
  firstContactAt: string
  stages: { name: string; level: string | null; levelLabel: string | null; order: number; entered: number; current: number; stalled: number }[]
  outcomes: { leads: number; won: number; lost: number; open: number; wonValueBrl: number; lossReasons: { code: string; label: string; count: number }[] }
  bySource: { channel: string; campaignId: string | null; campaignName: string | null; adId: string | null; contacts: number; qualified: number; won: number; lost: number; valueBrl: number }[]
}

beforeAll(async () => {
  w = await criarMundo()
  const q = (sql: string, p: unknown[] = []) => w.db.query(sql, p)
  // origens: anúncio do Instagram com campanha (contato c1), site com utm (c2), WhatsApp de anúncio sem campanha (c3)
  await q(`UPDATE contacts SET "adReferral" = '{"source_id":"AD-IG-1","campaign_id":"CMP-9","campaign_name":"Verão Solar"}' WHERE id = 'c1'`)
  await q(`UPDATE contacts SET "utmReferral" = '{"utm_source":"google","utm_campaign":"solar-sp","utm_id":"G77"}' WHERE id = 'c2'`)
  await q(`UPDATE contacts SET "adReferral" = '{"source_id":"AD-WA-2","source_type":"ad"}' WHERE id = 'c3'`)
  await q(`UPDATE leads SET source = 'instagram' WHERE id = 'lead-1'`)
  await q(`UPDATE leads SET source = 'webchat' WHERE id = 'lead-sc'`)
  // lead parado: em Proposta, sem conversa há 10 dias
  await q(`UPDATE leads SET "lastMessageAt" = $1::timestamp WHERE id = 'lead-frio'`, [ts(AGORA - 10 * DIA)])
  // venda ganha do mesmo anúncio/campanha do Instagram, qualificada
  await q(`INSERT INTO contacts (id, name, phone, "adReferral", "updatedAt") VALUES ('c7', 'Gina Ganha', '11911110000', '{"source_id":"AD-IG-1","campaign_id":"CMP-9","campaign_name":"Verão Solar"}', now())`)
  await q(`INSERT INTO leads (id, title, "pipelineId", "stageId", "contactId", status, value, source, "customFields", "createdAt", "updatedAt", "closedAt")
           VALUES ('lead-ganho', 'Venda', 'p1', 'st-ganho', 'c7', 'won', 21500.5, 'instagram', '{"qualificadoEm":"2026-11-25T10:00:00Z"}', $1::timestamp, now(), $1::timestamp)`, [ts(AGORA - 6 * DIA)])
  await q(`INSERT INTO notes (id, "leadId", type, content, "createdAt") VALUES ('n9', 'lead-ganho', 'stage_change', 'Movido para "Qualificando".', $1::timestamp), ('n10', 'lead-ganho', 'stage_change', 'IA moveu para "Proposta".', $1::timestamp)`, [ts(AGORA - 5 * DIA)])
  // fora do grupo: lead do simulador e lead antigo (antes do período)
  await q(`INSERT INTO leads (id, title, "pipelineId", "stageId", status, source, "createdAt", "updatedAt") VALUES ('lead-sim', 'Teste', 'p1', 'st-chegada', 'open', 'simulator', $1::timestamp, now())`, [ts(AGORA - 2 * DIA)])
  await q(`INSERT INTO leads (id, title, "pipelineId", "stageId", status, "createdAt", "updatedAt") VALUES ('lead-velho', 'Antigo', 'p1', 'st-chegada', 'open', $1::timestamp, now())`, [ts(AGORA - 200 * DIA)])
  tool = createFunnelSummaryTool({ query: w.query, now: () => AGORA, clientAccountIds: [MARKETING_ID] })
}, 60_000)

describe('crm.funnel.summary', () => {
  it('só a KeroSolar: outro cliente é recusado', async () => {
    for (const c of ['outro-cliente', undefined, 123, '']) expect(await call(c, { from: '2026-11-01', to: '2026-11-29' }), String(c)).toMatchObject({ ok: false, error: { code: 'unknown_client' } })
    expect(await call(MARKETING_ID, { from: '2026-11-01', to: '2026-11-29' })).toMatchObject({ ok: true })
    // sem o id do Marketing configurado, só "kerosolar"
    const so = createFunnelSummaryTool({ query: w.query, now: () => AGORA })
    expect(await so({ clientAccountId: MARKETING_ID, params: { from: '2026-11-01', to: '2026-11-29' } })).toMatchObject({ ok: false, error: { code: 'unknown_client' } })
  })

  it('valida as datas e a janela de até 400 dias', async () => {
    for (const params of [undefined, {}, { from: '2026-11-01' }, { from: '01/11/2026', to: '2026-11-29' }, { from: '2026-02-30', to: '2026-03-01' }, { from: '2026-11-29', to: '2026-11-01' }, { from: '2025-01-01', to: '2026-11-29' }]) {
      expect(await call('kerosolar', params), JSON.stringify(params)).toMatchObject({ ok: false, error: { code: 'invalid_params', retryable: false } })
    }
    const max = await call('kerosolar', { from: '2025-10-26', to: '2026-11-29' })
    expect(max).toMatchObject({ ok: true, data: { period: { days: 400 } } })
  })

  it('etapas, resultados e origem do período, sem dado pessoal', async () => {
    const r = await call('kerosolar', { from: '2026-11-01', to: '2026-11-29' })
    expect(r.ok).toBe(true)
    const d = (r as unknown as { data: Data }).data
    expect(JSON.stringify(d)).not.toMatch(/João|Gina|Pedro|8888|exemplo\.com|lead-/)
    // primeiro contato = o lead mais antigo do CRM (fora do período), simulador ignorado
    expect(d.firstContactAt).toBe(new Date(AGORA - 200 * DIA).toISOString())
    // grupo: 6 leads do mundo + a venda ganha (sem simulador, sem o antigo)
    expect(d.outcomes).toMatchObject({ leads: 7, won: 1, lost: 1, open: 5, wonValueBrl: 21500.5 })
    expect(d.outcomes.lossReasons).toEqual([{ code: 'preco-alto-retornar-no-telefone', label: 'Preço alto, retornar no [telefone]', count: 1 }])

    const st = Object.fromEntries(d.stages.map((s) => [s.name, s]))
    expect(st.Chegada).toMatchObject({ level: 'top', levelLabel: 'topo', order: 0, entered: 7, current: 2 })
    expect(st.Qualificando).toMatchObject({ level: 'middle', levelLabel: 'meio', entered: 3, current: 2 })
    // Proposta: lead-frio (está nela, parado há 10 dias) + perdido e ganho passaram por ela
    expect(st.Proposta).toMatchObject({ level: 'bottom', levelLabel: 'fim', entered: 3, current: 1, stalled: 1 })
    expect(st.Ganho).toMatchObject({ level: null, entered: 1, current: 0 })
    expect(st.Perdido).toMatchObject({ entered: 1, current: 0 })

    const src = (adId: string | null, channel: string) => d.bySource.find((b) => b.adId === adId && b.channel === channel)
    expect(src('AD-IG-1', 'instagram')).toEqual({ channel: 'instagram', campaignId: 'CMP-9', campaignName: 'Verão Solar', adId: 'AD-IG-1', contacts: 2, qualified: 1, won: 1, lost: 0, valueBrl: 21500.5 })
    expect(src(null, 'site')).toMatchObject({ campaignId: 'G77', campaignName: 'solar-sp', contacts: 1, won: 0 })
    expect(src('AD-WA-2', 'whatsapp')).toMatchObject({ campaignId: null, campaignName: null, contacts: 1, lost: 1 })
    expect(d.bySource.reduce((n, b) => n + b.contacts, 0)).toBe(7)
  })

  it('período sem leads: tudo zero e aviso de amostra pequena', async () => {
    const r = await call('kerosolar', { from: '2020-01-01', to: '2020-01-31' })
    expect(r).toMatchObject({ ok: true, data: { outcomes: { leads: 0, won: 0, lost: 0, open: 0, wonValueBrl: 0 }, stages: [], bySource: [] } })
    expect(JSON.stringify(r)).toContain('amostra pequena')
  })
})
