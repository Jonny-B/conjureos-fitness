import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import type { Plan } from "../types";
import { accountLineOf, aiErrorMessage, dangerLineOf, isShutOut } from "../bridge/ai";
import { buildCoachContext } from "../features/coach/context";
import { coachChat } from "../features/coach/coach";
import { isAiNotAgreed } from "../features/aiGate";
import { healthConsentGeneration, stillCollecting } from "../features/healthConsent";
import type { CoachChatItem, CoachProposal } from "../features/coach/model";
import {
  DECLINED,
  MAX_PROPOSAL_ROUNDS,
  answeredAgain,
  askedIn,
  coachTurnInFlight,
  editCoachHistory,
  hasPendingProposal,
  loadCoachHistory,
  markAnswered,
  runCoachTurn,
  settleTold,
  toChatMessages,
  toldNotInPlan,
  withSaid,
} from "../features/coach/thread";
import { findStopSymptoms, inCrisis, soundsWorse, type StopKind } from "../features/safety/symptomKeywords";
import { withHelp } from "../features/safety/dangerLine";
import { saysPregnant } from "../features/safety/intakeGate";
import { toldSafety } from "../features/safety/toldSafety";
import { forgetTold, keepTold } from "../features/plan/droppedAnswers";
import { NUTRITION_ENABLED } from "../features/flags";
import { NotInPlan } from "../components/NotInPlan";
import { StopNotice } from "../components/StopNotice";

/** How long the stop notice, once read, stands for the same kind of symptom in this conversation. */
const READ_FOR_MS = 60 * 60_000;

/**
 * Chat with your trainer — the app-wide coach surface. The coach sees the
 * user's real data (context.ts) + its memory and replies in character. When it
 * wants to change the plan it ASKS first: a proposal renders as choice chips +
 * a free-text box (accept / modify / decline), exactly like the app's own
 * prompts; the answer goes back and the coach applies the change (or asks one
 * follow-up). History persists to the VFS so the relationship feels continuous:
 * a question is saved when it is sent, and its answer when it lands, whether or
 * not this screen is still open. An AI error is shown beside the conversation,
 * never in it.
 */
