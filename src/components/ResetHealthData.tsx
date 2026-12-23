import { useEffect, useState, type MouseEvent } from "react";
import { clearAllHistories, clearHistory, visibleHistoryItems } from "../features/resetData";
import { getRepository } from "../data/repository";
import { useSureTap } from "../hooks/useSureTap";

/** Reset health data: in Settings, and on the agreement screen for someone who
 *  says no and cannot reach Settings. */
export function ResetHealthData({ onDataCleared }: { onDataCleared?: () => void }) {
  return (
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
  );
}

/** Whether what was just cleared here is gone from the account as well. */
export const reachedAccount = async (): Promise<boolean> =>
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
  const tap = useSureTap();
  const click = async (e: MouseEvent) => {
    if (atRest) {
      tap.asked();
      setState("armed");
      return;
    }
    if (state !== "armed" || !tap.sure(e)) return;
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
        onClick={(e) => void click(e)}
      >
        {atRest ? "Clear" : state === "armed" ? "Tap to confirm" : state === "busy" ? "Clearing…" : "Cleared ✓"}
      </button>
    </div>
  );
}
