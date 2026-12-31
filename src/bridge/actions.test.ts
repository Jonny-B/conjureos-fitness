/**
 * The cross-app action surface, exercised through `registerActions` — the same
 * way ConjureOS reaches it — rather than through test-only exports.
 *
 * Params here arrive from other, untrusted apps, so the assertions are as much
 * about what these handlers REFUSE as what they do.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import type { SleepEntry, SymptomEntry, WaterEntry, WeightEntry } from "../types";
import { NUTRITION_ENABLED } from "../features/flags";

import { LATEST_WAIT_MS } from "./actions";

type Handler = (params?: unknown) => Promise<unknown>;

const db = {
  water: [] as WaterEntry[],
  sleep: [] as SleepEntry[],
  symptoms: [] as SymptomEntry[],
  weights: [] as WeightEntry[],
  removed: [] as string[],
  quantities: {} as Record<string, number>,
};

const repo = {
  addWater: async (e: Omit<WaterEntry, "id">) => {
    const row = { ...e, id: `w${db.water.length}` };
    db.water.push(row);
    return row;
  },
  saveSleep: async (e: SleepEntry) => void db.sleep.push(e),
  addSymptom: async (e: Omit<SymptomEntry, "id">) => {
    const row = { ...e, id: `s${db.symptoms.length}` };
    db.symptoms.push(row);
    return row;
  },
  upsertWeight: async (e: WeightEntry) => {
    db.weights = db.weights.filter((w) => w.date !== e.date).concat(e);
  },
  listWater: async (date: string) => db.water.filter((w) => w.date === date),
  listSleep: async (date: string) => db.sleep.filter((n) => n.date === date),
  listSymptoms: async (date: string) => db.symptoms.filter((s) => s.date === date),
  listWeights: async () => db.weights,
  updateDiaryEntry: async (id: string, patch: { quantity?: number }) => {
    if (patch.quantity !== undefined) db.quantities[id] = patch.quantity;
  },
  removeDiaryEntry: async (id: string) => void db.removed.push(`food:${id}`),
  removeWater: async (id: string) => void db.removed.push(`water:${id}`),
  removeSleep: async (id: string) => void db.removed.push(`sleep:${id}`),
  removeSymptom: async (id: string) => void db.removed.push(`symptom:${id}`),
  removeWeight: async (d: string) => void db.removed.push(`weight:${d}`),
  removeWorkoutSession: async (id: string) => void db.removed.push(`workout:${id}`),
};

vi.mock("../data/repository", () => ({ getRepository: async () => repo }));
vi.mock("../features/exercise", () => ({ exerciseCaloriesForDate: async () => 0 }));
// Consent to collect health data (features/healthConsent.ts). Granted for
// every test except the one that checks the refusal.
let consentGranted = true;
// What the file says right now (healthAgreementOnFile re-reads it), and the
// session's generation, which a withdrawal moves.
let agreementOnFile = true;
/** The file is there and cannot be read right now. */
let agreementUnread = false;
let generation = 0;
vi.mock("../features/healthConsent", () => ({
  healthConsentOnFile: async () => consentGranted,
  healthConsentGranted: () => consentGranted,
  loadHealthConsent: async () => consentGranted,
  healthAgreementGone: async () => !agreementUnread && !(consentGranted && agreementOnFile),
  healthAgreementOnFile: async () => (consentGranted && agreementOnFile && !agreementUnread ? "2026-01-01T00:00:00Z" : undefined),
  healthConsentGeneration: () => generation,
  stillCollecting: (g: number) => consentGranted && g === generation,
}));
// The separate yes or no for ConjureOS Chat (features/chatConsent.ts): what
// chat-consent.json says right now, a withdrawal here, and the generation a
// decision here moves.
let chatOnFile = true;
let chatHeldHere = false;
let chatGeneration = 0;
/** How often a stale Chat agreement was asked to be cleared. */
let staleChatCleared = 0;
vi.mock("../features/chatConsent", () => ({
  chatAgreedOnFile: async () => (!chatHeldHere && chatOnFile ? "2026-11-01T00:00:00Z" : undefined),
  chatConsentGeneration: () => chatGeneration,
  stillChatAgreed: (g: number) => !chatHeldHere && g === chatGeneration,
  withdrawStaleChatAgreement: async () => {
    staleChatCleared++;
    return true;
  },
}));

