import { describe, expect, it } from 'vitest'
import { lerComandoIndicacao, lerComandoPlacas } from './comando-indicacao'

describe('lerComandoIndicacao — só "faz XXXX" em kWh ou R$ (regra do dono 16/11/2026)', () => {
  it('"faz XXXX kwh" → por consumo', () => {
    expect(lerComandoIndicacao('Faz 800 kWh')).toEqual({ tipo: 'kwh', valor: 800 })
    expect(lerComandoIndicacao('faz 1.200kwh')).toEqual({ tipo: 'kwh', valor: 1200 })
    expect(lerComandoIndicacao(' faz 450 kw ')).toEqual({ tipo: 'kwh', valor: 450 })
    expect(lerComandoIndicacao('faz 600 kwh híbrido')).toEqual({ tipo: 'kwh', valor: 600 })
  })
  it('"faz R$ XXXX" / "faz XXXX reais" → por valor da conta', () => {
    expect(lerComandoIndicacao('faz R$ 600')).toEqual({ tipo: 'reais', valor: 600 })
    expect(lerComandoIndicacao('faz r$1.250,00')).toEqual({ tipo: 'reais', valor: 1250 })
    expect(lerComandoIndicacao('faz 976 reais')).toEqual({ tipo: 'reais', valor: 976 })
    expect(lerComandoIndicacao('faz para 600 reais')).toEqual({ tipo: 'reais', valor: 600 })
    expect(lerComandoIndicacao('Faz pra R$ 750')).toEqual({ tipo: 'reais', valor: 750 })
    expect(lerComandoIndicacao('faz para 800 kWh')).toEqual({ tipo: 'kwh', valor: 800 })
  })
  it('"faz 800" sem unidade → não adivinha, pede a unidade', () => {
    expect(lerComandoIndicacao('faz 800')).toHaveProperty('erro')
  })
  it('qualquer outra coisa NÃO manda orçamento (incidente 16/11/2026)', () => {
    for (const t of [
      'minha indicação é 800 kWh',
      'kit de 800 kwh',
      'indico 450kw',
      'mando 800 kwh',
      'o outro cliente fez um kit de 800 kwh e economiza bem',
      'Eu fiz para sua conta atual 800 kwh para usar mais um pouco o ar',
      'faz 800 kwh pra ele',
      'ele faz 800 kwh por mês',
      'faz uns 800 reais de conta',
      'faz 800 kwh\nfoi o do outro cliente',
      'faz',
    ]) expect(lerComandoIndicacao(t)).toBeNull()
  })
})

describe('lerComandoPlacas — "faz orçamento N placas de W W com micro e telhado X" (dono 25/11/2026)', () => {
  it('frase do dono', () => {
    expect(lerComandoPlacas('Faz Orçamento 4 placas de 700W com microinversor e telhado ceramico'))
      .toEqual({ placas: 4, potenciaW: 700, micro: true, telhado: 'ceramico', hibrido: false })
  })
  it('variações', () => {
    expect(lerComandoPlacas('faz 10 placas de 620w telhado fibrocimento')).toEqual({ placas: 10, potenciaW: 620, micro: false, telhado: 'fibrocimento', hibrido: false })
    expect(lerComandoPlacas('orçamento de 6 painéis 700 w micro')).toEqual({ placas: 6, potenciaW: 700, micro: true, telhado: null, hibrido: false })
    expect(lerComandoPlacas('faz um orçamento com 8 módulos')).toEqual({ placas: 8, potenciaW: null, micro: false, telhado: null, hibrido: false })
    expect(lerComandoPlacas('Faz orçamento 4 placas de 700W com micro inversor no telhado de cerâmica.')?.telhado).toBe('ceramico')
  })
  it('frases que NÃO são o comando', () => {
    expect(lerComandoPlacas('4 placas de 700W')).toBeNull()
    expect(lerComandoPlacas('faz 800 kwh')).toBeNull()
    expect(lerComandoPlacas('faz orçamento 4 placas para o cliente que mora em niterói')).toBeNull()
    expect(lerComandoPlacas('o vizinho tem 4 placas de 700w')).toBeNull()
  })
})

