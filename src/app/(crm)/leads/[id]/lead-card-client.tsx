'use client'

import { useState, useRef, useEffect, useCallback, useTransition } from 'react'
import Link from 'next/link'
import { WhatsAppText } from '@/components/whatsapp-text'
import { useRouter } from 'next/navigation'
import {
  sendManualMessage, toggleLeadAi, moveLeadStage, updateLeadValue, addNote, addTask, completeTask, deleteLead, bloquearContato, simulateClientMessage, encerrarConversa,
  chamarOutroNumero, encaminharPropostaAction, buscarDestinosAction, enviarPropostaEmailAction,
} from '@/app/actions/lead'

/** 📲 "Me chama no meu outro número": liga o número ao lead e abre a conversa por template aprovado. */
/** ↪ Encaminhar um PDF para outra conversa (escolhe o cliente pelo nome ou telefone). */
function EncaminharProposta({ messageId, emailPadrao }: { messageId: string; emailPadrao: string }) {
  const [aberto, setAberto] = useState(false)
  const [modo, setModo] = useState<'crm' | 'email'>('crm')
  const [email, setEmail] = useState(emailPadrao)
  const [q, setQ] = useState('')
  const [lista, setLista] = useState<Array<{ leadId: string; nome: string; telefone: string | null; etapa: string | null }>>([])
  const [enviando, setEnviando] = useState(false)
  useEffect(() => {
    if (!aberto || q.trim().length < 2) { setLista([]); return }
    const t = setTimeout(() => { buscarDestinosAction(q).then(setLista).catch(() => setLista([])) }, 300)
    return () => clearTimeout(t)
  }, [q, aberto])
  if (!aberto) {
    return (
      <button type="button" onClick={() => setAberto(true)} title="Encaminhar (outro cliente ou e-mail)"
        className="px-2 py-1 text-emerald-600 hover:bg-emerald-100 dark:hover:bg-emerald-950/30 rounded-lg text-xs">↪</button>
    )
  }
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40" onClick={() => setAberto(false)}>
      <div className="w-80 space-y-2 rounded-lg bg-white p-3 text-zinc-900 shadow-xl" onClick={(e) => e.stopPropagation()}>
        <p className="text-sm font-medium">↪ Encaminhar proposta</p>
        <div className="flex gap-1 text-xs">
          <button type="button" onClick={() => setModo('crm')} className={`flex-1 rounded px-2 py-1 ${modo === 'crm' ? 'bg-orange-500 text-white' : 'bg-zinc-100'}`}>💬 Outro cliente do CRM</button>
          <button type="button" onClick={() => setModo('email')} className={`flex-1 rounded px-2 py-1 ${modo === 'email' ? 'bg-orange-500 text-white' : 'bg-zinc-100'}`}>📧 Por e-mail</button>
        </div>
        {modo === 'email' ? (
          <div className="space-y-2">
            <input autoFocus type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="e-mail do cliente"
              className="w-full rounded border border-zinc-300 px-2 py-1 text-sm" />
            <button type="button" disabled={enviando || !email.includes('@')}
              onClick={async () => {
                setEnviando(true)
                try {
                  const r = await enviarPropostaEmailAction(messageId, email)
                  alert(r.ok ? r.info : r.erro)
                  if (r.ok) setAberto(false)
                } catch { alert('Não consegui enviar. Recarregue a página (F5) e tente de novo.') } finally { setEnviando(false) }
              }}
              className="w-full rounded bg-orange-500 px-2 py-1.5 text-sm text-white disabled:opacity-50">
              {enviando ? 'Enviando…' : 'Enviar por e-mail'}
            </button>
            <button type="button" onClick={() => setAberto(false)} className="text-xs text-zinc-500">Cancelar</button>
          </div>
        ) : (<>

        <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nome ou telefone do cliente"
          className="w-full rounded border border-zinc-300 px-2 py-1 text-sm" />
        <div className="max-h-64 space-y-1 overflow-y-auto">
          {lista.map((d) => (
            <button key={d.leadId} type="button" disabled={enviando}
              onClick={async () => {
                if (!confirm(`Encaminhar esta proposta para ${d.nome}?`)) return
                setEnviando(true)
                try {
                  const r = await encaminharPropostaAction(messageId, d.leadId)
                  alert(r.ok ? r.info : r.erro)
                  if (r.ok) setAberto(false)
                } catch { alert('Não consegui encaminhar. Recarregue a página (F5) e tente de novo.') } finally { setEnviando(false) }
              }}
              className="w-full rounded border border-zinc-200 px-2 py-1 text-left text-xs hover:bg-zinc-100 disabled:opacity-50">
              <span className="font-medium">{d.nome}</span>
              <span className="text-zinc-500"> · {d.telefone ?? 'sem telefone'}{d.etapa ? ` · ${d.etapa}` : ''}</span>
            </button>
          ))}
          {q.trim().length >= 2 && lista.length === 0 && <p className="text-xs text-zinc-500">Nenhum cliente encontrado.</p>}
        </div>
        <button type="button" onClick={() => setAberto(false)} className="text-xs text-zinc-500">Cancelar</button>
        </>)}
      </div>
    </div>
  )
}

