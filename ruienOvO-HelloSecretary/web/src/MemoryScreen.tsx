import type { Memory, Session } from './api'
import { businessTimestamp } from './format'
import { DarkCard } from './sa/DarkCard'

const sections = [
  { key: 'durable', title: '长期记忆', label: '长期记忆', empty: '还没有生效中的长期事实或约定。' },
  { key: 'personal', title: '对我的认识与偏好', label: '认识与偏好', empty: '还没有记录偏好或对你的认识。' },
  { key: 'history', title: '临时与历史记忆', label: '临时与历史', empty: '还没有单次、有时限、待生效或已失效的记忆。' },
] as const

const kinds: Record<string, string> = {
  preference: '偏好', fact: '事实', episode: '单次事件', inference: '推测', procedure: '做法与流程',
}

const statuses: Record<string, string> = {
  active: '生效中', upcoming: '待生效', expired: '已到期', superseded: '已被替代', retracted: '已撤回',
}

const dateTime = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
})

const recordLink = 'font-medium text-slate-200 underline decoration-slate-500 underline-offset-4 hover:decoration-current'

function memoryAnchor(id: string) { return 'memory-record-' + id }

function formatTime(timestamp: string) {
  const date = new Date(businessTimestamp(timestamp))
  return Number.isNaN(date.getTime()) ? timestamp : dateTime.format(date)
}

function effectiveStatus(item: Memory) { return item.as_of_status || item.status }

function isUncertain(item: Memory) { return item.uncertain || item.kind === 'inference' }

function memorySection(item: Memory): typeof sections[number]['key'] {
  if (effectiveStatus(item) !== 'active' || item.expires_on || item.kind === 'episode') return 'history'
  return item.kind === 'preference' || isUncertain(item) ? 'personal' : 'durable'
}

function indexVersions(memories: Memory[]) {
  const byId = new Map(memories.map(item => [item.memory_id, item]))
  const nextById = new Map<string, Memory>()
  const numberById = new Map<string, number>()

  for (const item of memories) {
    if (item.supersedes) nextById.set(item.supersedes, item)
  }
  for (const first of memories) {
    if (first.supersedes) continue
    let version = 1
    let item: Memory | undefined = first
    while (item && !numberById.has(item.memory_id)) {
      numberById.set(item.memory_id, version++)
      item = nextById.get(item.memory_id)
    }
  }
  return { byId, nextById, numberById }
}

type SourceProps = {
  source: string
  sessionTitles: Map<string, string>
  showSource: (id: string) => void
}

function MemorySource({ source, sessionTitles, showSource }: SourceProps) {
  const message = /^(.+) \/ 消息 ([0-9]+)$/.exec(source)
  if (!message) return <>{source || '未记录出处'}</>

  const [, sessionId, messageId] = message
  return <>
    {sessionTitles.get(sessionId) || '对话消息'}
    <button type="button" className={'ml-2 py-0.5 ' + recordLink} onClick={() => showSource('message:' + messageId)}>
      查看消息 {messageId}
    </button>
  </>
}

