"use client";

import React, { useEffect, useMemo, useState } from "react";
import { ArrowLeft, ArrowRight, Lightbulb, RotateCcw, Volume2, VolumeX } from "lucide-react";
import { displayCadetName } from "@/core";
import { NovaLine, RocketGlyph, Wordmark } from "@/design/Brand";
import { sound, type SpeechProgress } from "@/infra/sound";
import { BRIEFING_LINES } from "@/infra/voiceText";

interface MissionBriefingProps {
  playerName: string;
  accentColor: string;
  onFinish: () => void;
}

/**
 * Brief, warm 3-beat interactive game premise guide (Void and Gold).
 * Shown once to new cadets right after sign-up (and re-openable anytime via "?" in the top bar).
 * Explains the entire loop in ~15 seconds:
 *   1. Alien fleets fly in rows (multiplication picture)
 *   2. Charge the rocket with the exact total and fire
 *   3. Tap "Show me how" anytime to learn an easy trick step by step
 */
export function MissionBriefing({ playerName, accentColor, onFinish }: MissionBriefingProps) {
  const [step, setStep] = useState(0);
  const [muted, setMuted] = useState(() => sound.isMuted());
  const [replayNonce, setReplayNonce] = useState(0);
  const [speaking, setSpeaking] = useState(false);
  const [speechProgress, setSpeechProgress] = useState<SpeechProgress>({
    currentMs: 0,
    durationMs: 1000,
    progress: 0,
    activeWordIdx: -1,
    activeWord: "",
  });

  const headings = [
    "Every fleet is a multiplication puzzle",
    "Charge your rocket and fire",
    "Stuck? Learn the trick step by step",
  ];

  // Spoken lines never contain the child's name (privacy, and so each line can be recorded once).
  // The name is shown on screen only. The lines live in voiceText so the recordings are made from the same text.
  const novaLines = BRIEFING_LINES;
  const shownName = displayCadetName(playerName);

  const handleFinish = () => {
    sound.stopSpeech();
    onFinish();
  };

  useEffect(() => {
    setMuted(sound.isMuted());
    const unsub = sound.subscribe(() => setMuted(sound.isMuted()));
    return () => {
      unsub();
      sound.stopSpeech();
    };
  }, []);

  // All three beats are recordings: fetch them at once so the next beat is ready before it is needed.
  useEffect(() => {
    sound.prefetch(novaLines);
  }, [novaLines]);

  // Speak the active briefing beat aloud + pre-warm the next beat for instant transitions
  useEffect(() => {
    let cancelled = false;
    const text = novaLines[step];
    sound.stopSpeech();
    setSpeaking(false);
    setSpeechProgress({ currentMs: 0, durationMs: 1000, progress: 0, activeWordIdx: -1, activeWord: "" });

    if (step + 1 < novaLines.length) {
      void sound.prepareSpeech(novaLines[step + 1]);
    }

    void sound.prepareSpeech(text).then(async (prepared) => {
      if (cancelled) return;
      setSpeaking(true);
      await sound.playSynced(prepared, (p) => {
        if (!cancelled) setSpeechProgress(p);
      });
      if (!cancelled) {
        setSpeaking(false);
        setSpeechProgress((p) => ({ ...p, activeWordIdx: -1 }));
      }
    });

    return () => {
      cancelled = true;
      sound.stopSpeech();
    };
  }, [step, replayNonce, novaLines]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        sound.stopSpeech();
        onFinish();
      } else if (e.key === "ArrowRight" || e.key === "Enter") {
        e.preventDefault();
        sound.unlock();
        if (step >= 2) {
          sound.stopSpeech();
          onFinish();
        } else {
          setStep((s) => Math.min(2, s + 1));
        }
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        sound.unlock();
        setStep((s) => Math.max(0, s - 1));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [step, onFinish]);

  const activeTokens = novaLines[step].split(/\s+/);
  // On screen the first word group reads "Welcome aboard, Riaan!" while the voice says "cadet".
  const shownTokens = step === 0 ? activeTokens.map((w) => (w.startsWith("cadet") ? w.replace("cadet", shownName) : w)) : activeTokens;

  return (
    <main className="mw-brief flex h-[100dvh] w-full flex-col justify-between overflow-hidden bg-void text-approach">
      {/* Quiet Top Bar */}
      <header className="mw-header flex h-16 shrink-0 items-center justify-between border-b border-line-1 px-4 sm:h-[72px] sm:px-8">
        <Wordmark size="sm" />
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              sound.unlock();
              setReplayNonce((n) => n + 1);
            }}
            aria-label="Replay voice"
            title="Replay voice"
            className="mw-btn mw-icon"
          >
            <RotateCcw className="h-4 w-4 text-ink-2" />
          </button>
          <button
            type="button"
            onClick={() => {
              sound.unlock();
              sound.toggleMute();
            }}
            aria-label={muted ? "Unmute sound" : "Mute sound"}
            title={muted ? "Sound off" : "Sound on"}
            className="mw-btn mw-icon"
          >
            {muted ? <VolumeX className="h-4 w-4 text-ember" /> : <Volume2 className="h-4 w-4 text-ink-1" />}
          </button>
          <button
            type="button"
            onClick={handleFinish}
            className="mw-btn mw-quiet h-10 px-4 text-[14px]"
          >
            Skip guide
          </button>
        </div>
      </header>

      {/* Center Stage */}
      <div className="mw-b-stage mx-auto flex min-h-0 w-full max-w-[820px] flex-1 flex-col items-center justify-center gap-6 px-5 py-4 sm:gap-8 sm:px-8">
        {/* Stepper circles */}
        <ol className="mw-b-steps flex items-center gap-0.5" aria-label={`Step ${step + 1} of 3`}>
          {[0, 1, 2].map((idx) => (
            <li key={idx}>
              <button
                type="button"
                onClick={() => {
                  sound.unlock();
                  setStep(idx);
                }}
                aria-current={idx === step ? "step" : undefined}
                aria-label={`Guide step ${idx + 1}`}
                className="group flex h-11 w-11 cursor-pointer items-center justify-center"
              >
                <span
                  className={`flex h-7 w-7 items-center justify-center rounded-full border text-[13px] font-medium type-number transition ${
                    idx === step
                      ? "border-gold bg-gold text-void"
                      : idx < step
                      ? "border-gold text-gold"
                      : "border-line-2 text-ink-3 group-hover:border-line-3"
                  }`}
                >
                  {idx + 1}
                </span>
              </button>
            </li>
          ))}
        </ol>

        {/* Visual Demonstration on quiet opaque panel */}
        <div
          key={step}
          className="mw-b-panel mw-sheet anim-pop flex w-full max-w-[600px] flex-col items-center justify-center gap-4 px-5 py-6 sm:px-8 sm:py-8"
        >
          <h1 className="m-0 text-center text-[22px] font-light tracking-[0.02em] text-approach sm:text-[28px]">
            {headings[step]}
          </h1>

          {step === 0 && <BeatFleetDiagram />}
          {step === 1 && <BeatFireDiagram accentColor={accentColor} />}
          {step === 2 && <BeatTrickDiagram />}
        </div>

        {/* Nova's spoken explanation with word-synced highlight */}
        <NovaLine size="lg" tone={step === 2 ? "gold" : "sky"} className="mw-b-nova">
          {shownTokens.map((word, idx) => (
            <React.Fragment key={`${step}-${idx}`}>
              {idx > 0 ? " " : ""}
              <span
                className={
                  speaking && idx === speechProgress.activeWordIdx
                    ? "rounded bg-gold px-1 py-0.5 text-void"
                    : undefined
                }
              >
                {word}
              </span>
            </React.Fragment>
          ))}
        </NovaLine>

        {/* Clean Action Row */}
        <div className="mw-b-actions flex w-full max-w-[600px] items-center justify-between gap-3 pt-1">
          <button
            type="button"
            disabled={step === 0}
            onClick={() => {
              sound.unlock();
              setStep((s) => Math.max(0, s - 1));
            }}
            className="mw-btn mw-secondary h-11 px-4 text-[15px]"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>Back</span>
          </button>

          {step < 2 ? (
            <button
              type="button"
              onClick={() => {
                sound.unlock();
                setStep((s) => Math.min(2, s + 1));
              }}
              className="mw-btn mw-primary h-13 px-7 text-[15px]"
            >
              <span>Next</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          ) : (
            <button
              type="button"
              onClick={handleFinish}
              className="mw-btn mw-primary h-14 pl-7 pr-2.5 text-[15px]"
            >
              <span>Launch mission</span>
              <RocketGlyph size={38} />
            </button>
          )}
        </div>
      </div>

      <div className="h-4 shrink-0" />
    </main>
  );
}

