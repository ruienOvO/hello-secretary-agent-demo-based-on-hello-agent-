import { useMemo, useState, type ReactNode } from 'react'
import type { Action, Task, TimeLog, Workspace } from './api'
import { dateLabel, dayKey } from './format'
import { MemoryScreen } from './MemoryScreen'
import { DarkCard, MobileTopBar } from './sa/DarkCard'
import { OverviewScreen } from './sa/OverviewScreen'
import { TimeScreen } from './sa/TimeScreen'
import { DayPicker, TodayScreen } from './sa/TodayScreen'
import { workspaceTasks, workspaceTimeLogs } from './sa/lib/appTypes'
import { startOfBusinessWeek } from './sa/lib/dateTime'

export const tabs = [
  { key: 'tasks', label: '任务', icon: '✓' },
  { key: 'overview', label: '总览', icon: '◎' },
  { key: 'time', label: '时间', icon: '◷' },
  { key: 'knowledge', label: '记忆', icon: '✦' },
  { key: 'reviews', label: '复盘', icon: '◇' },
] as const

export type Tab = typeof tabs[number]['key']
export type Capture = 'task' | 'time' | 'reminder' | 'review' | { task: Task } | { log: TimeLog }

type Props = {
  tab: Tab
  data: Workspace
  day: string
  setDay: (day: string) => void
  openCapture: (capture: Capture) => void
  makeDraft: (actions: Action[]) => void
  showSource: (id: string) => void
  openChat: (prefill?: string) => void
  openSettings: () => void
  onFile: (file: File) => void
  busy: boolean
}

const actionClass = 'rounded-lg bg-white/10 px-2.5 py-1.5 text-xs disabled:opacity-60 md:px-3 md:py-2 md:text-sm'
const rowClass = 'flex items-start justify-between gap-3 rounded-lg border border-white/10 p-3'

function WorkspaceCard({ title, count, action, children, headingId }: {
  title: string
  count: number
  action: ReactNode
  children: ReactNode
  headingId?: string
}) {
  return <DarkCard>
    <div className="flex items-center justify-between gap-2">
      <h2 id={headingId} tabIndex={headingId ? -1 : undefined} className="scroll-mt-20 text-base font-semibold md:scroll-mt-6 md:text-lg">
        {title} <span className="text-sm text-slate-500">{count}</span>
      </h2>
      {action}
    </div>
    <div className="mt-3 grid gap-2 md:mt-4 md:gap-3">{children}</div>
  </DarkCard>
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="rounded-lg bg-white/[0.03] p-3 text-sm text-slate-500">{children}</p>
}

function Reminders({ data, day, setDay, openCapture, makeDraft, busy }: Props) {
  const today = dayKey()
  const pending = data.tasks.filter(task => task.status === 'pending' && (!task.date || task.date <= today)).length
  const logged = data.log_totals_by_date?.[today]?.total_minutes ??
    data.logs.filter(log => log.date === today).reduce((total, log) => total + log.minutes, 0)
  const open = data.reminders.filter(reminder => reminder.status === 'pending').length
  const reminders = data.reminders.filter(reminder => reminder.status === 'pending' || reminder.date === day)
    .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time))

  return <section className="mt-2 grid gap-2 md:mt-4 md:gap-4">
    <DarkCard>
      <dl className="grid grid-cols-3 gap-2 text-xs text-slate-400 md:text-sm">
        <div><dt>当前待办</dt><dd className="mt-1 text-base font-semibold text-white">{pending} 项</dd></div>
        <div><dt>今日分项用时</dt><dd className="mt-1 text-base font-semibold text-white">{logged} 分钟</dd></div>
        <div><dt>待提醒</dt><dd className="mt-1 text-base font-semibold text-white">{open} 条</dd></div>
      </dl>
    </DarkCard>
    <WorkspaceCard title="提醒" count={reminders.length}
      action={<button type="button" className={actionClass} onClick={() => openCapture('reminder')}>设置提醒</button>}>
      <DayPicker selectedDayKey={day} setSelectedDayKey={setDay} />
      {reminders.length === 0 && <Empty>暂无提醒。</Empty>}
      {reminders.map(reminder => <article className={rowClass} key={reminder.id}>
        <div className="min-w-0">
          <h3 className="break-words text-sm font-medium">{reminder.title}</h3>
          <p className="mt-1 text-xs text-slate-500">{reminder.date} · {reminder.time.slice(0, 5)}</p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <span className="text-xs text-slate-400">
            {reminder.status === 'pending' ? '待提醒' : reminder.status === 'cancelled' ? '已取消' : reminder.late ? '已补发' : '已提醒'}
          </span>
          {reminder.status === 'pending' && <button type="button" className={actionClass} disabled={busy}
            onClick={() => makeDraft([{ type: 'cancel_reminder', id: reminder.id }])}>取消</button>}
        </div>
      </article>)}
    </WorkspaceCard>
  </section>
}