let actions: Record<string, Handler> = {};

beforeEach(async () => {
  consentGranted = true;
  agreementOnFile = true;
  agreementUnread = false;
  generation = 0;
  chatOnFile = true;
  chatHeldHere = false;
  chatGeneration = 0;
  staleChatCleared = 0;
  db.water = [];
  db.sleep = [];
  db.symptoms = [];
  db.weights = [];
  db.removed = [];
  db.quantities = {};
  (globalThis as { window?: unknown }).window = {
    __conjureos: {
      actions: {
        register: async (map: Record<string, Handler>) => void (actions = map),
      },
    },
  };
  // The food handlers are off in Conjure Fitness but still tested, so ask for
  // them explicitly (see registerActions' includeNutrition).
  const { registerActions } = await import("./actions");
  await registerActions({ includeNutrition: true });
});

const call = (name: string, params?: unknown) => {
  const fn = actions[name];
  if (!fn) throw new Error(`action ${name} is not registered`);
  return fn(params);
};

const today = () => new Date().toISOString().slice(0, 10);

describe("what the orchestrator can reach", () => {
  it("registers every action the manifest declares, and nothing more", async () => {
    // The manifest is what the host validates against, so a handler without a
    // schema is unreachable and a schema without a handler is a broken promise.
    const pkg = (await import("../../package.json")) as unknown as {
      default: { conjureos: { actions?: Record<string, unknown> } };
    };
    const declared = Object.keys(pkg.default.conjureos.actions ?? {}).sort();
    // What App actually registers: the default, not the test's food-inclusive set.
    let published: Record<string, Handler> = {};
    (globalThis as { window?: unknown }).window = {
      __conjureos: { actions: { register: async (map: Record<string, Handler>) => void (published = map) } },
    };
    const { registerActions } = await import("./actions");
    await registerActions();
    expect(Object.keys(published).sort()).toEqual(declared);
    // Conjure Fitness declares exactly its four fitness actions.
    expect(NUTRITION_ENABLED).toBe(false);
    expect(declared).toEqual(["listWorkouts", "logWorkout", "nextWorkout", "trainingSummary"]);
  });

  it("does not expose consent, the pattern-finder, bulk clears, or goal writes", () => {
    // These are refusals, not omissions. See the header of actions.ts.
    for (const forbidden of [
      "grantAiConsent",
      "setAiConsent",
      "findPatterns",
      "askPatterns",
      "clearHistory",
      "clearAllHistories",
      "clearDiary",
      "saveGoals",
      "setGoals",
      "saveProfile",
      "savePlan",
      "clearPlan",
    ]) {
      expect(actions[forbidden]).toBeUndefined();
    }
  });
});

describe("logWater", () => {
  it("stores millilitres when given ounces", async () => {
    const res = (await call("logWater", { oz: 16 })) as { ml: number };
    expect(res.ml).toBe(473); // 16 fl oz
    expect(db.water[0]?.ml).toBe(473);
  });

  it("takes ml unchanged", async () => {
    expect((await call("logWater", { ml: 500 })) as { ml: number }).toMatchObject({ ml: 500 });
  });

  it("refuses both units at once rather than guessing", async () => {
    await expect(call("logWater", { ml: 500, oz: 16 })).rejects.toThrow(/not both/);
  });

  it("refuses neither", async () => {
    await expect(call("logWater", {})).rejects.toThrow(/required/);
  });

  it("refuses an implausible amount", async () => {
    await expect(call("logWater", { ml: 9000 })).rejects.toThrow(/implausibly large/);
  });
});

// Bug 1: the shape check `/^\d{4}-\d{2}-\d{2}$/` let calendar dates that don't
// exist (Feb 30, month 13) through, so an orchestrator-computed date could
// write an entry that recentNutrition/recentWellbeing — which only ever walk
// real calendar days — can never surface again. `date` is shared by every
// write handler via `asDate`, so exercising it through one (logWater) covers
// all of them.
describe("date validation (asDate)", () => {
  it("rejects a day that does not exist in that month", async () => {
    await expect(call("logWater", { ml: 500, date: "2026-02-30" })).rejects.toThrow(
      /real calendar date/,
    );
  });

  it("rejects a month that does not exist", async () => {
    await expect(call("logWater", { ml: 500, date: "2026-13-01" })).rejects.toThrow(
      /real calendar date/,
    );
  });

  it("still accepts a real date, including a leap day", async () => {
    const res = (await call("logWater", { ml: 500, date: "2028-02-29" })) as { ml: number };
    expect(res.ml).toBe(500);
  });
});

