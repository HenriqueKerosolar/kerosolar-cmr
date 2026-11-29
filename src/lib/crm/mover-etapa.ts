// Troca de etapa do lead — o caminho ÚNICO usado pela tela (server action `moveLeadStage`) e pela equipe de IA do Mind
// (`crm.lead.qualify`, só depois da aprovação de um administrador). Grava status/fechamento, a nota na linha do tempo e
// dispara a chamada da etapa nova (`enterStage`: automações e o desfecho para o Mind Marketing) em segundo plano.
import 'server-only'
import { prisma } from '@/lib/prisma'
import { enterStage } from '@/lib/crm/flow'

export type MoverEtapaResultado = 'moved' | 'unchanged' | 'not_found'

export async function moverLeadDeEtapa(leadId: string, stageId: string, opts: { authorId?: string | null; nota?: string } = {}): Promise<MoverEtapaResultado> {
  const lead = await prisma.lead.findUnique({ where: { id: leadId } })
  if (!lead) return 'not_found'
  if (lead.stageId === stageId) return 'unchanged'
  const stage = await prisma.stage.findUnique({ where: { id: stageId } })
  await prisma.lead.update({
    where: { id: leadId },
    data: {
      stageId,
      status: stage?.isWon ? 'won' : stage?.isLost ? 'lost' : 'open',
      closedAt: stage?.isWon || stage?.isLost ? new Date() : null,
    },
  })
  await prisma.note.create({ data: { leadId, type: 'stage_change', content: opts.nota ?? `Movido para "${stage?.name}".`, ...(opts.authorId ? { authorId: opts.authorId } : {}) } })

  // 🆕 Venda ganha: a compra para a Meta (CTWA) e o desfecho para o Mind Marketing (qualificado / venda
  //    ganha / perdida) saem no `enterStage` abaixo — o mesmo caminho da IA e dos fluxos (leadOutcome.ts).

  // ⚡ As mensagens automáticas da etapa nova (com o "tempo de digitação" simulado) saem em SEGUNDO
  //    PLANO — antes o botão esperava tudo terminar e a tela travava de 4 a 30 s por mensagem.
  void enterStage(leadId, stageId).catch((e) => console.error('[moveLeadStage] enterStage', e))
  return 'moved'
}
