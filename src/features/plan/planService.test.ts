import { describe, it, expect, beforeEach } from "vitest";
import type { Plan, Profile, WorkoutProgram } from "../../types";
import { getRepository, __resetRepository } from "../../data/repository";
import { applyCoachPlanChange, commitNewPlan, decidePlanEdit, modifyPlanInPlace } from "./planService";
import { macrosForCalories, recommendGoals } from "../goals";
import { isAssumedWeight } from "../calories";

// A user who filled in the cog (real body stats) BEFORE ever making a plan.
const cogProfile: Profile = {
  sex: "male",
  age: 45,
  heightCm: 180,
  weightKg: 85,
  activityLevel: "very_active",
  direction: "lose",
  goalWeightKg: 78,
  units: "imperial",
};

const plan: Plan = {
  id: "p1",
  mode: "both",
  durationWeeks: 2,
  startDate: "2026-07-22",
  endDate: "2026-08-04",
  goals: [],
  targets: { dailyCalories: 2100, protein: 150, carbs: 200, fat: 70 },
  safety: { ageBand: "40_59", pregnant: false, cardiacFlag: false, injuries: [], activityLevel: "very_active" },
  liability: { acknowledged: true, acceptedAt: "2026-07-22T00:00:00Z" },
  createdAt: "2026-07-22T00:00:00Z",
};

describe("commitNewPlan preserves pre-plan profile data", () => {
  beforeEach(() => {
    __resetRepository();
  });

  it("keeps existing cog body stats when the wizard body carries them (prefill)", async () => {
    // The wizard prefills from the profile, so its body mirrors the cog values.
    const res = await commitNewPlan(plan, {
      body: {
        sex: "male",
        age: 45,
        heightCm: 180,
        weightKg: 85,
        goalWeightKg: 78,
        activityLevel: "very_active",
        direction: "lose",
        units: "imperial",
      },
      currentProfile: cogProfile,
      currentGoals: { calories: 0, protein: 0, carbs: 0, fat: 0 },
    });
    expect(res.profile).toMatchObject({
      sex: "male",
      age: 45,
      heightCm: 180,
      weightKg: 85,
      goalWeightKg: 78,
      activityLevel: "very_active",
      direction: "lose",
      units: "imperial",
    });
    // …and it's actually persisted, not just returned.
    const repo = await getRepository();
    expect((await repo.getProfile())?.sex).toBe("male");
    expect((await repo.getProfile())?.age).toBe(45);
  });

  it("marks a profile as nobody's numbers until a weight is given (bug hunt D8 M1, S5)", async () => {
    const goals = { calories: 0, protein: 0, carbs: 0, fat: 0 };
    const none = await commitNewPlan(plan, { currentProfile: null, currentGoals: goals });
    expect(none.profile!.placeholderStats).toBe(true);
    const aged = await commitNewPlan(plan, { body: { age: 45, units: "imperial" }, currentProfile: null, currentGoals: goals });
    expect(aged.profile).toMatchObject({ age: 45, units: "imperial", placeholderStats: true });
    const edited = await modifyPlanInPlace(plan, { age: 46 }, {}, { currentProfile: aged.profile, currentGoals: goals });
    expect(edited.profile).toMatchObject({ age: 46, placeholderStats: true });
    const weighed = await modifyPlanInPlace(plan, { weightKg: 70 }, {}, { currentProfile: edited.profile, currentGoals: goals });
    expect(weighed.profile!.placeholderStats).toBe(false);
    expect(isAssumedWeight([], weighed.profile)).toBe(false);
  });

  it("never overwrites a cog field the wizard body leaves undefined", async () => {
    // e.g. a "get fit" (workouts-only) plan collects no sex/height/weight.
    const res = await commitNewPlan(plan, {
      body: { age: 45, activityLevel: "very_active" },
      currentProfile: cogProfile,
      currentGoals: { calories: 0, protein: 0, carbs: 0, fat: 0 },
    });
    // Untouched fields survive from the existing profile.
    expect(res.profile).toMatchObject({
      sex: "male",
      heightCm: 180,
      weightKg: 85,
      goalWeightKg: 78,
      direction: "lose",
      units: "imperial",
    });
  });
});

