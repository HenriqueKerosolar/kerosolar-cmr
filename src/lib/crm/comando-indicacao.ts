// Comando do operador para mandar orçamento (parte pura, testável). Ver comandoIndicacaoKwh em flow.ts.
//
// 16/11/2026: o dono explicava a um cliente o caso de OUTRO cliente ("... 800 kWh ...") e o CRM mandou um
// orçamento que ninguém pediu — a regra antiga aceitava "faz", "passo", "mando", "indicação", "kit"... em
// QUALQUER ponto de qualquer frase. Regra do dono (16/11/2026): o comando é SEMPRE "faz XXXX", com XXXX em
// kWh ou em reais, e a mensagem é só isso; fora disso, NUNCA manda orçamento — o texto vai como foi escrito.
//   "faz 800 kwh" · "faz 1.200kWh" · "faz 600 kwh híbrido"  → por consumo
//   "faz R$ 600" · "faz para 600 reais" · "faz r$600,00"    → por valor da conta
//   ("para"/"pra" depois do "faz" é opcional; o texto do comando NUNCA vai ao cliente, só o orçamento)
//   "faz 800" (sem unidade)                                  → NÃO adivinha: pede para dizer kWh ou R$

export type Medidor = 'monofásico' | 'bifásico' | 'trifásico'
export type ComandoOrcamento =
  | { tipo: 'kwh'; valor: number; medidor?: Medidor; telhado?: string; micro?: boolean }
  | { tipo: 'reais'; valor: number; medidor?: Medidor; telhado?: string; micro?: boolean }
  | { tipo: 'kwp'; valor: number; medidor?: Medidor; telhado?: string; micro?: boolean }
  | { erro: string }

function numero(bruto: string): number {
  const raw = bruto.includes(',') ? bruto.replace(/\./g, '').replace(',', '.')
    : (/^\d{1,3}(\.\d{3})+$/.test(bruto) ? bruto.replace(/\./g, '') : bruto)
  return Math.round(parseFloat(raw) || 0)
}

// 💳 Comandos de SIMULAÇÃO (regra do dono, 24/11/2026) — a mensagem inteira é o comando; o texto dele nunca
// vai ao cliente, só a simulação:
//   "simula financiamento valor 30.000" · "simula financiamento de R$ 30.000,00" · "simula financiamento 30 mil"
//   "simula cartão de R$ 15.000" · "simula cartao 15000"   → cartão de 2x até 24x
export type ComandoSimulacao =
  | { tipo: 'financiamento' | 'cartao'; valor: number }
  | { erro: string }

export function lerComandoSimulacao(text: string): ComandoSimulacao | null {
  const t = (text || '').trim().normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  const m = /^simul[ae]r?\s+(?:o\s+|um\s+)?(financiamento|cartao|cartao de credito)\b\s*(.*)$/.exec(t)
  if (!m) return null
  const tipo = m[1].startsWith('cartao') ? 'cartao' as const : 'financiamento' as const
  const resto = m[2].replace(/^(?:de\s+credito\s+)?(?:no\s+valor\s+de|valor\s+de|valor|de|para|pra|p\/)\s*/, '').trim()
  const v = /^(?:r\$\s*)?([\d.,]+)\s*(mil|k)?\s*(?:reais|real)?\s*[.!]?$/.exec(resto)
  if (!v) return { erro: `Faltou o valor: escreva "simula ${tipo === 'cartao' ? 'cartão de R$ 15.000' : 'financiamento valor 30.000'}". Nada foi enviado ao cliente.` }
  const bruto = v[1]
  const f = bruto.includes(',') ? parseFloat(bruto.replace(/\./g, '').replace(',', '.'))
    : /^\d{1,3}(\.\d{3})+$/.test(bruto) ? parseFloat(bruto.replace(/\./g, '')) : parseFloat(bruto)
  const valor = Math.round((f || 0) * (v[2] ? 1000 : 1) * 100) / 100
  if (!(valor > 0)) return { erro: 'O valor precisa ser maior que zero. Nada foi enviado ao cliente.' }
  return { tipo, valor }
}

// 🔢 Orçamento por QUANTIDADE DE PLACAS (dono, 25/11/2026) — a mensagem inteira é o comando:
//   "faz orçamento 4 placas de 700W com microinversor e telhado cerâmico"
//   "faz 10 placas de 620w telhado fibrocimento" · "orçamento de 6 painéis 700 w micro"
// Placa em W (opcional: sem ela usa a faixa de 600 W da regra), micro (opcional), telhado (opcional: texto livre
// depois de "telhado"). O texto do comando nunca vai ao cliente, só o orçamento.
export type ComandoPlacas = { placas: number; potenciaW: number | null; micro: boolean; telhado: string | null; hibrido: boolean; medidor?: Medidor; inversorKw?: number }

