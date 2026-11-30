"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Delete,
  Lightbulb,
  Pause,
  Play,
  RotateCcw,
  Subtitles,
  X,
} from "lucide-react";
import {
  factKey,
  type AreaVisualState,
  type CompiledLesson,
  type DotVisualState,
  type IntroVisualState,
  type LessonStep,
  type PointerTarget,
} from "@/core";
import { NovaPortrait } from "@/design/Brand";
import { sound, type PreparedSpeech, type SpeechProgress } from "@/infra/sound";

export interface WeDoReport {
  parentKey: string;
  stepId: string;
  prereqKey?: string;
  expected: number;
  guess: number;
  correct: boolean;
  latencyMs: number;
}

interface ShowMeHowStage2DProps {
  lesson: CompiledLesson;
  backLabel?: string;
  onComplete: (finalAnswer: number) => void;
  onWeDoAttempt?: (report: WeDoReport) => void;
  onExit: () => void;
}

const DIAL_DIGITS = ["1", "2", "3", "4", "5", "6", "7", "8", "9"];

/**
 * Studio 2-Column Show Me How Stage (Void and Gold).
 * - Vertically balanced full-viewport layout — zero dead bottom half
 * - Single source of truth for the active equation (typed digits fill directly into the slot)
 * - Clean, open 3x4 phone-style studio keypad (56px keys, no card-inside-card boxing)
 * - Generous, uncluttered visual canvas with crisp borderless axis typography
 * - Natural single-space spoken caption with gold highlight on the active word
 */
