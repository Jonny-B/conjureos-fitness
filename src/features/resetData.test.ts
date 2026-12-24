import { describe, it, expect, vi, beforeEach } from "vitest";
import { HISTORY_ITEMS, clearAllHistories, clearHistory, visibleHistoryItems, type HistoryKind } from "./resetData";

const calls: string[] = [];
/** Store calls that fail, and files that are not there. */
const broken = new Set<string>();
const missing = new Set<string>();
const repo = {
  clearDiary: async () => {
    if (broken.has("diary")) throw new Error("quota");
    calls.push("diary");
  },
  clearWeights: async () => void calls.push("weights"),
  clearWorkoutHistory: async () => void calls.push("workouts"),
  clearSleep: async () => void calls.push("sleep"),
  clearWater: async () => void calls.push("water"),
  clearSymptoms: async () => void calls.push("symptoms"),
  clearPlan: async () => void calls.push("plan"),
  clearGoals: async () => void calls.push("goals"),
};
vi.mock("../data/repository", () => ({ getRepository: async () => repo }));
vi.mock("../bridge/vfs", () => ({
  brokenCopy: (p: string) => p.replace(".json", ".broken.json"),
  vfs: {
    rm: async (p: string) => {
      if (broken.has(p) || missing.has(p)) throw new Error(`cannot remove ${p}`);
      calls.push(`rm:${p}`);
    },
    exists: async (p: string) => !missing.has(p),
  },
}));

beforeEach(() => {
  calls.length = 0;
  broken.clear();
  missing.clear();
});

/**
 * The bug this guards: sleep, water and symptoms shipped with storage but no
 * Settings row, so they were unclearable AND survived "Clear all history" —
 * which iterates this very list. Any future slice hits the same trap.
 */
describe("every clearable slice is actually offered", () => {
  it("lists a row for each HistoryKind", () => {
    const listed = new Set(HISTORY_ITEMS.map((i) => i.kind));
    const known: HistoryKind[] = [
      "diary", "weights", "workouts", "coach", "coachChat",
      "sleep", "water", "symptoms", "planHistory", "plan",
    ];
    for (const k of known) expect(listed.has(k)).toBe(true);
    expect(listed.size).toBe(known.length);
  });

  it("gives every row a label and a description", () => {
    for (const i of HISTORY_ITEMS) {
      expect(i.label.length).toBeGreaterThan(0);
      expect(i.desc.length).toBeGreaterThan(0);
    }
  });
});

describe("clearAllHistories", () => {
  it("really does clear everything, including the wellbeing slices", async () => {
    await clearAllHistories();
    for (const kind of ["diary", "weights", "workouts", "sleep", "water", "symptoms", "plan"]) {
      expect(calls).toContain(kind);
    }
    // The VFS-backed slices go too.
    expect(calls).toContain("rm:coach.json");
    expect(calls).toContain("rm:coach-chat.json");
    expect(calls).toContain("rm:plan-archive.json");
    expect(calls).toContain("rm:food-cache.json");
  });

  it("covers every kind in the list, not a hand-maintained subset", async () => {
    await clearAllHistories();
    // One clear per row (some rows clear more than one thing, hence >=).
    expect(calls.length).toBeGreaterThanOrEqual(HISTORY_ITEMS.length);
  });
});

// Bug hunt D8 F30: the row said "Cleared" whatever happened.
describe("a clear that did not happen", () => {
  it("is told, for a store and for a file", async () => {
    broken.add("diary").add("coach.json");
    await expect(clearHistory("diary")).rejects.toThrow();
    await expect(clearHistory("coach")).rejects.toThrow();
  });

  it("is not a file that was never there", async () => {
    missing.add("coach.json");
    await expect(clearHistory("coach")).resolves.toBeUndefined();
  });

  it("still clears the rest of a clear-all, then names what is left", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    broken.add("diary").add("coach.json");
    expect(await clearAllHistories()).toEqual(["Food diary", "Coach memory"]);
    for (const c of ["weights", "plan", "rm:coach-chat.json", "rm:plan-archive.json", "rm:food-cache.json"]) expect(calls).toContain(c);
  });
});

describe("visibleHistoryItems", () => {
  it("offers only what Conjure Fitness keeps: no food diary, sleep, water or symptoms", () => {
    const kinds = visibleHistoryItems().map((i) => i.kind);
    for (const k of ["diary", "sleep", "water", "symptoms"] as const) expect(kinds).not.toContain(k);
    for (const k of ["weights", "workouts", "coach", "coachChat", "plan", "planHistory"] as const) {
      expect(kinds).toContain(k);
    }
  });

  it("does not call the coach thread food questions", () => {
    const row = visibleHistoryItems().find((i) => i.kind === "coachChat")!;
    expect(`${row.label} ${row.desc}`.toLowerCase()).not.toContain("food");
  });

  it("still lets Clear all history reach every slice, hidden ones included", async () => {
    await clearAllHistories();
    for (const k of ["diary", "sleep", "water", "symptoms"]) expect(calls).toContain(k);
  });
});
