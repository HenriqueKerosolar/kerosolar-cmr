'use client'
// 🔆 Site da Belenus dentro do CRM (dono, 12/12/2026). Quem usa e faz o login é a PESSOA; o robô não lê nem usa esta sessão.
// Fica no layout: depois de aberta uma vez, continua carregada (só escondida) ao trocar de página, sem perder o kit em montagem.
import { usePathname } from 'next/navigation'
import { useState } from 'react'

const SITE = 'https://belenus.com.br/'

export function BelenusTela() {
  const naTela = usePathname() === '/belenus'
  const [aberta, setAberta] = useState(naTela)
  const [recarga, setRecarga] = useState(0)
  if (naTela && !aberta) setAberta(true)
  if (!aberta) return null
  return (
    <div className={naTela ? 'flex-1 min-w-0 flex flex-col' : 'hidden'}>
      <div className="flex items-center gap-3 px-4 py-2 border-b border-[--border] text-sm">
        <span className="font-semibold">🔆 Belenus</span>
        <span className="hidden md:block text-[--muted-foreground]">Entre com a sua conta aqui; a tela continua aberta enquanto você usa o CRM.</span>
        <button type="button" onClick={() => setRecarga((n) => n + 1)} className="ml-auto px-3 py-1 rounded-lg border border-[--border] hover:bg-[--accent]">Recarregar</button>
        <a href={SITE} target="_blank" rel="noreferrer" className="px-3 py-1 rounded-lg border border-[--border] hover:bg-[--accent]">Abrir em outra aba</a>
      </div>
      <iframe key={recarga} src={SITE} title="Belenus" className="flex-1 w-full border-0 bg-white" allow="clipboard-write" referrerPolicy="no-referrer" />
    </div>
  )
}