describe('medidor no fim do comando (26/11/2026, Iara: "Faz 300 Kwh Monofásico" saiu como texto)', () => {
  it('faz kWh/R$ + medidor', () => {
    expect(lerComandoIndicacao('Faz 300 Kwh Monofásico')).toEqual({ tipo: 'kwh', valor: 300, medidor: 'monofásico' })
    expect(lerComandoIndicacao('faz 500 kwh trifasico')).toEqual({ tipo: 'kwh', valor: 500, medidor: 'trifásico' })
    expect(lerComandoIndicacao('faz R$ 400 bifásico')).toEqual({ tipo: 'reais', valor: 400, medidor: 'bifásico' })
    expect(lerComandoIndicacao('faz 300 kwh medidor monofásico')).toEqual({ tipo: 'kwh', valor: 300, medidor: 'monofásico' })
    expect(lerComandoIndicacao('o padrão é monofásico')).toBeNull()
  })
  it('placas + medidor', () => {
    expect(lerComandoPlacas('faz 4 placas de 700w micro monofásico telhado cerâmico')).toEqual({ placas: 4, potenciaW: 700, micro: true, telhado: 'ceramico', hibrido: false, medidor: 'monofásico' })
  })
})

describe('mil e telhado no fim (26/11/2026, Alberto: "8 mil reais telhado cerâmico")', () => {
  it('reais com mil + telhado', () => {
    expect(lerComandoIndicacao('faz orçamento de 8 mil reais telhado ceramico')).toEqual({ tipo: 'reais', valor: 8000, telhado: 'ceramico' })
    expect(lerComandoIndicacao('Faz R$ 8 mil telhado cerâmico')).toEqual({ tipo: 'reais', valor: 8000, telhado: 'ceramico' })
    expect(lerComandoIndicacao('faz 8.000 reais')).toEqual({ tipo: 'reais', valor: 8000 })
    expect(lerComandoIndicacao('faz R$ 8000 reais')).toEqual({ tipo: 'reais', valor: 8000 })
    expect(lerComandoIndicacao('faz 300 kwh monofásico telhado de fibrocimento')).toEqual({ tipo: 'kwh', valor: 300, medidor: 'monofásico', telhado: 'fibrocimento' })
    expect(lerComandoIndicacao('faz 800 kwh')).toEqual({ tipo: 'kwh', valor: 800 })
    expect(lerComandoIndicacao('o telhado é cerâmico')).toBeNull()
  })
})

describe('outros verbos no lugar do "faz" (26/11/2026, Leila: "Simula 1200 Kwh telhado cerâmico")', () => {
  it('simula/orça/cota/calcula/monta/manda/faça', () => {
    expect(lerComandoIndicacao('Simula 1200 Kwh telhado cerâmico')).toEqual({ tipo: 'kwh', valor: 1200, telhado: 'ceramico' })
    expect(lerComandoIndicacao('orça 500 kwh')).toEqual({ tipo: 'kwh', valor: 500 })
    expect(lerComandoIndicacao('cota R$ 600')).toEqual({ tipo: 'reais', valor: 600 })
    expect(lerComandoIndicacao('calcula 800 kwh trifásico')).toEqual({ tipo: 'kwh', valor: 800, medidor: 'trifásico' })
    expect(lerComandoIndicacao('Faça orçamento de 400 kwh')).toEqual({ tipo: 'kwh', valor: 400 })
    expect(lerComandoPlacas('simula 4 placas de 700w micro')).toEqual({ placas: 4, potenciaW: 700, micro: true, telhado: null, hibrido: false })
  })
  it('frases normais continuam texto', () => {
    expect(lerComandoIndicacao('Simula aí pra ver quanto fica')).toBeNull()
    expect(lerComandoIndicacao('orçamento enviado ontem')).toBeNull()
    expect(lerComandoIndicacao('Manda a conta de luz por favor')).toBeNull()
  })
})

