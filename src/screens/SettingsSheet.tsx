import { NUTRITION_ENABLED } from "../features/flags";
import { useEffect, useState, type ReactNode } from "react";
import { DEFAULT_PROFILE, type Goals, type Plan, type Profile } from "../types";
import { getRepository } from "../data/repository";
import { reportSaveFailure, tellPlanGone } from "../data/saveFailure";
import { latestPlan, loadPlan, saveProgram } from "../features/plan/planService";
import { ProgramEditor } from "../components/ProgramEditor";
import { CloseIcon } from "../components/icons";
import { useScrollLock } from "../hooks/useScrollLock";
import { clearAllHistories, clearHistory, visibleHistoryItems } from "../features/resetData";
import { HealthDataPolicy } from "../components/HealthDataPolicy";
import { COACH_AND_WORKOUTS_ENABLED } from "../features/flags";
import {
  consentIsCurrent,
  readAiJournalConsent,
  setAiJournalNotes,
  withdrawAiJournalConsent,
} from "../features/aiConsent";
import type { AiJournalConsent } from "../types";
import { chatAgreedOnFile, onChatAgreementChange, withdrawChatAgreement } from "../features/chatConsent";
import { CHAT_NOT_ALLOWED, CHAT_WITHDRAW_NOT_SAVED, chatAllowedLine } from "../features/chatConsentCopy";

/** Which surface the settings sheet opens on. "program" deep-links straight to
 *  the workout-program editor (e.g. from the Plan tab's "Edit workouts"). */
export type SettingsView = "main" | "program";

/**
 * Settings (the cog) — strictly "about your app", NOT a plan editor.
 *
 * Everything that authors a plan (goal, mode, dates, body stats, workouts) and
 * the manual daily-targets override live on the Plan tab now, so this sheet is
 * just the units preference + the reset-health-data tools. The "program" sub-
 * view (the workout editor) is still hosted here, reached via "Edit workouts".
 */
