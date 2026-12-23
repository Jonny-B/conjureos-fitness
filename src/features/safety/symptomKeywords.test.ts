/** Bug hunt D8 F9: the words that put "stop and get help" before the coach. */
import { describe, expect, it } from "vitest";
import { detectStopSymptom } from "./symptomKeywords";

describe("detectStopSymptom", () => {
  it.each([
    "I'm having chest pain during my workout",
    "My chest hurts",
    "chest is really tight today",
    "tight chest after the run",
    "there's a pain in my chest",
    "I feel pressure on my chest",
    "I can’t breathe",
    "I couldn't catch my breath",
    "short of breath walking upstairs",
    "Trouble breathing",
    "I got dizzy after set 3",
    "a bit light headed",
    "nearly passing out",
    "I keep fainting",
    "blacked out for a second",
    "my heart is racing while I sit here",
    "racing heart",
    "heart palpitations",
    "my left arm hurts",
    "my hand went numb",
    "tingling in my fingers",
    "blurry vision",
    "vision went blurry",
    "sharp pain in my knee",
    "I felt a pop",
    "I can't move my arm",
    "I can't move.",
    "feeling nauseous",
    "threw up after burpees",
    "No chest pain but I felt dizzy",
    "No, chest pain",
    "Not sure why my chest hurts",
  ])("stops for: %s", (text) => {
    expect(detectStopSymptom(text)).not.toBeNull();
  });

  it.each([
    "my chest day",
    "Chest day hurt, in a good way",
    "chest press felt tight on form",
    "What should my heart rate be?",
    "my heart rate was racing up the hill",
    "a number of sets",
    "number one goal is a faster mile",
    "Can't move my workout to Friday, sorry",
    "I can't move the bar past 60",
    "no chest pain",
    "no chest pain or dizziness",
    "not dizzy at all",
    "without any numbness",
    "I haven't the faintest idea",
    "out of breath after sprints",
    "none",
    "legs are sore",
  ])("does not stop for: %s", (text) => {
    expect(detectStopSymptom(text)).toBeNull();
  });

  it("gives back the person's own words", () => {
    expect(detectStopSymptom("My Chest is really tight")).toBe("chest is really tight");
  });
});
