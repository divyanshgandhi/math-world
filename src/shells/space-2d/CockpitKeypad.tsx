"use client";

import React, { useEffect, useState } from "react";
import { Delete, Lightbulb, RotateCcw } from "lucide-react";
import { RocketGlyph } from "@/design/Brand";

interface CockpitKeypadProps {
  a: number;
  b: number;
  entry: string;
  maxDigits: number;
  disabled: boolean;
  nudgeLesson: boolean;
  submitLabel?: string;
  onDigit: (d: string) => void;
  onBackspace: () => void;
  onClear: () => void;
  onFire: () => void;
  onShowMeHow: () => void;
}

const ROW_1 = ["1", "2", "3", "4", "5"];
const ROW_2 = ["6", "7", "8", "9", "0"];

/**
 * Void and Gold Tactile Console Keypad.
 * Clean 1px hairline keys on #0a0c14, gold focus/hover, signature gradient-edge primary submit,
 * and a calm gold-hairline "Show me how" button.
 */
export function CockpitKeypad({
  a,
  b,
  entry,
  maxDigits,
  disabled,
  nudgeLesson,
  submitLabel = "Fire",
  onDigit,
  onBackspace,
  onClear,
  onFire,
  onShowMeHow,
}: CockpitKeypadProps) {
  const [pressedKey, setPressedKey] = useState<string | null>(null);

  useEffect(() => {
    const flash = (key: string) => {
      setPressedKey(key);
      window.setTimeout(() => setPressedKey((cur) => (cur === key ? null : cur)), 110);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (disabled) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) return;

      if (e.key >= "0" && e.key <= "9") {
        e.preventDefault();
        flash(e.key);
        onDigit(e.key);
      } else if (e.key === "Backspace") {
        e.preventDefault();
        flash("BS");
        onBackspace();
      } else if (e.key === "Escape") {
        e.preventDefault();
        flash("CLR");
        onClear();
      } else if (e.key === "Enter") {
        e.preventDefault();
        if (entry !== "") {
          flash("FIRE");
          onFire();
        }
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [disabled, entry, onDigit, onBackspace, onClear, onFire]);

  const canFire = !disabled && entry.length > 0;
  const canTypeMore = !disabled && entry.length < maxDigits;

  return (
    <div className="mw-cockpit w-full shrink-0 border-t border-line-1 bg-panel px-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-3.5 sm:px-8 sm:pb-7 sm:pt-4">
      <div className="mx-auto flex w-full max-w-[740px] flex-col gap-3.5">
        {/* Top Console Strip: Clean Open Equation Readout + Calm "Show me how" */}
        <div className="mw-strip flex items-center justify-between gap-3 px-0.5">
          <div className="flex items-baseline gap-2.5">
            <span className="type-number text-[22px] font-medium text-sky sm:text-[26px]">
              {a.toLocaleString()}
            </span>
            <span className="text-[18px] text-ink-3 sm:text-[21px]">×</span>
            <span className="type-number text-[22px] font-medium text-approach sm:text-[26px]">
              {b.toLocaleString()}
            </span>
            <span className="text-[18px] text-ink-3 sm:text-[21px]">=</span>
            <span
              className={`min-w-[2.8ch] border-b-2 px-2 pb-0.5 text-center type-number text-[24px] font-semibold leading-none sm:text-[28px] ${
                entry !== ""
                  ? "border-gold text-gold"
                  : "border-line-2 text-ink-3"
              }`}
              aria-live="polite"
            >
              {entry !== "" ? Number(entry).toLocaleString() : "?"}
            </span>
          </div>

          <button
            type="button"
            onClick={onShowMeHow}
            disabled={disabled}
            className={`mw-btn h-11 px-4 text-[14px] sm:h-11 sm:px-5 sm:text-[15px] ${
              nudgeLesson ? "mw-gold-pill" : "mw-secondary border-gold/45 text-gold"
            }`}
          >
            <Lightbulb className="h-4 w-4 shrink-0 text-gold" />
            <span>Show me how</span>
          </button>
        </div>

        {/* Bottom Console Strip: Spacious 2-Row Hairline Keypad + Signature Primary Fire Action */}
        <div className="mw-padgrid grid grid-cols-[1fr_auto] gap-2.5 sm:gap-3.5">
          <div className="mw-keys flex flex-col gap-2 sm:gap-2.5">
            <div className="grid grid-cols-6 gap-2 sm:gap-2.5">
              {ROW_1.map((d) => (
                <button
                  key={d}
                  type="button"
                  disabled={!canTypeMore}
                  onClick={() => onDigit(d)}
                  className={`mw-key mw-tile flex h-13 items-center justify-center type-number text-[22px] font-medium sm:h-[58px] sm:text-[24px] ${
                    pressedKey === d ? "pressed" : ""
                  }`}
                >
                  {d}
                </button>
              ))}
              <button
                type="button"
                disabled={disabled || entry.length === 0}
                onClick={onBackspace}
                aria-label="Delete"
                className={`mw-key mw-tile flex h-13 flex-col items-center justify-center gap-0.5 text-ink-2 sm:h-[58px] ${
                  pressedKey === "BS" ? "pressed" : ""
                }`}
              >
                <Delete className="h-[18px] w-[18px]" />
                <span className="mw-keylabel text-[9px] font-medium uppercase leading-none tracking-[0.04em] text-ink-2 sm:text-[10px] sm:tracking-[0.12em]">
                  DELETE
                </span>
              </button>
            </div>

            <div className="grid grid-cols-6 gap-2 sm:gap-2.5">
              {ROW_2.map((d) => (
                <button
                  key={d}
                  type="button"
                  disabled={!canTypeMore}
                  onClick={() => onDigit(d)}
                  className={`mw-key mw-tile flex h-13 items-center justify-center type-number text-[22px] font-medium sm:h-[58px] sm:text-[24px] ${
                    pressedKey === d ? "pressed" : ""
                  }`}
                >
                  {d}
                </button>
              ))}
              <button
                type="button"
                disabled={disabled || entry.length === 0}
                onClick={onClear}
                aria-label="Clear"
                className={`mw-key mw-tile flex h-13 flex-col items-center justify-center gap-0.5 text-ink-3 sm:h-[58px] ${
                  pressedKey === "CLR" ? "pressed" : ""
                }`}
              >
                <RotateCcw className="h-4 w-4" />
                <span className="mw-keylabel text-[9px] font-medium uppercase leading-none tracking-[0.04em] text-ink-2 sm:text-[10px] sm:tracking-[0.12em]">
                  CLEAR
                </span>
              </button>
            </div>
          </div>

          <button
            type="button"
            disabled={!canFire}
            data-armed={canFire ? "true" : undefined}
            onClick={onFire}
            className={`mw-fire mw-btn mw-primary flex w-25 flex-col items-center justify-center gap-1.5 rounded-[18px] px-2.5 text-[14px] sm:w-36 sm:text-[15px] ${
              pressedKey === "FIRE" ? "pressed" : ""
            }`}
          >
            <RocketGlyph size={36} className="mw-fire-glyph" />
            <span>{submitLabel}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
