import { verifySession } from '@/lib/dal'
import { statusCampanha, CORPO_TEMPLATE, LIMITE_DIA } from '@/lib/crm/campanha'
import { CampanhaForm } from './form'

export const dynamic = 'force-dynamic'

/** 📣 Propaganda para quem está em "Leads adquiridos" há mais de 30 dias — uma vez por ciclo, com pausas. */
export default async function CampanhasPage() {
  const s = await verifySession()
  const st = await statusCampanha()
  const statusTemplate: Record<string, string> = {
    APPROVED: '✅ aprovado pela Meta', PENDING: '⏳ em análise na Meta', REJECTED: '❌ recusado pela Meta',
    NAO_CRIADO: 'ainda não criado', NAO_ENVIADO: 'ainda não enviado à Meta', PAUSED: '⏸️ pausado pela Meta',
  }
  return (
    <div className="p-6 max-w-3xl space-y-5">
      <div>
        <h1 className="text-xl font-semibold">📣 Campanha para Leads adquiridos</h1>
        <p className="text-sm text-[--muted-foreground]">
          Vai para quem está em <b>Leads adquiridos há mais de 30 dias</b>. Cada cliente recebe <b>uma vez por ciclo</b>.
          Envio com pausas de 30 a 90 segundos, em ordem sorteada, só em horário comercial e no máximo <b>{LIMITE_DIA} por dia</b>.
          Quem está na lista &quot;não enviar&quot; ou respondeu PARAR fica de fora.
        </p>
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
        <div className="rounded-lg border border-[--border] p-3"><p className="text-xs text-[--muted-foreground]">Ciclo atual</p><p className="text-xl font-semibold">{st.ciclo}</p></div>
        <div className="rounded-lg border border-[--border] p-3"><p className="text-xs text-[--muted-foreground]">Vão receber neste ciclo</p><p className="text-xl font-semibold">{st.elegiveis}</p></div>
        <div className="rounded-lg border border-[--border] p-3"><p className="text-xs text-[--muted-foreground]">Já receberam no ciclo</p><p className="text-xl font-semibold">{st.enviadosNoCiclo}</p></div>
        <div className="rounded-lg border border-[--border] p-3"><p className="text-xs text-[--muted-foreground]">Na fila agora</p><p className="text-xl font-semibold">{st.pendentes}</p></div>
      </div>
      <p className="text-sm">Template <code>kerosolar_novidade</code>: <b>{statusTemplate[st.template] ?? st.template}</b></p>
      <div className="rounded-lg border border-[--border] bg-zinc-50 p-3 text-xs text-zinc-700 whitespace-pre-line">
        <p className="mb-1 font-medium">Como a mensagem chega ao cliente:</p>
        {CORPO_TEMPLATE.replace('{{1}}', '[primeiro nome]').replace('{{2}}', '[sua propaganda]')}
      </div>
      {s.role === 'admin'
        ? <CampanhaForm textoAtual={st.texto} template={st.template} pendentes={st.pendentes} />
        : <p className="text-sm text-[--muted-foreground]">Só o administrador dispara campanhas.</p>}
    </div>
  )
}
