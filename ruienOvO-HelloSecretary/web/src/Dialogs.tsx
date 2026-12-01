import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import type { Action, Source } from './api'
import type { Capture } from './Workspace'

export const captureTitles = { task: '新建任务', time: '记录用时', reminder: '设置提醒', review: '写复盘' }

export function Modal({ title, onClose, children, wide = false }: {
  title: string; onClose: () => void; children: ReactNode; wide?: boolean
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const node = dialog.current
    node?.showModal()
    return () => node?.close()
  }, [])
  return <dialog ref={dialog} aria-labelledby="dialog-title" className={wide ? 'wide-dialog' : ''} onCancel={event => {
    event.preventDefault()
    onClose()
  }} onClick={event => {
    if (event.target === event.currentTarget) onClose()
  }}>
    <div className="dialog-inner">
      <header className="dialog-header"><h2 id="dialog-title">{title}</h2>
        <button className="btn icon" onClick={onClose} aria-label="关闭">×</button>
      </header>
      {children}
    </div>
  </dialog>
}

export function CaptureForm({ capture, day, busy, onAction }: {
  capture: Capture; day: string; busy: boolean; onAction: (action: Action) => void
}) {
  const task = typeof capture === 'object' && 'task' in capture ? capture.task : undefined
  const log = typeof capture === 'object' && 'log' in capture ? capture.log : undefined
  const kind = typeof capture === 'object' ? ('task' in capture ? 'task' : 'time') : capture
  const [error, setError] = useState('')
  const [startTime, setStartTime] = useState(log?.start_time || '')
  const [endTime, setEndTime] = useState(log?.end_time || '')
  const hasRange = Boolean(startTime || endTime)

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const field = (name: string) => String(data.get(name) || '').trim()
    const title = field('title')
    const date = field('date')
    const time = field('time')
    const notes = field('notes')
    if (!title) {
      setError('请填写内容。')
      return
    }
    switch (kind) {
      case 'task':
        // The API represents an explicitly cleared date, time or notes as an empty field.
        onAction(task ? { type: 'update_task', id: task.id, title, date, time, notes } : { type: 'add_task', title, date, time, notes })
        break
      case 'time': {
        if (hasRange && (!startTime || !endTime || endTime <= startTime)) {
          setError('请填写当天的开始与结束时间，结束时间应晚于开始时间。')
          return
        }
        setError('')
        const fields = { subject: title, date, notes,
          ...(hasRange || log?.start_time ? { start_time: startTime, end_time: endTime } : {}),
          ...(hasRange ? {} : { minutes: Number(field('minutes')) }) }
        onAction(log ? { type: 'update_log', id: log.id, ...fields } : { type: 'log_time', ...fields })
        break
      }
      case 'reminder':
        onAction({ type: 'add_reminder', title, date, time })
        break
      case 'review':
        onAction({ type: 'add_review', date, summary: title })
        break
    }
  }

  return <form className="capture-form" onSubmit={submit}>
    <label>{kind === 'review' ? '复盘内容' : kind === 'time' ? '活动' : '标题'}
      {kind === 'review'
        ? <textarea name="title" required autoFocus rows={4} />
        : <input name="title" required autoFocus defaultValue={task?.title ?? log?.subject} />}
    </label>
    <div className="form-row">
      <label>日期<input type="date" name="date" required={kind !== 'task'} defaultValue={task ? task.date || '' : log?.date ?? day} /></label>
      {(kind === 'task' || kind === 'reminder') && <label>时间<input type="time" name="time"
        required={kind === 'reminder'} defaultValue={task?.time?.slice(0, 5) || ''} /></label>}
      {kind === 'time' && !hasRange && <label>分钟<input type="number" name="minutes" required min={1} max={1440} defaultValue={log?.minutes ?? 30} /></label>}
    </div>
    {kind === 'time' && <div className="form-row">
      <label>开始时间（可选）<input value={startTime} onChange={event => setStartTime(event.target.value)}
        placeholder="HH:MM" pattern="(?:[01][0-9]|2[0-3]):[0-5][0-9]" /></label>
      <label>结束时间（可选）<input value={endTime} onChange={event => setEndTime(event.target.value)}
        placeholder="HH:MM" pattern="(?:(?:[01][0-9]|2[0-3]):[0-5][0-9]|24:00)" /></label>
    </div>}
    {(kind === 'task' || kind === 'time') && <label>备注<textarea name="notes" rows={2} defaultValue={task?.notes ?? log?.notes ?? ''} /></label>}
    {error && <p className="notice error" role="alert">{error}</p>}
    <div className="form-actions">
      {task && <button type="button" className="btn danger" disabled={busy}
        onClick={() => onAction({ type: 'delete_task', id: task.id })}>删除任务</button>}
      {log && <button type="button" className="btn danger" disabled={busy}
        onClick={() => onAction({ type: 'delete_log', id: log.id })}>删除时间记录</button>}
      <button type="submit" className="btn primary" disabled={busy}>生成待确认草稿</button>
    </div>
  </form>
}

export function SourceView({ source }: { source: Source }) {
  return <>
    <p className="section-note">{source.citation || source.source}</p>
    <pre className="readout">{source.content}</pre>
  </>
}

export function RunView({ run }: { run: Record<string, unknown> }) {
  return <pre className="readout">{JSON.stringify(run, null, 2)}</pre>
}
