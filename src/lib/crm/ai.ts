import 'server-only'
import { prisma } from '@/lib/prisma'

export type AiConfig = {
  provider: 'anthropic' | 'openai' | null
  anthropicKey: string
  openaiKey: string
  model: string
}

export async function loadAiConfig(): Promise<AiConfig> {
  const rows = await prisma.systemConfig.findMany({
    where: { key: { in: ['ai_provider', 'anthropic_key', 'openai_key', 'ai_model'] } },
  })
  const cfg = Object.fromEntries(rows.map((r) => [r.key, r.value]))
  const anthropicKey = cfg['anthropic_key'] || process.env.ANTHROPIC_API_KEY || ''
  const openaiKey    = cfg['openai_key']    || process.env.OPENAI_API_KEY    || ''

  let provider: 'anthropic' | 'openai' | null = null
  if (cfg['ai_provider'] === 'anthropic' && anthropicKey) provider = 'anthropic'
  else if (cfg['ai_provider'] === 'openai' && openaiKey)  provider = 'openai'
  else if (anthropicKey) provider = 'anthropic'
  else if (openaiKey)    provider = 'openai'

  const model = cfg['ai_model'] || (provider === 'openai' ? 'gpt-4o-mini' : 'claude-3-5-sonnet-20241022')
  return { provider, anthropicKey, openaiKey, model }
}

export type ChatMessage = {
  role: 'user' | 'assistant'
  content: string
  imageBase64?: string   // base64 da imagem (jpeg/png/webp) — só na última msg do usuário
  imageMediaType?: string
  pdfBase64?: string     // base64 de PDF (conta de luz) — vira bloco 'document' da Anthropic
}

export async function chat(
  cfg: AiConfig,
  system: string,
  messages: ChatMessage[],
  maxTokens = 1024,
  json = false,   // true → força a resposta a ser um objeto JSON
): Promise<string> {
  try {
    return await chatDireto(cfg, system, messages, maxTokens, json)
  } catch (erro) {
    // 🛟 Sem crédito / fora do ar → mesma pergunta na IA do Mind (ia-reserva.ts). Não deu também → erro original.
    const { chatReserva } = await import('./ia-reserva')
    const r = await chatReserva(system, messages, json)
    if (r === null) throw erro
    console.error('[ai] provedor principal falhou, usei a reserva:', String(erro).slice(0, 200))
    void import('./ia-fora-do-ar').then((m) => m.avisarIaForaDoAr(ehSemCredito(erro) ? 'sem_credito' : 'erro', true)).catch(() => {})
    return r
  }
}

export function ehSemCredito(erro: unknown): boolean {
  return /insufficient_quota|credit_balance|no credits|billing/i.test(String(erro))
}

async function chatDireto(cfg: AiConfig, system: string, messages: ChatMessage[], maxTokens: number, json: boolean): Promise<string> {
  if (cfg.provider === 'anthropic') {
    const apiMsgs = messages.map((m) => {
      if (m.role === 'user' && (m.imageBase64 || m.pdfBase64)) {
        const mediaBlock = m.pdfBase64
          ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: m.pdfBase64 } }
          : { type: 'image', source: { type: 'base64', media_type: m.imageMediaType ?? 'image/jpeg', data: m.imageBase64 } }
        return {
          role: 'user',
          content: [
            mediaBlock,
            { type: 'text', text: m.content || 'Analise esta conta de luz e extraia os dados para o orçamento solar.' },
          ],
        }
      }
      return { role: m.role, content: m.content }
    })
    // json=true → pré-preenche a resposta com "{" para o modelo continuar SÓ o objeto JSON
    const msgsJson = json ? [...apiMsgs, { role: 'assistant', content: '{' }] : apiMsgs
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': cfg.anthropicKey, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model: cfg.model, max_tokens: maxTokens, system, messages: msgsJson }),
    })
    if (!res.ok) throw new Error(`Anthropic ${res.status}: ${await res.text()}`)
    const data = await res.json()
    const txt = data.content?.[0]?.text?.trim() ?? ''
    return json ? '{' + txt : txt
  }
  if (cfg.provider === 'openai') {
    const apiMsgs = [
      { role: 'system', content: system },
      ...messages.map((m) => {
        if (m.role === 'user' && m.imageBase64) {
          return {
            role: 'user',
            content: [
              { type: 'image_url', image_url: { url: `data:${m.imageMediaType ?? 'image/jpeg'};base64,${m.imageBase64}` } },
              { type: 'text', text: m.content || 'Analise esta conta de luz e extraia os dados para o orçamento solar.' },
            ],
          }
        }
        return { role: m.role, content: m.content }
      }),
    ]
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.openaiKey}` },
      // json=true → a OpenAI GARANTE um objeto JSON válido (sem isso o modelo às vezes responde
      // texto solto e o motor perde handoff/qualificação/conferência — bug de 2026-11-11).
      body: JSON.stringify({ model: cfg.model, max_tokens: maxTokens, messages: apiMsgs, ...(json ? { response_format: { type: 'json_object' } } : {}) }),
    })
    if (!res.ok) throw new Error(`OpenAI ${res.status}: ${await res.text()}`)
    const data = await res.json()
    return data.choices?.[0]?.message?.content?.trim() ?? ''
  }
  throw new Error('IA não configurada.')
}

/**
 * Extrai dados estruturados de uma imagem de conta de luz via visão da IA.
 * Retorna os campos que conseguiu ler; campos não encontrados vêm como null.
 */
export async function extractBillFromImage(
  cfg: AiConfig,
  imageBase64: string,
  imageMediaType = 'image/jpeg',
  textContent?: string,
): Promise<{ kwh: number | null; valor: number | null; paineis: number | null; medidor: string | null; distribuidora: string | null; isIdentityDoc: boolean; docType: 'bill' | 'identity' | 'other' }> {
  const fallback = { kwh: null, valor: null, paineis: null, medidor: null, distribuidora: null, isIdentityDoc: false, docType: 'other' as const }
  const prompt = `Você é um leitor de documentos e imagens. PRIMEIRO classifique o tipo do documento, DEPOIS extraia os dados.

