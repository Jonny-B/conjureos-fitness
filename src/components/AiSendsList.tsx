import { AI_SENDS_ASKED, AI_SENDS_BY_ITSELF, type AiSend } from "../features/healthConsentCopy";

const Sends = ({ title, items }: { title: string; items: AiSend[] }) => (
  <>
    <p>
      <strong>{title}</strong>
    </p>
    <ul className="consent-list">
      {items.map((s) => (
        <li key={s.when}>
          <strong>{s.when}</strong> sends {s.carries}
        </li>
      ))}
    </ul>
  </>
);

/** Everything Conjure Fitness sends to the AI: the same list on the agreement screen and in the policy. */
export function AiSendsList() {
  return (
    <>
      <Sends title="When you ask for it" items={AI_SENDS_ASKED} />
      <Sends title="By itself, while you use the app" items={AI_SENDS_BY_ITSELF} />
    </>
  );
}
