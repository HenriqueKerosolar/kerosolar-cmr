// 🙅 Cliente avisa logo de cara que NÃO tem interesse, que foi engano ou que já tem sistema (dono, 02/12/2026:
// Rubens mandou "Olá! Posso ter mais informações sobre isso? Não tenho interesse." e recebeu a saudação pedindo a
// conta de luz). Nesses casos a saudação pronta NÃO sai: a IA lê a frase e responde com leveza (agent.ts, situações
// 2 e 3). Parte pura (testável).

const sem = (t: string) => (t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

/** Tira o texto pronto do anúncio (clique para o WhatsApp) para olhar só o que o cliente escreveu. */
export function semTextoDoAnuncio(texto: string): string {
  return sem(texto)
    .replace(/^\s*(ola|oi)[!,.\s]*posso ter mais informacoes sobre (isso|isto)\??/, '')
    .replace(/^\s*(ola|oi)[!,.\s]*tenho interesse e queria mais informacoes[^.!?]*[.!?]?/, '')
    .trim()
}

export function sinalizaDesinteresse(texto: string): boolean {
  const t = semTextoDoAnuncio(texto)
  if (!t) return false
  return /\b(nao|n|sem) (tenho |tem |to com |estou com )?interesse\b|\bnao (me )?interess\w*|\bnao (quero|preciso)\b|\bfoi (engano|sem querer)\b|\bcliquei (errado|sem querer|por engano)\b|\b(apertei|mandei) (errado|sem querer|por engano)\b|\bpor engano\b|\bja (tenho|possuo|instalei|coloquei) (o |um |uma )?(sistema|placa|placas|painel|paineis|energia solar|solar)\b/.test(t)
}

/** Pergunta quando a chegada é confusa ("Posso ter mais informações? Não tenho interesse."). */
export function textoPerguntaContinuar(saudacao: string, nome?: string | null): string {
  const primeiro = (nome ?? '').trim().split(/\s+/)[0]
  const n = primeiro && /^[a-zà-ú]{2,}$/i.test(primeiro) ? `, ${primeiro}` : ''
  return `${saudacao}${n}! 😊 Fiquei na dúvida com a sua mensagem: você quer receber um orçamento de energia solar ou foi sem querer? Pode me responder com *sim* ou *não*.`
}

export const TEXTO_SEM_INTERESSE = 'Sem problema nenhum! 😊 Obrigada pelo retorno. Se um dia quiser saber mais sobre energia solar, é só chamar por aqui. Abraço 👋'

/** Resposta à pergunta "quer continuar?": 'sim', 'nao' ou null (outra coisa → a IA responde). */
export function respostaContinuar(texto: string): 'sim' | 'nao' | null {
  const t = sem(texto).replace(/[!.,?]+/g, ' ').trim()
  if (!t) return null
  if (/^(nao|n|nop|negativo)\b|^(foi )?(sem querer|engano)\b|\bnao (quero|tenho interesse|preciso)\b|\bfoi (engano|sem querer)\b/.test(t)) return 'nao'
  if (/^(sim|s|ss|quero|pode|claro|ok|okay|isso|com certeza|tenho (sim|interesse)|pode ser|bora|vamos|gostaria|desejo|manda|quero sim)\b/.test(t)) return 'sim'
  return null
}
