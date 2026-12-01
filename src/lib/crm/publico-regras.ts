// 🎯 Público para o MARKETING (dono, 01/12/2026: "essa listagem é para o marketing… teria como ser gerada
// automaticamente… e até uma negativação: os que só entraram na Chegada e não responderam o anúncio são um público
// ruim"). Parte PURA (sem banco, testável): classifica um lead pelo histórico de etapas e pelo que aconteceu.

export type PassoPublico = 'Fechou' | 'Pediu financiamento' | 'Mandou a conta' | 'Recebeu orçamento'

export type EntradaPublico = {
  etapaAtual: string
  status: string                 // open | won | lost
  historico: string[]            // etapas por onde passou, em ordem (a atual pode ou não estar no fim)
  customFields: Record<string, unknown> | null
  mensagensDoCliente: number     // inbound (texto + mídia)
  midiasDoCliente: number        // fotos / PDFs que o cliente mandou (normalmente a conta de luz)
  orcamentosEnviados: number     // mensagens de orçamento enviadas ao cliente
  textoNotas: string             // notas do cartão juntas (para "orçamento enviado", "pré-aprovado"...)
}

export type Classificacao = {
  recebeuOrcamento: boolean
  mandouConta: boolean
  pediuFinanciamento: boolean
  fechou: boolean
  voltouDaRepescagem: { de: string; para: string } | null
  ateOndeChegou: PassoPublico | null
  /** BOM = semente para público semelhante; RUIM = excluir dos anúncios; NEUTRO = ainda não dá para dizer. */
  tipo: 'bom' | 'ruim' | 'neutro'
}

const RE_REPESCAGEM = /repescagem|dias depois|leads adquiridos/i
const RE_NAO_RESPONDEU = /n[aã]o respondeu/i
const RE_ENTRADA = /^chegada/i
const RE_ORCAMENTO = /recebeu or[çc]amento/i
const RE_FINANCIAMENTO = /financiamento/i
const RE_FECHOU = /^(fechou|em homologa|finalizado)/i

/** Etapa que ainda é "entrada" ou "geladeira" (não diz nada de bom sobre o lead). */
const etapaSemSinal = (e: string) => RE_ENTRADA.test(e) || RE_NAO_RESPONDEU.test(e) || RE_REPESCAGEM.test(e)

export function classificarPublico(e: EntradaPublico): Classificacao {
  const hist = e.historico.length && e.historico[e.historico.length - 1] === e.etapaAtual ? e.historico : [...e.historico, e.etapaAtual]
  const cf = e.customFields ?? {}
  const recebeuOrcamento = hist.some((h) => RE_ORCAMENTO.test(h)) || !!cf.solar || e.orcamentosEnviados > 0
    || /or[çc]amento enviado|Operador pediu or[çc]amento/i.test(e.textoNotas)
  const mandouConta = e.midiasDoCliente > 0
  const pediuFinanciamento = hist.some((h) => RE_FINANCIAMENTO.test(h)) || /pr[ée]-aprov|pedido de documentos/i.test(e.textoNotas)
  const fechou = e.status === 'won' || hist.some((h) => RE_FECHOU.test(h))

  let voltouDaRepescagem: Classificacao['voltouDaRepescagem'] = null
  for (let i = 0; i < hist.length && !voltouDaRepescagem; i++) {
    if (!RE_REPESCAGEM.test(hist[i])) continue
    const depois = hist.slice(i + 1).find((h) => !RE_REPESCAGEM.test(h) && !RE_NAO_RESPONDEU.test(h))
    if (depois) voltouDaRepescagem = { de: hist[i], para: depois }
  }

  const ateOndeChegou: PassoPublico | null = fechou ? 'Fechou' : pediuFinanciamento ? 'Pediu financiamento'
    : mandouConta ? 'Mandou a conta' : recebeuOrcamento ? 'Recebeu orçamento' : null

  // RUIM: só passou por entrada / "não respondeu" / geladeira, nunca recebeu orçamento nem mandou nada, e falou no
  // máximo 1 vez (a mensagem automática do anúncio). Quem conversou mais fica NEUTRO (pode virar cliente).
  const soEntrada = hist.every(etapaSemSinal) && hist.some((h) => RE_NAO_RESPONDEU.test(h) || RE_REPESCAGEM.test(h) || RE_ENTRADA.test(h))
  const ruim = !ateOndeChegou && !voltouDaRepescagem && soEntrada && e.mensagensDoCliente <= 1
    && hist.some((h) => RE_NAO_RESPONDEU.test(h) || RE_REPESCAGEM.test(h))
  const tipo = ateOndeChegou || voltouDaRepescagem ? 'bom' : ruim ? 'ruim' : 'neutro'
  return { recebeuOrcamento, mandouConta, pediuFinanciamento, fechou, voltouDaRepescagem, ateOndeChegou, tipo }
}

/** Etapas lidas das notas do cartão ("Movido para "X"", "entrou em "X""). */
export function historicoDasNotas(notas: Array<{ type: string; content: string | null }>): string[] {
  const out: string[] = []
  for (const n of notas) {
    if (n.type !== 'stage_change' && n.type !== 'system') continue
    const c = n.content ?? ''
    if (n.type === 'system' && !/mov|entrou/i.test(c)) continue
    const m = /(?:para|em) "([^"]+)"/.exec(c)
    if (m) out.push(m[1].trim())
  }
  return out
}
