import { useEffect, useState } from "react";
import type { Plan, SafetyIntake } from "../types";
import { droppedAnswers, type DroppedAnswers } from "../features/plan/droppedAnswers";
import { saveSafety } from "../features/plan/planService";
import { injuryName } from "../features/safety/injuryExclusions";
import { requiresLoggingOnly } from "../features/safety/intakeGate";

type Question = { ask: string; yes: (s: DroppedAnswers) => DroppedAnswers };

const NONE: DroppedAnswers = { injuries: [], pregnant: false, cardiacFlag: false };

function questionsFor(had: DroppedAnswers): Question[] {
  return [
    ...had.injuries.map((id) => ({
      ask: `Is your ${injuryName(id)} still something to work around?`,
      yes: (s: DroppedAnswers) => ({ ...s, injuries: [...s.injuries, id] }),
    })),
    ...(had.pregnant ? [{ ask: "Are you pregnant or recently postpartum?", yes: (s: DroppedAnswers) => ({ ...s, pregnant: true }) }] : []),
    ...(had.cardiacFlag
      ? [{
          ask: "Do you have a heart condition, or has a doctor told you to be careful with exercise?",
          yes: (s: DroppedAnswers) => ({ ...s, cardiacFlag: true }),
        }]
      : []),
  ];
}

/** Asks, once, about safety answers an older version may have dropped. */
export function StillTrueCard({
  plan,
  onPlanChange,
  onRebuild,
}: {
  plan: Plan;
  onPlanChange: (plan: Plan | null) => void;
  /** An answer that means a plan without workouts: Edit plan, with it filled in. */
  onRebuild: (plan: Plan) => void;
}) {
  const [questions, setQuestions] = useState<Question[]>([]);
  const [at, setAt] = useState(0);
  const [said, setSaid] = useState(NONE);
  const [rebuild, setRebuild] = useState<Plan | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    setAt(0);
    setSaid(NONE);
    setRebuild(null);
    void droppedAnswers(plan).then((had) => alive && setQuestions(had ? questionsFor(had) : []));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a tick in the plan does not start the questions again
  }, [plan.id, plan.safetyAsked]);

  const question = questions[at];
  if (!question) return null;

  const answer = async (next: DroppedAnswers) => {
    setSaid(next);
    if (at + 1 < questions.length) return setAt(at + 1);
    const safety: SafetyIntake = { ...plan.safety, ...next };
    if (requiresLoggingOnly(safety) && plan.program) return setRebuild({ ...plan, safety });
    setBusy(true);
    try {
      onPlanChange(await saveSafety(plan, safety));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="home-card ruled-out-card" aria-label="A question about your plan">
      {rebuild ? (
        <>
          <h2>Then your plan needs to change</h2>
          <p className="muted small">
            With that answer the app gives you a plan without workouts, to be safe. Build your plan again to get it. The
            workouts you did are kept.
          </p>
          <div className="unfinished-actions">
            <button className="btn primary" onClick={() => onRebuild(rebuild)}>
              Edit my plan
            </button>
          </div>
        </>
      ) : (
        <>
          <h2>{question.ask}</h2>
          <p className="muted small">
            An earlier plan had this and this one does not. The app may have dropped it when your plan was changed, so we
            ask once.
          </p>
          <div className="unfinished-actions">
            <button className="btn" disabled={busy} onClick={() => void answer(question.yes(said))}>
              Yes
            </button>
            <button className="btn" disabled={busy} onClick={() => void answer(said)}>
              No
            </button>
          </div>
        </>
      )}
    </section>
  );
}
