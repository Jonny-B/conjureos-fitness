import { useEffect, useState } from "react";
import type { Plan } from "../types";
import { applyCheckinChange } from "../features/coach/coach";
import { keepTold } from "../features/plan/droppedAnswers";
import type { CoachAnswer, CoachOutcome } from "../features/coach/model";
import { alsoTold, notInPlan, toldSafety, type ToldSafety } from "../features/safety/toldSafety";
import { NotInPlan } from "./NotInPlan";

/**
 * The coach's answer to a check-in. When the answers call for a small change
 * to the workouts it is shown here with Apply and Leave it, as the Coach tab
 * asks: nothing changes until the person says so.
 */
export function CheckinReply({
  outcome,
  answers,
  plan,
  onEditPlan,
  onPlanChange,
  onDone,
}: {
  outcome: CoachOutcome;
  /** What they wrote, and the plan it was written beside. */
  answers: CoachAnswer[];
  plan: Plan | null;
  onEditPlan?: () => void;
  onPlanChange: (plan: Plan) => void;
  onDone: () => void;
}) {
  const { change } = outcome;
  const [busy, setBusy] = useState(false);
  /** What became of the change, once the person chose. */
  const [result, setResult] = useState<{ text: string; changed: boolean } | null>(null);
  const asking = change != null && result == null;
  const told = notInPlan(
    answers.reduce<ToldSafety | null>((all, a) => alsoTold(all, a.scale == null ? toldSafety(a.value, a.question) : null), null),
    plan,
  );

  // This screen goes at Done: the Plan tab goes on asking.
  useEffect(() => {
    void keepTold(plan, told).then((next) => next && onPlanChange(next));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, for what was written
  }, []);

  const apply = async () => {
    if (!change || busy) return;
    setBusy(true);
    const { plan, message } = await applyCheckinChange(change);
    if (plan) onPlanChange(plan);
    setResult({ text: message, changed: plan != null });
    setBusy(false);
  };

  return (
    <>
      <div className="coach-reply-card">
        {!outcome.fromApp && <div className="coach-reply-tag">Your coach</div>}
        <p role={outcome.fromApp ? "alert" : undefined}>{outcome.reply}</p>
        {result && (
          <div className={`coach-plan-note${result.changed ? "" : " unchanged"}`} role="status">
            {result.text}
          </div>
        )}
      </div>
      {told && <NotInPlan left={told} plan={plan} onEditPlan={onEditPlan} />}
      {asking && (
        <div className="coach-proposal">
          <p className="coach-proposal-why muted small">{change.summary}</p>
          <ul className="plan-summary plan-changes">
            {change.lines.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          <p className="coach-proposal-q">Want me to apply this change to your workouts?</p>
          <div className="coach-proposal-actions">
            <button
              type="button"
              className="link-btn"
              disabled={busy}
              onClick={() => setResult({ text: "Your workouts stay as they are.", changed: false })}
            >
              Leave it
            </button>
            <button type="button" className="btn primary" disabled={busy} onClick={() => void apply()}>
              {busy ? "Applying…" : "Apply"}
            </button>
          </div>
        </div>
      )}
      {!asking && (
        <div className="wizard-nav">
          <button type="button" className="btn primary block" onClick={onDone}>
            Done
          </button>
        </div>
      )}
    </>
  );
}