export function ShowMeHowStage2D({
  lesson,
  backLabel = "Back to battle",
  onComplete,
  onWeDoAttempt,
  onExit,
}: ShowMeHowStage2DProps) {
  const [stepIdx, setStepIdx] = useState(0);
  const [muted, setMuted] = useState(() => sound.isMuted());
  useEffect(() => sound.subscribe(() => setMuted(sound.isMuted())), []);
  const [loadingAudio, setLoadingAudio] = useState(true);
  const [speaking, setSpeaking] = useState(false);
  const [paused, setPaused] = useState(false);
  const [captionsOn, setCaptionsOn] = useState(true);
  const [speechProgress, setSpeechProgress] = useState<SpeechProgress>({
    currentMs: 0,
    durationMs: 1000,
    progress: 0,
    activeWordIdx: -1,
    activeWord: "",
  });
  const [prepared, setPrepared] = useState<PreparedSpeech | null>(null);
  const [stepAudioDone, setStepAudioDone] = useState(false);

  const [askInput, setAskInput] = useState("");
  const [askFeedback, setAskFeedback] = useState<string | null>(null);
  const [askSolved, setAskSolved] = useState(false);
  const [replayNonce, setReplayNonce] = useState(0);
  const [showTrickTip, setShowTrickTip] = useState(false);
  const askStartedAtRef = useRef<number>(Date.now());
  const pausedAtMsRef = useRef<number>(0);

  const step: LessonStep = lesson.steps[Math.min(stepIdx, lesson.steps.length - 1)];
  const isLastStep = stepIdx >= lesson.steps.length - 1;
  const maxAskDigits = step.ask ? Math.max(2, String(step.ask.answer).length + 1) : 4;
  const canGoBack = stepIdx > 0;
  const isIntroStep = step.visual.kind === "intro";
  // The first (why) step is heard before moving on: Next waits for the voice, or 4 s when there is no voice to wait for.
  const [introWaitDone, setIntroWaitDone] = useState(false);
  const introReady = !isIntroStep || stepAudioDone || introWaitDone || paused;
  const canGoForward = (!step.ask || askSolved) && introReady;

  useEffect(() => {
    setAskInput("");
    setAskFeedback(null);
    setAskSolved(false);
    setStepAudioDone(false);
    setPaused(false);
    pausedAtMsRef.current = 0;
    askStartedAtRef.current = Date.now();
  }, [stepIdx]);

  // When a lesson opens, get every line of it ready (recordings are small and cached), spoken lines first.
  useEffect(() => {
    sound.prefetch([
      ...lesson.steps.map((st) => st.say),
      ...lesson.steps.flatMap((st) => (st.ask ? [st.ask.hint] : [])),
    ]);
  }, [lesson]);

  useEffect(() => {
    let cancelled = false;
    sound.stopSpeech();
    setLoadingAudio(true);
    setSpeaking(false);
    setStepAudioDone(false);
    setPaused(false);
    pausedAtMsRef.current = 0;

    const nextStep = lesson.steps[stepIdx + 1];
    if (nextStep) void sound.prepareSpeech(nextStep.say);

    (async () => {
      const prep = await sound.prepareSpeech(step.say);
      if (cancelled) return;
      setPrepared(prep);
      setLoadingAudio(false);
      setSpeaking(true);

      const finished = await sound.playSynced(prep, (prog) => {
        if (!cancelled) {
          pausedAtMsRef.current = prog.currentMs;
          setSpeechProgress(prog);
        }
      });
      if (cancelled) return;
      setSpeaking(false);
      if (finished) {
        setStepAudioDone(true);
        pausedAtMsRef.current = 0;
        askStartedAtRef.current = Date.now();
      }
    })();

    return () => {
      cancelled = true;
      sound.stopSpeech();
    };
  }, [lesson, stepIdx, step.say, replayNonce]);

  useEffect(() => {
    setIntroWaitDone(false);
    if (!isIntroStep || loadingAudio) return;
    // With a voice, wait for it plus a safety margin (a frozen audio clock must never trap the kid); otherwise 4 s.
    const voiced = !sound.isMuted() && Boolean(prepared?.buffer);
    const waitMs = voiced ? (prepared?.durationMs ?? 0) + 3000 : 4000;
    const t = window.setTimeout(() => setIntroWaitDone(true), waitMs);
    return () => window.clearTimeout(t);
  }, [isIntroStep, loadingAudio, prepared, stepIdx, replayNonce, muted]);

  const togglePause = useCallback(() => {
    if (!prepared) return;
    if (paused) {
      setPaused(false);
      setSpeaking(true);
      const startMs = stepAudioDone ? 0 : pausedAtMsRef.current;
      void sound
        .playSynced(
          prepared,
          (prog) => {
            pausedAtMsRef.current = prog.currentMs;
            setSpeechProgress(prog);
          },
          { startMs }
        )
        .then((finished) => {
          setSpeaking(false);
          if (finished) {
            setStepAudioDone(true);
            pausedAtMsRef.current = 0;
          }
        });
    } else if (speaking) {
      sound.stopSpeech();
      setSpeaking(false);
      setPaused(true);
    } else {
      setReplayNonce((n) => n + 1);
    }
  }, [prepared, paused, speaking, stepAudioDone]);

  const goBack = useCallback(() => {
    if (!canGoBack) return;
    sound.stopSpeech();
    setStepIdx((i) => Math.max(0, i - 1));
  }, [canGoBack]);

  const goNext = useCallback(() => {
    sound.stopSpeech();
    if (isLastStep) {
      onComplete(lesson.answer);
    } else {
      setStepIdx((i) => Math.min(lesson.steps.length - 1, i + 1));
    }
  }, [isLastStep, lesson.answer, lesson.steps.length, onComplete]);

  useEffect(() => {
    if (!stepAudioDone || paused || step.ask || isLastStep) return;
    const t = window.setTimeout(() => goNext(), 950);
    return () => window.clearTimeout(t);
  }, [stepAudioDone, paused, step.ask, isLastStep, goNext]);

  const submitWeDo = useCallback(() => {
    if (!step.ask || askSolved || askInput.trim() === "") return;
    const val = Number(askInput.trim());
    const correct = val === step.ask.answer;
    const latencyMs = Math.min(24 * 60 * 60 * 1000, Math.max(200, Date.now() - askStartedAtRef.current));

    onWeDoAttempt?.({
      parentKey: factKey(lesson.a, lesson.b),
      stepId: step.id,
      prereqKey: step.ask.prereqKey,
      expected: step.ask.answer,
      guess: val,
      correct,
      latencyMs,
    });

    if (correct) {
      sound.playWeDoCorrect();
      setAskSolved(true);
      setAskFeedback(step.ask.isYouDo ? `Yes, ${lesson.a} × ${lesson.b} = ${lesson.answer}` : "Nice!");
      window.setTimeout(() => goNext(), step.ask.isYouDo ? 720 : 620);
    } else {
      sound.playMiss();
      setAskFeedback(step.ask.hint);
      setAskInput("");
      void sound.speakNow(step.ask.hint);
    }
  }, [step.ask, step.id, askSolved, askInput, onWeDoAttempt, lesson.a, lesson.b, lesson.answer, goNext]);

  const pushAskDigit = useCallback(
    (d: string) => {
      if (!step.ask || askSolved) return;
      sound.playDigit(Number(d));
      setAskInput((cur) => {
        if (cur.length >= maxAskDigits) return cur;
        return cur === "0" ? d : cur + d;
      });
    },
    [step.ask, askSolved, maxAskDigits]
  );

  const backspaceAsk = useCallback(() => {
    if (!step.ask || askSolved) return;
    sound.playBackspace();
    setAskInput((cur) => cur.slice(0, -1));
  }, [step.ask, askSolved]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) return;

      if (e.key === " " && !step.ask) {
        e.preventDefault();
        togglePause();
        return;
      }
      if (e.key === "ArrowLeft" && canGoBack) {
        e.preventDefault();
        goBack();
        return;
      }
      if (e.key === "ArrowRight" && canGoForward) {
        e.preventDefault();
        goNext();
        return;
      }
      if (step.ask) {
        if (e.key >= "0" && e.key <= "9") {
          e.preventDefault();
          pushAskDigit(e.key);
        } else if (e.key === "Backspace") {
          e.preventDefault();
          backspaceAsk();
        } else if (e.key === "Enter" && askInput !== "") {
          e.preventDefault();
          submitWeDo();
        }
      } else if (e.key === "Enter") {
        e.preventDefault();
        if (canGoForward) goNext();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [step.ask, askInput, pushAskDigit, backspaceAsk, submitWeDo, goNext, goBack, canGoBack, canGoForward, togglePause]);

  const activeCue = useMemo(() => {
    const cues = step.cues;
    if (!cues.length) return { pointer: "none" as PointerTarget, pulse: undefined };
    const words = prepared?.words ?? [];
    const curMs = speechProgress.currentMs;

    let chosen = cues[0];
    for (const cue of cues) {
      let triggerMs = cue.at * Math.max(600, speechProgress.durationMs);
      if (cue.word && words.length > 0) {
        const needle = cue.word.toLowerCase();
        const found = words.find((w) => w.word.toLowerCase().includes(needle));
        if (found) triggerMs = Math.max(0, found.startMs - 80);
      }
      if (curMs >= triggerMs) chosen = cue;
    }
    return chosen;
  }, [step.cues, prepared, speechProgress.currentMs, speechProgress.durationMs]);

  const captionWords = useMemo(() => step.say.split(/\s+/).filter(Boolean), [step.say]);

  // Single authoritative prompt expression for the left column (never duplicated in 3 places!)
  const slotValue = askSolved && step.ask
    ? step.ask.answer.toLocaleString()
    : askInput !== ""
    ? Number(askInput).toLocaleString()
    : "?";

  // Extract left-hand expression from step.equation when asking an intermediate step (e.g. "2 × 6 = ?" -> "2 × 6")
  const subExpr =
    step.ask && !step.ask.isYouDo && step.equation && step.equation.includes("=")
      ? step.equation.split("=")[0].trim()
      : null;

  // Show equation inside the visual stage ONLY when it adds non-redundant context (like a split formula "7 = 5 + 2")
  const showStageEquation =
    Boolean(step.equation) &&
    !step.ask &&
    step.equation !== `${lesson.a} × ${lesson.b}`;

  return (
    <div className="mw-lesson anim-pop mx-auto flex min-h-0 w-full max-w-[1160px] flex-1 flex-col justify-between overflow-y-auto px-4 py-3 sm:px-8 lg:py-6">
      {/* FULL-WIDTH SUB-HEADER: BACK · TRICK CALLOUT · STEP PROGRESS */}
      <div className="mw-l-top flex shrink-0 flex-wrap items-center justify-between gap-2 pb-2">
        <button
          type="button"
          onClick={() => {
            sound.stopSpeech();
            onExit();
          }}
          className="mw-btn mw-quiet h-10 px-3 text-[14px]"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>{backLabel}</span>
        </button>

        <button
          type="button"
          onClick={() => setShowTrickTip((v) => !v)}
          title="Tap to see what this trick does"
          className="mw-btn mw-gold-pill h-9 px-3.5 text-[13px]"
        >
          <Lightbulb className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">Trick · {lesson.trickName}</span>
        </button>

        <ol className="hidden items-center gap-1.5 sm:flex" aria-label={`Step ${stepIdx + 1} of ${lesson.steps.length}`}>
          {lesson.steps.map((s, idx) => (
            <li
              key={s.id}
              aria-current={idx === stepIdx ? "step" : undefined}
              className={`flex h-7 w-7 items-center justify-center rounded-full border type-number text-[12px] font-medium transition-colors ${
                idx === stepIdx
                  ? "border-gold bg-gold text-void"
                  : idx < stepIdx
                  ? "border-gold text-gold"
                  : "border-line-2 text-ink-3"
              }`}
            >
              {idx + 1}
            </li>
          ))}
        </ol>
      </div>

      {showTrickTip && step.visual.kind !== "intro" && (
        <div className="anim-pop mx-auto mb-2 flex w-full max-w-[680px] items-center justify-between gap-3 rounded-xl border border-gold/40 bg-panel px-4 py-2 text-[14px] text-ink-2">
          <span>
            <strong className="font-medium text-gold">{lesson.trickName}: </strong>
            {lesson.trickHook}
          </span>
          <button
            type="button"
            onClick={() => setShowTrickTip(false)}
            className="text-ink-3 hover:text-approach cursor-pointer"
            aria-label="Hide trick reminder"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* MAIN VERTICALLY-BALANCED 2-COLUMN WORKSPACE */}
      <div className="mw-l-work my-auto grid w-full grid-cols-1 items-center gap-5 py-2 lg:grid-cols-[minmax(300px,360px)_minmax(0,1fr)] lg:gap-12">
        {/* LEFT COLUMN: SINGLE AUTHORITATIVE EQUATION + CLEAN 3x4 STUDIO KEYPAD */}
        <div className="mw-l-left order-2 flex flex-col items-center gap-5 lg:order-1 lg:items-start">
          {/* Equation Hero (single source of truth!) */}
          <div className="mw-l-eq w-full text-center lg:text-left">
            {subExpr ? (
              <>
                <div className="mb-1 type-number text-[16px] text-ink-3">
                  Solving {lesson.a} × {lesson.b}
                </div>
                <h1 className="m-0 type-display type-number text-[40px] text-approach sm:text-[52px]">
                  <span>{subExpr}</span>
                  <span className="mx-2.5 text-ink-3">=</span>
                  <span
                    aria-live="polite"
                    className={`inline-block min-w-[1.5ch] border-b-2 text-center ${
                      askSolved ? "border-gold text-gold" : "border-gold text-gold"
                    }`}
                  >
                    {slotValue}
                  </span>
                </h1>
              </>
            ) : (
              <h1 className="m-0 type-display type-number text-[44px] text-approach sm:text-[58px]">
                <span className="text-sky">{lesson.a}</span>
                <span className="mx-2.5 text-ink-3">×</span>
                <span>{lesson.b}</span>
                <span className="mx-2.5 text-ink-3">=</span>
                <span
                  aria-live="polite"
                  className="inline-block min-w-[1.5ch] border-b-2 border-gold text-center text-gold"
                >
                  {step.ask ? slotValue : "?"}
                </span>
              </h1>
            )}

            {askFeedback && (
              <p className={`mt-2 mb-0 text-[15px] ${askSolved ? "text-gold" : "text-sky"}`}>
                {askFeedback}
              </p>
            )}
          </div>

          {/* Clean 3x4 Phone-Style Studio Keypad directly on the void (zero extra wrapper card!) */}
          {step.ask ? (
            <div className="mw-l-pad grid w-full max-w-[340px] grid-cols-3 gap-2">
              {DIAL_DIGITS.map((d) => (
                <button
                  key={d}
                  type="button"
                  disabled={askSolved}
                  onClick={() => pushAskDigit(d)}
                  className="mw-tile flex h-13 items-center justify-center type-number text-[23px] font-medium sm:h-14"
                >
                  {d}
                </button>
              ))}
              <button
                type="button"
                disabled={askSolved || askInput === ""}
                onClick={backspaceAsk}
                aria-label="Backspace"
                className="mw-tile flex h-13 items-center justify-center text-ink-2 sm:h-14"
              >
                <Delete className="h-5 w-5" />
              </button>
              <button
                type="button"
                disabled={askSolved}
                onClick={() => pushAskDigit("0")}
                className="mw-tile flex h-13 items-center justify-center type-number text-[23px] font-medium sm:h-14"
              >
                0
              </button>
              <button
                type="button"
                onClick={submitWeDo}
                disabled={askSolved || askInput === ""}
                data-armed={!askSolved && askInput !== "" ? "true" : undefined}
                className="mw-btn mw-primary flex h-13 items-center justify-center rounded-[14px] text-[14px] sm:h-14"
              >
                {askSolved ? <Check className="h-5 w-5 text-gold" /> : "Check"}
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={goNext}
              disabled={!canGoForward}
              className="mw-btn mw-primary h-14 w-full max-w-[260px] px-7 text-[15px]"
            >
              <span>{isIntroStep ? "Show me how" : "Next step"}</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          )}
        </div>

        {/* RIGHT COLUMN: GENEROUS VISUAL STAGE + NATURAL CAPTION + COMPACT PLAYER */}
        <div className="mw-l-right order-1 flex min-w-0 flex-col items-center gap-5 lg:order-2">
          <section
            aria-label="Visual explanation"
            className="mw-sheet relative flex min-h-[240px] w-full flex-col items-center justify-center gap-4 px-5 pb-6 pt-14 sm:min-h-[340px] lg:min-h-[400px] lg:px-8 lg:pb-8 lg:pt-14"
          >
            {/* Top-left: CC toggle */}
            <button
              type="button"
              onClick={() => setCaptionsOn((v) => !v)}
              aria-label={captionsOn ? "Hide captions" : "Show captions"}
              aria-pressed={captionsOn}
              className="mw-btn mw-secondary absolute top-3 left-3 h-9 px-3 text-[13px]"
            >
              <Subtitles className="h-3.5 w-3.5" />
              <span>CC</span>
            </button>

            {/* Top-right: Replay button */}
            <button
              type="button"
              onClick={() => setReplayNonce((n) => n + 1)}
              aria-label="Replay step"
              title="Replay step"
              className="mw-btn mw-secondary absolute top-3 right-3 h-9 px-3 text-[13px]"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Replay</span>
            </button>

            {step.visual.kind === "intro" ? (
              <TrickIntroCard visual={step.visual} />
            ) : step.visual.kind === "dots" ? (
              <TutorDotCanvas
                visual={step.visual}
                pointer={activeCue.pointer}
                pulse={activeCue.pulse}
                progress={speechProgress.progress}
              />
            ) : (
              <TutorAreaCanvas visual={step.visual} pointer={activeCue.pointer} />
            )}

            {showStageEquation && (
              <div className="type-number text-[20px] font-medium text-gold sm:text-[24px]">
                {step.equation}
              </div>
            )}
          </section>

          {/* Natural single-space spoken caption */}
          <div className="mw-l-caption flex min-h-[2.8em] w-full max-w-[660px] items-center justify-center gap-3 px-2">
            <NovaPortrait size={36} className="hidden shrink-0 sm:block" />
            {captionsOn ? (
              <p className="m-0 text-center text-[18px] leading-relaxed text-approach sm:text-left sm:text-[21px]">
                {captionWords.map((w, idx) => {
                  const isActive = speaking && idx === speechProgress.activeWordIdx;
                  return (
                    <React.Fragment key={idx}>
                      <span
                        className={
                          isActive
                            ? "rounded bg-gold px-1 text-void font-medium"
                            : undefined
                        }
                      >
                        {w}
                      </span>
                      {idx < captionWords.length - 1 ? " " : ""}
                    </React.Fragment>
                  );
                })}
              </p>
            ) : (
              <p className="m-0 text-[15px] text-ink-3 italic">Captions hidden. Tap CC to show</p>
            )}
          </div>

          {/* Clean 3-button transport bar: Back · Pause/Play · Next */}
          <div className="mw-l-player flex items-center justify-center gap-2" role="group" aria-label="Lesson player controls">
            <button
              type="button"
              disabled={!canGoBack}
              onClick={goBack}
              aria-label="Previous step"
              className="mw-btn mw-icon"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>

            <button
              type="button"
              disabled={loadingAudio || !prepared}
              onClick={togglePause}
              aria-label={speaking ? "Pause voice" : "Play voice"}
              className="mw-btn mw-secondary h-10 px-4 text-[14px]"
            >
              {speaking ? <Pause className="h-4 w-4 text-gold" /> : <Play className="h-4 w-4 text-gold" />}
              <span>{loadingAudio ? "Wait" : speaking ? "Pause" : paused ? "Resume" : "Play"}</span>
            </button>

            <button
              type="button"
              disabled={!canGoForward}
              onClick={goNext}
              aria-label="Next step"
              className="mw-btn mw-icon"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Subtle mobile step dots footer */}
      <ol className="flex shrink-0 items-center justify-center gap-1.5 pt-2 sm:hidden" aria-label={`Step ${stepIdx + 1} of ${lesson.steps.length}`}>
        {lesson.steps.map((s, idx) => (
          <li
            key={s.id}
            className={`h-2 rounded-full transition-all ${
              idx === stepIdx ? "w-5 bg-gold" : idx < stepIdx ? "w-2 bg-gold/60" : "w-2 bg-line-2"
            }`}
          />
        ))}
      </ol>
    </div>
  );
}

