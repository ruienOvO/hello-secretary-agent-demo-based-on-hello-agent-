"use client";

import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
} from "react";

import { timedLogItems, type Task, type TimeLog } from "./lib/appTypes";
import {
  addBusinessDays,
  businessWeekRangeLabel,
  formatBusinessTime,
  getBusinessDateKey,
  hasBusinessTime,
  startOfBusinessWeek,
} from "./lib/dateTime";
import {
  buildTimelineSegments,
  type TimelineItem,
  type TimelineSegment,
} from "./lib/timeline";
import { DarkCard, MobileTopBar, type MobileTopBarActions } from "./DarkCard";

const DESKTOP_HOUR_HEIGHT = 28;
const MOBILE_FIT_HOUR_HEIGHT = 18;
const MIN_HOUR_HEIGHT = 14;
const MAX_HOUR_HEIGHT = 120;
const DAY_START = 0;
const DAY_END = 24;
const MIN_UNTIMED_AREA_HEIGHT = 34;
const UNTITLED_TASK_ROW_HEIGHT = 30;
const EDGE_SWIPE_THRESHOLD = 82;
const EDGE_EPSILON = 6;
const DESKTOP_AXIS_WIDTH_REM = 4;
const TOUCH_AXIS_WIDTH_REM = 3.1;

type MobileDayCount = 1 | 3 | 7;

type PinchState = {
  initialX: number;
  initialY: number;
  initialHourHeight: number;
  initialDayCount: MobileDayCount;
  focusMinute: number;
  focusViewportY: number;
  focusDayKey: string;
};

type PanState = {
  pointerId: number;
  startX: number;
  startY: number;
  startScrollLeft: number;
};

type ZoomAnchor = {
  segmentId: string;
  dateKey: string;
  minute: number;
};

