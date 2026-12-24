/** Bug hunt D8 F21: no questions about eating in an app with no food log. */
import { describe, expect, it, vi } from "vitest";

const { complete } = vi.hoisted(() => ({ complete: vi.fn() }));
vi.mock("../../bridge/ai", async (orig) => ({
  ...(await orig<typeof import("../../bridge/ai")>()),
  complete,
  isAiAvailable: () => true,
}));
vi.mock("../healthConsent", async (orig) => ({
  ...(await orig<typeof import("../healthConsent")>()),
  healthConsentOnFile: async () => true,
  healthAgreementOnFile: async () => "2026-10-01T00:00:00.000Z",
}));

import { dayQuestions } from "./questions";

const STATS = { calories: 0, goal: 2000, missedGoals: ["Walk"] };

describe("the evening check-in", () => {
  it("asks nothing about eating", async () => {
    complete.mockRejectedValueOnce(new Error("offline"));
    const qs = await dayQuestions(STATS);
    expect(qs.length).toBe(4);
    expect(qs.map((q) => q.text).join(" ")).not.toMatch(/eat|calorie|budget|food/i);
  });

  it("tells the AI nothing about calories", async () => {
    complete.mockResolvedValueOnce("[]");
    await dayQuestions(STATS);
    const req = complete.mock.calls.at(-1)![0] as { messages: { content: string }[] };
    expect(req.messages[0]!.content).toMatch(/Walk/);
    expect(req.messages[0]!.content).not.toMatch(/kcal|calorie|eat|budget|food/i);
  });
});
