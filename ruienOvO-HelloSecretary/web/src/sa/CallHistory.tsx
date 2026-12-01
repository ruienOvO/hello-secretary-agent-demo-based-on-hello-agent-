import { useCallback, useEffect, useRef, useState } from 'react'
import { errorText } from '../api'
import { Modal } from '../Dialogs'
import { getCallDetail, getCallPage, type CallDetail, type CallPage, type CallSummary } from './callHistoryApi'

const callKinds = { model: '模型对话', web: '联网查询', embedding: '文本向量化' }
const callStatuses = { completed: '已完成', error: '失败', running: '进行中', incomplete: '记录不完整' }
const outputNotes = {
  response: '服务商返回的数据。',
  stream: '服务商返回的流式分块，按收到的顺序排列。',
  recorded: '这条历史记录保留了已解析的输出。',
  unavailable: '这条记录没有可查看的原始输出。',
}
const localTime = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'short', timeStyle: 'medium', hourCycle: 'h23' })

function CallTime({ call }: { call: CallSummary }) {
  const date = new Date(call.created_at)
  return <time dateTime={call.created_at}>
    {Number.isNaN(date.getTime()) ? call.created_at : localTime.format(date)}
    {call.time_precision === 'run' && '（运行开始）'}
  </time>
}

function CallStatus({ status }: { status: CallSummary['status'] }) {
  return <span className={`rounded-full border border-white/10 px-2 py-1 text-xs ${status === 'error' ? 'text-[var(--error)]' : 'text-slate-400'}`}>
    {callStatuses[status]}
  </span>
}

function CallReadout({ value }: { value: unknown }) {
  return <pre className="readout max-h-[42dvh] overflow-auto" tabIndex={0}>
    {typeof value === 'string' ? value : JSON.stringify(value, null, 2)}
  </pre>
}

function CallOutput({ detail }: { detail: CallDetail }) {
  const hasTools = Boolean(detail.tool_calls?.length)
  const hasAssembledOutput = Boolean(detail.content) || hasTools
  const responseNote = detail.response == null && detail.status === 'running'
    ? '调用进行中，稍后可刷新记录查看输出。'
    : outputNotes[detail.output_format]

  if (!hasAssembledOutput) return <>
    <p className="muted text-xs">{responseNote}</p>
    {detail.response != null && <CallReadout value={detail.response} />}
  </>

  return <>
    {detail.content && <section className="grid gap-2">
      <h3 className="text-sm font-semibold">完整文本</h3>
      <CallReadout value={detail.content} />
    </section>}
    {hasTools && <section className="grid gap-2">
      <h3 className="text-sm font-semibold">工具调用</h3>
      <CallReadout value={detail.tool_calls} />
    </section>}
    {detail.response != null && <details className="rounded-xl border border-white/10 p-2">
      <summary className="cursor-pointer text-sm font-semibold">
        {{ stream: '原始流', recorded: '历史记录的输出数据', response: '原始响应', unavailable: '响应数据' }[detail.output_format]}
      </summary>
      <p className="muted my-2 text-xs">{responseNote}</p>
      <CallReadout value={detail.response} />
    </details>}
  </>
}

const detailViews = { request: '模型输入', response: '模型输出', record: '原始记录' }
type DetailView = keyof typeof detailViews

