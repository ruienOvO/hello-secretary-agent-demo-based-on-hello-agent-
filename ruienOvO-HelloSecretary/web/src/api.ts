export type Task = {
  id: string
  title: string
  date: string | null
  time: string | null
  notes: string | null
  status: 'pending' | 'done'
  created_at: string
  completed_at?: string
}

type LogFields = { subject: string; minutes?: number; date?: string; start_time?: string; end_time?: string; notes?: string }
export type TimeLog = {
  id: string; subject: string; minutes: number; date: string; notes: string | null; created_at: string
  start_time?: string; end_time?: string
}
type LogTotals = { total_minutes: number; timed_recorded_minutes: number; timed_unique_minutes: number; untimed_minutes: number }
export type Reminder = { id: string; title: string; date: string; time: string; status: 'pending' | 'sent' | 'cancelled'; late?: boolean }
export type Review = { id: string; date: string; summary: string }
export type Memory = {
  memory_id: string; content: string; source: string; kind: string; status: string; updated_at: string
  created_at?: string; supersedes?: string | null; effective_on?: string | null; expires_on?: string | null
  uncertain?: boolean; as_of_status?: string
}
export type Document = { document_id: string; source_id?: string; title: string; source: string; chunks: number; pages?: number; version: string }
export type Source = { source_id: string; source: string; citation: string; content: string; page?: number; heading?: string; active?: boolean }
export type Session = { id: string; title: string }
export type Message = { id?: number; created_at?: string; role: 'user' | 'assistant'; content: string; run_id?: string | null }

export type Action =
  | { type: 'add_task'; title: string; date?: string; time?: string; notes?: string }
  | { type: 'update_task'; id: string; title?: string; date?: string; time?: string; notes?: string; status?: 'pending' | 'done' }
  | { type: 'delete_task'; id: string }
  | ({ type: 'log_time' } & LogFields)
  | ({ type: 'update_log'; id: string } & Partial<LogFields>)
  | { type: 'delete_log'; id: string }
  | { type: 'add_reminder'; title: string; date: string; time: string }
  | { type: 'cancel_reminder'; id: string }
  | { type: 'add_review'; date: string; summary: string }
  | { type: 'remember'; content: string }

export type Draft = { id: string; revision: number; source: string; session?: string; actions: Action[]; status: 'open' | 'applied' | 'rejected'; created_at: string; run_id?: string }
export type Operation = { id: string; session: string | null; draft_id: string; actions: Action[]; status: 'applied' | 'undone'; created_at: string; run_id?: string }
export type Workspace = {
  tasks: Task[]
  logs: TimeLog[]
  log_totals_by_date: Record<string, LogTotals>
  reminders: Reminder[]
  reviews: Review[]
  drafts: Draft[]
  operations: Operation[]
  memories: Memory[]
  documents: Document[]
  sessions: Session[]
  model: string
  configured: boolean
}

type Decision = { status: string; message?: string }
type ChatEvent =
  | { type: 'text' | 'status' | 'error'; text: string; run_id?: string }
  | { type: 'done'; run_id: string }

export const emptyWorkspace: Workspace = {
  tasks: [], logs: [], log_totals_by_date: {}, reminders: [], reviews: [], drafts: [], operations: [],
  memories: [], documents: [], sessions: [], model: '', configured: false,
}

export const encode = encodeURIComponent

async function request(path: string, init?: RequestInit) {
  const response = await fetch('/api' + path, init)
  if (!response.ok) {
    const payload: { detail?: unknown; message?: unknown } = await response.json().catch(() => ({}))
    const message = payload.detail ?? payload.message
    throw new Error(typeof message === 'string' ? message : '请求失败（HTTP ' + response.status + '）')
  }
  return response
}

async function get<T>(path: string, signal?: AbortSignal): Promise<T> {
  const response = await request(path, { signal })
  return response.json()
}

async function post<T>(path: string, data?: object): Promise<T> {
  const response = await request(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data ?? {}),
  })
  return response.json()
}

function checked(result: Decision) {
  if (result.status === 'error') throw new Error(result.message || '操作失败')
  return result
}

export function getWorkspace() { return get<Workspace>('/state') }
export function getSession(id: string, signal?: AbortSignal, before?: number) {
  return get<{ messages: Message[]; previous: number | null }>('/sessions/' + encode(id) + '?limit=60' + (before ? '&before=' + before : ''), signal)
}
export function getSource(id: string) { return get<Source>('/sources/' + encode(id)) }
export function getRun(id: string) { return get<Record<string, unknown>>('/runs/' + encode(id)) }
export async function createDraft(actions: Action[], session: string) {
  return checked(await post<Decision>('/drafts', { actions, session, request_id: crypto.randomUUID() }))
}
export async function decideDraft(draft: Draft, decision: 'confirm' | 'reject') {
  return checked(await post<Decision>('/drafts/' + encode(draft.id) + '/' + decision, { revision: draft.revision }))
}
export async function undoOperation(id: string) {
  return checked(await post<Decision>('/operations/' + encode(id) + '/undo'))
}
export async function importDocument(file: File) {
  const data = new FormData()
  data.append('file', file)
  const response = await request('/import', { method: 'POST', body: data })
  return checked(await response.json())
}

export async function streamChat(session: string, message: string, onEvent: (event: ChatEvent) => void) {
  const response = await request('/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ session, message, request_id: crypto.randomUUID() }),
  })
  if (!response.body) throw new Error('服务器未返回消息流。')
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  let pending = ''
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      pending += value
      const lines = pending.split('\n')
      pending = lines.pop() || ''
      for (const line of lines) {
        if (line.trim()) onEvent(JSON.parse(line) as ChatEvent)
      }
    }
    if (pending.trim()) onEvent(JSON.parse(pending) as ChatEvent)
  } finally {
    reader.releaseLock()
  }
}

export function errorText(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}



