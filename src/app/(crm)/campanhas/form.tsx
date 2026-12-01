'use client'
import { useState } from 'react'
import { useRouter } from 'next/navigation'

type Item = { ordem: number; texto: string; midia?: { tipo: 'image' | 'video'; url: string } }
type Pedido = { requestId: string; kind: 'propaganda' | 'sequencia'; formato: string; briefing: string; status: string; criadoEm: string; erro?: string; itens?: Item[]; agendados?: number }

const ROTULO: Record<string, string> = { aguardando: '⏳ o Marketing está criando', pronto: '🟢 pronto para aprovar', erro: '❌ erro', aprovado: '✅ aprovado', disparado: '📣 disparado' }

export function CampanhaForm({ pedidos, pendentes }: { pedidos: Pedido[]; pendentes: number }) {
  const [tema, setTema] = useState('')
  const [kind, setKind] = useState<'propaganda' | 'sequencia'>('propaganda')
  const [formato, setFormato] = useState<'texto' | 'imagem' | 'video'>('texto')
  const [rodando, setRodando] = useState(false)
  const router = useRouter()
  const enviar = async (corpo: object, confirmar?: string) => {
    if (confirmar && !confirm(confirmar)) return
    setRodando(true)
    try {
      const r = await fetch('/api/campanha', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) })
      const j = await r.json().catch(() => ({})) as { info?: string; error?: string }
      alert(j.info ?? j.error ?? `Erro ${r.status}`)
      if (r.ok) setTema('')
      router.refresh()
    } catch { alert('Não consegui. Recarregue a página (F5) e tente de novo.') } finally { setRodando(false) }
  }
  return (
    <div className="space-y-5">
      <div className="space-y-2 rounded-lg border border-[--border] p-4">
        <p className="text-sm font-medium">1. Peça ao Marketing</p>
        <div className="flex flex-wrap gap-2 text-sm">
          <select value={kind} onChange={(e) => setKind(e.target.value as 'propaganda' | 'sequencia')} className="rounded border border-[--border] px-2 py-1">
            <option value="propaganda">Propaganda (1 peça, para todos)</option>
            <option value="sequencia">Sequência de Leads adquiridos (3 mensagens, 1 por mês)</option>
          </select>
          <select value={formato} onChange={(e) => setFormato(e.target.value as 'texto' | 'imagem' | 'video')} className="rounded border border-[--border] px-2 py-1">
            <option value="texto">Só texto</option><option value="imagem">Texto + imagem</option><option value="video">Texto + vídeo</option>
          </select>
        </div>
        <textarea value={tema} onChange={(e) => setTema(e.target.value)} rows={3} maxLength={2000}
          placeholder="O tema. Ex.: condição de dezembro — instalação em até 30 dias e 1ª parcela só em 120 dias; chamar quem pediu orçamento e sumiu."
          className="w-full rounded-md border border-[--border] p-2 text-sm" />
        <button type="button" disabled={rodando || tema.trim().length < 5} onClick={() => enviar({ acao: 'pedir', kind, formato, tema })}
          className="rounded-md bg-[--primary] px-4 py-2 text-sm text-white disabled:opacity-50">✉️ Pedir ao Marketing</button>
      </div>

      <div className="space-y-3">
        <p className="text-sm font-medium">2. Pedidos e aprovação</p>
        {pedidos.length === 0 && <p className="text-sm text-[--muted-foreground]">Nenhum pedido ainda.</p>}
        {pedidos.map((p) => (
          <div key={p.requestId} className="rounded-lg border border-[--border] p-3 space-y-2 text-sm">
            <div className="flex flex-wrap justify-between gap-2">
              <span className="font-medium">{p.kind === 'sequencia' ? 'Sequência (3 meses)' : 'Propaganda'} · {p.formato}</span>
              <span className="text-xs">{ROTULO[p.status] ?? p.status}{p.agendados ? ` · ${p.agendados} na fila` : ''}</span>
            </div>
            <p className="text-xs text-[--muted-foreground]">Tema: {p.briefing}</p>
            {p.erro && <p className="text-xs text-red-700">{p.erro}</p>}
            {p.itens?.map((it) => (
              <div key={it.ordem} className="rounded bg-zinc-50 p-2 text-zinc-800">
                {p.kind === 'sequencia' && <p className="text-xs font-medium">{it.ordem}º mês</p>}
                {it.midia?.tipo === 'image' && <img src={it.midia.url} alt="" className="mb-1 max-h-48 rounded" />}
                {it.midia?.tipo === 'video' && <video src={it.midia.url} controls className="mb-1 max-h-48 rounded" />}
                <p className="text-xs">Olá [nome]! Aqui é da KeroSolar ☀️ — {it.texto} — Para não receber mais mensagens, responda PARAR.</p>
              </div>
            ))}
            {p.status === 'pronto' && (
              <button type="button" disabled={rodando}
                onClick={() => enviar({ acao: 'aprovar', requestId: p.requestId }, p.kind === 'sequencia'
                  ? 'Aprovar a sequência? Ela passa a valer para quem entrar em Leads adquiridos (1 por mês, 3 no total).'
                  : 'Aprovar e disparar para todos com WhatsApp? Sai aos poucos, até 50 por dia, com pausas.')}
                className="rounded-md bg-[--primary] px-3 py-1.5 text-xs text-white disabled:opacity-50">
                {p.kind === 'sequencia' ? '✅ Aprovar sequência' : '📣 Aprovar e disparar'}
              </button>
            )}
          </div>
        ))}
      </div>
      {pendentes > 0 && (
        <button type="button" disabled={rodando} onClick={() => enviar({ acao: 'cancelar' }, 'Cancelar os envios de propaganda que ainda não saíram?')}
          className="rounded-md border border-red-300 px-4 py-2 text-sm text-red-700">⏹️ Cancelar envios pendentes</button>
      )}
    </div>
  )
}
