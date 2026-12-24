/**
 * Safety layer 1 — the intake gate.
 *
 * A short questionnaire at wizard step 2 can force the plan into `logging_only`
 * mode, which hides (not disables) the workout surface. Three conditions trip
 * the gate: under-18, pregnant/postpartum, or a cardiac flag. This module is
 * pure so the wizard (P2) and the home screen (P3) share one source of truth
 * for "may this user see workouts?".
 */

import type { GoalDirection, Plan, PlanMode, SafetyIntake } from "../../types";
import { bmi } from "../goals";

/**
 * True when the intake forces logging-only. Under-18, pregnancy, and cardiac
 * advisories are all hard gates — we do not prescribe exercise in any of them.
 */
export function requiresLoggingOnly(intake: SafetyIntake): boolean {
  return intake.ageBand === "under_18" || intake.pregnant || intake.cardiacFlag;
}

/**
 * Collapse a requested mode down to what's actually safe for this intake. Any
 * gated intake becomes `logging_only`; otherwise the requested mode passes
 * through untouched. Call this at plan creation so a stored Plan.mode is always
 * already-safe and downstream code never re-checks.
 */
export function resolveSafeMode(requested: PlanMode, intake: SafetyIntake): PlanMode {
  return requiresLoggingOnly(intake) ? "logging_only" : requested;
}

/**
 * Whether the workouts should be hidden for this plan: it is for logging only, or
 * its safety answers say so and it was not built again since. Hidden, per the
 * design — never a disabled, teasing control.
 */
export function workoutSurfaceHidden(plan: Plan): boolean {
  return plan.mode === "logging_only" || (plan.safety != null && requiresLoggingOnly(plan.safety));
}

/** Below this BMI an adult is underweight. This BMI itself is not. */
const LOWEST_HEALTHY_BMI = 18.5;

/** The one line said about it (ConjureOS bug hunt D11, SW1). */
export const LOW_WEIGHT_LINE =
  "That weight is below the healthy range for your height. Talk to a doctor or dietitian first.";

/** Said when the safety answers leave no room for a goal to lose weight. */
export const GATED_LOSS_LINE =
  "With the safety answers in your plan, no goal to lose weight is set here. Talk to a doctor or dietitian first.";

/** Whether a weight is below the healthy range for a height, by the BMI as the
 *  app shows it: nobody is told that 18.5 is too low. False while either is
 *  unknown. */
export function belowHealthyWeight(weightKg: number | undefined, heightCm: number | undefined): boolean {
  if (weightKg == null || heightCm == null || heightCm <= 0) return false;
  return bmi({ heightCm, weightKg }) < LOWEST_HEALTHY_BMI;
}

/** What the weight gate looks at. */
export interface WeightAim {
  direction: GoalDirection;
  heightCm?: number;
  weightKg?: number;
  goalWeightKg?: number;
}

/**
 * True when the aim is to lose weight and the weight now, or the goal, is below
 * the healthy range. Gaining from there, or staying, is not gated. The same rule
 * as in Conjure Health.
 */
export function rulesOutWeightLoss({ direction, heightCm, weightKg, goalWeightKg }: WeightAim): boolean {
  return direction === "lose" && (belowHealthyWeight(weightKg, heightCm) || belowHealthyWeight(goalWeightKg, heightCm));
}

/** Their plan says they are pregnant, or still asks whether they are. */
export const saysPregnant = (plan: Pick<Plan, "safety" | "safetyOpen"> | null | undefined): boolean =>
  Boolean(plan?.safety?.pregnant || plan?.safetyOpen?.pregnant);
