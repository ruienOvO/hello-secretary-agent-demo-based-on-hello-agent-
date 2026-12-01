import type { Task as TaskRecord, TimeLog as TimeLogRecord, Workspace } from "../../api";
import type { TimelineItem } from "./timeline";
import { businessTimestamp } from "../../format";

export type Task = TaskRecord & {
  due_at: string | null;
  updated_at: string;
};

export type TimeLog = TimeLogRecord & {
  title: string;
  note: string | null;
  start_at: string | null;
  end_at: string | null;
};

export const timeLogColor = "#38bdf8";

export function workspaceTasks({ tasks, operations }: Workspace): Task[] {
  const completedAt = new Map<string, string>();
  for (const operation of operations) {
    if (operation.status !== "applied") continue;
    for (const action of operation.actions) {
      if (action.type === "update_task" && action.status === "done" && !completedAt.has(action.id)) {
        completedAt.set(action.id, businessTimestamp(operation.created_at));
      }
    }
  }
  return tasks.map((task) => ({
    ...task,
    due_at: task.date && task.time ? `${task.date}T${task.time.slice(0, 5)}:00+08:00` : task.date,
    completed_at: completedAt.get(task.id) || (task.completed_at ? businessTimestamp(task.completed_at) : task.completed_at),
    updated_at: businessTimestamp(task.created_at),
  }));
}

export function workspaceTimeLogs(logs: TimeLogRecord[]): TimeLog[] {
  return logs.map((log) => ({
    ...log,
    title: log.subject,
    note: log.notes,
    start_at: log.start_time && log.end_time ? `${log.date}T${log.start_time}:00+08:00` : null,
    end_at: log.start_time && log.end_time ? `${log.date}T${log.end_time}:00+08:00` : null,
  }));
}

export function timedLogItems(logs: TimeLog[]): TimelineItem[] {
  return logs.flatMap((log) => log.start_at ? [{
    id: `log-${log.id}`,
    type: "time_log",
    title: log.title,
    start: log.start_at,
    end: log.end_at,
    color: timeLogColor,
    payload: log,
  }] : []);
}