export function lerComandoPlacas(text: string): ComandoPlacas | null {
  const t = verboParaFaz(text).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[.!]+$/, '').replace(/\s+/g, ' ')
  const m = /^(?:faz(?:er)?\s+)?(?:(?:um|o)\s+)?(?:orcamento\s+)?(?:de\s+|com\s+|para\s+|pra\s+)?(\d{1,3})\s*(?:placas?|paineis|painel|modulos?)\b(.*)$/.exec(t)
  if (!m) return null
  // precisa começar com "faz" ou "orçamento" (frase solta "4 placas..." não é comando)
  if (!/^(faz|orcamento)/.test(t)) return null
  const placas = parseInt(m[1], 10)
  let resto = ` ${m[2]} `
  let potenciaW: number | null = null
  const w = /\s(?:de\s+)?(\d{3,4})\s*(?:w|wp|watts?)\b/.exec(resto)
  if (w) { potenciaW = parseInt(w[1], 10); resto = resto.replace(w[0], ' ') }
  // 01/12/2026 (dono): "inversor de 5 kW" → a potência do inversor comum que a Belenus deve usar
  let inversorKw: number | null = null
  const inv = /\b(?:com\s+|e\s+)?(?:1\s+|um\s+)?inversor\s+(?:de\s+)?(\d{1,3}(?:[.,]\d+)?)\s*kw\b/.exec(resto)
  if (inv) { inversorKw = parseFloat(inv[1].replace(',', '.')); resto = resto.replace(inv[0], ' ') }
  const micro = /\bmicro/.test(resto)
  resto = resto.replace(/\b(?:com\s+)?(?:\d{1,2}\s+|uma?\s+)?micro\s*-?\s*(?:inversor(?:es)?)?\b/g, ' ')   // "1 microinversor" (01/12)
  const hibrido = /\bh[iy]brido\b/.test(resto)
  resto = resto.replace(/\bh[iy]brido\b/g, ' ')
  let medidor: Medidor | null = null
  const md = /\b(?:medidor\s+|padrao\s+)?(mono|bi|tri)fasic[oa]\b/.exec(resto)
  if (md) { medidor = md[1] === 'mono' ? 'monofásico' : md[1] === 'bi' ? 'bifásico' : 'trifásico'; resto = resto.replace(md[0], ' ') }
  let telhado: string | null = null
  // 30/11/2026 (Nicinha): "estrutura cerâmica" = telhado cerâmico; o tipo sozinho ("cerâmico") também vale
  const tel = /\b(?:no\s+|em\s+|com\s+|e\s+)?(?:telhado|estrutura)\s+(?:de\s+|para\s+|pra\s+)?(?:telhado\s+)?([a-z ]+?)\s*$/.exec(resto)
    ?? /\b(?:no\s+|em\s+|com\s+|e\s+)?((?:telha\s+)?(?:ceramic[oa]|colonial|fibrocimento|fibro|eternit|amianto|metalic[oa]|zinco|galvalume|trapezoidal|sanduiche|laje|solo))\s*$/.exec(resto)
  if (tel) { telhado = tel[1].trim() || null; resto = resto.replace(tel[0], ' ') }
  // sobrou algo além de conectivos → não é o comando (vai como texto normal)
  if (resto.replace(/\b(?:e|com|de|para|pra|no|na|em|o|a|inversor|string|on ?grid)\b/g, '').trim()) return null
  if (!(placas > 0) || placas > 200) return null
  if (potenciaW != null && (potenciaW < 300 || potenciaW > 900)) return null
  if (inversorKw != null && !(inversorKw > 0 && inversorKw <= 300)) return null
  return { placas, potenciaW, micro, telhado, hibrido, ...(medidor ? { medidor } : {}), ...(inversorKw ? { inversorKw } : {}) }
}

/**
 * 26/11/2026 (Leila: "Simula 1200 Kwh telhado cerâmico" foi como texto): o dono também escreve simula/orça/cota/
 * calcula/monta/manda/faça no lugar do "faz". Troca o verbo do começo por "faz" (o resto da regra continua: a
 * mensagem inteira tem de ser o comando). "simula financiamento/cartão" é tratado antes (lerComandoSimulacao).
 */
export function verboParaFaz(text: string): string {
  return normalizarSinonimos(text)
    .replace(/^(?:(?:me|pode|por favor|pf|favor)\s+)?(?:simul[ae]r?|or[çc][ae]r?|cot[ae]r?|calcul[ae]r?|mont[ae]r?|mand[ae]r?|ger[ae]r?|prepar[ae]r?|elabor[ae]r?|fa[çc]a|fazer|faz)\b\s*(?:(?:pra|para)\s+mim\s+|a[ií]\s+)?/i, 'faz ')
}