export function OverviewScreen({
  weekStartKey,
  setWeekStartKey,
  tasks,
  timeLogs,
  onOpenTask,
  onOpenTimeLog,
  ...topBarActions
}: {
  weekStartKey: string;
  setWeekStartKey: (value: string) => void;
  tasks: Task[];
  timeLogs: TimeLog[];
  onOpenTask: (task: Task) => void;
  onOpenTimeLog: (log: TimeLog) => void;
} & MobileTopBarActions) {
  const todayKey = getBusinessDateKey();
  const todayWeekKey = startOfBusinessWeek(todayKey);
  const weekKeys = useMemo(
    () =>
      Array.from({ length: 7 }, (_, index) =>
        addBusinessDays(weekStartKey, index),
      ),
    [weekStartKey],
  );
  const initialMobile = typeof window !== "undefined" && window.matchMedia("(max-width: 767px)").matches;
  const initialTouchTimeline = typeof window !== "undefined" && (window.matchMedia("(pointer: coarse)").matches || navigator.maxTouchPoints > 1);
  const initialLandscapeTimeline = typeof window !== "undefined" && window.matchMedia("(orientation: landscape)").matches;
  const [isMobile, setIsMobile] = useState(initialMobile);
  const [isTouchTimeline, setIsTouchTimeline] = useState(initialTouchTimeline);
  const [isLandscapeTimeline, setIsLandscapeTimeline] = useState(initialLandscapeTimeline);
  const [hourHeight, setHourHeight] = useState(initialMobile ? MOBILE_FIT_HOUR_HEIGHT : DESKTOP_HOUR_HEIGHT);
  const [mobileDayCount, setMobileDayCount] = useState<MobileDayCount>(initialMobile && !initialLandscapeTimeline ? 3 : 7);
  const [mobileCenterKey, setMobileCenterKey] = useState(todayKey);
  const [zoomAnchor, setZoomAnchor] = useState<ZoomAnchor | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const pointersRef = useRef(new Map<number, { x: number; y: number }>());
  const pinchRef = useRef<PinchState | null>(null);
  const panRef = useRef<PanState | null>(null);
  const hourHeightRef = useRef(hourHeight);
  const mobileDayCountRef = useRef(mobileDayCount);
  const mobileCenterKeyRef = useRef(mobileCenterKey);
  const gestureEnabled = isMobile || isTouchTimeline;
  const adaptiveTimeline = gestureEnabled;
  const shouldForceWeekColumns = adaptiveTimeline && (!isMobile || isLandscapeTimeline);
  const effectiveDayCount = shouldForceWeekColumns ? 7 : mobileDayCount;

  useEffect(() => {
    hourHeightRef.current = hourHeight;
  }, [hourHeight]);

  useEffect(() => {
    mobileDayCountRef.current = mobileDayCount;
  }, [mobileDayCount]);

  useEffect(() => {
    mobileCenterKeyRef.current = mobileCenterKey;
  }, [mobileCenterKey]);

  useLayoutEffect(() => {
    const query = window.matchMedia("(max-width: 767px)");
    const sync = () => {
      const mobile = query.matches;
      const landscape = window.matchMedia("(orientation: landscape)").matches;
      setIsMobile(mobile);
      setIsLandscapeTimeline(landscape);
      setHourHeight((current) => {
        if (!mobile) return DESKTOP_HOUR_HEIGHT;
        return current === DESKTOP_HOUR_HEIGHT
          ? MOBILE_FIT_HOUR_HEIGHT
          : clamp(current, MIN_HOUR_HEIGHT, MAX_HOUR_HEIGHT);
      });
      setMobileDayCount((current) => {
        if (landscape || !mobile) return 7;
        return current === 7 ? 3 : current;
      });
    };
    sync();
    const orientationQuery = window.matchMedia("(orientation: landscape)");
    query.addEventListener("change", sync);
    orientationQuery.addEventListener("change", sync);
    window.addEventListener("resize", sync);
    return () => {
      query.removeEventListener("change", sync);
      orientationQuery.removeEventListener("change", sync);
      window.removeEventListener("resize", sync);
    };
  }, []);

  useLayoutEffect(() => {
    const syncTouch = () => {
      const coarse = window.matchMedia("(pointer: coarse)").matches;
      setIsTouchTimeline(coarse || navigator.maxTouchPoints > 1);
    };
    syncTouch();
    window.addEventListener("resize", syncTouch);
    return () => window.removeEventListener("resize", syncTouch);
  }, []);

  useEffect(() => {
    if (!adaptiveTimeline || effectiveDayCount === 7) return;
    const centerWeekStart = startOfBusinessWeek(mobileCenterKey);
    if (centerWeekStart !== weekStartKey) setWeekStartKey(centerWeekStart);
  }, [
    adaptiveTimeline,
    mobileCenterKey,
    effectiveDayCount,
    setWeekStartKey,
    weekStartKey,
  ]);

  const renderDayKeys = weekKeys;
  const timelineHeight = (DAY_END - DAY_START) * hourHeight;
  const compactTimeline = adaptiveTimeline && hourHeight < 28;
  const detailedTimeline = !adaptiveTimeline || hourHeight >= 40;
  const untimedAreaHeight = useMemo(
    () => computeUntimedAreaHeight(renderDayKeys, tasks, adaptiveTimeline),
    [adaptiveTimeline, renderDayKeys, tasks],
  );
  const axisWidthRem = adaptiveTimeline
    ? TOUCH_AXIS_WIDTH_REM
    : DESKTOP_AXIS_WIDTH_REM;
  const adaptiveDayColumnWidth =
    effectiveDayCount === 7
      ? "minmax(0, 1fr)"
      : `calc((100vw - ${axisWidthRem + 0.7}rem) / ${effectiveDayCount})`;
  const gridStyle = {
    gridTemplateColumns: adaptiveTimeline
      ? `${axisWidthRem}rem repeat(7, ${adaptiveDayColumnWidth})`
      : "4rem repeat(7, minmax(120px, 1fr))",
    minWidth: adaptiveTimeline ? "100%" : "920px",
    width: adaptiveTimeline && effectiveDayCount !== 7 ? "max-content" : "100%",
  };

  useLayoutEffect(() => {
    if (!adaptiveTimeline) return;
    const targetKey = effectiveDayCount === 7 ? weekStartKey : mobileCenterKey;
    window.requestAnimationFrame(() =>
      scrollToDay(targetKey, mobileDayCount === 7 ? "start" : "center"),
    );
  }, [adaptiveTimeline, effectiveDayCount, weekStartKey, mobileCenterKey]);

  function scrollToDay(dayKey: string, align: "start" | "center" = "center") {
    const container = scrollRef.current;
    if (!container) return;
    if (align === "start") {
      container.scrollLeft = 0;
      return;
    }
    const target = container.querySelector<HTMLElement>(
      `[data-day-key="${dayKey}"]`,
    );
    if (!target) return;
    container.scrollLeft = Math.max(
      0,
      target.offsetLeft - (container.clientWidth - target.offsetWidth) / 2,
    );
  }

  function dayKeyAtClientX(clientX: number): string {
    const container = scrollRef.current;
    if (!container) return mobileCenterKeyRef.current;
    const x =
      clientX - container.getBoundingClientRect().left + container.scrollLeft;
    const dayCells = Array.from(
      container.querySelectorAll<HTMLElement>("[data-day-key]"),
    );
    let bestKey = mobileCenterKeyRef.current;
    let bestDistance = Number.POSITIVE_INFINITY;
    for (const cell of dayCells) {
      const center = cell.offsetLeft + cell.offsetWidth / 2;
      const distance = Math.abs(center - x);
      if (distance < bestDistance) {
        bestDistance = distance;
        bestKey = cell.dataset.dayKey || bestKey;
      }
    }
    return bestKey;
  }

  function setMobileRange(
    nextCount: MobileDayCount,
    focusDayKey = mobileCenterKeyRef.current,
  ) {
    const previousCount = mobileDayCountRef.current;
    if (nextCount === previousCount) return;
    const center =
      startOfBusinessWeek(focusDayKey) === weekStartKey
        ? focusDayKey
        : previousCount === 7
          ? addBusinessDays(weekStartKey, 3)
          : mobileCenterKeyRef.current;
    mobileDayCountRef.current = nextCount;
    setMobileDayCount(nextCount);
    setMobileCenterKey(center);
    setWeekStartKey(startOfBusinessWeek(center));
  }

  function rememberPointer(event: ReactPointerEvent<HTMLDivElement>) {
    if (!gestureEnabled || event.pointerType === "mouse") return;
    pointersRef.current.set(event.pointerId, {
      x: event.clientX,
      y: event.clientY,
    });
    if (pointersRef.current.size === 1) {
      panRef.current = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        startScrollLeft: scrollRef.current?.scrollLeft || 0,
      };
    }
    if (pointersRef.current.size === 2) {
      event.currentTarget.setPointerCapture?.(event.pointerId);
      panRef.current = null;
      const points = [...pointersRef.current.values()];
      const dx = Math.abs(points[0].x - points[1].x);
      const dy = Math.abs(points[0].y - points[1].y);
      const rect = scrollRef.current?.getBoundingClientRect();
      const focusViewportY = rect
        ? (points[0].y + points[1].y) / 2 - rect.top
        : 0;
      const focusViewportX = (points[0].x + points[1].x) / 2;
      const focusMinute =
        (((scrollRef.current?.scrollTop || 0) + Math.max(0, focusViewportY)) /
          Math.max(1, hourHeightRef.current)) *
        60;
      pinchRef.current = {
        initialX: Math.max(1, dx),
        initialY: Math.max(1, dy),
        initialHourHeight: hourHeightRef.current,
        initialDayCount: mobileDayCountRef.current,
        focusMinute: clamp(focusMinute, 0, 24 * 60),
        focusViewportY,
        focusDayKey: dayKeyAtClientX(focusViewportX),
      };
    }
  }

  function movePointer(event: ReactPointerEvent<HTMLDivElement>) {
    if (!gestureEnabled || !pointersRef.current.has(event.pointerId)) return;
    pointersRef.current.set(event.pointerId, {
      x: event.clientX,
      y: event.clientY,
    });
    const pinch = pinchRef.current;
    if (!pinch || pointersRef.current.size < 2) return;
    const points = [...pointersRef.current.values()];
    const currentX = Math.max(1, Math.abs(points[0].x - points[1].x));
    const currentY = Math.max(1, Math.abs(points[0].y - points[1].y));
    const xRatio = currentX / pinch.initialX;
    const yRatio = currentY / pinch.initialY;
    const xChange = Math.abs(xRatio - 1);
    const yChange = Math.abs(yRatio - 1);

    if (yChange >= xChange * 1.15 && pinch.initialY > 24) {
      const softenedRatio = 1 + (yRatio - 1) * 0.72;
      const nextHeight = clamp(
        pinch.initialHourHeight * softenedRatio,
        MIN_HOUR_HEIGHT,
        MAX_HOUR_HEIGHT,
      );
      hourHeightRef.current = nextHeight;
      setHourHeight(nextHeight);
      window.requestAnimationFrame(() => {
        if (!scrollRef.current) return;
        scrollRef.current.scrollTop = Math.max(
          0,
          (pinch.focusMinute / 60) * nextHeight - pinch.focusViewportY,
        );
      });
      return;
    }

    if (xChange > yChange * 1.45 && xChange > 0.24 && pinch.initialX > 42) {
      setMobileRange(
        dayCountForPinch(pinch.initialDayCount, xRatio),
        pinch.focusDayKey,
      );
    }
  }

  function forgetPointer(event: ReactPointerEvent<HTMLDivElement>) {
    const pan = panRef.current;
    const hadPinch = Boolean(pinchRef.current);
    pointersRef.current.delete(event.pointerId);
    if (!hadPinch && pan?.pointerId === event.pointerId && gestureEnabled) {
      const dx = event.clientX - pan.startX;
      const dy = event.clientY - pan.startY;
      if (
        Math.abs(dx) >= EDGE_SWIPE_THRESHOLD &&
        Math.abs(dx) > Math.abs(dy) * 1.35 &&
        isWeekEdgeSwipe(dx < 0 ? 1 : -1, pan.startScrollLeft)
      ) {
        navigateWeekFromEdge(dx < 0 ? 1 : -1);
      }
    }
    if (pointersRef.current.size < 2) pinchRef.current = null;
    if (pointersRef.current.size === 0) panRef.current = null;
  }

  function isWeekEdgeSwipe(direction: 1 | -1, startScrollLeft: number) {
    const container = scrollRef.current;
    if (!container) return mobileDayCountRef.current === 7;
    if (mobileDayCountRef.current === 7) return true;
    const maxScroll = Math.max(
      0,
      container.scrollWidth - container.clientWidth,
    );
    const current = container.scrollLeft;
    if (direction < 0)
      return Math.min(startScrollLeft, current) <= EDGE_EPSILON;
    return Math.max(startScrollLeft, current) >= maxScroll - EDGE_EPSILON;
  }

  function navigateWeekFromEdge(direction: 1 | -1) {
    const nextWeek = addBusinessDays(weekStartKey, direction * 7);
    setWeekStartKey(nextWeek);
    const nextCenter =
      mobileDayCountRef.current === 7
        ? addBusinessDays(nextWeek, 3)
        : direction > 0
          ? addBusinessDays(nextWeek, mobileDayCountRef.current === 3 ? 1 : 0)
          : addBusinessDays(nextWeek, mobileDayCountRef.current === 3 ? 5 : 6);
    setMobileCenterKey(nextCenter);
  }

  function handleWheel(event: ReactWheelEvent<HTMLDivElement>) {
    if (!zoomAnchor) return;
    event.preventDefault();
    const container = scrollRef.current;
    const ratio = Math.exp(-event.deltaY * 0.0016);
    const nextHeight = clamp(
      hourHeightRef.current * ratio,
      MIN_HOUR_HEIGHT,
      MAX_HOUR_HEIGHT,
    );
    if (Math.abs(nextHeight - hourHeightRef.current) < 0.1) return;
    hourHeightRef.current = nextHeight;
    setHourHeight(nextHeight);
    window.requestAnimationFrame(() => {
      if (!container) return;
      container.scrollTop = Math.max(
        0,
        (zoomAnchor.minute / 60) * nextHeight - container.clientHeight / 2,
      );
    });
  }

  function toggleZoomAnchor(segment: TimelineSegment) {
    const nextAnchor = {
      segmentId: segment.segmentId,
      dateKey: segment.dateKey,
      minute: (segment.startMinute + segment.endMinute) / 2,
    };
    setZoomAnchor((current) =>
      current?.segmentId === segment.segmentId ? null : nextAnchor,
    );
  }

  function navigateWeekByButton(direction: 1 | -1) {
    const nextWeek = addBusinessDays(weekStartKey, direction * 7);
    setMobileDayCount(7);
    mobileDayCountRef.current = 7;
    setWeekStartKey(nextWeek);
    setMobileCenterKey(addBusinessDays(nextWeek, 3));
  }

  return (
    <div className="md:mt-6">
      <div className="mobile-sticky-chrome md:static md:bg-transparent md:p-0 md:shadow-none">
        <MobileTopBar title="总览" {...topBarActions} />
        <section className="mobile-period-card mt-2 rounded-2xl bg-white/[0.045] p-1.5 shadow-[0_14px_38px_rgba(0,0,0,0.16)] md:mt-4 md:p-2">
          <div className="flex items-center justify-between gap-2 md:gap-3">
            <button
              type="button"
              className="app-icon-button grid h-8 w-8 place-items-center rounded-xl bg-white/5 text-base md:h-9 md:w-9"
              onClick={() => navigateWeekByButton(-1)}
              aria-label="上一周"
            >
              &lt;
            </button>
            <button
              type="button"
              className="min-w-0 flex-1 rounded-xl bg-white/[0.035] px-3 py-1.5 text-center md:py-2"
              onClick={() => {
                setWeekStartKey(todayWeekKey);
                setMobileCenterKey(todayKey);
              }}
            >
              <p className="text-sm font-semibold leading-tight text-white md:text-base">
                {businessWeekRangeLabel(weekStartKey)}
              </p>
            </button>
            <button
              type="button"
              className="app-icon-button grid h-8 w-8 place-items-center rounded-xl bg-white/5 text-base md:h-9 md:w-9"
              onClick={() => navigateWeekByButton(1)}
              aria-label="下一周"
            >
              &gt;
            </button>
          </div>
        </section>
      </div>

      <DarkCard className="timeline-card mt-2 overflow-hidden p-0 md:mt-4">
        <div
          ref={scrollRef}
          className="max-h-[76vh] overflow-auto overscroll-contain md:max-h-[82vh]"
          style={{ touchAction: gestureEnabled ? "pan-x pan-y" : undefined }}
          onPointerDown={rememberPointer}
          onPointerMove={movePointer}
          onPointerCancel={forgetPointer}
          onPointerUp={forgetPointer}
          onWheel={handleWheel}
        >
          <div className="grid" style={gridStyle}>
            <div className="timeline-sticky-surface sticky left-0 top-0 z-40 grid place-items-center border-b border-r border-white/10 px-1 py-1 text-center text-[9px] leading-tight text-slate-500 md:text-[10px]">
              {monthLabel(renderDayKeys[0] || weekStartKey)}
            </div>
            {renderDayKeys.map((key) => (
              <div
                key={key}
                data-day-key={key}
                className={`timeline-sticky-surface sticky top-0 z-30 border-b border-r border-white/10 px-1 py-1.5 text-center md:px-2 md:py-2 ${key === todayKey ? "text-orange-300" : "text-slate-200"}`}
              >
                <p className="text-[10px] leading-none text-slate-500 md:text-xs">
                  {weekdayOne(key)}
                </p>
                <p className="mt-0.5 text-sm font-semibold leading-none md:text-base">
                  {Number(key.slice(8, 10))}
                </p>
              </div>
            ))}
            <TimeAxis
              hourHeight={hourHeight}
              timelineHeight={timelineHeight}
              compact={compactTimeline}
              untimedAreaHeight={untimedAreaHeight}
            />
            {renderDayKeys.map((key) => (
              <DayColumn
                key={key}
                dayKey={key}
                tasks={tasks}
                logs={timeLogs}
                hourHeight={hourHeight}
                timelineHeight={timelineHeight}
                compact={compactTimeline}
                detailed={detailedTimeline}
                onOpenTask={onOpenTask}
                onOpenTimeLog={onOpenTimeLog}
                untimedAreaHeight={untimedAreaHeight}
                selectedSegmentId={zoomAnchor?.segmentId || null}
                onToggleZoomAnchor={toggleZoomAnchor}
              />
            ))}
          </div>
        </div>
      </DarkCard>
    </div>
  );
}

