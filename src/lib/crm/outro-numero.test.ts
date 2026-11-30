import { describe, expect, it, vi } from 'vitest'
vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({ prisma: {} }))
import { normalizarTelefone } from './outro-numero'

describe('chamar em outro número (30/11/2026)', () => {
  it('normaliza o telefone com DDI 55', () => {
    expect(normalizarTelefone('21 99999-8888')).toBe('5521999998888')
    expect(normalizarTelefone('(21) 3333-4444')).toBe('552133334444')
    expect(normalizarTelefone('+55 21 99999-8888')).toBe('5521999998888')
    expect(normalizarTelefone('021 99999-8888')).toBe('5521999998888')
    expect(normalizarTelefone('123')).toBeNull()
  })
})