export function SettingsSheet({
  goals,
  profile,
  plan,
  initialView = "main",
  onClose,
  onSave,
  onPlanChange,
  onDataCleared,
  onWithdrawHealthConsent,
  onAllowChat,
}: {
  goals: Goals;
  profile: Profile | null;
  plan: Plan | null;
  initialView?: SettingsView;
  onClose: () => void;
  onSave: (goals: Goals, profile: Profile) => void;
  onPlanChange: (plan: Plan | null) => void;
  /** Fired after any history clear so screens re-read their data. */
  onDataCleared?: () => void;
  /** Withdraw consent to collect health data: App returns to the consent screen. */
  onWithdrawHealthConsent?: () => void;
  /** Allow ConjureOS Chat: App shows the Chat sheet, which says what Chat gets. */
  onAllowChat?: () => void;
}) {
  const [units, setUnitsState] = useState<Profile["units"]>(profile?.units ?? "metric");
  // The program sub-view (Edit workouts) is only ever entered directly via
  // initialView; the cog itself no longer links to it, so this never changes
  // after mount — closing the editor closes the whole sheet. The editor stays on
  // the plan it was opened on, which another device can end or replace meanwhile.
  const [opened] = useState(plan);
  const view: SettingsView = initialView === "program" && opened?.program ? "program" : "main";
  const [consent, setConsent] = useState<AiJournalConsent | undefined>(undefined);
  const [policyOpen, setPolicyOpen] = useState(false);
  // ConjureOS Chat's own yes or no (features/chatConsent.ts): when it was
  // given, null while Chat may not use the data, undefined until read.
  const [chatAt, setChatAt] = useState<string | null | undefined>(undefined);
  const [chatWithdrawNotSaved, setChatWithdrawNotSaved] = useState(false);
  const [chatBusy, setChatBusy] = useState(false);
  useScrollLock();

  // Read from the file, and again after every answer given in this session
  // (the Chat sheet can be up over Settings).
  useEffect(() => {
    let alive = true;
    const read = () =>
      void chatAgreedOnFile().then((at) => {
        if (!alive) return;
        setChatAt(at ?? null);
        if (at) setChatWithdrawNotSaved(false);
      });
    read();
    const off = onChatAgreementChange(read);
    return () => {
      alive = false;
      off();
    };
  }, []);

  // Withdraw tells ConjureOS before it writes, and holds whatever the write
  // does; a write that failed is said, and Try again is the retry.
  const withdrawChat = async () => {
    if (chatBusy) return;
    setChatBusy(true);
    try {
      setChatWithdrawNotSaved(!(await withdrawChatAgreement()));
    } finally {
      setChatBusy(false);
    }
  };

  // The agreement on file for sending journal data to the AI. Re-read on open
  // rather than passed in, so it reflects an accept made on the Journal tab
  // in this same session.
  useEffect(() => {
    void readAiJournalConsent().then(setConsent);
  }, []);

  // Units is a display preference — apply + persist it the instant it's tapped
  // (not only on Save, which is easy to miss), so the choice can never be lost
  // by closing the sheet. The profile is read from the store first: App's copy
  // can be missing while a stored one exists, and a DEFAULT profile saved over it
  // once reverted real stats. With none stored, the choice is saved on a default
  // one, whose numbers nothing takes for the person's (isAssumedWeight).
  const setUnits = async (u: Profile["units"]) => {
    if (u === units) return;
    setUnitsState(u);
    try {
      const repo = await getRepository();
      const next: Profile = { ...(profile ?? (await repo.getProfile()) ?? DEFAULT_PROFILE), units: u };
      await repo.saveProfile(next);
      onSave(goals, next);
    } catch (err) {
      setUnitsState(units);
      reportSaveFailure("your units", err);
    }
  };

  // Sub-view: the workout-program editor ("Edit workouts") is its own overlay.
  if (view === "program" && opened?.program) {
    return (
      <ProgramEditor
        program={opened.program}
        mode={opened.mode}
        injuries={opened.safety.injuries ?? []}
        units={units}
        onCancel={onClose}
        onSave={async (updated) => {
          const stored = await latestPlan();
          if (stored?.id === opened.id) await saveProgram(stored, updated);
          const now = await loadPlan();
          onPlanChange(now);
          if (now?.id !== opened.id) tellPlanGone(now);
          onClose();
        }}
      />
    );
  }

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" onClick={(e) => e.stopPropagation()}>
        <header className="sheet-head">
          <h2>Settings</h2>
          <button className="icon-btn" aria-label="Close" onClick={onClose}>
            <CloseIcon size={20} />
          </button>
        </header>

        <div className="sheet-body">
          <Field label="Units">
            <div className="chip-row">
              {(["metric", "imperial"] as const).map((u) => (
                <button key={u} type="button" className={`chip${units === u ? " active" : ""}`} onClick={() => void setUnits(u)}>
                  {u === "metric" ? "Metric (kg, cm)" : "Imperial (lb, in)"}
                </button>
              ))}
            </div>
          </Field>
          <p className="muted small">
            Your stats, goals, dates{COACH_AND_WORKOUTS_ENABLED ? ", workouts" : ""} and daily targets live in{" "}
            <strong>Edit plan</strong> on the Plan tab. Changing them there recalculates your targets.
          </p>

          <div className="section-label">Privacy</div>
          <div className="privacy-block">
            <p className="muted small">
              Your data is kept on your device and in your ConjureOS account. Your plan, the
              coach, check-ins, and tuning your plan after some workouts send what they need to an
              AI. The policy below lists each one, what it sends and when.
            </p>
            {/* The journal's AI agreement (Find patterns, the food coach) only
                exists while nutrition is on; with it off this block would
                claim "nothing is sent", which is false for Fitness. */}
            {!NUTRITION_ENABLED ? null : consentIsCurrent(consent) ? (
              <>
                <p className="muted small">
                  You agreed on {new Date(consent!.acceptedAt).toLocaleDateString()}. Symptom
                  notes are <strong>{consent!.includeNotes ? "included" : "not included"}</strong>.
                </p>
                <label className="consent-toggle">
                  <input
                    type="checkbox"
                    checked={consent!.includeNotes}
                    onChange={async (e) => {
                      const includeNotes = e.target.checked;
                      await setAiJournalNotes(includeNotes);
                      setConsent(await readAiJournalConsent());
                    }}
                  />
                  <span>Send the notes I type on symptoms</span>
                </label>
                <button
                  className="btn small ghost"
                  onClick={async () => {
                    await withdrawAiJournalConsent();
                    setConsent(undefined);
                  }}
                >
                  Withdraw agreement
                </button>
              </>
            ) : (
              <p className="muted small">
                Nothing is sent. You will be asked, and shown exactly what would go, the first
                time you use Find patterns.
              </p>
            )}
            {chatAt !== undefined && (
              <div className="chat-row">
                <p className="muted small">{chatAt ? chatAllowedLine(chatAt) : CHAT_NOT_ALLOWED}</p>
                {chatWithdrawNotSaved && (
                  <>
                    <p className="notice notice-error" role="alert">
                      {CHAT_WITHDRAW_NOT_SAVED}
                    </p>
                    <button className="btn small ghost" disabled={chatBusy} onClick={() => void withdrawChat()}>
                      Try again
                    </button>
                  </>
                )}
                {chatAt ? (
                  <button className="btn small ghost" disabled={chatBusy} onClick={() => void withdrawChat()}>
                    Withdraw
                  </button>
                ) : onAllowChat ? (
                  <button className="btn small ghost" disabled={chatBusy} onClick={onAllowChat}>
                    Allow
                  </button>
                ) : null}
              </div>
            )}
            <button className="btn small ghost" onClick={() => setPolicyOpen(true)}>
              Consumer Health Data Privacy
            </button>
            {onWithdrawHealthConsent && (
              <>
                <p className="muted small">
                  You agreed to let this app collect and store your health data. Withdrawing stops
                  all collection at once, withdraws ConjureOS Chat's use of your Fitness data, and
                  takes you back to the agreement screen. To delete what is already stored, use
                  Reset health data below first.
                </p>
                <button
                  className="btn small ghost"
                  onClick={() => {
                    if (window.confirm("Stop this app collecting your health data? You can agree again later.")) {
                      onWithdrawHealthConsent();
                    }
                  }}
                >
                  Withdraw consent to collect health data
                </button>
              </>
            )}
          </div>

          {/* Reset shown inline (no expand-in-place): the sheet is bottom-anchored,
              so a growing dropdown pushed the whole sheet up — jarring. */}
          <div className="section-label">Reset health data</div>
          <div className="reset-list">
            <p className="muted small reset-warning">
              Clearing is permanent, here and on your other devices. Your profile and units are kept.
            </p>
            {visibleHistoryItems().map((item) => (
              <ResetRow
                key={item.kind}
                label={item.label}
                desc={item.desc}
                onClear={() => clearHistory(item.kind).finally(onDataCleared)}
              />
            ))}
            <ResetRow
              label="Clear all history"
              desc="Everything above, in one go"
              danger
              onClear={() => clearAllHistories().finally(onDataCleared)}
            />
          </div>
        </div>

        <footer className="sheet-foot">
          <button className="btn" onClick={onClose}>
            Done
          </button>
        </footer>
      </div>
      {policyOpen && <HealthDataPolicy onClose={() => setPolicyOpen(false)} />}
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
    </label>
  );
}

