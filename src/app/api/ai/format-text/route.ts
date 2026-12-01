import 'server-only'
import { NextResponse } from 'next/server'
import { getSessionSafe } from '@/lib/dal'

export async function POST(req: Request) {
  const session = await getSessionSafe()
  if (!session?.userId) return NextResponse.json({ error: 'Não autenticado.' }, { status: 401 })

  const { text, modo } = await req.json() as { text?: string; modo?: 'corrigir' | 'melhorar' }
  if (!text?.trim()) return NextResponse.json({ error: 'Texto vazio.' }, { status: 400 })

  try {
    const { loadAiConfig, chat } = await import('@/lib/crm/ai')
    const cfg = await loadAiConfig()

    if (modo === 'corrigir') {
      // Só corrige erros de digitação, ortografia, acentuação e pontuação — não reescreve
      const r = await chat(cfg, 'Você é um corretor ortográfico de português do Brasil. Corrige apenas erros, sem mudar o estilo.', [
        {
          role: 'user',
          content: `Corrija SOMENTE os erros de digitação, ortografia, acentuação, concordância e pontuação do texto abaixo. NÃO reescreva, NÃO mude palavras que estão certas, NÃO acrescente nem tire conteúdo, mantenha o mesmo tom, as abreviações comuns de WhatsApp (ex.: "vc") podem virar a forma completa ("você"). Mantenha emojis e quebras de linha. Retorne APENAS o texto corrigido, sem aspas e sem explicações:\n\n${text}`,
        },
      ])
      let corrigido = (r ?? '').trim().replace(/^"([\s\S]*)"$/, '$1') || text
      if (corrigido.length > text.length * 1.6 + 40) corrigido = text // proteção: IA reescreveu demais
      return NextResponse.json({ formatted: corrigido })
    }

    const response = await chat(cfg, 'Você é um assistente de formatação de mensagens. Sua tarefa é melhorar textos deixando-os visualmente apresentáveis.', [
      {
        role: 'user',
        content: `Formate e melhore este texto para uma mensagem profissional. Deixe visualmente apresentável com quebras de linha, parágrafos bem separados e estrutura clara. Mantenha o sentido e conteúdo, apenas melhore a apresentação, formatação e ortografia. Retorne APENAS o texto formatado, sem explicações:\n\n"${text}"`,
      },
    ])

    const improved = response?.trim() || text
    return NextResponse.json({ formatted: improved })
  } catch (err) {
    console.error('[format-text] erro:', err)
    return NextResponse.json({ error: 'Erro ao formatar texto.' }, { status: 500 })
  }
}