⚠️ REGRA DE OURO: só extraia kWh e valor de CONTA DE LUZ/ENERGIA elétrica (Enel, Light, CPFL, Cemig, etc.) ou de ANÚNCIO/KIT solar. Para QUALQUER outro documento — IPTU, conta de água, conta de telefone/internet, boleto, nota fiscal, recibo, RG/CNH, foto aleatória — retorne kwh:null e valor:null. NUNCA invente um consumo. Se não enxergar claramente "kWh" / "consumo" numa conta de ENERGIA, retorne kwh:null.

Campos:
1. consumo em kWh — SOMENTE de conta de ENERGIA ou anúncio/kit solar:
   • Se a conta tiver HISTÓRICO DE CONSUMO (tabela com vários meses — ex.: "CONSUMO/kWh", "CONSUMO FATURADO", MAI/26, ABR/26, ...), some o consumo de TODOS os meses visíveis e divida pela quantidade → retorne a MÉDIA arredondada. NUNCA use só o mês mais recente.
   • Se aparecer só um valor de consumo (um mês), retorne esse valor.
   • Anúncio/kit solar (ex.: "geração média de 300 kWh/mês") também vale.
2. valor total a pagar em R$ — SOMENTE se for conta de luz/energia (NÃO use preço de anúncio/kit, NÃO use valor de IPTU/água/boleto).
3. paineis: quantidade de painéis/placas/módulos solares que a imagem indica (ex: anúncio "5 PAINÉIS DE 540 W" → 5). null se não houver.
4. tipo de medidor/ligação: "monofásico", "bifásico" ou "trifásico" — SOMENTE se for conta de luz.
5. nome da distribuidora (Enel, Light, CPFL, Cemig, Copel, Energisa, etc.) — SOMENTE se for conta de luz.
6. docType: "bill" SOMENTE se for conta de energia/luz; "identity" se for RG, CNH, identidade, CPF físico ou passaporte; "other" para QUALQUER outro (IPTU, água, telefone, boleto, nota, recibo, anúncios/kits, etc.).

Responda SOMENTE com JSON válido, sem texto fora dele:
{"kwh": number|null, "valor": number|null, "paineis": number|null, "medidor": string|null, "distribuidora": string|null, "docType": "bill"|"identity"|"other"}`

  try {
    let raw = ''
    if (cfg.provider === 'anthropic') {
      const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-api-key': cfg.anthropicKey, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({
          model: cfg.model, max_tokens: 256,
          messages: [{ role: 'user', content: textContent
            ? [{ type: 'text', text: `${prompt}\n\nConteúdo do documento (texto extraído da conta de luz):\n${textContent}` }]
            : [
                // Conta em PDF → bloco 'document' (Anthropic lê o PDF nativamente). Foto → bloco 'image'.
                imageMediaType === 'application/pdf'
                  ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: imageBase64 } }
                  : { type: 'image', source: { type: 'base64', media_type: imageMediaType, data: imageBase64 } },
                { type: 'text', text: prompt },
              ],
          }],
        }),
      })
      if (!res.ok) return fallback
      raw = (await res.json()).content?.[0]?.text ?? ''
    } else if (cfg.provider === 'openai') {
      // OpenAI (via image_url) não lê PDF cru — só imagem ou TEXTO extraído do PDF.
      if (imageMediaType === 'application/pdf' && !textContent) return fallback
      const res = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.openaiKey}` },
        body: JSON.stringify({
          model: cfg.model, max_tokens: 256,
          messages: [{ role: 'user', content: textContent
            ? `${prompt}\n\nConteúdo do documento (texto extraído da conta de luz):\n${textContent}`
            : [
                { type: 'image_url', image_url: { url: `data:${imageMediaType};base64,${imageBase64}` } },
                { type: 'text', text: prompt },
              ],
          }],
        }),
      })
      if (!res.ok) return fallback
      raw = (await res.json()).choices?.[0]?.message?.content ?? ''
    }
    const parsed = extractJson<{ kwh?: unknown; valor?: unknown; paineis?: unknown; medidor?: unknown; distribuidora?: unknown; docType?: string }>(raw)
    if (!parsed) return fallback
    return {
      kwh:           typeof parsed.kwh === 'number'          ? parsed.kwh           : null,
      valor:         typeof parsed.valor === 'number'        ? parsed.valor         : null,
      paineis:       typeof parsed.paineis === 'number'      ? parsed.paineis       : null,
      medidor:       typeof parsed.medidor === 'string'      ? parsed.medidor       : null,
      distribuidora: typeof parsed.distribuidora === 'string' ? parsed.distribuidora : null,
      isIdentityDoc: parsed.docType === 'identity',
      docType:       parsed.docType === 'bill' ? 'bill' : parsed.docType === 'identity' ? 'identity' : 'other',
    }
  } catch { return fallback }
}

