// @vitest-environment jsdom
/** The guided player, tapped through the way a person uses it. */
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getRepository } from "../data/repository";
import { normalizeExerciseKey } from "../features/explainers/normalizeKey";
import { button, field, freshDevice, mount, settle, tap, text, touch, typeIn, unmount, until } from "../testing/screen";
import type { Exercise, Plan, Workout, WorkoutSession } from "../types";
import { WorkoutRunner } from "./WorkoutRunner";

vi.mock("../features/plan/planService", async (orig) => ({
  ...(await orig<typeof import("../features/plan/planService")>()),
  recordSessionAndAdapt: async (plan: unknown, s: WorkoutSession) => {
    await (await getRepository()).saveWorkoutSession(s);
    return plan;
  },
}));

beforeEach(() => void freshDevice());
afterEach(async () => {
  await unmount();
  vi.useRealTimers();
});

const PRESS: Workout = {
  id: "w1",
  name: "Dumbbell Upper",
  kind: "strength",
  exercises: [
    {
      id: "e1",
      name: "Dumbbell Press",
      sets: [
        { reps: 10, durationSec: null, restSec: 0, weightKg: 20 },
        { reps: 10, durationSec: null, restSec: 0, weightKg: 20 },
      ],
    },
  ],
};

const show = (workout: Workout, over: Partial<Parameters<typeof WorkoutRunner>[0]> = {}) =>
  mount(
    <WorkoutRunner workout={workout} plan={null} units="metric" onPlanChange={() => {}} onExit={() => {}} {...over} />,
  );

describe("recording a set", () => {
  it("records the weight that was typed, point or comma (bug hunt D8 F3)", async () => {
    await show(PRESS);
    await tap("Start workout");
    await typeIn(field("Weight"), "17.5", true);
    await tap("Done set");
    await typeIn(field("Weight"), "62,5", true);
    await tap("Finish");
    expect(text()).toContain("10 × 17.5 kg");
    expect(text()).toContain("10 × 62.5 kg");
    await until(() => expect(text()).toContain("Dumbbell Press: 62.5 kg"));
  });

  it("starts each set from its own numbers, not the text left in the field", async () => {
    await show(PRESS);
    await tap("Start workout");
    await typeIn(field("Weight"), "17.5", true);
    await tap("Done set");
    expect(field("Weight").value).toBe("20");
    expect(button("Finish")).toBeDefined();
  });
});

describe("in pounds (bug hunt D8 F15)", () => {
  it("shows, takes and sums pounds, and saves kilograms", async () => {
    const onPlanChange = vi.fn();
    await show(PRESS, { units: "imperial", onPlanChange });
    expect(text()).toContain("2 × 10 @ 44 lb");
    await tap("Start workout");
    expect(text()).toContain("Weight (lb)");
    expect(field("Weight").value).toBe("44");
    await typeIn(field("Weight"), "135", true);
    await tap("Plate calculator");
    expect(text()).toContain("Per side (45 lb bar): 45");
    await tap("Done set");
    await typeIn(field("Weight"), "137.5", true);
    await tap("Finish");
    expect(text()).toContain("10 × 135 lb");
    expect(text()).toContain("10 × 137.5 lb");
    expect(text()).toContain("2725 lb");
    expect(text()).not.toMatch(/\d kg/);
    await tap("Continue");
    await tap("Skip");
    const [saved] = await (await getRepository()).listWorkoutSessions(5);
    expect(saved!.byExercise![0]!.sets[0]!.weightKg).toBeCloseTo(61.235, 3);
  });

  it("suggests the next step up in pounds", async () => {
    await show(PRESS, { units: "imperial" });
    await tap("Start workout");
    await typeIn(field("Weight"), "135", true);
    await tap("Done set");
    await tap("Finish");
    await tap("Continue");
    await tap("Skip");
    await unmount();
    await show({ ...PRESS, exercises: [{ ...PRESS.exercises[0]!, sets: [PRESS.exercises[0]!.sets[0]!] }] }, { units: "imperial" });
    await tap("Start workout");
    await until(() => expect(text()).toContain("Last time: 10 × 44 lb"));
    expect(text()).toContain("Try 49 lb");
  });
});

