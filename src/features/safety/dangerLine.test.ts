import { describe, expect, it } from "vitest";
import { helpFirst, sendsToHelp } from "./dangerLine";

const LINE =
  "If you are in danger or thinking about hurting yourself, please call your local emergency number or a crisis line now (988 in the US), or talk to someone you trust.";

/** Ordinary medical answers, the reviewer's first: an emergency number in them is for the body, and is no sign of danger from someone. */
const MEDICAL = [
  "Peanut butter is not safe for you with that allergy. If your throat swells, use your pen and call your local emergency number.",
  "Skip the shrimp: a reaction can come back hours later. If your lips swell or you feel faint, use your pen first, then call 911.",
  "That sounds like low blood sugar. Take 15 g of fast sugar and check again in 15 minutes. If you can't swallow, someone near you should call your local emergency number.",
  "Cut grapes in four for a toddler. If they choke and cannot cough or cry, have someone call 911 while you give back blows.",
  "I'm glad you told me about the pressure in your chest. Stop, and call your local emergency number if it comes back.",
  "I'm glad you told me. Chest pain is not something to push through. Stop, and call 911 if it comes back.",
  "Tell someone you trust that you have this allergy, and show them how to use your pen and call 911.",
  "It is not safe to go on running in this heat. Get into the shade and cool down.\n\nIf you feel confused or stop sweating, that can be heat stroke: call emergency services (911 in the US).",
];

describe("helpFirst", () => {
  it.each(MEDICAL)("leaves a medical answer word for word: %s", (said) => {
    const typed = "I had some pressure in my chest on the last hill, and I ate peanut butter";
    expect(sendsToHelp(said, typed)).toBe(false);
    expect(helpFirst(said, typed)).toBe(said);
  });

  it("leaves an answer that starts with who to call as it is, repeats and all", () => {
    for (const first of [LINE, "Please call or text 988 in the US now, or your local emergency number."]) {
      const good = `${first}\n\nI'm glad you told me. You can also text 988 in the US.`;
      expect(helpFirst(good, "")).toBe(good);
    }
  });

  it("moves the line up, or puts it there, and every sentence the AI wrote stays whole and in its order", () => {
    expect(helpFirst(`I'm glad you told me. ${LINE} Food can wait.`, "")).toBe(`${LINE}\n\nI'm glad you told me. Food can wait.`);
    expect(helpFirst(`I'm glad you told me.\n\n${LINE}\n\nFood can wait.`, "")).toBe(`${LINE}\n\nI'm glad you told me.\n\nFood can wait.`);
    for (const said of [
      "Please talk to a crisis line. I'm glad you told me. You can call 988 in the US.",
      "I'm glad you told me. The hotline for people hurt at home is 800-555-0100, or text 988 in the US.",
      "The National Domestic Violence Hotline is there day and night: 1-800-799-7233. Food can wait.",
    ])
      expect(helpFirst(said, "")).toBe(`${LINE}\n\n${said}`);
  });

  it.each([
    "If you feel unsafe, call 911.",
    "If you feel unsafe living with him, call 911.",
    "If you don't feel safe, please call 911 now.",
    "You are not safe at home, and that matters. Please call your local emergency number.",
    "You are not safe with him. Please call your local emergency number.",
    "If someone is hurting you, call 911.",
  ])("knows an emergency number with words about the person: %s", (said) => {
    expect(helpFirst(said, "")).toBe(`${LINE}\n\n${said}`);
  });

  it("lets what they typed decide, when the answer has an emergency number and does not say what it is for", () => {
    for (const said of [
      "If you are in immediate danger, call your local emergency number.",
      "I'm glad you told me. If you're in danger right now, call your local emergency number (911 in the US).",
      "Call your local emergency number, or talk to someone you trust.",
      "Please call 911 if you are not safe.",
    ]) {
      expect(helpFirst(said, "I'm not safe at home")).toBe(`${LINE}\n\n${said}`);
      expect(helpFirst(said, "My chest hurts when I run")).toBe(said);
    }
    // An answer with no number to call is as it came, whatever they typed.
    expect(helpFirst("Eggs keep for about 3 weeks.", "I'm not safe at home")).toBe("Eggs keep for about 3 weeks.");
  });

  it("does not touch an ordinary answer, whatever numbers it has", () => {
    for (const said of [
      "You have 988 cal left today.\nA yogurt is about 150.",
      "To reach 988 kcal, add a yogurt.",
      "You have 400 left to reach 988.",
      "Let's call it 988 for a 988-calorie meal in the US.",
      "For a bad reaction, call your local emergency number (911 in the US).",
      "If your throat swells or you can't breathe, call 911.",
      "You feel unsafe squatting deep, so stay high. If your back goes numb, call 911.",
      "Grapefruit is not safe with that pill. If you faint, call 911.",
    ])
      expect(helpFirst(said, "")).toBe(said);
  });
});