/**
 * 🔤 Sinônimos (dono, 30/11/2026: "estenda sinônimos também"). Troca o jeito de escrever pelo nome que o comando
 * entende, ANTES de ler — a regra continua: a mensagem inteira tem de ser o comando.
 */
export function normalizarSinonimos(text: string): string {
  let t = ` ${(text || '').trim()} `
  const troca = (re: RegExp, por: string) => { t = t.replace(re, por) }
  // unidades de consumo / potência
  troca(/\s*(?:kw\s*p|kwp|quilowatts?[\s-]*pico|kilowatts?[\s-]*pico)(?=[\s.!,]|$)/gi, ' kwp')   // antes do kWh
  troca(/\s*(?:kw\s*h|kwh|quilowatts?(?:[\s-]*hora)?|kilowatts?(?:[\s-]*hora)?)(?:\s*(?:\/|por|ao)\s*m[eê]s|\s*mensais?|\s*m[eê]s)?(?=[\s.!,]|$)/gi, ' kwh')
  troca(/(\d)\s*(?:watts?|wp)(?=[\s.!,]|$)/gi, '$1w')
  // conta em reais: "conta de 600", "conta de R$ 600", "600 de conta"
  troca(/\b(?:uma\s+)?conta\s+(?:de\s+luz\s+)?(?:de\s+)?(?:r\$\s*)?([\d.,]+(?:\s*mil)?)(?:\s*reais)?/gi, 'R$ $1')
  troca(/(?:r\$\s*)?([\d.,]+(?:\s*mil)?)\s*(?:reais\s+)?de\s+conta(?:\s+de\s+luz)?/gi, 'R$ $1')
  // placas
  troca(/\b(?:placas?|pain[eé]is|painel|m[oó]dulos?)\s+(?:solar(?:es)?|fotovoltaic[oa]s?)\b/gi, 'placas')
  // micro inversor
  troca(/\bmicro[\s-]*inversor(?:es)?\b/gi, 'micro inversor')
  troca(/\bmicros\b/gi, 'micro')
  // inversor comum (é o padrão: só some do texto)
  troca(/\s+(?:com\s+)?inversor(?:es)?\s+(?:comum|normal|convencional|string|on[\s-]*grid|central)\b/gi, ' ')
  // bateria = híbrido
  troca(/\s+(?:com\s+|e\s+)?baterias?\b/gi, ' híbrido')
  // telhado
  troca(/\b(?:telhas?\s+)?(?:de\s+)?(?:barro|francesa|portuguesa|romana|americana|colonial|cer[aâ]mic[oa]s?)\b(?:\s+(?:de\s+)?(?:barro|francesa|portuguesa|romana|americana|colonial))?/gi, 'ceramico')
  troca(/\b(?:telhas?\s+)?(?:de\s+)?(?:fibro(?:cimento)?|eternit|brasilit|amianto|ondulad[ao]s?)\b/gi, 'fibrocimento')
  troca(/\b(?:telhas?\s+)?(?:de\s+)?(?:met[aá]lic[ao]s?|zinco|galvalume|trapezoidal|sandu[ií]che|termo[\s-]*ac[uú]stic[ao]s?|chapa)\b/gi, 'metalico')
  troca(/\b(?:telhado\s+de\s+)?(?:laje|concreto)\b/gi, 'laje')
  troca(/\b(?:no\s+)?(?:solo|ch[aã]o|terreno)\b/gi, 'solo')
  // medidor
  troca(/\b(?:medidor|padr[aã]o|liga[çc][aã]o|rede)\s+(mono|bi|tri)\b(?!f)/gi, 'medidor $1fásico')
  return t.replace(/\s+/g, ' ').trim()
}

