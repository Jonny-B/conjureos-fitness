/**
 * What a person answered about themselves, on two devices of one account (bug
 * hunt D8, second merge review, M1 and M2): an answer goes only by a later one
 * to the same question, never because a device that had not heard it saved
 * something else.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_GOALS, DEFAULT_PROFILE, type Plan, type Profile, type SafetyIntake } from "../../types";
import { Device, later, settle as settleAll, type Cloud } from "../../data/devices.testkit";
import type { MockRepository } from "../../data/mockRepository";
import { workoutSurfaceHidden } from "../safety/intakeGate";
import { ruledOutIn } from "./refit";

let current: MockRepository;
vi.mock("../../data/repository", () => ({ getRepository: async () => current }));
const { applyCoachPlanChange, commitNewPlan, latestPlan, modifyPlanInPlace, saveProgram, saveSafetyAnswer } = await import("./planService");
type Body = Parameters<typeof modifyPlanInPlace>[1];

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const answers = (over: Partial<SafetyIntake> = {}): SafetyIntake => ({ ageBand: "18_39", pregnant: false, cardiacFlag: false, injuries: [], activityLevel: "light", ...over });
const person: Profile = { ...DEFAULT_PROFILE, age: 32, weightKg: 70, given: ["age", "weightKg"] };
const exercise = (name: string) => ({ id: name, name, sets: [{ reps: 8, durationSec: null, restSec: 60 }] });
/** As version 0.7.1 stores one: its answers say no time. */
const planOf = (over: Partial<Plan> = {}): Plan => ({
  id: "p1", mode: "get_fit", durationWeeks: 4, startDate: "2026-11-20", endDate: "2026-12-28", goals: [],
  targets: { dailyCalories: null }, safety: answers(), liability: { acknowledged: true, acceptedAt: "2026-11-20T00:00:00.000Z" }, createdAt: "2026-11-20T00:00:00.000Z",
  program: { workouts: [{ id: "t1", group: 1, workout: { id: "w1", name: "Upper", exercises: [exercise("Shoulder Press")] } }], benchmarks: [], analysisCursor: 0 },
  ...over,
});

let cloud: Cloud;
let phone: Device;
let desk: Device;
const settle = () => settleAll(phone, desk);
const as = <T>(d: Device, fn: (r: MockRepository) => Promise<T>) => d.on((r) => ((current = r), fn(r)));
const planOn = (d: Device) => as(d, (r) => r.getPlan());
/** Both devices, a while after this was saved on one. */
async function both(plan: Plan | null, profile: Profile = person): Promise<void> {
  await phone.open();
  await phone.stay(3 * MIN);
  await as(phone, async (r) => {
    await r.saveProfile(profile);
    if (plan) await r.savePlan(plan);
  });
  await phone.stay(MIN);
  await settle();
}
const saved = async (r: MockRepository, seen: Plan | null) => ({ currentProfile: await r.getProfile(), currentGoals: DEFAULT_GOALS, seen });
/** Edit plan, opened with `opened` or as the plan is now. */
const edit = (d: Device, change: Partial<SafetyIntake>, body: Body = {}, opened?: Plan) =>
  as(d, async (r) => {
    const seen = opened ?? (await r.getPlan())!;
    return modifyPlanInPlace((await latestPlan())!, body, { endDate: "2027-01-20", safety: { ...answers(), ...seen.safety, ...change } }, await saved(r, seen));
  });
/** A new plan, from a wizard that opened with these answers. */
const build = (d: Device, seen: Plan | null, id: string, change: Partial<SafetyIntake> = {}, body: Body = {}) =>
  as(d, async (r) => commitNewPlan(planOf({ id, createdAt: new Date().toISOString(), safety: { ...answers(), ...seen?.safety, ...change } }), { ...(await saved(r, seen)), body }));
/** The plan both devices end with, which is the same. */
async function end(): Promise<Plan> {
  await settle();
  const plan = await planOn(phone);
  expect(await planOn(desk)).toEqual(plan);
  return plan!;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  vi.setSystemTime(Date.parse("2026-12-01T12:00:00Z"));
  cloud = new Map();
  phone = new Device(cloud);
  desk = new Device(cloud);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete (globalThis as { window?: unknown }).window;
});

