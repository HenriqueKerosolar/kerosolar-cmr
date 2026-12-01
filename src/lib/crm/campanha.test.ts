import { describe, expect, it, vi } from 'vitest'
vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({ prisma: {} }))
import { CORPO_TEMPLATE, LIMITE_DIA, limparPropaganda } from './campanha'

describe('campanha Leads adquiridos (01/12/2026)', () => {
  it('propaganda sem quebra de linha nem tabulação (regra da Meta para variáveis)', () => {
    expect(limparPropaganda('Promo de dezembro!\n\nInstalação em 30 dias.\tLigue já')).toBe('Promo de dezembro! Instalação em 30 dias. Ligue já')
    expect(limparPropaganda('a     b')).toBe('a   b')
    expect(limparPropaganda('x'.repeat(1000))).toHaveLength(900)
  })
  it('template com nome + propaganda e saída PARAR; limite de 50 por dia', () => {
    expect(CORPO_TEMPLATE).toContain('{{1}}')
    expect(CORPO_TEMPLATE).toContain('{{2}}')
    expect(CORPO_TEMPLATE).toContain('PARAR')
    expect(LIMITE_DIA).toBe(50)
  })
})
