// @vitest-environment jsdom
/** Bug hunt D8 F8: the agreement and the policy both list every request to the AI. */
import { act, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import { AI_SENDS_ASKED, AI_SENDS_BY_ITSELF } from "../features/healthConsentCopy";
import { HealthConsentGate } from "./HealthConsentGate";
import { HealthDataPolicy } from "./HealthDataPolicy";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

async function textOf(el: ReactElement) {
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => root.render(el));
  const text = host.textContent!;
  await act(async () => root.unmount());
  return text;
}

it("the agreement screen and the policy say when each request goes and what it carries", async () => {
  for (const text of [await textOf(<HealthConsentGate onAgree={() => {}} />), await textOf(<HealthDataPolicy onClose={() => {}} />)]) {
    for (const s of [...AI_SENDS_ASKED, ...AI_SENDS_BY_ITSELF]) expect(text).toContain(`${s.when} sends ${s.carries}`);
    expect(text).toContain("pregnan");
    expect(text).not.toMatch(/only when you use it|in the background|—/);
  }
});
