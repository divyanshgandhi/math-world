"use client";

import React, { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Lightbulb, X } from "lucide-react";
import {
  factKey,
  factsForLevel,
  levelMeta,
  masteryBand,
  superpowerForFact,
  SUPERPOWER_BY_ID,
  type Fact,
  type GameState,
  type SuperpowerMeta,
} from "@/core";
import { RocketGlyph } from "@/design/Brand";
import { PLANETS, TRICK_DEMO_FACT, type PlanetInfo } from "@/design/planets";

/** What one world is: its questions, an example, its main trick, and how much of it this cadet has mastered. */
export interface WorldInfo {
  total: number;
  mastered: number;
  example: Fact | null;
  trick: SuperpowerMeta | null;
}

export function worldInfo(level: number, state: GameState): WorldInfo {
  const facts = factsForLevel(level);
  const mastered = facts.filter((f) => masteryBand(state.facts[factKey(f.a, f.b)]) === "mastered").length;
  const counts = new Map<string, number>();
  for (const f of facts) {
    const id = superpowerForFact(f.a, f.b);
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  const top = [...counts.entries()].sort((x, y) => y[1] - x[1])[0]?.[0] as keyof typeof SUPERPOWER_BY_ID | undefined;
  const example = facts[Math.floor(facts.length / 2)] ?? null;
  return { total: facts.length, mastered, example, trick: top ? SUPERPOWER_BY_ID[top] : null };
}

type WorldStatus = "cleared" | "current" | "locked";

function statusOf(idx: number, state: GameState): WorldStatus {
  if (idx < state.level) return "cleared";
  if (idx === state.level) return "current";
  return "locked";
}

/** One planet as a flat disc: lit from the top left, with Saturn's and Uranus's rings. */
export function PlanetDisc({ planet, size, status }: { planet: PlanetInfo; size: number; status: WorldStatus }) {
  const id = `pd-${planet.id}-${size}`;
  const dim = status === "locked";
  const r = size / 2;
  const ring = planet.id === "saturn" || planet.id === "uranus";
  const pad = ring ? size * 0.45 : 0;
  return (
    <svg
      width={size + pad * 2}
      height={size}
      viewBox={`${-pad} 0 ${size + pad * 2} ${size}`}
      aria-hidden="true"
      className="shrink-0 overflow-visible"
      style={{ opacity: dim ? 0.5 : 1 }}
    >
      <defs>
        <radialGradient id={id} cx="35%" cy="30%" r="75%">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0.85" />
          <stop offset="38%" stopColor={planet.color} />
          <stop offset="100%" stopColor="#07070a" stopOpacity="0.9" />
        </radialGradient>
      </defs>
      {planet.id === "asteroid-belt" ? (
        <g>
          <circle cx={r} cy={r} r={r - 1.5} fill="#0a0c14" stroke={planet.color} strokeWidth="1.5" strokeDasharray="4 4" />
          {Array.from({ length: 9 }, (_, i) => (
            <circle
              key={i}
              cx={r + Math.cos(i * 0.7) * r * 0.5 * ((i % 3) / 3 + 0.4)}
              cy={r + Math.sin(i * 0.7) * r * 0.5 * ((i % 3) / 3 + 0.4)}
              r={Math.max(1.5, size * 0.035)}
              fill={planet.color}
            />
          ))}
        </g>
      ) : (
        <circle cx={r} cy={r} r={r} fill={`url(#${id})`} />
      )}
      {ring && (
        <ellipse
          cx={r}
          cy={r}
          rx={r * 1.42}
          ry={r * 0.34}
          transform={`rotate(${planet.id === "saturn" ? -14 : 22} ${r} ${r})`}
          fill="none"
          stroke={planet.id === "saturn" ? "#ffc857" : "#7cc6e8"}
          strokeOpacity="0.85"
          strokeWidth={Math.max(1.2, size * 0.012)}
        />
      )}
    </svg>
  );
}

/**
 * The star map opened over the Resting Bay, as in the original Math World: one world large in the middle, its
 * neighbours to the left and right, and a card that says what that world is. Arrows, swipe or the names below move
 * between worlds. On a phone it is a sheet from the bottom.
 */
export function StarMapModal({
  open,
  state,
  onClose,
  onContinueMission,
  onWatchTrick,
}: {
  open: boolean;
  state: GameState;
  onClose: () => void;
  onContinueMission: () => void;
  onWatchTrick: (fact: Fact) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const home = state.level;
  const [idx, setIdx] = useState(home);
  const touchX = useRef<number | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open && !el.open) {
      setIdx(home);
      el.showModal();
    } else if (!open && el.open) el.close();
  }, [open, home]);

  const go = (d: number) => setIdx((i) => Math.max(0, Math.min(PLANETS.length - 1, i + d)));
  const planet = PLANETS[idx];
  const status = statusOf(idx, state);
  const info = worldInfo(idx, state);
  const meta = levelMeta(idx);
  const prev = idx > 0 ? PLANETS[idx - 1] : null;
  const next = idx < PLANETS.length - 1 ? PLANETS[idx + 1] : null;

  return (
    <dialog
      ref={ref}
      className="mw-mapdialog"
      {...({ closedby: "any" } as Record<string, string>)}
      onClose={onClose}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
      onKeyDown={(e) => {
        if (e.key === "ArrowLeft") go(-1);
        if (e.key === "ArrowRight") go(1);
      }}
      aria-labelledby="starmap-title"
    >
      <div
        className="mw-sheet mw-mapsheet relative flex flex-col"
        onTouchStart={(e) => {
          touchX.current = e.touches[0]?.clientX ?? null;
        }}
        onTouchEnd={(e) => {
          const start = touchX.current;
          const end = e.changedTouches[0]?.clientX;
          touchX.current = null;
          if (start == null || end == null) return;
          if (end - start > 45) go(-1);
          else if (start - end > 45) go(1);
        }}
      >
        <div className="flex items-center justify-between px-5 pt-4 sm:px-7 sm:pt-5">
          <h2 id="starmap-title" className="m-0 type-label text-ink-2">
            Star map
          </h2>
          <button type="button" onClick={onClose} aria-label="Close the star map" className="mw-btn mw-icon">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mw-map-stage relative flex items-center justify-center gap-4 px-3 sm:gap-8 sm:px-6">
          <button
            type="button"
            onClick={() => go(-1)}
            disabled={!prev}
            aria-label={prev ? `Previous world: ${prev.name}` : "No earlier world"}
            className="mw-btn mw-icon z-10 shrink-0 disabled:opacity-0"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>

          <div className="mw-map-side flex w-[120px] flex-col items-center gap-2 text-center">
            {prev && (
              <button type="button" onClick={() => go(-1)} className="flex flex-col items-center gap-2" aria-label={`Go to ${prev.name}`}>
                <PlanetDisc planet={prev} size={84} status={statusOf(idx - 1, state)} />
                <span className="text-[14px] text-approach">{prev.name}</span>
                <span className="text-[12px] text-ink-3">{levelMeta(idx - 1).shortName}</span>
              </button>
            )}
          </div>

          <div className="mw-map-centre flex items-center justify-center" key={planet.id}>
            <div className="anim-pop" style={{ filter: status === "current" ? `drop-shadow(0 0 40px ${planet.color}55)` : undefined }}>
              <PlanetDisc planet={planet} size={220} status={status} />
            </div>
          </div>

          <div className="mw-map-card mw-sheet flex w-[300px] shrink-0 flex-col gap-3 p-5" style={{ background: "#10131d" }}>
            <span className="inline-flex h-7 items-center self-start rounded-full border border-line-2 px-3 text-[12px] text-ink-2">
              {status === "current" ? "You are here" : status === "cleared" ? "Cleared" : "Not yet"}
            </span>
            <div className="type-display text-[34px] leading-none text-approach">{planet.name}</div>
            <div className="text-[14px] text-ink-2">
              {meta.name}
              {info.example && (
                <>
                  , like <span className="type-number text-gold">{info.example.a} × {info.example.b}</span>
                </>
              )}
            </div>
            <div className="flex items-center justify-between text-[13px] text-ink-2">
              <span>Facts mastered</span>
              <span className="type-number text-approach">
                {info.mastered} of {info.total}
              </span>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-line-1">
              <div
                className="h-full rounded-full"
                style={{
                  width: `${info.total ? Math.max(2, Math.round((info.mastered / info.total) * 100)) : 0}%`,
                  background: "linear-gradient(90deg, #8fb4ec, #ffc857)",
                }}
              />
            </div>
            {info.trick && (
              <div className="flex items-center justify-between gap-3 text-[13px] text-ink-2">
                <span>Trick</span>
                <span className="text-right text-approach">{info.trick.name}</span>
              </div>
            )}
            {status === "current" ? (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onContinueMission();
                }}
                className="mw-btn mw-primary mt-1 h-12 justify-between pl-5 pr-2 text-[13px]"
              >
                <span>Continue mission</span>
                <RocketGlyph size={30} />
              </button>
            ) : info.trick ? (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onWatchTrick(TRICK_DEMO_FACT[info.trick!.id]);
                }}
                className="mw-btn mw-gold-pill mt-1 h-11 px-4 text-[14px]"
              >
                <Lightbulb className="h-4 w-4" />
                <span>Watch {info.trick.name}</span>
              </button>
            ) : null}
            {status === "locked" && (
              <p className="m-0 text-[12px] text-ink-3">Opens after {PLANETS[Math.max(0, idx - 1)].name}.</p>
            )}
          </div>

          <div className="mw-map-side flex w-[120px] flex-col items-center gap-2 text-center">
            {next && (
              <button type="button" onClick={() => go(1)} className="flex flex-col items-center gap-2" aria-label={`Go to ${next.name}`}>
                <PlanetDisc planet={next} size={64} status={statusOf(idx + 1, state)} />
                <span className="text-[14px] text-ink-2">{next.name}</span>
                <span className="text-[12px] text-ink-3">{levelMeta(idx + 1).shortName}</span>
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => go(1)}
            disabled={!next}
            aria-label={next ? `Next world: ${next.name}` : "No further world"}
            className="mw-btn mw-icon z-10 shrink-0 disabled:opacity-0"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>

        <nav aria-label="Worlds" className="flex flex-wrap items-center justify-center gap-x-4 gap-y-2 px-4 pb-5 pt-2">
          {PLANETS.map((p, i) => {
            const st = statusOf(i, state);
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => setIdx(i)}
                aria-current={i === idx ? "true" : undefined}
                className={`mw-map-pager text-[12px] ${
                  i === idx ? "border-b-2 border-gold pb-0.5 text-gold" : st === "locked" ? "text-ink-3" : "text-ink-2"
                }`}
              >
                <span className="mw-map-pager-name">
                  {st === "cleared" ? "✓ " : ""}
                  {p.shortName}
                </span>
              </button>
            );
          })}
        </nav>
      </div>
    </dialog>
  );
}
