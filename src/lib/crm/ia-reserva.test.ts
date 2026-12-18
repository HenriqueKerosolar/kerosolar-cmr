import { beforeEach, describe, expect, it, vi } from 'vitest'

const gerarTexto = vi.fn()
vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({ prisma: {} }))
vi.mock('@/lib/nervo/fromEnv', () => ({ getCrmNervo: () => ({ gerarTexto }) }))
const avisar = vi.fn(async () => {})
vi.mock('./ia-fora-do-ar', () => ({ avisarIaForaDoAr: avisar }))

import { chat, type AiConfig } from './ai'
import { montarPedidoReserva } from './ia-reserva'

const cfg = { provider: 'openai', openaiKey: 'x', anthropicKey: '', model: 'gpt-4o-mini' } as AiConfig
const semCredito = () => new Response('{"error":{"code":"insufficient_quota"}}', { status: 429 })

describe('IA reserva (Mind)', () => {
  beforeEach(() => { gerarTexto.mockReset(); avisar.mockClear() })

  it('OpenAI sem crédito: responde pelo Mind e avisa o dono', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => semCredito()))
    gerarTexto.mockResolvedValue({ texto: '{"reply":"oi"}', provedor: 'gemini' })
    expect(await chat(cfg, 'regras', [{ role: 'user', content: 'bom dia' }], 100, true)).toBe('{"reply":"oi"}')
    await vi.waitFor(() => expect(avisar).toHaveBeenCalledWith('sem_credito', true))
  })
  it('OpenAI funcionando: não chama o Mind', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ choices: [{ message: { content: 'ok' } }] })))
    expect(await chat(cfg, 's', [{ role: 'user', content: 'a' }])).toBe('ok')
    expect(gerarTexto).not.toHaveBeenCalled()
  })
  it('os dois falharam (ou o Mind não devolveu JSON): sobe o erro ORIGINAL', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => semCredito()))
    gerarTexto.mockRejectedValueOnce(new Error('fora'))
    await expect(chat(cfg, 's', [{ role: 'user', content: 'a' }])).rejects.toThrow(/insufficient_quota/)
    gerarTexto.mockReset()
    gerarTexto.mockResolvedValue({ texto: 'texto solto' })
    await expect(chat(cfg, 's', [{ role: 'user', content: 'a' }], 100, true)).rejects.toThrow(/insufficient_quota/)
  })
  it('texto solto na 1ª tentativa: pede de novo', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => semCredito()))
    gerarTexto.mockResolvedValueOnce({ texto: 'solto' }).mockResolvedValueOnce({ texto: '{"reply":"ok"}' })
    expect(await chat(cfg, 's', [{ role: 'user', content: 'a' }], 100, true)).toBe('{"reply":"ok"}')
    expect(gerarTexto).toHaveBeenCalledTimes(2)
  })
  it('foto não vai para a reserva; a conversa vai inteira', () => {
    expect(montarPedidoReserva('s', [{ role: 'user', content: 'conta', imageBase64: 'x' }], false)).toBeNull()
    const p = montarPedidoReserva('s', [{ role: 'user', content: 'oi' }, { role: 'assistant', content: 'olá' }, { role: 'user', content: '800 kwh' }], false)
    expect(p?.text).toMatch(/CLIENTE: oi\nVOCÊ: olá[\s\S]*800 kwh$/)
  })
})
