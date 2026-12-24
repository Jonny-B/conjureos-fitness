// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { field, mount, tap, typeIn, unmount } from "../testing/screen";
import { ManualCardioEntry } from "./ManualCardioEntry";

afterEach(unmount);

it("saves the distance and time that were typed, decimals and all", async () => {
  const onSave = vi.fn();
  await mount(<ManualCardioEntry units="metric" onSave={onSave} onCancel={() => {}} />);
  await typeIn(field("Distance"), "5.25");
  await typeIn(field("Duration in minutes"), "31.5");
  expect(field("Distance").value).toBe("5.25");
  expect(field("Distance").inputMode).toBe("decimal");
  await tap("Save");
  expect(onSave.mock.calls[0]![0]).toMatchObject({ distanceKm: 5.25, durationSec: 1890 });
});
