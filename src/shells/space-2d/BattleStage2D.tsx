"use client";

import React, { useEffect, useId, useRef, useState } from "react";

/** How many screen pixels one SVG unit is drawn at. The captions use it to stay readable when the fleet is scaled down on a small screen. */
function useSvgScale() {
  const ref = useRef<SVGSVGElement>(null);
  const [scale, setScale] = useState(1);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => {
      const box = el.getBoundingClientRect();
      const vb = el.viewBox.baseVal;
      if (!vb.width || !vb.height || !box.width || !box.height) return;
      // the picture is drawn to fit its box (preserveAspectRatio meet): the smaller of the two ratios
      const a = Math.min(box.width / vb.width, box.height / vb.height);
      setScale((cur) => (Math.abs(cur - a) < 0.01 ? cur : a));
    };
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  /** at least 9 px on screen, never below the drawn 12 units, capped so a tiny fleet still gets a readable label */
  const caption = Math.min(64, Math.max(12, 9 / scale));
  return { ref, caption };
}

export interface VolleyAnimState {
  phase: "idle" | "firing" | "under" | "over" | "cleared";
  poppedCount: number;
  prevPoppedCount: number;
  remainingCharge: number | null;
  extraOver: number;
  boltTick: number;
}

/**
 * Void and Gold 2D Space Battle Stage.
 * - Pure #07070a void with quiet hairline orbital arcs and restrained starfield
 * - Single-digit (`a, b <= 10`): Crisp alien saucers (or calm sky dots in Plain Mode)
 * - Multi-digit (`a > 10 || b > 10`): Exact row-by-row Base-10 Armada (`100` violet, `10` sky, `1` approach)
 * - Gold plasma blaster volley strictly <= 3s, sleek cadet-colored rocket, zero visual noise
 */
