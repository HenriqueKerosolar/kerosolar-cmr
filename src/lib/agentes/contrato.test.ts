// Equipe de IA do Mind (K1), parte sem banco: dado pessoal fora do que sai para o Mind, chaves e parâmetros (espelha
// packages/crm/test/agents.test.ts do Avendo).
import { describe, expect, it } from 'vitest'
import { CRM_TOOL_OPERATIONS, paramsHash, realSendEnabled, reasonCode, runIdOf, scrubText, stageParam, textParam } from './contrato'

describe('dado pessoal nunca sai para o Mind', () => {
  it('tira telefone, e-mail, CPF e CNPJ e corta no tamanho', () => {
    const t = scrubText('Oi, meu zap e +55 (11) 98888-7777, email joana.r@exemplo.com.br, CPF 123.456.789-09 e CNPJ 12.345.678/0001-90. Fixo 1133334444.')
    expect(t).not.toMatch(/9888|7777|joana|@|123\.456|12\.345|3333/)
    expect(t).toContain('[telefone]')
    expect(t).toContain('[e-mail]')
    expect(t).toContain('[documento]')
    // número curto (quantidade, horário, valor) fica
    expect(scrubText('quero 3 placas as 14h, total 250')).toBe('quero 3 placas as 14h, total 250')
    expect(scrubText('x'.repeat(500), 50)).toHaveLength(50)
    expect(scrubText(undefined)).toBe('')
  })
  it('código estável do motivo de perda', () => {
    expect(reasonCode('Preço alto  (concorrência)')).toBe('preco-alto-concorrencia')
    expect(reasonCode('   ')).toBe('sem-motivo')
  })
})

describe('chaves e parâmetros das chamadas', () => {
  it('execução vem do começo da chave', () => {
    expect(runIdOf('01HZX9ABCDEF:followup:r0:1')).toBe('01HZX9ABCDEF')
    expect(runIdOf('01HZX:qualificacao:ctx:crm.leads.list')).toBe('01HZX')
    expect(runIdOf('../etc:x')).toBeNull()
    expect(runIdOf(42)).toBeNull()
  })
  it('hash dos parâmetros não depende da ordem das chaves nem da referência da aprovação que o Mind acrescenta', () => {
    expect(paramsHash({ a: 1, b: { c: 2, d: 3 } })).toBe(paramsHash({ b: { d: 3, c: 2 }, a: 1 }))
    expect(paramsHash({ a: 1 })).not.toBe(paramsHash({ a: 2 }))
    expect(paramsHash(undefined)).toBe(paramsHash({}))
    // o Mind (desde 28/11) manda params + approvalRef na execução: a ação aprovada é a mesma
    expect(paramsHash({ texto: 'Oi', approvalRef: 'agap_1' })).toBe(paramsHash({ texto: 'Oi' }))
    expect(textParam({ texto: '  Oi!  ' })).toBe('Oi!')
    expect(textParam({ message: 'Hello' })).toBe('Hello')
    expect(textParam({ nada: 1 })).toBeUndefined()
    expect(stageParam({ etapa_sugerida: 'Proposta' })).toBe('Proposta')
  })
  it('as 7 ferramentas do catálogo do Mind (CRM_TOOLS)', () => {
    expect([...CRM_TOOL_OPERATIONS].sort()).toEqual(['crm.conversations.list', 'crm.followup.draft', 'crm.lead.qualify', 'crm.leads.list', 'crm.losses.list', 'crm.message.send', 'crm.supervision.note'])
  })
})

describe('envio real (AGENTES_ENVIO_REAL)', () => {
  it('desligado por padrão; só liga com o valor exato "ligado"', () => {
    expect(realSendEnabled({})).toBe(false)
    for (const v of ['', '1', 'true', 'sim', 'LIGADO', 'desligado']) expect(realSendEnabled({ AGENTES_ENVIO_REAL: v }), v).toBe(false)
    expect(realSendEnabled({ AGENTES_ENVIO_REAL: 'ligado' })).toBe(true)
    expect(realSendEnabled({ AGENTES_ENVIO_REAL: ' ligado ' })).toBe(true)
  })
})
