// `crm.funnel.summary` — resumo do funil da KeroSolar para o diagnóstico dos agentes do Mind (pedido de 10/12/2026).
//
// Entrada: `{ clientAccountId, params: { from: "AAAA-MM-DD", to: "AAAA-MM-DD" } }` (janela de até 400 dias, datas no horário
// de Brasília). Resposta `{ ok: true, data }` ou `{ ok: false, error: { code, message, retryable } }`, como as outras `crm.*`.
//
// Só NÚMEROS agregados: nenhum nome, telefone, e-mail, documento ou id de lead sai. Por isso, ao contrário das ferramentas de
// atendimento, não exige uma execução pedida pela janela do CRM: basta o cliente ser a KeroSolar (o id do CRM, "kerosolar",
// ou o da conta da KeroSolar no Marketing). Quem chama é sempre o Mind pareado (chamada assinada pelo Nervo).
//
// Grupo analisado: os leads CRIADOS no período (coorte). Leads do simulador ficam de fora.
//  - etapas: "entraram" = o lead está nela agora OU a linha do tempo registra a entrada (nota de troca de etapa com o nome entre
//    aspas) OU é a etapa de entrada do funil (a primeira em aberto, onde todo lead nasce). Notas antigas sem o nome entre aspas
//    não contam: o número é um piso. "agora" = em aberto nela hoje; "parados" = em aberto nela sem conversa há 7 dias ou mais.
//  - resultados: ganhos, perdidos, em aberto, valor ganho (R$) e motivos de perda (texto sem dado pessoal).
//  - por origem (canal, campanha, anúncio — origem.ts): contatos, qualificados (passou do financiamento ou ganhou), ganhos,
//    perdidos e valor ganho.
import type { PgQuery } from '@lib/nervo'
import { origemDoLead, type OriginChannel } from '@/lib/nervo/origem'
import { KEROSOLAR_CLIENT_ACCOUNT_ID, reasonCode, refuse, scrubText, type ToolResult } from './contrato'

export const FUNNEL_SUMMARY_OPERATION = 'crm.funnel.summary'
export const FUNNEL_MAX_DAYS = 400
/** Leads lidos por chamada (o período pedido cabe folgado; acima disso a resposta avisa que cortou). */
const MAX_LEADS = 20_000
const DAY = 86_400_000
const STALLED_DAYS = 7
/** Horário de Brasília (sem horário de verão desde 2019). */
const BRT_OFFSET_MS = 3 * 3_600_000

type Row = Record<string, unknown>
const LEVEL_LABEL: Record<string, string> = { top: 'topo', middle: 'meio', bottom: 'fim' }
const ms = (col: string) => `floor(extract(epoch from ${col}) * 1000)::float8`
/** Coluna TIMESTAMP(3) do Prisma guarda UTC sem fuso: compara com o texto UTC. */
const tsText = (t: number) => new Date(t).toISOString().replace('T', ' ').replace('Z', '')
const iso = (t: number | null) => (t === null || !Number.isFinite(t) ? null : new Date(t).toISOString())
const normName = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase()

/** "AAAA-MM-DD" válido → início do dia em Brasília (ms UTC). */
function dayStart(v: unknown): number | null {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null
  const [y, m, d] = v.split('-').map(Number) as [number, number, number]
  const t = Date.UTC(y, m - 1, d)
  const back = new Date(t)
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== m - 1 || back.getUTCDate() !== d) return null
  return t + BRT_OFFSET_MS
}

export interface FunnelSummaryDeps {
  query: PgQuery
  now?: () => number
  /** Ids de cliente aceitos além de "kerosolar" (ex.: a conta da KeroSolar no Marketing). */
  clientAccountIds?: readonly string[]
}