/**
 * Transcreve um arquivo de áudio usando OpenAI Whisper.
 * Retorna o texto transcrito ou null se falhar.
 * Usa sempre a chave OpenAI (mesmo que o provider principal seja Anthropic).
 */
export async function transcribeAudio(
  cfg: AiConfig,
  audioBuffer: Buffer,
  mimeType: string,
): Promise<string | null> {
  if (!cfg.openaiKey) return null
  try {
    const ext = mimeType.includes('ogg') ? 'ogg'
      : mimeType.includes('webm') ? 'webm'
      : mimeType.includes('wav') ? 'wav'
      : mimeType.includes('mp4') || mimeType.includes('m4a') ? 'm4a'
      : 'mp3'
    const fd = new FormData()
    fd.append('file', new Blob([new Uint8Array(audioBuffer)], { type: mimeType }), `audio.${ext}`)
    fd.append('model', 'whisper-1')
    fd.append('language', 'pt')   // prioriza português, mas Whisper detecta outros idiomas automaticamente
    const res = await fetch('https://api.openai.com/v1/audio/transcriptions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${cfg.openaiKey}` },
      body: fd,
    })
    if (!res.ok) return null
    const data = await res.json()
    return typeof data.text === 'string' ? data.text.trim() || null : null
  } catch {
    return null
  }
}

/** Gera o embedding (vetor) de um texto via OpenAI. Usado para busca semântica
 *  na base de conhecimento (perguntas parecidas). Retorna null se não der. */
export async function embedText(cfg: AiConfig, text: string): Promise<number[] | null> {
  if (!cfg.openaiKey || !text.trim()) return null
  try {
    const res = await fetch('https://api.openai.com/v1/embeddings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.openaiKey}` },
      body: JSON.stringify({ model: 'text-embedding-3-small', input: text.slice(0, 2000) }),
    })
    if (!res.ok) return null
    const data = await res.json()
    const v = data.data?.[0]?.embedding
    return Array.isArray(v) ? v as number[] : null
  } catch { return null }
}

/** Reescreve uma mensagem com OUTRAS palavras, mantendo o MESMO sentido (para variar
 *  o disparo por lead — evita mandar tudo idêntico). Retorna a base se falhar. */
export async function varyMessage(cfg: AiConfig, baseText: string): Promise<string> {
  if (!cfg.provider || !baseText.trim()) return baseText
  const system = `Você reescreve mensagens de WhatsApp com OUTRAS palavras, mantendo EXATAMENTE o mesmo sentido, tom amigável e TODAS as informações (nomes, valores, ofertas, prazos). ` +
    `Pode variar a saudação e a ordem das frases. NÃO invente nada novo, NÃO tire informação, NÃO use aspas. Mantenha curto (estilo WhatsApp). Responda SOMENTE com a mensagem reescrita.`
  try {
    const out = await chat(cfg, system, [{ role: 'user', content: baseText }], 400)
    const t = (out || '').trim()
    return t || baseText
  } catch { return baseText }
}

/** Similaridade de cosseno entre dois vetores (0 a 1). */
export function cosineSim(a: number[], b: number[]): number {
  if (!a?.length || !b?.length || a.length !== b.length) return 0
  let dot = 0, na = 0, nb = 0
  for (let i = 0; i < a.length; i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i] }
  const den = Math.sqrt(na) * Math.sqrt(nb)
  return den ? dot / den : 0
}

export function extractJson<T = Record<string, unknown>>(text: string): T | null {
  if (!text) return null
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const raw = fenced ? fenced[1] : text
  const start = raw.indexOf('{'), end = raw.lastIndexOf('}')
  if (start === -1 || end < start) return null
  try { return JSON.parse(raw.slice(start, end + 1)) as T } catch { return null }
}