// ── Editing a plan: the new-vs-modify decision ─────────────────────────
describe("decidePlanEdit", () => {
  const base: Plan = { ...plan, goalText: "lose weight and get better at the half murph" };

  it("forks a new plan when the goal text changes", () => {
    expect(decidePlanEdit(base, { mode: base.mode, goalText: "train for a 5k", startDate: base.startDate })).toBe("new");
  });
  it("forks a new plan when the mode changes", () => {
    expect(decidePlanEdit(base, { mode: "get_fit", goalText: base.goalText!, startDate: base.startDate })).toBe("new");
  });
  it("forks a new plan when the start date moves", () => {
    expect(decidePlanEdit(base, { mode: base.mode, goalText: base.goalText!, startDate: "2026-09-01" })).toBe("new");
  });
  it("modifies in place for anything else (same goal/mode/start)", () => {
    // Goal text differing only by whitespace/case is NOT a change.
    expect(decidePlanEdit(base, { mode: base.mode, goalText: "  Lose weight and get better at the HALF Murph ", startDate: base.startDate })).toBe("modify");
  });
  it("ignores goal text for legacy plans that never stored it", () => {
    const legacy: Plan = { ...plan }; // no goalText
    expect(decidePlanEdit(legacy, { mode: legacy.mode, goalText: "a freshly typed goal", startDate: legacy.startDate })).toBe("modify");
  });
});

