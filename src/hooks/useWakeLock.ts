import { useEffect } from "react";

/**
 * Ask for the screen to stay on while `active`. The system drops the lock when
 * the app is hidden, so it is asked for again on return. Where it is not
 * offered or not allowed, nothing happens.
 */
export function useWakeLock(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    const wakeLock = (navigator as { wakeLock?: WakeLock }).wakeLock;
    if (!wakeLock) return;
    let wanted = true;
    let lock: WakeLockSentinel | null = null;
    const ask = () => {
      if (document.visibilityState !== "visible" || (lock && !lock.released)) return;
      wakeLock
        .request("screen")
        .then((l) => {
          if (wanted) lock = l;
          else void l.release();
        })
        .catch(() => {});
    };
    ask();
    document.addEventListener("visibilitychange", ask);
    return () => {
      wanted = false;
      document.removeEventListener("visibilitychange", ask);
      void lock?.release();
    };
  }, [active]);
}