function TrickIntroCard({ visual }: { visual: IntroVisualState }) {
  return (
    <div className="mw-l-intro anim-pop flex max-w-[480px] flex-col items-center gap-4 py-4 text-center">
      <div className="mw-l-intro-icon flex h-14 w-14 items-center justify-center rounded-full border border-gold/60 bg-void text-gold">
        <Lightbulb className="h-7 w-7" />
      </div>
      <h2 className="m-0 text-[28px] font-light tracking-[0.02em] text-approach sm:text-[34px]">
        {visual.trickName}
      </h2>
      <p className="m-0 text-[18px] leading-relaxed text-ink-2 sm:text-[20px]">
        {visual.shortHook}
      </p>
    </div>
  );
}

function TutorDotCanvas({
  visual,
  pointer,
  pulse,
  progress,
}: {
  visual: DotVisualState;
  pointer: PointerTarget;
  pulse?: string;
  progress: number;
}) {
  const { rows, cols, splitCol, splitRow, ghostCols = 0, ghostsCoral, pairRowsOfFive, rowCounts, dimPart } = visual;
  const totalCols = cols + ghostCols;

  const cellW = Math.min(54, Math.floor(500 / Math.max(totalCols, 4)));
  const cellH = Math.min(38, Math.floor(260 / Math.max(rows, 3)));
  const splitGapX = splitCol ? 22 : 0;
  const splitGapY = splitRow ? 22 : 0;
  const gridW = totalCols * cellW + splitGapX;
  const gridH = rows * cellH + splitGapY;

  const padL = 76;
  const padT = 38;
  const padR = rowCounts?.length || pairRowsOfFive || (splitRow && (visual.partLabelA || visual.partLabelB)) ? 98 : 42;
  const padB = 34;
  const svgW = padL + gridW + padR;
  const svgH = padT + gridH + padB;

  const xOfCol = (c: number) =>
    padL + c * cellW + (splitCol && c >= splitCol ? splitGapX : 0) + cellW / 2;
  const yOfRow = (r: number) =>
    padT + r * cellH + (splitRow && r >= splitRow ? splitGapY : 0) + cellH / 2;

  const pointerPos = useMemo((): { x: number; y: number } | null => {
    if (pointer === "none" || rows === 0 || cols === 0) return null;
    if (pointer === "left-axis") return { x: padL - 12, y: padT + gridH / 2 };
    if (pointer === "top-axis") return { x: padL + gridW / 2, y: padT - 12 };
    if (pointer === "sweep-rows") {
      const rIdx = Math.min(rows - 1, Math.floor(progress * rows));
      return { x: padL + gridW + 24, y: yOfRow(rIdx) };
    }
    if (pointer === "sweep-cols") {
      const cIdx = Math.min(cols - 1, Math.floor(progress * cols));
      return { x: xOfCol(cIdx), y: yOfRow(0) };
    }
    if (pointer === "left-half" && splitCol) {
      return { x: padL + (splitCol * cellW) / 2, y: padT + gridH / 2 };
    }
    if (pointer === "right-half" && splitCol) {
      return { x: padL + splitCol * cellW + splitGapX + ((cols - splitCol) * cellW) / 2, y: padT + gridH / 2 };
    }
    if (pointer === "top-half") {
      const h = splitRow ? splitRow * cellH : gridH / 2;
      return { x: padL + gridW / 2, y: padT + h / 2 };
    }
    if (pointer === "bottom-half" || pointer === "extra-row") {
      const yStart = splitRow ? padT + splitRow * cellH + splitGapY : padT + (rows - 1) * cellH;
      const h = splitRow ? (rows - splitRow) * cellH : cellH;
      return { x: padL + gridW / 2, y: yStart + h / 2 };
    }
    if (pointer === "ghost-col") {
      return { x: xOfCol(cols), y: padT + gridH / 2 };
    }
    if (pointer === "pairs-ten") {
      const pairs = Math.max(1, Math.floor(rows / 2));
      const pIdx = Math.min(pairs - 1, Math.floor(progress * pairs));
      return { x: padL + gridW + 24, y: (yOfRow(pIdx * 2) + yOfRow(pIdx * 2 + 1)) / 2 };
    }
    return null;
  }, [pointer, rows, cols, splitCol, splitRow, gridW, gridH, cellW, cellH, splitGapX, splitGapY, progress]);

  if (rows === 0 || cols === 0) {
    return (
      <div className="flex h-32 w-60 items-center justify-center rounded-2xl border border-dashed border-line-2 bg-void">
        <span className="text-[17px] text-ink-2">0 ships</span>
      </div>
    );
  }

  return (
    <svg viewBox={`0 0 ${svgW} ${svgH}`} className="max-h-[300px] w-full max-w-[640px] overflow-visible">
      {/* Clean borderless Left Axis */}
      <g>
        {visual.leftSplitLabels && splitRow ? (
          <>
            <text x={padL - 20} y={padT + (splitRow * cellH) / 2 + 5} textAnchor="end" fill="#8fb4ec" fontSize="15" fontWeight="600">
              {visual.leftSplitLabels[0]}
            </text>
            <text x={padL - 20} y={padT + splitRow * cellH + splitGapY + ((rows - splitRow) * cellH) / 2 + 5} textAnchor="end" fill="#ffc857" fontSize="15" fontWeight="600">
              {visual.leftSplitLabels[1]}
            </text>
          </>
        ) : (
          <>
            <line x1={padL - 12} y1={padT + 4} x2={padL - 12} y2={padT + gridH - 4} stroke={pulse === "rows" ? "#ffc857" : "#8fb4ec"} strokeOpacity="0.6" strokeWidth={pulse === "rows" ? 2.4 : 1.3} strokeLinecap="round" />
            <text x={padL - 22} y={padT + gridH / 2 + 5} textAnchor="end" fill={pulse === "rows" ? "#ffc857" : "#8fb4ec"} fontSize="15" fontWeight="500">
              {rows} {rows === 1 ? "row" : "rows"}
            </text>
          </>
        )}
      </g>

      {/* Clean borderless Top Axis */}
      <g>
        {visual.topSplitLabels && (splitCol || ghostCols > 0) ? (
          <>
            <text x={padL + ((splitCol ?? cols) * cellW) / 2} y={padT - 14} textAnchor="middle" fill="#8fb4ec" fontSize="15" fontWeight="600">
              {visual.topSplitLabels[0]}
            </text>
            <text x={padL + (splitCol ?? cols) * cellW + splitGapX + ((splitCol ? cols - splitCol : ghostCols) * cellW) / 2} y={padT - 14} textAnchor="middle" fill={ghostsCoral ? "#ff6a3d" : "#ffc857"} fontSize="15" fontWeight="600">
              {visual.topSplitLabels[1]}
            </text>
          </>
        ) : (
          <>
            <line x1={padL + 6} y1={padT - 10} x2={padL + gridW - 6} y2={padT - 10} stroke={pulse === "cols" ? "#ffc857" : "#e6f1ff"} strokeOpacity={pulse === "cols" ? 0.9 : 0.35} strokeWidth={pulse === "cols" ? 2.4 : 1.3} strokeLinecap="round" />
            <text x={padL + gridW / 2} y={padT - 18} textAnchor="middle" fill={pulse === "cols" ? "#ffc857" : "#e6f1ff"} fillOpacity="0.85" fontSize="14" fontWeight="500">
              {totalCols} across
            </text>
          </>
        )}
      </g>

      {/* Pairs of 5 = 10 group outlines */}
      {pairRowsOfFive &&
        Array.from({ length: Math.floor(rows / 2) }, (_, p) => {
          const y1 = padT + p * 2 * cellH + 2;
          const h = cellH * 2 - 4;
          return (
            <g key={`pair-${p}`}>
              <rect x={padL - 4} y={y1} width={gridW + 8} height={h} rx={12} fill="#1a1f33" fillOpacity="0.4" stroke="#8fb4ec" strokeOpacity="0.55" strokeWidth="1.2" />
              <text x={padL + gridW + 16} y={y1 + h / 2 + 5} textAnchor="start" fill="#8fb4ec" fontSize="14" fontWeight="600">
                = 10
              </text>
            </g>
          );
        })}

      {/* Gold split hairline */}
      {splitCol && (
        <line x1={padL + splitCol * cellW + splitGapX / 2} y1={padT - 6} x2={padL + splitCol * cellW + splitGapX / 2} y2={padT + gridH + 6} stroke="#ffc857" strokeWidth="2.4" strokeLinecap="round" />
      )}
      {splitRow && (
        <line x1={padL - 6} y1={padT + splitRow * cellH + splitGapY / 2} x2={padL + gridW + 6} y2={padT + splitRow * cellH + splitGapY / 2} stroke="#ffc857" strokeWidth="2.4" strokeLinecap="round" />
      )}

      {/* Crisp Dots */}
      {Array.from({ length: rows }, (_, r) =>
        Array.from({ length: totalCols }, (__, c) => {
          const isGhost = c >= cols;
          const isRight = splitCol ? c >= splitCol : false;
          const isBottom = splitRow ? r >= splitRow : pairRowsOfFive && rows % 2 === 1 && r === rows - 1;
          const dimmed =
            (dimPart === "right" && isRight) ||
            (dimPart === "left" && !isRight) ||
            (dimPart === "bottom" && isBottom) ||
            (dimPart === "top" && !isBottom) ||
            (dimPart === "ghosts" && isGhost);

          const fill = isGhost
            ? "none"
            : isRight || isBottom
            ? "#ffc857"
            : splitCol || splitRow || pairRowsOfFive
            ? "#8fb4ec"
            : "#e6f1ff";

          const stroke = isGhost ? (ghostsCoral ? "#ff6a3d" : "#ffc857") : "#07070a";

          return (
            <circle
              key={`${r}-${c}`}
              cx={xOfCol(c)}
              cy={yOfRow(r)}
              r={Math.min(12, cellW * 0.28, cellH * 0.34)}
              fill={fill}
              stroke={stroke}
              strokeWidth={isGhost ? 1.8 : 1.4}
              strokeDasharray={isGhost ? "3 2.5" : undefined}
              opacity={dimmed ? 0.22 : 1}
              style={{ transition: "opacity 200ms ease, fill 200ms ease" }}
            />
          );
        })
      )}

      {/* Clean borderless row count labels */}
      {rowCounts &&
        rowCounts.map((val, r) => (
          <text key={`rc-${r}`} x={padL + gridW + 18} y={yOfRow(r) + 5} textAnchor="start" fill="#ffc857" fontSize="14" fontWeight="600">
            {val}
          </text>
        ))}

      {/* Clean borderless partial-product callouts */}
      {visual.partLabelA && (
        <text
          x={splitCol ? padL + (splitCol * cellW) / 2 : splitRow ? padL + gridW + 18 : padL + gridW / 2}
          y={splitRow && !splitCol ? padT + (splitRow * cellH) / 2 + 5 : padT + gridH + 24}
          textAnchor={splitRow && !splitCol ? "start" : "middle"}
          fill="#8fb4ec"
          fontSize="14"
          fontWeight="600"
        >
          {visual.partLabelA}
        </text>
      )}
      {visual.partLabelB && (
        <text
          x={splitCol ? padL + splitCol * cellW + splitGapX + ((cols - splitCol) * cellW) / 2 : padL + gridW + 18}
          y={
            splitCol
              ? padT + gridH + 24
              : splitRow
              ? padT + splitRow * cellH + splitGapY + ((rows - splitRow) * cellH) / 2 + 5
              : yOfRow(rows - 1) + 5
          }
          textAnchor={splitCol ? "middle" : "start"}
          fill={ghostsCoral ? "#ff6a3d" : "#ffc857"}
          fontSize="14"
          fontWeight="600"
        >
          {visual.partLabelB}
        </text>
      )}

      {/* Subtle gold tutor pointer */}
      {pointerPos && (
        <g
          style={{
            transform: `translate(${pointerPos.x}px, ${pointerPos.y}px)`,
            transition: "transform 300ms cubic-bezier(0.16, 1, 0.3, 1)",
          }}
        >
          <circle r={17} fill="none" stroke="#ffc857" strokeWidth="1.5" strokeDasharray="3 3" />
          <circle r={5.5} fill="#ffc857" stroke="#07070a" strokeWidth="1.8" />
        </g>
      )}
    </svg>
  );
}

