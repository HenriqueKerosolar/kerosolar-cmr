import { verifySession } from '@/lib/dal'
import { statusCampanha, LIMITE_DIA, TEMPLATES } from '@/lib/crm/campanha'
import { CampanhaForm } from './form'

export const dynamic = 'force-dynamic'

/** 📣 Campanhas: você dá o tema → o Marketing cria (texto, imagem ou vídeo) → você aprova → o CRM envia com pausas. */
export default async function CampanhasPage() {
  const s = await verifySession()
  const st = await statusCampanha()
  const nomeStatus: Record<string, string> = { APPROVED: '✅ aprovado', PENDING: '⏳ em análise na Meta', REJECTED: '❌ recusado', NAO_ENVIADO: 'não enviado', PAUSED: '⏸️ pausado' }
  const tpl = (f: keyof typeof TEMPLATES) => {
    const t = st.templates.find((x) => x.name === TEMPLATES[f])
    return t ? (nomeStatus[t.metaStatus ?? ''] ?? t.metaStatus) : 'criado na 1ª aprovação'
  }
  return (
    <div className="p-6 max-w-3xl space-y-5">
      <div>
        <h1 className="text-xl font-semibold">📣 Campanhas</h1>
        <p className="text-sm text-[--muted-foreground]">
          Você dá o <b>tema</b>, o <b>Marketing cria</b> (texto, imagem ou vídeo), você <b>aprova</b> e o CRM envia.
          Propaganda vai para <b>todos com WhatsApp</b> (menos &quot;não enviar&quot;, PARAR e Profissionais), cada um recebe uma vez.
          Envio com pausas de 30 a 90 s, em ordem sorteada, horário comercial, no máximo <b>{LIMITE_DIA} por dia</b> (somando a sequência).
        </p>
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
        <div className="rounded-lg border border-[--border] p-3"><p className="text-xs text-[--muted-foreground]">Enviados hoje</p><p className="text-xl font-semibold">{st.hoje}/{LIMITE_DIA}</p></div>
        <div className="rounded-lg border border-[--border] p-3"><p className="text-xs text-[--muted-foreground]">Propaganda na fila</p><p className="text-xl font-semibold">{st.pendentes}</p></div>
        <div className="rounded-lg border border-[--border] p-3"><p className="text-xs text-[--muted-foreground]">Sequência agendada</p><p className="text-xl font-semibold">{st.pendSeq}</p></div>
        <div className="rounded-lg border border-[--border] p-3"><p className="text-xs text-[--muted-foreground]">Sequência de Leads adquiridos</p><p className="text-sm font-semibold">{st.sequenciaAtiva ? '✅ ativa (3 meses)' : '— ainda não aprovada'}</p></div>
      </div>
      <p className="text-xs text-[--muted-foreground]">Templates na Meta — só texto: {tpl('texto')} · com imagem: {tpl('imagem')} · com vídeo: {tpl('video')}</p>
      {s.role === 'admin'
        ? <CampanhaForm pedidos={JSON.parse(JSON.stringify(st.pedidos))} pendentes={st.pendentes} />
        : <p className="text-sm text-[--muted-foreground]">Só o administrador pede e dispara campanhas.</p>}
    </div>
  )
}
