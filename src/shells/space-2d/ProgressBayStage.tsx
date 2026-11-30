"use client";

import React, { useEffect, useRef, useState } from "react";
import { Lightbulb, Maximize2, Minimize2, Play, UserPlus, X, Zap } from "lucide-react";
import {
  factKey,
  levelMeta,
  masteryBand,
  parseFactKey,
  selectStrategy,
  SUPERPOWERS,
  TRICK_INFO,
  type Fact,
  type GameState,
  type MasteryBand,
} from "@/core";
import { AvatarIcon } from "@/design/Avatar";
import { MasteryKeyLegend, MasteryMark, NovaLine, Pips, RocketGlyph } from "@/design/Brand";
import { PLANETS, planetOfLevel, TRICK_DEMO_FACT } from "@/design/planets";
import type { MasteryVisualKey } from "@/design/tokens";
import { StarMapModal, worldInfo } from "./StarMapModal";

export interface PlayerSummary {
  id: string;
  name: string;
  color: string;
  avatar?: string | null;
  lastSeenAt?: string | Date;
}

interface ProgressBayStageProps {
  player: PlayerSummary;
  players: PlayerSummary[];
  state: GameState;
  weakSpotCount: number;
  onContinueMission: () => void;
  onStartPractice: (focusTable?: number) => void;
  onOpenLessonForFact: (fact: Fact) => void;
  onSwitchPlayer: (playerId: string) => void;
  onNewPlayer: () => void;
}

const BAND_TO_MARK: Record<MasteryBand, MasteryVisualKey> = {
  unseen: "new",
  practicing: "learn",
  understood: "got",
  mastered: "gold",
};

const BAND_WORD: Record<MasteryBand, string> = {
  unseen: "New",
  practicing: "Learning",
  understood: "Getting it",
  mastered: "Mastered",
};

function strategyBand(m: number, seen: number): MasteryBand {
  if (seen === 0) return "unseen";
  if (m >= 0.8) return "mastered";
  if (m >= 0.55) return "understood";
  return "practicing";
}

function bayNovaMessage(state: GameState, name: string, planetName: string): string {
  if (state.prereqGaps.length > 0) {
    const first = parseFactKey(state.prereqGaps[0]);
    if (first) {
      return `We caught a building-block gap on ${first.a} × ${first.b}, ${name}. A quick 5-card warmup will make it click.`;
    }
  }
  if (state.totalSolved === 0) {
    return `Ready for takeoff, ${name}? Launch your first mission and I'll chart your course.`;
  }
  return `You're cruising around ${planetName}, ${name}. Tap any table to practice flashcards, or tap a trick below to watch it again.`;
}

/**
 * Compact, Zero-Scroll Desktop Resting Bay (Void and Gold).
 * Fits comfortably inside 100dvh on desktop (zero vertical page scroll!) with:
 * - Hero showing the current Planet + Level + Continue mission + Practice 5 weak spots + Nova
 * - Compact 2D 7-planet Star Map orbital track (Earth -> Uranus)
 * - ×1–×10 Times Tables pip strip (opens a clean focused table sheet on tap!)
 * - 5 Tappable, Watchable Trick Tiles (tap any trick to launch Show me how!)
 * - Quiet device-scoped Cadet Switcher footer
 */
