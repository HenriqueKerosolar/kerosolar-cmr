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