type PropostaMsg = { id: string; createdAt: string; content: string | null }
function OutroNumero({ leadId, propostas }: { leadId: string; propostas: PropostaMsg[] }) {
  const [aberto, setAberto] = useState(false)
  const [tel, setTel] = useState('')
  const [nomeOutro, setNomeOutro] = useState('')
  const [marcadas, setMarcadas] = useState<string[]>([])
  const [texto, setTexto] = useState('')
  const [enviando, setEnviando] = useState(false)
  const router = useRouter()
  if (!aberto) {
    return (
      <button type="button" onClick={() => setAberto(true)} className="text-xs text-[--primary] hover:underline text-left">
        📲 Chamar em outro número / encaminhar proposta
      </button>
    )
  }
  return (
    <div className="space-y-1.5 rounded-md border border-[--border] p-2">
      <p className="text-xs font-medium">📲 Chamar em outro número</p>
      <input value={nomeOutro} onChange={(e) => setNomeOutro(e.target.value)} placeholder="Nome de quem vai receber (ex.: Carlos) — vazio = o cliente"
        className="w-full rounded border border-[--border] px-2 py-1 text-xs" />
      <input value={tel} onChange={(e) => setTel(e.target.value)} placeholder="DDD + número (ex.: 21 99999-8888)"
        className="w-full rounded border border-[--border] px-2 py-1 text-xs" />
      <textarea value={texto} onChange={(e) => setTexto(e.target.value)} rows={2}
        placeholder="Mensagem (opcional). Padrão: Conforme você pediu, estou te chamando por este número para continuar o seu atendimento."
        className="w-full rounded border border-[--border] px-2 py-1 text-xs" />
      {propostas.length > 0 && (
        <div className="space-y-0.5">
          <p className="text-[11px] text-[--muted-foreground]">Encaminhar propostas (vão assim que esse número responder):</p>
          {propostas.map((p) => {
            const valor = (p.content ?? '').match(/R\$\s*[\d.,]+/)?.[0] ?? 'PDF'
            const kwp = (p.content ?? '').match(/(\d+(?:,\d+)?)\s*kWp/i)?.[1]
            const quando = new Date(p.createdAt).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
            return (
              <label key={p.id} className="flex items-start gap-1.5 text-[11px]">
                <input type="checkbox" checked={marcadas.includes(p.id)}
                  onChange={(e) => setMarcadas((m) => e.target.checked ? [...m, p.id] : m.filter((x) => x !== p.id))} />
                <span>{quando} · {valor}{kwp ? ` · ${kwp} kWp` : ''}</span>
              </label>
            )
          })}
        </div>
      )}
      <div className="flex gap-2">
        <button type="button" disabled={enviando || !tel.trim()}
          onClick={async () => {
            setEnviando(true)
            try {
              const r = await chamarOutroNumero(leadId, tel, texto, marcadas, nomeOutro)
              if (!r.ok) { alert(r.erro ?? 'Não consegui enviar.'); return }
              alert(`Mensagem enviada para +${r.telefone}. As próximas mensagens deste lead vão para esse número.${marcadas.length ? ` As ${marcadas.length} proposta(s) marcadas vão assim que ele responder.` : ''}`)
              setAberto(false); setTel(''); setTexto(''); setNomeOutro(''); setMarcadas([]); router.refresh()
            } catch {
              alert('Não consegui enviar. Recarregue a página (F5) e tente de novo.')
            } finally { setEnviando(false) }
          }}
          className="rounded bg-[--primary] px-2 py-1 text-xs text-white disabled:opacity-50">
          {enviando ? 'Enviando…' : 'Enviar'}
        </button>
        <button type="button" onClick={() => setAberto(false)} className="text-xs text-[--muted-foreground]">Cancelar</button>
      </div>
    </div>
  )
}
import { summarizeLeadOrigin } from '@/lib/crm/lead-origin'
import { lerValorBRL } from '@/lib/crm/valor-brl'
import { QuickReplies } from '@/components/quick-replies'
import { ehVersaoVelha, recarregarPorVersaoVelha, pegarRascunho } from '@/lib/versao-velha'

type Msg = { id: string; direction: string; senderType: string; content: string; mediaUrl: string | null; mediaType: string | null; createdAt: string; externalId?: string | null; deliveredAt?: string | null; readAt?: string | null; failedReason?: string | null; translation?: string | null }

// Data e hora no horário de Brasília (DD/MM/AAAA HH:mm)
/** Texto que deve passar pela correção automática? Comandos do operador e coisas curtas saem intactos. */
function precisaCorrigir(t: string): boolean {
  const s = t.trim().toLowerCase()
  if (s.length < 4 || s.startsWith('/')) return false
  if (/^(?:(?:me|pode|por favor|pf|favor)\s+)?(?:re)?(?:simul[ae]r?|or[çc][ae]r?|cot[ae]r?|calcul[ae]r?|mont[ae]r?|mand[ae]r?|ger[ae]r?|prepar[ae]r?|elabor[ae]r?|fa[çc]a|fazer|faz|envi[ae]r?)\b/.test(s)) return false
  if (/^https?:\/\/\S+$/.test(s)) return false
  return /[a-zà-ú]{3,}/.test(s)
}

function horaBrasilia(iso: string): string {
  try {
    return new Intl.DateTimeFormat('pt-BR', {
      timeZone: 'America/Sao_Paulo',
      day: '2-digit', month: '2-digit', year: 'numeric',
      hour: '2-digit', minute: '2-digit',
    }).format(new Date(iso))
  } catch { return '' }
}
type Stage = { id: string; name: string; color: string | null; isWon: boolean; isLost: boolean }
type Task = { id: string; title: string; status: string; dueAt: string | null }
type Note = { id: string; type: string; content: string; createdAt: string; author: { name: string } | null }
type ScheduledAction = { id: string; type: string; runAt: string }
type Lead = {
  id: string; title: string; value: number; status: string; aiEnabled: boolean; source: string | null
  customFields: Record<string, unknown> | null
  contact: { name: string | null; phone: string | null; email: string | null; adReferral: unknown; utmReferral: unknown } | null
  stage: Stage
  pipeline: { name: string; icon: string | null; stages: Stage[] }
  tasks: Task[]; notes: Note[]; messages: Msg[]; scheduledActions: ScheduledAction[]
  conversationId: string | null; conversationResolved: boolean
}

// Rótulos amigáveis para os tipos de ação automática agendada
const ACTION_LABELS: Record<string, string> = {
  send_message: '✉️ Mensagem programada',
  no_reply: '🔀 Mudança de etapa por inatividade',
  flow_noreply: '⏰ Cobrança de sem-resposta',
  flow_continue: '▶️ Continuação do fluxo',
  budget_followup: '💬 Follow-up do orçamento',
  adiada_horario: '🌙 Mensagem guardada (sai às 8h)',
  consultor_20min: '👤 "Henrique falando" (20 min sem resposta)',
  budget_validity: '📅 Lembrete de validade do orçamento',
  reengage: '🔁 Reengajamento',
  chegada_followup: '👋 Lembrete de chegada',
  after_hours_resume: '🌅 Retomada do horário comercial (9h)',
  appointment_reminder: '📞 Lembrete de agendamento',
  ac_followup: '❄️ Follow-up de ar-condicionado',
  redeliver: '🔄 Reenvio de mensagem',
  send_ebook: '🎁 Envio do ebook de presente',
  send_template: '📣 Template da lista de transmissão',
}
const actionLabel = (t: string) => ACTION_LABELS[t] ?? `⚙️ ${t}`

function msgTick(m: Msg) {
  if (m.direction !== 'outbound') return null
  if (m.failedReason) return <span title="Não entregue" className="text-amber-400 text-[11px]">⚠️</span>
  if (m.readAt)      return <span title="Lido" className="text-blue-400 text-[11px]">✓✓</span>
  if (m.deliveredAt) return <span title="Entregue" className="text-[--muted-foreground] text-[11px]">✓✓</span>
  if (m.externalId)  return <span title="Enviado" className="text-[--muted-foreground] text-[11px]">✓</span>
  return <span title="Aguardando" className="text-[--muted-foreground] text-[11px] opacity-50">⏳</span>
}

