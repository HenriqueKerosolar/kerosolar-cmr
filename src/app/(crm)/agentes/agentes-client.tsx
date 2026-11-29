'use client'

import { useState, useTransition } from 'react'
import { cancelarExecucao, decidirAprovacao, painelAgentes, pedirEquipe, type PainelAgentes, type Resposta } from '@/app/actions/agentes'

type Task = { key: string; agentId?: string; status: string; error?: string | null; output?: { result?: unknown } | null }
type Run = { runId: string; objective: string; status: string; spentBrl?: number; createdAt?: string; tasks?: Task[]; billing?: { budgetBrl: number; costBrl: number | null } }
type Approval = { id: string; runId: string; summary?: string; effect?: string; action?: { type?: string; target?: string; params?: Record<string, unknown> }; actionHash: string; expiresAt?: string }

const ACAO: Record<string, string> = { 'crm.message.send': 'Mandar mensagem ao cliente', 'crm.lead.qualify': 'Mudar a etapa do lead' }
const ATIVO = new Set(['QUEUED', 'PLANNED', 'DRAFT', 'RUNNING', 'REVIEW', 'AWAITING_APPROVAL', 'BLOCKED'])
const brl = (n: number | null | undefined) => (n ?? 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

/**
 * Equipe de IA (Mind Agent Factory) para o atendimento da KeroSolar. A equipe LÊ os leads/conversas/perdas (sem dado pessoal),
 * deixa rascunhos e notas internas na linha do tempo do lead e PROPÕE ações; mudar etapa e mandar mensagem só acontecem
 * depois que um administrador aprova aqui (a ação roda em nome de quem aprovou, com as regras de envio de sempre).
 */
export function AgentesClient({ inicial }: { inicial: Resposta<PainelAgentes> }) {
  const [painel, setPainel] = useState(inicial)
  const [aviso, setAviso] = useState<string | null>(null)
  const [ocupado, start] = useTransition()
  const [objetivo, setObjetivo] = useState('')
  const [orcamento, setOrcamento] = useState('5')
  const [autonomia, setAutonomia] = useState<1 | 2>(1)

  const recarregar = () => start(async () => setPainel(await painelAgentes()))
  const rodar = (fn: () => Promise<Resposta<unknown>>, ok: string) =>
    start(async () => {
      const r = await fn()
      setAviso(r.ok ? ok : r.message)
      setPainel(await painelAgentes())
    })

  if (!painel.ok) {
    return (
      <div className="p-4 md:p-6 max-w-3xl space-y-4">
        <h1 className="text-xl font-bold">Equipe de IA</h1>
        <p className="text-sm rounded-lg border border-amber-300 bg-amber-50 dark:bg-amber-950/30 p-4">{painel.message}</p>
        <button disabled={ocupado} onClick={recarregar} className="px-4 py-2 rounded-lg border border-[--border] text-sm disabled:opacity-50">↻ Tentar de novo</button>
      </div>
    )
  }
  const { equipe, enabled } = painel.data
  const runs = painel.data.runs as Run[]
  const approvals = painel.data.approvals as Approval[]

  return (
    <div className="p-4 md:p-6 max-w-4xl space-y-5">
      <div>
        <h1 className="text-xl font-bold">Equipe de IA (atendimento)</h1>
        <p className="text-sm text-[--muted-foreground] mt-1">
          A equipe do Mind analisa os leads, conversas e perdas (sem nome, telefone ou e-mail), deixa rascunhos e notas internas na
          linha do tempo do lead e propõe ações. Mudar etapa e mandar mensagem ao cliente só acontecem quando você aprova abaixo.
          KeroSolar é empresa do grupo: o custo é só medido.
        </p>
      </div>
      {aviso && <p className="text-sm rounded-lg border border-[--border] p-3">{aviso}</p>}

      {approvals.length > 0 && (
        <section className="rounded-xl border border-orange-300 bg-white dark:bg-zinc-900 p-5 space-y-3">
          <h2 className="font-semibold">Aprovações pendentes ({approvals.length})</h2>
          {approvals.map((a) => (
            <div key={a.id} className="rounded-lg border border-[--border] p-3 space-y-2 text-sm">
              <p className="font-medium">{ACAO[a.action?.type ?? ''] ?? a.action?.type}</p>
              {a.summary && <p className="text-[--muted-foreground]">{a.summary}</p>}
              <p className="text-xs">Lead/conversa: <a className="underline font-mono" href={`/leads/${a.action?.target ?? ''}`}>{a.action?.target}</a></p>
              <pre className="text-xs whitespace-pre-wrap bg-zinc-50 dark:bg-zinc-800 rounded p-2">{JSON.stringify(a.action?.params ?? {}, null, 2)}</pre>
              <div className="flex gap-2">
                <button disabled={ocupado} onClick={() => rodar(() => decidirAprovacao({ approvalId: a.id, actionHash: a.actionHash, decisao: 'approve' }), 'Aprovado: a ação foi executada.')}
                  className="px-3 py-1.5 rounded-lg bg-green-600 text-white text-sm font-semibold disabled:opacity-50">Aprovar</button>
                <button disabled={ocupado} onClick={() => rodar(() => decidirAprovacao({ approvalId: a.id, actionHash: a.actionHash, decisao: 'reject' }), 'Recusado.')}
                  className="px-3 py-1.5 rounded-lg border border-[--border] text-sm disabled:opacity-50">Recusar</button>
              </div>
            </div>
          ))}
        </section>
      )}

      <section className="rounded-xl border border-[--border] bg-white dark:bg-zinc-900 p-5 space-y-3">
        <h2 className="font-semibold">Pedir a equipe</h2>
        {!enabled || !equipe ? (
          <p className="text-sm text-[--muted-foreground]">A equipe de atendimento ainda não está disponível no Mind para este CRM.</p>
        ) : (
          <>
            <p className="text-xs text-[--muted-foreground]">{equipe.agents.map((a) => a.id).join(' · ')} — orçamento mínimo {brl(equipe.minimumBudgetBrl)}</p>
            <textarea value={objetivo} onChange={(e) => setObjetivo(e.target.value)} rows={3} placeholder="Ex.: revisar os leads parados há mais de 7 dias e preparar o follow-up de cada um"
              className="w-full rounded-lg border border-[--border] p-2 text-sm bg-transparent" />
            <div className="flex gap-3 flex-wrap items-center text-sm">
              <label>Orçamento de IA (R$) <input type="number" min={0.5} step={0.5} value={orcamento} onChange={(e) => setOrcamento(e.target.value)} className="w-20 ml-1 rounded border border-[--border] p-1 bg-transparent" /></label>
              <label>Autonomia <select value={autonomia} onChange={(e) => setAutonomia(e.target.value === '2' ? 2 : 1)} className="ml-1 rounded border border-[--border] p-1 bg-transparent">
                <option value={1}>1 — só propõe</option>
                <option value={2}>2 — rascunhos sozinha, ações com aprovação</option>
              </select></label>
              <button disabled={ocupado || objetivo.trim().length < 10} onClick={() => rodar(() => pedirEquipe({ objetivo, orcamentoBrl: Number(orcamento), autonomia }), 'Pedido enviado ao Mind.')}
                className="px-4 py-2 rounded-lg bg-orange-600 text-white font-semibold disabled:opacity-50">{ocupado ? 'Aguarde…' : 'Pedir equipe'}</button>
            </div>
          </>
        )}
      </section>

      <section className="rounded-xl border border-[--border] bg-white dark:bg-zinc-900 p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="font-semibold">Execuções</h2>
          <button disabled={ocupado} onClick={recarregar} className="text-sm underline disabled:opacity-50">↻ Atualizar</button>
        </div>
        {runs.length === 0 && <p className="text-sm text-[--muted-foreground]">Nenhuma execução ainda.</p>}
        {runs.map((r) => (
          <details key={r.runId} className="rounded-lg border border-[--border] p-3 text-sm">
            <summary className="cursor-pointer">
              <b>{r.status}</b> — {r.objective.slice(0, 120)} <span className="text-[--muted-foreground]">({brl(r.billing?.costBrl ?? r.spentBrl)} de {brl(r.billing?.budgetBrl)})</span>
            </summary>
            <ul className="mt-2 space-y-2">
              {(r.tasks ?? []).map((t) => (
                <li key={t.key}>
                  <span className="font-mono text-xs">{t.agentId ?? t.key}</span> — {t.status}{t.error ? ` (${t.error})` : ''}
                  {t.output?.result !== undefined && <pre className="text-xs whitespace-pre-wrap bg-zinc-50 dark:bg-zinc-800 rounded p-2 mt-1 max-h-64 overflow-auto">{JSON.stringify(t.output.result, null, 2)}</pre>}
                </li>
              ))}
            </ul>
            {ATIVO.has(r.status) && (
              <button disabled={ocupado} onClick={() => { if (confirm('Cancelar esta execução?')) rodar(() => cancelarExecucao(r.runId), 'Execução cancelada.') }}
                className="mt-2 px-3 py-1.5 rounded-lg border border-red-300 text-red-700 text-sm disabled:opacity-50">Cancelar</button>
            )}
          </details>
        ))}
      </section>
    </div>
  )
}