function TimeAxis({
  hourHeight,
  timelineHeight,
  compact,
  untimedAreaHeight,
}: {
  hourHeight: number;
  timelineHeight: number;
  compact: boolean;
  untimedAreaHeight: number;
}) {
  const labelStep = compact ? 3 : hourHeight < 34 ? 2 : 1;
  return (
    <div
      className="timeline-sticky-surface sticky left-0 z-20 border-r border-white/10"
      style={{ height: `${timelineHeight + untimedAreaHeight}px` }}
    >
      <div className="relative" style={{ height: `${timelineHeight}px` }}>
        {Array.from({ length: DAY_END - DAY_START + 1 }, (_, index) => {
          const hour = DAY_START + index;
          if (hour % labelStep !== 0 && hour !== DAY_END) return null;
          const top =
            hour === DAY_START
              ? 2
              : hour === DAY_END
                ? timelineHeight - 14
                : index * hourHeight - 6;
          return (
            <div
              key={hour}
              className="absolute right-1 text-[9px] text-slate-500 md:right-2 md:text-[11px]"
              style={{ top: `${top}px` }}
            >
              {String(hour).padStart(2, "0")}:00
            </div>
          );
        })}
      </div>
      <div
        className="grid place-items-center border-t border-white/10 px-1 text-center text-[9px] leading-tight text-slate-500 md:text-[10px]"
        style={{ height: `${untimedAreaHeight}px` }}
      >
        待办
      </div>
    </div>
  );
}

