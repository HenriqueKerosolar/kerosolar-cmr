// 🎯 Atendimento (dono, 08/12/2026), a partir da auditoria dos anúncios. Regras puras, sem banco.
//  • Consumo abaixo de 300 kWh segue recebendo o menor kit, com aviso (texto em solar-calc.ts).
//  • Contato bom (conta alta, empresa, condomínio, pede ligação) → avisa o dono no mesmo dia.
//  • Dois arquivos em poucos minutos não viram dois preços diferentes: pergunta antes.

export const CONTA_CONTATO_BOM = 700
export const MINUTOS_SEGUNDO_ARQUIVO = 15

const sem = (t: string) => (t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

/** Motivo para o dono ligar hoje, ou null. */
export function motivoContatoBom(a: { contaReais?: number | null; texto: string }): string | null {
  const t = sem(a.texto)
  if (/\bme liga\b|\bpode(m)? (me )?ligar\b|\bligue\b|\bligacao\b|\bme telefon/.test(t) && !/\bnao\b.{0,15}\b(liga|ligar|ligue|ligacao)\b/.test(t)) return 'pediu ligação'
  if (/\bcondominio\b|\bsindic[oa]\b|\bpredio\b/.test(t)) return 'condomínio'
  if (/\b(minha|nossa) (empresa|loja|fabrica|industria|clinica|pousada)\b|\b(meu|nosso) (comercio|mercado|restaurante|galpao|hotel|posto|estabelecimento)\b/.test(t)) return 'empresa ou comércio'
  if (a.contaReais && a.contaReais >= CONTA_CONTATO_BOM) return `conta de R$ ${Math.round(a.contaReais).toLocaleString('pt-BR')}`
  return null
}

export function chegouLogoDepois(ultimoOrcamentoEm: unknown, agora: Date): boolean {
  if (typeof ultimoOrcamentoEm !== 'string') return false
  const ms = agora.getTime() - Date.parse(ultimoOrcamentoEm)
  return ms >= 0 && ms < MINUTOS_SEGUNDO_ARQUIVO * 60_000
}

export function textoSegundoArquivo(mesmoConsumo: boolean): string {
  return mesmoConsumo
    ? 'Recebi 😊 É o mesmo consumo, então o orçamento acima continua valendo. Ficou alguma dúvida?'
    : 'Recebi mais um arquivo 😊 Ele é de *outro imóvel*? Se for, me avise que faço o orçamento dele. Se for a mesma casa, vale o orçamento que enviei acima.'
}

export function confirmaOutroImovel(texto: string): boolean {
  const t = sem(texto).trim()
  if (/\bnao\b|mesm[ao] (casa|imovel|conta|endereco)/.test(t)) return false
  return /\boutr[ao] (imovel|casa|conta|endereco|apartamento|loja|unidade)\b|\be de outr[ao]\b|^(sim|isso|e sim|eh sim)\b/.test(t)
}

/** Próximo dia útil às 10h de Brasília (13h UTC): data do retorno depois do orçamento. */
export function proximoRetorno(agora: Date): Date {
  const d = new Date(agora.getTime() + 24 * 60 * 60 * 1000)
  while (d.getUTCDay() === 0 || d.getUTCDay() === 6) d.setUTCDate(d.getUTCDate() + 1)
  d.setUTCHours(13, 0, 0, 0)
  return d
}
