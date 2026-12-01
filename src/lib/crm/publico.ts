import 'server-only'
// 🎯 Público para o marketing (dono, 01/12/2026) — lê o CRM, classifica (publico-regras.ts), gera a planilha e mantém
// os públicos da Meta em dia: "CRM - Leads bons" (base para público semelhante) e "CRM - Excluir dos anúncios"
// (spam + quem só entrou e não respondeu). Os públicos só funcionam com META_ADS_TOKEN + META_AD_ACCOUNT_ID.
import { prisma } from '@/lib/prisma'
import { classificarPublico, historicoDasNotas, type Classificacao } from './publico-regras'

export type LinhaPublico = Classificacao & {
  leadId: string; nome: string; telefone: string; email: string; etapaAtual: string; valor: number | null; entrouEm: Date
}

function telefoneBonito(bruto: string | null | undefined): string {
  let t = (bruto ?? '').replace(/\D/g, '')
  if (t.length === 10 || t.length === 11) t = `55${t}`
  if (t.length === 13) return `+${t.slice(0, 2)} (${t.slice(2, 4)}) ${t.slice(4, 9)}-${t.slice(9)}`
  if (t.length === 12) return `+${t.slice(0, 2)} (${t.slice(2, 4)}) ${t.slice(4, 8)}-${t.slice(8)}`
  return t
}

/** Classifica os leads (todos, ou só os de `leadIds`). */
export async function carregarPublico(leadIds?: string[]): Promise<LinhaPublico[]> {
  const leads = await prisma.lead.findMany({
    where: leadIds ? { id: { in: leadIds } } : {},
    select: {
      id: true, status: true, value: true, createdAt: true, customFields: true,
      stage: { select: { name: true } },
      contact: { select: { name: true, phone: true, whatsappId: true, email: true } },
      notes: { select: { type: true, content: true }, orderBy: { createdAt: 'asc' } },
    },
  })
  if (!leads.length) return []
  const ids = leads.map((l) => l.id)
  const contagem = async (where: object) => {
    const r = await prisma.message.groupBy({ by: ['conversationId'], where: { conversation: { leadId: { in: ids } }, ...where }, _count: true })
    const convs = await prisma.conversation.findMany({ where: { id: { in: r.map((x) => x.conversationId) } }, select: { id: true, leadId: true } })
    const porLead = new Map<string, number>()
    for (const x of r) {
      const lead = convs.find((c) => c.id === x.conversationId)?.leadId
      if (lead) porLead.set(lead, (porLead.get(lead) ?? 0) + x._count)
    }
    return porLead
  }
  const inbound = await contagem({ direction: 'inbound' })
  const midias = await contagem({ direction: 'inbound', mediaType: { in: ['image', 'document'] } })
  const orcs = await contagem({ direction: 'outbound', OR: [{ content: { contains: 'ORÇAMENTO SOLAR', mode: 'insensitive' } }, { content: { startsWith: 'Segue o seu orçamento' } }] })
  return leads.map((l) => {
    const c = classificarPublico({
      etapaAtual: l.stage?.name ?? '', status: l.status, historico: historicoDasNotas(l.notes),
      customFields: (l.customFields as Record<string, unknown> | null) ?? null,
      mensagensDoCliente: inbound.get(l.id) ?? 0, midiasDoCliente: midias.get(l.id) ?? 0, orcamentosEnviados: orcs.get(l.id) ?? 0,
      textoNotas: l.notes.map((n) => n.content ?? '').join(' '),
    })
    return {
      ...c, leadId: l.id, nome: l.contact?.name || '(sem nome)', telefone: telefoneBonito(l.contact?.whatsappId || l.contact?.phone),
      email: l.contact?.email ?? '', etapaAtual: l.stage?.name ?? '', valor: l.value ? Number(l.value) : null, entrouEm: l.createdAt,
    }
  })
}

const ORDEM = { 'Fechou': 4, 'Pediu financiamento': 3, 'Mandou a conta': 2, 'Recebeu orçamento': 1 } as const

