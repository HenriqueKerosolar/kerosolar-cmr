'use server'

// Janela da equipe de IA do Mind (pedido K1, 29/11/2026): só ADMINISTRADOR pede a equipe, vê o andamento, decide as
// aprovações (mudar etapa, mandar mensagem) e cancela. A ação aprovada roda em nome de quem aprovou.
import { randomUUID } from 'node:crypto'
import { verifyAdmin } from '@/lib/dal'
import { getJanelaAgentes } from '@/lib/nervo/fromEnv'
import type { TeamView } from '@/lib/agentes/janela'

export type Resposta<T> = { ok: true; data: T } | { ok: false; message: string }

const DESLIGADO = { ok: false as const, message: 'O Nervo não está ligado neste CRM (sem conexão com o Mind). Veja Insta/Face → Conexão com o Mind.' }
const falha = (e: unknown) => ({ ok: false as const, message: e instanceof Error && /agent_(runs|approvals)/.test(e.message) ? 'As tabelas da equipe de IA ainda não foram criadas neste banco (scripts/migrar-agentes-mind.mjs).' : 'Erro inesperado; tente de novo.' })
const plain = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T

export type PainelAgentes = { enabled: boolean; equipe: TeamView | null; runs: unknown[]; approvals: unknown[] }

export async function painelAgentes(): Promise<Resposta<PainelAgentes>> {
  await verifyAdmin()
  const janela = getJanelaAgentes()
  if (!janela) return DESLIGADO
  try {
    const [teams, list] = await Promise.all([janela.teams(), janela.list()])
    if (!teams.ok) return { ok: false, message: teams.message }
    if (!list.ok) return { ok: false, message: list.message }
    return { ok: true, data: plain({ enabled: teams.data.enabled, equipe: teams.data.teams[0] ?? null, runs: list.data.runs, approvals: list.data.approvals }) }
  } catch (e) {
    return falha(e)
  }
}

export async function pedirEquipe(input: { objetivo: string; orcamentoBrl: number; autonomia: 1 | 2; chave?: string }): Promise<Resposta<{ runId: string; duplicate: boolean }>> {
  const s = await verifyAdmin()
  const janela = getJanelaAgentes()
  if (!janela) return DESLIGADO
  const objetivo = String(input.objetivo ?? '').trim()
  const orcamento = Number(input.orcamentoBrl)
  if (objetivo.length < 10) return { ok: false, message: 'Descreva o objetivo (pelo menos 10 caracteres).' }
  if (!Number.isFinite(orcamento) || orcamento <= 0 || orcamento > 100) return { ok: false, message: 'Orçamento de IA inválido (entre R$ 0,01 e R$ 100).' }
  const chave = typeof input.chave === 'string' && /^[A-Za-z0-9_.:-]{8,120}$/.test(input.chave) ? input.chave : `ks-${randomUUID()}`
  try {
    const r = await janela.request({ objective: objetivo, autonomy: input.autonomia === 2 ? 2 : 1, budgetBrl: orcamento, idempotencyKey: chave, actor: s.userId })
    return r.ok ? r : { ok: false, message: r.message }
  } catch (e) {
    return falha(e)
  }
}

export async function decidirAprovacao(input: { approvalId: string; actionHash: string; decisao: 'approve' | 'reject'; nota?: string }): Promise<Resposta<unknown>> {
  const s = await verifyAdmin()
  const janela = getJanelaAgentes()
  if (!janela) return DESLIGADO
  try {
    const r = await janela.decide({ approvalId: String(input.approvalId), actionHash: String(input.actionHash), decision: input.decisao === 'approve' ? 'approve' : 'reject', actor: s.userId, ...(input.nota ? { note: String(input.nota) } : {}) })
    return r.ok ? { ok: true, data: plain(r.data) } : { ok: false, message: r.message }
  } catch (e) {
    return falha(e)
  }
}

export async function cancelarExecucao(runId: string, motivo?: string): Promise<Resposta<unknown>> {
  await verifyAdmin()
  const janela = getJanelaAgentes()
  if (!janela) return DESLIGADO
  try {
    const r = await janela.cancel({ runId: String(runId), ...(motivo ? { reason: String(motivo) } : {}) })
    return r.ok ? { ok: true, data: plain(r.data) } : { ok: false, message: r.message }
  } catch (e) {
    return falha(e)
  }
}
