/**
 * Mount a screen in jsdom and use it the way a person does: tap a button by its
 * words, type into a field a character at a time. For tests only.
 */
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { __resetRepository } from "../data/repository";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** An empty device: no browser storage, no app files, no store in memory. */
export function freshDevice(): Map<string, string> {
  const files = new Map<string, string>();
  localStorage.clear();
  window.__vfs = {
    read: async (p) => {
      const v = files.get(p);
      if (v === undefined) throw new Error(`ENOENT: ${p}`);
      return v;
    },
    write: async (p, c) => void files.set(p, c),
    exists: async (p) => files.has(p),
    ls: async () => [...files.keys()],
    mkdir: async () => {},
    rm: async (p) => void files.delete(p),
  };
  __resetRepository();
  return files;
}

/** Keep letting work land until `check` stops throwing (real timers, up to 2 s). */
export async function until(check: () => void): Promise<void> {
  for (let i = 0; ; i++) {
    try {
      return check();
    } catch (err) {
      if (i >= 200) throw err;
      await act(async () => void (await new Promise((r) => setTimeout(r, 10))));
    }
  }
}

let root: Root | null = null;
let host: HTMLDivElement | null = null;

const nextTask = () =>
  new Promise<void>((resolve) => {
    const c = new MessageChannel();
    c.port1.onmessage = () => {
      c.port1.close();
      resolve();
    };
    c.port2.postMessage(0);
  });

/** Let the screen's own promises land. Works under fake timers too. */
export const settle = () =>
  act(async () => {
    for (let i = 0; i < 25; i++) await nextTask();
  });

export async function mount(el: ReactElement): Promise<HTMLDivElement> {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(el));
  await settle();
  return host;
}

export async function rerender(el: ReactElement): Promise<void> {
  await act(async () => root!.render(el));
  await settle();
}

export async function unmount(): Promise<void> {
  if (root) await act(async () => root!.unmount());
  host?.remove();
  root = null;
  host = null;
}

export const text = () => document.body.textContent ?? "";

export const button = (words: string | RegExp): HTMLButtonElement | undefined =>
  [...document.querySelectorAll("button")].find((b) => {
    const label = `${b.textContent ?? ""} ${b.getAttribute("aria-label") ?? ""}`;
    return typeof words === "string" ? label.includes(words) : words.test(label.trim());
  });

export async function tap(words: string | RegExp): Promise<void> {
  const b = button(words);
  if (!b) throw new Error(`no button "${words}" in: ${text().slice(0, 400)}`);
  await act(async () => b.click());
  await settle();
}

/** Tap with a finger, which a keyboard's or a script's click is not; false when nothing answered. */
export async function touch(words: string | RegExp): Promise<boolean> {
  const b = button(words);
  if (!b) throw new Error(`no button "${words}" in: ${text().slice(0, 400)}`);
  let answered = false;
  await act(async () => {
    b.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    answered = b.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }));
  });
  await settle();
  return answered;
}

export const field = (label: string): HTMLInputElement => {
  const el = document.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
  if (!el) throw new Error(`no field "${label}" in: ${document.body.innerHTML.slice(0, 600)}`);
  return el;
};

const setValue = (el: HTMLInputElement, v: string) =>
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, v);

/** Clear the field, type `chars` one at a time, then leave it (unless `stay`). */
export async function typeIn(el: HTMLInputElement, chars: string, stay = false): Promise<void> {
  await act(async () => el.focus());
  await act(async () => {
    setValue(el, "");
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
  for (const ch of chars) {
    await act(async () => {
      setValue(el, el.value + ch);
      el.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }
  if (!stay) await act(async () => el.blur());
  await settle();
}
