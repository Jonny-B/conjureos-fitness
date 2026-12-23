import type { Plan } from "../types";
import { injuryName } from "../features/safety/injuryExclusions";
import type { ToldSafety } from "../features/safety/toldSafety";

const list = (parts: string[]): string =>
  parts.length > 1 ? `${parts.slice(0, -1).join(", ")} or ${parts[parts.length - 1]}` : parts[0]!;

/** What was told, as the "if" it still is: the app read words, not a person. */
export function toldAsIf(left: ToldSafety): string {
  return list([
    ...(left.pregnant ? ["you are pregnant or had a baby recently"] : []),
    ...(left.cardiacFlag ? ["you have a heart condition or a doctor told you to be careful with exercise"] : []),
    ...(left.injuries.length
      ? [`you have to work around your ${left.injuries.map((id) => injuryName(id).replace(" / ", " or ")).join(" and your ")}`]
      : []),
    ...(left.hurt ? ["you are hurt"] : []),
  ]);
}

/**
 * Under something the person wrote that their plan's safety answers do not have
 * (safety/toldSafety.ts). It asks: only they can say it is about them, and only
 * Edit plan changes the plan.
 */
export function NotInPlan({
  left,
  plan,
  onEditPlan,
  onDismiss,
}: {
  left: ToldSafety;
  plan: Plan | null;
  /** Edit plan, or a new one when there is none. */
  onEditPlan?: () => void;
  onDismiss?: () => void;
}) {
  return (
    <div className="notice not-in-plan" role="status">
      <strong>{plan ? "Your plan does not know this yet" : "The app does not know this yet"}</strong>
      <p>
        {plan
          ? `If ${toldAsIf(left)}, add it in Edit plan. Telling the coach does not change your plan: until you add it, your workouts stay as they are.`
          : `If ${toldAsIf(left)}, say so when you build your plan. The app gives you workouts by those answers, not by what you tell the coach.`}
      </p>
      <div className="not-in-plan-actions">
        {onEditPlan && (
          <button type="button" className="btn" onClick={onEditPlan}>
            {plan ? "Edit plan" : "Build a plan"}
          </button>
        )}
        {onDismiss && (
          <button type="button" className="link-btn" onClick={onDismiss}>
            Not needed
          </button>
        )}
      </div>
    </div>
  );
}
