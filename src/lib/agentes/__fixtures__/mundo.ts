// Mundo de teste da equipe de IA: Postgres REAL em memória (PGlite) com o esquema do CRM (fixture gerada do Prisma) + a
// migração de verdade (scripts/agentes-mind.sql), e dados de atendimento com dado pessoal de propósito.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { PGlite } from '@electric-sql/pglite'
import type { PgQuery } from '@lib/nervo'

const AQUI = path.dirname(fileURLToPath(import.meta.url))

export const AGORA = Date.UTC(2026, 10, 29, 15, 0, 0)
const MIN = 60_000
const DIA = 86_400_000
const ts = (ms: number) => new Date(ms).toISOString().replace('T', ' ').replace('Z', '')

export const MIGRACAO_SQL = readFileSync(path.resolve(AQUI, '../../../../scripts/agentes-mind.sql'), 'utf8')

export interface Mundo {
  db: PGlite
  query: PgQuery
  ids: { conv1: string; lead1: string; leadSemConversa: string; leadPerdido: string; leadBloqueado: string; convBloqueada: string; leadSoHumano: string; convSoHumano: string; convFria: string; leadFrio: string }
}

export async function criarMundo(): Promise<Mundo> {
  const db = new PGlite()
  await db.exec(readFileSync(path.resolve(AQUI, 'crm-schema.sql'), 'utf8'))
  await db.exec(MIGRACAO_SQL)
  const query: PgQuery = async (sql, params = []) => {
    const r = await db.query(sql, params as unknown[])
    return { rows: r.rows as Record<string, unknown>[] }
  }
  const q = (sql: string, params: unknown[] = []) => db.query(sql, params)

  // equipe: administradora ativa, atendente, administrador desativado
  await q(`INSERT INTO users (id, name, email, "passwordHash", role, "isActive", "updatedAt") VALUES
    ('u-ana', 'Ana Admin', 'ana@kerosolar.test', 'x', 'admin', true, now()),
    ('u-beto', 'Beto Atendente', 'beto@kerosolar.test', 'x', 'agent', true, now()),
    ('u-caio', 'Caio Antigo', 'caio@kerosolar.test', 'x', 'admin', false, now())`)
  await q(`INSERT INTO pipelines (id, name, "updatedAt") VALUES ('p1', 'Vendas', now())`)
  await q(`INSERT INTO stages (id, "pipelineId", name, "sortOrder", "isWon", "isLost", "funnelLevel") VALUES
    ('st-chegada', 'p1', 'Chegada', 0, false, false, 'top'),
    ('st-qual', 'p1', 'Qualificando', 1, false, false, 'middle'),
    ('st-prop', 'p1', 'Proposta', 2, false, false, 'bottom'),
    ('st-ganho', 'p1', 'Ganho', 3, true, false, NULL),
    ('st-perdido', 'p1', 'Perdido', 4, false, true, NULL)`)

  const contato = (id: string, name: string, phone: string, email: string | null = null) =>
    q(`INSERT INTO contacts (id, name, phone, email, "whatsappId", "updatedAt") VALUES ($1, $2, $3, $4, $5, now())`, [id, name, phone, email, phone])
  await contato('c1', 'João Batista', '5511988887777', 'joao@exemplo.com')
  await contato('c2', 'Maria Sem Conversa', '11966660011', 'maria@exemplo.com')
  await contato('c3', 'Pedro Perdido', '11955554444')
  await contato('c4', 'Bruna Bloqueada', '11944443333')
  await contato('c5', 'Hugo Humano', '11933332222')
  await contato('c6', 'Fabio Frio', '11922221111')

  const lead = (id: string, contactId: string, stageId: string, status: string, extra: { humanOnly?: boolean; lossReason?: string; createdAgo?: number; lastAgo?: number } = {}) =>
    q(
      `INSERT INTO leads (id, title, "pipelineId", "stageId", "contactId", status, "lossReason", "humanOnly", "createdAt", "updatedAt", "lastMessageAt", "closedAt")
       VALUES ($1, $2, 'p1', $3, $4, $5::"LeadStatus", $6, $7, $8::timestamp, $8::timestamp, $9::timestamp, $10::timestamp)`,
      [id, `Lead de ${contactId}`, stageId, contactId, status, extra.lossReason ?? null, extra.humanOnly ?? false, ts(AGORA - (extra.createdAgo ?? 3 * DIA)), ts(AGORA - (extra.lastAgo ?? 1 * DIA)), status === 'open' ? null : ts(AGORA - 2 * DIA)],
    )
  await lead('lead-1', 'c1', 'st-chegada', 'open', { createdAgo: 10 * DIA, lastAgo: 2 * 60 * MIN })
  await lead('lead-sc', 'c2', 'st-chegada', 'open', { createdAgo: 5 * DIA, lastAgo: 5 * DIA })
  await lead('lead-perdido', 'c3', 'st-perdido', 'lost', { lossReason: 'Preço alto, retornar no 11 98888-1234' })
  await lead('lead-bloq', 'c4', 'st-qual', 'open')
  await lead('lead-humano', 'c5', 'st-qual', 'open', { humanOnly: true })
  await lead('lead-frio', 'c6', 'st-prop', 'open')

  const conversa = (id: string, contactId: string, leadId: string, lastAgo: number) =>
    q(`INSERT INTO conversations (id, channel, "contactId", "leadId", "lastMessageAt", "createdAt", "updatedAt") VALUES ($1, 'whatsapp', $2, $3, $4::timestamp, $5::timestamp, now())`, [id, contactId, leadId, ts(AGORA - lastAgo), ts(AGORA - 3 * DIA)])
  const msg = (id: string, conv: string, direction: 'inbound' | 'outbound', sender: string, content: string, ago: number) =>
    q(`INSERT INTO messages (id, "conversationId", direction, "senderType", content, "createdAt") VALUES ($1, $2, $3::"MessageDirection", $4::"MessageSender", $5, $6::timestamp)`, [id, conv, direction, sender, content, ts(AGORA - ago)])

  await conversa('conv-1', 'c1', 'lead-1', 30 * MIN)
  await msg('m1', 'conv-1', 'outbound', 'ai', 'Olá João! Sou a Sol da KeroSolar.', 3 * 60 * MIN)
  await msg('m2', 'conv-1', 'inbound', 'contact', 'Oi, aqui é o João Batista, meu e-mail é joao@exemplo.com, CPF 123.456.789-09, me liga no 11 98888-7777', 2 * 60 * MIN)
  await msg('m3', 'conv-1', 'outbound', 'human', 'Claro João, já te ligo.', 100 * MIN)
  await msg('m4', 'conv-1', 'inbound', 'contact', 'Quero 10 placas, minha conta é R$ 450', 30 * MIN)

  await conversa('conv-bloq', 'c4', 'lead-bloq', 60 * MIN)
  await msg('mb1', 'conv-bloq', 'inbound', 'contact', 'PARAR', 60 * MIN)
  await q(`INSERT INTO number_rules (id, phone, kind, reason) VALUES ('nr1', '5511944443333', 'no_send', 'Cliente pediu opt-out via palavra-chave PARAR.')`)

  await conversa('conv-humano', 'c5', 'lead-humano', 60 * MIN)
  await msg('mh1', 'conv-humano', 'inbound', 'contact', 'Quero falar com uma pessoa', 60 * MIN)

  // conversa "fria": última mensagem do cliente há 2 dias (fora da janela de 24 h)
  await conversa('conv-fria', 'c6', 'lead-frio', 2 * DIA)
  await msg('mf1', 'conv-fria', 'inbound', 'contact', 'Vou pensar', 2 * DIA)

  // trilha do lead perdido: Chegada → Proposta → Perdido
  await q(`INSERT INTO notes (id, "leadId", type, content, "createdAt") VALUES
    ('n1', 'lead-perdido', 'stage_change', 'Movido para "Proposta".', $1::timestamp),
    ('n2', 'lead-perdido', 'stage_change', 'Movido para "Perdido".', $2::timestamp)`, [ts(AGORA - 4 * DIA), ts(AGORA - 2 * DIA)])

  return {
    db,
    query,
    ids: { conv1: 'conv-1', lead1: 'lead-1', leadSemConversa: 'lead-sc', leadPerdido: 'lead-perdido', leadBloqueado: 'lead-bloq', convBloqueada: 'conv-bloq', leadSoHumano: 'lead-humano', convSoHumano: 'conv-humano', convFria: 'conv-fria', leadFrio: 'lead-frio' },
  }
}

/** Pedido feito pela janela do CRM (o que libera as ferramentas para aquela execução). */
export async function registrarPedido(query: PgQuery, runId: string | null, over: { status?: string; createdAt?: number; key?: string } = {}) {
  await query(
    `INSERT INTO agent_runs (id, idempotency_key, run_id, team, objective, autonomy, budget_cents, status, created_by, created_at, updated_at)
     VALUES ($1, $2, $3, 'avendo.atendimento', 'Revisar os leads parados', 2, 500, $4, 'u-ana', $5, $5)`,
    [`id-${over.key ?? runId}`, over.key ?? `pedido-${runId}`, runId, over.status ?? 'queued', over.createdAt ?? AGORA],
  )
}
