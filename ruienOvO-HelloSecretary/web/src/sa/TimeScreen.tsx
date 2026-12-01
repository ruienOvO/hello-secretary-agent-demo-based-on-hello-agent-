import { useEffect, useMemo, useRef, type CSSProperties } from "react";

import { eventTime } from "../format";
import { timedLogItems, timeLogColor, type TimeLog } from "./lib/appTypes";
import {
  addBusinessDays,
  businessDateLabel,
  formatBusinessTime,
  formatDurationMinutes,
} from "./lib/dateTime";
import { buildTimelineSegments } from "./lib/timeline";
import { DarkCard, MobileTopBar, type MobileTopBarActions } from "./DarkCard";
import type { Workspace } from "../api";

const weekdayFormatter = new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", weekday: "short" });

export function TimeScreen({
  selectedDayKey,
  setSelectedDayKey,
  logs,
  totals,
  openTimeSheet,
  onOpenTimeLog,
  ...topBarActions
}: {
  selectedDayKey: string;
  setSelectedDayKey: (value: string) => void;
  logs: TimeLog[];
  totals?: Workspace["log_totals_by_date"][string];
  openTimeSheet: () => void;
  onOpenTimeLog: (log: TimeLog) => void;
} & MobileTopBarActions) {
  const selectedDateButtonRef = useRef<HTMLButtonElement | null>(null);
  const days = useMemo(
    () =>
      Array.from({ length: 61 }, (_, index) =>
        addBusinessDays(selectedDayKey, index - 30),
      ),
    [selectedDayKey],
  );
  const dayLogs = useMemo(
    () => logs.filter((log) => log.date === selectedDayKey),
    [logs, selectedDayKey],
  );
  const daySegments = useMemo(
    () => buildTimelineSegments(timedLogItems(dayLogs), selectedDayKey),
    [dayLogs, selectedDayKey],
  );
  const untimedLogs = dayLogs.filter((log) => !log.start_at);
  const total = totals?.total_minutes ?? dayLogs.reduce((sum, log) => sum + log.minutes, 0);

  useEffect(() => {
    selectedDateButtonRef.current?.scrollIntoView({
      behavior: "smooth",
      block: "nearest",
      inline: "center",
    });
  }, [selectedDayKey]);

  return (
    <div className="md:mt-8">
      <section className="mx-auto max-w-3xl">
        <div className="mobile-sticky-chrome md:static md:bg-transparent md:p-0 md:shadow-none">
          <MobileTopBar title="时间" {...topBarActions} />
          <div className="scrollbar-subtle mt-2 flex gap-1.5 overflow-x-auto pb-1.5 md:mt-4 md:gap-2 md:pb-2">
            {days.map((key) => {
              const date = new Date(`${key}T12:00:00+08:00`);
              return (
                <button
                  key={key}
                  ref={selectedDayKey === key ? selectedDateButtonRef : undefined}
                  className={`min-w-12 rounded-lg px-3 py-2 text-center md:min-w-16 md:px-4 md:py-3 ${selectedDayKey === key ? "bg-orange-500 text-black" : "bg-[#171717] text-slate-300"}`}
                  onClick={() => setSelectedDayKey(key)}
                  type="button"
                  aria-pressed={selectedDayKey === key}
                  aria-label={businessDateLabel(key)}
                >
                  <span className="block text-[10px] md:text-xs">
                    {weekdayFormatter.format(date)}
                  </span>
                  <span className="block text-base font-semibold md:text-lg">
                    {Number(key.slice(8, 10))}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
        <DarkCard className="mt-2 md:mt-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold md:text-lg">时间记录</h2>
            <button
              className="rounded-lg bg-white/10 px-2.5 py-1.5 text-xs md:px-3 md:py-2 md:text-sm"
              onClick={openTimeSheet}
              type="button"
            >
              添加
            </button>
          </div>
          {dayLogs.length > 0 && (
            <p className="mt-2 text-xs text-slate-400 md:text-sm">
              分项合计 {formatDurationMinutes(total)}
              {!!totals?.timed_recorded_minutes && <> · 已知时段去重后 {formatDurationMinutes(totals.timed_unique_minutes)}</>}
              {!!totals?.untimed_minutes && <> · 未注明时段 {formatDurationMinutes(totals.untimed_minutes)}</>}
            </p>
          )}
          <div className="mt-2 grid gap-2 md:mt-4 md:gap-3">
            {dayLogs.length === 0 && (
              <p className="rounded-lg bg-white/[0.03] p-4 text-center text-xs text-slate-500 md:p-6 md:text-sm">
                这一天还没有记录。
              </p>
            )}
            {daySegments.map((segment) => {
              const log = segment.payload as TimeLog;
              return (
                <TimeLogRow
                  key={segment.segmentId}
                  log={log}
                  range={[
                    formatBusinessTime(segment.segmentStart.toISOString()),
                    segment.endMinute === 24 * 60 ? "24:00" : formatBusinessTime(segment.segmentEnd.toISOString()),
                  ]}
                  onOpenTimeLog={onOpenTimeLog}
                />
              );
            })}
            {untimedLogs.map((log) => (
              <TimeLogRow key={log.id} log={log} onOpenTimeLog={onOpenTimeLog} />
            ))}
          </div>
        </DarkCard>
      </section>
    </div>
  );
}

function TimeLogRow({ log, range, onOpenTimeLog }: {
  log: TimeLog;
  range?: [string, string];
  onOpenTimeLog: (log: TimeLog) => void;
}) {
  return (
    <button
      type="button"
      className="time-log-row grid grid-cols-[58px_1fr] gap-2 rounded-xl p-2.5 text-left transition hover:brightness-110 md:grid-cols-[76px_1fr] md:gap-3 md:p-4"
      style={{
        backgroundColor: `${timeLogColor}24`,
        "--timeline-segment-color": timeLogColor,
      } as CSSProperties}
      onClick={() => onOpenTimeLog(log)}
      aria-label={`编辑时间记录 ${log.title}`}
    >
      <span className="text-[11px] text-slate-200 md:text-xs">
        {range ? <>{range[0]}<br />{range[1]}</> : "未注明时段"}
      </span>
      <span className="min-w-0">
        <span className="block break-words text-[13px] font-medium text-white md:text-base">{log.title}</span>
        <span className="mt-0.5 block text-[11px] text-slate-300 md:mt-1 md:text-xs">
          {formatDurationMinutes(log.minutes)}
        </span>
        {log.note && <span className="mt-0.5 line-clamp-2 text-[11px] text-slate-400 md:mt-1 md:text-xs">{log.note}</span>}
        {log.created_at && <span className="mt-0.5 block text-[11px] text-slate-400 md:mt-1 md:text-xs">录入于 {eventTime(log.created_at)}</span>}
      </span>
    </button>
  );
}

