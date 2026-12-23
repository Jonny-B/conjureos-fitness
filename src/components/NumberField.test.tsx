// @vitest-environment jsdom
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { field, mount, typeIn, unmount } from "../testing/screen";
import { NumberField } from "./NumberField";
import { HeightField } from "./PlanFields";

afterEach(unmount);

let value: number | undefined;
function Field({ decimals, max, start }: { decimals?: number; max?: number; start?: number }) {
  const [v, setV] = useState<number | undefined>(start);
  value = v;
  return <NumberField value={v} onChange={setV} decimals={decimals} max={max} aria-label="n" />;
}

describe("NumberField", () => {
  it("reads a comma as a point, and leaves the comma that was typed", async () => {
    await mount(<Field decimals={1} />);
    await typeIn(field("n"), "82,4", true);
    expect(value).toBe(82.4);
    await typeIn(field("n"), "82,4");
    expect(value).toBe(82.4);
    expect(field("n").value).toBe("82,4");
  });

  it("keeps a decimal while it is being typed", async () => {
    await mount(<Field decimals={2} />);
    await typeIn(field("n"), "12.", true);
    expect(field("n").value).toBe("12.");
    await typeIn(field("n"), "61.25");
    expect(field("n").value).toBe("61.25");
    expect(value).toBe(61.25);
  });

  it("shows the decimal keyboard only where decimals are allowed", async () => {
    await mount(<Field decimals={1} />);
    expect(field("n").inputMode).toBe("decimal");
    await unmount();
    await mount(<Field />);
    expect(field("n").inputMode).toBe("numeric");
  });

  it("reads 1,200 as twelve hundred in a field of whole numbers", async () => {
    await mount(<Field />);
    await typeIn(field("n"), "1,200");
    expect(value).toBe(1200);
    expect(field("n").value).toBe("1200");
  });

  it("cuts a value over the maximum on leaving, and empties a lone separator", async () => {
    await mount(<Field decimals={1} max={400} />);
    await typeIn(field("n"), "824,5");
    expect(value).toBe(400);
    await typeIn(field("n"), ",");
    expect(value).toBeUndefined();
    expect(field("n").value).toBe("");
  });
});

describe("height in feet and inches", () => {
  it("takes a comma in the inches", async () => {
    let cm: number | undefined;
    await mount(<HeightField units="imperial" heightCm={undefined} onChange={(n) => (cm = n)} />);
    await typeIn(field("Height feet"), "5");
    await typeIn(field("Height inches"), "10,5");
    expect(field("Height inches").value).toBe("10,5");
    expect(cm).toBe(179.1);
  });
});
