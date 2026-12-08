import { describe, expect, it } from 'vitest'
import { chegouLogoDepois, confirmaOutroImovel, motivoContatoBom, proximoRetorno } from './filtro-atendimento'

describe('contato bom', () => {
  it('pede ligação, condomínio, empresa ou conta alta', () => {
    expect(motivoContatoBom({ texto: 'Pode me ligar?' })).toBe('pediu ligação')
    expect(motivoContatoBom({ texto: 'é para o condomínio' })).toBe('condomínio')
    expect(motivoContatoBom({ texto: 'quero na minha loja' })).toBe('empresa ou comércio')
    expect(motivoContatoBom({ texto: 'segue', contaReais: 900 })).toBe('conta de R$ 900')
  })
  it('conversa comum não avisa', () => {
    expect(motivoContatoBom({ texto: 'não precisa ligar', contaReais: 400 })).toBe(null)
    expect(motivoContatoBom({ texto: 'qual a empresa de vocês?' })).toBe(null)
  })
})

describe('dois arquivos seguidos e retorno', () => {
  const agora = new Date('2026-12-04T15:00:00Z') // sexta
  it('segura o segundo preço por 15 minutos', () => {
    expect(chegouLogoDepois('2026-12-04T14:55:00Z', agora)).toBe(true)
    expect(chegouLogoDepois('2026-12-04T14:00:00Z', agora)).toBe(false)
    expect(chegouLogoDepois(undefined, agora)).toBe(false)
  })
  it('reconhece outro imóvel', () => {
    for (const t of ['sim', 'é de outra casa', 'é outro imóvel']) expect(confirmaOutroImovel(t)).toBe(true)
    for (const t of ['não, é a mesma casa', 'mesma conta', 'obrigado']) expect(confirmaOutroImovel(t)).toBe(false)
  })
  it('retorno cai em dia útil às 10h de Brasília', () => {
    expect(proximoRetorno(agora).toISOString()).toBe('2026-12-07T13:00:00.000Z')
  })
})