export function BattleStage2D({
  a,
  b,
  entry,
  volley,
  accentColor = "#8fb4ec",
  plainMode = false,
}: {
  a: number;
  b: number;
  entry: string;
  volley: VolleyAnimState;
  accentColor?: string;
  plainMode?: boolean;
}) {
  const isDotGrid = a <= 10 && b <= 10;
  const showSkyVal =
    volley.phase === "firing" && volley.remainingCharge !== null
      ? String(volley.remainingCharge)
      : entry;

  return (
    <div className="mw-stage relative flex min-h-0 w-full flex-1 flex-col items-center justify-between overflow-hidden px-3 py-1 sm:px-8">
      {/* Quiet cosmic starfield + subtle hairline orbital arc */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-45"
        style={{
          backgroundImage:
            "radial-gradient(1px 1px at 12% 20%, #e6f1ff, transparent), radial-gradient(1.2px 1.2px at 28% 66%, #8fb4ec, transparent), radial-gradient(1.4px 1.4px at 44% 14%, #ffc857, transparent), radial-gradient(1px 1px at 74% 26%, #e6f1ff, transparent), radial-gradient(1px 1px at 88% 58%, #8fb4ec, transparent), radial-gradient(1px 1px at 62% 78%, #e6f1ff, transparent)",
        }}
      />
      <svg
        aria-hidden="true"
        viewBox="0 0 1200 500"
        preserveAspectRatio="xMidYMid slice"
        className="pointer-events-none absolute inset-0 h-full w-full opacity-20"
      >
        <circle cx="600" cy="640" r="460" fill="none" stroke="#e6f1ff" strokeOpacity="0.35" strokeWidth="1" strokeDasharray="3 8" />
        <circle cx="600" cy="640" r="320" fill="none" stroke="#ffc857" strokeOpacity="0.28" strokeWidth="1" />
      </svg>

      {/* UPPER ZONE: FLEET FORMATION */}
      <div className="relative z-10 flex min-h-0 w-full max-w-[900px] flex-1 items-center justify-center py-1">
        {a === 0 || b === 0 ? (
          <div className="flex h-32 w-72 items-center justify-center rounded-2xl border border-dashed border-line-2 bg-panel/60">
            <span className="text-[16px] text-ink-2">
              {a === 0 ? "0 rows · empty space" : `${a} empty rows (0 ships each)`}
            </span>
          </div>
        ) : isDotGrid ? (
          <DotFleetSVG a={a} b={b} volley={volley} plainMode={plainMode} />
        ) : (
          <Base10Armada2DSVG a={a} b={b} volley={volley} plainMode={plainMode} />
        )}

        {/* Overshoot Callout */}
        {volley.phase === "over" && volley.extraOver > 0 && (
          <div className="anim-pop pointer-events-none absolute top-2 right-4 rounded-full border border-ember bg-panel px-4 py-1.5 type-number text-[15px] font-medium text-ember">
            {volley.extraOver} extra
          </div>
        )}
      </div>

      {/* LOWER ZONE: GOLD PLASMA ORB + BLASTER STREAMS + VOID & GOLD ROCKET */}
      <div className="relative z-20 flex shrink-0 flex-col items-center pb-1 pt-0.5">
        {(volley.phase === "firing" || volley.phase === "over") && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute bottom-14 left-1/2 z-10 h-[340px] w-[300px] -translate-x-1/2 overflow-visible"
          >
            {[-48, -16, 0, 16, 48].map((dx, i) => {
              const isOver = volley.phase === "over";
              const show = isOver ? i === 0 || i === 2 || i === 4 : i === 1 || i === 2 || i === 3;
              if (!show) return null;
              const angle = dx * 0.26;
              const delayMs = (i * 65 + volley.boltTick * 37) % 190;
              return (
                <div
                  key={`${i}-${volley.phase}`}
                  className="absolute bottom-0 left-1/2"
                  style={{
                    transform: `translateX(${dx * 0.22}px) rotate(${angle}deg)`,
                    transformOrigin: "bottom center",
                  }}
                >
                  <div
                    className="anim-bolt h-14 w-[3px] rounded-full"
                    style={{
                      animationDelay: `${delayMs}ms`,
                      background: isOver
                        ? "linear-gradient(180deg, #e6f1ff 0%, #ff6a3d 55%, rgba(255,106,61,0) 100%)"
                        : "linear-gradient(180deg, #e6f1ff 0%, #ffc857 50%, rgba(255,200,87,0) 100%)",
                    }}
                  />
                </div>
              );
            })}
          </div>
        )}

        <div className="relative flex flex-col items-center">
          {/* Hairline Dashed Plasma Charge Orb */}
          <div className="relative mb-1 flex h-14 items-center justify-center sm:h-15">
            {showSkyVal !== "" ? (
              <div className="relative flex items-center justify-center">
                <span
                  className={`anim-spin absolute h-16 w-16 rounded-full border border-dashed ${
                    volley.phase === "over" ? "border-ember" : "border-gold/75"
                  }`}
                />
                <div
                  className={`relative flex h-12 min-w-[52px] items-center justify-center rounded-full border px-3.5 transition-colors ${
                    volley.phase === "over"
                      ? "border-ember bg-panel text-ember"
                      : volley.phase === "firing"
                      ? "border-gold bg-gold text-void"
                      : "border-gold bg-panel text-gold"
                  }`}
                >
                  <span className="type-number text-[20px] font-semibold leading-none">
                    {Number(showSkyVal).toLocaleString()}
                  </span>
                </div>
              </div>
            ) : (
              <div className="flex h-10 w-10 items-center justify-center rounded-full border border-dashed border-line-2 bg-void">
                <span className="type-number text-[15px] text-ink-3">?</span>
              </div>
            )}
          </div>

          <Rocket2D accentColor={accentColor} volley={volley} />
        </div>
      </div>
    </div>
  );
}

