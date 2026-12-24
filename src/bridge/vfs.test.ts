// @vitest-environment jsdom
/** A file whose JSON is broken is set aside, so what it was for can start again,
 *  and one that cannot be read is left alone (bug hunt D8 nit 11). */
import { beforeEach, describe, expect, it } from "vitest";
import { loadMemory, remember } from "../features/coach/memory";
import { editCoachHistory, loadCoachHistory } from "../features/coach/thread";
import { archivePlan } from "../features/plan/planService";
import { clearHistory } from "../features/resetData";
import { freshDevice } from "../testing/screen";
import type { Plan } from "../types";

let files: Map<string, string>;
let told: string[];
beforeEach(() => {
  files = freshDevice();
  told = [];
  window.addEventListener("conjure-health:save-failed", (e) => told.push((e as CustomEvent).detail.message));
});

const BROKEN = '{"v":1,"notes":["knee is cr';
const cases: [string, string, () => Promise<unknown>, string][] = [
  ["coach memory", "coach", () => remember({ notes: ["likes rows"] }), "likes rows"],
  ["the coach chat", "coach-chat", () => editCoachHistory((m) => [...m, { role: "user", content: "hello" }]), "hello"],
  ["past plans", "plan-archive", () => archivePlan({ id: "p1" } as Plan), "p1"],
];

describe.each(cases)("%s", (_name, file, save, holds) => {
  it("starts again beside the broken copy, and says nothing failed", async () => {
    files.set(`${file}.json`, BROKEN);
    await loadMemory();
    await loadCoachHistory();
    await save();
    expect(files.get(`${file}.json`)).toContain(holds);
    expect(files.get(`${file}.broken.json`)).toBe(BROKEN);
    expect(told).toEqual([]);
  });

  it("keeps both when it breaks twice", async () => {
    files.set(`${file}.json`, BROKEN);
    await save();
    files.set(`${file}.json`, "[oops");
    await save();
    expect(files.get(`${file}.broken.json`)).toBe(`${BROKEN}\n[oops`);
  });

  it("is not written while it cannot be read, or while the copy cannot be kept", async () => {
    files.set(`${file}.json`, BROKEN);
    const { read, write } = window.__vfs!;
    window.__vfs!.write = async () => Promise.reject(new Error("disk full"));
    await save();
    window.__vfs!.write = write;
    window.__vfs!.read = async () => Promise.reject(new Error("bridge timeout"));
    await save();
    window.__vfs!.read = read;
    expect(files.get(`${file}.json`)).toBe(BROKEN);
    expect(files.has(`${file}.broken.json`)).toBe(false);
    expect(told.length).toBeGreaterThan(0);
    await save(); // works again, so the next failure is told again
  });
});

it("Reset deletes the copy too", async () => {
  files.set("coach.json", BROKEN);
  await remember({ notes: ["x"] });
  await clearHistory("coach");
  expect([...files.keys()].filter((f) => f.startsWith("coach"))).toEqual([]);
});
