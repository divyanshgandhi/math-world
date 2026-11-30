"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, Check, Lightbulb, RefreshCw, Trophy } from "lucide-react";
import {
  masteryBand,
  SUPERPOWER_BY_ID,
  type FactMastery,
  type MasteryBand,
  type PracticeRoundState,
  type SubmitOutcome,
} from "@/core";
import { MasteryMark, NovaLine, RocketGlyph } from "@/design/Brand";
import type { MasteryVisualKey } from "@/design/tokens";
import { sound } from "@/infra/sound";
import { RETRY_LINE } from "@/infra/voiceText";
import { CockpitKeypad } from "./CockpitKeypad";

interface WeakSpotPracticeStageProps {
  practice: PracticeRoundState;
  facts: Record<string, FactMastery>;
  onSubmitAnswer: (opts: {
    guess: number;
    attempts: number;
    usedLesson: boolean;
    latencyMs: number;
    inputMode: "typed" | "choice";
  }) => SubmitOutcome | null;
  onShowMeHow: () => void;
  onPracticeAgain: () => void;
  onExit: () => void;
  onBackToBattle?: () => void;
}

const BAND_TO_MARK: Record<MasteryBand, { key: MasteryVisualKey; label: string }> = {
  unseen: { key: "new", label: "New" },
  practicing: { key: "learn", label: "Learning" },
  understood: { key: "got", label: "Getting it" },
  mastered: { key: "gold", label: "Mastered" },
};

/**
 * Void and Gold 5-Card Weak-Spot Flashcards Stage.
 * Clean equation directly on the cosmic void, 4 crisp hairline quick-tap choices above the console,
 * and full typed recall support.
 */
