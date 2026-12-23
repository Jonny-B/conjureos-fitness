import { useEffect, useState } from "react";
import { useNoDoubleTap } from "../hooks/useNoDoubleTap";
import type { Plan, SafetyIntake } from "../types";
import { droppedAnswers, type DroppedAnswers } from "../features/plan/droppedAnswers";
import { saveSafetyAnswer } from "../features/plan/planService";
import { editCoachHistory, settleTold } from "../features/coach/thread";
import { injuryName } from "../features/safety/injuryExclusions";

interface Question {
  ask: string;
  yes: (s: SafetyIntake) => SafetyIntake;
  /** What is left to ask once this one is answered. */
  rest?: DroppedAnswers;
}

/** The first thing to ask about, or null when there is nothing left. */
function firstQuestion(open: DroppedAnswers | null): Question | null {
  if (!open) return null;
  const left = (rest: DroppedAnswers) => (rest.injuries.length || rest.pregnant || rest.cardiacFlag ? rest : undefined);
  const [id, ...others] = open.injuries;
  if (id)
    return {
      ask: `Is your ${injuryName(id)} still something to work around?`,
      yes: (s) => ({ ...s, injuries: [...new Set([...(s?.injuries ?? []), id])] }),
      rest: left({ ...open, injuries: others }),
    };
  if (open.pregnant)
    return {
      ask: "Are you pregnant or recently postpartum?",
      yes: (s) => ({ ...s, pregnant: true }),
      rest: left({ ...open, pregnant: false }),
    };
  if (open.cardiacFlag)
    return {
      ask: "Do you have a heart condition, or has a doctor told you to be careful with exercise?",
      yes: (s) => ({ ...s, cardiacFlag: true }),
    };
  return null;
}

/** Asks about safety answers an older version may have dropped, or that were told
 *  to the coach and are not in the plan. Each answer is saved when it is tapped. */
export function StillTrueCard({
  plan,
  onPlanChange,
}: {
  plan: Plan;
  onPlanChange: (plan: Plan | null) => void;
}) {
  const [open, setOpen] = useState<DroppedAnswers | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    void droppedAnswers(plan).then((had) => alive && setOpen(had));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a tick in the plan does not start the questions again
  }, [plan.id, plan.safetyAsked, plan.safetyOpen]);

  const question = firstQuestion(open);
  useNoDoubleTap(question?.ask ?? "");
  if (!question) return null;

  const answer = async (put: Question["yes"]) => {
    setBusy(true);
    try {
      const next = await saveSafetyAnswer(plan, put, question.rest);
      // The Coach tab does not ask again what was answered here.
      if (open?.told && !question.rest) void editCoachHistory(settleTold);
      setOpen(question.rest ?? null);
      onPlanChange(next);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="home-card ruled-out-card" aria-label="A question about your plan">
      <h2>{question.ask}</h2>
      <p className="muted small">
        {open?.told
          ? "Your answers in the plan do not have this, and something you told your coach sounded like it. Your workouts go by your answer here, not by what you tell the coach."
          : "An earlier plan had this and this one does not. The app may have dropped it when your plan was changed, so we ask once."}
      </p>
      <div className="unfinished-actions">
        <button className="btn" disabled={busy} onClick={() => void answer(question.yes)}>
          Yes
        </button>
        <button className="btn" disabled={busy} onClick={() => void answer((s) => s)}>
          No
        </button>
      </div>
    </section>
  );
}
