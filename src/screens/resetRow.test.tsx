// @vitest-environment jsdom
/**
 * Bug hunt D8 F30: a clear that failed says so, and never "Cleared". Nor does
 * one that has not reached the account's file yet (Health review 9).
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let failing = true;
let writeFails = false;
const files = new Map([
  ["coach.json", "{}"],
  ["health-consent.json", JSON.stringify({ version: HEALTH_CONSENT_VERSION, acceptedAt: "2026-12-01T00:00:00.000Z" })],
  ["store.json", JSON.stringify({ v: 3, weights: [{ date: "2026-12-01", weightKg: 80 }] })],
]);
vi.stubGlobal("__vfs", {
  read: async (p: string) => files.get(p) ?? Promise.reject(new Error(`Not a file: ${p}`)),
  write: async (p: string, v: string) => {
    if (writeFails) throw new Error("bridge timeout");
    files.set(p, v);
  },
  exists: async (p: string) => files.has(p),
  ls: async () => [...files.keys()],
  mkdir: async () => {},
  rm: async (p: string) => {
    if (failing) throw new Error("bridge timeout");
    files.delete(p);
  },
});

import { __resetRepository, getRepository } from "../data/repository";
import { HEALTH_CONSENT_VERSION } from "../features/healthConsent";
import { SettingsSheet } from "./SettingsSheet";

let host: HTMLDivElement;
let root: Root;
beforeEach(async () => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () =>
    root.render(
      <SettingsSheet
        goals={{ calories: 2000, protein: 120, carbs: 200, fat: 67 }}
        profile={null}
        plan={null}
        onClose={() => {}}
        onSave={() => {}}
        onPlanChange={() => {}}
      />,
    ),
  );
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

const row = (label = "Coach memory") => [...host.querySelectorAll(".reset-row")].find((r) => r.textContent!.includes(label))!;
const tap = async (label?: string) => {
  await act(async () => row(label).querySelector("button")!.click());
  do await act(async () => new Promise((r) => setTimeout(r, 20)));
  while (row(label).textContent!.includes("Clearing…"));
};

it("says it could not clear, and clears on another try", async () => {
  await tap();
  await tap();
  expect(row().textContent).toContain("Could not delete: Coach memory. Try again.");
  expect(row().textContent).not.toContain("Cleared");
  expect(files.has("coach.json")).toBe(true);

  failing = false;
  await tap();
  await tap();
  expect(row().textContent).toContain("Cleared ✓");
  expect(row().textContent).not.toContain("Could not");
  expect(files.has("coach.json")).toBe(false);
});

it("says when it is not gone from the account yet, and that it will be", async () => {
  const kept = () => (JSON.parse(files.get("store.json")!) as { weights: unknown[] }).weights.length;
  expect(kept()).toBe(1);
  writeFails = true;
  await tap("Weight history");
  await tap("Weight history");
  expect(row("Weight history").querySelector('[role="status"]')?.textContent).toBe(
    "Cleared on this device. It leaves your account the next time Conjure Fitness is open and online.",
  );
  expect(row("Weight history").textContent).not.toContain("✓");
  expect(kept()).toBe(1);
  // Opened again once it can be written.
  writeFails = false;
  __resetRepository();
  await getRepository();
  expect(kept()).toBe(0);
  await tap("Weight history");
  await tap("Weight history");
  expect(row("Weight history").textContent).toContain("Cleared ✓");
  expect(row("Weight history").querySelector('[role="status"]')).toBeNull();
});

it("the second tap of a double tap clears nothing", async () => {
  failing = false;
  files.set("coach.json", "{}");
  const press = () =>
    act(async () => void row().querySelector("button")!.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 })));
  await press();
  await press();
  expect(row().textContent).toContain("Tap to confirm");
  expect(files.has("coach.json")).toBe(true);
  await act(async () => new Promise((r) => setTimeout(r, 520)));
  await press();
  expect(row().textContent).toContain("Cleared ✓");
  expect(files.has("coach.json")).toBe(false);
});