function DayColumn({
  dayKey,
  tasks,
  logs,
  hourHeight,
  timelineHeight,
  compact,
  detailed,
  onOpenTask,
  onOpenTimeLog,
  untimedAreaHeight,
  selectedSegmentId,
  onToggleZoomAnchor,
}: {
  dayKey: string;
  tasks: Task[];
  logs: TimeLog[];
  hourHeight: number;
  timelineHeight: number;
  compact: boolean;
  detailed: boolean;
  onOpenTask: (task: Task) => void;
  onOpenTimeLog: (log: TimeLog) => void;
  untimedAreaHeight: number;
  selectedSegmentId: string | null;
  onToggleZoomAnchor: (segment: TimelineSegment) => void;
}) {
  const segments = segmentsForDay({ dayKey, tasks, logs });
  const untimed = untimedTasksForDay(tasks, dayKey);
  const today = dayKey === getBusinessDateKey();
  const nowLine = today ? minuteOfDay(new Date()) : null;
  return (
    <div
      className={`timeline-day-surface border-r border-white/10 ${today ? "timeline-today-surface" : ""}`}
      style={{ height: `${timelineHeight + untimedAreaHeight}px` }}
    >
      <div className="relative" style={{ height: `${timelineHeight}px` }}>
        {Array.from({ length: DAY_END - DAY_START }, (_, index) => (
          <div
            key={index}
            className="absolute inset-x-0 border-t border-white/[0.05]"
            style={{ top: `${index * hourHeight}px` }}
          />
        ))}
        {segments.map((segment) => {
          const segmentHeight = Math.max(
            compact ? 8 : 10,
            ((segment.endMinute - segment.startMinute) / 60) * hourHeight,
          );
          const canShowLabel =
            segment.showLabel && segmentHeight >= (compact ? 12 : 16);
          return (
            <button
              key={segment.segmentId}
              type="button"
              title={`${segment.title} ${formatBusinessTime(segment.segmentStart.toISOString())}-${segment.endMinute === 24 * 60 ? "24:00" : formatBusinessTime(segment.segmentEnd.toISOString())}`}
              className={`timeline-segment absolute overflow-hidden rounded-md border px-1 py-0.5 text-left text-[9px] leading-tight shadow-lg transition hover:brightness-110 md:rounded-lg md:px-2 md:py-1 md:text-[11px] ${selectedSegmentId === segment.segmentId ? "ring-2 ring-orange-300 ring-offset-1 ring-offset-[#0f0f0f]" : ""}`}
              style={{
                top: `${(segment.startMinute / 60) * hourHeight}px`,
                height: `${segmentHeight}px`,
                left: `calc(${(segment.laneIndex / segment.laneCount) * 100}% + 2px)`,
                width: `calc(${100 / segment.laneCount}% - 4px)`,
                "--timeline-segment-color": segment.color || "#38bdf8",
              } as CSSProperties}
              onClick={() =>
                segment.type === "task" && isTask(segment.payload)
                  ? onOpenTask(segment.payload)
                  : isTimeLog(segment.payload)
                    ? onOpenTimeLog(segment.payload)
                    : undefined
              }
              onContextMenu={(event) => {
                event.preventDefault();
                onToggleZoomAnchor(segment);
              }}
            >
              {canShowLabel && (
                <>
                  <p className="break-words font-semibold leading-[1.08] whitespace-normal">
                    {segment.title}
                  </p>
                  {detailed && (
                    <p className="mt-0.5 break-words leading-[1.08] opacity-80 whitespace-normal">
                      {subtitleForSegment(segment)}
                    </p>
                  )}
                </>
              )}
            </button>
          );
        })}
        {nowLine !== null && (
          <div
            className="absolute inset-x-0 z-20 border-t border-red-400"
            style={{ top: `${(nowLine / 60) * hourHeight}px` }}
          >
            <span className="absolute -top-2 left-1 rounded bg-red-400 px-1 text-[9px] text-black md:text-[10px]">
              现在
            </span>
          </div>
        )}
      </div>
      <div
        className="grid content-start gap-1 overflow-hidden border-t border-white/10 p-1"
        style={{ height: `${untimedAreaHeight}px` }}
      >
        {untimed.length === 0 ? (
          <span className="text-[10px] text-slate-600">—</span>
        ) : (
          untimed.map((task) => (
            <button
              key={task.id}
              type="button"
              className="rounded-md bg-white/10 px-1.5 py-0.5 text-left text-[10px] leading-tight text-slate-200 break-words md:text-[11px]"
              onClick={() => onOpenTask(task)}
            >
              {task.title}
            </button>
          ))
        )}
      </div>
    </div>
  );
}

