import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SAVE_FAILED_EVENT } from "../../data/saveFailure";
import type { CoachChatItem } from "./model";

// Node test environment: give the bridge a window to live on.
const g = globalThis as unknown as { window?: unknown };
if (!g.window) g.window = globalThis;

const files: Record<string, string> = {};

/** The host's files. `broken`: every read fails, though the files are there. */
let broken = false;
const missing = (p: string) => new Error(`Not a file: "${p}"`);
beforeEach(() => {
  for (const k of Object.keys(files)) delete files[k];
  broken = false;
  (window as unknown as { __vfs: unknown }).__vfs = {
    read: async (p: string) => {
      if (broken) throw new Error("vfs timeout");
      if (files[p] === undefined) throw missing(p);
      return files[p];
    },
    write: async (p: string, v: string) => void (files[p] = v),
    exists: async (p: string) => files[p] !== undefined,
    rm: async (p: string) => void delete files[p],
  };
});

import { MAX_STORED, editCoachHistory, loadCoachHistory } from "./thread";
import { loadMemory, remember } from "./memory";
import { archivePlan } from "../plan/planService";
import type { Plan } from "../../types";

const add = (...items: CoachChatItem[]) => editCoachHistory((old) => [...old, ...items]);
afterEach(() => {
  delete (window as unknown as { __conjureos?: unknown }).__conjureos;
  delete (window as unknown as { __vfs?: unknown }).__vfs;
});

/**
 * The coach lives in the Coach tab only. ConjureOS removed the app chat hub
 * (#513): no app takes a place in its Chat panel, so the coach neither posts
 * to nor listens on a `chat` bridge, even where an older shell offers one.
 */
describe("the coach conversation", () => {
  it("is the app's own file, read back and saved", async () => {
    files["coach-chat.json"] = JSON.stringify([{ role: "user", content: "hi" }]);
    expect(await loadCoachHistory()).toEqual([{ role: "user", content: "hi" }]);
    await add({ role: "user", content: "a" }, { role: "assistant", content: "b" });
    expect(JSON.parse(files["coach-chat.json"]!)).toHaveLength(3);
  });

  it("keeps the most recent turns only", async () => {
    const many = Array.from({ length: MAX_STORED + 5 }, (_, i) => ({ role: "user" as const, content: `m${i}` }));
    await add(...many);
    const saved = JSON.parse(files["coach-chat.json"]!);
    expect(saved).toHaveLength(MAX_STORED);
    expect(saved[0].content).toBe("m5");
  });

  it("never touches a chat bridge an older shell still offers", async () => {
    const chat = { post: vi.fn(), history: vi.fn(), threads: vi.fn(), onMessage: vi.fn() };
    (window as unknown as { __conjureos: unknown }).__conjureos = { chat };
    await loadCoachHistory();
    await add({ role: "user", content: "q" }, { role: "assistant", content: "r" });
    for (const fn of Object.values(chat)) expect(fn).not.toHaveBeenCalled();
  });

  it("the manifest asks for no place in the Chat panel", async () => {
    const pkg = (await import("../../../package.json")) as unknown as { conjureos: { permissions: string[] } };
    expect(pkg.conjureos.permissions).not.toContain("chat");
    expect(pkg.conjureos).not.toHaveProperty("chat");
  });
});

describe("a file that is there but cannot be read is not written over (bug hunt D8 F18)", () => {
  const told: string[] = [];
  const onFailed = (e: Event) => void told.push((e as CustomEvent<{ message: string }>).detail.message);
  const target = globalThis as unknown as EventTarget;
  const events = new EventTarget();
  beforeEach(() => {
    told.length = 0;
    if (typeof target.dispatchEvent !== "function") {
      (globalThis as { dispatchEvent?: unknown }).dispatchEvent = events.dispatchEvent.bind(events);
    }
    events.addEventListener(SAVE_FAILED_EVENT, onFailed);
  });
  afterEach(() => events.removeEventListener(SAVE_FAILED_EVENT, onFailed));

  it("the coach's memory", async () => {
    files["coach.json"] = JSON.stringify({ v: 1, notes: ["bad knee", "no running"], events: [], metrics: [] });
    const before = files["coach.json"];
    broken = true;
    await remember({ notes: ["trains early"] });
    await remember({ notes: ["hates burpees"] });
    expect(files["coach.json"]).toBe(before);
    expect(told).toEqual(["We couldn't save what your coach remembers. Please try again."]);
    broken = false;
    await remember({ notes: ["trains early"] });
    expect((await loadMemory()).notes).toEqual(["bad knee", "no running", "trains early"]);
  });

  it("the chat", async () => {
    files["coach-chat.json"] = JSON.stringify([{ role: "user", content: "hi" }]);
    const before = files["coach-chat.json"];
    broken = true;
    await add({ role: "user", content: "a" });
    expect(files["coach-chat.json"]).toBe(before);
    expect(told).toHaveLength(1);
  });

  it("past plans", async () => {
    files["plan-archive.json"] = JSON.stringify([{ id: "old" }]);
    const before = files["plan-archive.json"];
    broken = true;
    await archivePlan({ id: "new" } as Plan);
    expect(files["plan-archive.json"]).toBe(before);
    expect(told).toHaveLength(1);
    broken = false;
    await archivePlan({ id: "new" } as Plan);
    expect(JSON.parse(files["plan-archive.json"]!).map((p: Plan) => p.id)).toEqual(["new", "old"]);
  });

  it("starts empty when there is no file, and never from what another start left behind", async () => {
    await remember({ notes: ["one"] });
    delete files["coach.json"];
    expect((await loadMemory()).notes).toEqual([]);
    expect(told).toEqual([]);
  });
});