export function WeakSpotPracticeStage({
  practice,
  facts,
  onSubmitAnswer,
  onShowMeHow,
  onPracticeAgain,
  onExit,
  onBackToBattle,
}: WeakSpotPracticeStageProps) {
  const [entry, setEntry] = useState("");
  const [attemptsOnCard, setAttemptsOnCard] = useState(0);
  const [usedLessonOnCard, setUsedLessonOnCard] = useState(false);
  const [cardFeedback, setCardFeedback] = useState<{ tone: "win" | "warn"; text: string } | null>(null);
  const [locked, setLocked] = useState(false);

  const startedAtRef = useRef<number>(Date.now());
  const card = !practice.done ? practice.cards[practice.index] : null;
  const cardSig = `${practice.index}:${card?.key ?? "done"}`;

  useEffect(() => {
    sound.stopSpeech();
    setEntry("");
    setAttemptsOnCard(0);
    setUsedLessonOnCard(false);
    setCardFeedback(null);
    setLocked(false);
    startedAtRef.current = Date.now();
    return () => {
      sound.stopSpeech();
    };
  }, [cardSig]);

  const executeSubmit = useCallback(
    (guess: number, inputMode: "typed" | "choice") => {
      if (!card || locked) return;
      sound.stopSpeech();
      const nextAttempts = attemptsOnCard + 1;
      const latencyMs = Math.min(24 * 60 * 60 * 1000, Math.max(200, Date.now() - startedAtRef.current));

      if (guess === card.a * card.b) {
        setLocked(true);
        setEntry(String(guess));
        sound.playWin(nextAttempts === 1 && !usedLessonOnCard);
        setCardFeedback({ tone: "win", text: `${card.a} × ${card.b} = ${card.a * card.b}` });
        window.setTimeout(() => {
          onSubmitAnswer({
            guess,
            attempts: nextAttempts,
            usedLesson: usedLessonOnCard,
            latencyMs,
            inputMode,
          });
        }, 420);
      } else {
        sound.playMiss();
        const out = onSubmitAnswer({
          guess,
          attempts: nextAttempts,
          usedLesson: usedLessonOnCard,
          latencyMs,
          inputMode,
        });
        setAttemptsOnCard(nextAttempts);
        setEntry("");
        const hintText = out?.feedback?.tutorLine ?? RETRY_LINE;
        setCardFeedback({
          tone: "warn",
          text: hintText,
        });
        void sound.speakNow(hintText);
      }
    },
    [card, locked, attemptsOnCard, usedLessonOnCard, onSubmitAnswer]
  );

  // Round Summary directly on the void
  if (practice.done || !card) {
    return (
      <div className="anim-pop flex flex-1 flex-col items-center justify-center px-5 py-8">
        <div className="mw-sheet flex w-full max-w-[460px] flex-col items-center gap-5 p-7 text-center">
          <div className="flex h-13 w-13 items-center justify-center rounded-full border border-gold text-gold">
            <Trophy className="h-6 w-6" />
          </div>

          <div>
            <h2 className="m-0 text-[26px] font-light text-approach">
              {practice.correctFirstTry} of {practice.cards.length} on the first try
            </h2>
            <p className="mt-1.5 text-[15px] text-ink-2">
              {practice.improvedKeys.length} facts strengthened · {practice.greenedKeys.length} mastered
            </p>
          </div>

          <div className="flex w-full flex-col gap-2.5 pt-2 sm:flex-row">
            <button
              type="button"
              onClick={onPracticeAgain}
              className="mw-btn mw-primary h-13 flex-1 pl-5 pr-2 text-[14px]"
            >
              <RefreshCw className="h-4 w-4" />
              <span>{practice.focusTable ? `More ${practice.focusTable}s` : "5 more cards"}</span>
              <RocketGlyph size={32} />
            </button>
            <button
              type="button"
              onClick={onExit}
              className="mw-btn mw-secondary h-13 flex-1 text-[15px]"
            >
              <ArrowLeft className="h-4 w-4" />
              <span>Back to bay</span>
            </button>
          </div>
          {onBackToBattle && (
            <button
              type="button"
              onClick={onBackToBattle}
              className="mw-btn mw-quiet h-9 px-4 text-[14px]"
            >
              Return straight to battle
            </button>
          )}
        </div>
      </div>
    );
  }

  const stat = facts[card.key];
  const band = masteryBand(stat);
  const markInfo = BAND_TO_MARK[band];
  const spMeta = SUPERPOWER_BY_ID[card.superpower];
  const choiceProgress = Math.min(5, stat?.choiceFastWins ?? 0);
  const maxDigits = Math.max(3, String(card.a * card.b).length + 1);

  return (
    <div className="mw-practice flex min-h-0 flex-1 flex-col justify-between bg-void">
      {/* Quiet Flashcard Progress Row */}
      <div className="mw-p-top mx-auto flex w-full max-w-[680px] shrink-0 items-center justify-between gap-3 px-4 pt-3 sm:px-6">
        <div className="flex items-center gap-3">
          <span className="type-label text-ink-2">
            {practice.focusTable ? `The ${practice.focusTable}s · ` : ""}Card {practice.index + 1} of {practice.cards.length}
          </span>
          <div className="flex items-center gap-1.5">
            {practice.cards.map((c, idx) => (
              <span
                key={`${c.key}-${idx}`}
                className={`h-2.5 w-2.5 rounded-full border transition-colors ${
                  idx < practice.index
                    ? "border-gold bg-gold"
                    : idx === practice.index
                    ? "border-approach"
                    : "border-line-2"
                }`}
              />
            ))}
          </div>
        </div>

        <button
          type="button"
          onClick={onExit}
          className="mw-btn mw-quiet h-9 px-3 text-[14px]"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>Back to bay</span>
        </button>
      </div>

      {/* Center: Clean Equation on Void + 4 Hairline Quick-Tap Choices */}
      <div className="mw-p-center flex min-h-0 flex-1 flex-col items-center justify-center gap-6 px-4 py-3 sm:px-6">
        <div key={cardSig} className="anim-pop flex w-full max-w-[520px] flex-col items-center gap-4 text-center">
          {/* Calm status line */}
          <div className="flex flex-wrap items-center justify-center gap-3 text-[14px] text-ink-2">
            <span className="inline-flex items-center gap-2 rounded-full border border-line-1 px-3 py-1">
              <MasteryMark level={markInfo.key} size={9} />
              <span>
                {markInfo.label}
                {band !== "mastered" && choiceProgress > 0 ? ` · ${choiceProgress}/5` : ""}
              </span>
            </span>
            <span className={card.isPrereqGap ? "text-ember" : "text-sky"}>
              {card.isPrereqGap ? "Building-block gap from Show me how" : spMeta.name}
            </span>
          </div>

          {/* Big clean display equation */}
          <div data-question={`${card.a}x${card.b}`} className="type-display type-number text-[54px] text-approach sm:text-[68px]">
            <span className="text-sky">{card.a.toLocaleString()}</span>
            <span className="mx-3 text-[38px] text-ink-3 sm:text-[48px]">×</span>
            <span>{card.b.toLocaleString()}</span>
          </div>

          {/* Feedback / Nova line */}
          <div className="flex min-h-[44px] items-center justify-center pt-2">
            {cardFeedback?.tone === "win" ? (
              <div className="inline-flex items-center gap-2 text-[19px] font-medium text-gold type-number">
                <Check className="h-5 w-5" />
                <span>{cardFeedback.text}</span>
              </div>
            ) : cardFeedback?.tone === "warn" ? (
              <NovaLine
                size="lg"
                tone="ember"
                action={
                  <button
                    type="button"
                    onClick={() => {
                      sound.stopSpeech();
                      setUsedLessonOnCard(true);
                      onShowMeHow();
                    }}
                    className="mw-btn mw-gold-pill h-10 px-4 text-[14px]"
                  >
                    <Lightbulb className="h-4 w-4" />
                    <span>Show me how</span>
                  </button>
                }
              >
                {cardFeedback.text}
              </NovaLine>
            ) : (
              <p className="m-0 text-[15px] text-ink-3">
                Tap an answer below or type it on the keypad.
              </p>
            )}
          </div>
        </div>

        {/* 4 Clean Hairline Quick-Tap Choices */}
        <div className="mw-p-choices grid w-full max-w-[500px] grid-cols-4 gap-2.5">
          {card.choices.map((choice) => (
            <button
              key={choice}
              type="button"
              disabled={locked}
              onClick={() => executeSubmit(choice, "choice")}
              className="mw-tile flex h-14 items-center justify-center type-number text-[22px] font-medium text-approach sm:h-15 sm:text-[24px]"
            >
              {choice.toLocaleString()}
            </button>
          ))}
        </div>
      </div>

      <CockpitKeypad
        a={card.a}
        b={card.b}
        entry={entry}
        maxDigits={maxDigits}
        disabled={locked}
        nudgeLesson={attemptsOnCard >= 1}
        submitLabel="Go"
        onDigit={(d) => {
          sound.playDigit(Number(d));
          setEntry((cur) => (cur === "0" ? d : cur + d));
        }}
        onBackspace={() => {
          sound.playBackspace();
          setEntry((cur) => cur.slice(0, -1));
        }}
        onClear={() => {
          sound.playBackspace();
          setEntry("");
        }}
        onFire={() => {
          if (entry !== "") executeSubmit(Number(entry), "typed");
        }}
        onShowMeHow={() => {
          setUsedLessonOnCard(true);
          onShowMeHow();
        }}
      />
    </div>
  );
}