describe("logSleep", () => {
  it("reads a bedtime after the wake time as the night before", async () => {
    const res = (await call("logSleep", {
      bedTime: "23:30",
      wakeTime: "07:00",
      wakeDate: "2026-09-05",
    })) as { minutes: number; date: string };
    expect(res.minutes).toBe(450); // 7h30m
    expect(res.date).toBe("2026-09-05");
  });

  it("handles a bedtime after midnight", async () => {
    const res = (await call("logSleep", {
      bedTime: "01:15",
      wakeTime: "08:00",
      wakeDate: "2026-09-05",
    })) as { minutes: number };
    expect(res.minutes).toBe(405);
  });

  it("rejects a clock face it cannot read", async () => {
    await expect(call("logSleep", { bedTime: "half nine", wakeTime: "07:00" })).rejects.toThrow(
      /HH:MM/,
    );
  });

  it("rejects an implausibly long night instead of storing it", async () => {
    await expect(
      call("logSleep", { bedTime: "08:00", wakeTime: "07:00", wakeDate: "2026-09-05" }),
    ).rejects.toThrow(/check bedTime and wakeTime/);
  });

  // Bug 2: the param is `wakeDate`, not `date` — the old name let a caller
  // pass the BEDTIME's date (very plausible for "I went to bed at 11:30 on
  // the 4th") and file the night a day early with the duration still correct.
  // Passing the old `date` name now does nothing but fall through to
  // "defaults to today," rather than being silently accepted as the wake day.
  it("refuses the pre-1.34 `date` field loudly instead of silently using today", async () => {
    // A caller left on the 1.33.0 contract must fail visibly, not quietly log
    // the night under the wrong day — that would be worse than the bug the
    // rename fixed.
    await expect(
      call("logSleep", { bedTime: "23:30", wakeTime: "07:00", date: "2026-09-05" }),
    ).rejects.toThrow(/wakeDate/);
  });

  it("files the night under wakeDate, not the bedtime's date", async () => {
    // Going to bed at 23:30 on the 4th and waking at 07:00 on the 5th is filed
    // under the 5th — the caller must state the wake day explicitly.
    const res = (await call("logSleep", {
      bedTime: "23:30",
      wakeTime: "07:00",
      wakeDate: "2026-09-05",
    })) as { date: string };
    expect(res.date).toBe("2026-09-05");
  });
});

describe("logSymptom", () => {
  it("records the label, severity and note", async () => {
    await call("logSymptom", { label: "Heartburn", severity: 3, note: "after pizza" });
    expect(db.symptoms[0]).toMatchObject({ label: "Heartburn", severity: 3, note: "after pizza" });
  });

  it("clamps severity into the 1-5 scale", async () => {
    await call("logSymptom", { label: "Headache", severity: 99 });
    expect(db.symptoms[0]?.severity).toBe(5);
  });

  it("requires a label", async () => {
    await expect(call("logSymptom", {})).rejects.toThrow(/label/);
  });
});

describe("logWeight", () => {
  it("converts pounds to kilograms", async () => {
    const res = (await call("logWeight", { lb: 180 })) as { weightKg: number };
    expect(res.weightKg).toBeCloseTo(81.6, 1);
  });

  it("keeps one weight per day", async () => {
    await call("logWeight", { kg: 82, date: "2026-09-05" });
    await call("logWeight", { kg: 81, date: "2026-09-05" });
    expect(db.weights).toHaveLength(1);
    expect(db.weights[0]?.weightKg).toBe(81);
  });
});

// Bug 3: logRecipeMeal's `Number(p.servings) || 1` treated an explicit
// `servings: 0` as absent and silently logged a full serving's calories for a
// user who said they had none. Validation runs before the recipe lookup, so
// this doesn't need recipeBridge mocked.
describe("logRecipeMeal", () => {
  it("refuses an explicit zero servings rather than logging a full one", async () => {
    await expect(call("logRecipeMeal", { slug: "any-recipe", servings: 0 })).rejects.toThrow(
      /positive/,
    );
  });
});

