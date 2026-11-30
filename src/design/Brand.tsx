import type { CSSProperties, ReactNode } from "react";
import { MASTERY_META, type MasteryVisualKey } from "./tokens";

/** The signature Math World ring logo: a white orbit, a gold inner ring, and a moon. */
export function RingLogo({ size = 32, className = "" }: { size?: number; className?: string }) {
  return (
    <svg
      viewBox="0 0 34 34"
      width={size}
      height={size}
      aria-hidden="true"
      focusable="false"
      className={`shrink-0 ${className}`}
    >
      <circle cx="17" cy="17" r="15.2" fill="none" stroke="var(--color-approach)" strokeWidth="1.2" />
      <circle cx="17" cy="17" r="7.5" fill="none" stroke="var(--color-gold)" strokeWidth="1.2" />
      <circle cx="29.6" cy="8.8" r="1.9" fill="var(--color-approach)" />
    </svg>
  );
}

/** Wide Saira display wordmark paired with the ring logo. */
export function Wordmark({ size = "sm", className = "" }: { size?: "sm" | "lg"; className?: string }) {
  if (size === "lg") {
    return (
      <span className={`inline-flex items-center gap-4 sm:gap-5 ${className}`}>
        <RingLogo size={64} className="h-auto w-11 sm:w-15" />
        <span className="whitespace-nowrap font-extralight uppercase leading-none tracking-[0.14em] text-approach [font-stretch:125%] text-[clamp(26px,5.2vw,58px)]">
          Math World
        </span>
      </span>
    );
  }
  return (
    <span className={`inline-flex items-center gap-2.5 ${className}`}>
      <RingLogo size={28} />
      <span className="hidden whitespace-nowrap text-[14px] font-light uppercase tracking-[0.34em] text-approach [font-stretch:125%] md:inline">
        Math World
      </span>
    </span>
  );
}

/** The dashed gold orbit + lifting rocket glyph on primary forward actions. */
export function RocketGlyph({ size = 38, className = "" }: { size?: number; className?: string }) {
  return (
    <svg
      viewBox="0 0 44 44"
      width={size}
      height={size}
      aria-hidden="true"
      focusable="false"
      className={`mw-glyph shrink-0 ${className}`}
    >
      <circle
        cx="22"
        cy="22"
        r="20"
        fill="none"
        stroke="var(--color-gold)"
        strokeWidth="1.3"
        strokeDasharray="2 3.4"
      />
      <path d="M22 10c4.5 3.6 6.4 9 5.4 15.5h-10.8C15.6 19 17.5 13.6 22 10z" fill="var(--color-approach)" />
      <circle cx="22" cy="18.5" r="2.2" fill="var(--color-void)" />
      <path
        d="M18.5 25.5l-3 4.5M25.5 25.5l3 4.5"
        stroke="var(--color-approach)"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
      <path d="M22 27v6" stroke="var(--color-ember)" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

/** Nova's friendly tutor pod portrait (cool white shell, dark visor, sky eyes, ember ear lights). */
export function NovaPortrait({ size = 40, className = "" }: { size?: number; className?: string }) {
  return (
    <svg
      viewBox="0 0 48 48"
      width={size}
      height={size}
      aria-hidden="true"
      focusable="false"
      className={`shrink-0 ${className}`}
    >
      <circle cx="24" cy="24" r="15" fill="var(--color-approach)" />
      <rect x="14" y="17" width="20" height="13" rx="6.5" fill="var(--color-shadow)" />
      <circle cx="19.5" cy="23.5" r="2.2" fill="var(--color-sky)" />
      <circle cx="28.5" cy="23.5" r="2.2" fill="var(--color-sky)" />
      <path
        d="M20.5 33c2.2 1.5 4.8 1.5 7 0"
        fill="none"
        stroke="var(--color-disk)"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
      <circle cx="8.5" cy="24" r="3" fill="var(--color-ember)" />
      <circle cx="39.5" cy="24" r="3" fill="var(--color-ember)" />
    </svg>
  );
}

/** Calm, unified voice line for Nova across battle hints, mission guide, and lessons. */
export function NovaLine({
  children,
  action,
  tone = "sky",
  size = "md",
  singleLine = false,
  className = "",
}: {
  children: ReactNode;
  action?: ReactNode;
  tone?: "sky" | "gold" | "ember";
  size?: "sm" | "md" | "lg";
  singleLine?: boolean;
  className?: string;
}) {
  const speakerColor =
    tone === "gold" ? "text-gold" : tone === "ember" ? "text-ember" : "text-sky";
  const portraitSize = size === "sm" ? 32 : size === "lg" ? 40 : 38;
  const textClass =
    size === "sm"
      ? "text-[15px]"
      : size === "lg"
      ? "text-[18px] sm:text-[21px] font-medium"
      : "text-[17px] sm:text-[18px]";
  return (
    <div
      role="status"
      aria-live="polite"
      className={`flex flex-wrap items-center justify-center gap-3.5 ${className}`}
    >
      <div className="flex items-center justify-center gap-3">
        <NovaPortrait size={portraitSize} />
        <p
          className={`m-0 leading-snug text-ink-1 ${textClass} ${
            singleLine ? "mw-hintline text-center" : "max-w-[46ch] text-left"
          }`}
          style={singleLine ? ({ "--hint-max": size === "lg" ? "21px" : "18px" } as React.CSSProperties) : undefined}
        >
          <span className={`font-semibold ${speakerColor}`}>Nova: </span>
          {children}
        </p>
      </div>
      {action}
    </div>
  );
}

const MASTERY_ORDER: MasteryVisualKey[] = ["gold", "got", "learn", "new"];

/** Colorblind-safe geometric mastery mark: Gold bullseye, Getting it solid dot, Learning sky ring, New dim dot. */
export function MasteryMark({
  level,
  size = 9,
  label = false,
  className = "",
}: {
  level: MasteryVisualKey;
  size?: number;
  label?: boolean;
  className?: string;
}) {
  return (
    <i
      className={`mw-mark mw-mark-${level} ${className}`}
      style={{ "--mark": `${size}px` } as CSSProperties}
      role={label ? "img" : undefined}
      aria-label={label ? MASTERY_META[level].word : undefined}
      aria-hidden={label ? undefined : true}
    />
  );
}

export function MasteryKeyLegend({ className = "" }: { className?: string }) {
  return (
    <ul className={`flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[13px] text-ink-2 ${className}`} aria-label="Mastery key">
      {MASTERY_ORDER.map((k) => (
        <li key={k} className="flex items-center gap-1.5">
          <MasteryMark level={k} size={9} />
          <span>{MASTERY_META[k].word}</span>
        </li>
      ))}
    </ul>
  );
}

/** A 2x5 grid of geometric mastery marks for one times table tile (×1..×10) in the Resting Bay. */
export function Pips({
  marks,
  columns = 5,
  size = 8,
  label,
  className = "",
}: {
  marks: readonly MasteryVisualKey[];
  columns?: number;
  size?: number;
  label?: string;
  className?: string;
}) {
  return (
    <span
      role="img"
      aria-label={label}
      className={`inline-grid gap-1 ${className}`}
      style={{ gridTemplateColumns: `repeat(${columns}, ${size}px)` }}
    >
      {marks.map((m, i) => (
        <MasteryMark key={i} level={m} size={size} />
      ))}
    </span>
  );
}