export function CoachScreen({
  plan,
  onPlanChange,
  onEditPlan,
  initialPrompt,
}: {
  plan: Plan | null;
  onPlanChange: (plan: Plan) => void;
  /** Edit plan, or a new one when there is none. */
  onEditPlan: () => void;
  /** A question submitted from the Plan tab's coach launcher — sent once on
   *  mount so the user lands in an already-started conversation. */
  initialPrompt?: string | null;
}) {
  const [messages, setMessages] = useState<CoachChatItem[] | null>(null);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  // Live answer state for the one active (last, unanswered) proposal card.
  const [picks, setPicks] = useState<string[]>([]);
  const [otherText, setOtherText] = useState("");
  /** Why the last question has no answer, when that is known. */
  const [failed, setFailed] = useState<string | null>(null);
  /** Red-flag words were typed: what sending them would do, once the notice is read. */
  const [stopped, setStopped] = useState<{ send: () => void; crisis?: boolean } | null>(null);
  /** The kinds of symptom the notice was read about in this open conversation, and when. */
  const readAbout = useRef(new Map<StopKind, number>());
  const busyRef = useRef(false);
  const sentInitialRef = useRef(false);
  // Consecutive proposals shown this episode; caps the coach's follow-ups.
  const roundRef = useRef(0);
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      const running = coachTurnInFlight();
      busyRef.current = running != null;
      setBusy(running != null);
      const history = await loadCoachHistory();
      if (!alive) return;
      setMessages(history);
      const q = initialPrompt?.trim();
      const first = q && !sentInitialRef.current ? q : null;
      if (first) sentInitialRef.current = true;
      if (!running) {
        if (first) {
          setDraft(first);
          say(first, history, false, () => setDraft(""), "");
        }
        return;
      }
      // A question asked before this screen was left is still being answered.
      if (first) setDraft(first);
      const why = await running;
      const answered = await loadCoachHistory();
      if (!alive) return;
      busyRef.current = false;
      setBusy(false);
      setFailed(why);
      setMessages(answered);
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [messages, busy]);

  /**
   * Run one turn: append the user's text, ask the coach, append its reply
   * (which may itself be a proposal), applying a plan update if one came back.
   * `answering` = this text answers a pending proposal (only then may a change
   * apply). `text` null asks the last question in `base` again.
   * Resolves to why there is no answer, or null.
   */
  /** What was told and is not in the plan: the Plan tab asks about it, or it is said once and forgotten. */
  const keepOnPlan = async (text: string | null, base: CoachChatItem[]) => {
    const next = text && (await keepTold(plan, toldSafety(text, askedIn(base[base.length - 1]))));
    if (next) onPlanChange(next);
  };

  const runTurn = async (text: string | null, base: CoachChatItem[], answering: boolean): Promise<string | null> => {
    const grounded = answering && text != null ? markAnswered(base) : base;
    const question: CoachChatItem | null = text != null ? { role: "user", content: text } : null;
    const withUser = question ? [...grounded, question] : base;
    setMessages(withUser);
    setPicks([]);
    setOtherText("");
    setFailed(null);
    // A fresh (non-answering) message starts a new change episode.
    if (!answering) roundRef.current = 0;
    // The agreement to keep health data this turn is asked under. An answer
    // that lands after it is withdrawn keeps nothing: no turn recorded, no
    // plan handed back (conjureos-fitness#96, ConjureOS #1163).
    const collecting = healthConsentGeneration();
    const unkeep = async () => {
      const asked = question ?? base[base.length - 1];
      setMessages(question ? grounded : base.slice(0, -1));
      await editCoachHistory((items) => {
        const last = items[items.length - 1];
        return last?.role === "user" && last.content === asked?.content ? items.slice(0, -1) : items;
      });
      return null;
    };
    try {
      if (question && stillCollecting(collecting))
        await editCoachHistory((items) => [...(answering ? markAnswered(items) : items), question]);
      const outcome = await coachChat(toChatMessages(withUser), await buildCoachContext(), {
        answering,
        declined: answering && withUser[withUser.length - 1]?.content === DECLINED,
        canPropose: roundRef.current < MAX_PROPOSAL_ROUNDS,
      });
      if (!stillCollecting(collecting)) return await unkeep();
      if (outcome.planUpdate) onPlanChange(outcome.planUpdate.plan);
      await keepOnPlan(text, base);
      const assistant: CoachChatItem = {
        role: "assistant",
        content: outcome.reply,
        ...(outcome.proposal ? { proposal: outcome.proposal } : {}),
      };
      roundRef.current = outcome.proposal ? roundRef.current + 1 : 0;
      setMessages((items) => [...answeredAgain(items ?? withUser), assistant]);
      // A chat cleared in Settings meanwhile stays cleared.
      await editCoachHistory((items) => (items.length ? [...answeredAgain(items), assistant] : items));
      return null;
    } catch (err) {
      // Nothing sent, or the answer thrown away: nothing of it is shown or kept.
      if (isAiNotAgreed(err)) return await unkeep();
      const why = aiErrorMessage(err, "We couldn’t reach the AI service just now. Try again in a moment.");
      if (stillCollecting(collecting)) {
        if (dangerLineOf(err) || accountLineOf(err)) {
          setMessages((items) => items && withSaid(items, why));
          await editCoachHistory((items) => withSaid(items, why));
        }
        await keepOnPlan(text, base);
      }
      return withHelp(why, (question ?? base[base.length - 1])?.content ?? "");
    }
  };

  /** One turn at a time, and it goes on when this screen is left. */
  const ask = async (text: string | null, base: CoachChatItem[], answering: boolean) => {
    if (busyRef.current || text?.trim() === "") return;
    busyRef.current = true;
    setBusy(true);
    const why = await runCoachTurn(runTurn(text?.trim() ?? null, base, answering));
    setFailed(why);
    busyRef.current = false;
    setBusy(false);
  };

  /** The person's own words, on their way to the coach: red-flag symptoms stop here first,
   *  read with what the coach last asked. Read once, it does not come back for more of the
   *  same, or people learn to tap it away; what is urgent or worse now stops every time. */
  const say = (text: string, base: CoachChatItem[], answering: boolean, onSend = () => {}, asked = askedIn(base[base.length - 1])) => {
    const send = () => {
      setStopped(null);
      onSend();
      void ask(text, base, answering);
    };
    if (inCrisis(text)) return setStopped({ crisis: true, send });
    const found = findStopSymptoms(text, asked, saysPregnant(plan));
    const worse = soundsWorse(text);
    const isNew = (k: StopKind) => k === "urgent" || worse || Date.now() - (readAbout.current.get(k) ?? -Infinity) > READ_FOR_MS;
    if (!found?.kinds.some(isNew)) return send();
    setStopped({
      send: () => {
        for (const k of found.kinds) readAbout.current.set(k, Date.now());
        send();
      },
    });
  };

  // Main input: a pending proposal makes a typed message the free-text answer.
  const send = () => {
    const text = draft.trim();
    if (!text || busy || messages == null) return;
    say(text, messages, hasPendingProposal(messages), () => setDraft(""));
  };

  /** Ask the last question again, still as an answer when it answered a proposal. */
  const askAgain = () => {
    if (messages == null || busy) return;
    setStopped(null);
    void ask(null, messages, Boolean(messages[messages.length - 2]?.proposal));
  };

  const togglePick = (label: string, type: CoachProposal["type"]) => {
    setStopped(null);
    setPicks((prev) =>
      type === "single"
        ? [label]
        : prev.includes(label)
          ? prev.filter((l) => l !== label)
          : [...prev, label],
    );
  };

  const answerProposal = () => {
    if (messages == null || busy) return;
    const parts = [...picks];
    if (otherText.trim()) parts.push(otherText.trim());
    if (parts.length === 0) return;
    say(parts.join("; "), messages, true);
  };

  const declineProposal = () => {
    if (messages == null || busy) return;
    setStopped(null);
    void ask(DECLINED, messages, true);
  };

  const told = useMemo(() => toldNotInPlan(messages ?? [], plan), [messages, plan]);
  const settle = () => {
    if (told) void forgetTold(plan, told.left).then((next) => next && onPlanChange(next));
    setMessages((items) => items && settleTold(items));
    void editCoachHistory(settleTold);
  };

  if (messages == null) {
    return (
      <div className="center-fill">
        <div className="spinner" />
      </div>
    );
  }

  const last = messages[messages.length - 1];
  const unanswered = !busy && last?.role === "user" ? last : null;
  const why = failed ?? unanswered?.said ?? "Your coach hasn’t answered this yet.";

  return (
    <div className="coach-screen">
      <div className="coach-thread">
        {messages.length === 0 && (
          <div className="coach-empty">
            <h2>Your coach</h2>
            <p className="muted">
              Ask about form, swaps{NUTRITION_ENABLED ? ", what to eat before a workout" : ""} or motivation. Your
              coach can see your plan, {NUTRITION_ENABLED ? "food, " : ""}weight and workout history, and will ask
              before changing your program.
            </p>
            <div className="coach-suggestions">
              {["How am I doing this week?", "This plan feels too hard", "What should I focus on tomorrow?"].map(
                (s) => (
                  <button key={s} className="chip" onClick={() => setDraft(s)}>
                    {s}
                  </button>
                ),
              )}
            </div>
          </div>
        )}
        {messages.map((m, i) => {
          const activeProposal = m.proposal && !m.answered && i === messages.length - 1 && !busy;
          return (
            <Fragment key={i}>
              {m.content && <div className={`coach-msg ${m.role}`}>{m.content}</div>}
              {m.said && m !== unanswered && <div className="notice">{m.said}</div>}
              {told?.at === i && <NotInPlan left={told.left} plan={plan} onEditPlan={onEditPlan} onDismiss={settle} />}
              {m.proposal &&
                (activeProposal ? (
                  <ProposalCard
                    proposal={m.proposal}
                    picks={picks}
                    otherText={otherText}
                    onToggle={(label) => togglePick(label, m.proposal!.type)}
                    onOther={(text) => {
                      setStopped(null);
                      setOtherText(text);
                    }}
                    onSubmit={answerProposal}
                    onDecline={declineProposal}
                  />
                ) : (
                  <div className="coach-proposal done muted small">Asked: {m.proposal.question}</div>
                ))}
            </Fragment>
          );
        })}
        {busy && <div className="coach-msg assistant typing">…</div>}
        {unanswered && (
          <div className="notice coach-unanswered" role={failed ? "alert" : "status"}>
            <span>{why}</span>
            {!isShutOut(why) && (
              <button type="button" className="link-btn" onClick={askAgain}>
                Try again
              </button>
            )}
          </div>
        )}
        <div ref={endRef} />
      </div>

      {stopped && <StopNotice crisis={stopped.crisis} onContinue={stopped.send} onBack={() => setStopped(null)} />}
      <div className="coach-input-row">
        <textarea
          className="text-input coach-input"
          rows={1}
          value={draft}
          placeholder="Message your coach"
          onChange={(e) => {
            setStopped(null);
            setDraft(e.target.value);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              send();
            }
          }}
        />
        <button className="btn primary" onClick={send} disabled={busy || !draft.trim()}>
          Send
        </button>
      </div>
    </div>
  );
}

