import { useEffect, useRef } from "react";

const EVERY_MS = 10_000;

/** Call `save` now, whenever `when` changes, every few seconds, and as the app
 *  is left. Not while `when` is null, and only the once while `still`: nothing
 *  changes here, and another tab may have gone on from the copy. */
export function useKeepCopy(when: string | null, save: () => void, still = false): void {
  const latest = useRef(save);
  latest.current = save;
  useEffect(() => {
    if (when == null) return;
    const run = () => latest.current();
    run();
    if (still) return;
    const id = window.setInterval(run, EVERY_MS);
    document.addEventListener("visibilitychange", run);
    window.addEventListener("pagehide", run);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", run);
      window.removeEventListener("pagehide", run);
    };
  }, [when, still]);
}