const circuit = (...exercises: [string, Exercise["sets"]][]): Workout => ({
  id: "w2",
  name: "Circuit",
  exercises: exercises.map(([name, sets], i) => ({ id: `x${i}`, name, sets })),
});
const timed = (durationSec: number, restSec = 0) => ({ reps: null, durationSec, restSec });
const useClock = () => vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
const pass = async (sec: number) => {
  await act(async () => void vi.advanceTimersByTime(sec * 1000));
  await settle();
};
/** The phone sleeps for `sec`: nothing ticks, then the screen comes back on. */
const sleep = async (sec: number) => {
  vi.setSystemTime(Date.now() + sec * 1000);
  await act(async () => void document.dispatchEvent(new Event("visibilitychange")));
};
const hold = async () => {
  await tap(/^Pause/);
  await act(async () => void button("Hold to finish")!.dispatchEvent(new Event("pointerdown", { bubbles: true })));
  await act(async () => void (await new Promise((r) => setTimeout(r, 900))));
};

describe("what a timed set saves (bug hunt D8 F7)", () => {
  it("saves the time held, the whole time when it runs out, and nothing when skipped", async () => {
    useClock();
    await show(circuit(["Plank", [timed(60), timed(60)]], ["Jumping Jacks", [timed(40), timed(40)]]));
    await tap("Start workout");
    await pass(20);
    await tap(/^Done/);
    await tap("Skip");
    await pass(40.5);
    expect(text()).toContain("Set 4 / 4");
    await tap("Skip");
    const sets = [...document.querySelectorAll(".summary-set")].map((x) => x.textContent);
    expect(sets).toEqual(["20s", "40s"]);
  });

  it("goes to the summary when the last timed set runs out", async () => {
    useClock();
    await show(circuit(["Plank", [timed(30)]]));
    await tap("Start workout");
    await pass(31);
    expect(text()).toContain("Nice work!");
    expect(document.querySelector(".summary-set")!.textContent).toBe("30s");
  });

  it("does not save the set on screen when the workout is ended from Pause, or when it is skipped", async () => {
    await show(circuit(["Squats", [{ reps: 15, durationSec: null, restSec: 0 }, { reps: 15, durationSec: null, restSec: 0 }, { reps: 15, durationSec: null, restSec: 0 }]]));
    await tap("Start workout");
    await tap("Done set");
    await tap("Skip");
    await hold();
    expect(document.querySelectorAll(".summary-set")).toHaveLength(1);
  });
});

const MILE = circuit(["1-mile run", [timed(600)]]);
const MILE_PLAN = {
  id: "p",
  mode: "get_fit",
  goals: [],
  startDate: "2026-12-01",
  endDate: "2027-02-01",
  safety: { ageBand: "18_39", pregnant: false, cardiacFlag: false, injuries: [], activityLevel: "moderate" },
  program: {
    workouts: [],
    benchmarks: [
      { id: "b1", name: "1-mile run", exerciseKey: normalizeExerciseKey("1-mile run"), metric: "durationSec", target: 480, unit: "sec", lowerIsBetter: true, baseline: null, history: [] },
    ],
  },
} as unknown as Plan;
const MILE_TEST = { plan: MILE_PLAN, isBenchmark: true, benchmarkId: "b1", benchmarkIds: ["b1"] };
const summarySets = () => [...document.querySelectorAll(".summary-set")].map((x) => x.textContent);