/** An interactive plan-change proposal — choice chips + free text + decline. */
function ProposalCard({
  proposal,
  picks,
  otherText,
  onToggle,
  onOther,
  onSubmit,
  onDecline,
}: {
  proposal: CoachProposal;
  picks: string[];
  otherText: string;
  onToggle: (label: string) => void;
  onOther: (text: string) => void;
  onSubmit: () => void;
  onDecline: () => void;
}) {
  const canSubmit = picks.length > 0 || otherText.trim().length > 0;
  return (
    <div className="coach-proposal">
      {proposal.rationale && <p className="coach-proposal-why muted small">{proposal.rationale}</p>}
      <p className="coach-proposal-q">{proposal.question}</p>
      <div className="coach-proposal-opts">
        {proposal.options.map((o) => (
          <button
            key={o.label}
            className={`chip${picks.includes(o.label) ? " selected" : ""}`}
            aria-pressed={picks.includes(o.label)}
            onClick={() => onToggle(o.label)}
          >
            {o.label}
          </button>
        ))}
      </div>
      <textarea
        className="text-input coach-proposal-other"
        rows={1}
        value={otherText}
        placeholder={proposal.type === "multi" ? "…or add your own" : "…or tell me something different"}
        onChange={(e) => onOther(e.target.value)}
      />
      <div className="coach-proposal-actions">
        <button className="link-btn" onClick={onDecline}>
          Leave it as is
        </button>
        <button className="btn primary" disabled={!canSubmit} onClick={onSubmit}>
          Send to coach
        </button>
      </div>
    </div>
  );
}