function CallDetailDialog({ call, close }: { call: CallSummary; close: () => void }) {
  const [detail, setDetail] = useState<CallDetail>()
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [view, setView] = useState<DetailView>('request')

  useEffect(() => {
    const abort = new AbortController()
    void getCallDetail(call.id, abort.signal).then(result => {
      if (!abort.signal.aborted) setDetail(result)
    }).catch(error => {
      if (!abort.signal.aborted) setError(errorText(error))
    })
    return () => abort.abort()
  }, [call.id, attempt])

  const current = detail ?? call
  return <Modal title="调用详情" onClose={close} wide>
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <strong>{callKinds[current.kind]} #{current.id}</strong>
        <CallStatus status={current.status} />
      </div>
      <dl className="grid gap-x-4 gap-y-2 text-sm [overflow-wrap:anywhere] sm:grid-cols-2">
        <div><dt className="muted text-xs">会话</dt><dd>{current.session_title || current.session}</dd></div>
        <div><dt className="muted text-xs">时间</dt><dd><CallTime call={current} /></dd></div>
        <div><dt className="muted text-xs">角色</dt><dd>{current.role || '未记录'}</dd></div>
        <div><dt className="muted text-xs">模型</dt><dd>{current.model || '未记录'}</dd></div>
      </dl>

      {error && <p className="notice error [overflow-wrap:anywhere]" role="alert">读取详情失败。{error}{' '}
        <button className="btn" type="button" onClick={() => { setError(''); setAttempt(attempt + 1) }}>重试</button>
      </p>}
      {!error && !detail && <p className="muted" role="status">正在读取调用详情…</p>}
      {detail && <>
        {detail.error && <p className="notice error whitespace-pre-wrap [overflow-wrap:anywhere]" role="alert">{detail.error}</p>}
        <div className="flex flex-wrap gap-2 border-t border-white/10 pt-3" role="group" aria-label="详情视图">
          {(Object.keys(detailViews) as DetailView[]).map(key => <button key={key} type="button"
            className={`btn ${view === key ? 'primary' : ''}`} aria-pressed={view === key} onClick={() => setView(key)}>
            {detailViews[key]}
          </button>)}
        </div>
        {view === 'request' && (detail.request == null
          ? <p className="muted">这条记录没有可查看的请求内容。</p>
          : <CallReadout value={detail.request} />)}
        {view === 'response' && <CallOutput detail={detail} />}
        {view === 'record' && <CallReadout value={detail} />}
      </>}
    </div>
  </Modal>
}

export function CallHistory() {
  const [page, setPage] = useState<CallPage>()
  const [selected, setSelected] = useState<CallSummary>()
  const [loading, setLoading] = useState(true)
  const [failure, setFailure] = useState<{ text: string; before?: number }>()
  const active = useRef<AbortController | null>(null)

  const load = useCallback(async (before?: number) => {
    if (active.current) return
    const abort = new AbortController()
    active.current = abort
    setLoading(true)
    setFailure(undefined)
    try {
      const result = await getCallPage(abort.signal, before)
      if (!abort.signal.aborted) setPage(current => ({
        calls: before === undefined ? result.calls : [...(current?.calls ?? []), ...result.calls],
        previous: result.previous,
      }))
    } catch (error) {
      if (!abort.signal.aborted) setFailure({ text: errorText(error), before })
    } finally {
      if (!abort.signal.aborted) {
        active.current = null
        setLoading(false)
      }
    }
  }, [])

  useEffect(() => {
    void load()
    return () => { active.current?.abort(); active.current = null }
  }, [load])

  return <section className="app-card mt-3 rounded-2xl bg-white/[0.045] p-3 md:mt-4 md:p-5" aria-labelledby="call-history-title">
    <header className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-lg font-semibold" id="call-history-title">调用记录</h2>
      <button className="btn" type="button" disabled={loading} onClick={() => void load()}>刷新</button>
    </header>

    {failure && <p className="notice error mt-3 [overflow-wrap:anywhere]" role="alert">读取调用记录失败。{failure.text}{' '}
      <button className="btn" type="button" onClick={() => void load(failure.before)}>重试</button>
    </p>}
    {loading && <p className="muted mt-3 text-sm" role="status">正在读取调用记录…</p>}
    {!loading && page?.calls.length === 0 && <p className="muted mt-3 text-sm">暂无调用记录。</p>}
    {page && page.calls.length > 0 && <>
      <ol className="mt-3 grid gap-2" aria-label="按时间倒序排列的调用">
        {page.calls.map(call => <li key={call.id}>
          <button type="button" className="grid w-full min-w-0 gap-1 rounded-xl border border-white/10 bg-white/[0.035] p-3 text-left hover:bg-white/[0.06] [overflow-wrap:anywhere]"
            onClick={() => setSelected(call)}>
            <span className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
              <span className="font-semibold">{callKinds[call.kind]} #{call.id}</span>
              <CallStatus status={call.status} />
            </span>
            <span className="text-sm">会话 {call.session_title || call.session}</span>
            <span className="text-xs text-slate-400">{call.role || '角色未记录'} · {call.model || '模型未记录'}</span>
            <span className="text-xs text-slate-400"><CallTime call={call} /></span>
          </button>
        </li>)}
      </ol>
      {page.previous !== null && <button className="btn mt-3" type="button" disabled={loading}
        onClick={() => void load(page.previous ?? undefined)}>加载更早的调用</button>}
    </>}
    {selected && <CallDetailDialog key={selected.id} call={selected} close={() => setSelected(undefined)} />}
  </section>
}