/** The cadet's rocket, flat but a little dimensional: shaded hull, cockpit window, accent nose and fins, engine glow, a muzzle flash per shot. */
function Rocket2D({ accentColor, volley }: { accentColor: string; volley: VolleyAnimState }) {
  const uid = useId().replace(/:/g, "");
  const hull = `${uid}-hull`;
  const glow = `${uid}-glow`;
  const flash = `${uid}-flash`;
  const firing = volley.phase === "firing";
  return (
    <svg
      className={`h-14 w-14 transition-transform duration-100 sm:h-16 sm:w-16 ${
        firing ? (volley.boltTick % 2 === 0 ? "translate-y-1 scale-95" : "translate-y-0") : "anim-float"
      }`}
      viewBox="0 0 100 110"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={hull} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="0.45" stopColor="#e6f1ff" />
          <stop offset="1" stopColor="#8fa6c4" />
        </linearGradient>
        <radialGradient id={glow}>
          <stop offset="0" stopColor="#ffc857" stopOpacity="0.9" />
          <stop offset="0.5" stopColor="#ff6a3d" stopOpacity="0.4" />
          <stop offset="1" stopColor="#ff6a3d" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={flash}>
          <stop offset="0" stopColor="#e6f1ff" />
          <stop offset="0.35" stopColor="#ffc857" stopOpacity="0.9" />
          <stop offset="1" stopColor="#ffc857" stopOpacity="0" />
        </radialGradient>
      </defs>
      {/* engine glow: calm at idle, brighter while firing */}
      <ellipse
        cx="50"
        cy="92"
        rx="17"
        ry="13"
        fill={`url(#${glow})`}
        style={{ opacity: firing ? 1 : 0.4, transition: "opacity 160ms ease-out" }}
      />
      {/* flame */}
      <path d="M42,84 Q50,104 58,84 Z" fill="#ff6a3d" />
      <path d="M45,84 Q50,96 55,84 Z" fill="#ffc857" />
      {/* nozzle */}
      <path d="M41,80 L59,80 L56,86 L44,86 Z" fill="#07070a" />
      {/* fins: accent, with a darker lower edge for depth */}
      <path d="M31,64 L16,80 L33,78 Z" fill={accentColor} />
      <path d="M69,64 L84,80 L67,78 Z" fill={accentColor} />
      <path d="M31,64 L16,80 L33,78 L32,72 Z" fill="#07070a" fillOpacity="0.28" />
      <path d="M69,64 L84,80 L67,78 L68,72 Z" fill="#07070a" fillOpacity="0.28" />
      {/* hull: light on the left, shadow on the right */}
      <path d="M50,10 C65,24 69,50 66,80 L34,80 C31,50 35,24 50,10 Z" fill={`url(#${hull})`} />
      {/* accent band and nose */}
      <path d="M33.4,68 L66.6,68 L66.3,73 L33.7,73 Z" fill={accentColor} />
      <path d="M50,10 C56,17 60,24 62,30 L38,30 C40,24 44,17 50,10 Z" fill={accentColor} />
      <path d="M50,10 C56,17 60,24 62,30 L50,30 Z" fill="#07070a" fillOpacity="0.22" />
      {/* cockpit: gold rim, void glass, sky pane, small highlight */}
      <circle cx="50" cy="49" r="10.5" fill="#ffc857" />
      <circle cx="50" cy="49" r="9" fill="#07070a" />
      <circle cx="50" cy="49" r="6" fill="#8fb4ec" />
      <circle cx="47.6" cy="46.6" r="1.8" fill="#e6f1ff" fillOpacity="0.9" />
      {/* muzzle flash: remounts on every shot */}
      {firing && (
        <g key={volley.boltTick} className="mw-rocket-flash">
          <circle cx="50" cy="9" r="8" fill={`url(#${flash})`} />
        </g>
      )}
    </svg>
  );
}

