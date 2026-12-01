export type TimelineItem = {
  id: string;
  type: "task" | "time_log";
  title: string;
  start: string;
  end?: string | null;
  color?: string | null;
  payload?: unknown;
};

export type TimelineSegment = TimelineItem & {
  originalId: string;
  segmentId: string;
  dateKey: string;
  segmentStart: Date;
  segmentEnd: Date;
  startMinute: number;
  endMinute: number;
  durationMinutes: number;
  topPercent: number;
  heightPercent: number;
  laneIndex: number;
  laneCount: number;
  showLabel: boolean;
  isFirstSegment: boolean;
  isLastSegment: boolean;
};

const SHANGHAI_TZ = "Asia/Shanghai";
const MINUTES_PER_DAY = 24 * 60;
const SHANGHAI_FORMATTER = new Intl.DateTimeFormat("en-CA", {
  timeZone: SHANGHAI_TZ,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

export function splitOvernightIntervals(
  items: TimelineItem[],
): TimelineSegment[] {
  const segments: TimelineSegment[] = [];
  for (const item of items) {
    const start = parseDateTime(item.start);
    const end = parseDateTime(item.end || item.start);
    if (!start || !end) continue;
    const safeEnd =
      end > start ? end : new Date(start.getTime() + 15 * 60 * 1000);
    let cursor = new Date(start);
    let index = 0;
    while (cursor < safeEnd) {
      const dateKey = getShanghaiDateKey(cursor);
      const nextDayStart = shanghaiDateKeyToDate(nextDateKey(dateKey));
      const segmentEnd = safeEnd < nextDayStart ? safeEnd : nextDayStart;
      segments.push(
        createSegment(item, start, safeEnd, cursor, segmentEnd, dateKey, index),
      );
      cursor = new Date(segmentEnd);
      index += 1;
    }
  }
  return segments;
}

export function buildTimelineSegments(
  items: TimelineItem[],
  dateKey: string,
): TimelineSegment[] {
  const sameDay = splitOvernightIntervals(items).filter(
    (segment) => segment.dateKey === dateKey,
  );
  sameDay.sort(
    (a, b) =>
      a.startMinute - b.startMinute || b.durationMinutes - a.durationMinutes,
  );
  const active: TimelineSegment[] = [];
  for (const segment of sameDay) {
    for (let i = active.length - 1; i >= 0; i -= 1) {
      if (active[i].endMinute <= segment.startMinute) active.splice(i, 1);
    }
    const used = new Set(active.map((item) => item.laneIndex));
    let lane = 0;
    while (used.has(lane)) lane += 1;
    segment.laneIndex = lane;
    active.push(segment);
    const laneCount = Math.max(1, ...active.map((item) => item.laneIndex + 1));
    for (const item of active) item.laneCount = laneCount;
  }
  return sameDay;
}

export function getShanghaiDateKey(dateInput: Date | string): string {
  const date =
    typeof dateInput === "string" ? parseDateTime(dateInput) : dateInput;
  if (!date) return "";
  const parts = getShanghaiParts(date);
  return `${parts.year}-${parts.month}-${parts.day}`;
}

export function getShanghaiMinuteOfDay(dateInput: Date | string): number {
  const date =
    typeof dateInput === "string" ? parseDateTime(dateInput) : dateInput;
  if (!date) return 0;
  const parts = getShanghaiParts(date);
  return Number(parts.hour) * 60 + Number(parts.minute);
}

function createSegment(
  item: TimelineItem,
  originalStart: Date,
  originalEnd: Date,
  segmentStart: Date,
  segmentEnd: Date,
  dateKey: string,
  index: number,
): TimelineSegment {
  const startMinute = getShanghaiMinuteOfDay(segmentStart);
  const rawEndMinute = getShanghaiMinuteOfDay(segmentEnd);
  const endMinute =
    rawEndMinute === 0 && segmentEnd > segmentStart
      ? MINUTES_PER_DAY
      : Math.max(rawEndMinute, startMinute + 1);
  const durationMinutes = Math.max(
    1,
    Math.round((segmentEnd.getTime() - segmentStart.getTime()) / 60000),
  );
  return {
    ...item,
    originalId: item.id,
    segmentId: `${item.id}-${dateKey}-${index}`,
    dateKey,
    segmentStart,
    segmentEnd,
    startMinute,
    endMinute,
    durationMinutes,
    topPercent: (startMinute / MINUTES_PER_DAY) * 100,
    heightPercent:
      (Math.max(1, endMinute - startMinute) / MINUTES_PER_DAY) * 100,
    laneIndex: 0,
    laneCount: 1,
    showLabel: durationMinutes >= 15,
    isFirstSegment: segmentStart.getTime() === originalStart.getTime(),
    isLastSegment: segmentEnd.getTime() === originalEnd.getTime(),
  };
}

function parseDateTime(value: string | null | undefined): Date | null {
  if (!value) return null;
  const normalized = value.length === 10 ? `${value}T00:00:00+08:00` : value;
  const date = new Date(normalized);
  return Number.isNaN(date.getTime()) ? null : date;
}

function shanghaiDateKeyToDate(dateKey: string): Date {
  return new Date(`${dateKey}T00:00:00+08:00`);
}

function nextDateKey(dateKey: string): string {
  const dayStart = shanghaiDateKeyToDate(dateKey);
  const next = new Date(dayStart.getTime() + 24 * 60 * 60 * 1000);
  return getShanghaiDateKey(next);
}

function getShanghaiParts(
  date: Date,
): Record<"year" | "month" | "day" | "hour" | "minute", string> {
  const values: Record<string, string> = {};
  for (const part of SHANGHAI_FORMATTER.formatToParts(date)) {
    if (
      part.type === "year" ||
      part.type === "month" ||
      part.type === "day" ||
      part.type === "hour" ||
      part.type === "minute"
    ) {
      values[part.type] = part.value;
    }
  }
  return {
    year: values.year || "1970",
    month: values.month || "01",
    day: values.day || "01",
    hour: values.hour || "00",
    minute: values.minute || "00",
  };
}
