import { useEffect, useState } from "react";
import type { Profile } from "../types";
import { startedAgo, whatIsDone, type Unfinished } from "../features/unfinished";

/** Offers a workout or run that was started and not finished. */
export function UnfinishedCard({
  unfinished,
  live,
  onHold,
  units,
  onResume,
  onDiscard,
}: {
  unfinished: Unfinished;
  /** Still going behind the tabs: a run being recorded, a stopwatch counting. */
  live: boolean;
  /** Their safety answers rule it out by now. It still opens, or what they did could not be saved. */
  onHold: boolean;
  units: Profile["units"];
  onResume: () => void;
  onDiscard: () => void;
}) {
  const { run, stage, startedAt } = unfinished;
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);
  const over = stage.screen === "summary" || stage.screen === "burn";
  const done = live ? null : whatIsDone(stage, units);
  return (
    <section className="home-card unfinished-card" aria-label="Unfinished workout">
      <div className="muted small">{over ? "Finished, not saved" : live ? "Still going" : "Not finished"}</div>
      <h2>{run.workout.name}</h2>
      <p className="muted small">
        Started {startedAgo(startedAt, Math.max(now, startedAt))}
        {done && `, ${done} done`}
      </p>
      {onHold && !over && (
        <p className="small">This does not fit your safety answers any more. Open it only to save what you did.</p>
      )}
      <div className="unfinished-actions">
        <button className="btn primary" onClick={onResume}>
          Resume
        </button>
        <button className="btn" onClick={onDiscard}>
          Discard
        </button>
      </div>
    </section>
  );
}
