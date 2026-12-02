import { describe, expect, it } from 'vitest'
import { ehProfissionalOferecendoTrabalho } from './profissional'

describe('ehProfissionalOferecendoTrabalho (regra do dono 18/11/2026)', () => {
  it('profissional oferecendo trabalho', () => {
    for (const t of [
      'Boa noite vcs tão precisando de instalador Freelance',
      'Vocês precisam de eletricista?',
      'Estão contratando instalador?',
      'Sou instalador de energia solar com 5 anos de experiência',
      'Trabalho como montador de placas',
      'Tenho equipe de instalação, posso ajudar',
      'Gostaria de trabalhar com vocês',
      'Tem vaga?',
      'Posso mandar meu currículo?',
    ]) expect(ehProfissionalOferecendoTrabalho(t)).toBe(true)
  })
  it('cliente comum não é profissional', () => {
    for (const t of [
      'Olá! Posso ter mais informações sobre isso?',
      'Quero um orçamento para 450 kwh',
      'Vocês fazem a instalação também?',
      'Quanto tempo leva a instalação?',
      'O técnico vem quando?',
      'Você pode me informar se fazem revisão.',
      'Minha conta vem 600 reais',
    ]) expect(ehProfissionalOferecendoTrabalho(t)).toBe(false)
  })
})

describe('ehOfertaComercial (dono, 02/12/2026: Água Solar)', () => {
  it('fornecedor oferecendo parceria não é cliente', async () => {
    const { ehOfertaComercial } = await import('./profissional')
    expect(ehOfertaComercial('Olá Kero Solar, tudo bem? Vi seus projetos e gostei bastante! Quando aparecer algum cliente rural precisando de bombeamento solar (off-grid), conte com a gente. Aqui na Água Solar damos suporte completo nesse tipo de sistema. Trabalhamos com a linha Apollo (inversores e bombas) à pronta entrega e com preço de importador. Se quiser cotar para algum cliente seu, é só me chamar por aqui. Ah, e se puder, siga a gente para acompanhar nossos projetos e novidades! Sucesso!')).toBe(true)
    expect(ehOfertaComercial('Somos distribuidora de placas e inversores, temos pronta entrega, podemos fazer parceria?')).toBe(true)
  })
  it('cliente pedindo bateria continua sendo cliente', async () => {
    const { ehOfertaComercial } = await import('./profissional')
    expect(ehOfertaComercial('Quanto fica um sistema com bateria off-grid para o meu sítio?')).toBe(false)
    expect(ehOfertaComercial('Vi seus projetos, quero um orçamento com bateria')).toBe(false)
    expect(ehOfertaComercial('Olá! Posso ter mais informações sobre isso?')).toBe(false)
  })
})