describe("corrections", () => {
  it("changes a logged food's quantity", async () => {
    await call("setFoodQuantity", { id: "d1", quantity: 2 });
    expect(db.quantities.d1).toBe(2);
  });

  it("refuses a non-positive quantity", async () => {
    await expect(call("setFoodQuantity", { id: "d1", quantity: 0 })).rejects.toThrow(/positive/);
  });

  // Bug 4: positivity was checked on the RAW input, then the value was
  // rounded to 2dp without re-checking, so a positive-but-sub-minimum
  // quantity like 0.004 rounded down to a bare 0 in storage. It now clamps
  // into the schema's stated minimum (0.01) before rounding, so it is never
  // rounded back out of range.
  it("clamps a positive quantity finer than the schema minimum, rather than storing zero", async () => {
    const res = (await call("setFoodQuantity", { id: "d1", quantity: 0.004 })) as {
      quantity: number;
    };
    expect(res.quantity).toBe(0.01);
    expect(db.quantities.d1).toBe(0.01);
  });

  it("deletes one record of each kind", async () => {
    for (const kind of ["food", "water", "sleep", "symptom", "workout"]) {
      await call("deleteEntry", { kind, id: "x1" });
    }
    await call("deleteEntry", { kind: "weight", id: "2026-09-05" });
    expect(db.removed).toEqual([
      "food:x1",
      "water:x1",
      "sleep:x1",
      "symptom:x1",
      "workout:x1",
      "weight:2026-09-05",
    ]);
  });

  it("refuses a kind it does not know rather than silently doing nothing", async () => {
    await expect(call("deleteEntry", { kind: "everything", id: "x" })).rejects.toThrow(
      /must be one of/,
    );
    expect(db.removed).toEqual([]);
  });

  it("requires a date for a weight delete, since weight is keyed by day", async () => {
    await expect(call("deleteEntry", { kind: "weight", id: "w1" })).rejects.toThrow(/YYYY-MM-DD/);
  });
});

describe("wellbeing reads never carry the symptom note", () => {
  it("returns label, severity and time but not the free text", async () => {
    const date = today();
    db.symptoms.push({
      id: "s1",
      date,
      loggedAt: new Date(`${date}T21:40:00`).toISOString(),
      label: "Heartburn",
      severity: 3,
      note: "after the antibiotics",
    });
    const day = (await call("dayWellbeing")) as {
      symptoms: { label: string; severity?: number; at: string }[];
    };
    expect(day.symptoms[0]).toEqual({ label: "Heartburn", severity: 3, at: "21:40" });
    expect(JSON.stringify(day)).not.toContain("antibiotics");
  });

  it("holds the note back across a range too", async () => {
    const date = today();
    db.symptoms.push({
      id: "s1",
      date,
      loggedAt: new Date(`${date}T09:00:00`).toISOString(),
      label: "Headache",
      note: "secret",
    });
    const res = (await call("recentWellbeing", { days: 3 })) as { days: unknown[] };
    expect(res.days).toHaveLength(3);
    expect(JSON.stringify(res)).not.toContain("secret");
    expect(JSON.stringify(res)).toContain("Headache");
  });

  it("totals water and sleep for the day", async () => {
    const date = today();
    db.water.push({ id: "w1", date, ml: 300, loggedAt: new Date().toISOString() });
    db.water.push({ id: "w2", date, ml: 500, loggedAt: new Date().toISOString() });
    db.sleep.push({
      id: "n1",
      date,
      bedAt: new Date(`${date}T00:00:00`).toISOString(),
      wakeAt: new Date(`${date}T07:00:00`).toISOString(),
    });
    db.weights.push({ date, weightKg: 82.4 });
    const day = (await call("dayWellbeing", { date })) as {
      waterMl: number;
      sleepMinutes: number;
      weightKg?: number;
    };
    expect(day.waterMl).toBe(800);
    expect(day.sleepMinutes).toBe(420);
    expect(day.weightKg).toBe(82.4);
  });

  it("caps the range rather than trusting the caller", async () => {
    const res = (await call("recentWellbeing", { days: 999 })) as { days: unknown[] };
    expect(res.days).toHaveLength(14);
  });

  // Bug 4: `asNonNegInt(p.days, "days", 14) || 7` treated an explicit `days: 0`
  // as absent and silently returned the 7-day default. It's the mirror image
  // of the "caps the range" case above: excessive is clamped down, but zero
  // (a different request, not a smaller one) is rejected outright rather than
  // guessing what the caller meant.
  it("refuses an explicit days: 0 rather than defaulting to 7", async () => {
    await expect(call("recentWellbeing", { days: 0 })).rejects.toThrow(/positive/);
  });
});

