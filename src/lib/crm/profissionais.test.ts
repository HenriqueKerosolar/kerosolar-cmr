import { describe, expect, it } from 'vitest'
import { respostaQuerConhecer } from './profissionais'

describe('profissionais: "quer conhecer os nossos sistemas?" (01/12/2026)', () => {
  it('sim → manda o link; não → nada', () => {
    for (const s of ['Sim', 'quero sim', 'Pode mandar', 'tenho interesse', 'Claro!', 'me manda o link', 'gostaria']) expect(respostaQuerConhecer(s)).toBe(true)
    for (const s of ['não, obrigado', 'agora não', 'sem interesse', 'Entendi, Henrique.', '']) expect(respostaQuerConhecer(s)).toBe(false)
  })
})
