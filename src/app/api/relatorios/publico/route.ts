import { NextResponse } from 'next/server'
import { getSessionSafe } from '@/lib/dal'

// 📥 Planilha do público para o marketing, gerada na hora com os dados atuais do CRM (dono, 01/12/2026).
export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function GET(req: Request) {
  const s = await getSessionSafe()
  if (!s?.userId) return NextResponse.json({ error: 'Não autenticado.' }, { status: 401 })
  // 📤 ?meta=bons | ?meta=ruins → lista no formato de "Lista de clientes" da Meta (CSV: phone,fn,email), para subir
  //    à mão no Gerenciador de Anúncios quando não há META_ADS_TOKEN (dono, 01/12/2026).
  const meta = new URL(req.url).searchParams.get('meta')
  if (meta === 'bons' || meta === 'ruins') {
    const { carregarPublico } = await import('@/lib/crm/publico')
    const linhas = (await carregarPublico()).filter((l) => l.tipo === (meta === 'bons' ? 'bom' : 'ruim'))
    const csvCampo = (v: string) => `"${v.replace(/"/g, '""')}"`
    const corpo = ['phone,fn,email', ...linhas.map((l) => {
      let t = l.telefone.replace(/\D/g, '')
      if (t.length === 10 || t.length === 11) t = `55${t}`
      const primeiro = (l.nome.split(/\s+/)[0] ?? '').replace(/[^\p{L}]/gu, '').toLowerCase()
      return [t, primeiro, l.email.toLowerCase()].map(csvCampo).join(',')
    }).filter((linha) => !linha.startsWith('""'))].join('\n')
    return new NextResponse(corpo, {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="Meta-${meta === 'bons' ? 'Leads-bons' : 'Publico-ruim-excluir'}.csv"`,
        'Cache-Control': 'no-store',
      },
    })
  }
  const { gerarPlanilhaPublico } = await import('@/lib/crm/publico')
  const buf = await gerarPlanilhaPublico()
  const dia = new Date().toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' }).split('/').reverse().join('-')
  return new NextResponse(new Uint8Array(buf), {
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="Publico-KeroSolar-${dia}.xlsx"`,
      'Cache-Control': 'no-store',
    },
  })
}

// 🔄 Sincroniza os públicos da Meta agora (todos os leads) — só administrador.
export async function POST() {
  const s = await getSessionSafe()
  if (!s?.userId) return NextResponse.json({ error: 'Não autenticado.' }, { status: 401 })
  if (s.role !== 'admin') return NextResponse.json({ error: 'Só administrador.' }, { status: 403 })
  const { sincronizarPublicoMeta } = await import('@/lib/crm/publico')
  return NextResponse.json(await sincronizarPublicoMeta())
}
