import 'server-only'
import { simularCartao } from './card-calc'

/**
 * Motor de cálculo solar — réplica exata do simulador da Kerosolar
 * (https://lp.kerosolar.com.br/simulador/)
 */

export const FATOR_CONVERSAO = 25.41      // R$ por kWh de consumo mensal: valor do sistema = kWh × 25,41 (dono, 2026-11-19; antes 23,00 e 20,87)
export const ECONOMIA_PERCENT_PADRAO = 80 // % de economia (70–85)
export const REAJUSTE_PADRAO = 8          // reajuste anual da energia (%)
export const TARIFA_KWH = 1.22            // R$ por kWh — usado p/ comunicar "atende conta de ~R$ (kWh × 1,22)"
export const MINIMO_KWH = 300             // dono, 01/12/2026: abaixo de 300 kWh vai sempre o kit mínimo (4 × 700 W + 1 micro = 2,8 kWp)
export const MINIMO_KIT_KWH = 300         // menor kit que a Kerosolar oferece (300 kWh)
/**
 * Aviso para consumo abaixo de 300 kWh (dono, 01/12/2026 — "o sistema solar só se justifica se você for precisar de
 * mais energia, como instalar um ar-condicionado; se não for mudar seu perfil de consumo, não vale o investimento").
 */
export const AVISO_CONSUMO_BAIXO = 'ℹ️ *Uma conversa sincera sobre o seu consumo:* hoje você usa menos de 300 kWh por mês, abaixo do que a gente recomenda para energia solar. Por isso o orçamento já vem com o nosso menor kit (2,8 kWp: 4 placas de 700 W com micro inversor). Ele vale a pena se você pretende *aumentar o consumo* — por exemplo, instalar um ar-condicionado, trocar o chuveiro ou o fogão por elétrico, ou se a família vai crescer. Se o seu consumo vai continuar como está, o investimento ainda não compensa, e eu prefiro te dizer isso agora 😊'
export const MINIMO_KIT_PRECO = 7670      // preço fixo do kit mínimo de 300 kWh (R$ 7.670,00)

// 🔒 FAIXAS REALISTAS — trava de segurança contra valor absurdo (código de barras /
// nº de instalação do PDF, erro de OCR). Fora disso NÃO calculamos orçamento.
export const CONSUMO_MIN_KWH = 30
export const CONSUMO_MAX_KWH = 50000      // acima de 50 mil kWh/mês não é conta residencial/comercial comum
export const CONTA_MIN_REAIS = 30
export const CONTA_MAX_REAIS = 100000     // acima de R$ 100 mil/mês → caso atípico, vai pro humano

/** Consumo em kWh é um número confiável (dentro da faixa realista)? */
export function consumoKwhValido(n: number | null | undefined): n is number {
  return typeof n === 'number' && isFinite(n) && n >= CONSUMO_MIN_KWH && n <= CONSUMO_MAX_KWH
}
/** Valor da conta em R$ é confiável (dentro da faixa realista)? */
export function contaReaisValida(n: number | null | undefined): n is number {
  return typeof n === 'number' && isFinite(n) && n >= CONTA_MIN_REAIS && n <= CONTA_MAX_REAIS
}

// 💳 TABELA DE FINANCIAMENTO DO BANCO PARCEIRO.
// O "fator" (valor da parcela por R$ 1,00 financiado) já EMBUTE tudo que o banco cobra:
// taxa de juros, CARÊNCIA de 120 dias (1ª parcela), IOF e seguro prestamista. Por isso
// reproduz EXATAMENTE a tabela do banco — diferente da fórmula PMT pura (que dava parcela
// menor por ignorar carência/IOF/seguro).
//   parcela(prazo) = valorFinanciado × fator(prazo)
export type LinhaFinanciamento = { taxa: number; fator: number }

// Tabela PADRÃO (fallback) — calibrada pela simulação oficial de R$ 20.870,00 (1º venc. 120 dias).
// Pode ser sobrescrita nas Configurações do CRM (chave 'financing_table').
export const TABELA_FINANCIAMENTO_PADRAO: Record<number, LinhaFinanciamento> = {
  24: { taxa: 1.54, fator: 0.0573407 },
  30: { taxa: 1.60, fator: 0.0484193 },
  36: { taxa: 1.65, fator: 0.0425946 },
  48: { taxa: 1.69, fator: 0.0352367 },
  60: { taxa: 1.73, fator: 0.0310968 },
  72: { taxa: 1.82, fator: 0.0290436 },
  84: { taxa: 1.91, fator: 0.0279641 },
  96: { taxa: 1.95, fator: 0.0270057 },
}

// Tabela ATIVA (cache em memória). carregarTabelaFinanciamento() a atualiza a partir das
// Configurações antes de cada cálculo de orçamento; sem config válida usa a tabela padrão.
let _tabelaAtiva: Record<number, LinhaFinanciamento> = { ...TABELA_FINANCIAMENTO_PADRAO }

/** Tabela de financiamento atualmente ativa (a configurada no CRM, ou a padrão). */
export function getTabelaFinanciamento(): Record<number, LinhaFinanciamento> {
  return _tabelaAtiva
}

// Compatibilidade (usos legados): exports sempre refletindo a tabela PADRÃO.
export const TABELA_FINANCIAMENTO = TABELA_FINANCIAMENTO_PADRAO
export const TAXAS_FINANCIAMENTO: Record<number, number> = Object.fromEntries(
  Object.entries(TABELA_FINANCIAMENTO_PADRAO).map(([prazo, v]) => [Number(prazo), v.taxa]),
) as Record<number, number>