// ── Editing a plan: modify in place ────────────────────────────────────
describe("modifyPlanInPlace", () => {
  beforeEach(() => __resetRepository());

  const workoutProgram: WorkoutProgram = {
    workouts: [
      {
        id: "pw1",
        isBenchmark: true,
        group: 1,
        completedAt: "2026-07-23T10:00:00Z",
        workout: { id: "w1", name: "Baseline", exercises: [] },
      },
    ],
    benchmarks: [
      { id: "b1", exerciseKey: "pushup", name: "Push-ups", metric: "reps", baseline: 20, target: 40, unit: "reps", history: [{ value: 20, at: "2026-07-23T10:00:00Z" }] },
    ],
    currentGroup: 1,
    groupsPerCycle: 4,
  };
  const both: Plan = { ...plan, program: workoutProgram };
  const cur: Profile = { sex: "male", age: 45, heightCm: 180, weightKg: 85, activityLevel: "very_active", direction: "lose", goalWeightKg: 78, units: "imperial" };

  it("recomputes the calorie target from an updated goal weight and moves stored Goals", async () => {
    const res = await modifyPlanInPlace(
      both,
      // Lowering the goal weight keeps direction=lose but the recompute still
      // runs; assert it produced a fresh, non-null target that persisted.
      { ...cur, direction: "lose", goalWeightKg: 70 },
      { endDate: both.endDate },
      { currentProfile: cur, currentGoals: { calories: 0, protein: 0, carbs: 0, fat: 0 } },
    );
    expect(res.plan.targets?.dailyCalories).not.toBeNull();
    expect(res.plan.targets?.dailyCalories).toBe(res.goals.calories);
    const repo = await getRepository();
    expect((await repo.getGoals()).calories).toBe(res.goals.calories);
  });

  it("keeps the plan id and the whole program (benchmarks + completedAt)", async () => {
    const res = await modifyPlanInPlace(
      both,
      cur,
      { endDate: "2026-08-11", durationWeeks: 3 },
      { currentProfile: cur, currentGoals: { calories: 0, protein: 0, carbs: 0, fat: 0 } },
    );
    expect(res.plan.id).toBe(both.id);
    expect(res.plan.endDate).toBe("2026-08-11");
    expect(res.plan.program?.workouts[0]?.completedAt).toBe("2026-07-23T10:00:00Z");
    expect(res.plan.program?.benchmarks[0]?.baseline).toBe(20);
    expect(res.plan.program?.currentGroup).toBe(1);
  });

  it("saves a new injury, and the workouts checked against it", async () => {
    const press = { id: "e1", name: "Shoulder Press", sets: [{ reps: 8, durationSec: null, restSec: 60 }] };
    const now: Plan = {
      ...both,
      program: { ...workoutProgram, workouts: [{ id: "t1", group: 2, workout: { id: "w2", name: "Upper", exercises: [press] } }] },
    };
    await modifyPlanInPlace(
      now,
      cur,
      { safety: { ...now.safety, injuries: ["shoulder"] } },
      { currentProfile: cur, currentGoals: { calories: 0, protein: 0, carbs: 0, fat: 0 } },
    );
    const saved = (await (await getRepository()).getPlan())!;
    expect(saved.id).toBe(now.id);
    expect(saved.safety.injuries).toEqual(["shoulder"]);
    expect(saved.safetyAsked).toBe(true);
    expect(saved.program!.workouts[0]!.workout.exercises.map((e) => e.name)).toEqual(["Bodyweight Squats"]);
    // Push-ups are out as well, so what they measured is not chased any more.
    expect(saved.program!.benchmarks.map((b) => b.name)).not.toContain("Push-ups");
  });

  it("dates the safety answers that were changed, after any seen before, and only those", async () => {
    const ctx = { currentProfile: cur, currentGoals: { calories: 0, protein: 0, carbs: 0, fat: 0 } };
    const seen = { ...both, safety: { ...both.safety, injuries: ["wrist", "knee"] } };
    const same = await modifyPlanInPlace(seen, cur, { safety: { ...seen.safety, injuries: ["knee", "wrist"], activityLevel: "light" } }, ctx);
    expect(same.plan.safety).toMatchObject({ ...seen.safety, injuries: ["knee", "wrist"], activityLevel: "light", times: {} });
    // Answered on another device, by a clock that is ahead, since this edit was opened.
    const ahead = new Date(Date.now() + 60_000).toISOString();
    const now = { ...seen, safety: { ...seen.safety, pregnant: true, answeredAt: ahead } };
    const res = await modifyPlanInPlace(now, cur, { safety: { ...seen.safety, injuries: ["wrist"] } }, { ...ctx, seen });
    expect(res.plan.safety).toMatchObject({ pregnant: true, injuries: ["wrist"] });
    expect(res.plan.safety.answeredAt! > ahead).toBe(true);
    // Nor is a workout changed for an injury this edit never showed.
    const press = { id: "e1", name: "Shoulder Press", sets: [{ reps: 8, durationSec: null, restSec: 60 }] };
    const program = { ...workoutProgram, workouts: [{ id: "t1", workout: { id: "w2", name: "Upper", exercises: [press] } }] };
    const hurt = { ...now, program, safety: { ...now.safety, injuries: ["wrist", "knee", "shoulder"] } } as Plan;
    const edited = await modifyPlanInPlace(hurt, cur, { safety: seen.safety, endDate: "2026-09-01" }, { ...ctx, seen: { ...seen, safety: { ...seen.safety, injuries: [] } } });
    expect(edited.plan.program!.workouts[0]!.workout.exercises[0]!.name).toBe("Shoulder Press");
  });

  it("closes the safety questions the edit was opened with, and not one that came up elsewhere since", async () => {
    const ctx = { currentProfile: cur, currentGoals: { calories: 0, protein: 0, carbs: 0, fat: 0 } };
    const ahead = new Date(Date.now() + 60_000).toISOString();
    const open: Plan = { ...both, safetyOpen: { injuries: ["knee"], pregnant: false, cardiacFlag: false, told: true }, safetyAskedAt: ahead };
    const through = (now: Plan, seen: Plan) => modifyPlanInPlace(now, cur, { safety: seen.safety }, { ...ctx, seen }).then((r) => r.plan);
    const closed = await through(open, open);
    expect(closed).toMatchObject({ safetyAsked: true });
    expect(closed.safetyOpen).toBeUndefined();
    expect(closed.safetyAskedAt! > ahead).toBe(true);
    const since = await through(open, both);
    expect(since.safetyOpen).toEqual(open.safetyOpen);
    expect([since.safetyAsked, since.safetyAskedAt]).toEqual([undefined, ahead]);
    // One that had been through them all says nothing new.
    const asked: Plan = { ...both, safetyAsked: true };
    expect((await through(asked, asked)).safetyAskedAt).toBeUndefined();
  });

  it("leaves the calorie target null for a workouts-only plan", async () => {
    const getFit: Plan = { ...both, mode: "get_fit", targets: { dailyCalories: null } };
    const res = await modifyPlanInPlace(
      getFit,
      { ...cur, direction: "maintain" },
      {},
      { currentProfile: cur, currentGoals: { calories: 0, protein: 0, carbs: 0, fat: 0 } },
    );
    expect(res.plan.targets?.dailyCalories ?? null).toBeNull();
  });
});