export function lerComandoIndicacao(textoOriginal: string): ComandoOrcamento | null {
  const text = verboParaFaz(textoOriginal)
  // 30/11/2026 (Nicinha): "faz 406 Kwh com micro inversor telhado cerâmico" saiu como texto PARA A CLIENTE — o micro
  // inversor só valia no comando por placas. Agora "com micro inversor" / "microinversor" / "micro" também faz parte
  // do comando por kWh ou R$ (em qualquer ponto depois do valor): vai para a cotação como micro inversor Deye.
  const mic = /\s+(?:(?:com|e|no|de)\s+)?(?:\d{1,2}\s+|uma?\s+)?micro\s*-?\s*(?:inversor(?:es)?)?(?=\s|[.!]|$)/i.exec(text || '')
  if (mic && /^faz\s/i.test(text || '')) {
    const r = lerComandoIndicacao((text || '').replace(mic[0], ' ').replace(/\s+/g, ' ').trim())
    if (!r || 'erro' in r) return r
    return { ...r, micro: true }
  }
  // 26/11/2026 (Iara): "Faz 300 Kwh Monofásico" saiu como texto — o medidor no fim também faz parte do comando
  const med = /\s+(?:medidor\s+|padr[aã]o\s+)?(mono|bi|tri)f[aá]sic[oa]\b/i.exec(text || '')
  if (med) {
    const r = lerComandoIndicacao((text || '').replace(med[0], ' ').replace(/\s+/g, ' '))
    if (!r || 'erro' in r) return r
    const tipoMed = med[1].toLowerCase()
    return { ...r, medidor: tipoMed === 'mono' ? 'monofásico' : tipoMed === 'bi' ? 'bifásico' : 'trifásico' }
  }
  // 26/11/2026 (Alberto): "... telhado cerâmico" no fim também faz parte do comando
  const tel = /\s+(?:(?:no|em|com|e)\s+)?(?:telhado|estrutura)\s+(?:de\s+|para\s+|pra\s+)?(?:telhado\s+)?([a-zà-ú ]+?)\s*[.!]?$/i.exec(text || '')
  if (tel) {
    const r = lerComandoIndicacao((text || '').slice(0, tel.index))
    if (!r || 'erro' in r) return r
    return { ...r, telhado: tel[1].trim().toLowerCase() }
  }
  // 26/11/2026 (Leila): "Faz 1200 Kwh cerâmico" — o tipo de telhado sozinho, sem a palavra "telhado"
  const telSo = /\s+((?:telha\s+)?(?:cer[aâ]mic[oa]|colonial|fibrocimento|fibro|eternit|amianto|met[aá]lic[oa]|zinco|galvalume|trapezoidal|sandu[ií]che|laje|solo))\s*[.!]?$/i.exec(text || '')
  if (telSo) {
    const r = lerComandoIndicacao((text || '').slice(0, telSo.index))
    if (!r || 'erro' in r) return r
    return { ...r, telhado: telSo[1].trim().toLowerCase() }
  }
  // "faz para 600 reais" / "faz pra 800 kwh" / "faz orçamento de 8 mil reais" = mesmo comando (o dono escreve assim)
  const t = (text || '').trim().replace(/^faz\s+(?:(?:um|o)\s+)?(?:or[çc]amento\s+)?(?:(?:de|para|pra|com)\s+|p\/\s*)?/i, 'faz ')
  const fim = String.raw`\s*(?:h[ií]brido)?\s*[.!]?$`
  // "8 mil" = 8.000
  const val = (n: string, mil?: string) => numero(n) * (mil ? 1000 : 1)
  const reaisAntes = new RegExp(String.raw`^faz\s+r\$\s*([\d.,]+)(\s*mil)?\s*(?:reais|real)?` + fim, 'i').exec(t)
  if (reaisAntes) return { tipo: 'reais', valor: val(reaisAntes[1], reaisAntes[2]) }
  const reaisDepois = new RegExp(String.raw`^faz\s+([\d.,]+)(\s*mil)?\s*(?:reais|real)` + fim, 'i').exec(t)
  if (reaisDepois) return { tipo: 'reais', valor: val(reaisDepois[1], reaisDepois[2]) }
  // 30/11/2026 (dono): "faz 3,76 kwp" = pela potência do sistema (kWp com casas decimais; até 300 kWp)
  const kwp = new RegExp(String.raw`^faz\s+(\d+(?:[.,]\d+)?)\s*kwp` + fim, 'i').exec(t)
  if (kwp) {
    const v = Math.round(parseFloat(kwp[1].replace(',', '.')) * 100) / 100
    if (!(v > 0) || v > 300) return { erro: 'A potência precisa estar entre 0 e 300 kWp (ex.: "faz 3,76 kwp"). Nada foi enviado ao cliente.' }
    return { tipo: 'kwp', valor: v }
  }
  const kwh = new RegExp(String.raw`^faz\s+([\d.,]+)(\s*mil)?\s*(?:kwh|kw\/h|kw|k)` + fim, 'i').exec(t)
  if (kwh) return { tipo: 'kwh', valor: val(kwh[1], kwh[2]) }
  if (/^faz\s+[\d.,]+\s*[.!]?$/i.test(t)) return { erro: 'Faltou a unidade: escreva "faz 800 kwh" (consumo), "faz R$ 800" (valor da conta) ou "faz 3,76 kwp" (potência). Nada foi enviado ao cliente.' }
  return null
}
