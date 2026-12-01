'use client'
import { useState } from 'react'
import { useRouter } from 'next/navigation'

export function CampanhaForm({ textoAtual, template, pendentes }: { textoAtual: string; template: string; pendentes: number }) {
  const [texto, setTexto] = useState(textoAtual)
  const [rodando, setRodando] = useState(false)
  const router = useRouter()
  const acao = async (acao: string, confirmar?: string) => {
    if (confirmar && !confirm(confirmar)) return
    setRodando(true)
    try {
      const r = await fetch('/api/campanha', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ acao, texto }) })
      const j = await r.json().catch(() => ({})) as { info?: string; error?: string }
      alert(j.info ?? j.error ?? `Erro ${r.status}`)
      router.refresh()
    } catch { alert('Não consegui. Recarregue a página (F5) e tente de novo.') } finally { setRodando(false) }
  }
  const aprovado = template === 'APPROVED'
  return (
    <div className="space-y-3">
      {!aprovado && template !== 'PENDING' && (
        <button type="button" disabled={rodando} onClick={() => acao('criar-template')}
          className="rounded-md border border-[--border] px-4 py-2 text-sm">📨 Criar o template e mandar para aprovação da Meta</button>
      )}
      <label className="block text-sm font-medium">Propaganda (o texto do meio da mensagem)</label>
      <textarea value={texto} onChange={(e) => setTexto(e.target.value)} rows={5} maxLength={900}
        placeholder="Ex.: Em dezembro estamos com condição especial: instalação em até 30 dias e 1ª parcela só em 120 dias. Quer que eu refaça o seu orçamento com os valores de hoje?"
        className="w-full rounded-md border border-[--border] p-2 text-sm" />
      <p className="text-xs text-[--muted-foreground]">{texto.length}/900 · a Meta não aceita quebra de linha dentro da propaganda: ela vira espaço.</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={rodando || !aprovado || pendentes > 0 || texto.trim().length < 10}
          onClick={() => acao('disparar', 'Disparar a propaganda para os leads deste ciclo? Ela sai aos poucos (até 50 por dia), com pausas.')}
          className="rounded-md bg-[--primary] px-4 py-2 text-sm text-white disabled:opacity-50">📣 Disparar campanha</button>
        <button type="button" disabled={rodando || pendentes > 0} onClick={() => acao('novo-ciclo', 'Começar um NOVO ciclo? Todos os leads elegíveis poderão receber de novo.')}
          className="rounded-md border border-[--border] px-4 py-2 text-sm disabled:opacity-50">🔄 Começar novo ciclo</button>
        {pendentes > 0 && (
          <button type="button" disabled={rodando} onClick={() => acao('cancelar', 'Cancelar os envios que ainda não saíram?')}
            className="rounded-md border border-red-300 px-4 py-2 text-sm text-red-700">⏹️ Cancelar envios pendentes</button>
        )}
      </div>
      {!aprovado && <p className="text-xs text-amber-700">O botão de disparar libera quando a Meta aprovar o template.</p>}
    </div>
  )
}
