import { verifyAdmin } from '@/lib/dal'
import { painelAgentes } from '@/app/actions/agentes'
import { AgentesClient } from './agentes-client'

export const dynamic = 'force-dynamic'

/** Equipe de IA do Mind (pedido K1): só administrador. */
export default async function AgentesPage() {
  await verifyAdmin()
  return <AgentesClient inicial={await painelAgentes()} />
}