function TutorAreaCanvas({ visual, pointer }: { visual: AreaVisualState; pointer: PointerTarget }) {
  return (
    <div className="flex flex-col items-center gap-2.5 py-2">
      <div className="flex items-center gap-2.5 pl-16">
        {visual.colParts.map((cp, i) => (
          <div
            key={i}
            className={`w-28 py-1 text-center type-number text-[17px] font-medium sm:w-36 sm:text-[19px] ${
              pointer === "top-axis" ? "text-gold" : "text-ink-2"
            }`}
          >
            {cp}
          </div>
        ))}
      </div>

      {visual.rowParts.map((rp, rIdx) => (
        <div key={rIdx} className="flex items-center gap-2.5">
          <div
            className={`flex h-20 w-14 items-center justify-center type-number text-[17px] font-medium sm:h-24 sm:text-[19px] ${
              pointer === "left-axis" ? "text-gold" : "text-sky"
            }`}
          >
            {rp}
          </div>
          {visual.colParts.map((_, cIdx) => {
            const boxIdx = rIdx * visual.colParts.length + cIdx;
            const bx = visual.boxes[boxIdx];
            if (!bx) return null;
            return (
              <div
                key={bx.id}
                className={`flex h-20 w-28 flex-col items-center justify-center rounded-2xl border transition-all sm:h-24 sm:w-36 ${
                  bx.active
                    ? "border-gold bg-gold/12 text-approach"
                    : bx.revealed
                    ? "border-sky/50 bg-void text-approach"
                    : "border-dashed border-line-2 bg-void text-ink-3"
                }`}
              >
                <span className="type-number text-[13px] text-ink-3">
                  {bx.rowPart} × {bx.colPart}
                </span>
                <span className="type-number text-[20px] font-semibold text-gold sm:text-[24px]">
                  {bx.revealed ? bx.product.toLocaleString() : "?"}
                </span>
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}
