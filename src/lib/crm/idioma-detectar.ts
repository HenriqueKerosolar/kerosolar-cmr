// 🌐 Detecção simples do idioma do cliente (parte pura, testável). Espanhol e inglês por palavras típicas;
// na dúvida devolve null (o lead mantém o idioma que já tinha).

export type Idioma = 'pt' | 'es' | 'en' | 'outro'

const sem = (t: string) => (t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

const ES = /\b(hola|gustaria|quisiera|quiero|necesito|informacion|esto|esta|cuanto|cuesta|precio|gracias|usted|ustedes|tengo|mi casa|pero|tambien|donde|cuando|puedo|puede|ahora|bueno|senor|senora|energia solar para|paneles|placas solares|factura|recibo de luz|consumo mensual|si claro|vale)\b/g
const EN = /\b(hello|hi there|i would|i'd|would like|information|about this|how much|price|please|thanks|thank you|want|need|my house|solar panels?|quote|bill|can you|could you|interested|what is|is it)\b/g
const PT = /\b(ola|oi|voce|voces|vc|obrigad[oa]|nao|sim|informacoes|informacao|isso|quero|preciso|quanto|conta de luz|minha|tenho|gostaria|tudo bem|bom dia|boa tarde|boa noite|orcamento|placas|pode|ainda|entao|tambem|aqui)\b/g

const conta = (re: RegExp, t: string) => (t.match(re) ?? []).length

export function detectarIdioma(texto: string): Idioma | null {
  const bruto = texto || ''
  const t = sem(bruto)
  if (t.replace(/[^a-z]/g, '').length < 4) return null
  let es = conta(ES, t) + (/[¿¡]/.test(bruto) ? 2 : 0) + (/\b(mas|más) informaci[oó]n\b/i.test(bruto) ? 2 : 0) + (/ñ/.test(bruto) ? 1 : 0)
  const en = conta(EN, t)
  const pt = conta(PT, t) + (/[ãõç]/.test(bruto) ? 2 : 0)
  // palavras iguais em pt e es ("quero/quiero" são diferentes; "pode/puede" também) — "gustaria" existe nos dois sem acento
  if (/\bgostaria\b/.test(t)) es = Math.max(0, es - 1)
  const melhor = Math.max(es, en, pt)
  if (melhor < 2) return null
  if (pt === melhor) return 'pt'
  if (es === melhor && es > pt) return 'es'
  if (en === melhor && en > pt) return 'en'
  return null
}

export function nomeIdioma(i: Idioma): string {
  return i === 'es' ? 'espanhol' : i === 'en' ? 'inglês' : i === 'pt' ? 'português' : 'outro idioma'
}