describe("a mile", () => {
  /** Run it for `sec`, as a test or in training, and save it. */
  async function run(sec: number, test: boolean) {
    await show(MILE, test ? MILE_TEST : { plan: MILE_PLAN });
    await tap("Start workout");
    if (test) {
      await pass(30); // getting ready
      expect(text()).toContain("0:00");
      await tap(/^Start$/);
    }
    await pass(sec);
    await tap("Finish");
    await until(() => expect(text()).toContain("Choose a set"));
    await settle();
    const record = /New PR, 1-mile run: [\d:]+/.exec(text())?.[0] ?? null;
    const shown = summarySets();
    await tap("Continue");
    await tap("Skip");
    await until(() => expect(text()).toContain("A quick word with your coach"));
    await settle();
    const told = text().includes("New PR today");
    const [s] = await (await getRepository()).listWorkoutSessions(1);
    expect(s!.byExercise![0]!.sets[0]!.durationSec).toBe(sec);
    await unmount();
    return { record, shown, told };
  }

  it("is timed with a stopwatch as a test, and the faster one is the record, in the check-in too (bug hunt D8 F7, S6)", async () => {
    useClock();
    await (await getRepository()).savePlan(MILE_PLAN);
    for (const [sec, clock, record] of [[500, "8:20", true], [520, "8:40", false], [490, "8:10", true]] as const) {
      expect(await run(sec, true)).toEqual({
        record: record ? `New PR, 1-mile run: ${clock}` : null,
        shown: [clock],
        told: record,
      });
    }
  });

  it("given up early in training is no record, and none to beat (bug hunt D8 S7)", async () => {
    useClock();
    await (await getRepository()).savePlan(MILE_PLAN);
    expect(await run(125, false)).toEqual({ record: null, shown: ["2:05"], told: false });
    expect((await run(500, true)).record).toBe("New PR, 1-mile run: 8:20");
    expect(await run(125, false)).toEqual({ record: null, shown: ["2:05"], told: false });
    expect((await run(480, true)).record).toBe("New PR, 1-mile run: 8:00");
  });
});

describe("a timed effort that has run is not thrown away (bug hunt D8 M2)", () => {
  it("is kept by Hold to finish", async () => {
    useClock();
    const onExit = vi.fn();
    await show(MILE, { ...MILE_TEST, onExit });
    await tap("Start workout");
    await tap(/^Start$/);
    await pass(500);
    await hold();
    // Done, or given up? A short time would be a record.
    expect(text()).toContain("Save 8:20 for 1-mile run?");
    await tap("Save it");
    expect(onExit).not.toHaveBeenCalled();
    expect(summarySets()).toEqual(["8:20"]);
  });

  it("is left out when the person says it was given up, and the rest is kept (bug hunt D8, second review)", async () => {
    useClock();
    const both = { ...MILE, exercises: [{ id: "x0", name: "Push-ups", sets: [{ reps: 12, durationSec: null, restSec: 0 }] }, ...MILE.exercises] };
    await show(both, MILE_TEST);
    await tap("Start workout");
    await tap("Done set");
    await tap(/^Start$/);
    await pass(120);
    await hold();
    await tap("Cancel");
    expect(text()).toContain("Paused");
    await act(async () => void button("Hold to finish")!.dispatchEvent(new Event("pointerdown", { bubbles: true })));
    await act(async () => void (await new Promise((r) => setTimeout(r, 900))));
    await tap("Leave it out");
    expect(summarySets()).toEqual(["12 reps"]);
  });

  it("is not a countdown that has only just begun by itself", async () => {
    useClock();
    await show(circuit(["Squats", [{ reps: 15, durationSec: null, restSec: 0 }]], ["Plank", [timed(60)]]));
    await tap("Start workout");
    await tap("Done set");
    await pass(2);
    await hold();
    expect(summarySets()).toEqual(["15 reps"]);
  });

  it("is kept by Hold to finish on a countdown too", async () => {
    useClock();
    await show(circuit(["Squats", [{ reps: 15, durationSec: null, restSec: 0 }]], ["Plank", [timed(60)]]));
    await tap("Start workout");
    await tap("Done set");
    await pass(50);
    await hold();
    expect(summarySets()).toEqual(["15 reps", "50s"]);
  });

  it("is asked about by Skip and by Reset, and the stopwatch goes on meanwhile", async () => {
    useClock();
    const onExit = vi.fn();
    await show(MILE, { ...MILE_TEST, onExit });
    await tap("Start workout");
    await tap(/^Start$/);
    await pass(500);
    await tap("Reset");
    await pass(10);
    expect(text()).toContain("8:30 on the stopwatch will not be saved.");
    await tap("Keep going");
    await tap("Skip");
    await pass(10);
    await tap("Keep going");
    expect(text()).toContain("8:40");
    await tap("Reset");
    expect(text()).toContain("8:40 on the stopwatch");
    await act(async () => void document.querySelector<HTMLButtonElement>(".btn.danger")!.click());
    expect(document.querySelector(".timer")!.textContent).toBe("0:00");
    await tap(/^Start$/);
    await pass(5);
    await tap("Skip");
    await tap("Skip it");
    expect(onExit).toHaveBeenCalled();
  });

  it("says before finishing that what was typed for the set on screen is not saved yet", async () => {
    await show(PRESS);
    await tap("Start workout");
    await tap("Done set");
    await tap(/^Pause/);
    expect(text()).not.toContain("saved when you tap Done set");
    await tap("Resume");
    await typeIn(field("Reps"), "8", true);
    await tap(/^Pause/);
    expect(text()).toContain("The set you are on is saved when you tap Done set");
  });
});