describe("recentNutrition", () => {
  it("refuses an explicit days: 0 rather than defaulting to 7", async () => {
    await expect(call("recentNutrition", { days: 0 })).rejects.toThrow(/positive/);
  });
});

describe("without consent to collect health data", () => {
  it("refuses fitness actions", async () => {
    consentGranted = false;
    await expect(async () => call("listWorkouts")).rejects.toThrow(/keep your health data/);
    await expect(async () => call("logWorkout", { name: "Run", minutes: 30 })).rejects.toThrow(/keep your health data/);
  });

  it("answers every declared action with ConjureOS's needs-consent marker, so Chat can offer to open the app (ConjureOS #1156)", async () => {
    consentGranted = false;
    const pkg = (await import("../../package.json")) as unknown as {
      default: { conjureos: { actions: Record<string, unknown> } };
    };
    for (const name of Object.keys(pkg.default.conjureos.actions)) {
      const err = await Promise.resolve()
        .then(() => call(name, { durationMin: 30 }))
        .then(
          () => null,
          (e: unknown) => e,
        );
      expect(err, name).toBeInstanceOf(Error);
      expect((err as Error).message, name).toBe(
        "NEEDS_CONSENT:Open Conjure Fitness and agree to let it keep your health data.",
      );
    }
  });
});

/**
 * ConjureOS #1230: Chat stamps a call that will reach a model with
 * `__caller.forModel`. Such a read needs the agreement as the file says right
 * now, not as the session last saw it, and a withdrawal while the handler runs
 * keeps the answer back.
 */
