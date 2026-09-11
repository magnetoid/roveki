"use client";

import { useRef } from "react";
import { cn } from "@/lib/utils";
import { Input } from "@/components/ui/input";

/**
 * The two-factor code field.
 *
 * Every MFA entry point in the app used to be a bare `<Input placeholder="123456">`,
 * which reads as "type something here" rather than "six digits, from the app on
 * your phone". Six boxes say the shape of the answer without a word of help text.
 *
 * The non-obvious requirement is `mode="recovery"`. The SAME endpoint that takes
 * a TOTP also redeems a recovery code, and recovery codes are `xxxx-xxxx-xxxx`
 * (14 characters) — six one-character boxes physically cannot accept one. So the
 * component collapses to a single field rather than the screen routing somewhere
 * else: a user locked out of their authenticator should not also have to find a
 * different page.
 *
 * Fully controlled and stateless — no effects, so nothing here can trip
 * `react-hooks/set-state-in-effect`, and the parent form owns the value it will
 * POST.
 */

const digitsOnly = (s: string) => s.replace(/\D/g, "");

export function CodeInput({
  value,
  onChange,
  mode = "otp",
  length = 6,
  onComplete,
  disabled = false,
  autoFocus = false,
  id,
  "aria-label": ariaLabel = "Verification code",
}: {
  value: string;
  onChange: (value: string) => void;
  /** "otp" = segmented digit boxes; "recovery" = one field for `xxxx-xxxx-xxxx`. */
  mode?: "otp" | "recovery";
  length?: number;
  /** Fired the moment the last box fills — lets the card submit without a click. */
  onComplete?: (value: string) => void;
  disabled?: boolean;
  autoFocus?: boolean;
  id?: string;
  "aria-label"?: string;
}) {
  const refs = useRef<Array<HTMLInputElement | null>>([]);

  if (mode === "recovery") {
    return (
      <Input
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value.slice(0, 32))}
        // The server normalises spaces/dashes and lowercases, so accept what the
        // user has written down rather than fighting their transcription.
        autoComplete="one-time-code"
        spellCheck={false}
        autoCapitalize="none"
        autoCorrect="off"
        placeholder="xxxx-xxxx-xxxx"
        disabled={disabled}
        autoFocus={autoFocus}
        aria-label={ariaLabel}
        className="h-[46px] rounded-lg text-center font-mono text-[15px] tracking-[0.18em]"
      />
    );
  }

  const focusBox = (i: number) => {
    const el = refs.current[Math.max(0, Math.min(length - 1, i))];
    el?.focus();
    el?.select();
  };

  const commit = (next: string) => {
    const v = next.slice(0, length);
    onChange(v);
    if (v.length === length) onComplete?.(v);
    return v;
  };

  const handleChange = (i: number, raw: string) => {
    const d = digitsOnly(raw);
    if (!d) {
      // The box was emptied (Delete, or Backspace on a filled box): drop that
      // digit and pull the rest left so the string stays gap-free.
      commit(value.slice(0, i) + value.slice(i + 1));
      return;
    }
    if (d.length > 1 || i >= value.length) {
      // A paste, an SMS/TOTP autofill, or simply typing past the end.
      const next = commit(value.slice(0, i) + d);
      focusBox(next.length);
      return;
    }
    // Retyping over a digit already in place.
    const next = commit(value.slice(0, i) + d.slice(-1) + value.slice(i + 1));
    focusBox(Math.min(i + 1, next.length));
  };

  const handleKeyDown = (i: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Backspace" && !value[i]) {
      // Backspace in an empty box reaches back — otherwise focus sticks and the
      // key appears to do nothing.
      e.preventDefault();
      if (i === 0) return;
      commit(value.slice(0, i - 1) + value.slice(i));
      focusBox(i - 1);
      return;
    }
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      focusBox(i - 1);
      return;
    }
    if (e.key === "ArrowRight") {
      e.preventDefault();
      focusBox(i + 1);
    }
  };

  const handlePaste = (i: number, e: React.ClipboardEvent<HTMLInputElement>) => {
    const d = digitsOnly(e.clipboardData.getData("text"));
    if (!d) return;
    e.preventDefault();
    const next = commit(value.slice(0, i) + d);
    focusBox(next.length);
  };

  return (
    <div role="group" aria-label={ariaLabel} className="flex justify-center gap-2">
      {Array.from({ length }, (_, i) => (
        <input
          key={i}
          ref={(el) => {
            refs.current[i] = el;
          }}
          id={i === 0 ? id : undefined}
          type="text"
          inputMode="numeric"
          pattern="[0-9]*"
          maxLength={1}
          // Only the first box carries it: repeating one-time-code on all six
          // makes iOS and Chrome offer the whole code into every box.
          autoComplete={i === 0 ? "one-time-code" : "off"}
          autoFocus={autoFocus && i === 0}
          disabled={disabled}
          value={value[i] ?? ""}
          aria-label={`Digit ${i + 1} of ${length}`}
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => handleChange(i, e.target.value)}
          onKeyDown={(e) => handleKeyDown(i, e)}
          onPaste={(e) => handlePaste(i, e)}
          className={cn(
            "h-[46px] w-10 rounded-lg border border-input bg-transparent text-center text-[18px] font-black tabular-nums text-foreground outline-none transition-colors",
            "focus:border-[var(--chart-1)] focus:ring-3 focus:ring-ring/50",
            "disabled:pointer-events-none disabled:opacity-50 dark:bg-input/30",
          )}
        />
      ))}
    </div>
  );
}
