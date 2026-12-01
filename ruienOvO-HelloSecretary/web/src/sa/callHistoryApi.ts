export type CallSummary = {
  id: number
  run_id: string
  session: string
  session_title?: string | null
  role: string | null
  model: string | null
  kind: 'model' | 'web' | 'embedding'
  status: 'completed' | 'error' | 'running' | 'incomplete'
  created_at: string
  time_precision: 'call' | 'run'
}

export type CallPage = { calls: CallSummary[]; previous: number | null }

export type CallDetail = CallSummary & {
  request: unknown
  response: unknown
  content?: string | null
  tool_calls?: unknown[] | null
  error: string | null
  output_format: 'response' | 'stream' | 'recorded' | 'unavailable'
}

async function readCalls<T>(path: string, signal: AbortSignal): Promise<T> {
  const response = await fetch('/api/calls' + path, { signal })
  if (!response.ok) {
    const payload: { detail?: unknown } = await response.json().catch(() => ({}))
    throw new Error(typeof payload?.detail === 'string' ? payload.detail : `请求失败（HTTP ${response.status}）`)
  }
  return response.json()
}

export function getCallPage(signal: AbortSignal, before?: number) {
  return readCalls<CallPage>('?limit=30' + (before === undefined ? '' : `&before=${before}`), signal)
}

export function getCallDetail(id: number, signal: AbortSignal) {
  return readCalls<CallDetail>(`/${id}`, signal)
}
