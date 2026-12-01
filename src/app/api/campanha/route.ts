import { NextResponse } from 'next/server'
import { getSessionSafe } from '@/lib/dal'

// 📣 Campanhas (campanha.ts) — só administrador. Ações: pedir | aprovar | cancelar
export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function POST(req: Request) {
  const s = await getSessionSafe()
  if (!s?.userId) return NextResponse.json({ error: 'Não autenticado.' }, { status: 401 })
  if (s.role !== 'admin') return NextResponse.json({ error: 'Só administrador.' }, { status: 403 })
  const body = (await req.json().catch(() => ({}))) as { acao?: string; kind?: string; formato?: string; tema?: string; requestId?: string }
  const c = await import('@/lib/crm/campanha')
  try {
    if (body.acao === 'pedir') {
      const kind = body.kind === 'sequencia' ? 'sequencia' : 'propaganda'
      const formato = body.formato === 'imagem' || body.formato === 'video' ? body.formato : 'texto'
      await c.pedirAoMarketing(kind, formato, body.tema ?? '')
      return NextResponse.json({ ok: true, info: `Pedido enviado ao Marketing. Quando ficar pronto aparece aqui (e chega um aviso no celular) para você aprovar.` })
    }
    if (body.acao === 'aprovar' && body.requestId) return NextResponse.json({ ok: true, info: await c.aprovarPedido(body.requestId) })
    if (body.acao === 'cancelar') return NextResponse.json({ ok: true, info: `${await c.cancelarCampanha()} envios pendentes cancelados.` })
    return NextResponse.json({ error: 'Ação inválida.' }, { status: 400 })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Erro.' }, { status: 400 })
  }
}
