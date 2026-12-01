import { Fragment, useEffect, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode, type RefObject } from 'react'
import type { Draft, Message, Operation, Workspace } from './api'
import { AssistantDraftCard, AssistantOperationHistory, AssistantOperationReceipt } from './AssistantActionCards'
import './chat-viewport.css'

type ChatProps = {
  data: Workspace
  session: string
  messages: Message[]
  hasEarlier: boolean
  loadEarlier: () => Promise<void>
  input: string
  setInput: (value: string) => void
  status: string
  error: string
  notice: string
  busy: boolean
  sending: boolean
  connected: boolean
  mobile: boolean
  focus: number
  onClose: () => void
  onSend: () => void
  onSwitch: (id: string) => void
  onDecision: (draft: Draft, decision: 'confirm' | 'reject') => void
  onUndo: (id: string) => void
  showSource: (id: string) => void
  showRun: (id: string) => void
}

// The panel, settings menu, message layout, and composer are adapted from
// Secretary Agent app/components/AssistantChatPanel.tsx.
export function Chat({
  data, session, messages, hasEarlier, loadEarlier, input, setInput, status, error, notice, busy, sending, connected, mobile, focus,
  onClose, onSend, onSwitch, onDecision, onUndo, showSource, showRun,
}: ChatProps) {
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const settingsRef = useRef<HTMLDivElement>(null)
  const gearRef = useRef<HTMLButtonElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const nearBottomRef = useRef(true)
  const historyAnchorRef = useRef<{ height: number; top: number; first: number | undefined } | null>(null)
  const drafts = data.drafts.filter(draft => draft.status === 'open' && (!draft.session || draft.session === session))
  const draftIds = new Set(data.drafts.filter(draft => draft.session === session).map(draft => draft.id))
  const operations = data.operations.filter(operation => !operation.session || operation.session === session || draftIds.has(operation.draft_id))
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
  const replyRuns = new Set(messages.filter(message => message.role === 'assistant').map(message => message.run_id))
  const receiptsByRun = new Map<string, Operation[]>()
  let visibleReceiptCount = 0
  for (const operation of operations) {
    if (!operation.run_id || !replyRuns.has(operation.run_id)) continue
    const receipts = receiptsByRun.get(operation.run_id)
    if (receipts) receipts.push(operation)
    else receiptsByRun.set(operation.run_id, [operation])
    visibleReceiptCount += 1
  }
  const unplacedDrafts = drafts.filter(draft => !draft.run_id || !replyRuns.has(draft.run_id))
  const modelStatus = connected ? (data.configured ? data.model || '模型已配置' : '模型未配置') : '工作台未连接'

  useEffect(() => {
    if (!settingsOpen) return

    function handlePointerDown(event: PointerEvent) {
      if (event.target instanceof Node && !settingsRef.current?.contains(event.target)) {
        setSettingsOpen(false)
      }
    }

    window.addEventListener('pointerdown', handlePointerDown)
    return () => window.removeEventListener('pointerdown', handlePointerDown)
  }, [settingsOpen])

  useLayoutEffect(() => {
    if (!mobile) return

    const root = document.documentElement
    const viewport = window.visualViewport
    let frame = 0
    let settleTimers: number[] = []

    // From the original panel's browser viewport sync. Use the visible area
    // to position the sheet when a phone keyboard overlays the layout viewport.
    function syncViewport() {
      frame = 0
      const height = Math.round(viewport?.height || window.innerHeight)
      const offsetTop = Math.max(0, Math.round(viewport?.offsetTop || 0))
      const keyboardInset = Math.max(0, window.innerHeight - height - offsetTop)
      root.style.setProperty('--sa-vvh', height + 'px')
      root.style.setProperty('--sa-vv-top', offsetTop + 'px')
      root.style.setProperty('--sa-keyboard-inset', keyboardInset + 'px')
      root.classList.toggle('sa-keyboard-open', keyboardInset > 40)

      const scroll = scrollRef.current
      if (scroll && nearBottomRef.current) scroll.scrollTop = scroll.scrollHeight
    }

    function requestSync() {
      if (!frame) frame = window.requestAnimationFrame(syncViewport)
    }

    function requestSettledSync() {
      requestSync()
      settleTimers.forEach(timer => window.clearTimeout(timer))
      settleTimers = [60, 140, 260].map(delay => window.setTimeout(requestSync, delay))
    }

    syncViewport()
    viewport?.addEventListener('resize', requestSync)
    viewport?.addEventListener('scroll', requestSync)
    window.addEventListener('resize', requestSync)
    window.addEventListener('orientationchange', requestSettledSync)
    window.addEventListener('focusin', requestSettledSync)
    window.addEventListener('focusout', requestSettledSync)
    return () => {
      window.cancelAnimationFrame(frame)
      settleTimers.forEach(timer => window.clearTimeout(timer))
      viewport?.removeEventListener('resize', requestSync)
      viewport?.removeEventListener('scroll', requestSync)
      window.removeEventListener('resize', requestSync)
      window.removeEventListener('orientationchange', requestSettledSync)
      window.removeEventListener('focusin', requestSettledSync)
      window.removeEventListener('focusout', requestSettledSync)
      root.classList.remove('sa-keyboard-open')
      root.style.removeProperty('--sa-vvh')
      root.style.removeProperty('--sa-vv-top')
      root.style.removeProperty('--sa-keyboard-inset')
    }
  }, [mobile])

  useLayoutEffect(() => {
    const scroll = scrollRef.current
    const anchor = historyAnchorRef.current
    if (scroll && anchor && anchor.first !== messages[0]?.id) {
      scroll.scrollTop = anchor.top + scroll.scrollHeight - anchor.height
      historyAnchorRef.current = null
    }
  }, [messages])

  useLayoutEffect(() => {
    const scroll = scrollRef.current
    nearBottomRef.current = true
    historyAnchorRef.current = null
    if (scroll) scroll.scrollTop = scroll.scrollHeight
  }, [session])

  useEffect(() => {
    const scroll = scrollRef.current
    if (scroll && nearBottomRef.current) scroll.scrollTop = scroll.scrollHeight
  }, [messages, status, error, notice, drafts.length, visibleReceiptCount, mobile])

  useEffect(() => {
    if (focus > 0) inputRef.current?.focus()
  }, [focus])

  async function loadOlderMessages() {
    const scroll = scrollRef.current
    if (!scroll || busy || loadingOlder) return
    const anchor = { height: scroll.scrollHeight, top: scroll.scrollTop, first: messages[0]?.id }
    historyAnchorRef.current = anchor
    nearBottomRef.current = false
    setLoadingOlder(true)
    try {
      await loadEarlier()
    } finally {
      setLoadingOlder(false)
      // Let layout restore the anchor before clearing it if the request returns no messages.
      requestAnimationFrame(() => {
        if (historyAnchorRef.current === anchor) historyAnchorRef.current = null
      })
    }
  }

  function switchSession(id: string) {
    setSettingsOpen(false)
    onSwitch(id)
  }

  function closeMobile() {
    setSettingsOpen(false)
    onClose()
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!input.trim() || busy || !data.configured) return
    nearBottomRef.current = true
    onSend()
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
    event.preventDefault()
    event.currentTarget.form?.requestSubmit()
  }

  return (
    <section
      aria-label="智能秘书"
      className={mobile
        ? 'assistant-mobile-panel assistant-chat-mobile flex min-h-0 min-w-0 flex-col'
        : 'flex h-full min-h-0 min-w-0 flex-col rounded-2xl border border-white/[0.08] bg-[#101010]/95 shadow-[0_20px_80px_rgba(0,0,0,0.36)] backdrop-blur'}
    >
      <header className="relative z-20 shrink-0 border-b border-white/[0.07] px-3 py-3">
        <div className="flex items-center justify-between gap-3">
          {mobile && (
            <button className="rounded-lg px-2 py-1 text-lg text-slate-300 md:hidden" type="button" aria-label="返回工作台" onClick={closeMobile}>
              ←
            </button>
          )}
          <h2 className="min-w-0 flex-1 text-center text-base font-semibold text-white md:text-left">
            HelloSecretary
          </h2>
          <div ref={settingsRef} className="relative" onKeyDown={event => {
            if (event.key !== 'Escape' || !settingsOpen) return
            setSettingsOpen(false)
            gearRef.current?.focus()
          }}>
            <button
              ref={gearRef}
              className="grid h-8 w-8 place-items-center rounded-full border border-white/[0.08] bg-white/[0.035] text-slate-300 transition hover:bg-white/[0.08] hover:text-white"
              type="button"
              onClick={() => setSettingsOpen(value => !value)}
              aria-label="智能秘书设置"
              aria-expanded={settingsOpen}
              title="智能秘书设置"
            >
              <GearIcon />
            </button>
            {settingsOpen && (
              <div className="ui-pop-in absolute right-0 top-10 z-30 max-h-[78vh] w-[min(92vw,340px)] overflow-y-auto rounded-2xl border border-white/[0.08] bg-[#181818]/95 p-3 text-xs text-slate-400 shadow-[0_24px_80px_rgba(0,0,0,0.42)] backdrop-blur">
                <div className="grid gap-2">
                  <label className="grid gap-1">
                    <span>对话</span>
                    <select
                      className="app-input py-2 text-sm"
                      disabled={busy}
                      value={session}
                      onChange={event => switchSession(event.target.value)}
                    >
                      {!data.sessions.some(item => item.id === session) && <option value={session}>新的对话</option>}
                      {data.sessions.map(item => <option key={item.id} value={item.id}>{item.title || '新的对话'}</option>)}
                    </select>
                  </label>
                  <button
                    className="rounded-lg border border-white/10 px-3 py-2 text-left text-xs text-slate-300 hover:bg-white/[0.08] disabled:opacity-60"
                    type="button"
                    disabled={busy}
                    onClick={() => switchSession(crypto.randomUUID())}
                  >
                    新建会话
                  </button>
                  <AssistantOperationHistory operations={operations} busy={busy} onUndo={onUndo} />
                  <p className="break-words">{modelStatus}</p>
                </div>
              </div>
            )}
          </div>
        </div>
      </header>

      <div
        ref={scrollRef}
        onScroll={event => {
          const scroll = event.currentTarget
          nearBottomRef.current = scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 96
        }}
        className="assistant-message-scroll scrollbar-subtle min-h-0 flex-1 overflow-y-auto px-3 py-3 [overflow-anchor:none]"
      >
        {hasEarlier && (
          <button
            type="button"
            disabled={busy || loadingOlder}
            className="mb-2 w-full rounded-lg px-3 py-1.5 text-center text-xs text-slate-400 hover:bg-white/[0.06] disabled:opacity-60"
            onClick={() => void loadOlderMessages()}
          >
            {loadingOlder ? '正在加载更早消息…' : '查看更早消息'}
          </button>
        )}
        {messages.length === 0 && drafts.length === 0 ? (
          <div className="rounded-lg border border-white/10 bg-white/[0.04] p-4 text-sm text-slate-400">
            和你的智能秘书聊聊。它可以查询任务、时间记录和长期档案，并为需要确认的操作生成草案。
          </div>
        ) : (
          <div className="grid gap-3">
            {messages.map((message, index) => {
              const runId = message.role === 'assistant' ? message.run_id : undefined
              const receipts = runId ? receiptsByRun.get(runId) : undefined
              const replyDrafts = runId ? drafts.filter(draft => draft.run_id === runId) : []
              return (
                <Fragment key={message.id ?? 'live-' + index}>
                  {message.created_at && message.created_at.slice(0, 10) !== messages[index - 1]?.created_at?.slice(0, 10) && (
                    <p className="text-center text-[11px] text-slate-500">{message.created_at.slice(0, 10)}</p>
                  )}
                  <AssistantMessageBubble
                    message={message}
                    showSource={showSource}
                    showRun={message.role === 'assistant' || index === messages.length - 1 ? showRun : undefined}
                  >
                    {receipts && (
                      <div className="mt-1 grid max-w-[90%] gap-2">
                        {receipts.map(operation => <AssistantOperationReceipt key={operation.id} operation={operation} busy={busy} onUndo={onUndo} />)}
                      </div>
                    )}
                    {replyDrafts.length > 0 && (
                      <div className="w-full max-w-[90%]">
                        {replyDrafts.map(draft => <AssistantDraftCard key={draft.id} draft={draft} data={data} busy={busy} onDecision={onDecision} />)}
                      </div>
                    )}
                  </AssistantMessageBubble>
                </Fragment>
              )
            })}
          </div>
        )}

        {status && (
          <p className="mt-2 flex items-center gap-2 px-1 text-[11px] text-slate-400" role="status">
            <span className="h-3 w-3 shrink-0 animate-spin rounded-full border border-slate-500 border-t-transparent" aria-hidden="true" />
            <span>{status}</span>
          </p>
        )}
        {error && <p className="mt-3 break-words rounded-lg border border-red-400/20 bg-red-500/10 p-3 text-sm text-red-300" role="alert">{error}</p>}
        {notice && <p className="mt-3 break-words rounded-lg border border-white/10 bg-white/[0.04] p-3 text-sm text-slate-300" role="status">{notice}</p>}

        {unplacedDrafts.map(draft => <AssistantDraftCard key={draft.id} draft={draft} data={data} busy={busy} onDecision={onDecision} />)}
      </div>

      <AssistantComposer
        inputRef={inputRef}
        value={input}
        setValue={setInput}
        busy={busy}
        sending={sending}
        connected={connected}
        configured={data.configured}
        mobile={mobile}
        onSubmit={handleSubmit}
        onKeyDown={handleKeyDown}
      />
    </section>
  )
}

