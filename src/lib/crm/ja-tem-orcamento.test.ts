import { describe, expect, it } from 'vitest'
import { pedeContaDeLuz, TEXTO_JA_TEM_ORCAMENTO } from './ja-tem-orcamento'

describe('pedeContaDeLuz (dono, 07/12/2026 — Antonio)', () => {
  it('pedidos de conta/consumo', () => {
    expect(pedeContaDeLuz('Perfeito! 😊 Pra eu seguir, me manda a *foto da conta de luz* ou me diz o *consumo em kWh*.')).toBe(true)
    expect(pedeContaDeLuz('Fico no aguardo da sua conta de luz (ou do consumo em kWh) pra montar o seu orçamento 😊')).toBe(true)
    expect(pedeContaDeLuz('Pode me enviar uma foto da sua conta de energia?')).toBe(true)
    expect(pedeContaDeLuz('Qual é o valor médio da sua conta?')).toBe(true)
  })
  it('falar da conta sem pedir não conta', () => {
    expect(pedeContaDeLuz('Com o sistema sua conta de luz cai para a taxa mínima.')).toBe(false)
    expect(pedeContaDeLuz('Seu sistema de 6,8 kWp gera uns 700 kWh por mês.')).toBe(false)
  })
  it('texto de retomada não pede conta', () => {
    expect(pedeContaDeLuz(TEXTO_JA_TEM_ORCAMENTO('Antonio Silva'))).toBe(false)
    expect(TEXTO_JA_TEM_ORCAMENTO('Antonio Silva').startsWith('Antonio, ')).toBe(true)
  })
})

import { leadJaTemDados } from './ja-tem-orcamento'
describe('leadJaTemDados', () => {
  it('consumo, conta, simulação ou Belenus', () => {
    expect(leadJaTemDados({ consumoKwh: 700 })).toBe(true)
    expect(leadJaTemDados({ billValue: 854 })).toBe(true)
    expect(leadJaTemDados({ orcamentoBelenus: { kwp: 6.8 } })).toBe(true)
    expect(leadJaTemDados({})).toBe(false)
    expect(leadJaTemDados(null)).toBe(false)
  })
})
