import { useEffect, useRef } from "react";

/**
 * Shown before anything is sent to the coach when what the person wrote has a
 * red-flag symptom in it (safety/symptomKeywords.ts). Their words stay where
 * they are, and they can go on once they have read it. It scrolls into view and
 * takes the focus, or a small phone shows it below the edge.
 */
export function StopNotice({ onContinue, onBack }: { onContinue: () => void; onBack: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.focus({ preventScroll: true });
    ref.current?.scrollIntoView?.({ block: "start" });
  }, []);
  return (
    <div className="notice notice-error stop-notice" role="alert" tabIndex={-1} ref={ref}>
      <strong>Stop and get help first</strong>
      <p>
        What you wrote can be a sign of something serious. If you feel it now, stop exercising. If it is strong, getting
        worse, or you have chest pain, trouble breathing, or bleeding or pain in pregnancy, call your local emergency
        number.
      </p>
      <p>Your coach is an AI. It can’t check on you or get help for you.</p>
      <div className="stop-notice-actions">
        <button type="button" className="btn" onClick={onBack}>
          Go back
        </button>
        <button type="button" className="btn primary" onClick={onContinue}>
          Send it to the coach
        </button>
      </div>
    </div>
  );
}