describe("a read that will reach a model (ConjureOS #1230)", () => {
  const forModel = (extra: Record<string, unknown> = {}) => ({ ...extra, __caller: { forModel: true } });
  const NEEDS = /^NEEDS_CONSENT:/;

  it("is refused after another device withdrew, though this session was granted", async () => {
    agreementOnFile = false;
    await expect(call("listWorkouts", forModel())).rejects.toThrow(NEEDS);
    await expect(call("trainingSummary", forModel())).rejects.toThrow(NEEDS);
    await expect(call("nextWorkout", forModel())).rejects.toThrow(NEEDS);
  });

  it("is refused for the food reads too", async () => {
    agreementOnFile = false;
    await expect(call("todayTotals", forModel())).rejects.toThrow(NEEDS);
    await expect(call("recentWellbeing", forModel())).rejects.toThrow(NEEDS);
  });

  it("answers while the agreement is on file, without leaking the stamp to the handler", async () => {
    const out = (await call("recentWellbeing", forModel({ days: 2 }))) as { days: unknown[] };
    expect(out.days).toHaveLength(2);
  });

  it("keeps the answer back when a withdrawal lands during the handler", async () => {
    // The handler reads the repository; withdraw while it does.
    const orig = repo.listWeights;
    repo.listWeights = async () => {
      generation++;
      return orig();
    };
    try {
      await expect(call("recentWellbeing", forModel())).rejects.toThrow(NEEDS);
    } finally {
      repo.listWeights = orig;
    }
  });

  it("keeps the answer back when another device withdraws during the handler", async () => {
    // A sync writes the file as withdrawn; this session's own state is untouched.
    const orig = repo.listWeights;
    repo.listWeights = async () => {
      agreementOnFile = false;
      return orig();
    };
    try {
      await expect(call("recentWellbeing", forModel())).rejects.toThrow(NEEDS);
    } finally {
      repo.listWeights = orig;
    }
  });

  it("is refused with no stamp outside the phone's WebView, where an older ConjureOS may be Chat", async () => {
    agreementOnFile = false;
    await expect(call("listWorkouts")).rejects.toThrow(NEEDS);
    await expect(call("listWorkouts", {})).rejects.toThrow(NEEDS);
  });

  it("keeps today's rule for an unstamped call inside the phone's WebView", async () => {
    agreementOnFile = false;
    (window as unknown as { ReactNativeWebView?: unknown }).ReactNativeWebView = {};
    try {
      await expect(call("recentWellbeing")).resolves.toBeDefined();
    } finally {
      delete (window as unknown as { ReactNativeWebView?: unknown }).ReactNativeWebView;
    }
  });

  it("keeps today's rule for forModel:false, even with no agreement re-read to find", async () => {
    agreementOnFile = false;
    await expect(call("recentWellbeing", { __caller: { forModel: false } })).resolves.toBeDefined();
  });

  it("never gates a write on the re-read, or on the Chat agreement", async () => {
    agreementOnFile = false;
    chatOnFile = false;
    await expect(call("logWater", { ml: 200, __caller: { forModel: true } })).resolves.toBeDefined();
  });

  it("still refuses everything while there is no consent at all", async () => {
    consentGranted = false;
    await expect(call("listWorkouts", { __caller: { forModel: false } })).rejects.toThrow(/keep your health data/);
  });

  it("strips the stamp so a handler never sees it", async () => {
    const { FITNESS_ACTIONS } = await import("./fitnessActions");
    const { registerActions } = await import("./actions");
    const orig = FITNESS_ACTIONS.nextWorkout;
    const seen: unknown[] = [];
    FITNESS_ACTIONS.nextWorkout = async (p?: unknown) => {
      seen.push(p);
      return {} as never;
    };
    try {
      await registerActions({ includeNutrition: true });
      await call("nextWorkout", { extra: 1, __caller: { forModel: false } });
      await call("nextWorkout", { __caller: { forModel: false } });
    } finally {
      FITNESS_ACTIONS.nextWorkout = orig as NonNullable<typeof orig>;
    }
    expect(seen).toEqual([{ extra: 1 }, {}]);
  });

  it("reads exactly the actions the manifest declares as actions.read", async () => {
    const pkg = (await import("../../package.json")) as unknown as {
      default: { conjureos: { actions: Record<string, { permission: string }> } };
    };
    const { MODEL_READ_ACTIONS } = await import("./actions");
    const declared = Object.entries(pkg.default.conjureos.actions)
      .filter(([, a]) => a.permission === "actions.read")
      .map(([n]) => n);
    expect(declared.length).toBeGreaterThan(0);
    for (const n of declared) expect(MODEL_READ_ACTIONS.has(n), n).toBe(true);
    // Every other name it lists is a write-free food read that is off here.
    for (const n of MODEL_READ_ACTIONS) expect(declared.includes(n) || /Nutrition|Wellbeing|Totals/.test(n), n).toBe(true);
  });
});

/**
 * PM decision 2026-11-06 (ConjureOS #1230): Conjure Fitness asks a separate
 * yes or no for ConjureOS Chat. A read that will reach a model needs both
 * agreements: the one to keep health data, and the one for Chat. Both are
 * read from their files again, before the handler and when it answers.
 */
