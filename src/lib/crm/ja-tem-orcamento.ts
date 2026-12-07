// 🧾 Quem JÁ mandou a conta / já recebeu orçamento não pode ouvir "me manda a conta de luz" de novo
// (dono, 07/12/2026 — Antonio: "Essas coisas não podem acontecer ficar repetindo e pedindo conta de quem já recebeu
// até orçamento"). Sem banco: usado pelo engine antes de enviar a resposta.

const sem = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

/** A resposta está PEDINDO a conta de luz / o consumo ao cliente? */
export function pedeContaDeLuz(texto: string): boolean {
  const t = sem(texto)
  const fala = /conta de (luz|energia)|consumo (em |mensal |medio )*(em )?kwh|\bkwh\b|valor (medio )?da (sua )?conta/.test(t)
  const pede = /\b(me )?(manda|mande|envia|envie|enviar|mandar|passa|passe|compartilh\w*|informa\w*|diz|dizer|aguardo|preciso d[ao]|precisaria d[ao]|pode me (mandar|enviar|passar))\b|assim que (voce )?(me )?(mandar|enviar)|qual (e |eh )?(o |a )?(seu |sua )?(consumo|valor|conta)/.test(t)
  return fala && pede
}

export function TEXTO_JA_TEM_ORCAMENTO(nome: string | null | undefined): string {
  const n = (nome ?? '').trim().split(/\s+/)[0]
  return `${n ? `${n}, ` : ''}seu orçamento já está prontinho aqui comigo 😊 Ficou alguma dúvida sobre ele? Se quiser, posso rever o valor, as formas de pagamento ou já agendar a visita técnica.`
}

/** O lead já tem consumo/valor da conta ou orçamento (simulação ou Belenus)? */
export function leadJaTemDados(customFields: unknown): boolean {
  const cf = (customFields as Record<string, unknown> | null) ?? {}
  return cf.consumoKwh != null || cf.billValue != null || !!cf.solar || !!cf.orcamentoBelenus
}