function BeatFleetDiagram() {
  return (
    <div className="flex flex-col items-center gap-3">
      <svg viewBox="0 0 340 165" className="w-full max-w-[320px] overflow-visible" role="img" aria-label="3 rows of 4 ships">
        {/* Top bracket: 4 in a row */}
        <line x1="94" y1="28" x2="278" y2="28" stroke="#ffc857" strokeOpacity="0.6" strokeWidth="1.4" strokeLinecap="round" />
        <text x="186" y="16" textAnchor="middle" fill="#ffc857" fontSize="13" fontWeight="500">
          4 in a row
        </text>
        {/* Left bracket: 3 rows */}
        <line x1="78" y1="42" x2="78" y2="146" stroke="#8fb4ec" strokeOpacity="0.65" strokeWidth="1.4" strokeLinecap="round" />
        <text x="68" y="98" textAnchor="end" fill="#8fb4ec" fontSize="13" fontWeight="500">
          3 rows
        </text>
        {/* 3x4 clean saucers */}
        {Array.from({ length: 3 }, (_, r) =>
          Array.from({ length: 4 }, (__, c) => {
            const cx = 116 + c * 46;
            const cy = 58 + r * 36;
            return (
              <g key={`${r}-${c}`} transform={`translate(${cx}, ${cy})`}>
                <ellipse cx="0" cy="-4.5" rx="9" ry="5.5" fill="#e6f1ff" fillOpacity="0.9" />
                <ellipse cx="0" cy="0" rx="16" ry="6.5" fill="#8fb4ec" stroke="#07070a" strokeWidth="1.6" />
                <circle cx="-6" cy="0" r="1.4" fill="#ffc857" />
                <circle cx="0" cy="0.6" r="1.4" fill="#ffc857" />
                <circle cx="6" cy="0" r="1.4" fill="#ffc857" />
              </g>
            );
          })
        )}
      </svg>
      <div className="type-display type-number text-[26px] text-approach">
        <span className="text-sky">3</span>
        <span className="mx-2 text-ink-3">×</span>
        <span className="text-gold">4</span>
        <span className="mx-2 text-ink-3">=</span>
        <span className="text-ink-3">?</span>
      </div>
    </div>
  );
}