describe("the second tap of a double tap (bug hunt D8 L39)", () => {
  const unhurried = () => act(async () => void (await new Promise((r) => setTimeout(r, 320))));

  it("does not reach the button that takes the first one's place", async () => {
    const set = { reps: 10, durationSec: null, restSec: 60 };
    await show(circuit(["Squats", [set, set]], ["Plank", [timed(30)]]));
    await unhurried();
    expect(await touch("Start workout")).toBe(true);
    expect(await touch("Done set")).toBe(false);
    expect(text()).toContain("Set 1 of 2");

    await unhurried();
    expect(await touch("Done set")).toBe(true);
    expect(text()).toContain("REST");
    for (const next of ["Skip", /^Pause$/]) expect(await touch(next)).toBe(false);
    expect(text()).toContain("REST");
    expect(button("Resume")).toBeUndefined();

    await unhurried();
    await touch(/^Pause$/);
    await touch("Resume");
    expect(button("Resume")).toBeDefined();
    await unhurried();
    await touch("Resume");
    expect(button("Resume")).toBeUndefined();

    await unhurried();
    await touch("Skip");
    await touch("Done set");
    expect(text()).toContain("Set 2 of 2");
  });

  it("does not stop a stopwatch the first one started, or save what the last set opened", async () => {
    useClock();
    await show(MILE, MILE_TEST);
    await tap("Start workout");
    await unhurried();
    await touch(/^Start$/);
    await pass(5);
    await touch("Finish");
    expect(button("Reset")).toBeDefined(); // it is running
    await unhurried();
    await touch("Finish");
    expect(text()).toContain("Choose a set");
    await touch("Continue");
    expect(text()).toContain("Choose a set");
    await unhurried();
    await touch("Continue");
    expect(text()).toContain("Calories burned");
  });

  it("is not a keyboard's, or one on the tab bar", async () => {
    await show(PRESS);
    await unhurried();
    await touch("Start workout");
    await tap("Done set");
    expect(text()).toContain("Set 2 of 2");
    const nav = document.body.appendChild(document.createElement("nav"));
    nav.innerHTML = "<button>Home</button>";
    expect(await touch("Home")).toBe(true);
    nav.remove();
  });
});