function computeUntimedAreaHeight(
  dayKeys: string[],
  tasks: Task[],
  isMobile: boolean,
) {
  const maxCount = Math.max(
    0,
    ...dayKeys.map((key) => untimedTasksForDay(tasks, key).length),
  );
  if (maxCount === 0) return MIN_UNTIMED_AREA_HEIGHT;
  const padding = isMobile ? 10 : 14;
  const gaps = Math.max(0, maxCount - 1) * 4;
  return Math.max(
    MIN_UNTIMED_AREA_HEIGHT,
    padding + maxCount * UNTITLED_TASK_ROW_HEIGHT + gaps,
  );
}

function segmentsForDay({
  dayKey,
  tasks,
  logs,
}: {
  dayKey: string;
  tasks: Task[];
  logs: TimeLog[];
}): TimelineSegment[] {
  const todayKey = getBusinessDateKey();
  const now = new Date();
  const nowMs = now.getTime();
  const showTasks = dayKey >= todayKey;
  const logItems = timedLogItems(logs.filter((log) => log.date === dayKey));
  const taskItems: TimelineItem[] = showTasks
    ? tasks
        .filter(
          (task) =>
            task.status !== "done" &&
            task.due_at &&
            getBusinessDateKey(task.due_at) === dayKey &&
            hasBusinessTime(task.due_at),
        )
        .filter(
          (task) =>
            dayKey > todayKey || new Date(task.due_at || "").getTime() >= nowMs,
        )
        .map((task) => ({
          id: `task-${task.id}`,
          type: "task" as const,
          title: task.title,
          start: task.due_at || "",
          end: addMinutesIso(task.due_at || "", 45),
          color: "#22c55e",
          payload: task,
        }))
    : [];
  return buildTimelineSegments([...logItems, ...taskItems], dayKey);
}

