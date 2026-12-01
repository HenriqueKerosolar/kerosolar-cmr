import { verifySession } from '@/lib/dal'
import { carregarPublico } from '@/lib/crm/publico'
import { SincronizarMeta } from './sincronizar'

export const dynamic = 'force-dynamic'

/** 🎯 Público para o marketing: quem é bom (orçamento, conta, financiamento, fechou) e quem é ruim (excluir). */
export default async function PublicoPage() {
  const s = await verifySession()
  const linhas = await carregarPublico()
  const n = (f: (l: (typeof linhas)[number]) => boolean) => linhas.filter(f).length
  const cards: Array<[string, number, string]> = [
    ['Recebeu orçamento', n((l) => l.recebeuOrcamento), 'bg-zinc-100'],
    ['Mandou a conta', n((l) => l.mandouConta), 'bg-amber-50'],
    ['Pediu financiamento', n((l) => l.pediuFinanciamento), 'bg-sky-50'],
    ['Fechou', n((l) => l.fechou), 'bg-emerald-50'],
    ['Voltou da repescagem', n((l) => !!l.voltouDaRepescagem), 'bg-violet-50'],
    ['Público ruim (excluir)', n((l) => l.tipo === 'ruim'), 'bg-red-50'],
  ]
  const metaLigado = !!process.env.META_ADS_TOKEN && !!process.env.META_AD_ACCOUNT_ID
  return (
    <div className="p-6 max-w-4xl space-y-6">
      <div>
        <h1 className="text-xl font-semibold">🎯 Público para o marketing</h1>
        <p className="text-sm text-[--muted-foreground]">
          Calculado agora, com todos os {linhas.length} leads do CRM. <b>Bons</b>: receberam orçamento, mandaram a conta,
          pediram financiamento, fecharam ou voltaram da repescagem. <b>Ruins</b>: só entraram, não responderam e nunca receberam orçamento.
        </p>
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
        {cards.map(([t, v, c]) => (
          <div key={t} className={`rounded-lg border border-[--border] p-4 ${c}`}>
            <p className="text-xs text-zinc-600">{t}</p>
            <p className="text-2xl font-semibold text-zinc-900">{v}</p>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap gap-3 items-center">
        <a href="/api/relatorios/publico" className="rounded-md bg-[--primary] px-4 py-2 text-sm text-white">📥 Baixar planilha (Excel)</a>
        <a href="/api/relatorios/publico?meta=bons" className="rounded-md border border-[--border] px-4 py-2 text-sm">📤 Lista para a Meta: leads bons</a>
        <a href="/api/relatorios/publico?meta=ruins" className="rounded-md border border-[--border] px-4 py-2 text-sm">📤 Lista para a Meta: público ruim</a>
        {s.role === 'admin' && <SincronizarMeta ligado={metaLigado} />}
      </div>
      <div className="rounded-lg border border-[--border] p-4 text-sm space-y-1">
        <p className="font-medium">Públicos na Meta (atualizam sozinhos a cada mudança de etapa)</p>
        <p>• <b>CRM - Leads bons</b>: use como base para um <b>público semelhante</b> (lookalike) nos anúncios.</p>
        <p>• <b>CRM - Excluir dos anúncios</b>: spam e público ruim — marque em <b>Público → Excluir</b> em cada conjunto de anúncios.</p>
        {!metaLigado && <p className="text-amber-700">⚠️ Ainda desligado: falta o <code>META_ADS_TOKEN</code> no Railway.</p>}
      </div>
    </div>
  )
}
