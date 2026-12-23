import { useState } from "react";
import type { Plan } from "../types";
import { fitPlanToSafety } from "../features/plan/planService";
import type { RuledOut } from "../features/plan/refit";
import { injuryName } from "../features/safety/injuryExclusions";

/** Says what in the plan the person's injuries rule out and what replaces it, and
 *  waits for their OK: nothing in a plan changes behind their back. */
export function RuledOutCard({
  plan,
  ruledOut,
  onPlanChange,
  onEditPlan,
  onChangeAnswers = onEditPlan,
}: {
  plan: Plan;
  ruledOut: RuledOut;
  onPlanChange: (plan: Plan | null) => void;
  onEditPlan?: () => void;
  /** The same, opened at the safety answers. */
  onChangeAnswers?: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const injuries = plan.safety.injuries.map(injuryName).join(", ");

  const ok = async () => {
    setBusy(true);
    try {
      onPlanChange(await fitPlanToSafety(plan, ruledOut.changes));
    } finally {
      setBusy(false);
    }
  };

  if (ruledOut.noWorkouts)
    return (
      <section className="home-card ruled-out-card" aria-label="Changes for your safety answers">
        <h2>Your plan needs to change</h2>
        <p className="muted small">
          With your safety answers the app gives you a plan without workouts, to be safe, and this plan has them. Build
          your plan again to get it. The workouts you did are kept. Not right, or over by now? Change your answers and your workouts
          come back.
        </p>
        {onEditPlan && (
          <div className="unfinished-actions">
            <button className="btn primary" onClick={onEditPlan}>
              Edit my plan
            </button>
            <button className="btn" onClick={onChangeAnswers}>
              Change my answers
            </button>
          </div>
        )}
      </section>
    );

  return (
    <section className="home-card ruled-out-card" aria-label="Changes for your injuries">
      <h2>Your plan needs a change</h2>
      <p className="muted small">
        It has movements that don't fit the injuries you told the app about ({injuries}). This is what would change:
      </p>
      <ul className="plan-summary plan-changes">
        {ruledOut.changes.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ul>
      <p className="muted small">
        {ruledOut.waiting.size > 0 && "Those workouts wait until you say OK. "}
        Everything else stays as it is.
      </p>
      <div className="unfinished-actions">
        <button className="btn primary" disabled={busy} onClick={() => void ok()}>
          {busy ? "Saving…" : "OK, change my plan"}
        </button>
        {onChangeAnswers && (
          <button className="btn" onClick={onChangeAnswers}>
            Change my injuries
          </button>
        )}
      </div>
    </section>
  );
}
