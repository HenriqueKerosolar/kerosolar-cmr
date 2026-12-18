// 🛟 IA RESERVA: a OpenAI/Anthropic do CRM falhou (sem crédito, fora do ar) → a MESMA pergunta vai para a IA do Mind,
//    pela conexão do Nervo que já existe (escopo capabilities:execute do pareamento). Dono, 18/12/2026:
//    "Pelo Nervo você pode usar a IA de lá também".
import type { ChatMessage } from './ai'

const MAX_SISTEMA = 60_000 // teto do Mind para systemPrompt
const TIMEOUT_MS = 45_000
const MAX_USD = 0.05

/** Pedido para o Mind (uma mensagem só) ou `null` quando não dá: foto/PDF não vai, para a IA não inventar o que não viu. */
export function montarPedidoReserva(system: string, messages: ChatMessage[], json: boolean): { systemPrompt: string; text: string } | null {
  if (messages.some((m) => m.imageBase64 || m.pdfBase64)) return null
  const ultima = messages[messages.length - 1]
  if (!ultima?.content?.trim()) return null
  if (system.length > MAX_SISTEMA) return null
  // O lembrete vai no FIM da pergunta: só nas instruções (52 mil letras) o modelo respondia texto solto (5 de 6 testes).
  const lembrete = json ? '\n\n[FORMATO OBRIGATÓRIO: devolva SOMENTE o objeto JSON completo descrito nas instruções, começando com { e terminando com }. Nunca texto solto.]' : ''
  if (messages.length === 1) return { systemPrompt: system, text: (json ? 'MENSAGEM:\n' : '') + ultima.content + lembrete }
  const historico = messages.slice(0, -1).map((m) => `${m.role === 'user' ? 'CLIENTE' : 'VOCÊ'}: ${m.content}`).join('\n')
  return { systemPrompt: system, text: `CONVERSA ATÉ AQUI:\n${historico}\n\nMENSAGEM DO CLIENTE PARA RESPONDER AGORA:\n${ultima.content}${lembrete}` }
}

/** NUNCA lança: devolve `null` quando a reserva também não respondeu (quem chama segue com o erro original). */
export async function chatReserva(system: string, messages: ChatMessage[], json: boolean): Promise<string | null> {
  try {
    const pedido = montarPedidoReserva(system, messages, json)
    if (!pedido) { console.warn('[ia reserva] pedido não cabe na reserva (foto/PDF ou instruções longas: %d)', system.length); return null }
    const { getCrmNervo } = await import('@/lib/nervo/fromEnv')
    const { extractJson } = await import('./ai')
    const inicio = Date.now()
    for (let tentativa = 1; tentativa <= 2; tentativa++) {
      const r = await getCrmNervo()?.gerarTexto({ ...pedido, timeoutMs: TIMEOUT_MS, maxCostUsd: MAX_USD })
      if (!r) { console.warn('[ia reserva] CRM não conectado ao Mind'); return null }
      if (r.texto && (!json || extractJson(r.texto))) {
        console.log('[ia reserva] respondida pelo Mind (%s)', r.provedor ?? '?')
        return r.texto
      }
      console.warn('[ia reserva] resposta vazia ou sem JSON (tentativa %d, %d caracteres)', tentativa, r.texto.length)
      if (Date.now() - inicio > TIMEOUT_MS / 2) break
    }
    return null
  } catch (e) {
    console.error('[ia reserva] o Mind também não respondeu:', e instanceof Error ? e.message : e)
    return null
  }
}