function AssistantMessageBubble({ message, showSource, showRun, children }: {
  message: Message
  showSource: ChatProps['showSource']
  showRun?: ChatProps['showRun']
  children?: ReactNode
}) {
  const isUser = message.role === 'user'
  const runId = message.run_id
  return (
    <article className={isUser ? 'flex flex-col items-end' : 'flex flex-col items-start'}>
      {message.content && (
        <div className={isUser
          ? 'max-w-[86%] rounded-lg bg-orange-500 px-3 py-2 text-sm text-white'
          : 'max-w-[90%] rounded-lg bg-white/[0.06] px-3 py-2 text-sm text-slate-100'}>
          {isUser
            ? <p className="whitespace-pre-wrap break-words leading-relaxed">{message.content}</p>
            : <MessageContent content={message.content} showSource={showSource} />}
        </div>
      )}
      {runId && showRun && (
        <button className="mt-1 rounded-lg px-1 py-1 text-[11px] text-slate-400 hover:text-white" type="button" onClick={() => showRun(runId)}>
          查看运行轨迹 ↗
        </button>
      )}
      {children}
    </article>
  )
}

function MessageContent({ content, showSource }: { content: string; showSource: ChatProps['showSource'] }) {
  const lines = content.split('\n')
  const blocks: ReactNode[] = []
  let index = 0

  while (index < lines.length) {
    const line = lines[index]
    if (line.includes('|') && index + 1 < lines.length && isMarkdownTableDivider(lines[index + 1])) {
      const header = splitTableRow(line)
      index += 2
      const rows: string[][] = []
      while (index < lines.length && lines[index].includes('|')) {
        rows.push(splitTableRow(lines[index]))
        index += 1
      }
      blocks.push(
        <div key={'table-' + index} className="my-2 max-w-full overflow-x-auto rounded-lg border border-white/10">
          <table className="min-w-full border-collapse text-left text-xs">
            <thead className="bg-white/[0.05] text-slate-200">
              <tr>{header.map((cell, i) => <th key={i} className="whitespace-nowrap border-b border-white/10 px-2 py-1.5 font-semibold">{renderInline(cell, showSource)}</th>)}</tr>
            </thead>
            <tbody>
              {rows.map((row, i) => (
                <tr key={i} className="border-t border-white/[0.06]">
                  {row.map((cell, j) => <td key={j} className="whitespace-pre-wrap px-2 py-1.5 text-slate-200/90">{renderInline(cell, showSource)}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      )
      continue
    }
    const trimmed = line.trim()
    if (trimmed.startsWith('$$') && trimmed.endsWith('$$') && trimmed.length > 4) {
      blocks.push(<div key={'math-' + index} className="my-2 overflow-x-auto rounded-lg bg-white/[0.05] px-3 py-2 font-mono text-xs text-slate-100">{trimmed.slice(2, -2)}</div>)
    } else if (!trimmed) {
      blocks.push(<div key={'space-' + index} className="h-2" />)
    } else {
      blocks.push(<p key={'line-' + index} className="whitespace-pre-wrap break-words leading-relaxed">{renderInline(line, showSource)}</p>)
    }
    index += 1
  }

  return <div className="grid gap-1">{blocks}</div>
}

function splitTableRow(line: string) {
  return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(cell => cell.trim())
}

function isMarkdownTableDivider(line: string) {
  return /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(line)
}

function renderInline(text: string, showSource: ChatProps['showSource']) {
  const inline = /(\[消息\s*(?:ID\s*)?[:：#＃]?\s*\d+\]|\[来源\s*[:：]\s*[^\]\s]+\]|\[[^\]\n]+\]\(https?:\/\/[^\s)]+\)|\*\*[^*\n]+\*\*|\$[^$\n]+\$|https?:\/\/[^\s<>，。；！？）》\])]+)/giu
  return text.split(inline).map((part, index) => {
    const message = part.match(/^\[消息\s*(?:ID\s*)?[:：#＃]?\s*(\d+)\]$/iu)
    if (message) {
      return <button key={index} type="button" className="font-medium text-orange-400 underline decoration-orange-400/50 underline-offset-2" onClick={() => showSource('message:' + message[1])}>↗ 原话 {message[1]}</button>
    }

    const source = part.match(/^\[来源\s*[:：]\s*([^\]\s]+)\]$/u)
    if (source) {
      return <button key={index} type="button" className="font-medium text-orange-400 underline decoration-orange-400/50 underline-offset-2" onClick={() => showSource(source[1])}>↗ 查看来源</button>
    }

    const link = part.match(/^\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)$/iu)
    if (link) return <a key={index} className="text-orange-400 underline underline-offset-2" href={link[2]} target="_blank" rel="noopener noreferrer">{link[1]}</a>
    if (/^https?:\/\//iu.test(part)) {
      const address = part.replace(/[.,;:!?]+$/u, '')
      return <span key={index}><a className="text-orange-400 underline underline-offset-2" href={address} target="_blank" rel="noopener noreferrer">{address}</a>{part.slice(address.length)}</span>
    }

    if (part.startsWith('**') && part.endsWith('**')) return <strong key={index} className="font-semibold text-inherit">{part.slice(2, -2)}</strong>
    if (part.startsWith('$') && part.endsWith('$') && part.length > 2) {
      return <span key={index} className="mx-0.5 rounded bg-white/[0.06] px-1 font-mono text-[0.95em]">{part.slice(1, -1)}</span>
    }
    return part
  })
}

function GearIcon() {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M12 15.25A3.25 3.25 0 1 0 12 8.75a3.25 3.25 0 0 0 0 6.5Z" stroke="currentColor" strokeWidth="1.8" />
      <path d="M19.4 13.5c.08-.48.08-.52.08-1.5s0-1.02-.08-1.5l1.45-1.12a.7.7 0 0 0 .16-.9l-1.4-2.42a.7.7 0 0 0-.84-.3l-1.72.7c-.78-.6-.84-.63-1.72-.98L15.08 3.7A.72.72 0 0 0 14.38 3h-2.8a.72.72 0 0 0-.7.7l-.26 1.78c-.88.35-.94.38-1.72.98l-1.72-.7a.7.7 0 0 0-.84.3l-1.4 2.42a.7.7 0 0 0 .16.9L4.56 10.5c-.08.48-.08.52-.08 1.5s0 1.02.08 1.5l-1.45 1.12a.7.7 0 0 0-.16.9l1.4 2.42c.17.3.53.42.84.3l1.72-.7c.78.6.84.63 1.72.98l.26 1.78c.06.4.32.7.7.7h2.8c.38 0 .64-.3.7-.7l.26-1.78c.88-.35.94-.38 1.72-.98l1.72.7c.31.12.67 0 .84-.3l1.4-2.42a.7.7 0 0 0-.16-.9L19.4 13.5Z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
    </svg>
  )
}

function AssistantComposer({ inputRef, value, setValue, busy, sending, connected, configured, mobile, onSubmit, onKeyDown }: {
  inputRef: RefObject<HTMLTextAreaElement | null>
  value: string
  setValue: (value: string) => void
  busy: boolean
  sending: boolean
  connected: boolean
  configured: boolean
  mobile: boolean
  onSubmit: (event: FormEvent<HTMLFormElement>) => void
  onKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => void
}) {
  return (
    <form onSubmit={onSubmit} className={mobile
      ? 'assistant-composer assistant-composer-floating px-3 pb-[calc(env(safe-area-inset-bottom)+0.75rem)] pt-2'
      : 'assistant-composer shrink-0 px-3 pb-3 pt-2'}>
      <div className="assistant-composer-glass rounded-[28px] px-3 py-2 md:rounded-2xl">
        <textarea
          ref={inputRef}
          className="assistant-composer-textarea max-h-36 min-h-[44px] w-full resize-none border-0 bg-transparent px-1 py-1.5 text-base leading-relaxed text-slate-100 outline-none placeholder:text-slate-500 md:text-[15px]"
          placeholder="和你的智能秘书聊聊…"
          aria-label="消息"
          rows={2}
          value={value}
          onChange={event => setValue(event.target.value)}
          onKeyDown={onKeyDown}
        />
        <div className="mt-1 flex items-center justify-between gap-2">
          <p className="text-[11px] text-slate-500">
            {connected && !configured ? '配置模型后可发送消息。' : 'Enter 发送 · Shift + Enter 换行'}
          </p>
          <button
            className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-orange-500 text-sm font-semibold text-white shadow-[0_10px_30px_rgba(249,115,22,0.22)] transition hover:brightness-110 disabled:opacity-60"
            type="submit"
            disabled={busy || !configured || !value.trim()}
            aria-label="发送消息"
            title="发送消息"
          >
            {sending ? <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-white/40 border-t-white" aria-hidden="true" /> : '↑'}
          </button>
        </div>
      </div>
    </form>
  )
}

