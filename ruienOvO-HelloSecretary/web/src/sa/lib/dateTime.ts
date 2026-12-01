const BUSINESS_TIME_ZONE = "Asia/Shanghai";
const BUSINESS_OFFSET = "+08:00";

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

function dateParts(value: Date): { year: string; month: string; day: string; hour: string; minute: string } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: BUSINESS_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(value);
  const get = (type: string) => parts.find((part) => part.type === type)?.value || "00";
  return {
    year: get("year"),
    month: get("month"),
    day: get("day"),
    hour: get("hour"),
    minute: get("minute"),
  };
}

function parseDateKey(key: string): { year: number; month: number; day: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (!match) return null;
  return { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) };
}

export function getBusinessDateKey(value: Date | string | null | undefined = new Date()): string {
  if (!value) return "";
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return String(value).slice(0, 10);
  const parts = dateParts(date);
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function businessDateToDate(key: string): Date {
  const parsed = parseDateKey(key);
  if (!parsed) return new Date();
  return new Date(`${key}T12:00:00${BUSINESS_OFFSET}`);
}

export function addBusinessDays(key: string, days: number): string {
  const parsed = parseDateKey(key);
  if (!parsed) return getBusinessDateKey();
  const date = new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day + days));
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

export function startOfBusinessWeek(key: string): string {
  const parsed = parseDateKey(key);
  if (!parsed) return key;
  const date = new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day));
  const weekday = (date.getUTCDay() + 6) % 7;
  return addBusinessDays(key, -weekday);
}

export function businessDateLabel(key: string, includeWeekday = true): string {
  const date = businessDateToDate(key);
  return new Intl.DateTimeFormat("zh-CN", {
    timeZone: BUSINESS_TIME_ZONE,
    year: "numeric",
    month: "long",
    day: "numeric",
    weekday: includeWeekday ? "short" : undefined,
  }).format(date);
}

export function businessWeekRangeLabel(startKey: string): string {
  return `${businessDateLabel(startKey, false)} - ${businessDateLabel(addBusinessDays(startKey, 6), false)}`;
}

export function formatBusinessDateTime(value?: string | null): string {
  if (!value) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return businessDateLabel(value, false);
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const hasTime = hasBusinessTime(value);
  return new Intl.DateTimeFormat("zh-CN", {
    timeZone: BUSINESS_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: hasTime ? "2-digit" : undefined,
    minute: hasTime ? "2-digit" : undefined,
    hourCycle: "h23",
  }).format(date);
}

export function formatBusinessTime(value?: string | null): string {
  if (!value) return "";
  if (!hasBusinessTime(value)) return "无具体时间";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("zh-CN", {
    timeZone: BUSINESS_TIME_ZONE,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(date);
}

export function hasBusinessTime(value?: string | null): boolean {
  if (!value || !value.includes("T")) return false;
  return !Number.isNaN(new Date(value).getTime());
}

export function formatDurationMinutes(value?: number | null): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "0m";
  const total = Math.max(0, Math.round(value));
  const hours = Math.floor(total / 60);
  const minutes = total % 60;
  if (hours <= 0) return `${minutes}m`;
  return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
}

export function compareBusinessDateKey(a: string, b: string): number {
  return a.localeCompare(b);
}
