// @vitest-environment jsdom
/** Bug hunt D8: pounds chosen before there is a plan were not saved. */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import { getRepository } from "../data/repository";
import { isAssumedWeight } from "../features/calories";
import { freshDevice, settle } from "../testing/screen";
import type { Profile } from "../types";
import { SettingsSheet } from "./SettingsSheet";

const goals = { calories: 2000, protein: 120, carbs: 200, fat: 67 };

async function chooseImperial(profile: Profile | null): Promise<void> {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  await act(async () => root.render(
    <SettingsSheet goals={goals} profile={profile} plan={null} onClose={() => {}} onSave={() => {}} onPlanChange={() => {}} />,
  ));
  await act(async () => [...host.querySelectorAll("button")].find((b) => b.textContent!.startsWith("Imperial"))!.click());
  await settle();
  await act(async () => root.unmount());
}

it("keeps the choice, on numbers nothing takes for the person's own", async () => {
  freshDevice();
  await chooseImperial(null);
  const saved = await (await getRepository()).getProfile();
  expect(saved?.units).toBe("imperial");
  expect(saved?.placeholderStats).toBe(true);
  expect(isAssumedWeight([], saved)).toBe(true);
});

it("changes only the units of a stored profile the app did not have at hand", async () => {
  freshDevice();
  const mine: Profile = { sex: "male", age: 44, heightCm: 181, weightKg: 92, activityLevel: "light", direction: "lose", units: "metric" };
  await (await getRepository()).saveProfile(mine);
  await chooseImperial(null);
  expect(await (await getRepository()).getProfile()).toEqual({ ...mine, units: "imperial" });
});
