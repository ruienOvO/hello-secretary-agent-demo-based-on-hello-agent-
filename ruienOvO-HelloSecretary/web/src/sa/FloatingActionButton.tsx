"use client";

import { useRef } from "react";

export function FloatingActionButton({
  onClick,
  onLongPress,
  label,
}: {
  onClick: () => void;
  onLongPress?: () => void;
  label: string;
}) {
  const longPressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressed = useRef(false);

  function clearTimer() {
    if (longPressTimer.current) clearTimeout(longPressTimer.current);
    longPressTimer.current = null;
  }

  return (
    <button
      className="fixed bottom-20 right-4 z-30 grid h-14 w-14 place-items-center rounded-full bg-orange-500 text-3xl font-light text-black shadow-2xl shadow-orange-500/30 transition hover:scale-[1.03] active:scale-95 md:bottom-8 md:right-8 md:h-16 md:w-16 md:text-4xl"
      onPointerDown={() => {
        longPressed.current = false;
        if (!onLongPress) return;
        clearTimer();
        longPressTimer.current = setTimeout(() => {
          longPressed.current = true;
          onLongPress();
        }, 1000);
      }}
      onPointerUp={() => clearTimer()}
      onPointerCancel={() => clearTimer()}
      onPointerLeave={() => clearTimer()}
      onClick={(event) => {
        if (longPressed.current) {
          event.preventDefault();
          longPressed.current = false;
          return;
        }
        onClick();
      }}
      aria-label={label}
      title={onLongPress ? `${label}；长按可手动记录` : label}
    >
      +
    </button>
  );
}