describe('telhado sem a palavra "telhado" e aviso quando sobra algo (26/11/2026, Leila: "Faz 1200 Kwh cerâmico")', () => {
  it('telhado sozinho no fim', () => {
    expect(lerComandoIndicacao('Faz 1200 Kwh cerâmico')).toEqual({ tipo: 'kwh', valor: 1200, telhado: 'ceramico' })
    expect(lerComandoIndicacao('faz 500 kwh monofásico fibrocimento')).toEqual({ tipo: 'kwh', valor: 500, medidor: 'monofásico', telhado: 'fibrocimento' })
    expect(lerComandoIndicacao('faz R$ 800 laje')).toEqual({ tipo: 'reais', valor: 800, telhado: 'laje' })
  })
})

describe('micro inversor no comando por kWh ou R$ (Nicinha, 30/11/2026)', () => {
  it('"faz 406 Kwh com micro inversor telhado cerâmico" → orçamento com micro (antes ia como texto para a cliente)', () => {
    expect(lerComandoIndicacao('faz 406 Kwh com micro inversor telhado cerâmico')).toEqual({ tipo: 'kwh', valor: 406, telhado: 'ceramico', micro: true })
    expect(lerComandoIndicacao('faz 406 kwh microinversor')).toEqual({ tipo: 'kwh', valor: 406, micro: true })
    expect(lerComandoIndicacao('faz 406 kwh micro')).toEqual({ tipo: 'kwh', valor: 406, micro: true })
    expect(lerComandoIndicacao('Faz 300 kwh micro inversor monofásico')).toEqual({ tipo: 'kwh', valor: 300, medidor: 'monofásico', micro: true })
    expect(lerComandoIndicacao('faz R$ 600 com micro-inversores')).toEqual({ tipo: 'reais', valor: 600, micro: true })
  })
  it('sem micro continua igual; frase solta com micro não vira comando', () => {
    expect(lerComandoIndicacao('faz 406 kwh telhado cerâmico')).toEqual({ tipo: 'kwh', valor: 406, telhado: 'ceramico' })
    expect(lerComandoIndicacao('o cliente quer 406 kwh com micro inversor')).toBeNull()
    expect(lerComandoIndicacao('faz micro inversor')).toBeNull()
    expect(lerComandoIndicacao('faz 406 com micro')).toEqual({ erro: expect.stringContaining('Faltou a unidade') })
  })
})

describe('orçamento por kWp (dono, 30/11/2026)', () => {
  it('"faz 3,76 kwp" com ou sem micro e telhado', () => {
    expect(lerComandoIndicacao('faz 3,76 kwp')).toEqual({ tipo: 'kwp', valor: 3.76 })
    expect(lerComandoIndicacao('Faz 5 kWp')).toEqual({ tipo: 'kwp', valor: 5 })
    expect(lerComandoIndicacao('faz 3.76kwp com micro inversor telhado cerâmico')).toEqual({ tipo: 'kwp', valor: 3.76, telhado: 'ceramico', micro: true })
    expect(lerComandoIndicacao('faz 400 kwp')).toEqual({ erro: expect.stringContaining('300 kWp') })
    // kWh continua kWh (sem micro = inversor comum)
    expect(lerComandoIndicacao('faz 406 kwh')).toEqual({ tipo: 'kwh', valor: 406 })
  })
})

describe('"estrutura cerâmica" = telhado (30/11/2026, Nicinha: "Faz de 6 placas de 620W estrutura cerâmica")', () => {
  it('placas e kWh', () => {
    expect(lerComandoPlacas('Faz de 6 placas de 620W estrutura cerâmica')).toEqual({ placas: 6, potenciaW: 620, micro: false, telhado: 'ceramico', hibrido: false })
    expect(lerComandoPlacas('faz 6 placas de 620w cerâmico')).toEqual({ placas: 6, potenciaW: 620, micro: false, telhado: 'ceramico', hibrido: false })
    expect(lerComandoPlacas('faz 6 placas 620w com estrutura para telhado fibrocimento')?.telhado).toBe('fibrocimento')
    expect(lerComandoIndicacao('faz 406 kwh estrutura cerâmica')).toEqual({ tipo: 'kwh', valor: 406, telhado: 'ceramico' })
    expect(lerComandoIndicacao('406 Kwh com estrutura ceramica e inversor')).toBeNull()
  })
})