function DotFleetSVG({
  a,
  b,
  volley,
  plainMode = false,
}: {
  a: number;
  b: number;
  volley: VolleyAnimState;
  plainMode?: boolean;
}) {
  const { ref: svgRef, caption } = useSvgScale();
  const cellW = Math.min(62, Math.floor(600 / Math.max(b, 4)));
  const cellH = Math.min(44, Math.floor(315 / Math.max(a, 3)));
  const gridW = b * cellW;
  const gridH = a * cellH;
  const padX = 80;
  const padT = 34;
  const padB = 24;
  const svgW = padX + gridW + padX;
  const svgH = padT + gridH + padB;

  const total = a * b;
  const remaining = Math.max(0, total - volley.poppedCount);

  return (
    <svg
      ref={svgRef}
      viewBox={`0 0 ${svgW} ${svgH}`}
      className="h-full max-h-[360px] w-full max-w-[820px] overflow-visible sm:max-h-[410px]"
      role="img"
      aria-label={`${a} rows of ${b} ${plainMode ? "dots" : "ships"}`}
    >
      {/* Top axis hairline */}
      <g>
        <line
          x1={padX + 6}
          y1={padT - 8}
          x2={padX + gridW - 6}
          y2={padT - 8}
          stroke="#ffc857"
          strokeOpacity="0.45"
          strokeWidth="1.2"
          strokeLinecap="round"
        />
        <text
          x={padX + gridW / 2}
          y={padT - 15}
          textAnchor="middle"
          fill="#ffc857"
          fillOpacity="0.85"
          fontSize={caption}
          fontWeight="500"
        >
          {b} in a row
        </text>
      </g>

      {/* Left axis hairline */}
      <g>
        <line
          x1={padX - 10}
          y1={padT + 6}
          x2={padX - 10}
          y2={padT + gridH - 6}
          stroke="#8fb4ec"
          strokeOpacity="0.45"
          strokeWidth="1.2"
          strokeLinecap="round"
        />
        <text
          x={padX - 18}
          y={padT + gridH / 2 + 4}
          textAnchor="end"
          fill="#8fb4ec"
          fillOpacity="0.85"
          fontSize={caption}
          fontWeight="500"
        >
          {a} {a === 1 ? "row" : "rows"}
        </text>
      </g>

      {/* Fleet Ships or Calm Dots */}
      {Array.from({ length: a }, (_, r) =>
        Array.from({ length: b }, (__, c) => {
          const idx = r * b + c;
          const popped = idx < volley.poppedCount;
          const justPopped =
            volley.phase === "firing" && idx >= volley.prevPoppedCount && idx < volley.poppedCount;
          const survivorPulse = volley.phase === "under" && !popped;
          const cx = padX + c * cellW + cellW / 2;
          const cy = padT + r * cellH + cellH / 2;
          const rx = Math.min(22, cellW * 0.37);
          const ry = Math.min(9, cellH * 0.23);
          const bodyFill = survivorPulse ? "#ff6a3d" : "#8fb4ec";
          const domeFill = survivorPulse ? "#ffc857" : "#e6f1ff";

          return (
            <g key={idx} transform={`translate(${cx}, ${cy})`}>
              {justPopped && (
                <circle
                  r={rx * 0.85}
                  fill="none"
                  stroke="#ffc857"
                  strokeWidth="2.2"
                  className="anim-burst"
                  style={{ transformOrigin: "0 0" }}
                />
              )}
              <g
                style={{
                  transform: `scale(${popped ? 0 : survivorPulse ? 1.1 : 1})`,
                  transition: "transform 160ms ease-out, opacity 160ms ease-out",
                  opacity: popped ? 0 : 1,
                }}
              >
                {plainMode ? (
                  <circle
                    cx={0}
                    cy={0}
                    r={Math.min(12.5, cellW * 0.27, cellH * 0.31)}
                    fill={survivorPulse ? "#ff6a3d" : "#e6f1ff"}
                    stroke={survivorPulse ? "#ffc857" : "#8fb4ec"}
                    strokeWidth="1.4"
                  />
                ) : (
                  <>
                    <ellipse cx={0} cy={-ry * 0.52} rx={rx * 0.5} ry={ry * 0.88} fill={domeFill} fillOpacity="0.95" />
                    <ellipse cx={0} cy={0} rx={rx} ry={ry} fill={bodyFill} stroke="#07070a" strokeWidth="1.8" />
                    <circle cx={-rx * 0.42} cy={0} r={1.8} fill="#ffc857" />
                    <circle cx={0} cy={0.9} r={1.8} fill="#ffc857" />
                    <circle cx={rx * 0.42} cy={0} r={1.8} fill="#ffc857" />
                  </>
                )}
              </g>
            </g>
          );
        })
      )}

      {volley.phase === "under" && remaining > 0 && (
        <g transform={`translate(${padX + gridW / 2}, ${padT + gridH + 14})`}>
          <rect x={-62} y={-11} width={124} height={22} rx={11} fill="#0a0c14" stroke="#ff6a3d" strokeWidth="1.4" />
          <text x={0} y={4} textAnchor="middle" fill="#ff6a3d" fontSize="12" fontWeight="600">
            {remaining} still flying
          </text>
        </g>
      )}
    </svg>
  );
}

