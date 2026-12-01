'use client'
import { useState } from 'react'

export function SincronizarMeta({ ligado }: { ligado: boolean }) {
  const [rodando, setRodando] = useState(false)
  return (
    <button type="button" disabled={!ligado || rodando}
      title={ligado ? 'Manda todos os leads agora para os públicos da Meta' : 'Falta o META_ADS_TOKEN no Railway'}
      onClick={async () => {
        setRodando(true)
        try {
          const r = await fetch('/api/relatorios/publico', { method: 'POST' })
          const j = await r.json().catch(() => ({})) as { bons?: number; ruins?: number; status?: string; error?: string }
          alert(r.ok && j.status === 'ok' ? `Públicos da Meta atualizados: ${j.bons} leads bons e ${j.ruins} ruins.` : `Não consegui: ${j.error ?? j.status ?? r.status}`)
        } finally { setRodando(false) }
      }}
      className="rounded-md border border-[--border] px-4 py-2 text-sm disabled:opacity-50">
      {rodando ? 'Atualizando…' : '🔄 Atualizar públicos da Meta agora'}
    </button>
  )
}