describe('sinônimos (dono, 30/11/2026: "estenda sinônimos também")', () => {
  it('verbos, unidades e conta', () => {
    expect(lerComandoIndicacao('gera 500 kwh/mês')).toEqual({ tipo: 'kwh', valor: 500 })
    expect(lerComandoIndicacao('prepara 500 quilowatts')).toEqual({ tipo: 'kwh', valor: 500 })
    expect(lerComandoIndicacao('pode fazer 500 kwh por mês')).toEqual({ tipo: 'kwh', valor: 500 })
    expect(lerComandoIndicacao('faz pra mim conta de 600')).toEqual({ tipo: 'reais', valor: 600 })
    expect(lerComandoIndicacao('faz 600 reais de conta')).toEqual({ tipo: 'reais', valor: 600 })
    expect(lerComandoIndicacao('faz 3,76 quilowatts pico')).toEqual({ tipo: 'kwp', valor: 3.76 })
  })
  it('telhado, micro, medidor e bateria', () => {
    expect(lerComandoIndicacao('faz 400 kwh telha de barro')?.['telhado' as never]).toBe('ceramico')
    expect(lerComandoIndicacao('faz 400 kwh brasilit')?.['telhado' as never]).toBe('fibrocimento')
    expect(lerComandoIndicacao('faz 400 kwh telhado de zinco')?.['telhado' as never]).toBe('metalico')
    expect(lerComandoIndicacao('faz 400 kwh com microinversores')?.['micro' as never]).toBe(true)
    expect(lerComandoIndicacao('faz 400 kwh padrão bi')?.['medidor' as never]).toBe('bifásico')
    expect(lerComandoIndicacao('faz 400 kwh inversor comum')).toEqual({ tipo: 'kwh', valor: 400 })
    expect(lerComandoPlacas('faz 6 painéis solares de 620 watts telha francesa')).toEqual({ placas: 6, potenciaW: 620, micro: false, telhado: 'ceramico', hibrido: false })
    expect(lerComandoPlacas('gera 8 módulos com bateria')?.hibrido).toBe(true)
  })
  it('frase comum continua texto', () => {
    expect(lerComandoIndicacao('Sua conta de 600 reais vai cair bastante')).toBeNull()
    expect(lerComandoIndicacao('o telhado é de barro?')).toBeNull()
  })
})

describe('quantidade antes do micro (01/12/2026, Isa: "Faz com 4 placas de 700W e 1 microinversor e telhado ceramico")', () => {
  it('placas', () => {
    expect(lerComandoPlacas('Faz com 4 placas de 700W e 1 microinversor e telhado ceramico')).toEqual({ placas: 4, potenciaW: 700, micro: true, telhado: 'ceramico', hibrido: false })
    expect(lerComandoPlacas('faz 8 placas de 700w com 2 micro inversores')?.micro).toBe(true)
  })
  it('kWh', () => {
    expect(lerComandoIndicacao('faz 300 kwh com 1 microinversor')).toEqual({ tipo: 'kwh', valor: 300, micro: true })
  })
})

describe('potência do inversor no comando (01/12/2026)', () => {
  it('"inversor de 5 kW"', () => {
    expect(lerComandoPlacas('faz 10 placas de 620w com inversor de 5 kw telhado ceramico')).toEqual({ placas: 10, potenciaW: 620, micro: false, telhado: 'ceramico', hibrido: false, inversorKw: 5 })
    expect(lerComandoPlacas('faz 90 placas 620w inversor 50kw trifásico')?.inversorKw).toBe(50)
  })
})