function untimedTasksForDay(tasks: Task[], dayKey: string) {
  const todayKey = getBusinessDateKey();
  return tasks
    .filter((task) => {
      if (task.status === "done") return false;
      if (!task.due_at) return dayKey === todayKey;
      return (
        getBusinessDateKey(task.due_at) === dayKey &&
        !hasBusinessTime(task.due_at)
      );
    })
    .sort((a, b) => a.title.localeCompare(b.title, "zh-CN"));
}

function dayCountForPinch(
  initial: MobileDayCount,
  ratio: number,
): MobileDayCount {
  if (initial === 1) {
    if (ratio < 0.42) return 7;
    if (ratio < 0.68) return 3;
    return 1;
  }
  if (initial === 3) {
    if (ratio < 0.62) return 7;
    if (ratio > 1.55) return 1;
    return 3;
  }
  if (ratio > 1.85) return 1;
  if (ratio > 1.28) return 3;
  return 7;
}

function addMinutesIso(value: string, minutes: number): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Date(date.getTime() + minutes * 60000).toISOString();
}

function subtitleForSegment(segment: TimelineSegment): string {
  if (segment.type === "task" && isTask(segment.payload)) {
    return formatBusinessTime(segment.start);
  }
  if (segment.type === "time_log" && isTimeLog(segment.payload)) {
    const end = segment.endMinute === 24 * 60 ? "24:00" : formatBusinessTime(segment.segmentEnd.toISOString());
    return `${formatBusinessTime(segment.segmentStart.toISOString())}-${end}`;
  }
  return "";
}

function isTask(value: unknown): value is Task {
  return (
    typeof value === "object" &&
    value !== null &&
    "status" in value &&
    "due_at" in value
  );
}

function isTimeLog(value: unknown): value is TimeLog {
  return (
    typeof value === "object" &&
    value !== null &&
    "start_at" in value &&
    "title" in value
  );
}

function minuteOfDay(date: Date): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Shanghai",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const hour = Number(parts.find((part) => part.type === "hour")?.value || 0);
  const minute = Number(
    parts.find((part) => part.type === "minute")?.value || 0,
  );
  return hour * 60 + minute;
}

function monthLabel(dayKey: string) {
  const date = new Date(`${dayKey}T12:00:00+08:00`);
  const parts = new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "numeric",
  }).formatToParts(date);
  const year =
    parts.find((part) => part.type === "year")?.value || dayKey.slice(0, 4);
  const month =
    parts.find((part) => part.type === "month")?.value ||
    String(Number(dayKey.slice(5, 7)));
  return `${year}\n${month}月`;
}

function weekdayOne(dayKey: string) {
  const date = new Date(`${dayKey}T12:00:00+08:00`);
  const index = date.getUTCDay();
  return ["日", "一", "二", "三", "四", "五", "六"][index] || "";
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
