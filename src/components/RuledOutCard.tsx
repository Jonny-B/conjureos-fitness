import { useState } from "react";
import type { Plan } from "../types";
import { fitPlanToSafety } from "../features/plan/planService";
import type { RuledOut } from "../features/plan/refit";
import { INJURY_REGIONS } from "../features/safety/injuryExclusions";

/** Says what in the plan the person's injuries rule out and what replaces it, and
 *  waits for their OK: nothing in a plan changes behind their back. */
export function RuledOutCard({
  plan,
  ruledOut,
  onPlanChange,
  onEditPlan,
}: {
  plan: Plan;
  ruledOut: RuledOut;
  onPlanChange: (plan: Plan | null) => void;
  /** Where injuries are changed. */
  onEditPlan?: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const injuries = plan.safety.injuries
    .map((id) => INJURY_REGIONS.find((r) => r.id === id)?.label.toLowerCase() ?? id)
    .join(", ");

  const ok = async () => {
    setBusy(true);
    try {
      onPlanChange(await fitPlanToSafety(plan, ruledOut.changes));
    } finally {
      setBusy(false);
    }
  };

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
        {onEditPlan && (
          <button className="btn" onClick={onEditPlan}>
            Change my injuries
          </button>
        )}
      </div>
    </section>
  );
}