function Base10Armada2DSVG({
  a,
  b,
  volley,
  plainMode = false,
}: {
  a: number;
  b: number;
  volley: VolleyAnimState;
  plainMode?: boolean;
}) {
  const { ref: svgRef, caption } = useSvgScale();
  const hundreds = Math.floor(b / 100);
  const tens = Math.floor((b % 100) / 10);
  const ones = b % 10;

  const groupBreaks = Math.floor((a - 1) / 10);
  const groupGap = a > 10 ? 10 : 0;
  const rowGap = a > 18 ? 2.5 : a > 10 ? 3.5 : 6;
  const maxContentH = 340;
  const rawRowH = (maxContentH - groupBreaks * groupGap - (a - 1) * rowGap) / Math.max(a, 1);
  const rowH = Math.max(11, Math.min(32, rawRowH));

  const scale = Math.min(1, rowH / 24);
  const w100 = Math.round(68 * Math.max(0.75, scale));
  const w10 = Math.round(50 * Math.max(0.72, scale));
  const w1 = Math.round(26 * Math.max(0.7, scale));
  const colGap = Math.max(4, Math.round(6 * scale));
  const colGroupGap = Math.max(7, Math.round(10 * scale));

  type ColToken = { kind: 100 | 10 | 1; w: number };
  const rowTokens: ColToken[] = [
    ...Array.from({ length: hundreds }, () => ({ kind: 100 as const, w: w100 })),
    ...Array.from({ length: tens }, () => ({ kind: 10 as const, w: w10 })),
    ...Array.from({ length: ones }, () => ({ kind: 1 as const, w: w1 })),
  ];

  const colPositions: Array<{ kind: 100 | 10 | 1; x: number; w: number; endInRow: number }> = [];
  let cursorX = 0;
  let rowWeightAcc = 0;
  rowTokens.forEach((tok, idx) => {
    if (idx > 0) {
      cursorX += rowTokens[idx - 1].kind !== tok.kind ? colGroupGap : colGap;
    }
    rowWeightAcc += tok.kind;
    colPositions.push({ kind: tok.kind, x: cursorX, w: tok.w, endInRow: rowWeightAcc });
    cursorX += tok.w;
  });
  const rowContentW = cursorX;

  const rowYs: number[] = [];
  let cursorY = 0;
  for (let r = 0; r < a; r++) {
    if (r > 0) cursorY += r % 10 === 0 ? groupGap : rowGap;
    rowYs.push(cursorY);
    cursorY += rowH;
  }
  const totalH = cursorY;

  const gridW = Math.max(220, rowContentW);
  const padX = 84;
  const padT = 32;
  const padB = 26;
  const svgW = padX + gridW + padX;
  const svgH = padT + totalH + padB;
  const offsetX = padX + (gridW - rowContentW) / 2;
  const offsetY = padT;

  const totalShips = a * b;
  const remaining = Math.max(0, totalShips - volley.poppedCount);

  const legendParts: string[] = [];
  if (hundreds > 0) legendParts.push("Violet = 100");
  if (tens > 0) legendParts.push("Sky = 10");
  if (ones > 0) legendParts.push(plainMode ? "Dot = 1" : "Ship = 1");

  const labelFontSize = Math.max(8.5, Math.min(11.5, rowH * 0.52));

  return (
    <svg
      ref={svgRef}
      viewBox={`0 0 ${svgW} ${svgH}`}
      className="h-full max-h-[385px] w-full max-w-[840px] overflow-visible sm:max-h-[430px]"
      role="img"
      aria-label={`${a} rows of ${b} ${plainMode ? "units" : "ships"}`}
    >
      <g>
        <line x1={offsetX} y1={offsetY - 8} x2={offsetX + rowContentW} y2={offsetY - 8} stroke="#ffc857" strokeOpacity="0.45" strokeWidth="1.2" strokeLinecap="round" />
        <text x={offsetX + rowContentW / 2} y={offsetY - 15} textAnchor="middle" fill="#ffc857" fillOpacity="0.85" fontSize={caption} fontWeight="500">
          {b.toLocaleString()} in a row
        </text>
      </g>

      <g>
        <line x1={offsetX - 10} y1={offsetY} x2={offsetX - 10} y2={offsetY + totalH} stroke="#8fb4ec" strokeOpacity="0.45" strokeWidth="1.2" strokeLinecap="round" />
        <text x={offsetX - 18} y={offsetY + totalH / 2 + 4} textAnchor="end" fill="#8fb4ec" fillOpacity="0.85" fontSize={caption} fontWeight="500">
          {a.toLocaleString()} {a === 1 ? "row" : "rows"}
        </text>
      </g>

      <g>
        {rowYs.map((ry, rIdx) => {
          const y = offsetY + ry;
          const cy = y + rowH / 2;
          const pillH = Math.min(rowH, 21);
          const pillY = cy - pillH / 2;
          const rowBaseWeight = rIdx * b;

          return (
            <g key={`row-${rIdx}`}>
              {colPositions.map((tok, cIdx) => {
                const x = offsetX + tok.x;
                const cx = x + tok.w / 2;
                const tokenEnd = rowBaseWeight + tok.endInRow;
                const popped = volley.phase === "cleared" || volley.poppedCount >= tokenEnd;
                const justPopped =
                  volley.phase === "firing" && volley.prevPoppedCount < tokenEnd && volley.poppedCount >= tokenEnd;
                const survivorPulse = volley.phase === "under" && !popped;

                if (tok.kind === 100) {
                  return (
                    <g key={cIdx} transform={`translate(${cx}, ${cy})`}>
                      {justPopped && (
                        <circle r={pillH * 0.9} fill="none" stroke="#ffc857" strokeWidth="2.2" className="anim-burst" style={{ transformOrigin: "0 0" }} />
                      )}
                      <g style={{ transform: `scale(${popped ? 0 : survivorPulse ? 1.05 : 1})`, transition: "transform 150ms ease-out, opacity 150ms ease-out", opacity: popped ? 0 : 1 }}>
                        <rect x={-tok.w / 2} y={pillY - cy} width={tok.w} height={pillH} rx={pillH / 2} fill={survivorPulse ? "#ff6a3d" : "#1a1f33"} stroke={survivorPulse ? "#ffc857" : "#b59cff"} strokeWidth="1.4" />
                        <text x={0} y={labelFontSize * 0.36} textAnchor="middle" fill={survivorPulse ? "#07070a" : "#e6f1ff"} fontSize={labelFontSize} fontWeight="600">
                          100
                        </text>
                      </g>
                    </g>
                  );
                }

                if (tok.kind === 10) {
                  return (
                    <g key={cIdx} transform={`translate(${cx}, ${cy})`}>
                      {justPopped && (
                        <circle r={pillH * 0.85} fill="none" stroke="#ffc857" strokeWidth="2" className="anim-burst" style={{ transformOrigin: "0 0" }} />
                      )}
                      <g style={{ transform: `scale(${popped ? 0 : survivorPulse ? 1.05 : 1})`, transition: "transform 150ms ease-out, opacity 150ms ease-out", opacity: popped ? 0 : 1 }}>
                        <rect x={-tok.w / 2} y={pillY - cy} width={tok.w} height={pillH} rx={pillH / 2} fill={survivorPulse ? "#ff6a3d" : "#101628"} stroke={survivorPulse ? "#ffc857" : "#8fb4ec"} strokeWidth="1.4" />
                        <text x={0} y={labelFontSize * 0.36} textAnchor="middle" fill={survivorPulse ? "#07070a" : "#8fb4ec"} fontSize={labelFontSize} fontWeight="600">
                          10
                        </text>
                      </g>
                    </g>
                  );
                }

                const rx = Math.min(11, tok.w * 0.42);
                const ryOval = Math.min(5.5, rowH * 0.32);
                return (
                  <g key={cIdx} transform={`translate(${cx}, ${cy})`}>
                    {justPopped && (
                      <circle r={rx * 0.9} fill="none" stroke="#ffc857" strokeWidth="1.8" className="anim-burst" style={{ transformOrigin: "0 0" }} />
                    )}
                    <g style={{ transform: `scale(${popped ? 0 : survivorPulse ? 1.1 : 1})`, transition: "transform 150ms ease-out, opacity 150ms ease-out", opacity: popped ? 0 : 1 }}>
                      {plainMode ? (
                        <circle cx={0} cy={0} r={Math.min(6.8, rowH * 0.34)} fill={survivorPulse ? "#ff6a3d" : "#e6f1ff"} />
                      ) : (
                        <>
                          <ellipse cx={0} cy={-ryOval * 0.55} rx={rx * 0.5} ry={ryOval * 0.82} fill={survivorPulse ? "#ffc857" : "#e6f1ff"} />
                          <ellipse cx={0} cy={0} rx={rx} ry={ryOval} fill={survivorPulse ? "#ff6a3d" : "#ffc857"} stroke="#07070a" strokeWidth="1.2" />
                        </>
                      )}
                    </g>
                  </g>
                );
              })}
            </g>
          );
        })}
      </g>

      {volley.phase === "under" && remaining > 0 ? (
        <g transform={`translate(${offsetX + rowContentW / 2}, ${offsetY + totalH + 14})`}>
          <rect x={-64} y={-11} width={128} height={22} rx={11} fill="#0a0c14" stroke="#ff6a3d" strokeWidth="1.4" />
          <text x={0} y={4} textAnchor="middle" fill="#ff6a3d" fontSize="12" fontWeight="600">
            {remaining.toLocaleString()} still flying
          </text>
        </g>
      ) : (
        <g transform={`translate(${offsetX + rowContentW / 2}, ${offsetY + totalH + 16})`}>
          <text x={0} y={0} textAnchor="middle" fill="#e6f1ff" fillOpacity="0.55" fontSize="11.5" fontWeight="400">
            {legendParts.join(" · ")}
          </text>
        </g>
      )}
    </svg>
  );
}
