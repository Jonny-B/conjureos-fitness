// @vitest-environment jsdom
/**
 * A GPS session whose location is denied (or fails) says so in plain words and
 * offers the manual entry, instead of "Waiting for GPS..." for ever.
 */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LocationSample } from "../bridge/location";
import { simulate, type Sim } from "../features/cardio/simulate";
import { button, mount, tap, text, touch, unmount } from "../testing/screen";
import type { CardioActual, Profile, Workout } from "../types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let fail: ((m: string) => void) | undefined;
let fix: ((s: LocationSample) => void) | undefined;
vi.mock("../bridge/location", async (orig) => ({
  ...(await orig<typeof import("../bridge/location")>()),
  isLocationAvailable: () => true,
  watchLocation: (on: (s: LocationSample) => void, onError?: (m: string) => void) => {
    fix = on;
    fail = onError;
    return () => {};
  },
}));

import { CardioPlayer } from "./CardioPlayer";

const WORKOUT = { id: "w", name: "Easy run", exercises: [], kind: "run" } as unknown as Workout;

let host: HTMLDivElement | null = null;
afterEach(() => {
  host?.remove();
  host = null;
  fail = undefined;
  vi.useRealTimers();
});

const buttonWith = (text: string) =>
  [...host!.querySelectorAll("button")].find((b) => b.textContent?.includes(text));

describe("CardioPlayer without GPS permission", () => {
  it("shows a plain message and a way to continue by hand", async () => {
    host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(<CardioPlayer workout={WORKOUT} units="metric" onFinish={() => {}} onCancel={() => {}} />);
    });
    await act(async () => void buttonWith("Start")!.click());
    expect(host.textContent).toContain("Waiting for GPS");

    await act(async () => fail?.("User denied Geolocation"));
    expect(host.textContent).not.toContain("Waiting for GPS");
    expect(host.textContent).toContain("Can't get your location");

    await act(async () => void buttonWith("Enter distance by hand")!.click());
    expect(host.querySelector(".cardio-player")).not.toBeNull();
    expect(host.textContent).not.toContain("Can't get your location");
  });
});

describe("CardioPlayer with a GPS that is no use", () => {
  const at = (sec: number, accuracy: number, lat = 40) => ({ lat, lon: -80, t: sec * 1000, accuracy });
  /** `sec` seconds, a fix this accurate every 5 of them. */
  const live = (sec: number, accuracy: number | null) =>
    act(async () => {
      for (let i = 0; i < sec; i += 5) {
        vi.advanceTimersByTime(5000);
        if (accuracy != null) fix!(at(i, accuracy));
      }
    });
  const begin = async () => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    await mount(<CardioPlayer workout={WORKOUT} units="metric" onFinish={() => {}} onCancel={() => {}} />);
    await tap("Start");
  };
  afterEach(unmount);

  it.each([["too rough", 80], ["silent", null]])("says so after half a minute, %s, and takes the distance by hand (bug hunt D8 nit 3)", async (_, accuracy) => {
    await begin();
    await live(20, accuracy);
    expect(text()).toContain("Waiting for GPS");
    expect(text()).not.toContain("No GPS signal");
    await live(15, accuracy);
    expect(text()).not.toContain("Waiting for GPS");
    expect(text()).toContain("No GPS signal good enough");
    await live(5, 10); // it comes good after all
    expect(text()).not.toContain("No GPS signal");
    expect(button("Enter distance by hand")).toBeUndefined();
  });

  it("goes to the entry by hand", async () => {
    await begin();
    await live(40, 80);
    await tap("Enter distance by hand");
    expect(text()).toContain("Distance");
  });

  it("does not say the app was closed when it was the signal that went (bug hunt D8 nit 2)", async () => {
    await begin();
    await live(5, 10);
    await live(120, null); // a tunnel, with the app open
    await act(async () => fix!(at(130, 10, 40.003)));
    expect(text()).toMatch(/Nothing was recorded for 2 min[^.]*there was no GPS signal\./);
  });
});

describe("the second tap of a double tap (bug hunt D8 L39)", () => {
  it("does not finish the run the first one started", async () => {
    const onFinish = vi.fn();
    await mount(<CardioPlayer workout={WORKOUT} units="metric" onFinish={onFinish} onCancel={() => {}} />);
    const unhurried = () => act(async () => void (await new Promise((r) => setTimeout(r, 320))));
    await unhurried();
    expect(await touch("Start")).toBe(true);
    await touch("Finish");
    await touch("Pause");
    expect(onFinish).not.toHaveBeenCalled();
    expect(button("Pause")).toBeDefined();
    await unhurried();
    await touch("Finish");
    expect(onFinish).toHaveBeenCalledTimes(1);
    await unmount();
  });
});

describe("CardioPlayer with GPS", () => {
  /** Start, live through `sim`, and hand back what Finish saves. */
  async function run(sim: Sim, units: Profile["units"] = "metric"): Promise<{ screen: string; saved: CardioActual }> {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    const onFinish = vi.fn();
    host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(<CardioPlayer workout={WORKOUT} units={units} onFinish={onFinish} onCancel={() => {}} />);
    });
    await act(async () => void buttonWith("Start")!.click());
    let clock = 0;
    await act(async () => {
      for (const f of simulate(sim).fixes) {
        vi.advanceTimersByTime(f.t - clock);
        clock = f.t;
        fix!(f);
      }
    });
    const screen = host.textContent!;
    await act(async () => void buttonWith("Finish")!.click());
    return { screen, saved: onFinish.mock.calls[0]![0] };
  }

  it("records a walk on the phone, and keeps the clock going (bug hunt D8 F1)", async () => {
    const { screen, saved } = await run({ legs: [{ kmh: 5, sec: 600 }], every: 2.5, accuracy: 10 });
    expect(saved.distanceKm).toBeGreaterThan(0.79);
    expect(saved.distanceKm).toBeLessThan(0.87);
    expect(saved.durationSec).toBeGreaterThan(590);
    expect(screen).not.toContain("Auto-paused");
  });

  it("times each mile for someone who uses miles (bug hunt D8 F15)", async () => {
    // 12 km/h is 8:03 a mile; 5 km is 3.1 miles.
    const { screen, saved } = await run({ legs: [{ kmh: 12, sec: 1500 }], every: 2.5, accuracy: 5, noise: 0 }, "imperial");
    expect(screen).toMatch(/mi 1 · 8:0[2-4]/);
    expect(screen).toContain("mi 3");
    expect(screen).not.toContain("mi 4");
    expect(saved.splits).toHaveLength(4); // kept by the kilometre
  });
});
