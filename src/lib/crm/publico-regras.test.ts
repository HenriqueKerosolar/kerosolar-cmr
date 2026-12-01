import { describe, expect, it } from 'vitest'
import { classificarPublico, historicoDasNotas, type EntradaPublico } from './publico-regras'

const base: EntradaPublico = { etapaAtual: 'Chegada', status: 'open', historico: [], customFields: null, mensagensDoCliente: 1, midiasDoCliente: 0, orcamentosEnviados: 0, textoNotas: '' }

describe('público para o marketing (01/12/2026)', () => {
  it('só entrou e não respondeu → RUIM', () => {
    const c = classificarPublico({ ...base, etapaAtual: 'Leads adquiridos', historico: ['Chegada', 'Não respondeu o anúncio', 'Repescagem', 'Leads adquiridos'] })
    expect(c.tipo).toBe('ruim')
  })
  it('ainda na Chegada (não deu tempo) → NEUTRO; conversou mais → NEUTRO', () => {
    expect(classificarPublico(base).tipo).toBe('neutro')
    expect(classificarPublico({ ...base, etapaAtual: 'Repescagem', historico: ['Chegada', 'Repescagem'], mensagensDoCliente: 4 }).tipo).toBe('neutro')
  })
  it('passos bons e até onde chegou', () => {
    expect(classificarPublico({ ...base, etapaAtual: 'Recebeu orçamento automático' }).ateOndeChegou).toBe('Recebeu orçamento')
    expect(classificarPublico({ ...base, midiasDoCliente: 1, orcamentosEnviados: 1 }).ateOndeChegou).toBe('Mandou a conta')
    expect(classificarPublico({ ...base, historico: ['Financiamento pedido de documentos'], etapaAtual: 'Leads adquiridos' }).ateOndeChegou).toBe('Pediu financiamento')
    const f = classificarPublico({ ...base, status: 'won', etapaAtual: 'Finalizado' })
    expect(f.ateOndeChegou).toBe('Fechou'); expect(f.tipo).toBe('bom')
  })
  it('voltou da repescagem', () => {
    const c = classificarPublico({ ...base, etapaAtual: 'Recebeu orçamento automático', historico: ['Chegada', 'Repescagem', 'Recebeu orçamento automático'] })
    expect(c.voltouDaRepescagem).toEqual({ de: 'Repescagem', para: 'Recebeu orçamento automático' })
  })
  it('lê o histórico das notas', () => {
    expect(historicoDasNotas([
      { type: 'system', content: 'Lead criado via whatsapp — entrou em "Chegada".' },
      { type: 'stage_change', content: 'Movido para "Repescagem".' },
      { type: 'system', content: 'Conversa fechada' },
    ])).toEqual(['Chegada', 'Repescagem'])
  })
})
