// @vitest-environment jsdom
/**
 * Settings → Reset health data → Delete everything, over the real store (bug
 * hunt D8, merge review 2 S3): it asks first, leaves nothing but what the
 * person agreed to, and names what it could not delete.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { __resetRepository, getRepository } from "../data/repository";
import { HEALTH_CONSENT_VERSION } from "../features/healthConsent";
import { DEFAULT_GOALS, DEFAULT_PROFILE, type Plan } from "../types";
import { mount, settle, tap, unmount } from "../testing/screen";
import { SettingsSheet } from "./SettingsSheet";

const files = new Map<string, string>();
const AGREED = JSON.stringify({ version: HEALTH_CONSENT_VERSION, acceptedAt: "2026-12-01T00:00:00.000Z" });
const KEPT = ["health-consent.json", "chat-consent.json"];
const DELETED = [
  "coach.json", "coach.broken.json", "coach-chat.json", "plan-archive.json", "food-cache.json", "custom-foods.json",
  "coach-chat.json.conflict.1766000000000", "explainers/user/squat.json", "explainers/ai/plank.json",
];
const onDataCleared = vi.fn();
let host: HTMLDivElement;
let failing = "";

beforeEach(async () => {
  localStorage.clear();
  files.clear();
  failing = "";
  onDataCleared.mockClear();
  for (const f of KEPT) files.set(f, AGREED);
  for (const f of DELETED) files.set(f, "[]");
  files.set("store.json", JSON.stringify({ v: 3, weights: [{ date: "2026-12-01", weightKg: 80 }] }));
  window.__vfs = {
    read: async (p) => files.get(p) ?? Promise.reject(new Error(`Not a file: ${p}`)),
    write: async (p, c) => void files.set(p, c),
    exists: async (p) => files.has(p),
    // As ConjureOS lists a folder: the first part of each path in it.
    ls: async (dir) => {
      const inside = [...files.keys()].filter((p) => !dir || p.startsWith(`${dir}/`));
      return [...new Set(inside.map((p) => p.slice(dir ? dir.length + 1 : 0).split("/")[0]!))];
    },
    mkdir: async () => {},
    rm: async (p) => {
      if (p === failing) throw new Error("disk full");
      files.delete(p);
    },
  };
  __resetRepository();
  const repo = await getRepository();
  await repo.saveProfile({ ...DEFAULT_PROFILE, units: "imperial", weightKg: 81 });
  await repo.saveGoals({ calories: 1500, protein: 120, carbs: 130, fat: 50 });
  await repo.savePlan({ id: "p", mode: "get_fit", goals: [], safety: { pregnant: false, injuries: ["knee"] }, createdAt: "2026-12-01T00:00:00.000Z" } as unknown as Plan);
  await repo.upsertWeight({ date: "2026-12-20", weightKg: 81 });
  await repo.saveDayLog("2026-12-20", { goalsCompleted: ["g"] });
  host = await mount(
    <SettingsSheet
      goals={await repo.getGoals()}
      profile={await repo.getProfile()}
      plan={await repo.getPlan()}
      onClose={() => {}}
      onSave={() => {}}
      onPlanChange={() => {}}
      onDataCleared={onDataCleared}
    />,
  );
});
afterEach(async () => {
  await unmount();
  delete window.__vfs;
  vi.restoreAllMocks();
});

const row = () => [...host.querySelectorAll(".reset-row")].find((r) => r.textContent!.includes("Delete everything"))!;
const stored = () => {
  const { v, updatedAt, sync, ...rest } = JSON.parse(files.get("store.json")!) as Record<string, unknown>;
  return rest;
};

it("asks, then deletes the whole store and every file but the agreements", async () => {
  await tap("Delete");
  expect(row().textContent).toContain("This can't be undone.");
  expect(stored().profile).not.toBeNull();
  await tap("Delete it all");
  await settle();
  expect(row().textContent).toContain("Deleted ✓");
  expect(stored()).toEqual({
    profile: null, goals: null, diary: [], weights: [], plan: null, dayLogs: {}, workoutSessions: [], sleep: [], water: [], symptoms: [],
  });
  // Nor in its notes of what was deleted when.
  expect(files.get("store.json")).not.toMatch(/knee|pregnant/);
  expect([...files.keys()].sort()).toEqual([...KEPT, "store.json"].sort());
  for (const f of KEPT) expect(files.get(f)).toBe(AGREED);
  expect(host.querySelector(".chip.active")?.textContent).toMatch(/^Metric/);
  expect(onDataCleared).toHaveBeenCalled();
});

it("deletes nothing when the answer is no", async () => {
  await tap("Delete");
  await tap("Keep it");
  expect(row().textContent).not.toContain("undone");
  expect(stored().profile).toMatchObject({ weightKg: 81 });
  for (const f of DELETED) expect(files.has(f), f).toBe(true);
});

it("names what could not be deleted, and tries again", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  failing = "explainers/user/squat.json";
  await tap("Delete");
  await tap("Delete it all");
  await settle();
  expect(row().querySelector('[role="alert"]')?.textContent).toBe("Could not delete: Notes on exercises. Try again.");
  expect(files.has("explainers/ai/plank.json")).toBe(false);
  failing = "";
  await tap("Delete");
  await tap("Delete it all");
  await settle();
  expect(row().querySelector('[role="alert"]')).toBeNull();
  expect(files.has("explainers/user/squat.json")).toBe(false);
});

it("clears the plan's daily targets with the plan, and keeps the profile", async () => {
  const plan = () => [...host.querySelectorAll(".reset-row")].find((r) => r.textContent!.includes("Current plan"))!;
  const { act } = await import("react");
  for (let i = 0; i < 2; i++) {
    await act(async () => plan().querySelector("button")!.click());
    await settle();
  }
  expect(plan().textContent).toContain("Cleared ✓");
  expect(await (await getRepository()).getGoals()).toEqual(DEFAULT_GOALS);
  expect(stored()).toMatchObject({ plan: null, profile: { weightKg: 81 } });
});
