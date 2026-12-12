import { redirect } from 'next/navigation'
import { verifySession } from '@/lib/dal'

/** A tela em si fica no layout (BelenusTela), para continuar aberta ao trocar de página. */
export default async function BelenusPage() {
  const s = await verifySession()
  if (s.role !== 'admin') redirect('/painel')
  return null
}