function Knowledge({ data, openChat, openSettings, onFile, showSource, busy }: Props) {
  return <div className="md:mt-8">
    <div className="mobile-sticky-chrome md:hidden">
      <MobileTopBar title="记忆" openSettings={openSettings} openAssistant={() => openChat()} />
    </div>
    <div className="mt-2 grid gap-2 md:mt-4 md:gap-4">
      <MemoryScreen memories={data.memories} sessions={data.sessions}
        addMemory={() => openChat('请记住：')} showSource={showSource} busy={busy} />
      <WorkspaceCard title="资料库" headingId="memory-documents" count={data.documents.length} action={
        <label className={actionClass + ' cursor-pointer focus-within:ring-2 focus-within:ring-orange-400' + (busy ? ' opacity-60' : '')}>
          导入资料
          <input className="sr-only" type="file" disabled={busy} accept=".pdf,.md,.txt,.markdown" onChange={event => {
            const file = event.currentTarget.files?.[0]
            if (file) onFile(file)
            event.currentTarget.value = ''
          }} />
        </label>
      }>
        {data.documents.length === 0 && <Empty>导入 PDF、Markdown 或纯文本后，可在对话中查询并打开引用原文。</Empty>}
        {data.documents.map(doc => <article className={rowClass} key={doc.document_id}>
          <div className="min-w-0">
            <h3 className="break-words text-sm font-medium">{doc.title}</h3>
            <p className="mt-1 text-xs text-slate-500">{doc.chunks} 个段落{doc.pages ? ' · ' + doc.pages + ' 页' : ''}</p>
          </div>
          {doc.source_id && <button type="button" className={actionClass + ' shrink-0'} onClick={() => showSource(doc.source_id!)}>查看原文</button>}
        </article>)}
      </WorkspaceCard>
    </div>
  </div>
}

function Reviews({ data, day, setDay, openCapture, openChat, openSettings }: Props) {
  const entries = data.reviews.filter(entry => entry.date === day)

  return <div className="md:mt-6">
    <div className="mobile-sticky-chrome md:static md:bg-transparent md:p-0 md:shadow-none">
      <MobileTopBar title="复盘" openSettings={openSettings} openAssistant={() => openChat()} />
      <DayPicker selectedDayKey={day} setSelectedDayKey={setDay} />
    </div>
    <div className="mt-2 md:mt-4">
      <WorkspaceCard title="复盘记录" count={entries.length}
        action={<button type="button" className={actionClass} onClick={() => openCapture('review')}>写复盘</button>}>
        <div className="flex">
          <button type="button" className="rounded-lg px-2 py-1 text-xs text-slate-300 hover:bg-white/5 md:text-sm"
            onClick={() => openChat('请帮我复盘 ' + day + ' 的任务和时间记录。')}>请秘书协助复盘</button>
        </div>
        {entries.length === 0 && <Empty>这一天还没有复盘记录。</Empty>}
        {entries.map(review => <article className="rounded-lg border border-white/10 p-3" key={review.id}>
          <h3 className="text-sm font-medium">{dateLabel(review.date)}</h3>
          <p className="mt-2 whitespace-pre-wrap break-words text-sm text-slate-400">{review.summary}</p>
        </article>)}
      </WorkspaceCard>
    </div>
  </div>
}

export function WorkspaceScreen(props: Props) {
  const { tab, data, day, setDay, makeDraft, openCapture, openSettings, openChat, busy } = props
  const [week, setWeek] = useState(() => startOfBusinessWeek(dayKey()))
  const tasks = useMemo(() => workspaceTasks(data), [data])
  const logs = useMemo(() => workspaceTimeLogs(data.logs), [data.logs])
  const openTask = (task: Task) => openCapture({ task })
  const openTimeLog = (log: TimeLog) => openCapture({ log })
  const topBar = { openSettings, openAssistant: () => openChat() }

  switch (tab) {
    case 'tasks':
      return <TodayScreen selectedDayKey={day} setSelectedDayKey={setDay} tasks={tasks} busy={busy}
        onOpenTask={openTask} onAddTask={() => openCapture('task')}
        onToggleTask={task => makeDraft([{ type: 'update_task', id: task.id, status: task.status === 'done' ? 'pending' : 'done' }])}
        onDeleteTask={id => makeDraft([{ type: 'delete_task', id }])} {...topBar} />
    case 'overview':
      return <>
        <OverviewScreen weekStartKey={week} setWeekStartKey={setWeek} tasks={tasks} timeLogs={logs}
          onOpenTask={openTask} onOpenTimeLog={openTimeLog} {...topBar} />
        <Reminders {...props} />
      </>
    case 'time':
      return <TimeScreen selectedDayKey={day} setSelectedDayKey={setDay} logs={logs} totals={data.log_totals_by_date?.[day]}
        openTimeSheet={() => openCapture('time')} onOpenTimeLog={openTimeLog} {...topBar} />
    case 'knowledge':
      return <Knowledge {...props} />
    case 'reviews':
      return <Reviews {...props} />
  }
}