const fmtBRL = (n?: unknown) => typeof n === 'number' ? n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }) : '—'
const channelIcon: Record<string, string> = { whatsapp: '🟢', instagram: '📷', facebook: '💬', simulator: '🧪', webchat: '🌐' }

export function LeadCardClient({ lead }: { lead: Lead }) {
  const router = useRouter()
  const [, startTransition] = useTransition()
  const [messages, setMessages] = useState<Msg[]>(lead.messages)
  const [aiEnabled, setAiEnabled] = useState(lead.aiEnabled)
  const [text, setText] = useState('')
  // volta o texto que não saiu porque o CRM tinha sido atualizado (versao-velha.ts)
  useEffect(() => { const r = pegarRascunho(`lead:${lead.id}`); if (r) setText(r) }, [lead.id])
  const [sending, setSending] = useState(false)
  const [tab, setTab] = useState<'chat' | 'timeline'>('chat')
  const [deleting, setDeleting] = useState(false)
  const [testMode, setTestMode] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [improving, setImproving] = useState(false)
  const [corrigindo, setCorrigindo] = useState(false)
  const [autoCorrigir, setAutoCorrigir] = useState(true)
  useEffect(() => { try { if (localStorage.getItem('crm_auto_corrigir') === '0') setAutoCorrigir(false) } catch { /* */ } }, [])
  function trocarAutoCorrigir(v: boolean) { setAutoCorrigir(v); try { localStorage.setItem('crm_auto_corrigir', v ? '1' : '0') } catch { /* */ } }
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editText, setEditText] = useState('')
  const [pastedFile, setPastedFile] = useState<File | null>(null)
  const [pastedPreview, setPastedPreview] = useState<string | null>(null)
  const [tplOpen, setTplOpen] = useState(false)
  const [qrOpen, setQrOpen] = useState(false)   // ⚡ respostas rápidas
  const [tplList, setTplList] = useState<{ id: string; displayName: string; bodyText: string; actionType: string | null }[]>([])
  // template com espaço para o texto do atendente ({{2}}) aberto para escrever
  const [tplTexto, setTplTexto] = useState<{ id: string; displayName: string; bodyText: string } | null>(null)
  const [tplTextoLivre, setTplTextoLivre] = useState('')
  const [tplSending, setTplSending] = useState<string | null>(null)
  const [waAccounts, setWaAccounts] = useState<{ id: string; label: string; provider: string; phone: string | null }[]>([])
  const [sendAccountId, setSendAccountId] = useState<string>('') // '' = automático (prioridade padrão)
  const scrollRef = useRef<HTMLDivElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  // Polling do chat
  const poll = useCallback(async () => {
    const res = await fetch(`/api/leads/${lead.id}/messages`)
    if (!res.ok) return
    const data = await res.json()
    setMessages(data.messages)
    setAiEnabled(data.aiEnabled)
  }, [lead.id])

  useEffect(() => { const t = setInterval(poll, 4000); return () => clearInterval(t) }, [poll])
  // Contas de WhatsApp conectadas — para o seletor "enviar por qual número"
  useEffect(() => {
    fetch('/api/whatsapp').then(r => r.ok ? r.json() : null).then(data => {
      // Só contas Cloud API (oficial) — contas Baileys antigas podem ter status 'connected' congelado no banco
      const list = (data?.accounts ?? []).filter((a: { status: string; provider: string }) => a.provider === 'cloud' && a.status === 'connected')
      setWaAccounts(list.map((a: { id: string; label: string; provider: string; phone: string | null }) => ({ id: a.id, label: a.label, provider: a.provider, phone: a.phone })))
    }).catch(() => {})
  }, [])
  // Auto-scroll só quando o usuário JÁ está perto do fim — se ele subiu para ler
  // mensagens antigas, o polling não arrasta a tela para baixo.
  const nearBottomRef = useRef(true)
  const onScroll = () => {
    const el = scrollRef.current
    if (el) nearBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120
  }
  useEffect(() => {
    if (nearBottomRef.current) scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight })
  }, [messages])

  const run = (fn: () => Promise<unknown>) => startTransition(async () => { await fn(); router.refresh() })

  async function deletarMensagem(msgId: string) {
    if (!confirm('Apagar esta mensagem do CRM?\n\n(O WhatsApp não deixa a empresa apagar do celular do cliente — se precisar, mande uma correção.)')) return
    try {
      const res = await fetch(`/api/leads/${lead.id}/messages/${msgId}/delete`, { method: 'DELETE' })
      if (res.ok) {
        await poll()
      } else {
        alert('Erro ao deletar mensagem')
      }
    } catch {
      alert('Erro ao deletar mensagem')
    }
  }

  async function salvarEdicao(msgId: string) {
    if (!editText.trim()) return
    try {
      const res = await fetch(`/api/leads/${lead.id}/messages/${msgId}/edit`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: editText }),
      })
      if (res.ok) {
        setEditingId(null)
        setEditText('')
        await poll()
      } else {
        alert('Erro ao editar mensagem')
      }
    } catch {
      alert('Erro ao editar mensagem')
    }
  }

  function handlePaste(e: React.ClipboardEvent<HTMLTextAreaElement>) {
    const file = e.clipboardData.files?.[0]
    if (!file || !file.type.startsWith('image/')) return
    e.preventDefault()
    setPastedFile(file)
    const url = URL.createObjectURL(file)
    setPastedPreview(url)
  }

  function cancelPaste() {
    if (pastedPreview) URL.revokeObjectURL(pastedPreview)
    setPastedFile(null)
    setPastedPreview(null)
  }

  async function send() {
    if (pastedFile) {
      await uploadFile(pastedFile)
      cancelPaste()
      return
    }
    if (!text.trim() || sending) return
    setSending(true)
    let t = text
    // ✔️ Correção automática (dono, 01/12/2026): ortografia e gramática corrigidas antes de sair, sem clicar
    // em nada. Comandos do operador ("faz…", "cota belenus…", "envia orçamento", "/…") saem como foram escritos.
    if (!testMode && autoCorrigir && precisaCorrigir(t)) {
      setCorrigindo(true)
      try {
        const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), 8000)
        const res = await fetch('/api/ai/format-text', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: t, modo: 'corrigir' }), signal: ctl.signal,
        })
        clearTimeout(tm)
        const data = await res.json().catch(() => ({}))
        if (res.ok && typeof data.formatted === 'string' && data.formatted.trim()) t = data.formatted
      } catch { /* sem correção: manda como escreveu */ } finally { setCorrigindo(false) }
    }
    setText('')
    if (testMode) {
      // modo teste: simula mensagem do cliente → bot responde
      setMessages((m) => [...m, { id: `tmp-${Date.now()}`, direction: 'inbound', senderType: 'contact', content: t, mediaUrl: null, mediaType: null, createdAt: new Date().toISOString() }])
      try { await simulateClientMessage(lead.id, t); await poll() } finally { setSending(false) }
    } else {
      setMessages((m) => [...m, { id: `tmp-${Date.now()}`, direction: 'outbound', senderType: 'human', content: t, mediaUrl: null, mediaType: null, createdAt: new Date().toISOString() }])
      try {
        const r = await sendManualMessage(lead.id, t, undefined, sendAccountId || undefined)
        if (r && 'erro' in r) { alert(r.erro); setText(t) }
        // 🤖 "cota belenus": o kit montado vem para a tela (e fica numa nota interna); nada vai ao cliente
        else if (r && 'belenus' in r) alert(r.belenus)
        await poll()
      } catch (e) {
        // nada foi enviado: devolve o texto ao campo (antes ele sumia sem aviso)
        setText(t)
        if (ehVersaoVelha(e)) { recarregarPorVersaoVelha({ onde: `lead:${lead.id}`, texto: t }); return }
        alert('A mensagem NÃO foi enviada (erro de conexão). Ela voltou para o campo — tente de novo.')
        await poll().catch(() => {})
      } finally { setSending(false) }
    }
  }

  async function abrirTemplates() {
    if (tplOpen) { setTplOpen(false); return }
    if (tplList.length === 0) {
      const res = await fetch('/api/templates')
      const data = await res.json() as { templates?: { id: string; displayName: string; bodyText: string; metaStatus: string | null; actionType: string | null }[] }
      setTplList((data.templates ?? []).filter(t => (t.metaStatus ?? '').toUpperCase() === 'APPROVED'))
    }
    setTplOpen(true)
  }

  async function enviarTemplate(tplId: string, bodyText: string, textoLivre?: string) {
    setTplSending(tplId)
    try {
      const res = await fetch(`/api/leads/${lead.id}/send-template`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ templateId: tplId, ...(textoLivre ? { textoLivre } : {}) }),
      })
      const data = await res.json() as { ok?: boolean; error?: string }
      if (!data.ok) { alert(data.error ?? 'Erro ao enviar template'); return }
      const conteudo = bodyText.replace('{{1}}', lead.contact?.name?.split(' ')[0] ?? 'Cliente').replace('{{2}}', textoLivre ?? '')
      setMessages(m => [...m, { id: `tmp-${Date.now()}`, direction: 'outbound', senderType: 'human', content: conteudo, mediaUrl: null, mediaType: null, createdAt: new Date().toISOString() }])
      setTplOpen(false)
      await poll()
    } finally { setTplSending(null) }
  }

  async function corrigirTexto() {
    if (!text.trim()) return
    setCorrigindo(true)
    try {
      const res = await fetch('/api/ai/format-text', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, modo: 'corrigir' }),
      })
      const data = await res.json()
      if (res.ok && data.formatted) setText(data.formatted)
    } catch { /* ignora */ } finally {
      setCorrigindo(false)
    }
  }

  async function melhorarComIA() {
    if (!text.trim()) return
    setImproving(true)
    try {
      const res = await fetch('/api/ai/format-text', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text }),
      })
      const data = await res.json()
      if (res.ok && data.formatted) {
        setText(data.formatted)
      }
    } catch { /* ignora */ } finally {
      setImproving(false)
    }
  }

  async function uploadFile(file: File) {
    if (uploading) return
    setUploading(true)
    try {
      const fd = new FormData()
      fd.append('file', file)
      fd.append('caption', text.trim())   // texto do input vai como legenda
      const res = await fetch(`/api/leads/${lead.id}/send-media`, { method: 'POST', body: fd })
      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        alert(data.error || 'Falha ao enviar o arquivo.')
      } else {
        const data = await res.json().catch(() => ({}))
        setText('')
        await poll()
        // "orça esse" (PDF do fornecedor): não foi ao cliente — mostra o resumo do orçamento gerado
        if (data.info) alert(data.info)
      }
    } catch {
      alert('Falha ao enviar o arquivo.')
    } finally {
      setUploading(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  const cf = lead.customFields ?? {}

  return (
    <div className="flex h-full">
      {/* ── Coluna do chat ── */}
      <div className="flex-1 flex flex-col min-w-0 border-r border-[--border]">
        <div className="p-3 border-b border-[--border] flex items-center gap-2">
          <Link href="/leads" className="text-sm text-[--muted-foreground] hover:text-[--foreground]">← Voltar</Link>
          <span className="text-lg ml-1">{channelIcon[lead.source ?? ''] ?? '💬'}</span>
          <div className="min-w-0">
            <p className="font-semibold text-sm truncate">{lead.contact?.name ?? lead.title}</p>
            <p className="text-xs text-[--muted-foreground]">{lead.contact?.phone ?? '—'}</p>
          </div>
          {/* Botão Fechar conversa — encerra (pausa automações até o cliente voltar) */}
          {lead.conversationId && !lead.conversationResolved && (
            <button onClick={() => { if (confirm('Encerrar esta conversa? As automações ficam pausadas até o cliente enviar uma nova mensagem.')) startTransition(async () => { await encerrarConversa(lead.conversationId!); if (window.history.length > 1) router.back(); else router.push('/inbox') }) }}
              title="Encerrar conversa — pausa follow-ups até o cliente voltar"
              className="ml-auto shrink-0 px-3 py-2 rounded-lg text-xs font-semibold transition border border-[--border] hover:bg-[--accent]">
              <span className="hidden sm:inline">✓ Fechar conversa</span>
              <span className="sm:hidden text-base leading-none">✓</span>
            </button>
          )}
          {/* Botão IA — liga/desliga a IA neste lead, vale em qualquer etapa */}
          <button onClick={() => { setAiEnabled(!aiEnabled); run(() => toggleLeadAi(lead.id, !aiEnabled)) }}
            title={aiEnabled ? 'Clique para DESLIGAR a IA (você assume o atendimento)' : 'Clique para LIGAR a IA'}
            className={`${lead.conversationId && !lead.conversationResolved ? '' : 'ml-auto'} shrink-0 px-3 py-2 rounded-lg text-xs font-semibold transition ${
              aiEnabled
                ? 'bg-[--primary] text-[--primary-foreground] hover:opacity-90'
                : 'bg-amber-500 text-white hover:opacity-90'
            }`}>
            <span className="hidden sm:inline">{aiEnabled ? '🤖 IA ativa · Desligar' : '👤 Manual · Ligar IA'}</span>
            <span className="sm:hidden text-base leading-none">{aiEnabled ? '🤖' : '👤'}</span>
          </button>
        </div>

        {!aiEnabled && (
          <div className="px-4 py-2 bg-amber-100 dark:bg-amber-900/30 text-amber-700 dark:text-amber-300 text-xs text-center flex items-center justify-center gap-2 flex-wrap">
            <span>👤 Você assumiu — a IA está pausada neste lead.</span>
            <button onClick={() => { setAiEnabled(true); run(() => toggleLeadAi(lead.id, true)) }}
              className="px-2.5 py-1 rounded-md bg-[--primary] text-[--primary-foreground] font-medium hover:opacity-90 transition">
              🤖 Ligar IA de novo
            </button>
          </div>
        )}

        <div ref={scrollRef} onScroll={onScroll} className="flex-1 overflow-auto p-4 space-y-3">
          {messages.map((m) => {
            if (m.senderType === 'system') return <div key={m.id} className="text-center"><span className="text-[11px] text-[--muted-foreground] bg-[--muted]/50 rounded-full px-2 py-0.5">{m.content} · {horaBrasilia(m.createdAt)}</span></div>
            const isIn = m.direction === 'inbound'
            const podeEditar = !isIn && m.senderType === 'human'
            const podeApagar = !isIn   // sua ou da IA (regra do dono 16/11/2026)
            const editando = editingId === m.id
            return (
              <div key={m.id} className={`flex ${isIn ? 'justify-start' : 'justify-end'} gap-1 group`}>
                {podeApagar && !editando && (
                  <div className="flex gap-1 opacity-0 group-hover:opacity-100 transition">
                    {podeEditar && <button onClick={() => { setEditingId(m.id); setEditText(m.content) }}
                      className="px-2 py-1 text-blue-500 hover:bg-blue-100 dark:hover:bg-blue-950/30 rounded-lg text-xs"
                      title="Editar mensagem">
                      ✏️
                    </button>}
                    {m.mediaType === 'document' && m.mediaUrl && <EncaminharProposta messageId={m.id} emailPadrao={lead.contact?.email ?? ''} />}
                    <button onClick={() => deletarMensagem(m.id)}
                      className="px-2 py-1 text-red-500 hover:bg-red-100 dark:hover:bg-red-950/30 rounded-lg text-xs"
                      title="Deletar mensagem">
                      🗑️
                    </button>
                  </div>
                )}
                {editando ? (
                  <div className="max-w-[75%] flex flex-col gap-2">
                    <textarea value={editText} onChange={(e) => setEditText(e.target.value)} rows={3}
                      className="w-full px-3 py-2 rounded-lg border border-[--input] bg-[--background] text-sm outline-none focus:border-[--primary]" />
                    <div className="flex gap-1 justify-end">
                      <button onClick={() => { setEditingId(null); setEditText('') }}
                        className="px-3 py-1 rounded-lg text-xs border border-[--border] hover:bg-[--accent]">
                        Cancelar
                      </button>
                      <button onClick={() => salvarEdicao(m.id)}
                        className="px-3 py-1 rounded-lg text-xs bg-[--primary] text-[--primary-foreground] hover:opacity-90">
                        Salvar
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className={`max-w-[75%] rounded-2xl px-3.5 py-2 text-sm ${isIn ? 'bg-[--muted] rounded-bl-sm' : 'bg-[--primary] text-[--primary-foreground] rounded-br-sm'}`}>
                  {!isIn && <div className="text-[10px] opacity-70 mb-0.5">{m.senderType === 'ai' ? '🤖 IA' : m.senderType === 'human' ? '👤 Você' : 'Sistema'}</div>}
                  {m.mediaUrl && (() => {
                    const u = m.mediaUrl as string
                    const t = (m as any).mediaType || ''
                    if (t === 'image' || /\.(png|jpe?g|webp|gif)$/i.test(u))
                      // eslint-disable-next-line @next/next/no-img-element
                      return <a href={u} target="_blank" rel="noreferrer"><img src={u} alt="foto" className="max-w-full rounded-lg mb-1 max-h-60 object-contain" /></a>
                    if (t === 'audio' || /\.(ogg|mp3|m4a|aac|amr|wav)$/i.test(u))
                      return <audio controls src={u} className="mb-1 max-w-[220px]" />
                    if (t === 'video' || /\.(mp4|mov|3gp|webm)$/i.test(u))
                      return <video controls src={u} className="rounded-lg max-w-full mb-1 max-h-60" />
                    return (
                      <div className="flex items-center gap-3 mb-1">
                        <a href={u} target="_blank" rel="noreferrer" className="flex items-center gap-1 text-xs underline">📎 Abrir arquivo</a>
                      </div>
                    )
                  })()}
                  <WhatsAppText text={m.content} />
                  {m.translation && (
                    <div className={`mt-1.5 pt-1.5 border-t text-[13px] italic ${isIn ? 'border-[--border] text-[--muted-foreground]' : 'border-white/30 opacity-90'}`}
                      title="Tradução em português (só você vê)">
                      🌐 <WhatsAppText text={m.translation} />
                    </div>
                  )}
                  <div className={`text-[10px] mt-1 flex items-center justify-end gap-1 ${isIn ? 'text-[--muted-foreground]' : 'opacity-70'}`}>
                    <span>{horaBrasilia(m.createdAt)}</span>
                    {msgTick(m)}
                  </div>
                </div>
                )}
                {m.failedReason && m.direction === 'outbound' && (() => {
                  const r = m.failedReason.toLowerCase()
                  // Só é "janela de 24h" quando o motivo realmente indica isso.
                  const ehJanela = r.includes('janela_24h') || r.includes('131047') || r.includes('131051') || r.includes('reengaj') || r.includes('re-engagement')
                  return (
                    <div className="flex justify-end">
                      <button onClick={abrirTemplates}
                        className="text-[11px] text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 rounded-lg px-2.5 py-1 mt-1 hover:bg-amber-100 dark:hover:bg-amber-900/40 transition text-left">
                        {ehJanela
                          ? '⚠️ Mensagem não enviada — janela de 24h expirada. Clique para enviar um template →'
                          : `⚠️ Não entregue pela Meta — ${m.failedReason}. Clique para tentar um template →`}
                      </button>
                    </div>
                  )
                })()}
              </div>
            )
          })}
          {messages.length === 0 && <p className="text-center text-sm text-[--muted-foreground] mt-8">Nenhuma mensagem ainda.</p>}
        </div>

        <div className="border-t border-[--border] p-3 space-y-2">
          {/* Painel de templates */}
          {tplOpen && (
            <div className="rounded-xl border border-[--border] bg-[--card] overflow-hidden">
              <div className="px-3 py-2 border-b border-[--border] flex items-center justify-between">
                <p className="text-xs font-semibold">📋 Escolha um template para enviar</p>
                <button onClick={() => setTplOpen(false)} className="text-xs text-[--muted-foreground] hover:text-[--foreground]">✕</button>
              </div>
              {tplTexto ? (
                // ✍️ template com espaço para o texto do atendente ({{2}}) — 24/11/2026
                <div className="p-3 space-y-2">
                  <p className="text-xs font-semibold">{tplTexto.displayName}</p>
                  <textarea value={tplTextoLivre} onChange={(e) => setTplTextoLivre(e.target.value.replace(/[\r\n\t]+/g, ' ').slice(0, 1000))} rows={3} autoFocus
                    placeholder="Escreva aqui o seu texto (ex.: Preciso de uma cotação de 4,34 kWp com inversor Auxsol 3 kW para Niterói - RJ.)"
                    className="w-full px-3 py-2 rounded-lg border border-[--input] bg-[--background] text-sm outline-none focus:border-[--primary] resize-y" />
                  <p className="text-[11px] text-[--muted-foreground] whitespace-pre-line">
                    <b>Vai assim:</b> {tplTexto.bodyText.replace('{{1}}', lead.contact?.name?.split(' ')[0] ?? 'Cliente').replace('{{2}}', tplTextoLivre.trim() || '…')}
                  </p>
                  <p className="text-[11px] text-[--muted-foreground]">Uma linha só (o WhatsApp não aceita pular linha nesse espaço) · {tplTextoLivre.length}/1000</p>
                  <div className="flex gap-2 justify-end">
                    <button onClick={() => { setTplTexto(null); setTplTextoLivre('') }} className="px-3 py-1.5 rounded-lg text-xs border border-[--input] hover:bg-[--accent]">Voltar</button>
                    <button disabled={!tplTextoLivre.trim() || tplSending === tplTexto.id}
                      onClick={async () => { await enviarTemplate(tplTexto.id, tplTexto.bodyText, tplTextoLivre); setTplTexto(null); setTplTextoLivre('') }}
                      className="px-3 py-1.5 rounded-lg text-xs bg-[--primary] text-[--primary-foreground] font-medium disabled:opacity-50">
                      {tplSending === tplTexto.id ? 'Enviando…' : 'Enviar template'}
                    </button>
                  </div>
                </div>
              ) : tplList.length === 0 ? (
                <p className="px-3 py-4 text-xs text-[--muted-foreground] text-center">Nenhum template aprovado ainda. Aguarde a aprovação da Meta.</p>
              ) : (
                <div className="max-h-52 overflow-y-auto divide-y divide-[--border]">
                  {tplList.map(t => (
                    <button key={t.id} onClick={() => (t.bodyText.includes('{{2}}') ? setTplTexto(t) : enviarTemplate(t.id, t.bodyText))} disabled={tplSending === t.id}
                      className="w-full text-left px-3 py-2.5 hover:bg-[--accent] transition-colors disabled:opacity-50">
                      <p className="text-xs font-semibold">{t.displayName}</p>
                      <p className="text-[11px] text-[--muted-foreground] mt-0.5 line-clamp-2">{t.bodyText.replace('{{1}}', lead.contact?.name?.split(' ')[0] ?? 'Cliente')}</p>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* ⚡ Respostas rápidas (botão ⚡ ou digitar "/" no campo) */}
          {!testMode && (qrOpen || /^\/\S*$/.test(text)) && (
            <QuickReplies filtro={text.startsWith('/') ? text.slice(1) : ''} nomeCliente={lead.contact?.name}
              onEscolher={(t) => { setText(t); setQrOpen(false) }} onFechar={() => { setQrOpen(false); if (text.startsWith('/')) setText('') }} />
          )}

          {/* Seletor de número: escolhe por qual WhatsApp a mensagem sai (só com 2+ contas conectadas) */}
          {!testMode && waAccounts.length > 1 && (
            <div className="flex items-center gap-2 text-xs">
              <span className="text-[--muted-foreground]">📤 Enviar por:</span>
              <select value={sendAccountId} onChange={(e) => setSendAccountId(e.target.value)}
                className="px-2 py-1 rounded-lg border border-[--input] bg-[--background] text-xs outline-none focus:border-[--primary]">
                <option value="">Automático (padrão)</option>
                {waAccounts.map(a => (
                  <option key={a.id} value={a.id}>
                    {a.provider === 'cloud' ? '📡' : '🟢'} {a.label}{a.phone ? ` · ${a.phone}` : ''}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div className="flex gap-2 items-center">
            {/* Anexar documento/imagem — só no envio real (não no modo teste) */}
            <input ref={fileRef} type="file" className="hidden"
              accept="image/*,video/mp4,application/pdf,.doc,.docx,.xls,.xlsx"
              onChange={(e) => { const f = e.target.files?.[0]; if (f) uploadFile(f) }} />
            {!testMode && (
              <button onClick={() => fileRef.current?.click()} disabled={uploading}
                title="Anexar documento ou imagem"
                className="shrink-0 w-9 h-9 flex items-center justify-center rounded-lg border border-[--input] text-lg hover:bg-[--accent] disabled:opacity-50">
                {uploading ? '⏳' : '📎'}
              </button>
            )}
            {!testMode && (
              <button onClick={abrirTemplates} title="Enviar template aprovado"
                className={`shrink-0 w-9 h-9 flex items-center justify-center rounded-lg border text-lg hover:bg-[--accent] transition-colors ${tplOpen ? 'border-[--primary] bg-[--primary]/10' : 'border-[--input]'}`}>
                📋
              </button>
            )}
            {!testMode && (
              <button onClick={() => { setQrOpen(!qrOpen); setTplOpen(false) }} title="Respostas rápidas (ou digite / no campo)"
                className={`shrink-0 w-9 h-9 flex items-center justify-center rounded-lg border text-lg hover:bg-[--accent] transition-colors ${qrOpen ? 'border-[--primary] bg-[--primary]/10' : 'border-[--input]'}`}>
                ⚡
              </button>
            )}
            <div className="flex-1 flex flex-col gap-1">
              {pastedPreview && (
                <div className="relative inline-block self-start">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={pastedPreview} alt="preview" className="max-h-32 rounded-lg border border-[--border] object-contain" />
                  <button onClick={cancelPaste} title="Remover imagem"
                    className="absolute -top-2 -right-2 w-5 h-5 rounded-full bg-red-500 text-white text-xs flex items-center justify-center leading-none">✕</button>
                </div>
              )}
              <textarea value={text} onChange={(e) => setText(e.target.value)}
                rows={Math.min(6, Math.max(1, text.split('\n').length))}
                onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); if (!/^\/\S*$/.test(text)) send() } }}
                onPaste={handlePaste}
                spellCheck lang="pt-BR" autoCorrect="on"
                placeholder={pastedFile ? 'Legenda (opcional)…' : testMode ? '📱 Mensagem do cliente (teste do bot)…' : 'Escreva uma mensagem ou cole uma imagem (Ctrl+V)…'}
                className={`px-3 py-2 rounded-lg border text-sm outline-none ${testMode ? 'border-violet-400 bg-violet-50 dark:bg-violet-950/20' : pastedFile ? 'border-blue-400 bg-[--background]' : 'border-[--input] bg-[--background]'} resize-none`} />
              {!testMode && (
                <div className="flex gap-2 self-start">
                  <button onClick={corrigirTexto} disabled={corrigindo || improving || !text.trim()}
                    title="Corrige só os erros de digitação e ortografia, sem mudar o texto"
                    className="text-left px-3 py-1.5 rounded-lg text-sm bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-50 font-medium">
                    {corrigindo ? '⏳ Corrigindo...' : '✔️ Corrigir texto'}
                  </button>
                  <button onClick={melhorarComIA} disabled={improving || corrigindo || !text.trim()}
                    className="text-left px-3 py-1.5 rounded-lg text-sm bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-50 font-medium">
                    {improving ? '⏳ Melhorando...' : '✨ Melhorar ou Arrumar'}
                  </button>
                </div>
              )}
            </div>
            <button onClick={send} disabled={sending || uploading || (!text.trim() && !pastedFile)}
              className={`px-4 py-2 rounded-lg text-sm font-medium disabled:opacity-50 ${testMode ? 'bg-violet-600 text-white' : 'bg-[--primary] text-[--primary-foreground]'}`}>
              {testMode ? '🧪' : uploading ? '⏳' : corrigindo && sending ? '✔️…' : 'Enviar'}
            </button>
          </div>
          <button onClick={() => setTestMode(!testMode)}
            className={`text-[11px] px-2 py-0.5 rounded-full border transition ${testMode ? 'bg-violet-100 dark:bg-violet-950/30 border-violet-400 text-violet-700 dark:text-violet-300' : 'border-[--border] text-[--muted-foreground] hover:border-violet-400 hover:text-violet-600'}`}>
            {testMode ? '🧪 Modo teste ativo — enviando como cliente' : '🧪 Testar bot (simular cliente)'}
          </button>
          {!testMode && (
            <label className="ml-2 inline-flex items-center gap-1 text-[11px] text-[--muted-foreground] cursor-pointer select-none"
              title="Corrige ortografia e gramática ao enviar. Comandos (faz…, cota belenus…) não são mexidos.">
              <input type="checkbox" checked={autoCorrigir} onChange={(e) => trocarAutoCorrigir(e.target.checked)} />
              ✔️ Correção automática ao enviar
            </label>
          )}
        </div>
      </div>

      {/* ── Painel lateral do lead ── */}
      <div className="w-80 shrink-0 overflow-auto p-4 space-y-5 text-sm">
        <div>
          <p className="font-bold text-base">{lead.title}</p>
          <p className="text-xs text-[--muted-foreground]">{lead.pipeline.icon} {lead.pipeline.name}</p>
        </div>

        {/* Etapa — transferir o lead de etapa */}
        <div>
          <label className="block text-xs font-medium text-[--muted-foreground] mb-1">Etapa (transferir)</label>
          <select value={lead.stage.id} onChange={(e) => {
            const destino = lead.pipeline.stages.find((s) => s.id === e.target.value)
            // 💰 Fechou (venda ganha): pede o valor REAL da venda — é ele que conta (Marketing e Meta)
            if (destino?.isWon) {
              const r = prompt(`Valor da venda (R$) — o valor real fechado com o cliente:`, String(lead.value || ''))
              if (r === null) { e.target.value = lead.stage.id; return }   // cancelou → não move
              const valor = lerValorBRL(r)
              if (!valor) { alert('Valor inválido. O lead não foi movido.'); e.target.value = lead.stage.id; return }
              run(async () => { await updateLeadValue(lead.id, valor); await moveLeadStage(lead.id, destino.id) })
              return
            }
            run(() => moveLeadStage(lead.id, e.target.value))
          }}
            className="w-full px-2 py-1.5 rounded-lg border border-[--input] bg-[--background] text-sm font-medium">
            {lead.pipeline.stages.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </div>

        {/* Valor */}
        <div>
          <label className="block text-xs font-medium text-[--muted-foreground] mb-1" title="Digite o valor real quando o projeto mudar: a simulação é recalculada e a IA não troca mais esse valor.">Valor da venda (R$) ✏️</label>
          <input type="number" key={`valor-${lead.value}`} defaultValue={lead.value} onBlur={(e) => run(() => updateLeadValue(lead.id, parseFloat(e.target.value) || 0))}
            className="w-full px-2 py-1.5 rounded-lg border border-[--input] bg-[--background] text-sm" />
        </div>

        {/* Contato */}
        <div className="space-y-1">
          <p className="text-xs font-medium text-[--muted-foreground]">Contato</p>
          <p>{lead.contact?.name ?? '—'}</p>
          <p className="text-[--muted-foreground] text-xs">{lead.contact?.phone ?? '—'}</p>
          <p className="text-[--muted-foreground] text-xs">{lead.contact?.email ?? '—'}</p>
        </div>

        {/* Qualificação */}
        <div>
          <p className="text-xs font-medium text-[--muted-foreground] mb-1">Qualificação</p>
          {([['Conta de luz', fmtBRL(cf.billValue)], ['Consumo', cf.consumoKwh ? `${cf.consumoKwh} kWh` : '—'], ['Imóvel', (cf.propertyType as string) ?? '—'], ['Telhado', (cf.roofType as string) ?? '—'], ['Medidor', (cf.medidor as string) ?? '—'], ['Cidade', (cf.city as string) ?? '—']] as [string, string][]).map(([k, v]) => (
            <div key={k} className="flex justify-between gap-2"><span className="text-[--muted-foreground]">{k}</span><span className="font-medium">{v}</span></div>
          ))}
        </div>

        {/* Origem real do lead (anúncio/campanha) — só mostra quando existe dado de verdade */}
        {(() => {
          const origin = summarizeLeadOrigin(lead.contact)
          if (!origin) return null
          return (
            <div>
              <p className="text-xs font-medium text-[--muted-foreground] mb-1">Origem</p>
              <p className="text-xs font-medium">{origin.label}</p>
              {origin.detail && <p className="text-[--muted-foreground] text-xs truncate" title={origin.detail}>{origin.detail}</p>}
            </div>
          )
        })()}

        {/* ☀️ Simulação Solar */}
        {(() => {
          const s = cf.solar as Record<string, number> | undefined
          if (!s) return null
          return (
            <div className="p-3 rounded-xl bg-gradient-to-br from-amber-50 to-orange-50 dark:from-amber-950/30 dark:to-orange-950/20 border border-amber-200 dark:border-amber-900/40">
              <p className="text-xs font-semibold text-amber-700 dark:text-amber-400 mb-1.5">☀️ Simulação Solar{(s as { valorManual?: boolean }).valorManual ? ' · valor da venda' : ''}</p>
              {([['Sistema', fmtBRL(s.valorSistema)], ['Economia/mês', fmtBRL(s.economiaMensal)], ['Payback', `${s.paybackAnos} anos`], ['Economia 30 anos', fmtBRL(s.economia30Anos)], ['Menor parcela', fmtBRL(s.menorParcela)]] as [string, string][]).map(([k, v]) => (
                <div key={k} className="flex justify-between gap-2"><span className="text-[--muted-foreground]">{k}</span><span className="font-medium">{v}</span></div>
              ))}
            </div>
          )
        })()}

        {/* ⏰ Próxima atividade automática programada */}
        <div>
          <p className="text-xs font-medium text-[--muted-foreground] mb-1">Próxima atividade automática</p>
          {lead.scheduledActions.length === 0 ? (
            <p className="text-xs text-[--muted-foreground] italic">Nenhuma ação automática programada.</p>
          ) : (
            <div className="space-y-1">
              {lead.scheduledActions.map((a, i) => (
                <div key={a.id} className={`flex justify-between gap-2 text-xs ${i === 0 ? 'font-medium' : 'text-[--muted-foreground]'}`}>
                  <span>{actionLabel(a.type)}</span>
                  <span className="whitespace-nowrap">{horaBrasilia(a.runAt)}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* 📲 Cliente pediu para ser chamado em outro número */}
        <OutroNumero leadId={lead.id} propostas={(lead.messages as Array<{ id: string; direction: string; mediaType: string | null; createdAt: string; content: string | null }>).filter((m) => m.direction === 'outbound' && m.mediaType === 'document' && /or[çc]amento|proposta/i.test(m.content ?? '')).slice(-6)} />

        {/* Tarefas */}
        <div>
          <p className="text-xs font-medium text-[--muted-foreground] mb-1">Tarefas</p>
          {lead.tasks.filter((t) => t.status === 'pending').map((t) => (
            <label key={t.id} className="flex items-center gap-2 text-xs py-0.5">
              <input type="checkbox" onChange={() => run(() => completeTask(t.id))} /> {t.title}
            </label>
          ))}
          <AddTask leadId={lead.id} run={run} />
        </div>

        {/* Timeline / Notas */}
        <div>
          <p className="text-xs font-medium text-[--muted-foreground] mb-1">Timeline</p>
          <AddNote leadId={lead.id} run={run} />
          <div className="space-y-1.5 mt-2">
            {lead.notes.map((n) => (
              <div key={n.id} className="text-xs">
                <span className={n.type !== 'note' ? 'text-[--muted-foreground] italic' : ''}>
                  {n.type === 'stage_change' ? '🔀 ' : n.type === 'system' ? '⚙️ ' : '📝 '}{n.content}
                </span>
                {n.author && <span className="text-[--muted-foreground]"> — {n.author.name}</span>}
              </div>
            ))}
          </div>
        </div>

        {/* Apagar lead */}
        <div className="pt-2 border-t border-[--border] space-y-2">
          {/* 🚫 Bloquear (dono, 07/12/2026): quem manda mensagem fora do propósito */}
          {(lead.customFields ?? {}).bloqueado ? (
            <button
              onClick={() => { if (confirm('Desbloquear este contato? As mensagens dele voltam a chegar.')) run(() => bloquearContato(lead.id, false)) }}
              className="w-full px-3 py-2 rounded-lg border border-[--border] text-sm font-medium hover:bg-[--muted]">
              ✅ Desbloquear contato
            </button>
          ) : (
            <button
              onClick={() => { if (confirm(`Bloquear "${lead.title}"? As mensagens dele passam a ser ignoradas: não entram no Inbox, a IA não responde e nada é enviado. Dá para desbloquear depois.`)) run(() => bloquearContato(lead.id, true)) }}
              className="w-full px-3 py-2 rounded-lg border border-orange-300 dark:border-orange-900/50 text-orange-700 dark:text-orange-400 text-sm font-medium hover:bg-orange-50 dark:hover:bg-orange-950/30">
              🚫 Bloquear contato (fora do nosso propósito)
            </button>
          )}
          <button
            onClick={() => {
              if (deleting) return
              if (!confirm(`Apagar o lead "${lead.title}"? Isso remove a conversa, mensagens, tarefas e notas. Não dá pra desfazer.`)) return
              setDeleting(true)
              startTransition(async () => { await deleteLead(lead.id); router.push('/leads') })
            }}
            disabled={deleting}
            className="w-full px-3 py-2 rounded-lg border border-red-300 dark:border-red-900/50 text-red-600 dark:text-red-400 text-sm font-medium hover:bg-red-50 dark:hover:bg-red-950/30 disabled:opacity-50">
            {deleting ? 'Apagando…' : '🗑️ Apagar lead'}
          </button>
        </div>
      </div>
    </div>
  )
}

function AddTask({ leadId, run }: { leadId: string; run: (fn: () => Promise<unknown>) => void }) {
  const [t, setT] = useState('')
  return (
    <div className="flex gap-1 mt-1">
      <input value={t} onChange={(e) => setT(e.target.value)} placeholder="+ tarefa" className="flex-1 px-2 py-1 rounded border border-[--input] bg-[--background] text-xs" />
      <button onClick={() => { if (t.trim()) { run(() => addTask(leadId, t)); setT('') } }} className="text-xs px-2 rounded bg-[--primary] text-[--primary-foreground]">ok</button>
    </div>
  )
}

function AddNote({ leadId, run }: { leadId: string; run: (fn: () => Promise<unknown>) => void }) {
  const [t, setT] = useState('')
  return (
    <div className="flex gap-1">
      <input value={t} onChange={(e) => setT(e.target.value)} placeholder="+ nota" className="flex-1 px-2 py-1 rounded border border-[--input] bg-[--background] text-xs" />
      <button onClick={() => { if (t.trim()) { run(() => addNote(leadId, t)); setT('') } }} className="text-xs px-2 rounded bg-[--primary] text-[--primary-foreground]">ok</button>
    </div>
  )
}
