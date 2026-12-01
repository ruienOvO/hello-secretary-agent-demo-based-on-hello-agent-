import { useCallback, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Chat } from './Chat'
import { CaptureForm, Modal, RunView, SourceView, captureTitles } from './Dialogs'
import { WorkspaceScreen, type Capture, type Tab } from './Workspace'
import { createDraft, decideDraft, emptyWorkspace, errorText, getRun, getSession, getSource, getWorkspace, importDocument,
  streamChat, undoOperation, type Action, type Draft, type Message, type Source } from './api'
import { dayKey, readLocal, saveLocal } from './format'
import { AppShell } from './sa/AppShell'
import { AppearanceSettings } from './sa/AppearanceSettings'
import { normalizeThemeAccent, normalizeThemeMode, normalizeThemeSkin, syncDocumentThemeIdentity, syncDocumentThemeMode } from './sa/theme'
import './sa/globals.css'
import './style.css'

type Dialog =
  | { type: 'capture'; capture: Capture }
  | { type: 'source'; id: string; value?: Source; error?: string }
  | { type: 'run'; id: string; value?: Record<string, unknown>; error?: string }

function App() {
  const [data, setData] = useState(emptyWorkspace)
  const [connected, setConnected] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [status, setStatus] = useState('')
  const [chatError, setChatError] = useState('')
  const [actionError, setActionError] = useState('')
  const [notice, setNotice] = useState('')
  const [workspaceNotice, setWorkspaceNotice] = useState('')
  const [session, setSession] = useState(() => readLocal('session', 'main'))
  const [messages, setMessages] = useState<Message[]>([])
  const [previous, setPrevious] = useState<number | null>(null)
  const [input, setInput] = useState('')
  const [focus, setFocus] = useState(0)
  const [sending, setSending] = useState(false)
  const [mutating, setMutating] = useState(false)
  const [restoring, setRestoring] = useState(false)
  const [tab, setTab] = useState<Tab>('tasks')
  const [day, setDay] = useState(dayKey)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [mobileChat, setMobileChat] = useState(false)
  const [mode, setMode] = useState(() => normalizeThemeMode(readLocal('mode', 'dark')))
  const [skin, setSkin] = useState(() => normalizeThemeSkin(readLocal('skin', 'midnight')))
  const [accent, setAccent] = useState(() => normalizeThemeAccent(readLocal('accent', 'orange')))
  const [dialog, setDialog] = useState<Dialog>()
  const activeMutation = useRef(false)
  const refreshVersion = useRef(0)
  const busy = sending || mutating || restoring

  const refresh = useCallback(async () => {
    const version = ++refreshVersion.current
    try {
      const next = await getWorkspace()
      if (version !== refreshVersion.current) return
      setData(next)
      setConnected(true)
      setLoadError('')
    } catch (error) {
      if (version === refreshVersion.current) {
        setLoadError(errorText(error))
        setConnected(false)
      }
    }
  }, [])

  useEffect(() => {
    void refresh()
    const timer = window.setInterval(() => {
      if (!activeMutation.current && !document.hidden) void refresh()
    }, 30_000)
    return () => window.clearInterval(timer)
  }, [refresh])

  useEffect(() => {
    const abort = new AbortController()
    saveLocal('session', session)
    setRestoring(true)
    void getSession(session, abort.signal).then(result => {
      if (!abort.signal.aborted) { setMessages(result.messages); setPrevious(result.previous) }
    }).catch(error => {
      if (!abort.signal.aborted) setChatError('读取会话失败。' + errorText(error))
    }).finally(() => {
      if (!abort.signal.aborted) setRestoring(false)
    })
    return () => abort.abort()
  }, [session])

  useEffect(() => {
    saveLocal('mode', mode)
    saveLocal('skin', skin)
    saveLocal('accent', accent)
    syncDocumentThemeMode(mode)
    syncDocumentThemeIdentity(skin, accent)
  }, [mode, skin, accent])

  useEffect(() => {
    const desktop = window.matchMedia('(min-width: 768px)')
    const closeSheetOnDesktop = () => { if (desktop.matches) setMobileChat(false) }
    desktop.addEventListener('change', closeSheetOnDesktop)
    return () => desktop.removeEventListener('change', closeSheetOnDesktop)
  }, [])

  function openChat(prefill?: string) {
    setMobileChat(window.matchMedia('(max-width: 767px)').matches)
    if (prefill !== undefined) {
      setInput(prefill)
      setFocus(value => value + 1)
    }
  }

  function switchSession(id: string) {
    if (activeMutation.current || id === session) return
    setMessages([])
    setPrevious(null)
    setStatus('')
    setChatError('')
    setNotice('')
    setInput('')
    setRestoring(true)
    setSession(id)
    if (!data.sessions.some(item => item.id === id)) setFocus(value => value + 1)
  }

  async function loadEarlier() {
    if (!previous || busy || activeMutation.current) return
    activeMutation.current = true
    setRestoring(true)
    try {
      const page = await getSession(session, undefined, previous)
      setMessages(items => [...page.messages,...items])
      setPrevious(page.previous)
    } catch (error) { setChatError(errorText(error)) }
    finally { activeMutation.current = false; setRestoring(false) }
  }

  function openCapture(capture: Capture) {
    setActionError('')
    setDialog({ type: 'capture', capture })
  }

  async function send() {
    const text = input.trim()
    if (!text || busy || activeMutation.current || !data.configured) return
    activeMutation.current = true
    setSending(true)
    setChatError('')
    setNotice('')
    setStatus('正在理解请求…')
    setInput('')
    setMessages(items => [...items, { role: 'user', content: text }])
    let answer = ''
    let runId = ''
    let reportedError = false
    const displayAnswer = () => {
      const message: Message = { role: 'assistant', content: answer, run_id: runId || undefined }
      setMessages(items => items.at(-1)?.role === 'assistant' ? [...items.slice(0, -1), message] : [...items, message])
    }
    try {
      await streamChat(session, text, event => {
        if (event.type === 'text') {
          answer += event.text
          displayAnswer()
        } else if (event.type === 'status') {
          setStatus(event.text)
        } else if (event.type === 'done') {
          runId = event.run_id
          if (answer || runId) displayAnswer()
        } else if (event.type === 'error') {
          reportedError = true
          runId = event.run_id || runId
          if (runId) displayAnswer()
          setChatError(event.text)
        }
      })
      if (!runId && !reportedError) setChatError('连接提前结束，请检查已返回的消息。')
      if (runId && !reportedError) {
        const result = await getSession(session).catch(() => undefined)
        if (result?.messages.length) {
          const first = result.messages[0].id!
          setMessages(items => [...items.filter(m => m.id && m.id < first), ...result.messages])
          if (!messages.length) setPrevious(result.previous)
        }
      }
    } catch (error) {
      setChatError(errorText(error))
    } finally {
      setStatus('')
      await refresh()
      activeMutation.current = false
      setSending(false)
    }
  }

  async function mutate(work: () => Promise<{ message?: string }>, fromCapture = false, toChat = true) {
    if (busy || activeMutation.current) return
    activeMutation.current = true
    setMutating(true)
    setActionError('')
    setChatError('')
    setNotice('')
    setWorkspaceNotice('')
    if (toChat && !fromCapture) openChat()
    try {
      const result = await work()
      if (fromCapture) {
        setDialog(undefined)
        openChat()
      }
      if (toChat) setNotice(result.message || '操作完成。')
      else setWorkspaceNotice(result.message || '资料已导入。')
    } catch (error) {
      if (fromCapture || !toChat) setActionError(errorText(error))
      else setChatError(errorText(error))
    } finally {
      await refresh()
      activeMutation.current = false
      setMutating(false)
    }
  }

  function makeDraft(actions: Action[], fromCapture = false) {
    void mutate(() => createDraft(actions, session), fromCapture)
  }

  function onDecision(draft: Draft, decision: 'confirm' | 'reject') {
    void mutate(() => decideDraft(draft, decision))
  }

  async function viewSource(id: string) {
    setDialog({ type: 'source', id })
    try {
      const value = await getSource(id)
      setDialog(current => current?.type === 'source' && current.id === id ? { ...current, value } : current)
    } catch (error) {
      setDialog(current => current?.type === 'source' && current.id === id ? { ...current, error: errorText(error) } : current)
    }
  }

  async function viewRun(id: string) {
    setDialog({ type: 'run', id })
    try {
      const value = await getRun(id)
      setDialog(current => current?.type === 'run' && current.id === id ? { ...current, value } : current)
    } catch (error) {
      setDialog(current => current?.type === 'run' && current.id === id ? { ...current, error: errorText(error) } : current)
    }
  }

  function navigate(next: Tab) {
    setTab(next)
    setSettingsOpen(false)
    setMobileChat(false)
    setActionError('')
    window.scrollTo(0, 0)
  }

  const closeDialog = () => setDialog(undefined)
  return <AppShell activeTab={settingsOpen ? 'settings' : tab} setActiveTab={navigate}
    themeMode={mode} themeSkin={skin} themeAccent={accent}
    mobileAssistantActive={mobileChat} openMainAction={() => openChat()}
    openSecondaryAction={() => openCapture('time')} openSettings={() => setSettingsOpen(true)}
    assistantPanel={<Chat data={data} session={session} messages={messages} hasEarlier={previous !== null}
      loadEarlier={loadEarlier} input={input} setInput={setInput} status={status}
      error={chatError || loadError} notice={notice} connected={connected} busy={busy} sending={sending}
      mobile={mobileChat} focus={focus} onClose={() => setMobileChat(false)}
      onSend={() => void send()} onSwitch={switchSession} onDecision={onDecision}
      onUndo={id => void mutate(() => undoOperation(id))} showSource={id => void viewSource(id)} showRun={id => void viewRun(id)} />}
    dialogs={<>
    {dialog?.type === 'capture' && <Modal title={typeof dialog.capture === 'object' ? ('log' in dialog.capture ? '编辑时间记录' : '编辑任务') : captureTitles[dialog.capture]} onClose={closeDialog}>
      {actionError && <p className="notice error" role="alert">{actionError}</p>}
      <CaptureForm capture={dialog.capture} day={day} busy={busy} onAction={action => makeDraft([action], true)} />
    </Modal>}
    {dialog?.type === 'source' && <Modal title="引用原文" onClose={closeDialog} wide>
      {dialog.error ? <p className="notice error" role="alert">{dialog.error}</p> : dialog.value ? <SourceView source={dialog.value} /> : <p className="muted">读取中…</p>}
    </Modal>}
    {dialog?.type === 'run' && <Modal title="运行轨迹" onClose={closeDialog} wide>
      {dialog.error ? <p className="notice error" role="alert">{dialog.error}</p> : dialog.value ? <RunView run={dialog.value} /> : <p className="muted">读取中…</p>}
    </Modal>}
    </>}>
    {loadError && <p className="notice error" role="alert">无法加载工作台。{loadError} <button className="btn" onClick={() => void refresh()}>重试</button></p>}
    {actionError && dialog?.type !== 'capture' && <p className="notice error" role="alert">{actionError}</p>}
    {workspaceNotice && tab === 'knowledge' && <p className="notice" role="status">{workspaceNotice}</p>}
    {settingsOpen
      ? <AppearanceSettings mode={mode} skin={skin} accent={accent} onMode={setMode} onSkin={setSkin} onAccent={setAccent}
          onBack={() => setSettingsOpen(false)} onModelConnectionChange={refresh} />
      : <WorkspaceScreen tab={tab} data={data} day={day} setDay={setDay} openCapture={openCapture} makeDraft={makeDraft}
          busy={busy} showSource={id => void viewSource(id)} openChat={openChat} openSettings={() => setSettingsOpen(true)}
          onFile={file => void mutate(() => importDocument(file), false, false)} />}
  </AppShell>
}

const mount = document.getElementById('root')
if (mount) createRoot(mount).render(<App />)