describe("a read for a model needs both agreements", () => {
  const forModel = (extra: Record<string, unknown> = {}) => ({ ...extra, __caller: { forModel: true } });
  const NEEDS_CHAT = /^NEEDS_CONSENT:.*ConjureOS Chat/;
  const NEEDS_KEEP = /^NEEDS_CONSENT:.*keep your health data/;

  it("is refused when only the agreement to keep health data is in place", async () => {
    chatOnFile = false;
    await expect(call("listWorkouts", forModel())).rejects.toThrow(NEEDS_CHAT);
    await expect(call("trainingSummary", forModel())).rejects.toThrow(NEEDS_CHAT);
    await expect(call("nextWorkout", forModel())).rejects.toThrow(NEEDS_CHAT);
    await expect(call("recentWellbeing", forModel())).rejects.toThrow(NEEDS_CHAT);
  });

  it("is refused when only the Chat agreement is in place", async () => {
    agreementOnFile = false;
    await expect(call("listWorkouts", forModel())).rejects.toThrow(NEEDS_KEEP);
    consentGranted = false;
    await expect(call("nextWorkout", forModel())).rejects.toThrow(NEEDS_KEEP);
  });

  /**
   * ConjureOS reads chat-consent.json alone, so a read for a model means it
   * reads Chat as agreed. Without the agreement to keep health data on file,
   * that Chat agreement is stale, and it is cleared before the refusal goes
   * back, or ConjureOS keeps sending what the conversation holds (#1230 review).
   */
  it("clears the Chat agreement when it is refused for want of the agreement to keep health data", async () => {
    agreementOnFile = false;
    await expect(call("listWorkouts", forModel())).rejects.toThrow(NEEDS_KEEP);
    expect(staleChatCleared).toBe(1);
  });

  it("does not clear it when the file could only not be read (bug hunt D8)", async () => {
    agreementUnread = true;
    await expect(call("listWorkouts", forModel())).rejects.toThrow(/^NEEDS_CONSENT:/);
    expect(staleChatCleared).toBe(0);
  });

  it("leaves the Chat agreement alone when both are in place, or when only Chat's is missing", async () => {
    await call("recentWellbeing", forModel({ days: 2 }));
    chatOnFile = false;
    await expect(call("recentWellbeing", forModel())).rejects.toThrow(NEEDS_CHAT);
    expect(staleChatCleared).toBe(0);
  });

  it("is refused after a withdrawal of Chat here", async () => {
    chatHeldHere = true;
    chatGeneration++;
    await expect(call("trainingSummary", forModel())).rejects.toThrow(NEEDS_CHAT);
  });

  it("answers with both in place", async () => {
    const out = (await call("recentWellbeing", forModel({ days: 2 }))) as { days: unknown[] };
    expect(out.days).toHaveLength(2);
  });

  it("keeps the answer back when Chat is withdrawn here during the handler", async () => {
    const orig = repo.listWeights;
    repo.listWeights = async () => {
      chatHeldHere = true;
      chatGeneration++;
      return orig();
    };
    try {
      await expect(call("recentWellbeing", forModel())).rejects.toThrow(NEEDS_CHAT);
    } finally {
      repo.listWeights = orig;
    }
  });

  it("keeps the answer back when another device withdraws Chat during the handler", async () => {
    const orig = repo.listWeights;
    repo.listWeights = async () => {
      chatOnFile = false;
      return orig();
    };
    try {
      await expect(call("recentWellbeing", forModel())).rejects.toThrow(NEEDS_CHAT);
    } finally {
      repo.listWeights = orig;
    }
  });

  it("keeps the answer back when Chat is withdrawn and allowed again during the handler", async () => {
    const orig = repo.listWeights;
    repo.listWeights = async () => {
      chatGeneration += 2;
      return orig();
    };
    try {
      await expect(call("recentWellbeing", forModel())).rejects.toThrow(NEEDS_CHAT);
    } finally {
      repo.listWeights = orig;
    }
  });

  it("needs both with no stamp outside the phone's WebView, where an older ConjureOS may be Chat", async () => {
    chatOnFile = false;
    await expect(call("listWorkouts")).rejects.toThrow(NEEDS_CHAT);
  });

  it("does not ask for the Chat agreement when another app reads (forModel false)", async () => {
    chatOnFile = false;
    await expect(call("recentWellbeing", { __caller: { forModel: false } })).resolves.toBeDefined();
  });
});

/* An app that is not on screen does not look for what other devices saved, so
 * an action called there answered from an old list (ConjureOS bug hunt d14). */
describe("what another device saved", () => {
  const seen = repo as { refresh?: () => Promise<void> };
  afterEach(() => {
    delete seen.refresh;
    vi.useRealTimers();
  });

  it("is taken in before an action answers", async () => {
    seen.refresh = async () => {
      await Promise.resolve();
      db.weights = [{ date: today(), weightKg: 71 } as WeightEntry];
      db.water = [{ id: "w9", date: today(), ml: 500, loggedAt: new Date().toISOString() } as WaterEntry];
    };
    expect(await call("dayWellbeing", {})).toMatchObject({ waterMl: 500 });
  });

  it("is not waited for longer than it takes, and an action answers with what is here", async () => {
    vi.useFakeTimers();
    seen.refresh = () => new Promise<void>(() => {});
    let answer: unknown;
    void call("dayWellbeing", {}).then((r) => (answer = r));
    await vi.advanceTimersByTimeAsync(LATEST_WAIT_MS - 1);
    expect(answer).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(answer).toBeTruthy();
  });

  it("is not looked at without the agreement to keep health data", async () => {
    seen.refresh = vi.fn(async () => {});
    consentGranted = false;
    await expect(call("dayWellbeing", {})).rejects.toThrow("NEEDS_CONSENT");
    expect(seen.refresh).not.toHaveBeenCalled();
  });
});