describe("the clock (bug hunt D8 F19)", () => {
  it("leaves a pause out of the time, and catches a rest up after sleep", async () => {
    useClock();
    await show(circuit(["Squats", [{ reps: 15, durationSec: null, restSec: 60 }, { reps: 15, durationSec: null, restSec: 0 }]]));
    await tap("Start workout");
    await pass(30);
    await tap("Done set");
    await pass(10);
    expect(text()).toContain("0:50");
    await tap(/^Pause/);
    await pass(3600);
    await tap("Resume");
    expect(text()).toContain("0:50");
    await sleep(55);
    expect(text()).toContain("Set 2 of 2");
    await tap("Finish");
    await tap("Continue");
    await tap("Skip");
    const [s] = await (await getRepository()).listWorkoutSessions(1);
    expect(s!.durationSec).toBe(95);
  });

  it("a rest ends on time, and is heard, with the app behind Home", async () => {
    // The phone tells an app behind Home that it is hidden, as a browser tab is
    // (ConjureOS bug hunt d14). Its clock and its sound go on there.
    useClock();
    const heard: number[] = [];
    const osc = () => ({ frequency: { set value(hz: number) { heard.push(hz); } }, connect: (n: unknown) => n, start() {}, stop() {} });
    const gain = () => ({ gain: { value: 0, exponentialRampToValueAtTime() {} }, connect: (n: unknown) => n });
    vi.stubGlobal("AudioContext", function () {
      return { state: "running", currentTime: 0, destination: {}, createOscillator: osc, createGain: gain, resume() {} };
    });
    const turn = (to: "hidden" | "visible") =>
      act(async () => {
        Object.defineProperty(document, "visibilityState", { value: to, configurable: true });
        document.dispatchEvent(new Event("visibilitychange"));
      });
    try {
      await show(circuit(["Squats", [{ reps: 15, durationSec: null, restSec: 60 }, { reps: 15, durationSec: null, restSec: 0 }]]));
      await tap("Start workout");
      await tap("Done set");
      await pass(20);
      await turn("hidden");
      await pass(39);
      expect(heard).not.toContain(880);
      await pass(1.5);
      expect(heard.filter((hz) => hz === 880)).toHaveLength(1);
      await turn("visible");
      expect(text()).toContain("Set 2 of 2");
      expect(heard.filter((hz) => hz === 880)).toHaveLength(1);
    } finally {
      vi.unstubAllGlobals();
      delete (document as { visibilityState?: unknown }).visibilityState;
    }
  });

  it("asks for the screen to stay on, again after it slept, and not while paused", async () => {
    const release = vi.fn(async () => {});
    const request = vi.fn(async () => ({ released: false, release }));
    Object.defineProperty(navigator, "wakeLock", { configurable: true, value: { request } });
    await show(circuit(["Squats", [{ reps: 15, durationSec: null, restSec: 0 }]]));
    expect(request).not.toHaveBeenCalled();
    await tap("Start workout");
    expect(request).toHaveBeenCalledTimes(1);
    await tap(/^Pause/);
    expect(release).toHaveBeenCalledTimes(1);
    await tap("Resume");
    expect(request).toHaveBeenCalledTimes(2);
    Reflect.deleteProperty(navigator, "wakeLock");
  });
});

describe("a set recorded wrong", () => {
  it("can be changed or taken out before the workout is saved (bug hunt D8 F3)", async () => {
    await show(PRESS);
    await tap("Start workout");
    await tap("Done set");
    await tap("Finish");
    await tap("Change Dumbbell Press, set 1");
    await typeIn(field("Weight"), "22,5", true);
    await tap(/^Save$/);
    expect(text()).toContain("10 × 22.5 kg");
    await tap("Change Dumbbell Press, set 2");
    await tap("Remove this set");
    await tap("Continue");
    await tap("Skip");
    const [s] = await (await getRepository()).listWorkoutSessions(1);
    expect(s!.byExercise![0]!.sets.map((x) => x.weightKg)).toEqual([22.5]);
  });

  it("takes more than 59 seconds as typed (bug hunt D8 S2)", async () => {
    useClock();
    await show(circuit(["Plank", [timed(60)]]));
    await tap("Start workout");
    await pass(61);
    for (const [min, sec, shown] of [["0", "90", "1:30"], ["1", "75", "2:15"], ["", "45", "45s"]] as const) {
      await tap("Change Plank, set 1");
      await typeIn(field("Minutes"), min);
      await typeIn(field("Seconds"), sec);
      await tap(/^Save$/);
      expect(summarySets()).toEqual([shown]);
    }
  });
});
