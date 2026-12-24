// @vitest-environment jsdom
/** Every sheet a person can reach is a dialog: named, holding focus, and Escape closes it (live finding L38). */
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AskFirst } from "../components/AskFirst";
import { ChatConsentSheet } from "../components/ChatConsentSheet";
import { DayCheckinSheet } from "../components/DayCheckin";
import { HealthDataPolicy } from "../components/HealthDataPolicy";
import { ProgramEditor } from "../components/ProgramEditor";
import { DEFAULT_GOALS } from "../types";
import { SettingsSheet } from "./SettingsSheet";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  localStorage.clear();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

const none = () => {};
const render = (sheet: ReactElement) => act(async () => root.render(sheet));
const dialogs = () => [...host.querySelectorAll('[role$="dialog"]')].map((d) => d.getAttribute("aria-label"));
const escape = () => act(async () => void document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true })));

/** Drawn only with food tracking on, which Fitness has off. */
const FOOD = /\/(AiConsentSheet|SleepSheet|SymptomSheet|CoachChatModal|JournalEntrySheet|MealDetailScreen|AddFoodScreen)\.tsx$/;

it("every sheet in the source is one", () => {
  const files = import.meta.glob<string>(["../**/*.tsx", "!../**/*.test.tsx"], { query: "?raw", import: "default", eager: true });
  const layers = Object.entries(files)
    .filter(([path]) => !FOOD.test(path))
    .flatMap(([, src]) => src.match(/className="(sheet-backdrop|pause-overlay)"[^\n]*/g) ?? []);
  expect(layers.length).toBeGreaterThan(10);
  for (const line of layers) expect(line).toMatch(/\{\.\.\.(layer|dialog)\}/);
});

describe("Escape closes", () => {
  const settings = (close: () => void) => (
    <SettingsSheet goals={DEFAULT_GOALS} profile={null} plan={null} onClose={close} onSave={none} onPlanChange={none} />
  );
  const program = { workouts: [], benchmarks: [], analysisCursor: 0 };
  const sheets: [string, (close: () => void) => ReactElement][] = [
    ["Settings", settings],
    ["Consumer Health Data Privacy", (close) => <HealthDataPolicy onClose={close} />],
    ["Edit workouts", (close) => <ProgramEditor program={program} mode="get_fit" injuries={[]} units="metric" onSave={none} onCancel={close} />],
    ["How did your day go?", (close) => <DayCheckinSheet date="2026-08-02" onClose={close} onComplete={none} onPlanChange={none} onEditPlan={none} />],
    ["Discard this run?", (close) => <AskFirst title="Discard this run?" body="" keep="Keep going" lose="Discard" onKeep={close} onLose={none} />],
  ];
  it.each(sheets)("%s", async (name, sheet) => {
    const close = vi.fn();
    await render(sheet(close));
    expect(dialogs()).toEqual([name]);
    expect(host.querySelector('[role$="dialog"]')!.contains(document.activeElement)).toBe(true);
    await escape();
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("the policy over Settings, and leaves Settings open", async () => {
    const close = vi.fn();
    await render(settings(close));
    const link = [...host.querySelectorAll("button")].find((b) => b.textContent?.includes("Privacy"))!;
    await act(async () => link.click());
    expect(dialogs()).toEqual(["Settings", "Consumer Health Data Privacy"]);
    await escape();
    expect(dialogs()).toEqual(["Settings"]);
    expect(close).not.toHaveBeenCalled();
  });

  it("the question from ConjureOS Chat, but not while the answer is being saved", async () => {
    const dismiss = vi.fn();
    await render(<ChatConsentSheet asked={false} onAllow={none} onDontAllow={none} onDismiss={dismiss} />);
    await escape();
    expect(dismiss).toHaveBeenCalledTimes(1);
    await act(async () => [...host.querySelectorAll("button")].find((b) => b.textContent === "Allow")!.click());
    await escape();
    expect(dismiss).toHaveBeenCalledTimes(1);
  });
});