function MemoryRow({ item, versions, sessionTitles, showSource }: {
  item: Memory
  versions: ReturnType<typeof indexVersions>
  sessionTitles: Map<string, string>
  showSource: SourceProps['showSource']
}) {
  const status = effectiveStatus(item)
  const version = versions.numberById.get(item.memory_id)
  const previous = item.supersedes ? versions.byId.get(item.supersedes) : undefined
  const next = versions.nextById.get(item.memory_id)
  const uncertain = isUncertain(item)

  return <article id={memoryAnchor(item.memory_id)} tabIndex={-1}
    className="scroll-mt-20 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-3 target:ring-2 target:ring-[var(--accent)] md:scroll-mt-6 md:px-4">
    <div className="mb-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
      <span className="font-medium text-slate-300">{kinds[item.kind] || item.kind}</span>
      <span className="rounded-md border border-white/10 px-1.5 py-0.5 text-slate-300">
        {status === 'active' && !uncertain && <span aria-hidden="true" className="mb-px mr-1 inline-block size-1.5 rounded-full bg-emerald-500" />}
        {statuses[status] || status}
      </span>
      {uncertain && <span className="rounded-md border border-white/10 px-1.5 py-0.5 font-medium text-slate-200">待核实</span>}
      <span className="ml-auto text-slate-400">{version === undefined ? '版本未注明' : '第 ' + version + ' 版'}</span>
    </div>
    <h3 className="whitespace-pre-wrap break-words text-sm font-medium leading-relaxed md:text-base">{item.content}</h3>
    <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-3 gap-y-1 text-xs leading-relaxed text-slate-400">
      <dt>出处</dt>
      <dd className="break-words"><MemorySource source={item.source} sessionTitles={sessionTitles} showSource={showSource} /></dd>
      {item.created_at && <><dt>记录于</dt><dd><time dateTime={item.created_at}>{formatTime(item.created_at)}</time></dd></>}
      {item.updated_at && item.updated_at !== item.created_at &&
        <><dt>更新于</dt><dd><time dateTime={item.updated_at}>{formatTime(item.updated_at)}</time></dd></>}
      {item.effective_on && <><dt>生效日</dt><dd><time dateTime={item.effective_on}>{item.effective_on}</time></dd></>}
      {item.expires_on && <><dt>有效至</dt><dd><time dateTime={item.expires_on}>{item.expires_on}</time></dd></>}
      {(previous || next) && <>
        <dt>版本关系</dt>
        <dd className="flex flex-wrap gap-x-3 gap-y-1">
          {previous && <a className={recordLink} href={'#' + memoryAnchor(previous.memory_id)}>上一版</a>}
          {next && <a className={recordLink} href={'#' + memoryAnchor(next.memory_id)}>下一版</a>}
        </dd>
      </>}
    </dl>
  </article>
}

export function MemoryScreen({ memories, sessions, addMemory, showSource, busy }: {
  memories: Memory[]
  sessions: Session[]
  addMemory: () => void
  showSource: SourceProps['showSource']
  busy: boolean
}) {
  const versions = indexVersions(memories)
  const sessionTitles = new Map(sessions.map(session => [session.id, session.title]))
  const groups = sections.map(section => ({ ...section, records: [] as Memory[] }))
  const recordsBySection = new Map(groups.map(section => [section.key, section.records]))
  const ordered = [...memories].sort((a, b) => b.updated_at.localeCompare(a.updated_at))
  for (const item of ordered) recordsBySection.get(memorySection(item))?.push(item)

  return <>
    <DarkCard>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="hidden text-xl font-semibold md:block">记忆</h2>
          <p className="text-xs leading-relaxed text-slate-400 md:mt-1 md:text-sm">发给小序「请记住……」来保存你的原话。</p>
        </div>
        <div className="flex items-center gap-2">
          <a href="#memory-documents" className="rounded-lg border border-white/10 px-3 py-2 text-sm font-medium hover:bg-white/[0.08]">资料库</a>
          <button type="button" className="rounded-lg bg-orange-500 px-3 py-2 text-sm font-semibold text-black hover:brightness-110 disabled:opacity-60"
            disabled={busy} onClick={addMemory}>添加记忆</button>
        </div>
      </div>
      <nav aria-label="记忆分类" className="mt-3 grid grid-cols-3 gap-2 md:mt-4">
        {groups.map(section => <a key={section.key} href={'#memory-' + section.key}
          className="rounded-lg border border-white/10 px-2 py-2 hover:bg-white/[0.08] md:px-3">
          <span className="block text-base font-semibold tabular-nums md:text-lg">{section.records.length}</span>
          <span className="text-xs text-slate-400 md:text-sm">{section.label}</span>
        </a>)}
      </nav>
    </DarkCard>
    {groups.map(section => <DarkCard key={section.key}>
      <h2 id={'memory-' + section.key} tabIndex={-1} className="scroll-mt-20 text-base font-semibold md:scroll-mt-6 md:text-lg">{section.title}</h2>
      {section.records.length === 0
        ? <p className="mt-3 rounded-lg bg-white/[0.03] p-3 text-sm text-slate-400">{section.empty}</p>
        : <div className="mt-3 grid gap-2 md:gap-3">
          {section.records.map(item => <MemoryRow key={item.memory_id} item={item}
            versions={versions} sessionTitles={sessionTitles} showSource={showSource} />)}
        </div>}
    </DarkCard>)}
  </>
}
