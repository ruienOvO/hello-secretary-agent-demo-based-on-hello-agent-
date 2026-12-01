import type { ReactNode } from "react";

import type { Task } from "./lib/appTypes";
import {
  addBusinessDays,
  businessDateLabel,
  compareBusinessDateKey,
  getBusinessDateKey,
  hasBusinessTime,
} from "./lib/dateTime";
import { MobileTopBar, type MobileTopBarActions } from "./DarkCard";
import { TaskRow } from "./TaskRow";

export function TodayScreen({
  selectedDayKey,
  setSelectedDayKey,
  tasks,
  onToggleTask,
  onDeleteTask,
  onOpenTask,
  onAddTask,
  busy,
  ...topBarActions
}: {
  selectedDayKey: string;
  setSelectedDayKey: (value: string) => void;
  tasks: Task[];
  onToggleTask: (task: Task) => void;
  onDeleteTask: (id: string) => void;
  onOpenTask: (task: Task) => void;
  onAddTask: () => void;
  busy: boolean;
} & MobileTopBarActions) {
  const todayKey = getBusinessDateKey();
  const showCarryOver = selectedDayKey === todayKey;
  const overdue = showCarryOver
    ? tasks
        .filter((task) => task.status !== "done" && task.due_at && compareBusinessDateKey(getBusinessDateKey(task.due_at), todayKey) < 0)
        .sort(compareTaskTime)
    : [];
  const selectedPending = tasks
    .filter((task) => task.status !== "done" && task.due_at && getBusinessDateKey(task.due_at) === selectedDayKey)
    .sort(compareTaskTime);
  const undated = showCarryOver ? tasks.filter((task) => task.status !== "done" && !task.due_at).sort(compareTaskTitle) : [];
  const completed = tasks
    .filter((task) => task.status === "done" && getBusinessDateKey(task.completed_at || task.due_at || task.updated_at) === selectedDayKey)
    .sort((a, b) => new Date(b.completed_at || b.updated_at || 0).getTime() - new Date(a.completed_at || a.updated_at || 0).getTime());
  const unfinishedCount = overdue.length + selectedPending.length;

  return (
    <div className="md:mt-6">
      <div className="mobile-sticky-chrome md:static md:bg-transparent md:p-0 md:shadow-none">
        <MobileTopBar title="任务" {...topBarActions} />
        <DayPicker selectedDayKey={selectedDayKey} setSelectedDayKey={setSelectedDayKey} />
      </div>

      <div className="mt-2 grid gap-2 md:mt-4 md:gap-4">
        <TaskSection title={`未完成：${unfinishedCount}`} action={
          <button type="button" className="rounded-lg bg-white/10 px-2.5 py-1.5 text-xs md:text-sm" onClick={onAddTask}>新建任务</button>
        }>
          {unfinishedCount === 0 && <EmptyText>{showCarryOver ? "今天没有待办任务。" : "这一天没有待办任务。"}</EmptyText>}
          {overdue.map((task) => (
            <TaskRow key={task.id} task={task} overdue busy={busy} onToggleTask={onToggleTask} onDeleteTask={onDeleteTask} onOpenTask={onOpenTask} />
          ))}
          {selectedPending.map((task) => (
            <TaskRow key={task.id} task={task} busy={busy} onToggleTask={onToggleTask} onDeleteTask={onDeleteTask} onOpenTask={onOpenTask} />
          ))}
        </TaskSection>

        <TaskSection title={`已完成：${completed.length}`}>
          {completed.length === 0 && <EmptyText>这一天还没有完成记录。</EmptyText>}
          {completed.map((task) => (
            <TaskRow key={task.id} task={task} busy={busy} onToggleTask={onToggleTask} onDeleteTask={onDeleteTask} onOpenTask={onOpenTask} />
          ))}
        </TaskSection>

        {showCarryOver && (
          <TaskSection title={`无日期任务：${undated.length}`} muted>
            {undated.length === 0 && <EmptyText>没有无日期任务。</EmptyText>}
            {undated.map((task) => (
              <TaskRow key={task.id} task={task} busy={busy} onToggleTask={onToggleTask} onDeleteTask={onDeleteTask} onOpenTask={onOpenTask} />
            ))}
          </TaskSection>
        )}
      </div>
    </div>
  );
}

export function DayPicker({ selectedDayKey, setSelectedDayKey }: {
  selectedDayKey: string;
  setSelectedDayKey: (value: string) => void;
}) {
  const todayKey = getBusinessDateKey();
  return (
    <section className="mobile-period-card mt-2 rounded-2xl bg-white/[0.045] p-1.5 shadow-[0_14px_38px_rgba(0,0,0,0.16)] md:mt-4 md:p-2">
      <div className="flex items-center justify-between gap-2">
        <button type="button" className="app-icon-button grid h-8 w-8 place-items-center rounded-xl bg-white/5 text-base md:h-9 md:w-9" onClick={() => setSelectedDayKey(addBusinessDays(selectedDayKey, -1))} aria-label="前一天">
          &lt;
        </button>
        <button type="button" className="min-w-0 flex-1 rounded-xl bg-white/[0.035] px-3 py-1.5 text-center md:py-2" onClick={() => setSelectedDayKey(todayKey)} title="返回今天">
          <span className="text-sm font-semibold leading-tight text-white md:text-base">{businessDateLabel(selectedDayKey)}</span>
        </button>
        <button type="button" className="app-icon-button grid h-8 w-8 place-items-center rounded-xl bg-white/5 text-base md:h-9 md:w-9" onClick={() => setSelectedDayKey(addBusinessDays(selectedDayKey, 1))} aria-label="后一天">
          &gt;
        </button>
      </div>
    </section>
  );
}

function TaskSection({ title, action, children, muted = false }: {
  title: string; action?: ReactNode; children: ReactNode; muted?: boolean;
}) {
  return (
    <section className={`task-section rounded-2xl ${muted ? "bg-[#121212]" : "bg-[#151515]"} p-2.5 shadow-[0_16px_42px_rgba(0,0,0,0.18)] md:p-3`}>
      <div className="mb-1.5 flex items-center justify-between gap-2 md:mb-2">
        <h2 className="text-sm font-semibold text-white md:text-base">{title}</h2>
        {action}
      </div>
      <div className="grid gap-1.5 md:gap-2">{children}</div>
    </section>
  );
}

function EmptyText({ children }: { children: ReactNode }) {
  return <p className="rounded-xl bg-white/[0.03] px-2.5 py-1.5 text-xs text-slate-500 md:px-3 md:py-2 md:text-sm">{children}</p>;
}

function compareTaskTime(a: Task, b: Task) {
  const aHasTime = hasBusinessTime(a.due_at);
  const bHasTime = hasBusinessTime(b.due_at);
  if (aHasTime !== bHasTime) return aHasTime ? -1 : 1;
  const aTime = a.due_at ? new Date(a.due_at).getTime() : Number.MAX_SAFE_INTEGER;
  const bTime = b.due_at ? new Date(b.due_at).getTime() : Number.MAX_SAFE_INTEGER;
  return aTime - bTime;
}

function compareTaskTitle(a: Task, b: Task) {
  return a.title.localeCompare(b.title, "zh-CN");
}
