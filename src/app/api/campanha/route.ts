import { NextResponse } from 'next/server'
import { getSessionSafe } from '@/lib/dal'

// 📣 Campanha para Leads adquiridos (campanha.ts) — só administrador. Ações: criar-template | disparar | novo-ciclo | cancelar
export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function POST(req: Request) {
  const s = await getSessionSafe()
  if (!s?.userId) return NextResponse.json({ error: 'Não autenticado.' }, { status: 401 })
  if (s.role !== 'admin') return NextResponse.json({ error: 'Só administrador.' }, { status: 403 })
  const body = (await req.json().catch(() => ({}))) as { acao?: string; texto?: string }
  const c = await import('@/lib/crm/campanha')
  try {
    if (body.acao === 'criar-template') return NextResponse.json({ ok: true, info: `Template enviado para a Meta (status: ${await c.criarTemplateCampanha()}). A aprovação leva de minutos a 24 h.` })
    if (body.acao === 'disparar') {
      const r = await c.dispararCampanha(body.texto ?? '')
      const f = (d: Date | null) => d ? d.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—'
      return NextResponse.json({ ok: true, info: `${r.agendados} mensagens agendadas (até ${c.LIMITE_DIA} por dia, com pausas). Primeira: ${f(r.primeiro)} · última: ${f(r.ultimo)}.` })
    }
    if (body.acao === 'novo-ciclo') return NextResponse.json({ ok: true, info: `Ciclo ${await c.novoCiclo()} começou: todos os leads elegíveis podem receber de novo.` })
    if (body.acao === 'cancelar') return NextResponse.json({ ok: true, info: `${await c.cancelarCampanha()} envios pendentes cancelados.` })
    return NextResponse.json({ error: 'Ação inválida.' }, { status: 400 })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Erro.' }, { status: 400 })
  }
}