/** Converte o JSON salvo nas Configurações em tabela {prazo:{taxa,fator}}.
 *  Formato: { valorReferencia: number, linhas: [{prazo,taxa,parcela}] }.
 *  fator = parcela / valorReferencia — embute juros + carência + IOF + seguro do banco. */
export function parseTabelaFinanciamento(value?: string | null): Record<number, LinhaFinanciamento> | null {
  if (!value) return null
  try {
    const obj = JSON.parse(value) as { valorReferencia?: number; linhas?: { prazo?: number; taxa?: number; parcela?: number }[] }
    const ref = Number(obj?.valorReferencia)
    if (!isFinite(ref) || ref <= 0) return null
    const table: Record<number, LinhaFinanciamento> = {}
    for (const l of obj?.linhas ?? []) {
      const prazo = Number(l?.prazo), taxa = Number(l?.taxa), parcela = Number(l?.parcela)
      if (!isFinite(prazo) || prazo <= 0 || !isFinite(parcela) || parcela <= 0) continue
      table[prazo] = { taxa: isFinite(taxa) ? taxa : 0, fator: parcela / ref }
    }
    return Object.keys(table).length > 0 ? table : null
  } catch { return null }
}

/** Lê a tabela das Configurações (chave 'financing_table') e a ativa (ou volta ao padrão).
 *  Deve ser chamada (await) ANTES dos cálculos de orçamento. */
export async function carregarTabelaFinanciamento(): Promise<void> {
  try {
    const { prisma } = await import('@/lib/prisma')
    const row = await prisma.systemConfig.findUnique({ where: { key: 'financing_table' } })
    _tabelaAtiva = parseTabelaFinanciamento(row?.value) ?? { ...TABELA_FINANCIAMENTO_PADRAO }
  } catch {
    _tabelaAtiva = { ...TABELA_FINANCIAMENTO_PADRAO }
  }
}

/** Parcela de financiamento (R$) para um valor e prazo, usando a tabela ATIVA
 *  (já com taxa + carência de 120 dias + IOF + seguro embutidos no fator). */
export function parcelaFinanciamento(valor: number, prazo: number): number {
  const f = _tabelaAtiva[prazo]
  if (!f || valor <= 0) return 0
  return valor * f.fator
}

export type SolarResult = {
  contaReais: number
  consumoKwh: number
  valorSistema: number
  economiaMensal: number
  economiaAnual: number
  paybackAnos: number
  economia5Anos: number
  economia30Anos: number
  roiPercent: number
  vsPoupanca: number
  financiamento: { prazo: number; parcela: number; taxa: number }[]
  menorParcela: number
  economiaImediata: number   // conta atual − menor parcela (economia já no 1º mês)
  baixoConsumo: boolean      // consumo < 250 kWh → solar sozinho economiza pouco
  hibrido?: boolean          // sistema HÍBRIDO (com bateria) — valor = fórmula × 240%
  transformador?: boolean    // medidor MONOFÁSICO → o valor já inclui o transformador (R$ 600)
  consumoConta?: number      // kWh/mês lidos da CONTA que o cliente mandou (aparece no orçamento)
}

// Observações exatamente como na página do simulador
export const OBSERVACOES = {
  sistema: 'O valor do sistema solar é calculado com base na sua conta de luz. Pode ser ajustado conforme o projeto.',
  financiamento: 'As parcelas e taxas são simuladas com base em valores médios de mercado. O valor final da parcela pode sofrer modificações de acordo com o perfil de crédito do cliente.',
  carencia: 'Carência de 120 dias: você começa a economizar na conta de luz antes de pagar a primeira parcela!',
  comparacao: 'Você começa a economizar desde o primeiro mês! Troque uma conta que só aumenta por uma parcela fixa.',
  disclaimer: 'Simulação baseada em dados informados. Os resultados reais podem variar conforme concessionária, localização, tipo de sistema e aprovação de crédito.',
}

/** kWh → R$ (R$1000 = 800 kWh). */
export function kwhParaReais(kwh: number): number {
  return kwh * TARIFA_KWH
}
/** R$ → kWh. */
export function reaisParaKwh(reais: number): number {
  return reais / TARIFA_KWH
}

/**
 * Núcleo do cálculo. valorSistema é informado explicitamente:
 * - quando o cliente dá kWh:   valorSistema = kWh × FATOR_CONVERSAO (R$ 25,41)
 * - quando o cliente dá R$:    converte p/ kWh (R$ ÷ 1,22) e valorSistema = kWh × FATOR_CONVERSAO
 * contaReais (a conta em R$) é usada para a ECONOMIA.
 */