/** Planilha do marketing: aba Bons (orçamento/conta/financiamento/fechou/voltou), aba Ruins (excluir) e Resumo. */
export async function gerarPlanilhaPublico(): Promise<Buffer> {
  const ExcelJS = (await import('exceljs')).default
  const linhas = await carregarPublico()
  const bons = linhas.filter((l) => l.tipo === 'bom').sort((a, b) => (ORDEM[b.ateOndeChegou ?? 'Recebeu orçamento'] ?? 0) - (ORDEM[a.ateOndeChegou ?? 'Recebeu orçamento'] ?? 0) || a.nome.localeCompare(b.nome))
  const ruins = linhas.filter((l) => l.tipo === 'ruim').sort((a, b) => b.entrouEm.getTime() - a.entrouEm.getTime())
  const wb = new ExcelJS.Workbook()
  const cabecalho = (ws: import('exceljs').Worksheet) => {
    const r = ws.getRow(1)
    r.font = { bold: true, color: { argb: 'FFFFFFFF' } }
    r.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF07A12' } }
    r.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true }
    r.height = 30
    ws.views = [{ state: 'frozen', xSplit: 1, ySplit: 1 }]
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: ws.columnCount } }
  }
  const sim = (b: boolean) => (b ? 'Sim' : '')
  const dataBR = (d: Date) => d.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })

  const wsB = wb.addWorksheet('Leads bons')
  wsB.columns = [
    { header: 'Nome', key: 'nome', width: 28 }, { header: 'Telefone', key: 'tel', width: 21 }, { header: 'E-mail', key: 'email', width: 30 },
    { header: 'Até onde chegou', key: 'ate', width: 20 }, { header: 'Etapa atual', key: 'etapa', width: 26 },
    { header: 'Recebeu orçamento', key: 'o', width: 11 }, { header: 'Mandou a conta', key: 'c', width: 11 },
    { header: 'Pediu financiamento', key: 'f', width: 12 }, { header: 'Fechou', key: 'x', width: 9 },
    { header: 'Voltou da repescagem', key: 'v', width: 12 }, { header: 'Saiu de (repescagem)', key: 'vd', width: 22 }, { header: 'Foi para', key: 'vp', width: 24 },
    { header: 'Valor (R$)', key: 'valor', width: 14, style: { numFmt: '"R$" #,##0.00' } }, { header: 'Entrou em', key: 'data', width: 12 },
  ]
  const cor: Record<string, string> = { 'Fechou': 'FFC6EFCE', 'Pediu financiamento': 'FFDDEBF7', 'Mandou a conta': 'FFFFF2CC', 'Recebeu orçamento': 'FFF2F2F2' }
  for (const l of bons) {
    const row = wsB.addRow({
      nome: l.nome, tel: l.telefone, email: l.email, ate: l.ateOndeChegou ?? '—', etapa: l.etapaAtual,
      o: sim(l.recebeuOrcamento), c: sim(l.mandouConta), f: sim(l.pediuFinanciamento), x: sim(l.fechou),
      v: sim(!!l.voltouDaRepescagem), vd: l.voltouDaRepescagem?.de ?? '', vp: l.voltouDaRepescagem?.para ?? '', valor: l.valor, data: dataBR(l.entrouEm),
    })
    const c = l.ateOndeChegou ? cor[l.ateOndeChegou] : undefined
    if (c) row.getCell('ate').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: c } }
  }
  cabecalho(wsB)

  const wsR = wb.addWorksheet('Público ruim (excluir)')
  wsR.columns = [
    { header: 'Nome', key: 'nome', width: 28 }, { header: 'Telefone', key: 'tel', width: 21 }, { header: 'E-mail', key: 'email', width: 30 },
    { header: 'Etapa atual', key: 'etapa', width: 26 }, { header: 'Entrou em', key: 'data', width: 12 },
  ]
  for (const l of ruins) wsR.addRow({ nome: l.nome, tel: l.telefone, email: l.email, etapa: l.etapaAtual, data: dataBR(l.entrouEm) })
  cabecalho(wsR)

  const wsS = wb.addWorksheet('Resumo')
  wsS.columns = [{ header: 'Indicador', key: 'k', width: 40 }, { header: 'Clientes', key: 'v', width: 90 }]
  const n = (f: (l: LinhaPublico) => boolean) => linhas.filter(f).length
  for (const [k, v] of [
    ['Total de leads no CRM', linhas.length], ['Leads bons', bons.length], ['Recebeu orçamento', n((l) => l.recebeuOrcamento)],
    ['Mandou a conta', n((l) => l.mandouConta)], ['Pediu financiamento', n((l) => l.pediuFinanciamento)], ['Fechou', n((l) => l.fechou)],
    ['Voltou de uma etapa de repescagem', n((l) => !!l.voltouDaRepescagem)],
    ['Público ruim (só entrou e não respondeu)', ruins.length], ['Neutros (ainda sem sinal)', n((l) => l.tipo === 'neutro')],
    ['', ''], ['Gerado em', new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })],
    ['Como é contado', '"Mandou a conta" = mandou foto ou PDF. "Público ruim" = só passou por Chegada / Não respondeu / Repescagem, falou no máximo 1 vez e nunca recebeu orçamento.'],
  ] as const) wsS.addRow({ k, v })
  cabecalho(wsS)
  return Buffer.from(await wb.xlsx.writeBuffer())
}

// ── Públicos da Meta ────────────────────────────────────────────────────────────────────────────────────────
const PUBLICO_BONS = { nome: 'CRM - Leads bons', chave: 'meta_publico_bons', descricao: 'Leads do KeroSolar CRM que receberam orçamento, mandaram a conta, pediram financiamento ou fecharam. Use como base de público semelhante.' }

/** Atualiza os públicos da Meta para estes leads (bom → "Leads bons"; ruim → "Excluir dos anúncios"). Nunca lança. */
export async function sincronizarPublicoMeta(leadIds?: string[]): Promise<{ bons: number; ruins: number; status: string }> {
  try {
    const meta = await import('./meta-excluir-anuncios')
    if (!meta.metaAdsConfigurado()) return { bons: 0, ruins: 0, status: 'sem META_ADS_TOKEN' }
    const linhas = await carregarPublico(leadIds)
    const leads = await prisma.lead.findMany({ where: { id: { in: linhas.map((l) => l.leadId) } }, select: { id: true, contact: { select: { phone: true, whatsappId: true } } } })
    const tel = new Map(leads.map((l) => [l.id, l.contact?.whatsappId || l.contact?.phone || null]))
    const hashes = (f: (l: LinhaPublico) => boolean) => linhas.filter(f).map((l) => meta.hashTelefone(tel.get(l.leadId))).filter((h): h is string => !!h)
    const bons = hashes((l) => l.tipo === 'bom')
    const ruins = hashes((l) => l.tipo === 'ruim')
    const idBons = await meta.publicoIdPorNome(PUBLICO_BONS)
    const idExcluir = await meta.publicoIdPorNome(meta.PUBLICO_EXCLUIR)
    await meta.adicionarAoPublico(idBons, bons)
    await meta.removerDoPublico(idExcluir, bons)        // virou bom → sai da exclusão
    await meta.adicionarAoPublico(idExcluir, ruins)
    return { bons: bons.length, ruins: ruins.length, status: 'ok' }
  } catch (e) {
    console.error('[publico meta] falhou:', e instanceof Error ? e.message : e)
    return { bons: 0, ruins: 0, status: 'erro' }
  }
}
