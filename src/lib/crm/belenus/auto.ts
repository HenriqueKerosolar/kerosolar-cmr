import { AVISO_CONSUMO_BAIXO } from '../solar-calc'
import 'server-only'
// ⚡ Fase 5 (dono liberou para os clientes, 24/11/2026): o ORÇAMENTO AUTOMÁTICO do motor da IA usa a Belenus.
//   • kWp pela fórmula (consumo ÷ (HSP 4,5 × 30 × 0,8)), kit e cotação = mesma função do "cota belenus";
//   • sucesso → o texto do orçamento usa o VALOR AO CLIENTE da Belenus e o PDF KeroSolar vai logo DEPOIS do texto;
//   • falha/demora (> ~120 s, fila incluída) → o motor manda o orçamento pela fórmula de sempre e avisa o operador.
// Liga/desliga sem deploy: SystemConfig `belenus_auto` ('0' desliga; padrão LIGADO). Sem BELENUS_EMAIL/SENHA → fórmula.

import { prisma } from '@/lib/prisma'
import { ajustarValorVenda } from '../solar-calc'
import { entradaDoLead, montarKitBelenus } from './cotar'
import { dimensionarConsumoKeroSolar, textoNota, TRANSFORMADOR_PRECO, type ResultadoCotacao } from './regras'
import { belenusAlcancavel } from './api'
import { buscarReferencia, orcamentoDaReferencia } from './banco'
import type { OrcamentoSalvo } from './orcamento'

/** Quando o orçamento automático do motor pode ir pela Belenus (o resto fica na fórmula de sempre). */
export function podeUsarBelenusNoOrcamento(c: {
  permitido: boolean; simulador: boolean; hibrido: boolean; ampliacao: boolean; valorVendaFixo: boolean
  kitMinimo: boolean; variosValores: boolean; soTransformador: boolean
}): boolean {
  return c.permitido && !c.simulador && !c.hibrido && !c.ampliacao && !c.valorVendaFixo && !c.kitMinimo
    && !c.variosValores && !c.soTransformador
}

/** O orçamento da fórmula com o VALOR AO CLIENTE da Belenus (parcelas, payback e economia recalculados). */
export function solarComValorBelenus<T extends Parameters<typeof ajustarValorVenda>[0]>(solar: T, valorCliente: number, comTransformador: boolean) {
  // ajustarValorVenda arredonda para reais; o valor mostrado ao cliente fica o exato da Belenus (igual ao PDF)
  return { ...ajustarValorVenda(solar, valorCliente), valorSistema: Math.round(valorCliente * 100) / 100, transformador: comTransformador ? true : undefined, belenus: true as const }
}

/** Tempo máximo de TODA a cotação automática (espera na fila + Belenus). O cliente não pode ficar sem resposta. */
export const LIMITE_AUTO_MS = 120_000

const brl = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

/** Chave `belenus_auto` ('1' ligado, padrão) + credenciais cadastradas. */
export async function belenusAutoLigado(): Promise<{ ligado: boolean; motivo?: string }> {
  if (!process.env.BELENUS_EMAIL?.trim() || !process.env.BELENUS_SENHA) return { ligado: false, motivo: 'BELENUS_EMAIL/BELENUS_SENHA não cadastradas' }
  try {
    const cfg = await prisma.systemConfig.findUnique({ where: { key: 'belenus_auto' } })
    const v = (cfg?.value ?? '').trim()
    if (v === '0' || /^(off|false|nao|não|desligado)$/i.test(v)) return { ligado: false, motivo: 'chave belenus_auto desligada' }
  } catch { /* sem config → padrão ligado */ }
  return { ligado: true }
}

export type OrcamentoAuto =
  | { ok: true; resultado: ResultadoCotacao; valorCliente: number; orcamento: OrcamentoSalvo | null; nota: string }
  | { ok: false; motivo: string }