function calcularCore(
  contaReais: number,
  valorSistema: number,
  consumoKwh: number,
  opts: { economiaPercent?: number; reajuste?: number; semPiso?: boolean } = {},
): SolarResult {
  // 🚫 PISO: nenhum sistema sai abaixo do kit mínimo (R$ 7.670). A fórmula kWh × FATOR_CONVERSAO só
  //    alcança esse valor em ~302 kWh (com R$ 25,41), então consumos menores cairiam abaixo do piso — o que
  //    não pode acontecer. Abaixo do piso, usa o piso (e payback/parcelas recalculam por ele).
  //    Exceção: valor REAL da venda digitado pelo atendente (semPiso) — vale o que ele digitou.
  valorSistema = opts.semPiso ? Math.round(valorSistema) : Math.max(Math.round(valorSistema), MINIMO_KIT_PRECO)

  const economiaPercent = Math.min(100, Math.max(0, opts.economiaPercent ?? ECONOMIA_PERCENT_PADRAO))
  const reajuste = opts.reajuste ?? REAJUSTE_PADRAO

  const economiaMensal = contaReais * (economiaPercent / 100)
  const economiaAnual = economiaMensal * 12
  const paybackAnos = economiaAnual > 0 ? Math.round((valorSistema / economiaAnual) * 10) / 10 : 0

  let economia5Anos = 0, acc5 = economiaAnual
  for (let i = 0; i < 5; i++) { economia5Anos += acc5; acc5 *= 1 + reajuste / 100 }

  let economia30Anos = 0, acc30 = economiaAnual
  for (let i = 0; i < 30; i++) { economia30Anos += acc30; acc30 *= 1 + reajuste / 100 }

  const roiPercent = valorSistema > 0 ? ((economia30Anos - valorSistema) / valorSistema) * 100 : 0

  let rendimentoPoupanca = 0, invPoup = valorSistema
  for (let i = 0; i < 30; i++) { rendimentoPoupanca += invPoup * 0.05; invPoup *= 1.05 }
  const vsPoupanca = rendimentoPoupanca > 0 ? Math.round(economia30Anos / rendimentoPoupanca) : 0

  const financiamento = Object.keys(_tabelaAtiva).map(Number).sort((a, b) => a - b).map((prazo) => ({
    prazo, taxa: _tabelaAtiva[prazo].taxa, parcela: parcelaFinanciamento(valorSistema, prazo),
  }))
  const menorParcela = Math.min(...financiamento.map((f) => f.parcela).filter((p) => p > 0))

  const economiaImediata = Math.max(0, contaReais - menorParcela)

  return {
    contaReais: Math.round(contaReais),
    consumoKwh: Math.round(consumoKwh),
    valorSistema,
    economiaMensal: Math.round(economiaMensal),
    economiaAnual: Math.round(economiaAnual),
    paybackAnos,
    economia5Anos: Math.round(economia5Anos),
    economia30Anos: Math.round(economia30Anos),
    roiPercent: Math.round(roiPercent),
    vsPoupanca,
    financiamento: financiamento.map((f) => ({ ...f, parcela: Math.round(f.parcela * 100) / 100 })),
    menorParcela: Math.round(menorParcela * 100) / 100,
    economiaImediata: Math.round(economiaImediata * 100) / 100,
    baixoConsumo: Math.round(consumoKwh) < MINIMO_KWH,
  }
}

/** Cliente informou a CONTA em R$ → converte pra kWh (÷ tarifa) e o sistema = kWh × FATOR_CONVERSAO. */
export function calcularSolar(contaReais: number, opts?: { economiaPercent?: number; reajuste?: number }): SolarResult {
  const kwh = reaisParaKwh(contaReais)           // R$ → kWh (÷ 1,22)
  return calcularCore(contaReais, Math.round(kwh * FATOR_CONVERSAO), kwh, opts)
}

/** Cliente informou o CONSUMO em kWh → sistema = kWh × FATOR_CONVERSAO; conta = kWh × tarifa (para a economia). */
export function calcularSolarPorKwh(kwh: number, opts?: { economiaPercent?: number; reajuste?: number }): SolarResult {
  return calcularCore(kwhParaReais(kwh), Math.round(kwh * FATOR_CONVERSAO), kwh, opts)
}

/**
 * 💰 VALOR REAL DA VENDA (pedido do dono, 16/11/2026): o projeto mudou (mais placas, outro kit...) e o
 * atendente digita o valor de verdade no campo "Valor da venda". A simulação mantém a conta/consumo do
 * cliente e recalcula payback, economia e parcelas por esse valor (sem o piso do kit mínimo).
 */
export function ajustarValorVenda(r: SolarResult, valor: number): SolarResult & { valorManual: true } {
  const novo = calcularCore(r.contaReais, valor, r.consumoKwh, { semPiso: true })
  return { ...novo, hibrido: r.hibrido, transformador: r.transformador, consumoConta: r.consumoConta, valorManual: true }
}

/** 🔋 Regra do dono (2026-11-11): equipamento HÍBRIDO (com bateria) = fórmula padrão × 240%.
 *  Recalcula payback, economia e parcelas pelo novo valor do sistema. */
export const FATOR_HIBRIDO = 2.4
export function aplicarHibrido(r: SolarResult, opts?: { economiaPercent?: number; reajuste?: number }): SolarResult {
  if (r.hibrido) return r
  // o transformador (medidor monofásico) não entra no multiplicador: sai antes e volta depois
  const semTrafo = r.valorSistema - (r.transformador ? TRANSFORMADOR_PRECO : 0)
  const h: SolarResult = { ...calcularCore(r.contaReais, Math.round(semTrafo * FATOR_HIBRIDO), r.consumoKwh, opts), hibrido: true, consumoConta: r.consumoConta }
  return r.transformador ? aplicarTransformador(h) : h
}

// ── 🔌 MEDIDOR MONOFÁSICO → TRANSFORMADOR (regra do dono, 16/11/2026) ─────────
// Medidor monofásico exige transformador: o orçamento sobe R$ 600 (valor fixo, somado DEPOIS do piso do kit
// mínimo e DEPOIS do multiplicador do híbrido — o transformador não é multiplicado).
export const TRANSFORMADOR_PRECO = 600

