// @vitest-environment jsdom
/** Bug hunt D8 F30: a clear that failed says so, and never "Cleared". */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let failing = true;
const files = new Map([["coach.json", "{}"]]);
vi.stubGlobal("__vfs", {
  read: async (p: string) => files.get(p) ?? Promise.reject(new Error(`Not a file: ${p}`)),
  write: async (p: string, v: string) => void files.set(p, v),
  exists: async (p: string) => files.has(p),
  ls: async () => [],
  mkdir: async () => {},
  rm: async (p: string) => {
    if (failing) throw new Error("bridge timeout");
    files.delete(p);
  },
});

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

const row = () => [...host.querySelectorAll(".reset-row")].find((r) => r.textContent!.includes("Coach memory"))!;
const tap = () => act(async () => row().querySelector("button")!.click());

it("says it could not clear, and clears on another try", async () => {
  await tap();
  await tap();
  expect(row().textContent).toContain("could not be cleared");
  expect(row().textContent).not.toContain("Cleared");
  expect(files.has("coach.json")).toBe(true);

  failing = false;
  await tap();
  await tap();
  expect(row().textContent).toContain("Cleared ✓");
  expect(row().textContent).not.toContain("could not");
  expect(files.has("coach.json")).toBe(false);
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
