// Equipe de IA do Mind (Mind Agent Factory) no KeroSolar CRM — pedido K1 (autorizado pelo dono em 29/11/2026).
// O Mind PENSA e executa (tarefas, entregas, custo); este CRM é a JANELA da KeroSolar e o DONO dos dados de atendimento.
// Mesmo contrato do Avendo (B8, `packages/crm/src/agents.ts` de lá): as 7 ferramentas `crm.*` que o Mind chama pelo Nervo,
// a privacidade do que sai para o Mind e a regra de aprovação por hash. Este arquivo é a parte SEM banco.
import { createHash } from 'node:crypto'

/** Equipe de atendimento no catálogo do Mind (a mesma para qualquer CRM do ecossistema). */
export const ATENDIMENTO_TEAM = 'avendo.atendimento'

/**
 * O CRM da KeroSolar atende UM cliente só (a própria KeroSolar): este é o `clientAccountId` dela no Mind. Toda chamada do Mind
 * com outro cliente é recusada (`unknown_client`).
 */
export const KEROSOLAR_CLIENT_ACCOUNT_ID = 'kerosolar'

/** Ferramentas `crm.*` que o Mind chama neste CRM (catálogo do Mind, `CRM_TOOLS`). */
export const CRM_TOOL_OPERATIONS = ['crm.leads.list', 'crm.conversations.list', 'crm.losses.list', 'crm.followup.draft', 'crm.supervision.note', 'crm.lead.qualify', 'crm.message.send'] as const
export type CrmToolOperation = (typeof CRM_TOOL_OPERATIONS)[number]
/** Efeito externo: só com a aprovação gravada na janela deste CRM. */
export const EXTERNAL_TOOLS: ReadonlySet<string> = new Set(['crm.lead.qualify', 'crm.message.send'])
/** Avisos do Mind que este CRM consome. */
export const AGENT_EVENTS = ['agent.run.updated', 'agent.approval.requested', 'agent.artifact.ready', 'agent.run.finished'] as const

/**
 * Chave do ENVIO REAL de mensagem pela equipe de IA (`crm.message.send`). Desligada por padrão: só liga com o valor exato
 * `ligado`. Ligar é decisão explícita do dono (09/12/2026), depois de ver as primeiras tarefas. Desligada, a ferramenta
 * devolve a recusa `send_disabled` ("simulado") e nada sai para o cliente; a aprovação também não é gasta.
 */
export const REAL_SEND_ENV = 'AGENTES_ENVIO_REAL'
export const realSendEnabled = (env: Record<string, string | undefined>): boolean => env[REAL_SEND_ENV]?.trim() === 'ligado'
export const SEND_DISABLED_MESSAGE =
  'SIMULADO: o envio real de mensagens pela equipe de IA está DESLIGADO neste CRM (AGENTES_ENVIO_REAL). Nada foi enviado ao cliente; ligar é decisão do dono.'
export const NOT_CONNECTED_MESSAGE = 'O CRM ainda não está conectado ao Mind. Conecte em Insta/Face → "Conectar ao Mind".'
export const RECONNECT_MESSAGE = 'O dono precisa reconectar o CRM no Mind para liberar a equipe de IA (a conexão atual não tem essa permissão).'

// ------------------------------------------------------------------ contrato das ferramentas

export type ToolRefusal = { ok: false; error: { code: string; message: string; retryable: boolean }; simulated?: true }
export type ToolResult = { ok: true; data: Record<string, unknown> } | ToolRefusal
export const refuse = (code: string, message: string, retryable = false): ToolRefusal => ({ ok: false, error: { code, message: message.slice(0, 300), retryable } })
export const isRefusal = (v: unknown): v is ToolRefusal => !!v && typeof v === 'object' && (v as ToolRefusal).ok === false

/** Id da execução do Mind no começo da chave da chamada: `<runId>:<tarefa>:...` (ação: `<runId>:<tarefa>:r<rodada>:<i>`; leitura: `...:ctx:<ferramenta>`). */
export function runIdOf(key: unknown): string | null {
  if (typeof key !== 'string') return null
  const id = key.split(':')[0] ?? ''
  return /^[A-Za-z0-9_.-]{1,64}$/.test(id) ? id : null
}

