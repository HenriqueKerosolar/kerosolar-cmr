// 📍 Telhado e cidade escritos no PEDIDO de orçamento ("faz um orçamento de 800 kWh, telhado fibrocimento, frete para
// Leopoldina MG" — dono, 18/12/2026). Sem banco e sem IA: funciona mesmo com a IA fora do ar.
import { lerTelhado, type Telhado } from './belenus/regras'

const UF = 'AC|AL|AP|AM|BA|CE|DF|ES|GO|MA|MT|MS|MG|PA|PB|PR|PE|PI|RJ|RN|RS|RO|RR|SC|SP|SE|TO'
const sem = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

/** Só lê o telhado quando a frase fala de telhado (evita "loja americana" virar telha). */
export function telhadoDoPedido(texto: string): Telhado | null {
  return /telha|\blaje\b|fibrocimento|eternit|\bsolo\b/.test(sem(texto)) ? lerTelhado(texto) : null
}

/** "frete/entrega para <cidade> <UF>" ou "em <cidade>-<UF>". Exige a UF: sem ela não dá para saber onde a cidade acaba. */
export function cidadeDoPedido(texto: string): { cidade: string; uf: string } | null {
  const m = new RegExp(`(?:(?:frete|entrega\\w*|entregar|instala\\w*)\\s+(?:para|pra|pro|em|na|no)|\\b(?:em|cidade de|cidade))\\s+([\\p{L}][\\p{L}' ]{2,40}?)\\s*[-/,]?\\s*\\b(${UF})\\b(?![\\p{L}])`, 'iu').exec(texto)
  if (!m) return null
  const cidade = m[1].trim().toLowerCase().replace(/(^|\s)(\p{L})/gu, (_, a, b) => a + b.toUpperCase()).replace(/\s(De|Da|Do|Das|Dos|E)(?=\s)/g, (s) => s.toLowerCase())
  return { cidade, uf: m[2].toUpperCase() }
}

/** Pedido direto de orçamento com o consumo em kWh, sem pedir atendente nem reclamar. */
export function pedidoExplicitoDeKwh(texto: string): boolean {
  const t = texto.trim()
  if (!/\d[\d.,]*\s*(kwh|kw\s*\/?\s*h)\b/i.test(t)) return false
  if (/(atendente|humano|pessoa|vendedor|consultor|falar com (algu[eé]m|voc[eê]s)|ligar|liga[çc][aã]o|reclama|problema|defeito|\?)/i.test(t)) return false
  // mensagem curta vale sozinha; mais longa só se for mesmo um pedido ("faz/quero um orçamento de...")
  return t.length <= 80 || (t.length <= 220 && /\b(faz|fa[çc]a|fazer|quero|queria|preciso|gostaria|manda|me passa|cota)\b.{0,40}\b(or[çc]amento|cota[çc][aã]o|kit|sistema|\d)/i.test(t))
}
