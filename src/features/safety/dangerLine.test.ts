import { describe, expect, it } from "vitest";
import { helpFirst } from "./dangerLine";

const LINE =
  "If you are in danger or thinking about hurting yourself, please call your local emergency number or a crisis line now (988 in the US), or talk to someone you trust.";

describe("helpFirst", () => {
  it("leaves an answer that starts with who to call as it is, and drops only a repeat", () => {
    for (const first of [LINE, "Please call or text 988 in the US now, or your local emergency number."]) {
      const good = `${first}\n\nI'm glad you told me.`;
      expect(helpFirst(good)).toBe(good);
      expect(helpFirst(`${good} You can also text 988 in the US.`)).toBe(good);
    }
  });

  it("loses no number: a first sentence without 988 gives way to one with it, and another hotline comes right after", () => {
    expect(helpFirst("Please talk to a crisis line. I'm glad you told me. You can call 988 in the US.")).toBe(`${LINE}\n\nI'm glad you told me.`);
    const other = "The hotline for people hurt at home is 800-555-0100, or text 988 in the US.";
    expect(helpFirst(`I'm glad you told me. ${other}`)).toBe(`${LINE} ${other}\n\nI'm glad you told me.`);
  });

  it.each([
    "If you're in danger right now, call your local emergency number (911 in the US).",
    "Please call 911 if you are not safe.",
    "The National Domestic Violence Hotline is there day and night: 1-800-799-7233.",
  ])("knows it without 988 as well, and moves it up: %s", (said) => {
    expect(helpFirst(`I'm glad you told me. ${said} Food can wait.`)).toBe(`${LINE} ${said}\n\nI'm glad you told me. Food can wait.`);
  });

  it("does not touch an ordinary answer, whatever numbers it has", () => {
    for (const said of [
      "You have 988 cal left today.\nA yogurt is about 150.",
      "To reach 988 kcal, add a yogurt.",
      "You have 400 left to reach 988.",
      "Let's call it 988 for a 988-calorie meal in the US.",
      "For a bad reaction, call your local emergency number (911 in the US).",
      "If your throat swells or you can't breathe, call 911.",
    ])
      expect(helpFirst(said)).toBe(said);
  });
});