describe("an answer given on the phone", () => {
  it("stays when the laptop, which had not heard it, changes only the end date (A)", async () => {
    await both(planOf());
    later(HOUR);
    await edit(phone, { pregnant: true });
    phone.sync();
    later(HOUR);
    await edit(desk, {});
    const plan = await end();
    expect(plan).toMatchObject({ endDate: "2027-01-20", safety: { pregnant: true } });
    expect(workoutSurfaceHidden(plan)).toBe(true);
    expect(ruledOutIn(plan)).toMatchObject({ noWorkouts: true });
  });

  it("stays beside another given on the laptop two days later (B)", async () => {
    await both(planOf());
    later(HOUR);
    await edit(phone, { pregnant: true });
    phone.sync();
    later(2 * DAY);
    await edit(desk, { injuries: ["knee"] });
    expect((await end()).safety).toMatchObject({ pregnant: true, injuries: ["knee"] });
  });

  it("is one injury, and the laptop adds another (B2)", async () => {
    await both(planOf());
    later(HOUR);
    await as(phone, async (r) => saveSafetyAnswer((await r.getPlan())!, "injury:shoulder", true));
    phone.sync();
    later(2 * DAY);
    await as(desk, async (r) => saveSafetyAnswer((await r.getPlan())!, "injury:knee", true));
    const plan = await end();
    expect(plan.safety.injuries).toEqual(["knee", "shoulder"]);
    // What they rule out waits for the person's OK, on either device.
    expect(ruledOutIn(plan)!.changes.join()).toMatch(/Shoulder Press/);
  });

  it("arrives while Edit plan is open on the laptop, which adds another injury (B3)", async () => {
    await both(planOf());
    const opened = (await planOn(desk))!;
    later(HOUR);
    await edit(phone, { injuries: ["shoulder"] });
    phone.sync();
    later(MIN);
    desk.sync();
    await edit(desk, { injuries: ["knee"] }, {}, opened);
    expect((await end()).safety.injuries).toEqual(["knee", "shoulder"]);
  });

  it("stays when a new laptop builds a plan it opened before the account's was there (D)", async () => {
    await both(planOf({ mode: "logging_only", program: undefined, safety: answers({ pregnant: true }) }));
    const laptop = new Device(cloud);
    later(DAY);
    laptop.sync();
    await laptop.open();
    const { plan } = await build(laptop, null, "p2", {}, { age: 32 });
    expect(plan).toMatchObject({ id: "p2", safety: { pregnant: true } });
    laptop.sync();
    expect(await end()).toMatchObject({ id: "p2", safety: { pregnant: true } });
  });

  it("stays when the laptop, which had not heard it, builds again from Edit plan (D2)", async () => {
    await both(planOf());
    later(HOUR);
    await edit(phone, { pregnant: true });
    phone.sync();
    later(2 * DAY);
    await build(desk, await planOn(desk), "p2");
    expect(await end()).toMatchObject({ id: "p2", safety: { pregnant: true } });
  });

  it("stays when it came with a new plan, and the laptop builds one from the plan before (D3)", async () => {
    await both(planOf({ mode: "both", targets: { dailyCalories: 1700 } }));
    const opened = (await planOn(desk))!;
    later(HOUR);
    await build(phone, await planOn(phone), "p2", { pregnant: true });
    phone.sync();
    later(MIN);
    desk.sync();
    const { plan } = await build(desk, opened, "p3");
    expect(plan).toMatchObject({ safety: { pregnant: true }, targets: { dailyCalories: null } });
    expect(await end()).toMatchObject({ id: "p3", safety: { pregnant: true } });
  });

  it("stays through a workout edited, and a change from the coach, on the laptop", async () => {
    await both(planOf({ mode: "both", targets: { dailyCalories: 1700 } }));
    later(HOUR);
    await edit(phone, { pregnant: true });
    phone.sync();
    later(HOUR);
    await as(desk, async (r) => {
      const plan = (await r.getPlan())!;
      await saveProgram(plan, { ...plan.program!, currentGroup: 2 });
      await applyCoachPlanChange(plan, person, DEFAULT_GOALS, { summary: "", endDate: "2027-02-02" });
    });
    expect(await end()).toMatchObject({ endDate: "2027-02-02", program: { currentGroup: 2 }, safety: { pregnant: true } });
    const told = await as(desk, async (r) => applyCoachPlanChange(await r.getPlan(), person, DEFAULT_GOALS, { summary: "", dailyCalories: 1500 }));
    expect(told).toMatchObject({ plan: null, notDone: ["Your plan has no calorie target."] });
  });

  it("is taken back on the laptop months later, one by one, and stays so on both", async () => {
    await both(planOf());
    await edit(phone, { pregnant: true, injuries: ["knee", "hip"] });
    await settle();
    later(200 * DAY);
    await edit(desk, { pregnant: false, injuries: ["hip"] });
    // The phone has not heard, and saves something else.
    later(HOUR);
    await edit(phone, { cardiacFlag: true });
    expect((await end()).safety).toMatchObject({ pregnant: false, cardiacFlag: true, injuries: ["hip"] });
    await as(phone, async (r) => saveSafetyAnswer((await r.getPlan())!, "cardiacFlag", false));
    await build(phone, await planOn(phone), "p2", { injuries: [] });
    const plan = await end();
    expect(plan.safety).toMatchObject({ pregnant: false, cardiacFlag: false, injuries: [] });
    expect(workoutSurfaceHidden(plan)).toBe(false);
  });

  it("goes with the plan when that is deleted on the laptop, and not one given after", async () => {
    await both(planOf());
    await edit(phone, { pregnant: true });
    await settle();
    later(HOUR);
    await as(desk, (r) => r.clearPlan());
    desk.sync();
    await build(desk, null, "p2", { injuries: ["hip"] }, { age: 32 });
    later(MIN);
    await edit(phone, { cardiacFlag: true });
    expect(await end()).toMatchObject({ id: "p2", safety: { pregnant: false, cardiacFlag: true, injuries: ["hip"] } });
  });
});

