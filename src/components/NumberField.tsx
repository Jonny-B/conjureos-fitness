import { useEffect, useState } from "react";

interface Props {
  /** The committed numeric value, or undefined when the field is empty. */
  value: number | undefined;
  onChange: (n: number | undefined) => void;
  min?: number;
  max?: number;
  /** Decimal places kept on blur (default 0 = whole numbers). Above 0 the phone
   *  shows the keyboard with a decimal key. */
  decimals?: number;
  className?: string;
  placeholder?: string;
  "aria-label"?: string;
}

/**
 * The number in what was typed. A phone's decimal key types the comma or the
 * point its language uses, so both mean the same thing.
 */
export function parseTyped(raw: string, decimals = 0): number | undefined {
  const s = raw.trim();
  if (!/\d/.test(s)) return undefined;
  // Where only whole numbers are allowed, "1,200" is twelve hundred.
  if (decimals === 0 && /^\d{1,3}[.,]\d{3}$/.test(s)) return Number(s.replace(/[.,]/, ""));
  const n = Number(s.replace(",", "."));
  return Number.isFinite(n) ? n : undefined;
}

/**
 * A numeric input that lets you actually type. The old profile/goals form
 * clamped every keystroke, so `Number("")===0` snapped a cleared field to the
 * min and a partial "7" (toward "70") jumped to 25 mid-entry. This holds a
 * RAW STRING while editing, allows empty, emits the parsed value live
 * (unclamped, so multi-digit entry isn't fought), and only clamps + rounds on
 * blur. Same pattern the plan wizard already uses for height/weight.
 */
export function NumberField({ value, onChange, min, max, decimals = 0, className = "text-input", placeholder, "aria-label": ariaLabel }: Props) {
  const [raw, setRaw] = useState<string>(value != null ? String(value) : "");
  // Whether the field is currently being edited. Prop→field resync is suppressed
  // while focused (see below).
  const [focused, setFocused] = useState(false);

  // Resync from the outside only when the committed value changes to something
  // the field isn't already showing (e.g. "Use recommended" sets goals). CRUCIAL:
  // never while the field is focused. In a UNIT-CONVERTED field (imperial weight /
  // goal weight) every keystroke emits a value the parent stores as kg (rounded to
  // 0.1) and hands back as a *different* lb number — e.g. typing "1" round-trips to
  // "1.1". Resyncing to that mid-type overwrote the user's digits with the
  // converted value (the "decimals get added while I type" bug) and jumped the
  // caret. While focused, the raw typed string is authoritative; blur clamps/rounds.
  useEffect(() => {
    if (focused) return;
    if (value !== parseTyped(raw, decimals)) setRaw(value != null ? String(value) : "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, focused]);

  const commit = () => {
    let n = parseTyped(raw, decimals);
    if (n != null) {
      const p = 10 ** decimals;
      n = Math.round(n * p) / p;
      if (min != null) n = Math.max(min, n);
      if (max != null) n = Math.min(max, n);
    }
    setRaw(n == null ? "" : raw.includes(",") ? String(n).replace(".", ",") : String(n));
    onChange(n);
  };

  return (
    <input
      className={className}
      type="text"
      inputMode={decimals > 0 ? "decimal" : "numeric"}
      value={raw}
      placeholder={placeholder}
      aria-label={ariaLabel}
      onFocus={() => setFocused(true)}
      onChange={(e) => {
        const v = e.target.value;
        // Digits and one separator; empty allowed.
        if (/^\d*[.,]?\d*$/.test(v)) {
          setRaw(v);
          onChange(parseTyped(v, decimals));
        }
      }}
      onBlur={() => {
        commit();
        setFocused(false);
      }}
    />
  );
}
