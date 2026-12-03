import { describe, expect, it } from 'vitest'
import { detectarIdioma } from './idioma-detectar'

describe('detectarIdioma (dono, 03/12/2026: Enrique em espanhol)', () => {
  it('espanhol', () => {
    expect(detectarIdioma('¡Hola! Me gustaría conseguir más información sobre esto.')).toBe('es')
    expect(detectarIdioma('Cuanto cuesta un sistema para mi casa? Gracias')).toBe('es')
  })
  it('inglês', () => {
    expect(detectarIdioma('Hello! I would like more information about this, how much is it?')).toBe('en')
  })
  it('português', () => {
    expect(detectarIdioma('Olá! Posso ter mais informações sobre isso?')).toBe('pt')
    expect(detectarIdioma('Minha conta de luz é 400 reais, quero um orçamento')).toBe('pt')
    expect(detectarIdioma('Olá! Tenho interesse e queria mais informações, por favor.')).toBe('pt')
  })
  it('curto ou ambíguo → null', () => {
    expect(detectarIdioma('ok')).toBe(null)
    expect(detectarIdioma('300')).toBe(null)
  })
})
