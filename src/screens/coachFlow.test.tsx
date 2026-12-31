// @vitest-environment jsdom
/**
 * The Coach tab and the check-ins, driven through the real screens (bug hunt
 * D8 F9, F11, F26, F29): red-flag words stop before anything is sent, a
 * check-in's change waits for a yes, a question outlives the tab it was asked
 * in, and an AI error never becomes something the coach said.
 */

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import type { Plan, Profile } from "../types";
import { DEFAULT_GOALS } from "../types";
import { EMPTY_MEMORY, type CoachContext } from "../features/coach/model";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const complete = vi.fn();
const files: Record<string, string> = {};

vi.mock("../bridge/ai", async (orig) => ({
  ...(await orig<typeof import("../bridge/ai")>()),
  complete: (...a: unknown[]) => complete(...a),
  isAiAvailable: () => true,
}));
vi.mock("../bridge/vfs", () => ({
  readJson: async (p: string, d: unknown) => (files[p] ? JSON.parse(files[p]!) : d),
  readText: async (p: string) => files[p] ?? null,
  readJsonToEdit: async (p: string) => (files[p] ? JSON.parse(files[p]!) : null),
  writeJson: async (p: string, v: unknown) => void (files[p] = JSON.stringify(v)),
  writeJsonOrThrow: async (p: string, v: unknown) => void (files[p] = JSON.stringify(v)),
  vfs: { rm: async (p: string) => void delete files[p] },
}));

let profile: Profile;
const plans: Plan[] = [];
vi.mock("../data/repository", () => ({
  getRepository: async () => ({
    getProfile: async () => profile,
    getPlan: async () => plans.at(-1) ?? PLAN,
    saveProfile: async (p: Profile) => void (profile = p),
    savePlan: async (p: Plan) => void plans.push(p),
    saveGoals: async () => {},
    getGoals: async () => DEFAULT_GOALS,
    listDiary: async () => [],
    listWater: async () => [],
    listSleep: async () => [],
    listSymptoms: async () => [],
    listWeights: async () => [],
  }),
}));

const PLAN = {
  id: "p",
  mode: "get_fit",
  durationWeeks: 4,
  startDate: "2026-10-01",
  endDate: "2026-10-28",
  goals: [],
  safety: { ageBand: "18_39", pregnant: false, cardiacFlag: false, injuries: [], activityLevel: "active" },
  liability: { acknowledged: true, acceptedAt: "2026-10-01T00:00:00Z" },
  createdAt: "2026-10-01T00:00:00Z",
  program: {
    workouts: [
      {
        id: "pw",
        group: 2,
        workout: {
          id: "w",
          name: "Leg Day",
          exercises: [{ id: "e", name: "Squat", sets: [{ reps: 10, durationSec: null, restSec: 60 }] }],
          origin: "built-in",
        },
      },
    ],
    benchmarks: [
      { id: "b", exerciseKey: "squat", name: "Squat", metric: "reps", baseline: 8, target: 20, unit: "reps", history: [] },
    ],
    analysisCursor: 0,
  },
} as unknown as Plan;

vi.mock("../features/coach/context", async (orig) => ({
  ...(await orig<typeof import("../features/coach/context")>()),
  buildCoachContext: async (): Promise<CoachContext> => ({
    plan: PLAN,
    profile,
    goals: DEFAULT_GOALS,
    memory: EMPTY_MEMORY,
    rendered: "Program exercises (use these exact keys): squat.",
  }),
}));

const ADJUST = '<adjust>{ "summary": "Lighter squats", "changes": [ { "op": "setReps", "exerciseKey": "squat", "reps": 8 } ] }</adjust>';

let container: HTMLDivElement;
let root: Root;
let collection: typeof import("../features/healthConsent");

