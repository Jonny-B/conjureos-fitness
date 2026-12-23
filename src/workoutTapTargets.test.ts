/**
 * The workout screens are tapped on a phone, mid-exercise: their buttons are at
 * least 44px. jsdom computes no layout, so this reads the rules themselves.
 */
import { expect, it } from "vitest";

it.each([
  [".set-rpe .chip", "L39"],
  [".summary-set", "nit 4"],
  [".unfinished-actions .btn", "nit 4"],
  [".pause-card .btn", "nit 4"],
  [".pause-card .link-btn", "nit 4"],
])("%s is at least 44px (bug hunt D8 %s)", async (selector) => {
  // No Node types in this project: load fs without naming it to the compiler.
  const fsName = "node:fs";
  const fs = (await import(/* @vite-ignore */ fsName)) as { readFileSync(path: URL, enc: "utf8"): string };
  const css = fs.readFileSync(new URL("./styles.css", import.meta.url), "utf8");
  const at = css.indexOf(`\n${selector} {`);
  expect(at < 0 ? "" : css.slice(at, css.indexOf("}", at))).toMatch(/min-height:\s*44px/);
});
