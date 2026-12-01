import type { Task } from "./lib/appTypes";
import { formatBusinessDateTime } from "./lib/dateTime";

export function TaskRow({
  task,
  onToggleTask,
  onDeleteTask,
  onOpenTask,
  busy,
  overdue = false,
}: {
  task: Task;
  onToggleTask: (task: Task) => void;
  onDeleteTask: (id: string) => void;
  onOpenTask: (task: Task) => void;
  busy: boolean;
  overdue?: boolean;
}) {
  const done = task.status === "done";
  return (
    <article
      className={`task-row-glass flex items-center gap-2 rounded-lg bg-[#0f0f0f] p-2.5 transition hover:bg-white/[0.06] md:gap-3 md:p-3 ${done ? "opacity-[0.55]" : ""}`}
    >
      <button
        className={`h-5 w-5 shrink-0 rounded-full border md:h-6 md:w-6 ${done ? "border-orange-400 bg-orange-500" : "border-slate-500"}`}
        type="button"
        disabled={busy}
        onClick={() => onToggleTask(task)}
        aria-label={`${done ? "恢复待办" : "标记完成"} ${task.title}`}
      />
      <button type="button" className="min-w-0 flex-1 text-left" onClick={() => onOpenTask(task)} aria-label={`编辑任务 ${task.title}`}>
        <span className={`flex min-w-0 items-center gap-1.5 text-[13px] font-medium md:text-sm ${done ? "line-through" : ""}`}>
          <span className="truncate">{task.title}</span>
          {overdue && !done && (
            <span className="shrink-0 rounded-full bg-red-500/[0.12] px-1.5 py-0.5 text-[10px] font-semibold text-red-300 ring-1 ring-red-400/20">逾期</span>
          )}
        </span>
        <span className="mt-0.5 block text-[11px] text-slate-500 md:mt-1 md:text-xs">
          {task.due_at ? `截止 ${formatBusinessDateTime(task.due_at)}` : "无日期"}
        </span>
        {task.notes && <span className="mt-0.5 line-clamp-1 text-[11px] text-slate-500 md:mt-1 md:text-xs">{task.notes}</span>}
      </button>
      <button
        className="rounded-lg px-1.5 py-1 text-[11px] text-red-300 md:px-2 md:text-xs"
        type="button"
        disabled={busy}
        onClick={() => onDeleteTask(task.id)}
        aria-label={`删除任务 ${task.title}`}
      >
        删除
      </button>
    </article>
  );
}