export function ProgressBayStage({
  player,
  players,
  state,
  weakSpotCount,
  onContinueMission,
  onStartPractice,
  onOpenLessonForFact,
  onSwitchPlayer,
  onNewPlayer,
}: ProgressBayStageProps) {
  const [openTable, setOpenTable] = useState<number | null>(null);
  const [pickedN, setPickedN] = useState<number | null>(null);
  const [mapOpen, setMapOpen] = useState(false);
  const [allTables, setAllTables] = useState(false);
  const tableDialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const el = tableDialogRef.current;
    if (!el) return;
    if (openTable !== null && !el.open) el.showModal();
    else if (openTable === null && el.open) el.close();
  }, [openTable]);

  const currentMeta = levelMeta(state.level);
  const currentPlanet = planetOfLevel(state.level);
  const nextPlanet = state.level < PLANETS.length - 1 ? PLANETS[state.level + 1] : null;
  const masteredCount = Object.values(state.facts).filter((f) => masteryBand(f) === "mastered").length;

  const world = worldInfo(state.level, state);

  const tables = Array.from({ length: 20 }, (_, idx) => {
    const t = idx + 1;
    const cells = Array.from({ length: 10 }, (__, j) => {
      const n = j + 1;
      const k = factKey(t, n);
      const stat = state.facts[k];
      const band = masteryBand(stat);
      return { n, key: k, band, mark: BAND_TO_MARK[band], stat };
    });
    const mastered = cells.filter((c) => c.band === "mastered").length;
    const seen = cells.filter((c) => c.band !== "unseen").length;
    return { table: t, cells, mastered, seen };
  });

  const activeTable = openTable !== null ? tables.find((t) => t.table === openTable) ?? null : null;

  return (
    <div className="mw-bay relative flex min-h-0 flex-1 flex-col overflow-y-auto bg-void text-approach">
      {/* Quiet static starfield */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 opacity-40"
        style={{
          backgroundImage:
            "radial-gradient(1px 1px at 14% 24%, #e6f1ff, transparent), radial-gradient(1.2px 1.2px at 78% 18%, #ffc857, transparent), radial-gradient(1px 1px at 32% 72%, #8fb4ec, transparent), radial-gradient(1px 1px at 86% 68%, #e6f1ff, transparent)",
        }}
      />

      <div className="mw-baywrap relative z-10 mx-auto flex w-full max-w-[1320px] flex-1 flex-col gap-6 px-4 py-5 sm:px-10 lg:py-7">
        {/* 1. HERO · STAR MAP · THIS WORLD (one row on wide screens) */}
        <section className="mw-bay-top grid grid-cols-1 items-stretch gap-5 lg:grid-cols-[minmax(0,420px)_1fr] lg:gap-7 xl:grid-cols-[minmax(0,460px)_1fr_280px]">
          <div className="flex flex-col justify-center gap-3.5">
            <div>
              <h1 className="m-0 type-display text-[36px] text-approach sm:text-[52px]">
                {state.calibrating ? "Finding your orbit" : currentPlanet.name}
              </h1>
              <p className="mt-1.5 mb-0 text-[15px] leading-snug text-ink-2 sm:text-[17px]">
                {state.calibrating ? (
                  <>
                    <strong className="font-medium text-approach">{state.totalSolved} solved</strong> so far. Launch to finish placement and chart your starting world.
                  </>
                ) : (
                  <>
                    <strong className="font-medium text-approach">{currentMeta.shortName}</strong> ·{" "}
                    <span className="type-number text-gold">{state.totalSolved}</span> solved ·{" "}
                    <span className="type-number text-gold">{masteredCount}</span> mastered
                  </>
                )}
              </p>
            </div>

            {/* The two actions always share one row */}
            <div className="mw-bay-actions grid grid-cols-[1.35fr_1fr] items-center gap-2.5 sm:flex sm:flex-nowrap">
              <button
                type="button"
                onClick={onContinueMission}
                className="mw-btn mw-primary h-13 min-w-0 justify-between pl-5 pr-2 text-[13px] sm:pl-6 sm:text-[14px]"
              >
                <span className="whitespace-nowrap">
                  <span className="sm:hidden">{state.totalSolved === 0 ? "Launch" : "Continue"}</span>
                  <span className="hidden sm:inline">{state.totalSolved === 0 ? "Launch mission" : "Continue mission"}</span>
                </span>
                <RocketGlyph size={32} />
              </button>
              <button
                type="button"
                onClick={() => onStartPractice()}
                className="mw-btn mw-secondary border-gold/55 h-13 min-w-0 px-3 text-[13px] text-gold sm:px-4 sm:text-[14px]"
              >
                <Zap className="h-4 w-4 shrink-0 text-gold" />
                <span className="whitespace-nowrap">
                  {weakSpotCount > 0 ? (
                    <>
                      <span className="sm:hidden">Practise ({weakSpotCount})</span>
                      <span className="hidden sm:inline">Practise ({weakSpotCount})</span>
                    </>
                  ) : (
                    "Practise 5"
                  )}
                </span>
              </button>
            </div>

            <NovaLine size="sm" tone="sky" className="justify-start">
              {bayNovaMessage(state, player.name, currentPlanet.name)}
            </NovaLine>
          </div>

          {/* Star map card: tap to open the full map */}
          <button
            type="button"
            onClick={() => setMapOpen(true)}
            aria-label="Open the star map"
            className="mw-sheet mw-bay-map group relative flex flex-col gap-1 px-4 py-4 text-left transition hover:border-gold/50 sm:px-6 sm:py-5"
          >
            <div className="flex items-center justify-between gap-3">
              <span className="type-label text-ink-2">Star map</span>
              <span className="inline-flex h-8 items-center gap-1.5 rounded-full border border-line-2 px-3 text-[12px] text-approach transition group-hover:border-gold group-hover:text-gold">
                <Maximize2 className="h-3.5 w-3.5" /> Open map
              </span>
            </div>
            <StarMapTrack currentLevel={state.level} calibrating={state.calibrating} cadetColor={player.color} />
            <span className="text-[12px] text-ink-3">
              {state.calibrating
                ? "Calibrating your orbit"
                : `${state.level} ${state.level === 1 ? "world" : "worlds"} cleared${nextPlanet ? ` · ${nextPlanet.name} next` : " · furthest orbit"}`}
            </span>
          </button>

          {/* This world: wide screens get a panel, smaller ones three small facts */}
          <div className="mw-sheet mw-bay-world hidden flex-col gap-3 p-5 xl:flex">
            <span className="type-label text-ink-2">This world</span>
            <div className="text-[15px] text-approach">
              {currentMeta.description}
              {world.example && (
                <>
                  , like <span className="type-number text-gold">{world.example.a} × {world.example.b}</span>
                </>
              )}
            </div>
            <div className="flex items-center justify-between text-[13px] text-ink-2">
              <span>Facts mastered</span>
              <span className="type-number text-approach">
                {world.mastered} of {world.total}
              </span>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-line-1">
              <div
                className="h-full rounded-full"
                style={{
                  width: `${world.total ? Math.max(2, Math.round((world.mastered / world.total) * 100)) : 0}%`,
                  background: "linear-gradient(90deg, #8fb4ec, #ffc857)",
                }}
              />
            </div>
            <div className="flex items-center justify-between text-[13px] text-ink-2">
              <span>Solved</span>
              <span className="type-number text-approach">{state.totalSolved}</span>
            </div>
            {world.trick && (
              <div className="flex items-center justify-between gap-3 text-[13px] text-ink-2">
                <span>Trick here</span>
                <span className="text-right text-approach">{world.trick.name}</span>
              </div>
            )}
            <div className="flex items-center justify-between text-[13px] text-ink-2">
              <span>Next world</span>
              <span className="text-approach">{nextPlanet ? nextPlanet.name : "None, you made it"}</span>
            </div>
          </div>
          <div className="mw-bay-facts grid grid-cols-3 gap-2.5 lg:col-span-2 xl:hidden">
            <div className="mw-sheet px-3 py-3 sm:px-4">
              <div className="type-label text-ink-3">Mastered</div>
              <div className="mt-1 text-[18px] text-approach">
                <span className="type-number">{world.mastered}</span>
                <span className="text-[13px] text-ink-3"> of {world.total}</span>
              </div>
            </div>
            <div className="mw-sheet px-3 py-3 sm:px-4">
              <div className="type-label text-ink-3">Trick</div>
              <div className="mt-1.5 truncate text-[14px] text-approach">{world.trick?.name ?? "Anchors"}</div>
            </div>
            <div className="mw-sheet px-3 py-3 sm:px-4">
              <div className="type-label text-ink-3">Next world</div>
              <div className="mt-1.5 truncate text-[14px] text-approach">{nextPlanet ? nextPlanet.name : "None"}</div>
            </div>
          </div>
        </section>

        {/* 2. YOUR TIMES TABLES: ×1–×10, or ×1–×20 (always on wide screens) */}
        <section aria-labelledby="bay-tables-heading">
          <div className="mb-2.5 flex flex-wrap items-center gap-x-3 gap-y-2">
            <h2 id="bay-tables-heading" className="m-0 type-label text-ink-2">
              Your times tables
            </h2>
            <button
              type="button"
              onClick={() => setAllTables((v) => !v)}
              aria-expanded={allTables}
              className={`mw-btn h-8 px-3 text-[12px] xl:hidden ${allTables ? "border-gold text-gold" : "mw-secondary"}`}
            >
              {allTables ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
              <span>{allTables ? "Show ×1–×10" : "All 20"}</span>
            </button>
            <div className="ml-auto hidden sm:block">
              <MasteryKeyLegend />
            </div>
          </div>

          <div className="grid grid-cols-5 gap-2 sm:grid-cols-10">
            {tables.map((t) => (
              <button
                key={t.table}
                type="button"
                onClick={() => {
                  setPickedN(null);
                  setOpenTable(t.table);
                }}
                className={`mw-tile flex-col items-center gap-2 px-1 py-2.5 ${t.table > 10 ? (allTables ? "flex" : "hidden xl:flex") : "flex"} ${
                  t.seen === 0 && t.table > 10 ? "border-dashed opacity-80" : ""
                }`}
              >
                <span className="type-number text-[17px] font-medium text-approach sm:text-[18px]">×{t.table}</span>
                <Pips marks={t.cells.map((c) => c.mark)} size={7} />
              </button>
            ))}
          </div>
          <p className="mt-2 mb-0 text-[12px] text-ink-3">Tap a table to see its facts or practise it.</p>
        </section>

        {/* 3. TRICKS: a swipe row on phones, a grid on wider screens */}
        <section aria-labelledby="bay-tricks-heading">
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
            <h2 id="bay-tricks-heading" className="m-0 type-label text-ink-2">
              Tricks · tap any to watch
            </h2>
            {state.prereqGaps.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[13px] text-ember">Gaps to review:</span>
                {state.prereqGaps.slice(0, 3).map((k) => {
                  const f = parseFactKey(k);
                  if (!f) return null;
                  return (
                    <button
                      key={k}
                      type="button"
                      onClick={() => onOpenLessonForFact(f)}
                      className="mw-btn mw-secondary border-ember/55 h-7 px-2.5 text-[12px]"
                    >
                      <span className="type-number">{f.a} × {f.b}</span>
                      <Lightbulb className="h-3 w-3 text-gold" />
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="mw-bay-tricks -mx-4 flex snap-x gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:grid sm:grid-cols-2 sm:overflow-visible sm:px-0 lg:grid-cols-5">
            {SUPERPOWERS.map((sp) => {
              const st = state.strategies[sp.id];
              const band = strategyBand(st?.m ?? 0.25, st?.seen ?? 0);
              const demo = TRICK_DEMO_FACT[sp.id];
              return (
                <button
                  key={sp.id}
                  type="button"
                  onClick={() => onOpenLessonForFact(demo)}
                  className="mw-tile group flex min-w-[200px] shrink-0 snap-start flex-col justify-between gap-2.5 p-3.5 text-left sm:min-w-0"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-[12px] text-ink-2">
                      <MasteryMark level={BAND_TO_MARK[band]} size={8} />
                      <span>{BAND_WORD[band]}</span>
                    </span>
                    <span className="inline-flex h-6 w-6 items-center justify-center rounded-full border border-line-2 text-ink-2 transition group-hover:border-gold group-hover:text-gold">
                      <Play className="h-3 w-3 fill-current" />
                    </span>
                  </div>
                  <div>
                    <div className="text-[15px] font-medium leading-tight text-approach">{sp.name}</div>
                    <div className="mt-1 text-[13px] leading-snug text-ink-3">{sp.shortRule}</div>
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* 4. QUIET FOOTER: DEVICE-SCOPED CADET SWITCHER */}
        <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-line-1 pt-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="mr-1 type-label text-ink-3">Cadets on this device</span>
            {players.map((p) => {
              const active = p.id === player.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  disabled={active}
                  onClick={() => onSwitchPlayer(p.id)}
                  className={`mw-btn h-9 px-3 text-[13px] ${
                    active ? "border-gold bg-gold/10 text-gold" : "mw-secondary"
                  }`}
                >
                  {p.avatar ? (
                    <AvatarIcon id={p.avatar} size={15} color={p.color} />
                  ) : (
                    <span className="h-2 w-2 rounded-full" style={{ backgroundColor: p.color }} />
                  )}
                  <span>{p.name}</span>
                  {active && <span className="text-[11px] text-ink-2">(now)</span>}
                </button>
              );
            })}
            <button
              type="button"
              onClick={onNewPlayer}
              className="mw-btn mw-secondary border-dashed h-9 px-3 text-[13px] text-sky"
            >
              <UserPlus className="h-3.5 w-3.5" />
              <span>New cadet</span>
            </button>
          </div>
        </footer>
      </div>

      <StarMapModal
        open={mapOpen}
        state={state}
        onClose={() => setMapOpen(false)}
        onContinueMission={onContinueMission}
        onWatchTrick={onOpenLessonForFact}
      />

      {/* CLEAN FOCUSED SINGLE-TABLE DIALOG (keeps the Resting Bay strictly non-scrollable!) */}
      <dialog
        ref={tableDialogRef}
        {...({ closedby: "any" } as Record<string, string>)}
        onClose={() => {
          setOpenTable(null);
          setPickedN(null);
        }}
        onClick={(e) => {
          if (e.target === tableDialogRef.current) {
            setOpenTable(null);
            setPickedN(null);
          }
        }}
        aria-labelledby="table-sheet-title"
      >
        {activeTable && (
          <div className="mw-sheet w-[min(94vw,660px)] p-5 sm:p-6">
            <div className="mb-4 flex items-start justify-between gap-3">
              <div>
                <h3 id="table-sheet-title" className="m-0 type-display text-[28px] text-approach">
                  The {activeTable.table}s
                </h3>
                <p className="mt-1 mb-0 text-[14px] text-ink-2">
                  Tap any fact to watch its trick, or run 5 quick flashcards on this table.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setOpenTable(null);
                  setPickedN(null);
                }}
                aria-label="Close table"
                className="mw-btn mw-icon"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <ol className="m-0 grid list-none grid-cols-5 gap-2 p-0">
              {activeTable.cells.map((c) => {
                const selected = pickedN === c.n;
                return (
                  <li key={c.n}>
                    <button
                      type="button"
                      onClick={() => setPickedN(selected ? null : c.n)}
                      aria-pressed={selected}
                      aria-label={`${activeTable.table} times ${c.n} equals ${activeTable.table * c.n}, ${BAND_WORD[c.band]}`}
                      className={`flex w-full flex-col items-center gap-1 rounded-xl border py-2.5 transition cursor-pointer ${
                        selected ? "border-gold bg-raised" : "border-line-1 bg-void hover:border-line-3"
                      }`}
                    >
                      <span className="type-number text-[13px] text-ink-2">
                        {activeTable.table} × {c.n}
                      </span>
                      <span
                        className={`type-number text-[20px] font-medium ${
                          c.band === "mastered"
                            ? "text-gold"
                            : c.band === "unseen"
                            ? "text-ink-3"
                            : "text-approach"
                        }`}
                      >
                        {c.band === "unseen" ? "?" : activeTable.table * c.n}
                      </span>
                      <MasteryMark level={c.mark} size={9} />
                    </button>
                  </li>
                );
              })}
            </ol>

            {pickedN !== null && (() => {
              const strat = selectStrategy(activeTable.table, pickedN);
              const trick = TRICK_INFO[strat];
              return (
                <div className="anim-pop mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line-2 bg-void px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <div className="text-[16px] text-approach">
                      <strong className="type-number font-semibold">
                        {activeTable.table} × {pickedN} = {activeTable.table * pickedN}
                      </strong>
                      <span className="text-ink-3"> · </span>
                      <span className="font-medium text-gold">{trick.name}</span>
                    </div>
                    <p className="mt-0.5 mb-0 text-[13px] text-ink-2">{trick.shortHook}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const fact = { a: activeTable.table, b: pickedN };
                      setOpenTable(null);
                      setPickedN(null);
                      onOpenLessonForFact(fact);
                    }}
                    className="mw-btn mw-gold-pill h-10 px-4 text-[14px]"
                  >
                    <Lightbulb className="h-4 w-4" />
                    <span>Show me how</span>
                  </button>
                </div>
              );
            })()}

            <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-line-1 pt-4">
              <span className="text-[14px] text-ink-2">
                {activeTable.mastered === 10
                  ? "All 10 facts are mastered."
                  : `${activeTable.mastered} of 10 mastered.`}
              </span>
              <button
                type="button"
                onClick={() => {
                  const tbl = activeTable.table;
                  setOpenTable(null);
                  setPickedN(null);
                  onStartPractice(tbl);
                }}
                className="mw-btn mw-secondary border-gold/60 h-11 px-4 text-[14px] text-gold"
              >
                <Zap className="h-4 w-4" />
                <span>Practice the {activeTable.table}s</span>
              </button>
            </div>
          </div>
        )}
      </dialog>
    </div>
  );
}

/**
 * Compact 2D 7-Planet Orbital Star Map (Earth -> Uranus).
 * Cleared worlds carry a gold check, the active world glows with the cadet's rocket marker,
 * and upcoming worlds sit calmly as hairline orbits.
 */
function StarMapTrack({
  currentLevel,
  calibrating,
  cadetColor,
}: {
  currentLevel: number;
  calibrating: boolean;
  cadetColor: string;
}) {
  const xs = [44, 128, 212, 296, 380, 464, 548];
  const ys = [112, 92, 76, 68, 76, 92, 112];

  return (
    <svg
      viewBox="0 0 592 162"
      className="h-auto w-full overflow-visible"
      role="img"
      aria-label={`Solar progression map: currently at ${planetOfLevel(currentLevel).name}`}
    >
      {/* Curved orbital trajectory connecting all 7 worlds */}
      <path
        d="M 44 112 Q 296 24 548 112"
        fill="none"
        stroke="#e6f1ff"
        strokeOpacity="0.2"
        strokeWidth="1.4"
        strokeDasharray="4 6"
      />

      {/* Completed arc highlight in gold */}
      {!calibrating && currentLevel > 0 && (
        <polyline
          points={xs.slice(0, currentLevel + 1).map((x, i) => `${x},${ys[i]}`).join(" ")}
          fill="none"
          stroke="#ffc857"
          strokeOpacity="0.65"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}

      {PLANETS.map((p, idx) => {
        const cx = xs[idx];
        const cy = ys[idx];
        const isCurrent = !calibrating && idx === currentLevel;
        const isCleared = !calibrating && idx < currentLevel;
        const r = isCurrent ? 18 : 13;

        return (
          <g key={p.id} transform={`translate(${cx}, ${cy})`}>
            {/* Current planet dashed halo + cadet rocket dot */}
            {isCurrent && (
              <>
                <circle r={27} fill="none" stroke="#ffc857" strokeOpacity="0.7" strokeWidth="1.3" strokeDasharray="3 4" />
                <circle cx={0} cy={-27} r={4} fill={cadetColor} stroke="#07070a" strokeWidth="1.2" />
              </>
            )}

            {/* Saturn & Uranus signature rings */}
            {p.id === "saturn" && (
              <ellipse
                rx={r * 1.65}
                ry={r * 0.45}
                transform="rotate(-18)"
                fill="none"
                stroke={isCurrent || isCleared ? "#ffc857" : "rgba(230,241,255,0.35)"}
                strokeWidth="1.5"
              />
            )}
            {p.id === "uranus" && (
              <ellipse
                rx={r * 1.45}
                ry={r * 0.36}
                transform="rotate(24)"
                fill="none"
                stroke={isCurrent || isCleared ? "#7cc6e8" : "rgba(230,241,255,0.3)"}
                strokeWidth="1.2"
              />
            )}

            {/* Planet body */}
            {p.id === "asteroid-belt" ? (
              <g>
                <circle
                  r={r}
                  fill="#0a0c14"
                  stroke={isCurrent ? "#ffc857" : isCleared ? "#ffc857" : "rgba(230,241,255,0.32)"}
                  strokeWidth={isCurrent ? 2 : 1.3}
                  strokeDasharray="3 3"
                />
                {[-5, 0, 5].map((dx, j) => (
                  <circle
                    key={j}
                    cx={dx}
                    cy={j === 1 ? -4 : 3}
                    r={isCurrent ? 2.4 : 1.8}
                    fill={isCurrent || isCleared ? p.color : "rgba(230,241,255,0.45)"}
                  />
                ))}
              </g>
            ) : (
              <circle
                r={r}
                fill={isCurrent || isCleared ? p.color : "#0a0c14"}
                fillOpacity={isCurrent ? 0.95 : isCleared ? 0.8 : 1}
                stroke={isCurrent ? "#ffc857" : isCleared ? "#ffc857" : "rgba(230,241,255,0.3)"}
                strokeWidth={isCurrent ? 2 : 1.3}
              />
            )}

            {/* Cleared subtle check badge */}
            {isCleared && (
              <g transform="translate(10, -10)">
                <circle r={6.5} fill="#07070a" stroke="#ffc857" strokeWidth="1.3" />
                <path d="M-2.8 0.2 L-0.7 2.2 L3 -2" fill="none" stroke="#ffc857" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
              </g>
            )}

            {/* Planet name label */}
            <text
              y={r + 18}
              textAnchor="middle"
              fill={isCurrent ? "#ffc857" : isCleared ? "#e6f1ff" : "rgba(230,241,255,0.5)"}
              fontSize={isCurrent ? "12.5" : "11.5"}
              fontWeight={isCurrent ? "600" : "400"}
            >
              {p.shortName}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
