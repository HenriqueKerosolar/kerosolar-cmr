import { describe, expect, it } from 'vitest'
import { cidadeDoPedido, pedidoExplicitoDeKwh, telhadoDoPedido } from './instalacao-pedido'

const REAL = 'faz um orçamento de 800 Kwh para mim telhado fibrocimento  frete para leopoldina MG'

describe('pedido com telhado e cidade (18/12/2026)', () => {
  it('lê a mensagem real do dono', () => {
    expect(pedidoExplicitoDeKwh(REAL)).toBe(true)
    expect(telhadoDoPedido(REAL)).toBe('fibrocimento')
    expect(cidadeDoPedido(REAL)).toEqual({ cidade: 'Leopoldina', uf: 'MG' })
  })
  it('cidades compostas e formatos', () => {
    expect(cidadeDoPedido('entrega em juiz de fora - MG')).toEqual({ cidade: 'Juiz de Fora', uf: 'MG' })
    expect(cidadeDoPedido('moro em São Gonçalo/RJ')).toEqual({ cidade: 'São Gonçalo', uf: 'RJ' })
  })
  it('não inventa', () => {
    expect(cidadeDoPedido('quero 800 kwh')).toBeNull()
    expect(cidadeDoPedido('frete para leopoldina')).toBeNull()
    expect(telhadoDoPedido('tenho uma loja americana')).toBeNull()
  })
  it('pedido explícito: curto, longo e exceções', () => {
    expect(pedidoExplicitoDeKwh('700 kwh')).toBe(true)
    expect(pedidoExplicitoDeKwh('quero falar com um atendente sobre 700 kwh')).toBe(false)
    expect(pedidoExplicitoDeKwh('Bom dia, recebi a minha conta deste mês e veio com consumo registrado de 700 kwh, achei bem estranho isso')).toBe(false)
  })
})
