import { describe, expect, it } from 'vitest'
import { semTextoDoAnuncio, sinalizaDesinteresse } from './desinteresse'

describe('desinteresse logo na chegada (dono, 02/12/2026: Rubens)', () => {
  it('texto do anúncio + "não tenho interesse"', () => {
    expect(sinalizaDesinteresse('Olá! Posso ter mais informações sobre isso? Não tenho interesse.')).toBe(true)
    expect(sinalizaDesinteresse('Oi, foi engano, desculpe')).toBe(true)
    expect(sinalizaDesinteresse('Cliquei sem querer')).toBe(true)
    expect(sinalizaDesinteresse('Já tenho placa solar em casa')).toBe(true)
  })
  it('o texto do anúncio sozinho e pedidos normais não contam', () => {
    expect(sinalizaDesinteresse('Olá! Posso ter mais informações sobre isso?')).toBe(false)
    expect(sinalizaDesinteresse('Olá! Tenho interesse e queria mais informações, por favor.')).toBe(false)
    expect(sinalizaDesinteresse('Quero um orçamento, minha conta é 400 reais')).toBe(false)
    expect(sinalizaDesinteresse('tenho interesse sim')).toBe(false)
  })
  it('tira só o texto pronto do anúncio', () => {
    expect(semTextoDoAnuncio('Olá! Posso ter mais informações sobre isso? Não tenho interesse.')).toBe('nao tenho interesse.')
  })
})

describe('pergunta "quer continuar?" (dono, 02/12/2026)', () => {
  it('lê sim / não / outra coisa', async () => {
    const { respostaContinuar } = await import('./desinteresse')
    expect(respostaContinuar('Sim')).toBe('sim')
    expect(respostaContinuar('quero sim, pode mandar')).toBe('sim')
    expect(respostaContinuar('Não')).toBe('nao')
    expect(respostaContinuar('não, foi sem querer')).toBe('nao')
    expect(respostaContinuar('foi engano')).toBe('nao')
    expect(respostaContinuar('minha conta é 300 reais')).toBe(null)
  })
})
