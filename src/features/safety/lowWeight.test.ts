/**
 * No goal to lose weight at, or down to, a weight below the healthy range for
 * the person's height, and no calorie target under the app's own floor
 * (ConjureOS bug hunt D11, SW1). The finding: the coach could set 25 kg.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { getRepository, __resetRepository } from "../../data/repository";
import { DEFAULT_GOALS, DEFAULT_PROFILE, type Plan, type Profile } from "../../types";
import { applyCoachPlanChange, saveTypedTargets, type CoachPlanChange } from "../plan/planService";
import { inToCm, lbToKg } from "../units";
import { belowHealthyWeight, LOW_WEIGHT_LINE, rulesOutWeightLoss } from "./intakeGate";

const plan: Plan = {
  id: "p1", mode: "get_fit", durationWeeks: 4, startDate: "2026-12-01", endDate: "2026-12-28", goals: [],
  targets: { dailyCalories: null },
  safety: { ageBand: "18_39", pregnant: false, cardiacFlag: false, injuries: [], activityLevel: "active" },
  liability: { acknowledged: true, acceptedAt: "2026-12-01T12:00:00.000Z" }, createdAt: "2026-12-01T12:00:00.000Z",
};
/** As this app stores one: it never asks for a height. */
const noHeight: Profile = { ...DEFAULT_PROFILE, age: 25, weightKg: 60, given: ["age", "weightKg"] };
/** As an older version did. */
const tall: Profile = { ...noHeight, heightCm: 200, weightKg: 80, given: ["age", "weightKg", "heightCm"] };

const change = async (profile: Profile, c: Partial<CoachPlanChange>, on: Plan = plan) => {
  const repo = await getRepository();
  await repo.savePlan(on);
  await repo.saveProfile(profile);
  const res = await applyCoachPlanChange(on, profile, DEFAULT_GOALS, { summary: "", ...c });
  return { ...res, profile: (await repo.getProfile())! };
};
beforeEach(() => __resetRepository());

describe("the healthy range", () => {
  it("starts at BMI 18.5, which is in it, in kilograms and in pounds", () => {
    expect(belowHealthyWeight(74, 200)).toBe(false);
    expect(belowHealthyWeight(73.99, 200)).toBe(true);
    const kg = (lb: number) => Math.round(lbToKg(lb) * 100) / 100;
    expect(belowHealthyWeight(kg(118.2), inToCm(67))).toBe(false);
    expect(belowHealthyWeight(kg(118), inToCm(67))).toBe(true);
  });

  it("says nothing without a weight or a height, or to someone who gains or stays", () => {
    expect(belowHealthyWeight(undefined, 170)).toBe(false);
    expect(belowHealthyWeight(40, undefined)).toBe(false);
    expect(rulesOutWeightLoss({ direction: "gain", heightCm: 170, weightKg: 45, goalWeightKg: 50 })).toBe(false);
    expect(rulesOutWeightLoss({ direction: "maintain", heightCm: 170, weightKg: 45 })).toBe(false);
    expect(rulesOutWeightLoss({ direction: "lose", heightCm: 170, weightKg: 45, goalWeightKg: 38 })).toBe(true);
  });
});

describe("a goal weight the coach sets", () => {
  it("is set down to BMI 18.5 and not below it", async () => {
    const low = await change(tall, { goalWeightKg: 73.9 });
    expect(low).toMatchObject({ plan: null, done: [], notDone: [LOW_WEIGHT_LINE], profile: { direction: "maintain" } });
    expect(low.profile.goalWeightKg).toBeUndefined();
    expect((await change(tall, { goalWeightKg: 74 })).profile).toMatchObject({ goalWeightKg: 74, direction: "lose" });
  });

  it("is not lower for someone already below the range, who may gain or stay", async () => {
    const thin = { ...tall, heightCm: 172, weightKg: 50 };
    expect((await change(thin, { goalWeightKg: 45 })).notDone).toEqual([LOW_WEIGHT_LINE]);
    expect((await change(thin, { goalWeightKg: 53 })).profile).toMatchObject({ goalWeightKg: 53, direction: "gain" });
    // The newest weigh-in is the weight now.
    await (await getRepository()).upsertWeight({ date: "2026-12-20", weightKg: 48 });
    expect((await change({ ...thin, weightKg: 70 }, { goalWeightKg: 46 })).notDone).toEqual([LOW_WEIGHT_LINE]);
  });

  it("needs a height to lose weight, which is not kept, and none to gain", async () => {
    expect((await change(noHeight, { goalWeightKg: 55 })).notDone).toEqual([expect.stringMatching(/needs your height first/)]);
    // 5 ft 7 in sent as 67, or as metres, is no height.
    for (const heightCm of [67, 1.7])
      expect((await change(noHeight, { goalWeightKg: 55, heightCm })).notDone).toEqual([expect.stringMatching(/needs your height first/)]);
    expect((await change(noHeight, { goalWeightKg: 50, heightCm: 170 })).notDone).toEqual([LOW_WEIGHT_LINE]);
    const set = await change(noHeight, { goalWeightKg: 55, heightCm: 172 });
    expect(set.done).toEqual(["Goal weight: 55 kg"]);
    expect(set.profile).toEqual({ ...noHeight, goalWeightKg: 55, direction: "lose" });
    expect((await change(noHeight, { goalWeightKg: 66 })).profile.direction).toBe("gain");
  });

  it("does not take the end date down with it", async () => {
    const res = await change(tall, { goalWeightKg: 60, endDate: "2027-01-15" });
    expect(res.plan?.endDate).toBe("2027-01-15");
    expect(res.notDone).toEqual([LOW_WEIGHT_LINE]);
  });
});

describe("a daily calorie target under the floor", () => {
  // This app makes no plan that tracks food; one from before could still be here.
  const food: Plan = { ...plan, mode: "both", targets: { dailyCalories: 900 } };

  it("is not set by the coach, and one saved before stays", async () => {
    const res = await change(tall, { dailyCalories: 1199 }, food);
    expect(res.notDone).toEqual(["The lowest this app sets is 1,200 calories a day. For less, talk to a doctor or dietitian first."]);
    expect((await (await getRepository()).getPlan())?.targets?.dailyCalories).toBe(900);
    expect((await change({ ...tall, sex: "male" }, { dailyCalories: 1499 }, food)).notDone[0]).toMatch(/1,500/);
    expect((await change(tall, { dailyCalories: 1200 }, food)).plan?.targets?.dailyCalories).toBe(1200);
  });

  it("is not saved when typed", async () => {
    await change(tall, {}, food);
    expect(await saveTypedTargets(food, { ...DEFAULT_GOALS, calories: 300 }, tall)).toBeNull();
    expect((await (await getRepository()).getPlan())?.targets?.dailyCalories).toBe(900);
    expect((await saveTypedTargets(food, { ...DEFAULT_GOALS, calories: 1200 }, tall))?.targets?.dailyCalories).toBe(1200);
  });
});
