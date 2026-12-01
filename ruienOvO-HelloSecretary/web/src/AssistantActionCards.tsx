import { useState } from 'react'
import type { Action, Draft, Operation, Workspace } from './api'
import { describeAction, eventTime } from './format'

// Adapted from Secretary Agent app/components/AssistantActionCards.tsx.
// HelloSecretary confirms drafts as a batch, so each detail card only describes its action.
function AssistantActionCards({ actions, data }: { actions: Action[]; data: Workspace }) {
  return (
    <div className="grid gap-2">
      {actions.map((action, index) => {
        const item = describeAction(action, data)
        return (
          <article key={index} className="rounded-lg border border-white/10 bg-white/[0.04] p-3">
            <div className="min-w-0">
              <h4 className="break-words text-sm font-medium text-white">{item.title}</h4>
              {item.detail && <p className="mt-2 min-w-0 whitespace-pre-wrap break-words text-sm text-slate-300">{item.detail}</p>}
            </div>
          </article>
        )
      })}
    </div>
  )
}

// The batch wrapper comes from Secretary Agent app/components/AssistantChatPanel.tsx.
export function AssistantDraftCard({ draft, data, busy, onDecision }: {
  draft: Draft
  data: Workspace
  busy: boolean
  onDecision: (draft: Draft, decision: 'confirm' | 'reject') => void
}) {
  const [detailsOpen, setDetailsOpen] = useState(true)
  return (
    <section className="mt-3 rounded-lg border border-white/10 bg-white/[0.04] p-3">
      <button
        className="flex w-full items-center justify-between gap-2 text-left text-sm font-medium text-white"
        type="button"
        aria-expanded={detailsOpen}
        onClick={() => setDetailsOpen(value => !value)}
      >
        <span>待执行操作 · {draft.actions.length} 项</span>
        <span className="shrink-0">{detailsOpen ? '收起' : '详情'}</span>
      </button>
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          className="rounded-lg bg-orange-500 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-60"
          type="button"
          disabled={busy}
          onClick={() => onDecision(draft, 'confirm')}
        >
          确认执行
        </button>
        <button
          className="rounded-lg border border-white/10 px-3 py-1.5 text-xs text-slate-300 disabled:opacity-60"
          type="button"
          disabled={busy}
          onClick={() => onDecision(draft, 'reject')}
        >
          拒绝
        </button>
      </div>
      {detailsOpen && (
        <div className="mt-3">
          <AssistantActionCards actions={draft.actions} data={data} />
        </div>
      )}
    </section>
  )
}

type OperationControls = {
  busy: boolean
  onUndo: (id: string) => void
}

export function AssistantOperationReceipt({ operation, busy, onUndo }: OperationControls & { operation: Operation }) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-lg border border-white/10 bg-white/[0.04] px-3 py-2">
      <div className="min-w-0">
        <p className="break-words text-xs font-medium text-white">
          {operation.status === 'undone' ? '已撤销' : '已执行'} {operation.actions.length} 项操作
        </p>
        <p className="mt-1 text-[11px] text-slate-400">{eventTime(operation.created_at)}</p>
      </div>
      {operation.status === 'applied' && (
        <button
          type="button"
          className="shrink-0 rounded-lg border border-white/10 px-3 py-1.5 text-xs text-slate-300 disabled:opacity-60"
          disabled={busy}
          onClick={() => onUndo(operation.id)}
        >
          撤销
        </button>
      )}
    </div>
  )
}

export function AssistantOperationHistory({ operations, busy, onUndo }: OperationControls & { operations: Operation[] }) {
  const [isOpen, setIsOpen] = useState(false)
  return (
    <>
      <button
        type="button"
        className="rounded-lg border border-white/10 px-3 py-2 text-left text-xs text-slate-300 hover:bg-white/[0.08]"
        aria-expanded={isOpen}
        onClick={() => setIsOpen(value => !value)}
      >
        执行记录
      </button>
      {isOpen && (
        <section aria-label="执行记录" className="grid gap-2">
          {operations.length ? operations.map(operation => (
            <AssistantOperationReceipt key={operation.id} operation={operation} busy={busy} onUndo={onUndo} />
          )) : <p className="px-3 py-2 text-xs text-slate-400">暂无执行记录</p>}
        </section>
      )}
    </>
  )
}
