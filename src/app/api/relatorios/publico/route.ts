import { NextResponse } from 'next/server'
import { getSessionSafe } from '@/lib/dal'

// 📥 Planilha do público para o marketing, gerada na hora com os dados atuais do CRM (dono, 01/12/2026).
export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function GET() {
  const s = await getSessionSafe()
  if (!s?.userId) return NextResponse.json({ error: 'Não autenticado.' }, { status: 401 })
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