/** Whether what was just cleared here is gone from the account as well. */
const reachedAccount = async (): Promise<boolean> =>
  (await getRepository()).deletionsReachedAccount().catch(() => false);

/**
 * One history row in "Reset health data". Destructive, so the button arms on
 * the first tap ("Tap to confirm") and disarms itself after a few seconds —
 * no accidental single-tap wipes, no browser confirm() dialogs (unreliable in
 * the app WebView).
 */
function ResetRow({
  label,
  desc,
  danger = false,
  onClear,
}: {
  label: string;
  desc: string;
  danger?: boolean;
  onClear: () => Promise<void>;
}) {
  // "waits" is cleared here, and not in the account yet.
  const [state, setState] = useState<"idle" | "armed" | "busy" | "done" | "waits" | "failed">("idle");

  // Both transient states fall back to idle on their own: "armed" disarms if the
  // user walks away without confirming, "done" clears the confirmation tick.
  // Driving them from one effect means the timer is always cleaned up on
  // unmount, and re-clicking mid-countdown restarts it rather than stacking.
  useEffect(() => {
    if (state !== "armed" && state !== "done") return;
    const t = window.setTimeout(() => setState("idle"), state === "armed" ? 3500 : 2000);
    return () => window.clearTimeout(t);
  }, [state]);

  const atRest = state === "idle" || state === "waits" || state === "failed";
  const click = async () => {
    if (atRest) {
      setState("armed");
      return;
    }
    if (state !== "armed") return;
    setState("busy");
    try {
      await onClear();
      // "done" is returned to idle by the effect above.
      setState((await reachedAccount()) ? "done" : "waits");
    } catch {
      setState("failed");
    }
  };

  return (
    <div className="reset-row">
      <div className="reset-row-text">
        <div className={`reset-row-label${danger ? " danger-text" : ""}`}>{label}</div>
        <div className="muted small">{desc}</div>
        {state === "waits" && (
          <div className="notice" role="status">
            Cleared on this device. It leaves your account the next time Conjure Fitness is open and online.
          </div>
        )}
        {state === "failed" && (
          <div className="small reset-failed" role="alert">
            {danger ? "Some of this could not be cleared." : "This could not be cleared."} Try again.
          </div>
        )}
      </div>
      <button
        className={`btn reset-btn${state === "armed" || danger ? " danger" : ""}`}
        disabled={state === "busy"}
        onClick={() => void click()}
      >
        {atRest ? "Clear" : state === "armed" ? "Tap to confirm" : state === "busy" ? "Clearing…" : "Cleared ✓"}
      </button>
    </div>
  );
}
