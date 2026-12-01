// 🤝 Quem chegou OFERECENDO serviço (etapa "Profissionais", dono 01/12/2026): o CRM perguntou "Você gostaria de
// conhecer os nossos sistemas?". Se a resposta for SIM, manda o link da Mentistec — uma vez só, mesmo com a IA pausada.
export const LINK_SISTEMAS = 'https://www.mentistec.com.br'
export const TEXTO_LINK_SISTEMAS = `Que ótimo! 😊 Aqui você conhece os nossos sistemas: ${LINK_SISTEMAS}\n\nQualquer dúvida, é só chamar.`

/** Resposta curta afirmativa ("sim", "quero", "pode mandar", "tenho interesse"...) e sem negação. */
export function respostaQuerConhecer(texto: string): boolean {
  const t = (texto || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim()
  if (!t || t.length > 120) return false
  if (/\b(nao|nunca|agora nao|sem interesse|dispenso|obrigad[oa],? (mas|nao))\b/.test(t)) return false
  return /\b(sim|quero|claro|pode|manda|mande|envia|envie|tenho interesse|gostaria|com certeza|bora|ok|beleza|pode ser|interessa|interessado|interessada|quero conhecer|me manda|link)\b/.test(t)
}