function BeatFireDiagram({ accentColor }: { accentColor: string }) {
  return (
    <div className="flex flex-col items-center gap-3">
      <svg viewBox="0 0 320 170" className="w-full max-w-[300px] overflow-visible" role="img" aria-label="Rocket charged with 12 firing at the fleet">
        {/* Popped gold rings above */}
        {[106, 142, 178, 214].map((x, idx) => (
          <g key={x} transform={`translate(${x}, 32)`}>
            <circle r="11" fill="none" stroke="#ffc857" strokeWidth="1.4" strokeDasharray="3 3" opacity={0.55 + idx * 0.1} />
            <circle r="3" fill="#ffc857" />
          </g>
        ))}
        {/* Clean vertical beam */}
        <line x1="160" y1="84" x2="160" y2="46" stroke="#ffc857" strokeWidth="2.5" strokeLinecap="round" strokeDasharray="5 5" />
        {/* Dashed gold plasma orb with 12 */}
        <circle cx="160" cy="100" r="24" fill="none" stroke="#ffc857" strokeWidth="1.4" strokeDasharray="3 4" />
        <circle cx="160" cy="100" r="18" fill="#0a0c14" stroke="#ffc857" strokeWidth="1.6" />
        <text x="160" y="106" textAnchor="middle" fill="#ffc857" fontSize="17" fontWeight="600">
          12
        </text>
        {/* Sleek Void & Gold rocket */}
        <g transform="translate(132, 124) scale(0.56)">
          <path d="M40,86 Q50,108 60,86 Z" fill="#ff6a3d" />
          <path d="M30,64 L16,80 L33,78 Z" fill={accentColor} />
          <path d="M70,64 L84,80 L67,78 Z" fill={accentColor} />
          <path d="M50,10 C66,24 70,50 66,80 L34,80 C30,50 34,24 50,10 Z" fill="#e6f1ff" />
          <path d="M50,10 C57,17 61,24 63,30 L37,30 C39,24 43,17 50,10 Z" fill={accentColor} />
          <circle cx="50" cy="48" r="9.5" fill="#07070a" />
          <circle cx="50" cy="48" r="6" fill="#8fb4ec" />
        </g>
      </svg>
      <div className="flex items-center gap-2 text-[14px] text-ink-2">
        <span className="rounded-full border border-gold/50 px-3 py-1 text-gold type-number">3 × 4 = 12</span>
        <span>Exact hit clears the fleet</span>
      </div>
    </div>
  );
}

function BeatTrickDiagram() {
  return (
    <div className="flex flex-col items-center gap-4">
      <div className="inline-flex items-center gap-2 rounded-full border border-gold px-4 py-2 text-[14px] font-medium text-gold">
        <Lightbulb className="h-4 w-4" />
        <span>Show me how</span>
      </div>
      <div className="flex flex-wrap items-center justify-center gap-2.5 text-[16px] type-number">
        <span className="rounded-xl border border-line-2 bg-void px-3.5 py-2 text-approach">8 × 7</span>
        <span className="text-ink-3">→</span>
        <span className="rounded-xl border border-sky/50 bg-void px-3.5 py-2 text-sky">8 × 5 = 40</span>
        <span className="text-ink-3">+</span>
        <span className="rounded-xl border border-gold/50 bg-void px-3.5 py-2 text-gold">8 × 2 = 16</span>
        <span className="text-ink-3">=</span>
        <span className="rounded-xl border border-gold bg-gold/10 px-3.5 py-2 font-semibold text-gold">56</span>
      </div>
    </div>
  );
}
