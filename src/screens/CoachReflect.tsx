import { useEffect, useState } from "react";
import type { Plan, WorkoutSession } from "../types";
import { getRepository } from "../data/repository";
import { buildCoachContext } from "../features/coach/context";
import { evaluateCheckin } from "../features/coach/coach";
import { workoutQuestions } from "../features/coach/questions";
import { fasterWins } from "../features/plan/program";
import type { CoachAnswer, CoachContext, CoachOutcome, CoachQuestion } from "../features/coach/model";
import { CheckinReply } from "../components/CheckinReply";
import { saysPregnant } from "../features/safety/intakeGate";
import { CoachCheckinForm } from "../components/CoachCheckinForm";

/**
 * Post-workout "how did it go?" — shown right after a session is saved. The
 * coach picks 3–4 questions from the session's recorded stats; the answers
 * feed its memory and can lead to a small plan tweak, offered first. Fully
 * skippable, and any failure path just returns to the workouts list.
 */
export function CoachReflect({
  session,
  onDone,
  onPlanChange,
  onEditPlan,
}: {
  session: WorkoutSession;
  onDone: () => void;
  onPlanChange: (plan: Plan) => void;
  /** Edit plan, or a new one when there is none. */
  onEditPlan?: () => void;
}) {
  const [questions, setQuestions] = useState<CoachQuestion[] | null>(null);
  const [ctx, setCtx] = useState<CoachContext | null>(null);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<CoachOutcome | null>(null);
  const [sent, setSent] = useState<CoachAnswer[]>([]);

  useEffect(() => {
    let alive = true;
    (async () => {
      const [context, sessions] = await Promise.all([
        buildCoachContext(),
        getRepository().then((r) => r.listWorkoutSessions(200)).catch(() => [] as WorkoutSession[]),
      ]);
      // The just-saved session is in history now — exclude it so PR detection
      // compares against genuinely prior sessions.
      const prior = sessions.filter((s) => s.id !== session.id);
      const qs = await workoutQuestions(session, prior, fasterWins(context.plan?.program));
      if (!alive) return;
      setCtx(context);
      setQuestions(qs);
    })().catch(() => alive && onDone());
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session.id]);

  const submit = async (answers: CoachAnswer[]) => {
    if (!ctx || answers.length === 0) return onDone();
    setBusy(true);
    setSent(answers);
    try {
      setOutcome(await evaluateCheckin("workout", answers, ctx));
    } catch {
      onDone();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mode-body coach-reflect">
      <div className="summary-head">
        <h1>How did it go?</h1>
        <p className="muted">A quick word with your coach — totally optional.</p>
      </div>

      {outcome ? (
        <CheckinReply
          outcome={outcome}
          answers={sent}
          plan={ctx?.plan ?? null}
          onEditPlan={onEditPlan}
          onPlanChange={onPlanChange}
          onDone={onDone}
        />
      ) : questions == null ? (
        <div className="center-fill">
          <div className="spinner" />
          <div className="muted small">Your coach is looking at your session…</div>
        </div>
      ) : (
        <CoachCheckinForm
          questions={questions}
          busy={busy}
          pregnant={saysPregnant(ctx?.plan)}
          onSubmit={submit}
          onSkip={onDone}
        />
      )}
    </div>
  );
}