/** JSON com as chaves em ordem (o mesmo objeto dá sempre o mesmo texto). */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null'
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  const obj = value as Record<string, unknown>
  const keys = Object.keys(obj).filter((k) => obj[k] !== undefined).sort()
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(',')}}`
}

/**
 * Hash estável dos parâmetros de uma ação: o MESMO para o que a supervisão aprovou e para o que o Mind pede para executar.
 * O Mind (desde 28/11) acrescenta `approvalRef` aos parâmetros na hora de executar; ele não faz parte da ação aprovada e fica fora.
 */
export function paramsHash(params: unknown): string {
  const p = params && typeof params === 'object' && !Array.isArray(params) ? { ...(params as Record<string, unknown>) } : {}
  delete p.approvalRef
  return createHash('sha256').update(canonicalJson(p)).digest('hex')
}

const pick = (params: unknown, keys: readonly string[], max: number): string | undefined => {
  if (!params || typeof params !== 'object') return undefined
  for (const k of keys) {
    const v = (params as Record<string, unknown>)[k]
    if (typeof v === 'string' && v.trim()) return v.trim().slice(0, max)
  }
  return undefined
}
/** Texto da mensagem/rascunho proposto pelo agente (nomes em português ou inglês). */
export const textParam = (params: unknown, max = 2000) => pick(params, ['texto', 'text', 'mensagem', 'message', 'conteudo', 'content'], max)
/** Etapa proposta (id ou nome da etapa). */
export const stageParam = (params: unknown) => pick(params, ['etapa', 'stage', 'stageId', 'stage_id', 'etapa_sugerida', 'etapaSugerida'], 80)
export const reasonParam = (params: unknown) => pick(params, ['motivo', 'reason', 'justificativa'], 300)

// ------------------------------------------------------------------ dado pessoal fora do que sai para o Mind

const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi
const CNPJ_RE = /\b\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}\b/g
const CPF_RE = /\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g
// telefone: 8+ dígitos com separadores comuns (+55 (11) 98888-7777, 11 988887777, 5511988887777)
const PHONE_RE = /\+?\(?\d[\d\s().-]{6,}\d/g

/**
 * Tira telefone, e-mail e documento (CPF/CNPJ) de um texto antes de mandar ao Mind, e corta no tamanho. Os agentes nunca
 * precisam desses dados para analisar o atendimento (e as regras deles proíbem pedir ou repetir dado pessoal).
 */
export function scrubText(text: unknown, max = 300): string {
  if (typeof text !== 'string') return ''
  const out = text
    .replace(EMAIL_RE, '[e-mail]')
    .replace(CNPJ_RE, '[documento]')
    .replace(CPF_RE, '[documento]')
    .replace(PHONE_RE, (m) => (m.replace(/\D/g, '').length >= 8 ? '[telefone]' : m))
    .replace(/\s+/g, ' ')
    .trim()
  return out.length > max ? `${out.slice(0, max - 1)}…` : out
}

/** Código estável de um motivo de perda (texto livre no CRM): minúsculas, sem acento, hífens. */
export function reasonCode(reason: string): string {
  return (
    reason
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'sem-motivo'
  )
}

export const normName = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase()

// ------------------------------------------------------------------ registro local (agent_runs / agent_approvals)

export type AgentRunStatus = 'requesting' | 'queued' | 'running' | 'awaiting_approval' | 'blocked' | 'succeeded' | 'partial' | 'failed' | 'cancelled' | 'refused'

export interface AgentRunRecord {
  id: string
  idempotencyKey: string
  runId: string | null
  team: string
  objective: string
  autonomy: 1 | 2
  /** Orçamento de CUSTO de IA (o que o Mind segura), em centavos. KeroSolar é do grupo do dono: isenta, só medida. */
  budgetCents: number
  status: AgentRunStatus
  /** Custo REAL medido no fim (`agent.run.finished`); `null` enquanto não terminou. */
  costCents: number | null
  note: string | null
  createdBy: string
  createdAt: number
  updatedAt: number
}

export type ApprovalStatus = 'deciding' | 'decided' | 'failed'
export interface AgentApprovalRecord {
  approvalId: string
  runId: string
  operation: string
  target: string
  paramsHash: string
  actionHash: string
  summary: string | null
  decision: 'approve' | 'reject'
  status: ApprovalStatus
  /** Usuário (administrador) do CRM que decidiu. A ação roda em nome dele. */
  decidedBy: string
  decidedAt: number
  performedKey: string | null
  performedRef: string | null
  performedAt: number | null
  error: string | null
}
