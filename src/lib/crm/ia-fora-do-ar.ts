import 'server-only'
// ⛔ A IA parou (crédito acabou / fora do ar): avisa o dono, no máximo 1 vez a cada 6 h. (18/12/2026)
import { prisma } from '@/lib/prisma'

export const TEXTO_IA_FORA_DO_AR = 'Oi! Recebi a sua mensagem 😊 O Henrique já foi avisado e vai te responder por aqui.'
const CHAVE = 'ia_fora_do_ar_aviso'

export async function avisarIaForaDoAr(motivo: 'sem_credito' | 'erro'): Promise<void> {
  const r = await prisma.systemConfig.findUnique({ where: { key: CHAVE } })
  if (r?.value && Date.now() - Number(r.value) < 6 * 3600_000) return
  const value = String(Date.now())
  await prisma.systemConfig.upsert({ where: { key: CHAVE }, create: { key: CHAVE, value }, update: { value } })
  const { enviarPush } = await import('./push')
  await enviarPush({
    title: motivo === 'sem_credito' ? '⛔ A IA parou: acabou o crédito da OpenAI' : '⛔ A IA não está respondendo',
    body: motivo === 'sem_credito' ? 'Coloque crédito em platform.openai.com → Billing. Até lá, responda os clientes pelo Inbox.' : 'Responda os clientes pelo Inbox enquanto ela não volta.',
    url: '/inbox', tag: 'ia-fora-do-ar', attention: true,
  })
}
