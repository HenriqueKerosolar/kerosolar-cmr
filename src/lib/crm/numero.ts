// Normalização de número de telefone das listas (no_send / no_receive). Sem banco: usada pelas listas e pelas ferramentas da
// equipe de IA (src/lib/agentes), que conferem o número bloqueado pelo mesmo critério.

/** Normaliza um número: só dígitos, com DDI 55 quando for número BR sem código do país. */
export function normalizarNumero(raw: string): string {
  const d = (raw || '').replace(/\D/g, '')
  if (!d) return ''
  return d.length <= 11 ? `55${d}` : d
}