describe.each([0, 1, 24])("a plan ended on a laptop whose clock is %i h ahead (merge review 3, M1)", (hours) => {
  const endPlan = () => as(desk, (r) => r.clearPlan());
  beforeEach(async () => {
    await both(planOf());
    desk.clock = hours * HOUR;
    later(DAY);
    await desk.open();
  });

  it("leaves the yes of the plan built after it on the phone (A)", async () => {
    await endPlan();
    await settle();
    expect(await planOn(phone)).toBeNull();
    later(10 * MIN);
    await build(phone, null, "p2", { pregnant: true });
    phone.sync();
    // The laptop is offline.
    later(10 * MIN);
    await build(desk, null, "p3");
    const plan = await end();
    expect(plan.safety.pregnant).toBe(true);
    expect(workoutSurfaceHidden(plan)).toBe(true);
  });

  it.each([["after", 10], ["before", -10]])("leaves a yes it had not heard, given on the phone just %s it, for the next plan (B)", async (_when, minutes) => {
    // It knew of a later answer to another question.
    await edit(phone, { injuries: ["knee"] });
    await settle();
    if (minutes > 0) await endPlan();
    later(10 * MIN);
    await edit(phone, { pregnant: true });
    if (minutes < 0) {
      later(10 * MIN);
      await endPlan();
    }
    await settle();
    expect(await planOn(phone)).toBeNull();
    later(DAY);
    await build(phone, null, "p2");
    // The knee was deleted with the plan.
    expect((await end()).safety).toMatchObject({ pregnant: true, injuries: [] });
  });

  it("is gone with every answer, heard or not, when everything is deleted", async () => {
    await edit(phone, { injuries: ["knee"] });
    await settle();
    await edit(phone, { pregnant: true });
    later(10 * MIN);
    await endPlan();
    await as(desk, (r) => r.clearProfile());
    await settle();
    for (const d of [phone, desk]) expect(d.files.get("store.json")).not.toMatch(/knee|pregnant/);
  });
});

