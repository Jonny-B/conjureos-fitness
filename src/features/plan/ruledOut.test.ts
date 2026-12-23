/**
 * Bug hunt D8 M1: a plan saved before the check knew a name (or by an older
 * version on another device) holds what its own injuries rule out. Nothing in
 * it changes, starts, grows or is copied until the person says OK to the list.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Plan, WorkoutSession } from "../../types";

const complete = vi.fn(async (_req: { system: string }) => "{}");
vi.mock("../../bridge/ai", async (orig) => ({
  ...(await orig<typeof import("../../bridge/ai")>()),
  complete: (r: { system: string }) => complete(r),
  isAiAvailable: () => true,
}));
vi.mock("../healthConsent", async (orig) => ({
  ...(await orig<typeof import("../healthConsent")>()),
  healthConsentOnFile: async () => true,
  healthAgreementOnFile: async () => "2026-10-01T00:00:00.000Z",
  stillCollecting: () => true,
}));

import { getRepository, __resetRepository } from "../../data/repository";
import { adjustPlan } from "./analyze";
import { calibrateIfDue, fitPlanToSafety, recordSessionAndAdapt, startNextGroup } from "./planService";
import { refitPlan, ruledOutIn } from "./refit";
import { validateProgram } from "./validate";

const AT = "2026-10-05T10:00:00.000Z";
const set = (reps: number) => ({ reps, durationSec: null, restSec: 60 });
const day = (id: string, group: number, names: string[]) => ({
  id,
  group,
  workout: { id: `w-${id}`, name: id, exercises: names.map((name, i) => ({ id: `${id}-${i}`, name, sets: [set(10)] })) },
});
const OLD: Plan = {
  id: "p1", mode: "get_fit", durationWeeks: 4, startDate: "2026-10-01", endDate: "2026-10-28", goals: [],
  safety: { ageBand: "18_39", pregnant: false, cardiacFlag: false, injuries: ["shoulder"], activityLevel: "active" },
  liability: { acknowledged: true, acceptedAt: "2026-10-01T00:00:00Z" },
  createdAt: "2026-10-01T00:00:00Z",
  program: {
    workouts: [
      { ...day("Test", 1, ["Pushups"]), isBenchmark: true, benchmarkId: "b", benchmarkIds: ["b"], completedAt: AT },
      { ...day("Upper", 2, ["Pushups", "Rows"]), completedAt: AT },
      { ...day("Legs", 2, ["Squats"]), completedAt: AT },
    ],
    benchmarks: [
      { id: "b", exerciseKey: "pushups", name: "Pushups", metric: "reps", baseline: 12, target: 40, unit: "reps", history: [{ at: AT, value: 12 }] },
    ],
    currentGroup: 2,
  },
};
const LIST = [
  "Test: Bodyweight Squats instead of Pushups.",
  "Upper: Bodyweight Squats instead of Pushups.",
  "Your Pushups target becomes 30 reps of Bodyweight Squats, measured from scratch.",
];
const stored = async () => (await getRepository()).getPlan();
const session = (id: string, over: Partial<WorkoutSession> = {}): WorkoutSession => ({
  id, date: "2026-10-06", planned: [], actual: [], reprompts: [], completedAt: `2026-10-06T10:00:0${id}.000Z`, ...over,
});

beforeEach(async () => {
  __resetRepository();
  complete.mockClear();
  complete.mockResolvedValue("{}");
  await (await getRepository()).savePlan(structuredClone(OLD));
});

describe("ruledOutIn", () => {
  it("names the changes refitPlan makes and the workouts that wait", () => {
    const r = ruledOutIn(OLD)!;
    expect(r.changes).toEqual(LIST);
    expect(r.changes).toEqual(refitPlan(OLD, OLD.safety).changes);
    expect([...r.waiting]).toEqual(["Test", "Upper"]);
  });

  it("is null for a plan that fits, one without injuries and one without answers", () => {
    expect(ruledOutIn({ ...OLD, safety: { ...OLD.safety, injuries: ["knee"] }, program: { ...OLD.program!, workouts: [OLD.program!.workouts[0]!] } })).toBeNull();
    expect(ruledOutIn({ ...OLD, safety: { ...OLD.safety, injuries: [] } })).toBeNull();
    expect(ruledOutIn({ ...OLD, safety: undefined as never })).toBeNull();
    expect(ruledOutIn(null)).toBeNull();
  });

  it("a target nothing is named after still leaves one, and no workout empty", () => {
    const plan = structuredClone(OLD);
    plan.program!.benchmarks[0]!.exerciseKey = "max pushups";
    plan.program!.benchmarks[0]!.name = "Max pushups";
    for (const workouts of [plan.program!.workouts, plan.program!.workouts.map(({ benchmarkId: _a, benchmarkIds: _b, ...w }) => w)]) {
      const r = refitPlan({ ...plan, program: { ...plan.program!, workouts } }, plan.safety);
      expect(validateProgram(r.program!, "get_fit", ["shoulder"])).toEqual([]);
      expect(r.program!.workouts.every((w) => w.workout.exercises.length > 0)).toBe(true);
    }
  });
});

describe("until the person says OK", () => {
  it("the AI cannot add to it, and the person is told why", () => {
    const more = adjustPlan(OLD, { summary: "", changes: [{ op: "setReps", exerciseKey: "pushups", reps: 25 }] });
    expect(more.program).toBeNull();
    expect(more.notDone.join(" ")).toMatch(/Open the Plan tab/);
    const swap = adjustPlan(OLD, { summary: "", changes: [{ op: "swap", exerciseKey: "rows", toName: "Pushups" }] });
    expect(swap.program).toBeNull();
    // Nor to something else in the same plan: it would be saved with the rest.
    expect(adjustPlan(OLD, { summary: "", changes: [{ op: "setReps", exerciseKey: "squats", reps: 12 }] }).program).toBeNull();
  });

  it("a change that takes it out is fine", () => {
    const plan = structuredClone(OLD);
    plan.program!.workouts.shift();
    plan.program!.benchmarks[0] = { ...plan.program!.benchmarks[0]!, exerciseKey: "squats", name: "Squats" };
    const { program } = adjustPlan(plan, { summary: "", changes: [{ op: "swap", exerciseKey: "pushups", toName: "Dead Bug" }] });
    expect(program!.workouts[0]!.workout.exercises[0]!.name).toBe("Dead Bug");
  });

  it("a plan from before the safety questions can still be adjusted", () => {
    const { program } = adjustPlan(
      { ...OLD, safety: undefined as never },
      { summary: "", changes: [{ op: "setReps", exerciseKey: "pushups", reps: 12 }] },
    );
    expect(program).not.toBeNull();
  });

  it("the next group is not made, and nothing is paid for", async () => {
    const next = await startNextGroup(OLD);
    expect(complete).not.toHaveBeenCalled();
    expect(next).toEqual(OLD);
    expect(await stored()).toEqual(OLD);
  });

  it("a finished workout is still kept and ticked, and the AI's turn waits", async () => {
    const plan = structuredClone(OLD);
    delete plan.program!.workouts[2]!.completedAt;
    await (await getRepository()).savePlan(structuredClone(plan));
    for (const id of ["1", "2"]) await (await getRepository()).saveWorkoutSession(session(id));
    const after = await recordSessionAndAdapt(plan, session("3"), { programWorkoutId: "Legs" });
    expect(complete).not.toHaveBeenCalled();
    expect(after!.program!.workouts[2]!.completedAt).toBeTruthy();
    expect(after!.program!.analyzedAt).toBeUndefined();
    // Once it is OK, the pass that waited runs after the next workout.
    const ok = (await fitPlanToSafety(after!, LIST))!;
    await recordSessionAndAdapt(ok, session("4"));
    expect(complete).toHaveBeenCalledTimes(1);
  });
});

describe("answers that mean no workouts, on a plan that has them (review 2 M1)", () => {
  it.each([{ pregnant: true }, { cardiacFlag: true }])("%o: everything waits, and nothing is made or grown", async (said) => {
    const plan = structuredClone(OLD);
    plan.safety = { ...plan.safety, injuries: [], ...said };
    plan.program!.calibrationDue = true;
    await (await getRepository()).savePlan(structuredClone(plan));
    const r = ruledOutIn(plan)!;
    expect(r.noWorkouts).toBe(true);
    expect([...r.waiting]).toEqual(["Test", "Upper", "Legs"]);
    await startNextGroup(plan);
    await calibrateIfDue(plan);
    for (const id of ["1", "2", "3"]) await recordSessionAndAdapt(plan, session(id));
    expect(complete).not.toHaveBeenCalled();
    expect(await stored()).toEqual(plan);
    const more = adjustPlan(plan, { summary: "", changes: [{ op: "setReps", exerciseKey: "squats", reps: 20 }] });
    expect(more.program).toBeNull();
    expect(more.notDone.join(" ")).toMatch(/Plan tab/);
  });

  it("a plan built again since, without workouts, has nothing to wait for", () => {
    const safety = { ...OLD.safety, pregnant: true };
    expect(ruledOutIn({ ...OLD, mode: "logging_only", safety, program: undefined })).toBeNull();
  });
});

describe("OK", () => {
  it("saves exactly the list, keeps the progress, and is asked once", async () => {
    const next = (await fitPlanToSafety(OLD, LIST))!;
    expect(await stored()).toEqual(next);
    expect(next.id).toBe("p1");
    expect(next.program!.workouts.map((w) => [w.id, w.completedAt])).toEqual(OLD.program!.workouts.map((w) => [w.id, w.completedAt]));
    expect(next.program!.workouts[1]!.workout.exercises.map((e) => e.name)).toEqual(["Bodyweight Squats", "Rows"]);
    expect(ruledOutIn(next)).toBeNull();
    expect((await startNextGroup(next))!.program!.currentGroup).toBe(3);
  });

  it("saves nothing the person has not read: the stored plan changed meanwhile", async () => {
    const other = structuredClone(OLD);
    other.program!.workouts[2]!.workout.exercises.push({ id: "x", name: "Pull-ups", sets: [set(5)] });
    await (await getRepository()).savePlan(structuredClone(other));
    expect(await fitPlanToSafety(OLD, LIST)).toEqual(other);
    expect(await stored()).toEqual(other);
  });
});

describe("sizing the workouts to the first result (nit 5)", () => {
  const fresh = (): Plan => {
    const p = structuredClone(OLD);
    p.safety.injuries = [];
    p.program!.benchmarks[0] = { ...p.program!.benchmarks[0]!, baseline: null, history: [] };
    p.program!.currentGroup = 1;
    for (const w of p.program!.workouts) delete w.completedAt;
    return p;
  };
  const tested = session("1", {
    benchmarkIds: ["b"],
    byExercise: [{ exerciseKey: "pushups", name: "Pushups", sets: [{ reps: 22, startedAt: AT, completedAt: AT }] }],
  });

  it("is marked when the result is saved, and unmarked once it is done", async () => {
    const seen: Plan[] = [];
    const plan = fresh();
    await (await getRepository()).savePlan(structuredClone(plan));
    const after = await recordSessionAndAdapt(plan, tested, { programWorkoutId: "Test", onSaved: (p) => seen.push(p) });
    expect(seen[0]!.program!.calibrationDue).toBe(true);
    expect(complete).toHaveBeenCalledTimes(1);
    expect(after!.program!.calibrationDue).toBeUndefined();
    expect((await stored())!.program!.calibrationDue).toBeUndefined();
  });

  it("is picked up on the next open when the app was closed in between, once", async () => {
    const plan = fresh();
    plan.program!.benchmarks[0]!.baseline = 22;
    plan.program!.calibrationDue = true;
    await (await getRepository()).savePlan(structuredClone(plan));
    complete.mockResolvedValue(JSON.stringify({ summary: "x", changes: [{ op: "setReps", exerciseKey: "squats", reps: 6 }] }));
    const [a, b] = await Promise.all([calibrateIfDue(plan), calibrateIfDue(plan)]);
    expect(complete).toHaveBeenCalledTimes(1);
    expect(a!.program!.workouts[2]!.workout.exercises[0]!.sets[0]!.reps).toBe(6);
    expect(b).toEqual(a);
    expect(a!.program!.calibrationDue).toBeUndefined();
    await calibrateIfDue(a!);
    expect(complete).toHaveBeenCalledTimes(1);
  });

  it("is done once the AI answered, also when nobody can read the answer (review 2 nit 4)", async () => {
    const plan = fresh();
    plan.program!.benchmarks[0]!.baseline = 22;
    plan.program!.calibrationDue = true;
    await (await getRepository()).savePlan(structuredClone(plan));
    complete.mockResolvedValueOnce("Sorry, I can't do that.");
    const next = await calibrateIfDue(plan);
    expect(next!.program!.calibrationDue).toBeUndefined();
    expect(next!.program!.workouts).toEqual(plan.program!.workouts);
    expect((await stored())!.program!.calibrationDue).toBeUndefined();
  });

  it("stays due when the AI could not be asked, and while the plan waits for an OK", async () => {
    const plan = fresh();
    plan.program!.benchmarks[0]!.baseline = 22;
    plan.program!.calibrationDue = true;
    await (await getRepository()).savePlan(structuredClone(plan));
    complete.mockRejectedValueOnce(new Error("offline"));
    expect((await calibrateIfDue(plan))!.program!.calibrationDue).toBe(true);
    expect((await stored())!.program!.calibrationDue).toBe(true);

    const waiting = { ...plan, safety: { ...plan.safety, injuries: ["shoulder"] } };
    await (await getRepository()).savePlan(structuredClone(waiting));
    complete.mockClear();
    expect((await calibrateIfDue(waiting))!.program!.calibrationDue).toBe(true);
    expect(complete).not.toHaveBeenCalled();
  });
});