function comLimite<T>(p: Promise<T>, ms: number): Promise<T> {
  let t: ReturnType<typeof setTimeout> | undefined
  return Promise.race([
    p.finally(() => clearTimeout(t)),
    new Promise<T>((_, rej) => { t = setTimeout(() => rej(new Error(`a Belenus passou de ${Math.round(ms / 1000)} s`)), ms) }),
  ])
}

/**
 * Cota na Belenus para o orçamento automático. NUNCA lança: devolve { ok:false, motivo } para o motor mandar a
 * fórmula. `cf` = customFields JÁ atualizados nesta rodada (medidor/cidade lidos agora ainda não estão no banco).
 */
/** Menor kit da KeroSolar (dono, 01/12/2026): 4 placas de 700 W + 1 micro inversor = 2,8 kWp (≈ 300 kWh/mês). */
export const KIT_MINIMO = { kwp: 2.8, placas: 4, moduloW: 700 } as const

export async function orcamentoBelenusAuto(p: {
  leadId: string; consumoKwh: number; cf: Record<string, unknown>; limiteMs?: number; agora?: Date
  /** Pedido por placas ("faz orçamento 4 placas de 700W com micro"): quantidade e placa fixas. */
  kit?: { placas: number; moduloW: number | null; micro: boolean; inversorKw?: number }
  /** Comando do operador: true = micro, false = inversor comum (manda mais que o que estiver gravado no lead). */
  micro?: boolean
}): Promise<OrcamentoAuto> {
  const limite = p.limiteMs ?? LIMITE_AUTO_MS
  const inicio = Date.now()
  try {
    if (!(p.consumoKwh > 0)) return { ok: false, motivo: 'sem consumo para dimensionar' }
    const dimC = dimensionarConsumoKeroSolar(p.consumoKwh)
    // 🔽 KIT MÍNIMO (dono, 01/12/2026): "nosso menor kit é de 2,8 kWp, abaixo disso não fazemos; o de 300 kWh é com
    //    1 micro inversor e 4 placas de 700 W". Consumo que dá até 2,8 kWp (≈ 300 kWh) → sempre esse kit.
    if (!p.kit && dimC.kwp <= KIT_MINIMO.kwp + 1e-9) p = { ...p, kit: { placas: KIT_MINIMO.placas, moduloW: KIT_MINIMO.moduloW, micro: true } }
    const dim = p.kit
      ? { kwp: Math.round(p.kit.placas * (p.kit.moduloW ?? 620)) / 1000, placas: p.kit.placas }
      : dimC
    const lead = await prisma.lead.findUnique({ where: { id: p.leadId }, select: { contact: { select: { name: true, phone: true, whatsappId: true, email: true, customFields: true } } } })
    const entrada = { ...entradaDoLead(dim.kwp, p.cf, lead?.contact, { micro: p.kit?.micro ?? p.micro }), ...(p.kit ? { placas: p.kit.placas, moduloW: p.kit.moduloW, ...(p.kit.inversorKw ? { inversorKw: p.kit.inversorKw } : {}) } : {}) }
    // 1º Belenus ao vivo (pelo CRM aberto no navegador / proxy); fora do alcance ou falhou → banco de referência
    let resultado: ResultadoCotacao | null = null
    let motivoBelenus = ''
    // Ordem do dono (24/11/2026): tem acesso → SEMPRE Belenus ao vivo; sem acesso → orçamento do banco (mesma
    // potência ou a mais próxima, com os dados deste cliente); sem nenhum → texto pela fórmula (quem chama).
    if (belenusAlcancavel()) {
      try {
        resultado = await comLimite(montarKitBelenus(entrada, { esperaMaxMs: limite }), limite)
        if (resultado.valorCliente == null || !(resultado.valorCliente > 0)) {
          motivoBelenus = resultado.avisos.find((a) => /Total não lido/.test(a)) ?? 'a Belenus não devolveu o total'
          resultado = null
        }
      } catch (e) { motivoBelenus = e instanceof Error ? e.message : String(e) }
    } else motivoBelenus = 'nenhum CRM aberto no navegador para falar com a Belenus'
    let doBanco = false
    if (!resultado) {
      const ref = await buscarReferencia(entrada, dim.placas)
      if (!ref) return { ok: false, motivo: `${motivoBelenus}; sem orçamento de referência perto de ${dim.placas} placas no banco` }
      resultado = orcamentoDaReferencia(ref, entrada, TRANSFORMADOR_PRECO)
      doBanco = true
      console.log('[belenus auto] usando banco (%s): %d placas de %s', motivoBelenus, ref.placas, ref.criadoEm)
    }
    const valorCliente = resultado.valorCliente as number
    resultado.avisos.unshift(`${p.kit ? `Orçamento por PLACAS: ${p.kit.placas} placas${p.kit.moduloW ? ` de ${p.kit.moduloW} W` : ''}${p.kit.micro ? ' com micro inversor' : ''} (${dim.kwp.toLocaleString('pt-BR')} kWp).` : `Orçamento AUTOMÁTICO (IA): consumo ${Math.round(p.consumoKwh)} kWh → ${dim.kwp.toLocaleString('pt-BR')} kWp pela fórmula (HSP 4,5 × 30 × 80%).`}${doBanco ? ` Belenus ao vivo: ${motivoBelenus}.` : ''}`)
    // PDF KeroSolar (mesma geração do "cota belenus"); falha no PDF não derruba o orçamento (vai só o texto)
    let orcamento: OrcamentoSalvo | null = null
    let notaPdf = ''
    try {
      const { gerarOrcamentoDoLead } = await import('./orcamento-cmd')
      orcamento = await gerarOrcamentoDoLead(p.leadId, resultado, p.agora ?? new Date(), { ...p.cf, consumoKwh: p.consumoKwh })
      notaPdf = `\n\n📄 PDF do orçamento ${orcamento.numero} enviado ao cliente (só o PDF, com legenda curta; o texto vai só se o PDF falhar):\n${orcamento.arquivo}`
    } catch (e) {
      notaPdf = `\n\n⚠️ PDF do orçamento não gerado (${e instanceof Error ? e.message : 'erro'}): o cliente recebeu só o texto.`
    }
    const nota = `${textoNota(resultado)}\n\n✅ Enviado ao cliente pelo orçamento automático da IA: ${brl(valorCliente)}.${notaPdf}`
    console.log('[belenus auto] ok em %ds: %s', Math.round((Date.now() - inicio) / 1000), brl(valorCliente))
    return { ok: true, resultado, valorCliente, orcamento, nota }
  } catch (e) {
    const motivo = e instanceof Error ? e.message : String(e)
    console.error('[belenus auto] falhou em %ds: %s', Math.round((Date.now() - inicio) / 1000), motivo)
    return { ok: false, motivo }
  }
}