describe("version 0.7.1 on the other device", () => {
  /** What it does with a save: no notes, and no word of when each was answered. */
  const oldApp = (d: Device, change: (doc: { plan: Plan; profile: Profile }) => void) => {
    const doc = JSON.parse(d.files.get("store.json")!);
    delete doc.sync;
    change(doc);
    doc.updatedAt = new Date().toISOString();
    const text = JSON.stringify(doc);
    d.storage.set("conjure-fitness:store:v2", text);
    return d.on(() => (window as unknown as { __vfs: { write(p: string, t: string): Promise<void> } }).__vfs.write("store.json", text));
  };

  it("does not take a yes back with the boxes it always opens empty, and its own yes counts", async () => {
    await both(planOf());
    await edit(phone, { pregnant: true, injuries: ["knee"] }, { age: 33 });
    await settle();
    later(DAY);
    // An edit keeps the answers as they are; a new plan has only ticks.
    await oldApp(desk, (doc) => (doc.plan.endDate = "2027-02-02"));
    desk.sync();
    expect((await end()).safety).toMatchObject({ pregnant: true, injuries: ["knee"] });
    later(DAY);
    await oldApp(desk, (doc) => (doc.plan = planOf({ id: "old", createdAt: new Date().toISOString(), safety: answers({ cardiacFlag: true, injuries: ["hip"] }) })));
    desk.sync();
    const plan = await end();
    expect(plan).toMatchObject({ id: "old", safety: { pregnant: true, cardiacFlag: true, injuries: ["hip", "knee"] } });
    expect(await as(phone, (r) => r.getProfile())).toMatchObject({ age: 33 });
    // And each can be taken back.
    await edit(phone, { pregnant: false, cardiacFlag: false, injuries: [] });
    expect((await end()).safety).toMatchObject({ pregnant: false, cardiacFlag: false, injuries: [] });
  });
});

describe("the age and body numbers given on the phone", () => {
  const older: Profile = { ...person, age: 71, given: ["age", "weightKg"] };

  it.each([["heard before it saves", true], ["not heard", false]])(
    "stay when Edit plan was open on the laptop and only the end date changes, %s",
    async (_how, heard) => {
      await both(planOf({ safety: answers({ ageBand: "60_plus" }) }), older);
      const opened = (await planOn(desk))!;
      later(HOUR);
      await edit(phone, { ageBand: "under_18" }, { age: 17, heightCm: 160 });
      phone.sync();
      later(MIN);
      if (heard) desk.sync();
      // App has the profile as it was when it last heard.
      await as(desk, async () =>
        modifyPlanInPlace((await latestPlan())!, { weighedKg: 90 }, { endDate: "2027-01-20", safety: opened.safety }, { currentProfile: older, currentGoals: DEFAULT_GOALS, seen: opened }),
      );
      const plan = await end();
      expect(plan.safety.ageBand).toBe("under_18");
      expect(workoutSurfaceHidden(plan)).toBe(true);
      expect(await as(desk, (r) => r.getProfile())).toMatchObject({ age: 17, heightCm: 160, weightKg: 70 });
    },
  );

  it("are kept when the laptop builds a new plan, and beside others given there", async () => {
    await both(planOf(), older);
    const opened = (await planOn(desk))!;
    later(HOUR);
    await edit(phone, {}, { heightCm: 160 });
    phone.sync();
    desk.sync();
    await as(desk, async () =>
      commitNewPlan(planOf({ id: "p2", createdAt: new Date().toISOString() }), { currentProfile: older, currentGoals: DEFAULT_GOALS, seen: opened, body: { weightKg: 66 } }),
    );
    await end();
    expect(await as(phone, (r) => r.getProfile())).toMatchObject({ age: 71, heightCm: 160, weightKg: 66 });
  });
});
