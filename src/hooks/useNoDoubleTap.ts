import { useLayoutEffect, useRef } from "react";

/** The second tap of a double tap comes within about this long of the first. */
const DOUBLE_TAP_MS = 300;

/**
 * Keeps the second tap of a double tap off the button that took the first
 * one's place. Pass what is on screen as `key`: a tap that began before `key`
 * last changed, or just after, was meant for what was there before.
 */
export function useNoDoubleTap(key: string) {
  const changedAt = useRef(0);
  useLayoutEffect(() => {
    changedAt.current = performance.now();
  }, [key]);
  useLayoutEffect(() => {
    let downAt: number | null = null;
    const down = () => void (downAt = performance.now());
    const click = (e: MouseEvent) => {
      const at = downAt ?? performance.now();
      downAt = null;
      // A keyboard's click has no detail. The tab bar is there all along.
      if (e.detail === 0 || (e.target as Element).closest("nav")) return;
      if (at >= changedAt.current + DOUBLE_TAP_MS) return;
      e.preventDefault();
      e.stopPropagation();
    };
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("click", click, true);
    return () => {
      document.removeEventListener("pointerdown", down, true);
      document.removeEventListener("click", click, true);
    };
  }, []);
}
