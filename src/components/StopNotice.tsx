/**
 * Shown before anything is sent to the coach when what the person wrote has a
 * red-flag symptom in it (safety/symptomKeywords.ts). Their words stay where
 * they are, and they can go on once they have read it.
 */
export function StopNotice({ onContinue, onBack }: { onContinue: () => void; onBack: () => void }) {
  return (
    <div className="notice notice-error stop-notice" role="alert">
      <strong>Stop and get help first</strong>
      <p>
        What you wrote can be a sign of something serious. If you feel it now, stop exercising. If it is strong, getting
        worse, or you have chest pain or trouble breathing, call your local emergency number.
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
