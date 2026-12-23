/**
 * The first screen for anyone who has not agreed to health data collection.
 * Nothing is stored, and no other app can write here, until they agree.
 * Rules and storage: features/healthConsent.ts.
 *
 * It is also where a withdrawal lands, at once and whatever its save does, so
 * nothing that collects stays mounted behind Settings. When that save failed,
 * this screen says so and offers a retry (ConjureOS #1156 review).
 */

import { useEffect, useState } from "react";
import { AiSendsList } from "./AiSendsList";
import { HealthDataPolicy } from "./HealthDataPolicy";
import { ResetHealthData, reachedAccount } from "./ResetHealthData";
import {
  CONSENT_AGAIN,
  CONSENT_APP_NAME,
  CONSENT_BODY,
  CONSENT_CHECKBOX,
  STILL_HERE,
  WITHDRAW_CHAT_NOT_SAVED,
  WITHDRAW_NOT_SAVED,
} from "../features/healthConsentCopy";
import type { AgreementBefore, WithdrawalSaved } from "../features/healthConsent";
import { hasHistory } from "../features/resetData";

export function HealthConsentGate({
  onAgree,
  before = "none",
  withdrawal = "saved",
  onRetryWithdrawal,
  onDataCleared,
}: {
  onAgree: () => void;
  /** What was found of an earlier agreement. */
  before?: AgreementBefore;
  /**
   * What a withdrawal in this session saved: anything but "saved" says so and
   * offers a retry, and "chat_not_saved" says it is ConjureOS Chat's.
   */
  withdrawal?: WithdrawalSaved;
  /** Save that withdrawal again. */
  onRetryWithdrawal?: () => Promise<unknown>;
  onDataCleared?: () => void;
}) {
  const [checked, setChecked] = useState(false);
  // Said no: whether anything they saved before is still here to delete.
  const [declined, setDeclined] = useState<{ stored: boolean } | null>(null);
  // Whether anything they saved is here now: Clear all history can empty it.
  const [stored, setStored] = useState(true);
  // Deleted here, and not in the account yet: the row that did it says so.
  const [leaving, setLeaving] = useState(false);
  useEffect(() => {
    if (before !== "none") void hasHistory().then(setStored);
  }, [before]);
  const [policyOpen, setPolicyOpen] = useState(false);
  const [retrying, setRetrying] = useState(false);

  const retry = async () => {
    if (!onRetryWithdrawal || retrying) return;
    setRetrying(true);
    try {
      await onRetryWithdrawal();
    } finally {
      setRetrying(false);
    }
  };

  return (
    <div className="app">
      <main className="screen">
        <div className="mode-body disclaimer-card">
          {withdrawal !== "saved" && (
            <>
              <div className="notice notice-error" role="alert">
                {withdrawal === "chat_not_saved" ? WITHDRAW_CHAT_NOT_SAVED : WITHDRAW_NOT_SAVED}
              </div>
              {onRetryWithdrawal && (
                <button
                  type="button"
                  className="btn withdraw-retry"
                  disabled={retrying}
                  onClick={() => void retry()}
                >
                  {retrying ? "Withdrawing…" : "Try again"}
                </button>
              )}
            </>
          )}

          {withdrawal === "saved" && before !== "none" && <p className="notice">{CONSENT_AGAIN[before]}{stored && ` ${STILL_HERE}`}</p>}

          <div className="notice disclaimer-lead">
            <strong>Your health data in {CONSENT_APP_NAME}</strong>
          </div>

          {CONSENT_BODY.map((para) => (
            <p key={para} className="disclaimer-para">
              {para}
            </p>
          ))}

          <AiSendsList />

          <button type="button" className="btn small ghost" onClick={() => setPolicyOpen(true)}>
            Read the Consumer Health Data Privacy policy
          </button>

          <label className="consent-toggle">
            <input
              type="checkbox"
              checked={checked}
              onChange={(e) => {
                setChecked(e.target.checked);
                setDeclined(null);
              }}
            />
            <span>{CONSENT_CHECKBOX}</span>
          </label>

          {declined && !declined.stored && (
            <p className="muted small" role="status">
              Nothing you do here is saved. {CONSENT_APP_NAME} cannot keep a record for you without your
              agreement, so it stays on this screen until you agree. You can close the app.
            </p>
          )}
          {declined?.stored && (
            <>
              <p className="muted small" role="status">
                {CONSENT_APP_NAME} keeps and sends nothing new without your agreement, so it stays on this
                screen until you agree.{" "}
                {stored
                  ? "What you saved before is still here. You can delete it below, or close the app and leave it."
                  : leaving
                    ? "What you saved before is deleted on this device."
                    : "What you saved before is deleted. You can close the app."}
              </p>
              <div className="section-label">Reset health data</div>
              <ResetHealthData
                onDataCleared={() => {
                  onDataCleared?.();
                  void (async () => {
                    const reached = await reachedAccount();
                    const left = await hasHistory({ onlyHere: !reached });
                    setLeaving(!reached);
                    setStored(left);
                  })();
                }}
              />
            </>
          )}

          <div className="disclaimer-actions">
            <button
              type="button"
              className="btn"
              onClick={() => void hasHistory().then((left) => {
                  setStored(left);
                  setDeclined({ stored: left });
                })}
            >
              Not now
            </button>
            {/* Not while a retry is clearing the file: agreeing then could
                race the clear and leave no agreement on file. */}
            <button type="button" className="btn primary" disabled={!checked || retrying} onClick={onAgree}>
              Agree and continue
            </button>
          </div>

          <p className="muted small">
            You can withdraw this agreement, and delete everything stored, at any time in Settings.
          </p>
        </div>
      </main>
      {policyOpen && <HealthDataPolicy onClose={() => setPolicyOpen(false)} />}
    </div>
  );
}