export type Medidor = 'monofásico' | 'bifásico' | 'trifásico'

/** Lê o tipo de medidor de um texto (conta lida, resposta do cliente). Mais de um tipo no mesmo texto
 *  ("é monofásico ou bifásico?") é dúvida, não informação → null. */
export function detectarMedidor(texto: string | null | undefined): Medidor | null {
  const t = (texto || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  if (/\bnao\b[^.!?\n]{0,20}(mono|bi|tri)fas/.test(t)) return null   // "não é monofásico" não informa o tipo
  const achados: Medidor[] = []
  if (/\bmonofas/.test(t)) achados.push('monofásico')
  if (/\bbifas/.test(t)) achados.push('bifásico')
  if (/\btrifas/.test(t)) achados.push('trifásico')
  return achados.length === 1 ? achados[0] : null
}

/** Troca o valor do sistema e refaz só o que depende dele (retorno, ROI, parcelas). Economia não muda. */
function comValorSistema(r: SolarResult, valorSistema: number): SolarResult {
  const paybackAnos = r.economiaAnual > 0 ? Math.round((valorSistema / r.economiaAnual) * 10) / 10 : 0
  const roiPercent = valorSistema > 0 ? Math.round(((r.economia30Anos - valorSistema) / valorSistema) * 100) : 0
  let rendimentoPoupanca = 0, inv = valorSistema
  for (let i = 0; i < 30; i++) { rendimentoPoupanca += inv * 0.05; inv *= 1.05 }
  const vsPoupanca = rendimentoPoupanca > 0 ? Math.round(r.economia30Anos / rendimentoPoupanca) : 0
  const financiamento = Object.keys(_tabelaAtiva).map(Number).sort((a, b) => a - b).map((prazo) => ({
    prazo, taxa: _tabelaAtiva[prazo].taxa, parcela: Math.round(parcelaFinanciamento(valorSistema, prazo) * 100) / 100,
  }))
  const menorParcela = Math.min(...financiamento.map((f) => f.parcela).filter((p) => p > 0))
  return {
    ...r, valorSistema, paybackAnos, roiPercent, vsPoupanca, financiamento, menorParcela,
    economiaImediata: Math.max(0, Math.round((r.contaReais - menorParcela) * 100) / 100),
  }
}

/** Soma o transformador ao orçamento (uma vez só). */
export function aplicarTransformador(r: SolarResult): SolarResult {
  if (r.transformador) return r
  return { ...comValorSistema(r, r.valorSistema + TRANSFORMADOR_PRECO), transformador: true }
}

/** Aplica o transformador quando o medidor é monofásico; nos outros casos devolve o orçamento como está. */
export function ajustarPorMedidor(r: SolarResult, medidor: string | null | undefined): SolarResult {
  return detectarMedidor(medidor) === 'monofásico' ? aplicarTransformador(r) : r
}

// ── 💵 À VISTA: 5% de desconto (regra do dono) ────────────────────────────────
export const DESCONTO_A_VISTA = 0.05
export function valorAVista(valorSistema: number): number {
  return Math.round(valorSistema * (1 - DESCONTO_A_VISTA) * 100) / 100
}
/** Linha única com o valor à vista (usada na resposta direta e no fim do orçamento de quem pediu à vista). */
export function linhaAVista(valorSistema: number): string {
  return `💵 *À vista (5% de desconto): ${brl(valorAVista(valorSistema))}*`
}
/** Resposta para "tem desconto à vista?" (regra do dono, 16/11/2026): só tira os 5% e mostra o valor —
 *  sem perguntar se quer o cálculo e sem repetir o orçamento. */
export function respostaAVista(valorSistema: number | null, contaEmAnalise = false): string {
  if (valorSistema && valorSistema > 0) {
    return `No pagamento à vista você tem *5% de desconto* 😊\n\n🔆 Sistema: ${brl(valorSistema)}\n${linhaAVista(valorSistema)}`
  }
  return contaEmAnalise
    ? 'Sim! 😊 No pagamento à vista você tem *5% de desconto*. Já estou vendo a sua conta e te passo o valor com o desconto.'
    : 'Sim! 😊 No pagamento à vista você tem *5% de desconto*. Me manda a sua conta de luz (foto ou PDF) ou o consumo em kWh que eu já te passo o valor com o desconto.'
}

/** Cliente pediu equipamento híbrido / com bateria? */
export function pedeHibrido(texto: string): boolean {
  const t = (texto || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  return /\bhibrid\w*|\bbateria\w*|\bbackup\b|armazenamento de energia/.test(t)
}

/** Cliente pediu explicitamente ON GRID (ligado à rede, sem bateria)? — 23/11/2026 (Valessa: pediu híbrido
 *  antes e depois "instalação on grid"; o orçamento saiu híbrido). */
export function pedeOnGrid(texto: string): boolean {
  const t = (texto || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  return /\bon[\s-]?grid\b|sem bateria|ligado a rede|conectado a rede/.test(t) && !pedeHibrido(t.replace(/sem bateria/g, ''))
}

const brl = (n: number) => 'R$ ' + n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

// ── 💰 ENTRADA / SINAL ────────────────────────────────────────────────────────
/** Detecta pedido de entrada/sinal, valor (se informado) e pedido de REMOVER a entrada. */
export function extrairEntrada(text: string): { intent: boolean; valor: number | null; remover: boolean } {
  const t = (text || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  // remover/zerar a entrada: "sem entrada", "não quero (dar) entrada", "tirar/remover a entrada", "sem sinal"
  const remover = /\bsem (entrada|sinal)\b|n[aã]o (quero|vou|pretendo)\s+(dar\s+)?(entrada|sinal)|(tira|tirar|remov|remover|zera|zerar|cancela|cancelar)\w*\s+(a\s+)?(entrada|sinal)|sem dar (entrada|sinal)/.test(t)
  const intent = /\b(sinal|entrada)\b|dar (uma |um )?(entrada|sinal)|de entrada|com entrada|adiantar|adiantamento/.test(t)
  let valor: number | null = null
  const mil = t.match(/([\d.,]+)\s*mil\b/)
  if (mil) valor = parseBrNumber(mil[1]) * 1000
  else {
    const m = t.match(/r\$\s*([\d.,]+)/) || t.match(/([\d.,]+)\s*reais/) || t.match(/([\d.,]+)/)
    if (m) valor = parseBrNumber(m[1])
  }
  if (valor != null && (!isFinite(valor) || valor < 50 || valor > 1_000_000)) valor = null
  return { intent, valor, remover }
}

/** 🏦 Simulação de FINANCIAMENTO de um valor (comando "simula financiamento valor X", 24/11/2026):
 *  todos os prazos da tabela ativa. Chame carregarTabelaFinanciamento() antes. */
export function simulacaoFinanciamentoTexto(valor: number): string {
  const tabela = getTabelaFinanciamento()
  const linhas = Object.keys(tabela).map(Number).sort((a, b) => a - b)
    .map((p) => `• ${p}x de *${brl(parcelaFinanciamento(valor, p))}*`).join('\n')
  return (
`🏦 *SIMULAÇÃO DE FINANCIAMENTO*

💰 Valor: *${brl(valor)}*

💳 *Parcelas* (1ª só daqui a 120 dias):
${linhas}

_Simulação — valores podem variar conforme as taxas e a aprovação de crédito._`
  )
}

/** 💳 Simulação no CARTÃO de um valor, de 2x até 24x (comando "simula cartão de R$ X", 24/11/2026). */
export function simulacaoCartaoTexto(valor: number): string {
  const linhas: string[] = []
  for (let n = 2; n <= 24; n++) {
    const s = simularCartao(valor, n)
    if (!s) continue
    linhas.push(s.semJuros
      ? `• *${n}x de ${brl(s.parcela)}* _(sem juros)_ ✅`
      : `• *${n}x de ${brl(s.parcela)}* — total ${brl(s.total)}`)
  }
  return (
`💳 *SIMULAÇÃO NO CARTÃO DE CRÉDITO*

💰 Valor: *${brl(valor)}*

${linhas.join('\n')}

_Simulação — as taxas e valores podem ser atualizados a qualquer momento._`
  )
}

/** Mensagem de financiamento COM ENTRADA: financia (valorSistema − entrada) e mostra 3 prazos. */
export function financiamentoEntradaTexto(valorSistema: number, entrada: number): string {
  const financiado = Math.max(0, valorSistema - entrada)
  const tabela = getTabelaFinanciamento()
  const prazos = Object.keys(tabela).map(Number).sort((a, b) => a - b)
  const longo = prazos[prazos.length - 1]
  const medio = prazos.includes(60) ? 60 : prazos[Math.floor(prazos.length / 2)]
  const curto = prazos.includes(36) ? 36 : prazos[0]
  const sel = [longo, medio, curto].filter((p, i, a) => a.indexOf(p) === i)
  const linhas = sel.map((p) => `• ${p}x de *${brl(parcelaFinanciamento(financiado, p))}*`).join('\n')
  return (
`💰 *FINANCIAMENTO COM ENTRADA*

🔆 Sistema: ${brl(valorSistema)}
💵 Entrada: *${brl(entrada)}*
📉 Valor financiado: *${brl(financiado)}*

💳 *Parcelas* (1ª só daqui a 120 dias):
${linhas}

_Valores podem variar conforme o projeto e a aprovação de crédito._`
  )
}

/** ENTRADA informada → FINANCIAMENTO e CARTÃO, AMBOS sobre o SALDO (sistema − entrada), numa
 *  mensagem só (decisão do dono, 2026-11-05). `cartaoPrazos` padrão: 3x (sem juros), 12x, 24x. */
export function entradaCompletaTexto(valorSistema: number, entrada: number, cartaoPrazos: number[] = [3, 12, 24]): string {
  const saldo = Math.max(0, Math.round((valorSistema - entrada) * 100) / 100)
  if (saldo <= 0) {
    return `💵 Com entrada de *${brl(entrada)}* o sistema (${brl(valorSistema)}) fica *quitado* — não sobra saldo pra financiar 😊 À vista tem *5% de desconto*!`
  }
  const tabela = getTabelaFinanciamento()
  const prazos = Object.keys(tabela).map(Number).sort((a, b) => a - b)
  const longo = prazos[prazos.length - 1]
  const medio = prazos.includes(60) ? 60 : prazos[Math.floor(prazos.length / 2)]
  const curto = prazos.includes(36) ? 36 : prazos[0]
  const fin = [longo, medio, curto].filter((p, i, a) => p && a.indexOf(p) === i)
    .map((p) => `• ${p}x de *${brl(parcelaFinanciamento(saldo, p))}*`).join('\n')
  const cart = [...new Set(cartaoPrazos)].filter((n) => n >= 1 && n <= 24).sort((a, b) => a - b)
    .map((n) => simularCartao(saldo, n)).filter((s): s is NonNullable<typeof s> => !!s)
    .map((s) => s.semJuros
      ? `• *${s.parcelas}x de ${brl(s.parcela)}* _(sem juros)_ ✅`
      : `• *${s.parcelas}x de ${brl(s.parcela)}* — total ${brl(s.total)}`).join('\n')
  return (
`💵 *PAGAMENTO COM ENTRADA*

🔆 Sistema: ${brl(valorSistema)}
💵 Entrada: *${brl(entrada)}*
📉 Saldo: *${brl(saldo)}*

🏦 *FINANCIAMENTO do saldo* (1ª parcela só daqui a 120 dias):
${fin}

💳 *CARTÃO do saldo*:
${cart}

_Simulação — valores podem variar conforme o projeto, as taxas e a aprovação de crédito._`
  )
}

/** Resumo COMPLETO para a IA (todos os dados do simulador + observações). */
export function resumoParaIA(r: SolarResult): string {
  const fin = r.financiamento.map((f) => `${f.prazo}x de ${brl(f.parcela)} (${f.taxa}% a.m.)`).join('; ')
  return [
    `Conta de luz: ${brl(r.contaReais)}/mês (~${r.consumoKwh} kWh)`,
    `Valor do sistema (instalado e homologado): ${brl(r.valorSistema)}`,
    `Economia mensal: ${brl(r.economiaMensal)} | anual: ${brl(r.economiaAnual)}`,
    `Payback: ${r.paybackAnos} anos`,
    `Economia em 5 anos: ${brl(r.economia5Anos)} | em 30 anos: ${brl(r.economia30Anos)}`,
    `ROI em 30 anos: ${r.roiPercent}% (${r.vsPoupanca}x mais que a poupança)`,
    `Financiamento (carência até 120 dias): ${fin}`,
    r.economiaImediata > 0
      ? `Menor parcela: ${brl(r.menorParcela)} — economia imediata vs conta atual: ${brl(r.economiaImediata)}/mês`
      : `Menor parcela: ${brl(r.menorParcela)} — ATENÇÃO: a parcela fica ACIMA da conta de luz atual; É PROIBIDO dizer que a parcela é menor que a conta ou que o cliente economiza desde o 1º mês`,
    ...(r.hibrido ? ['Sistema HÍBRIDO (com bateria): o valor já inclui o banco de baterias (fórmula padrão × 240%)'] : []),
    ...(r.transformador ? [`Medidor MONOFÁSICO: o valor do sistema JÁ INCLUI o transformador (${brl(TRANSFORMADOR_PRECO)})`] : []),
    `Pagamento à vista (5% de desconto): ${brl(valorAVista(r.valorSistema))}`,
    `OBSERVAÇÕES: ${OBSERVACOES.financiamento} ${OBSERVACOES.carencia} ${OBSERVACOES.disclaimer}`,
  ].join('. ')
}

/** Orçamento formatado (estilo WhatsApp) — limpo e comercial, negrito (*..*) nos pontos-chave. */
export function orcamentoTexto(r: SolarResult): string {
  // Mostra só 3 prazos pra não poluir: o de menor parcela (mais longo) + 60x + 36x
  const ord = [...r.financiamento].sort((a, b) => a.prazo - b.prazo)
  const longo = ord[ord.length - 1]
  const medio = ord.find((f) => f.prazo === 60) ?? ord[Math.floor(ord.length / 2)]
  const curto = ord.find((f) => f.prazo === 36) ?? ord[0]
  const planos = [longo, medio, curto]
    .filter((f, i, a) => f && a.findIndex((x) => x.prazo === f.prazo) === i)
    .map((f) => `• ${f.prazo}x de *${brl(f.parcela)}*`)
    .join('\n')

  // Consumo abaixo do kit mínimo → o kit gera MAIS do que ele usa. Vira argumento de venda:
  // conforto (mais ar-condicionado) e transferência do excedente p/ outro medidor da mesma concessionária.
  const obsExcedente = r.baixoConsumo
    ? `\n\n${AVISO_CONSUMO_BAIXO}`
    : ''

  // Regra do dono (2026-11-11): só afirma que a parcela fica menor que a conta quando isso é VERDADE
  // (no híbrido, por exemplo, a parcela costuma ficar acima da conta).
  const linhaParcelaVsConta = r.economiaImediata > 0
    ? `\n\n✅ *Já no 1º mês a parcela fica menor que a sua conta de luz* — você economiza ${brl(r.economiaImediata)}/mês desde o começo.`
    : ''

  // Regra do dono (16/11/2026): quando o cliente MANDA A CONTA, o orçamento diz quantos kWh ele precisa.
  // 19/11/2026: a frase mostra que é a MÉDIA lida da conta (pedido do dono: "mostra o resultado dessa média").
  const linhaKwh = r.consumoConta && r.consumoConta > 0
    ? `\n📈 *Pela sua conta, a sua média de consumo é de ${Math.round(r.consumoConta).toLocaleString('pt-BR')} kWh por mês*${
        r.consumoConta < r.consumoKwh ? ` _(o menor sistema que fazemos gera ${r.consumoKwh.toLocaleString('pt-BR')} kWh por mês)_` : ''}\n`
    : ''
  // Medidor monofásico: o transformador já está somado no valor (regra do dono, 16/11/2026).
  const linhaTrafo = r.transformador
    ? `\n_Seu medidor é monofásico: o valor já inclui o transformador (${brl(TRANSFORMADOR_PRECO)})._`
    : ''

  return (
`☀️ *ORÇAMENTO SOLAR${r.hibrido ? ' HÍBRIDO 🔋' : ''} · KEROSOLAR*
${linhaKwh}
🔆 *Sistema ${r.hibrido ? 'híbrido (com bateria)' : 'completo'}: ${brl(r.valorSistema)}*
_Instalado e homologado, pronto pra gerar energia${r.hibrido ? ' — e com bateria pra manter a casa funcionando quando faltar luz' : ''}._${linhaTrafo}

📊 *Seus números*
• Conta de luz hoje: ${brl(r.contaReais)}/mês
• Economia: *${brl(r.economiaMensal)}/mês*
• Retorno do investimento: *${r.paybackAnos.toLocaleString('pt-BR')} anos*
• Em 30 anos você economiza *${brl(r.economia30Anos)}*

💳 *Financiamento* — 1ª parcela só daqui a 120 dias:
${planos}${linhaParcelaVsConta}${obsExcedente}

📄 *Pra um orçamento 100% certo, o ideal é a sua conta de luz* — o cálculo é feito pela *média anual de kWh* (e não por um mês só). Se ainda não enviou, me manda a conta (foto ou PDF) que sai perfeito! E se quiser uma marca específica de painel/inversor, é só falar 😊

_Valores podem variar conforme o projeto e a aprovação de crédito._`
  )
}

// ── Extração de valor da mensagem do cliente ──────────────────────────────────
function parseBrNumber(s: string): number {
  s = s.trim().replace(/\s/g, '')
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.')        // 1.250,50 → 1250.50
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '')        // 1.250 → 1250
  return parseFloat(s) || 0
}

/** Tenta extrair consumo (kWh) e/ou valor (R$) de um texto livre. Retorna ambos quando disponíveis. */
// 1 painel/placa/módulo ≈ 60 kWh/mês (regra comercial KeroSolar)
const KWH_POR_PAINEL = 60

/** VÁRIOS valores pedidos de uma vez (regra do dono, 24/11/2026 — Harry: "conta que gira entorno de 500/600,00"):
 *  "500/600", "500 ou 600", "entre 500 e 600", "500 a 600", "500-600 kwh", "500, 600 e 700".
 *  Devolve os valores em ORDEM CRESCENTE (o menor primeiro) e a unidade; menos de 2 valores → null. */
export function extrairVariosValores(text: string): { tipo: 'kwh' | 'reais'; valores: number[] } | null {
  const t = (text || '').toLowerCase().replace(/r\$\s*/g, '')
  const NUM = String.raw`\d{2,3}(?:\.\d{3})*(?:,\d{1,2})?|\d{2,5}(?:,\d{1,2})?`
  const SEP = String.raw`\s*(?:\/|\bou\b|\ba\b|\bate\b|\baté\b|\be\b|-|–|,)\s*`
  const re = new RegExp(String.raw`(?:entre\s+)?(${NUM})((?:${SEP}(?:${NUM}))+)`, 'i')
  const m = re.exec(t)
  if (!m) return null
  const todos = [m[1], ...(m[2].match(new RegExp(NUM, 'g')) ?? [])].map(parseBrNumber)
  const depois = t.slice(m.index + m[0].length, m.index + m[0].length + 25)
  const antes = t.slice(Math.max(0, m.index - 40), m.index)
  const ehKwh = /^\s*(kwh|kw\s*\/?\s*h|kw|k)\b/.test(depois) || (/consumo|kwh|kw\b/.test(antes) && !/conta|fatura|reais|pago|pagar/.test(antes))
  const valores = [...new Set(todos.filter((v) => (ehKwh ? consumoKwhValido(v) : contaReaisValida(v))))].sort((a, b) => a - b)
  if (valores.length < 2 || valores.length > 4) return null
  return { tipo: ehKwh ? 'kwh' : 'reais', valores }
}

export function extrairConsumo(text: string): { reais?: number; kwh?: number } {
  const t = text.toLowerCase()
  // ⚠️ Comparação com CONCORRENTE ("recebi um orçamento R$ X mais barato", "outra empresa")
  // → o valor citado é o PREÇO do concorrente, NÃO o consumo/conta do cliente. Não extrai nada.
  if (/mais barato|mais em conta|bem barato|concorrent|outra empresa|outro or[çc]amento|outro lugar/i.test(t)) return {}
  // ⚠️ Prospecção / oferta de serviço PARA a empresa (vendedor, não cliente)
  // → números citados são exemplos de negócio, não consumo. Não extrai nada.
  if (/projeto\s+\d+\s+dias|vender.*projetos|n[aã]o\s+vender\s+nada|garantia\s+em\s+contrato|treinamento\s+comercial|plano\s+de\s+sa[úu]de|bot\s+de\s+atendimento|agência\s+de\s+marketing|bate\s+papo\s+sem\s+compromisso.*para\s+te\s+mostrar|ajudamos\s+mais\s+de\s+\d+|trabalho\s+com\s+projetos\s+e\s+homologa|engenheiro\s+eletricista|usinas\s+fotovoltaicas|terceirizam\s+(esse|o)\s+processo|equipe\s+pr[oó]pria\s+de\s+engenharia|instala[cç][aã]o\s+fotovoltaica|integrador\s+solar|condi[cç][oõ]es\s+de\s+parceria|buscando\s+parceiros|parceiros\s+instaladores|documenta[cç][aã]o\s+t[eé]cnica|tr[aâ]mites\s+junto\s+[aà]s\s+concession|foque\s+em\s+vendas/i.test(t)) return {}
  let kwh: number | undefined
  let reais: number | undefined

  // 1º) CONSUMO em kWh informado pelo cliente — tem PRIORIDADE sobre nº de placas.
  // Unidade: "kwh", "kw/h", "kw h", "quilowatt", e também "kw"/"k" colados ao número
  // (cliente escreve "700kw"/"700k"). A faixa realista (>=30 kWh) filtra potência tipo "5kw".
  {
    const reUni = /([\d.,]+)\s*(kwh|kw\s*\/?\s*h|quilowatts?|kw|k)\b/i
    // Se o cliente disser "quero/preciso/gostaria … N", prioriza ESSE valor (o desejado).
    // Ex.: "hoje o consumo é 500kw, mas QUERO 700kw" → usa 700, não 500.
    const reWant = /(?:quero|queria|quer|preciso|gostaria|pretendo|desejo)[^\d]{0,25}([\d.,]+)\s*(kwh|kw\s*\/?\s*h|quilowatts?|kw|k)\b/i
    const m = t.match(reWant) || t.match(reUni)
    if (m) { const k = parseBrNumber(m[1]); if (consumoKwhValido(k)) kwh = k }
    // Número SEM unidade mas em contexto de consumo/energia: "meu consumo é 160", "chegou até 300",
    // "fica em 250", "consumo de 400". Só aceita se não tiver reais (R$) no texto e valor ≥30.
    if (!kwh && !/r\$/.test(t)) {
      const reConsumoCtx = /(?:consumo|kwh|kilowatt|energia|gasto\s+de\s+luz|conta\s+de\s+luz)[^\d]{0,30}([\d.,]+)|(?:chegou?|chega|fica|ficou|é\s+de|foi\s+de|est[aá]\s+em|media|m[eé]dia)\s+(?:[^\d]{0,10})?([\d.,]+)/i
      const mc = t.match(reConsumoCtx)
      if (mc) { const k = parseBrNumber(mc[1] ?? mc[2]); if (consumoKwhValido(k) && k <= 2000) kwh = k }
    }
  }

  // 📅 CONSUMO ANUAL → dividir por 12 para achar o MENSAL (que é o tamanho do kit).
  // Ex.: cliente diz "9600 kWh no ano" → 9600 ÷ 12 = 800 kWh/mês. Só quando o texto
  // indica que a média/consumo é ANUAL ("por ano", "ao ano", "anual", "/ano", "no ano").
  if (kwh && /\b(?:por\s+ano|ao\s+ano|anual|anuais|no\s+ano|\/\s*ano|\bano\b)\b/i.test(t)) {
    const mensal = Math.round(kwh / 12)
    if (consumoKwhValido(mensal)) kwh = mensal
  }

  // 2º) Só se NÃO informou consumo em kWh: pedido por nº de placas/painéis/módulos vira kWh
  // (1 painel = 60 kWh). Ex.: "quero 5 painéis" = 300 kWh. É um chute de tamanho — nunca pode
  // sobrescrever o consumo real ("750/800 kWh, quero 8 placas" usa 800, não as 8 placas).
  if (!kwh) {
    const painelMatch = t.match(/(\d+)\s*(pain[eé]is|painel|placas?|m[oó]dulos?)/)
    if (painelMatch) { const n = parseInt(painelMatch[1], 10); const k = n * KWH_POR_PAINEL; if (consumoKwhValido(k)) kwh = k }
  }

  // Valor da fatura: "Valor a pagar: R$ 294,41" ou "R$ 294,41" ou variações.
  // ÚLTIMO caso: mensagem que é SÓ um número "puro" (ex.: "350", "1.250,50") → interpretamos
  // como o VALOR DA CONTA em reais. A faixa realista (contaReaisValida) descarta números fora
  // de R$30–100.000 (ex.: nº de instalação como "23092440").
  const reaisMatch =
    t.match(/valor\s+a\s+pagar[^0-9]{0,20}([\d.,]+)/) ||
    t.match(/total\s+a\s+pagar[^0-9]{0,20}([\d.,]+)/) ||
    t.match(/r\$\s*([\d.,]+)/) ||
    t.match(/([\d.,]+)\s*reais/) ||
    // "conta que gira em torno de 500" (24/11/2026, Harry): até 40 letras entre a palavra e o número
    t.match(/(?:conta|fatura|gasto|pago|vem|fica|paga)\D{0,40}?([\d.,]+)/) ||
    t.match(/(?:gira|girando|em\s+torno|entorno|por\s+volta|cerca)\D{0,15}?([\d.,]+)/) ||
    // valor dito em frase: "deve ir para 1000", "vai pra 1000", "fica em 1000", "chega a 1000",
    // "deve dar uns 800" — verbo de projeção + (a/para/em/uns/R$) + número. A faixa R$30–100k filtra.
    t.match(/(?:ir|vai|vou|deve|dever[áa]|fica|ficou|ficar|chega|chegou|chegar|sobe|subiu|subir|d[áa]|dar)\s+(?:a |para |pra |pro |em |de |até |uns? |r\$\s*)*([\d.,]+)/) ||
    (/^[\d.,\s]+$/.test(t.trim()) ? t.trim().match(/([\d.,]+)/) : null)
  if (reaisMatch) { const v = parseBrNumber(reaisMatch[1]); if (contaReaisValida(v)) reais = v }

  if (kwh) return { kwh, reais }  // retorna os dois quando kWh encontrado
  if (reais) return { reais }
  return {}
}