// ── Coach-driven plan-level changes ────────────────────────────────────
describe("applyCoachPlanChange", () => {
  beforeEach(async () => {
    __resetRepository();
    const repo = await getRepository();
    await repo.savePlan(plan);
    await repo.saveProfile(cogProfile);
  });
  const goals = { calories: 2100, protein: 150, carbs: 200, fat: 70 };

  it("changes goal weight → updates profile + direction and recomputes the calorie target", async () => {
    const res = await applyCoachPlanChange(plan, cogProfile, goals, {
      summary: "Lower goal weight to 74 kg",
      goalWeightKg: 74,
    });
    const expected = recommendGoals({ ...cogProfile, goalWeightKg: 74, direction: "lose" }).calories;
    expect(res.plan!.targets?.dailyCalories).toBe(expected);
    const repo = await getRepository();
    expect(await repo.getProfile()).toMatchObject({ goalWeightKg: 74, direction: "lose" }); // 74 < 85
  });

  it("sets an explicit daily calorie target with derived macros", async () => {
    const res = await applyCoachPlanChange(plan, cogProfile, goals, {
      summary: "Bump calories to 2400",
      dailyCalories: 2400,
    });
    expect(res.plan!.targets?.dailyCalories).toBe(2400);
    expect(res.plan!.targets).toMatchObject(macrosForCalories(2400, cogProfile.weightKg));
  });

  it("moves the plan end date", async () => {
    const res = await applyCoachPlanChange(plan, cogProfile, goals, {
      summary: "Extend to Aug 20",
      endDate: "2026-08-20",
    });
    expect(res.plan!.endDate).toBe("2026-08-20");
    expect(res.plan!.id).toBe(plan.id);
  });

  it("changes nothing when nothing valid is provided", async () => {
    const res = await applyCoachPlanChange(plan, cogProfile, goals, { summary: "noop" });
    expect(res.plan).toBeNull();
  });

  it("says what could not be done (bug hunt D8 F12)", async () => {
    const same = await applyCoachPlanChange(plan, cogProfile, goals, { summary: "", goalWeightKg: 78, dailyCalories: 2100 });
    expect(same.plan).toBeNull();
    expect(same.notDone).toEqual(["Your goal weight is already 172 lb.", "Your daily calorie target is already 2100."]);
    const fit: Plan = { ...plan, mode: "get_fit" };
    await (await getRepository()).savePlan(fit);
    const none = await applyCoachPlanChange(fit, cogProfile, goals, { summary: "", dailyCalories: 1800 });
    expect(none).toEqual({ plan: null, done: [], notDone: ["Your plan has no calorie target."] });
  });

  it("sets a goal weight against the person's own weight, or says there is none (bug hunt D8 S5)", async () => {
    const repo = await getRepository();
    const nobodys: Profile = { ...cogProfile, weightKg: 70, heightCm: 170, goalWeightKg: undefined, direction: "maintain", placeholderStats: true };
    await repo.saveProfile(nobodys);
    const change = { summary: "", goalWeightKg: 74, heightCm: 180 };
    expect(await applyCoachPlanChange(plan, nobodys, goals, change)).toEqual({
      plan: null, done: [],
      notDone: ["There is no weight for you yet to set a goal against."],
    });
    await repo.upsertWeight({ date: "2026-07-22", weightKg: 90 });
    await applyCoachPlanChange(plan, nobodys, goals, change);
    expect(await repo.getProfile()).toMatchObject({ goalWeightKg: 74, direction: "lose" });
  });

  it("works on the profile as it is now, not as the chat opened with it", async () => {
    const repo = await getRepository();
    await repo.saveProfile({ ...cogProfile, weightKg: 82 });
    await applyCoachPlanChange(plan, cogProfile, goals, { summary: "", goalWeightKg: 74 });
    expect((await repo.getProfile())?.weightKg).toBe(82);
  });
});

describe("a new plan built from an Edit plan screen that was behind (bug hunt D8, merge review)", () => {
  beforeEach(() => __resetRepository());
  const ctx = { currentProfile: cogProfile, currentGoals: { calories: 2000, protein: 1, carbs: 1, fat: 1 } };
  const old = plan.safety;
  const phone = { ...old, pregnant: true, injuries: ["knee"], answeredAt: "2026-08-01T00:00:00.000Z" };
  const build = async (created: Partial<Plan["safety"]>, seen: Plan["safety"]) => {
    await (await getRepository()).savePlan({ ...plan, safety: phone });
    const res = await commitNewPlan({ ...plan, id: "p2", safety: { ...old, ...created } }, { ...ctx, seen: { ...plan, safety: seen } });
    expect((await (await getRepository()).getPlan())!.safety).toEqual(res.plan.safety);
    return res.plan.safety;
  };

  it("takes along what another device answered meanwhile", async () => {
    expect(await build({}, old)).toMatchObject({ pregnant: true, injuries: ["knee"], answeredAt: phone.answeredAt });
    expect(await build({ cardiacFlag: true }, old)).toMatchObject({ pregnant: true, cardiacFlag: true });
  });

  it("goes by the person who saw them and changed them", async () => {
    const said = await build({}, phone);
    expect(said).toMatchObject({ pregnant: false, injuries: [] });
    expect(said.answeredAt! > phone.answeredAt).toBe(true);
  });
});
