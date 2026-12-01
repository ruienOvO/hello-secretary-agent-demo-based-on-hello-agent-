import type { Action, Workspace } from './api'

const timezone = 'Asia/Shanghai'
const keyFormatter = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: timezone })
const labelFormatter = new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric', weekday: 'long', timeZone: 'UTC' })

export function dayKey(date = new Date()) {
  const parts = Object.fromEntries(keyFormatter.formatToParts(date).map(part => [part.type, part.value]))
  return [parts.year, parts.month, parts.day].join('-')
}

export function toDate(key: string) { return new Date(key + 'T12:00:00Z') }

export function moveDay(key: string, by: number) {
  const day = toDate(key)
  day.setUTCDate(day.getUTCDate() + by)
  return day.toISOString().slice(0, 10)
}

export function dateLabel(key: string) {
  const day = toDate(key)
  return isNaN(day.getTime()) ? key : labelFormatter.format(day)
}

export function eventTime(timestamp: string) {
  if (!timestamp) return ''
  const date = new Date(businessTimestamp(timestamp))
  return isNaN(date.getTime()) ? timestamp : new Intl.DateTimeFormat('zh-CN', {
    timeZone: timezone, month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).format(date)
}

// Local SQLite receipts store Shanghai wall time. API timestamps with an offset already identify an instant.
export function businessTimestamp(value: string) {
  return /^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(value) && !/(?:Z|[+-]\d\d:\d\d)$/i.test(value)
    ? value + '+08:00' : value
}

export function duration(minutes: number) {
  if (minutes < 60) return minutes + ' 分钟'
  const hours = Math.floor(minutes / 60)
  const remainder = minutes % 60
  return hours + ' 小时' + (remainder ? ' ' + remainder + ' 分钟' : '')
}

export function logRange(log: { start_time?: string; end_time?: string }) {
  return log.start_time && log.end_time ? `${log.start_time}–${log.end_time}` : ''
}

export function describeAction(action: Action, state: Workspace): { title: string; detail?: string } {
  switch (action.type) {
    case 'add_task': return { title: '新增任务 · ' + action.title, detail: [action.date, action.time, action.notes].filter(Boolean).join(' · ') }
    case 'update_task': {
      const prior = state.tasks.find(task => task.id === action.id)
      const label = action.status === 'done' ? '完成任务' : action.status === 'pending' ? '恢复待办' : '修改任务'
      return { title: label + ' · ' + (action.title || prior?.title || action.id), detail: [action.date, action.time, action.notes].filter(Boolean).join(' · ') }
    }
    case 'delete_task': return { title: '删除任务 · ' + (state.tasks.find(task => task.id === action.id)?.title || action.id) }
    case 'log_time':
    case 'update_log': {
      const prior = action.type === 'update_log' ? state.logs.find(log => log.id === action.id) : undefined
      const title = action.type === 'log_time' ? action.subject : action.subject || prior?.subject || action.id
      const range = action.type === 'update_log' && action.start_time === '' ? '清除时段'
        : logRange(action.start_time === undefined && prior ? prior : action)
      const minutes = action.minutes ?? prior?.minutes
      return {
        title: (action.type === 'log_time' ? '记录时间 · ' : '修改时间记录 · ') + title,
        detail: [action.date ?? prior?.date, range, minutes === undefined ? '' : duration(minutes), action.notes].filter(Boolean).join(' · '),
      }
    }
    case 'delete_log': {
      const prior = state.logs.find(log => log.id === action.id)
      return { title: '删除时间记录 · ' + (prior?.subject || action.id),
        detail: prior && [prior.date, logRange(prior), duration(prior.minutes), prior.notes].filter(Boolean).join(' · ') }
    }
    case 'add_reminder': return { title: '设置提醒 · ' + action.title, detail: [action.date, action.time].filter(Boolean).join(' · ') }
    case 'cancel_reminder': return { title: '取消提醒 · ' + (state.reminders.find(reminder => reminder.id === action.id)?.title || action.id) }
    case 'add_review': return { title: '保存复盘 · ' + action.date, detail: action.summary }
    case 'remember': return { title: '保存长期记忆', detail: action.content }
    default: return { title: '查看操作详情', detail: JSON.stringify(action) }
  }
}

export function readLocal<T>(key: string, fallback: T): T {
  try {
    const value = localStorage.getItem('hello-secretary:' + key)
    return value ? JSON.parse(value) as T : fallback
  } catch {
    return fallback
  }
}

export function saveLocal(key: string, value: unknown) {
  try { localStorage.setItem('hello-secretary:' + key, JSON.stringify(value)) } catch { /* Storage may be disabled. */ }
}