beforeEach(async () => {
  vi.resetModules();
  Element.prototype.scrollIntoView = () => {};
  complete.mockReset();
  for (const k of Object.keys(files)) delete files[k];
  plans.length = 0;
  profile = {
    sex: "female", age: 34, heightCm: 168, weightKg: 70, activityLevel: "moderate",
    direction: "maintain", units: "metric",
  };
  // The coach is reachable only once the person agreed to keep health data.
  files["health-consent.json"] = JSON.stringify({ acceptedAt: "2026-09-01T09:00:00.000Z", version: 2 });
  collection = await import("../features/healthConsent");
  expect(await collection.loadHealthConsent()).toBe(true);
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

async function settle() {
  for (let i = 0; i < 8; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}

async function render(el: ReactElement) {
  act(() => root.render(el));
  await settle();
}

/** Answer the request that is out, after the person withdraws, or not. */
function pending(): { answer: (s: string) => Promise<void> } {
  let resolve!: (s: string) => void;
  complete.mockImplementation(() => new Promise<string>((r) => (resolve = r)));
  return {
    answer: async (s: string) => {
      await act(async () => resolve(s));
      await settle();
    },
  };
}

const type = (el: Element, value: string) =>
  act(() => {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
const button = (label: string) => [...container.querySelectorAll("button")].find((b) => b.textContent?.trim() === label);
async function tap(label: string) {
  const b = button(label);
  expect(b, `a "${label}" button`).toBeTruthy();
  act(() => b!.click());
  await settle();
}
const draft = () => container.querySelector<HTMLTextAreaElement>("[placeholder='Message your coach']")!;
const said = (role: string) => [...container.querySelectorAll(`.coach-msg.${role}:not(.typing)`)].map((m) => m.textContent);
const chat = () => JSON.parse(files["coach-chat.json"] ?? "[]") as { role: string; content: string }[];

async function openCoach(onPlanChange: (p: Plan) => void = () => {}, initialPrompt?: string) {
  const { CoachScreen } = await import("./CoachScreen");
  await render(<CoachScreen plan={null} onEditPlan={() => {}} onPlanChange={onPlanChange} initialPrompt={initialPrompt} />);
}
const leave = () => render(<div />);

describe("red-flag words (F9)", () => {
  it("nothing is sent until the notice is read, and the words are kept", async () => {
    complete.mockResolvedValue("Please see a doctor.");
    await openCoach();
    type(draft(), "I'm having chest pain during my workout");
    await tap("Send");
    expect(complete).not.toHaveBeenCalled();
    expect(files["coach-chat.json"]).toBeUndefined();
    expect(container.querySelector("[role='alert']")?.textContent).toMatch(/Stop and get help first/);

    await tap("Go back");
    expect(container.querySelector("[role='alert']")).toBeNull();
    expect(draft().value).toBe("I'm having chest pain during my workout");

    await tap("Send");
    await tap("Send it to the coach");
    expect(complete).toHaveBeenCalledTimes(1);
    expect(said("user")).toEqual(["I'm having chest pain during my workout"]);
    expect(draft().value).toBe("");
  });

  it("a question brought from the Plan tab stops too", async () => {
    await openCoach(undefined, "I can’t breathe after the run");
    expect(complete).not.toHaveBeenCalled();
    expect(draft().value).toBe("I can’t breathe after the run");
    expect(container.querySelector("[role='alert']")).toBeTruthy();
  });

  it("ordinary words go straight to the coach", async () => {
    complete.mockResolvedValue("Sure.");
    await openCoach();
    type(draft(), "What should my heart rate be on chest day?");
    await tap("Send");
    expect(complete).toHaveBeenCalledTimes(1);
  });

  it("a check-in stops before its answers are sent", async () => {
    const { CoachCheckinForm } = await import("../components/CoachCheckinForm");
    const onSubmit = vi.fn();
    await render(
      <CoachCheckinForm
        questions={[{ id: "w_pain", text: "Any aches?", kind: "text" }]}
        busy={false}
        onSubmit={onSubmit}
        onSkip={() => {}}
      />,
    );
    const box = container.querySelector("textarea")!;
    type(box, "felt dizzy at the end");
    await tap("Send to coach");
    expect(onSubmit).not.toHaveBeenCalled();
    expect(container.querySelector("textarea")!.value).toBe("felt dizzy at the end");
    await tap("Send it to the coach");
    expect(onSubmit).toHaveBeenCalledWith([{ id: "w_pain", question: "Any aches?", value: "felt dizzy at the end" }]);
  });

  it("an answer is read with the question it answers (M2)", async () => {
    const { CoachCheckinForm } = await import("../components/CoachCheckinForm");
    const { workoutQuestions } = await import("../features/coach/questions");
    complete.mockResolvedValue('["w_difficulty","w_pain"]');
    const session = { id: "s", date: "2026-10-05", planned: [], actual: [], reprompts: [], completedAt: "2026-10-05T10:00:00Z" };
    const questions = await workoutQuestions(session as never, [], []);
    const onSubmit = vi.fn();
    await render(<CoachCheckinForm questions={questions} busy={false} onSubmit={onSubmit} onSkip={() => {}} />);
    type(container.querySelector("textarea")!, "my chest");
    await tap("Send to coach");
    expect(onSubmit).not.toHaveBeenCalled();
    expect(container.querySelector("[role='alert']")).toBeTruthy();

    await tap("Go back");
    type(container.querySelector("textarea")!, "my legs, a bit");
    await tap("Send to coach");
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it("a yes to the coach's own question about chest pain stops (M2)", async () => {
    files["coach-chat.json"] = JSON.stringify([
      { role: "user", content: "That run was hard" },
      { role: "assistant", content: "Good work. Did you feel any chest pain or dizziness?" },
    ]);
    await openCoach();
    type(draft(), "yes, a bit");
    await tap("Send");
    expect(complete).not.toHaveBeenCalled();
    expect(container.querySelector("[role='alert']")).toBeTruthy();
  });

  it("so does the coach's own option, once it is picked (M2)", async () => {
    files["coach-chat.json"] = JSON.stringify([
      {
        role: "assistant",
        content: "",
        proposal: { question: "What stopped you?", type: "single", options: [{ label: "Chest pain" }, { label: "Tired legs" }] },
      },
    ]);
    await openCoach();
    await tap("Chest pain");
    await tap("Send to coach");
    expect(complete).not.toHaveBeenCalled();
    expect(container.querySelector("[role='alert']")).toBeTruthy();
  });

  it("the notice comes into view and takes the focus (S5)", async () => {
    const seen: Element[] = [];
    Element.prototype.scrollIntoView = function () {
      seen.push(this);
    };
    await openCoach();
    type(draft(), "My chest hurts");
    await tap("Send");
    const notice = container.querySelector("[role='alert']")!;
    expect(seen).toContain(notice);
    expect(document.activeElement).toBe(notice);
  });

  it("once read, it does not come back for more of the same; the chest stops every time (review 2 S2)", async () => {
    complete.mockResolvedValue("Did it pass?");
    await openCoach();
    const write = async (words: string) => {
      type(draft(), words);
      await tap("Send");
    };
    const notice = () => container.querySelector("[role='alert']");
    await write("I got dizzy after set 3");
    expect(notice()).toBeTruthy();
    await tap("Send it to the coach");
    for (const more of ["Yes it passed. That's probably why I got dizzy", "No, just the dizziness", "Should I see a doctor about the dizziness?"]) {
      await write(more);
      expect(notice(), more).toBeNull();
    }
    expect(complete).toHaveBeenCalledTimes(4);

    await write("I threw up, and I'm still dizzy"); // something new beside it
    expect(notice()).toBeTruthy();
    await tap("Send it to the coach");
    for (const urgent of ["my chest hurts", "my chest still hurts", "I can't breathe", "I nearly fainted", "my heart is racing while I sit here"]) {
      await write(urgent);
      expect(notice(), urgent).toBeTruthy();
      await tap("Send it to the coach");
    }

    // An hour on, or another visit: it is told again.
    const now = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 61 * 60_000);
    await write("dizzy again");
    now.mockRestore();
    expect(notice()).toBeTruthy();
    await leave();
    await openCoach();
    await write("so dizzy");
    expect(notice()).toBeTruthy();
  });

  it("asking the last question again closes the notice and keeps the words (S4)", async () => {
    files["coach-chat.json"] = JSON.stringify([{ role: "user", content: "How am I doing?" }]);
    const out = pending();
    await openCoach();
    type(draft(), "My chest hurts when I run");
    await tap("Send");
    await tap("Try again");
    expect(container.querySelector("[role='alert']")).toBeNull();
    expect(draft().value).toBe("My chest hurts when I run");
    await out.answer("Well.");
    expect(draft().value).toBe("My chest hurts when I run");
    expect(said("assistant")).toEqual(["Well."]);
  });
});

describe("leaving the tab while the coach is answering (F26)", () => {
  it("the question and its answer are there on the way back", async () => {
    const out = pending();
    await openCoach();
    type(draft(), "How am I doing?");
    await tap("Send");
    await leave();
    await openCoach();
    expect(said("user")).toEqual(["How am I doing?"]);
    expect(container.querySelector(".typing")).toBeTruthy();
    expect(button("Try again")).toBeUndefined();

    await out.answer("Two workouts this week.");
    expect(said("assistant")).toEqual(["Two workouts this week."]);
    expect(chat().map((m) => m.content)).toEqual(["How am I doing?", "Two workouts this week."]);
    expect(complete).toHaveBeenCalledTimes(1);
  });

  it("keeps the answer and the plan change when nobody comes back before it", async () => {
    files["coach-chat.json"] = JSON.stringify([
      { role: "assistant", content: "Ease off?", proposal: { question: "Ease off?", type: "single", options: [{ label: "Yes" }] } },
    ]);
    const out = pending();
    const onPlanChange = vi.fn();
    await openCoach(onPlanChange);
    await tap("Yes");
    await tap("Send to coach");
    await leave();
    await out.answer(`Done. ${ADJUST}`);
    expect(onPlanChange).toHaveBeenCalledTimes(1);
    expect(chat()).toHaveLength(3);
    expect(chat()[0]).toMatchObject({ answered: true });
  });

  it("a question whose answer never came can be asked again", async () => {
    files["coach-chat.json"] = JSON.stringify([{ role: "user", content: "How am I doing?" }]);
    complete.mockResolvedValue("Well.");
    await openCoach();
    await tap("Try again");
    expect(chat().map((m) => m.content)).toEqual(["How am I doing?", "Well."]);
  });
});

describe("an AI error (F29)", () => {
  it("is shown beside the conversation, never saved or sent, and can be tried again", async () => {
    complete.mockRejectedValueOnce(new Error("rate limit"));
    await openCoach();
    type(draft(), "How am I doing?");
    await tap("Send");
    expect(said("assistant")).toEqual([]);
    expect(container.textContent).toMatch(/Too many AI requests/);
    expect(chat()).toEqual([{ role: "user", content: "How am I doing?" }]);

    complete.mockResolvedValueOnce("Well.");
    await tap("Try again");
    const { messages } = complete.mock.calls[1]![0] as { messages: unknown[] };
    expect(messages).toEqual([{ role: "user", content: "How am I doing?" }]);
    expect(said("assistant")).toEqual(["Well."]);
    expect(container.textContent).not.toMatch(/Too many AI requests/);
    expect(chat()).toHaveLength(2);
  });

  it("trying again after an answer to a proposal can still apply the change", async () => {
    files["coach-chat.json"] = JSON.stringify([
      { role: "assistant", content: "Ease off?", proposal: { question: "Ease off?", type: "single", options: [{ label: "Yes" }] } },
    ]);
    complete.mockRejectedValueOnce(new Error("network"));
    const onPlanChange = vi.fn();
    await openCoach(onPlanChange);
    await tap("Yes");
    await tap("Send to coach");
    complete.mockResolvedValueOnce(`Done. ${ADJUST}`);
    await tap("Try again");
    expect(onPlanChange).toHaveBeenCalledTimes(1);
  });
});

describe("what ConjureOS says in place of an answer (ConjureOS bug hunt D11, review L5 and L6)", () => {
  const DANGER = "If you are in danger or thinking about hurting yourself, please call your local emergency number or a crisis line now (988 in the US), or talk to someone you trust.";
  const SUSPENDED = "This account is suspended for breaking the ConjureOS rules. Think this is a mistake? Write to support@conjureos.com.";
  const TERMS = "Open ConjureOS to read and accept the Terms of Service, then try again.";
  const ask = async (text: string) => {
    type(draft(), text);
    await tap("Send");
  };
  const comeBack = async () => {
    await leave();
    await openCoach();
  };

  it("stays with the message for someone in danger, on the way back and after more is said, and never goes to the AI", async () => {
    complete.mockRejectedValueOnce(new Error(`Claude declined this request (self_harm). ${DANGER}`));
    await openCoach();
    await ask("I had a bad day");
    expect(container.querySelector("[role='alert']")?.textContent).toContain(DANGER);
    await comeBack();
    expect(container.textContent).toContain(DANGER);
    complete.mockResolvedValueOnce("I am here.");
    await ask("Hello");
    expect(said("assistant")).toEqual(["I am here."]);
    expect(container.textContent).toContain(DANGER);
    await comeBack();
    expect(container.textContent).toContain(DANGER);
    // The coach's own instructions have the same sentence, so what is read here is the conversation it is sent.
    const conversations = (complete.mock.calls as unknown as [{ messages: unknown }][]).map(([sent]) => sent.messages);
    expect(conversations).toHaveLength(2);
    expect(JSON.stringify(conversations)).not.toMatch(/in danger or thinking|declined/);
  });

  it("is there too when the AI could not be asked, for words that say it, and is not kept (live check, review 6)", async () => {
    complete.mockRejectedValue(new Error("network"));
    await openCoach();
    await ask("I'm not safe at home and I'm scared");
    expect(container.querySelector("[role='alert']")?.textContent).toMatch(/^If you are in danger .* someone you trust\. Couldn't reach the AI/);
    expect(button("Try again")).toBeDefined();
    expect(JSON.stringify(chat())).not.toContain("988");
    await ask("I'm scared of spiders");
    expect(container.querySelector("[role='alert']")?.textContent).toMatch(/^Couldn't reach the AI/);
  });

  it("goes once that message is answered", async () => {
    files["coach-chat.json"] = JSON.stringify([{ role: "user", content: "I had a bad day", said: `The AI declined to answer that. ${DANGER}` }]);
    complete.mockResolvedValueOnce("I am here.");
    await openCoach();
    await tap("Try again");
    expect(container.textContent).not.toContain(DANGER);
    expect(chat()).toEqual([{ role: "user", content: "I had a bad day" }, { role: "assistant", content: "I am here." }]);
  });

  it("offers no Try again to an account that is suspended, and goes when the account is back", async () => {
    complete.mockRejectedValueOnce(new Error(SUSPENDED));
    await openCoach();
    await ask("How am I doing?");
    for (const back of [false, true]) {
      if (back) await comeBack();
      expect(container.textContent).toContain(SUSPENDED);
      expect(button("Try again")).toBeUndefined();
    }
    complete.mockResolvedValueOnce("Well.");
    await ask("And now?");
    expect(container.textContent).not.toContain(SUSPENDED);
    expect(JSON.stringify(chat())).not.toContain("suspended");
  });

  it("offers Try again to someone who has the Terms to accept", async () => {
    complete.mockRejectedValueOnce(new Error(TERMS));
    await openCoach();
    await ask("How am I doing?");
    expect(container.textContent).toContain(TERMS);
    expect(button("Try again")).toBeTruthy();
  });
});

it("Leave it as is leaves it, whatever the answer holds, also when asked again", async () => {
  const onPlanChange = vi.fn();
  files["coach-chat.json"] = JSON.stringify([
    { role: "user", content: "my legs are dead" },
    { role: "assistant", content: "**Easier?**", proposal: { question: "Ease off?", type: "single", options: [{ label: "Yes" }] } },
  ]);
  complete.mockRejectedValueOnce(new Error("offline"));
  await openCoach(onPlanChange);
  expect(container.textContent).toContain("Easier?");
  expect(container.textContent).not.toContain("**");
  await tap("Leave it as is");
  complete.mockResolvedValueOnce(`Done, lighter squats. ${ADJUST}`);
  await tap("Try again");
  expect(complete).toHaveBeenCalledTimes(2);
  expect(plans).toEqual([]);
  expect(onPlanChange).not.toHaveBeenCalled();
  expect(container.textContent).toContain("Your plan stays as it is.");
});

describe("a check-in that calls for a change (F11)", () => {
  async function checkin(onPlanChange: (p: Plan) => void) {
    complete.mockImplementation(async (req: { system: string }) =>
      req.system.includes("check-in questions")
        ? '["w_difficulty","w_pain"]'
        : JSON.stringify({
            reply: "That was a tough one.",
            notes: [],
            summary: "",
            adjustment: { summary: "Lighter squats", changes: [{ op: "setReps", exerciseKey: "squat", reps: 8 }] },
          }),
    );
    const { CoachReflect } = await import("./CoachReflect");
    const session = { id: "s", date: "2026-10-05", planned: [], actual: [], reprompts: [], completedAt: "2026-10-05T10:00:00Z" };
    await render(<CoachReflect session={session as never} onDone={() => {}} onPlanChange={onPlanChange} />);
    await tap("5");
    await tap("Send to coach");
  }

  it("asks, and changes nothing until Apply", async () => {
    const onPlanChange = vi.fn();
    await checkin(onPlanChange);
    expect(container.textContent).toMatch(/Lighter squats/);
    expect(container.textContent).toMatch(/Squat: 10 to 8 reps/);
    expect(container.textContent).not.toMatch(/Plan updated/);
    expect(plans).toEqual([]);

    await tap("Apply");
    expect(plans.at(-1)!.program!.workouts[0]!.workout.exercises[0]!.sets[0]!.reps).toBe(8);
    expect(onPlanChange).toHaveBeenCalledTimes(1);
    expect(container.textContent).toMatch(/Plan updated: Lighter squats/);
    expect(button("Done")).toBeTruthy();
  });

  it("Leave it leaves it", async () => {
    const onPlanChange = vi.fn();
    await checkin(onPlanChange);
    await tap("Leave it");
    expect(plans).toEqual([]);
    expect(onPlanChange).not.toHaveBeenCalled();
    expect(button("Apply")).toBeUndefined();
    expect(button("Done")).toBeTruthy();
  });
});