/** Documento a mandar DEPOIS da resposta de texto (o motor devolve; quem envia é o chamador, como o texto). */
/**
 * Dono (24/11/2026): "é um ou outro e não os dois ao mesmo tempo" → saiu pela Belenus = vai SÓ o PDF, com uma
 * legenda curta (valor, kWp, menor parcela). O texto completo do orçamento fica de RESERVA: se o PDF não sair, ele
 * vai no lugar (o cliente nunca fica sem orçamento).
 */
export type DocumentoDepois = { leadId: string; conversationId: string; arquivo: string; nome: string; caption: string; textoReserva?: string }

/** Legenda curta do PDF. `solar` = orçamento já com o valor da Belenus (parcelas recalculadas). */
export function legendaOrcamento(o: OrcamentoSalvo, solar?: { financiamento?: Array<{ parcela?: number }>; consumoKwh?: number; baixoConsumo?: boolean } | null): string {
  const parcelas = (solar?.financiamento ?? []).map((f) => Number(f.parcela)).filter((p) => p > 0)
  const menor = parcelas.length ? Math.min(...parcelas) : null
  // consumo abaixo de 300 kWh → kit mínimo + conversa sincera (dono, 01/12/2026)
  const baixo = !!solar?.baixoConsumo || (Number(solar?.consumoKwh) > 0 && Number(solar?.consumoKwh) < 300)
  return [
    'Segue o seu orçamento da KeroSolar ☀️',
    '',
    `🔆 Sistema de ${o.kwp.toLocaleString('pt-BR')} kWp, instalado e homologado: *${brl(o.valorCliente)}*`,
    ...(menor ? [`💳 Financiamento a partir de *${brl(menor)}/mês* (1ª parcela só daqui a 120 dias)`] : []),
    '',
    'No PDF estão os equipamentos, a economia, as formas de pagamento e as garantias. Qualquer dúvida, é só me chamar 😊',
    ...(baixo ? ['', AVISO_CONSUMO_BAIXO] : []),
  ].join('\n')
}