export function createFunnelSummaryTool(deps: FunnelSummaryDeps) {
  const { query } = deps
  const now = deps.now ?? Date.now
  const clients = new Set([KEROSOLAR_CLIENT_ACCOUNT_ID, ...(deps.clientAccountIds ?? []).filter((c) => typeof c === 'string' && c.trim())])

  return async function funnelSummary(input: unknown): Promise<ToolResult> {
    const o = input && typeof input === 'object' && !Array.isArray(input) ? (input as Record<string, unknown>) : {}
    if (typeof o.clientAccountId !== 'string' || !clients.has(o.clientAccountId)) return refuse('unknown_client', 'cliente desconhecido neste CRM')
    const p = o.params && typeof o.params === 'object' && !Array.isArray(o.params) ? (o.params as Record<string, unknown>) : {}
    const from = dayStart(p.from)
    const toStart = dayStart(p.to)
    if (from === null || toStart === null) return refuse('invalid_params', 'informe params.from e params.to no formato AAAA-MM-DD')
    if (toStart < from) return refuse('invalid_params', 'params.to precisa ser igual ou depois de params.from')
    const days = Math.round((toStart - from) / DAY) + 1
    if (days > FUNNEL_MAX_DAYS) return refuse('invalid_params', `janela de até ${FUNNEL_MAX_DAYS} dias (pedido: ${days})`)
    const to = toStart + DAY // exclusivo
    const t = now()

    const first = (await query(`SELECT ${ms('min("createdAt")')} AS t FROM leads WHERE source IS DISTINCT FROM 'simulator'`)).rows[0]
    const leads = (
      await query(
        `SELECT l.id, l."pipelineId", l."stageId", l.status::text AS status, l.value, l."lossReason", l.source::text AS source,
                l."customFields" ->> 'qualificadoEm' AS qualificado,
                ${ms('coalesce(l."lastMessageAt", l."updatedAt")')} AS last_ms,
                c."adReferral" AS ad, c."utmReferral" AS utm,
                (SELECT cv.channel::text FROM conversations cv WHERE cv."leadId" = l.id ORDER BY cv."lastMessageAt" DESC NULLS LAST LIMIT 1) AS conv_channel
           FROM leads l LEFT JOIN contacts c ON c.id = l."contactId"
          WHERE l."createdAt" >= $1::timestamp AND l."createdAt" < $2::timestamp AND l.source IS DISTINCT FROM 'simulator'
          ORDER BY l."createdAt", l.id LIMIT $3`,
        [tsText(from), tsText(to), MAX_LEADS + 1],
      )
    ).rows
    const truncated = leads.length > MAX_LEADS
    if (truncated) leads.length = MAX_LEADS
    const ids = leads.map((l) => String(l.id))
    const pipelineIds = [...new Set(leads.map((l) => String(l.pipelineId)))]

    const stagesRows = pipelineIds.length
      ? (
          await query(
            `SELECT s.id, s."pipelineId", p.name AS pipeline, s.name, s."sortOrder", s."isWon", s."isLost", s."funnelLevel"
               FROM stages s JOIN pipelines p ON p.id = s."pipelineId" WHERE s."pipelineId" = ANY($1::text[]) ORDER BY p.name, s."sortOrder", s.id`,
            [pipelineIds],
          )
        ).rows
      : []
    // entradas registradas na linha do tempo: nomes entre aspas nas notas de troca de etapa
    const notes = ids.length ? (await query(`SELECT "leadId", content FROM notes WHERE "leadId" = ANY($1::text[]) AND type = 'stage_change'`, [ids])).rows : []
    const enteredNames = new Map<string, Set<string>>()
    for (const n of notes) {
      const set = enteredNames.get(String(n.leadId)) ?? new Set<string>()
      for (const m of String(n.content ?? '').matchAll(/"([^"]{1,80})"/g)) set.add(normName(m[1]!))
      enteredNames.set(String(n.leadId), set)
    }

    // ---- etapas
    const entryStage = new Map<string, string>()
    for (const s of stagesRows) if (!s.isWon && !s.isLost && !entryStage.has(String(s.pipelineId))) entryStage.set(String(s.pipelineId), String(s.id))
    const stages = stagesRows.map((s) => {
      const id = String(s.id)
      const name = String(s.name)
      const key = normName(name)
      let entered = 0
      let current = 0
      let stalled = 0
      for (const l of leads) {
        if (l.pipelineId !== s.pipelineId) continue
        const here = l.stageId === id
        if (here || entryStage.get(String(l.pipelineId)) === id || enteredNames.get(String(l.id))?.has(key)) entered++
        if (here && l.status === 'open') {
          current++
          const last = Number(l.last_ms)
          if (Number.isFinite(last) && t - last >= STALLED_DAYS * DAY) stalled++
        }
      }
      const level = typeof s.funnelLevel === 'string' && LEVEL_LABEL[s.funnelLevel] ? s.funnelLevel : null
      return {
        pipeline: String(s.pipeline),
        name,
        level,
        levelLabel: level ? LEVEL_LABEL[level]! : null,
        order: Number(s.sortOrder),
        kind: s.isWon ? 'won' : s.isLost ? 'lost' : 'open',
        entered,
        current,
        stalled,
      }
    })

    // ---- resultados
    let won = 0
    let lost = 0
    let open = 0
    let wonValue = 0
    const reasons = new Map<string, { label: string; count: number }>()
    type Bucket = { channel: OriginChannel; campaignId: string | null; campaignName: string | null; adId: string | null; contacts: number; qualified: number; won: number; lost: number; valueBrl: number }
    const buckets = new Map<string, Bucket>()
    for (const l of leads) {
      const value = Number(l.value) || 0
      if (l.status === 'won') {
        won++
        wonValue += value
      } else if (l.status === 'lost') {
        lost++
        const label = l.lossReason ? scrubText(l.lossReason, 120) || 'sem motivo informado' : 'sem motivo informado'
        const code = reasonCode(label)
        const r = reasons.get(code) ?? { label, count: 0 }
        r.count++
        reasons.set(code, r)
      } else open++

      const og = origemDoLead({ source: l.source as string | null, conversationChannel: l.conv_channel as string | null, adReferral: l.ad, utmReferral: l.utm })
      const k = JSON.stringify([og.channel, og.sourceCampaignId, og.sourceCampaignName, og.sourceAdId])
      const b = buckets.get(k) ?? { channel: og.channel, campaignId: og.sourceCampaignId, campaignName: og.sourceCampaignName, adId: og.sourceAdId, contacts: 0, qualified: 0, won: 0, lost: 0, valueBrl: 0 }
      b.contacts++
      if (l.status === 'won' || (typeof l.qualificado === 'string' && l.qualificado)) b.qualified++
      if (l.status === 'won') {
        b.won++
        b.valueBrl += value
      }
      if (l.status === 'lost') b.lost++
      buckets.set(k, b)
    }
    const round = (v: number) => Math.round(v * 100) / 100
    const bySource = [...buckets.values()].map((b) => ({ ...b, valueBrl: round(b.valueBrl) })).sort((a, b) => b.contacts - a.contacts || b.won - a.won)

    const notesOut = [
      'grupo = leads criados no período (horário de Brasília); leads do simulador ficam de fora',
      '"entered" é um piso: conta a etapa atual, a etapa de entrada do funil e as trocas registradas na linha do tempo',
      `"stalled" = em aberto na etapa sem conversa há ${STALLED_DAYS} dias ou mais`,
      'campanha só aparece quando foi informada (a Meta não manda a campanha no clique do anúncio; use o adId)',
    ]
    if (leads.length < 10) notesOut.push('amostra pequena (menos de 10 leads no período): não dá para concluir')
    if (truncated) notesOut.push(`período grande: só os primeiros ${MAX_LEADS} leads foram contados`)

    return {
      ok: true,
      data: {
        period: { from: p.from as string, to: p.to as string, days, timezone: 'America/Sao_Paulo' },
        firstContactAt: iso(first?.t === null || first?.t === undefined ? null : Number(first.t)),
        asOf: iso(t),
        stages,
        outcomes: {
          leads: leads.length,
          won,
          lost,
          open,
          wonValueBrl: round(wonValue),
          lossReasons: [...reasons].map(([code, r]) => ({ code, label: r.label, count: r.count })).sort((a, b) => b.count - a.count),
        },
        bySource,
        truncated,
        notes: notesOut,
      },
    }
  }
}
