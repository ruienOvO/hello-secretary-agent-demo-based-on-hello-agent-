import { useEffect, useRef, useState, type FormEvent } from 'react'

const sourceLabels = {
  saved: '设置中保存的 Key',
  environment: '环境变量',
  project: '本项目配置',
  chapter7: '第七章项目配置',
  none: '无',
}

type KeyStatus = { configured: boolean; source: keyof typeof sourceLabels; has_saved: boolean }
const keyEndpoint = '/api/settings/openai-key'

async function keyStatus(init: RequestInit): Promise<KeyStatus> {
  const response = await fetch(keyEndpoint, { ...init, cache: 'no-store', credentials: 'same-origin', redirect: 'error' })
  if (!response.ok) throw new Error('读取或修改 Key 设置失败')
  const { configured, source, has_saved } = await response.json() as KeyStatus
  return { configured, source, has_saved }
}

export function ModelConnectionSettings({ onChanged }: { onChanged: () => void }) {
  const input = useRef<HTMLInputElement>(null)
  const [status, setStatus] = useState<KeyStatus>()
  const [attempt, setAttempt] = useState(0)
  const [loadFailed, setLoadFailed] = useState(false)
  const [pending, setPending] = useState<'PUT' | 'DELETE'>()
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  useEffect(() => {
    const abort = new AbortController()
    void keyStatus({ signal: abort.signal }).then(result => {
      if (!abort.signal.aborted) setStatus(result)
    }).catch(() => {
      if (!abort.signal.aborted) setLoadFailed(true)
    })
    return () => abort.abort()
  }, [attempt])

  async function changeKey(method: 'PUT' | 'DELETE', apiKey?: string) {
    if (pending || !status) return
    setPending(method)
    setError('')
    setNotice('')
    try {
      const result = await keyStatus({ method, ...(method === 'PUT' && {
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ api_key: apiKey }),
      }) })
      if (input.current) input.current.value = ''
      setStatus(result)
      setNotice(method === 'PUT' ? 'API Key 已保存。' : '已删除从设置保存的 API Key。')
      onChanged()
    } catch {
      setError(method === 'PUT' ? '保存失败。请检查输入或稍后重试。' : '删除失败。请稍后重试。')
    } finally {
      setPending(undefined)
    }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const apiKey = input.current?.value.trim()
    if (!apiKey) {
      setNotice('')
      setError('请输入 API Key。')
      return
    }
    void changeKey('PUT', apiKey)
  }

  return <section className="app-card mt-3 rounded-2xl bg-white/[0.045] p-3 md:mt-4 md:p-5" aria-labelledby="model-connection-title">
    <h2 className="text-lg font-semibold" id="model-connection-title">模型连接</h2>
    {loadFailed && <p className="notice error" role="alert">读取 Key 配置失败。{' '}
      <button className="btn" type="button" onClick={() => { setLoadFailed(false); setAttempt(attempt + 1) }}>重试</button>
    </p>}
    {!status && !loadFailed && <p className="muted mt-3 text-sm" role="status">正在读取配置…</p>}
    {status && <dl className="mt-3 grid grid-cols-2 gap-3 rounded-xl border border-white/10 bg-white/[0.035] p-3 text-sm">
      <div><dt className="muted text-xs">配置状态</dt><dd>{status.configured ? '已配置' : '未配置'}</dd></div>
      <div><dt className="muted text-xs">当前来源</dt><dd>{sourceLabels[status.source]}</dd></div>
    </dl>}
    <form className="capture-form mt-4" onSubmit={save}>
      <label>OpenAI API Key
        <input ref={input} type="password" autoComplete="off" autoCapitalize="none" spellCheck={false}
          placeholder="输入要保存的 API Key" required disabled={!status || Boolean(pending)} />
      </label>
      <div className="flex flex-wrap gap-2">
        <button className="btn primary" type="submit" disabled={!status || Boolean(pending)}>
          {pending === 'PUT' ? '正在保存…' : '保存 API Key'}
        </button>
        {status?.has_saved && <button className="btn danger" type="button" disabled={Boolean(pending)}
          onClick={() => void changeKey('DELETE')}>
          {pending === 'DELETE' ? '正在删除…' : '删除已保存的 Key'}
        </button>}
      </div>
      {error && <p className="notice error" role="alert">{error}</p>}
      {notice && <p className="notice" role="status">{notice}</p>}
    </form>
  </section>
}