export function documentoDoOrcamento(leadId: string, conversationId: string, o: OrcamentoSalvo, extra: { caption?: string; textoReserva?: string } = {}): DocumentoDepois {
  return { leadId, conversationId, arquivo: o.arquivo, nome: `Orcamento-KeroSolar-${o.numero}.pdf`, caption: extra.caption ?? 'Segue o seu orçamento da KeroSolar ☀️', textoReserva: extra.textoReserva }
}

/** Envia o PDF pelo canal da conversa (enviar-arquivo.ts) e grava no histórico. Nunca lança. */
export async function enviarDocumentoDepois(d: DocumentoDepois | null | undefined): Promise<void> {
  if (!d) return
  try {
    const { lerMidiaSalva } = await import('../media')
    const buffer = lerMidiaSalva(d.arquivo)
    if (!buffer) throw new Error('arquivo do PDF não encontrado')
    const conv = await prisma.conversation.findUnique({ where: { id: d.conversationId }, include: { contact: true } })
    if (!conv) throw new Error('conversa não encontrada')
    const { enviarArquivoNaConversa } = await import('../enviar-arquivo')
    // 24/11/2026: a Meta devolveu "(#131000) Something went wrong" (instabilidade) no PDF de 550 kWh → tenta 3
    // vezes (3 s e 8 s entre elas) antes de cair no texto de reserva.
    let ultimoErro = ''
    for (const [i, espera] of [0, 3000, 8000].entries()) {
      if (espera) await new Promise((res) => setTimeout(res, espera))
      const r = await enviarArquivoNaConversa({ leadId: d.leadId, conv, buffer, nome: d.nome, mime: 'application/pdf', caption: d.caption, copiaLocal: d.arquivo, remetente: 'ai' })
      if (r.ok) { ultimoErro = ''; break }
      ultimoErro = r.erro
      console.error('[belenus auto] PDF tentativa %d/3 falhou: %s', i + 1, r.erro)
    }
    if (ultimoErro) throw new Error(ultimoErro)
  } catch (e) {
    const motivo = e instanceof Error ? e.message : String(e)
    console.error('[belenus auto] PDF não enviado:', motivo)
    // só o PDF ia sair → manda o texto do orçamento no lugar (o cliente não pode ficar sem resposta)
    let reserva = ''
    if (d.textoReserva?.trim()) {
      try {
        const { dispatchOutbound } = await import('../flow')
        await dispatchOutbound(d.conversationId, d.textoReserva, undefined, 'ai', undefined, true)
        reserva = ' Foi enviado o texto do orçamento no lugar.'
      } catch (e2) { reserva = ` O texto de reserva também falhou (${e2 instanceof Error ? e2.message : 'erro'}).` }
    }
    await prisma.note.create({ data: { leadId: d.leadId, type: 'system', content: `⚠️ O PDF do orçamento não foi enviado ao cliente (${motivo}).${reserva} Para tentar o PDF de novo, escreva: envia orçamento` } }).catch(() => {})
  }
}
