"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  BarChart3,
  Check,
  HelpCircle,
  Volume2,
  VolumeX,
} from "lucide-react";
import {
  CADET_NAME_WORDS,
  checkCadetName,
  classifyError,
  compileLesson,
  levelOf,
  limitCadetName,
  levelMeta,
  MathCoreSession,
  missRungFor,
  selectStrategy,
  type CoreSnapshot,
  type Fact,
  type StoredEvent,
} from "@/core";
import { NovaLine, NovaPortrait, RingLogo, RocketGlyph, Wordmark } from "@/design/Brand";
import { planetOfLevel } from "@/design/planets";
import { CADET_COLORS } from "@/design/tokens";
import { AvatarIcon } from "@/design/Avatar";
import { AVATAR_IDS, AVATAR_NAMES, volleyStops, type AvatarId } from "@/core";
import { CadetOutbox, type SaveState } from "@/infra/outbox";
import { sound } from "@/infra/sound";
import { AUTO_LESSON_LINE } from "@/infra/voiceText";
import { BattleStage2D, type VolleyAnimState } from "./BattleStage2D";
import { CockpitKeypad } from "./CockpitKeypad";
import { MissionBriefing } from "./MissionBriefing";
import { ProgressBayStage, type PlayerSummary } from "./ProgressBayStage";
import { ShowMeHowStage2D, type WeDoReport } from "./ShowMeHowStage2D";
import { WeakSpotPracticeStage } from "./WeakSpotPracticeStage";

const GUIDE_PREF_KEY = "mw:pref:guide";

interface BannerState {
  tone: "sky" | "gold" | "ember";
  text: string;
}

const IDLE_VOLLEY: VolleyAnimState = {
  phase: "idle",
  poppedCount: 0,
  prevPoppedCount: 0,
  remainingCharge: null,
  extraOver: 0,
  boltTick: 0,
};

function makeClientEventId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `evt-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function readSeenGuides(): string[] {
  try {
    const raw = localStorage.getItem(GUIDE_PREF_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function markGuideSeen(playerId: string) {
  try {
    const list = readSeenGuides();
    if (!list.includes(playerId)) {
      localStorage.setItem(GUIDE_PREF_KEY, JSON.stringify([...list, playerId].slice(-20)));
    }
  } catch {
    // ignore
  }
}

/**
 * Space-2D Outer Shell (Void and Gold Studio Design).
 * - Open cosmic Title & Sign-Up directly on #07070a void (no generic card)
 * - Brief 3-beat interactive Premise Guide for new cadets (re-openable anytime via "?" icon)
 * - Progressive Miss Ladder (Hint + Ship Recovery -> 4 Smart Choices -> Auto Show Me How)
 * - Offline multi-tab-safe CadetOutbox
 */
export function SpaceGame2D() {
  const outboxRef = useRef<CadetOutbox | null>(null);
  const pendingEventsRef = useRef<StoredEvent[]>([]);
  const lastOutboxPlayerRef = useRef<string | null>(null);
  const autoLessonTokenRef = useRef(0);
  const sessionRef = useRef<MathCoreSession | null>(null);

  if (!sessionRef.current) {
    sessionRef.current = new MathCoreSession({
      makeId: makeClientEventId,
      onEmitEvent: (ev) => {
        // Every event goes through the outbox (it adds the cadet id the server checks). If it is not ready yet,
        // hold the event for a moment and hand it over as soon as it is.
        if (outboxRef.current) {
          outboxRef.current.enqueue(ev);
        } else {
          pendingEventsRef.current.push(ev);
        }
      },
    });
  }
  const session = sessionRef.current;

  const [snapshot, setSnapshot] = useState<CoreSnapshot>(() => session.getSnapshot());
  const [booting, setBooting] = useState(true);
  const [player, setPlayer] = useState<PlayerSummary | null>(null);
  const [playersList, setPlayersList] = useState<PlayerSummary[]>([]);
  const [saveState, setSaveState] = useState<SaveState>("saved");
  const [showNotSaved, setShowNotSaved] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);

  // Title / Sign-Up state
  const [nameInput, setNameInput] = useState("");
  const [pickedColor, setPickedColor] = useState<string>(CADET_COLORS[0].hex);
  const [pickedAvatar, setPickedAvatar] = useState<AvatarId | null>(null);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const signedIn = Boolean(player);

  // Brief interactive game premise guide
  const [showGuide, setShowGuide] = useState(false);

  // Battle transient animation state
  const [entry, setEntry] = useState("");
  const [volley, setVolley] = useState<VolleyAnimState>(IDLE_VOLLEY);
  const [attemptsOnQ, setAttemptsOnQ] = useState(0);
  const [usedLessonOnQ, setUsedLessonOnQ] = useState(false);
  const [banner, setBanner] = useState<BannerState | null>(null);
  const [lastResult, setLastResult] = useState<{ tone: "win" | "level" | "info"; text: string } | null>(null);
  const [lessonOrigin, setLessonOrigin] = useState<"battle" | "practice" | "inspect">("battle");
  const [progressOpen, setProgressOpen] = useState(false);
  const [muted, setMuted] = useState(false);

  const qStartedAtRef = useRef<number>(Date.now());
  const timersRef = useRef<number[]>([]);

  // The winning attempt is recorded 560 ms after the volley clears. If anything cancels that timer
  // (Bay, switching cadet, practice), record it first so a correct answer is never lost.
  const pendingWinRef = useRef<(() => void) | null>(null);
  const flushPendingWin = useCallback(() => {
    const run = pendingWinRef.current;
    pendingWinRef.current = null;
    run?.();
  }, []);

  const clearTimers = useCallback(() => {
    flushPendingWin();
    autoLessonTokenRef.current++;
    timersRef.current.forEach((id) => {
      window.clearTimeout(id);
      window.clearInterval(id);
    });
    timersRef.current = [];
  }, [flushPendingWin]);

  // Per-player offline CadetOutbox lifecycle
  useEffect(() => {
    if (!player) {
      outboxRef.current?.destroy();
      outboxRef.current = null;
      setSaveState("saved");
      return;
    }
    // Events held while there was no outbox belong to the previous cadet if the cadet changed: never hand them on.
    if (lastOutboxPlayerRef.current && lastOutboxPlayerRef.current !== player.id) {
      pendingEventsRef.current = [];
    }
    lastOutboxPlayerRef.current = player.id;
    const ob = new CadetOutbox(player.id);
    outboxRef.current = ob;
    setSaveState(ob.getSaveState());
    const unsub = ob.subscribe((s) => setSaveState(s));
    if (pendingEventsRef.current.length > 0) {
      const held = pendingEventsRef.current;
      pendingEventsRef.current = [];
      held.forEach((ev) => ob.enqueue(ev));
    }
    void ob.flush();
    return () => {
      unsub();
      ob.destroy();
      if (outboxRef.current === ob) outboxRef.current = null;
    };
  }, [player]);

  const saveSettled = saveState === "saved" || saveState === "needs-sign-in";
  // "Not saved yet" only shows after 1.5 s of waiting, so a normal save never flashes anything.
  useEffect(() => {
    // Retries flip between "waiting" and "saving", so the clock runs for anything that is not yet saved.
    if (saveSettled) {
      setShowNotSaved(false);
      return;
    }
    const t = window.setTimeout(() => setShowNotSaved(true), 1500);
    return () => window.clearTimeout(t);
  }, [saveSettled]);

  useEffect(() => {
    const unsubSession = session.subscribe(() => setSnapshot(session.getSnapshot()));
    setMuted(sound.isMuted());
    const unsubSound = sound.subscribe(() => setMuted(sound.isMuted()));
    return () => {
      unsubSession();
      unsubSound();
      clearTimers();
      sound.stopSpeech();
    };
  }, [session, clearTimers]);

  const loadSession = useCallback(async () => {
    setBooting(true);
    setLoadFailed(false);
    try {
      const res = await fetch("/api/player", { cache: "no-store" });
      if (!res.ok) throw new Error("Failed to load session");
      const data = (await res.json()) as {
        player: PlayerSummary | null;
        events: StoredEvent[];
        players: PlayerSummary[];
      };
      setPlayer(data.player);
      setPlayersList(data.players ?? []);
      session.setSeed(data.player?.id);
      const serverEvents = data.events ?? [];
      let merged = serverEvents;
      if (data.player) {
        const probe = new CadetOutbox(data.player.id);
        const pending = probe.getPendingEvents();
        probe.destroy();
        if (pending.length > 0) {
          const seenIds = new Set(serverEvents.map((e) => e.clientId).filter(Boolean));
          const extra = pending.filter((e) => e.clientId && !seenIds.has(e.clientId));
          merged = [...serverEvents, ...extra];
        }
      }
      session.replaceEvents(merged);
    } catch {
      // Not being able to reach the server is not the same as being signed out: never show sign-up for it.
      setLoadFailed(true);
    } finally {
      setBooting(false);
    }
  }, [session]);

  useEffect(() => {
    void loadSession();
  }, [loadSession]);

  // If the game could not load, try again by itself the moment the connection returns.
  useEffect(() => {
    if (!loadFailed) return;
    const again = () => void loadSession();
    window.addEventListener("online", again);
    return () => window.removeEventListener("online", again);
  }, [loadFailed, loadSession]);

  const { state: gameState, question, questionChoices, mode, practice, activeLesson, weakSpotCount } = snapshot;
  const missRung = missRungFor(attemptsOnQ);

  const qSignature = `${gameState.totalSolved}:${question.a}x${question.b}:${player?.id ?? ""}:${mode}`;
  useEffect(() => {
    clearTimers();
    sound.stopSpeech();
    setEntry("");
    setVolley(IDLE_VOLLEY);
    setAttemptsOnQ(0);
    setUsedLessonOnQ(false);
    qStartedAtRef.current = Date.now();
  }, [qSignature, clearTimers]);

  // Keep this question's lesson recordings (and the hints this fact can trigger) in the browser's cache, so Show me
  // how and a wrong answer still speak if the connection drops. From level 4 the first two steps are also decoded
  // now, so Show me how starts at once: the early steps of the bigger lessons are the long ones.
  const firstTwoLessonLines = useCallback(
    (a: number, b: number) => {
      const isFirstTimeTrick = !gameState.seenStrategies.includes(selectStrategy(a, b));
      return compileLesson(a, b, { isFirstTimeTrick }).steps.slice(0, 2).map((st) => st.say);
    },
    [gameState.seenStrategies]
  );
  useEffect(() => {
    if (!signedIn) return;
    const lines = [true, false].flatMap((isFirstTimeTrick) =>
      compileLesson(question.a, question.b, { isFirstTimeTrick }).steps.flatMap((st) => [st.say, st.ask?.hint ?? ""])
    );
    const answer = question.a * question.b;
    const hints = [question.a + question.b, answer * 10, Math.floor(answer / 10)]
      .filter((g) => g !== answer && g >= 0)
      .map((g) => classifyError(question.a, question.b, g).tutorLine);
    sound.warmClips([...hints, ...lines]);
    const lvl = levelOf(question.a, question.b);
    if (lvl !== null && lvl >= 4) sound.prefetch(firstTwoLessonLines(question.a, question.b));
    // Anything with no recording is streamed live, so have the likely ones ready: the "too small" and "too big"
    // hints for a typical wrong guess, and Show me how steps 0 and 1. A recorded line is skipped (it is already
    // the instant tier); the real hint is made the moment a miss is fired (see fireBattleGuess).
    if (answer > 0) {
      const tooSmall = classifyError(question.a, question.b, Math.max(0, Math.round(answer / 2))).tutorLine;
      const tooBig = classifyError(question.a, question.b, answer * 2).tutorLine;
      sound.prefetchLive([tooSmall, tooBig, ...hints, ...firstTwoLessonLines(question.a, question.b)]);
    }
  }, [signedIn, question.a, question.b, firstTwoLessonLines]);

  const handleCreatePlayer = async (e: React.FormEvent) => {
    e.preventDefault();
    const checked = checkCadetName(nameInput);
    if (!checked.ok) {
      setAuthError(CADET_NAME_WORDS[checked.problem]);
      return;
    }
    sound.unlock();
    setAuthBusy(true);
    setAuthError(null);
    try {
      const res = await fetch("/api/player", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: checked.name, color: pickedColor, avatar: pickedAvatar }),
      });
      const data = await res.json();
      if (!res.ok) {
        setAuthError(typeof data.error === "string" ? data.error : "Could not start. Try again.");
        return;
      }
      setPlayer(data.player);
      session.setSeed(data.player?.id);
      session.replaceEvents(data.events ?? []);
      setPlayersList((prev) => [data.player, ...prev.filter((p) => p.id !== data.player.id)]);
      setNameInput("");
      setBanner(null);
      setLastResult(null);
      // Show the brief 3-step premise guide for brand-new cadets!
      if (!readSeenGuides().includes(data.player.id)) {
        setShowGuide(true);
      }
    } catch {
      setAuthError("Could not reach the game. Try again.");
    } finally {
      setAuthBusy(false);
    }
  };

  const handleFinishGuide = useCallback(() => {
    if (player) markGuideSeen(player.id);
    setShowGuide(false);
    qStartedAtRef.current = Date.now();
  }, [player]);

  const handleSwitchPlayer = async (playerId: string) => {
    sound.unlock();
    sound.stopSpeech();
    clearTimers();
    setProgressOpen(false);
    setShowGuide(false);
    setAuthBusy(true);
    try {
      if (outboxRef.current) await outboxRef.current.flush();
      const res = await fetch("/api/player", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ playerId }),
      });
      if (!res.ok) return;
      const data = await res.json();
      setPlayer(data.player);
      session.setSeed(data.player?.id);
      session.replaceEvents(data.events ?? []);
      setBanner(null);
      setLastResult(null);
    } finally {
      setAuthBusy(false);
    }
  };

  const handleNewPlayer = async () => {
    sound.stopSpeech();
    clearTimers();
    setProgressOpen(false);
    setShowGuide(false);
    if (outboxRef.current) await outboxRef.current.flush();
    await fetch("/api/player", { method: "DELETE" }).catch(() => {});
    setPlayer(null);
    session.setSeed(undefined);
    session.replaceEvents([]);
    setBanner(null);
    setLastResult(null);
    void loadSession();
  };

  const handleDigit = useCallback((d: string) => {
    sound.playDigit(Number(d));
    setVolley((v) => (v.phase === "under" || v.phase === "over" ? IDLE_VOLLEY : v));
    setEntry((cur) => (cur === "0" ? d : cur.length >= 7 ? cur : cur + d));
  }, []);

  const handleBackspace = useCallback(() => {
    sound.playBackspace();
    setEntry((cur) => cur.slice(0, -1));
  }, []);

  const handleClear = useCallback(() => {
    sound.playBackspace();
    setEntry("");
  }, []);

  const handleOpenBattleLesson = useCallback(() => {
    sound.unlock();
    sound.stopSpeech();
    clearTimers();
    setEntry("");
    setVolley(IDLE_VOLLEY);
    setUsedLessonOnQ(true);
    setBanner(null);
    setLessonOrigin("battle");
    session.startShowMeHow();
  }, [clearTimers, session]);

  const fireBattleGuess = useCallback(
    (guess: number, fromLessonComplete = false, inputMode: "typed" | "choice" = "typed") => {
      if (volley.phase === "firing" || volley.phase === "cleared") return;
      clearTimers();
      sound.stopSpeech();

      const { a, b, isTransfer, isAnchor } = question;
      const answer = a * b;
      const nextAttempts = attemptsOnQ + 1;
      const usedLessonNow = usedLessonOnQ || fromLessonComplete;
      const latencyMs = Math.min(24 * 60 * 60 * 1000, Math.max(250, Date.now() - qStartedAtRef.current));

      // The line this miss will speak is known the moment the answer is fired. Start making it now, while the
      // ship animation plays, so by the time the hint appears its voice is usually ready.
      const nextRung = missRungFor(nextAttempts);
      const hintLine = (fb: { tutorLine: string }) => fb.tutorLine.replace(/,?\s*or tap Show me how\.?$/i, ".");
      if (guess !== answer) {
        // The first miss is when a child most often taps Show me how: have its first two steps decoded and ready.
        if (nextAttempts === 1) sound.prefetch(firstTwoLessonLines(a, b));
        void sound.prepareSpeech(
          nextRung === "lesson" && !usedLessonNow ? AUTO_LESSON_LINE : hintLine(classifyError(a, b, guess))
        );
      }

      const finishWin = () => {
        setVolley({
          phase: "cleared",
          poppedCount: answer,
          prevPoppedCount: answer,
          remainingCharge: 0,
          extraOver: 0,
          boltTick: 0,
        });
        const record = () => {
          const outcome = session.recordAdaptiveAttempt({
            a,
            b,
            guess,
            attempts: nextAttempts,
            usedLesson: usedLessonNow,
            latencyMs,
            isTransfer,
            isAnchor,
            inputMode,
          });
          const change = outcome.levelChange;
          setBanner(null);
          if (change?.reason === "calibrated") {
            sound.playLevelUp();
            setLastResult({ tone: "level", text: `Landed on ${planetOfLevel(change.to).name}` });
          } else if (change?.reason === "up") {
            sound.playLevelUp();
            setLastResult({ tone: "level", text: `Unlocked ${planetOfLevel(change.to).name}` });
          } else if (change?.reason === "down") {
            sound.playWin(false);
            setLastResult({ tone: "info", text: `Orbiting ${planetOfLevel(change.to).name}` });
          } else if (isTransfer && nextAttempts === 1 && !usedLessonNow) {
            sound.playLevelUp();
            setLastResult({ tone: "win", text: `Mastered ${a} × ${b} = ${answer}` });
          } else {
            sound.playWin(nextAttempts === 1 && !usedLessonNow);
            setLastResult({ tone: "win", text: `${a} × ${b} = ${answer}` });
          }
        };
        pendingWinRef.current = record;
        const t = window.setTimeout(flushPendingWin, 560);
        timersRef.current.push(t);
      };

      const finishMiss = () => {
        sound.playMiss();
        const fb = classifyError(a, b, guess);
        setAttemptsOnQ(nextAttempts);
        setEntry("");

        const over = Math.max(0, guess - answer);
        const popped = Math.min(guess, answer);
        setVolley({
          phase: guess < answer ? "under" : "over",
          poppedCount: popped,
          prevPoppedCount: popped,
          remainingCharge: null,
          extraOver: over,
          boltTick: 0,
        });

        session.recordAdaptiveAttempt({
          a,
          b,
          guess,
          attempts: nextAttempts,
          usedLesson: usedLessonNow,
          latencyMs,
          isTransfer,
          isAnchor,
          inputMode,
        });

        if (nextRung === "lesson" && !usedLessonNow) {
          const autoLine = AUTO_LESSON_LINE;
          setBanner({
            tone: "sky",
            text: autoLine,
          });
          // Open the lesson once the line has been heard in full (4 s at most). With no voice to wait for,
          // keep the line on screen long enough to read.
          const token = autoLessonTokenRef.current;
          const startedAt = Date.now();
          void (async () => {
            await Promise.race([sound.speakNow(autoLine), new Promise<void>((r) => window.setTimeout(r, 4000))]);
            const readMs = 1200 - (Date.now() - startedAt);
            if (readMs > 0) await new Promise<void>((r) => window.setTimeout(r, readMs));
            if (autoLessonTokenRef.current === token) handleOpenBattleLesson();
          })();
        } else {
          const cleanHint = hintLine(fb);
          setBanner({
            tone: "ember",
            text: cleanHint,
          });
          // Start the voice the moment the miss is known: the line is made while the ship animation plays.
          void sound.speakNow(cleanHint);
          const recoverTimer = window.setTimeout(() => {
            setVolley(IDLE_VOLLEY);
          }, 950);
          timersRef.current.push(recoverTimer);
        }
      };

      if (answer === 0) {
        sound.playBolt(0, 1);
        setVolley({
          phase: "firing",
          poppedCount: 0,
          prevPoppedCount: 0,
          remainingCharge: guess,
          extraOver: 0,
          boltTick: 1,
        });
        const t = window.setTimeout(() => {
          if (guess === 0) finishWin();
          else finishMiss();
        }, 260);
        timersRef.current.push(t);
        return;
      }

      const toPop = Math.min(guess, answer);
      if (toPop === 0) {
        finishMiss();
        return;
      }

      // One shot per ship: the countdown on the charge orb lands on every number from the guess down. On the
      // base-10 board (bigger facts) one shot clears one block, so a rod of ten takes ten off the count at once.
      const stops = volleyStops(a, b, toPop);
      const steps = stops.length;
      const stepMs = Math.max(18, Math.min(80, Math.floor(2200 / steps)));
      let curStep = 0;
      let prevPop = 0;
      let lastSoundAt = 0;

      setVolley({
        phase: "firing",
        poppedCount: 0,
        prevPoppedCount: 0,
        remainingCharge: guess,
        extraOver: 0,
        boltTick: 1,
      });

      const iv = window.setInterval(() => {
        curStep++;
        const popped = stops[curStep - 1] ?? toPop;
        const rem = Math.max(0, guess - popped);
        setVolley({
          phase: "firing",
          poppedCount: popped,
          prevPoppedCount: prevPop,
          remainingCharge: rem,
          extraOver: 0,
          boltTick: curStep + 1,
        });
        prevPop = popped;
        // Thin the sound, not the shots: at most one zap every 70 ms, so a long volley does not machine-gun.
        const now = performance.now();
        if (now - lastSoundAt >= 70 || curStep === steps) {
          lastSoundAt = now;
          sound.playBolt(curStep, steps);
          sound.playPop(curStep, steps);
        }
        if (curStep >= steps) {
          window.clearInterval(iv);
          const t = window.setTimeout(() => {
            if (guess === answer) finishWin();
            else finishMiss();
          }, 110);
          timersRef.current.push(t);
        }
      }, stepMs);
      timersRef.current.push(iv);
    },
    [volley.phase, clearTimers, flushPendingWin, question, attemptsOnQ, usedLessonOnQ, session, handleOpenBattleLesson, firstTwoLessonLines]
  );

  const handleOpenPracticeLesson = useCallback(() => {
    sound.unlock();
    setLessonOrigin("practice");
    session.startShowMeHow();
  }, [session]);

  const handleOpenInspectLesson = useCallback(
    (fact: Fact) => {
      sound.unlock();
      setProgressOpen(false);
      setLessonOrigin("inspect");
      session.startShowMeHow(fact);
    },
    [session]
  );

  const handleWeDoAttempt = useCallback(
    (report: WeDoReport) => {
      session.recordWeDoAttempt(report);
    },
    [session]
  );

  const handleLessonComplete = useCallback(
    (finalAnswer: number) => {
      session.completeShowMeHow(true);
      if (lessonOrigin === "battle") {
        setUsedLessonOnQ(true);
        setEntry(String(finalAnswer));
        const t = window.setTimeout(() => {
          fireBattleGuess(finalAnswer, true, "typed");
        }, 120);
        timersRef.current.push(t);
      } else if (lessonOrigin === "inspect") {
        setProgressOpen(true);
      }
    },
    [session, lessonOrigin, fireBattleGuess]
  );

  const handleExitLesson = useCallback(() => {
    session.exitShowMeHow();
    if (lessonOrigin === "inspect") {
      setProgressOpen(true);
    }
  }, [session, lessonOrigin]);

  const handleStartPractice = useCallback(
    (focusTable?: number) => {
      sound.unlock();
      clearTimers();
      setProgressOpen(false);
      setBanner(null);
      session.startPractice(5, Date.now(), focusTable);
    },
    [clearTimers, session]
  );

  const handleExitPracticeToBay = useCallback(() => {
    session.exitPractice();
    setProgressOpen(true);
  }, [session]);

  const handleExitPracticeToBattle = useCallback(() => {
    session.exitPractice();
    setProgressOpen(false);
  }, [session]);

  // Phone Back: opening the Bay or a lesson adds a history entry, so Back returns to battle instead of leaving the site.
  const overlayOpen = progressOpen || Boolean(activeLesson) || (mode === "practice" && Boolean(practice));
  const overlayPushedRef = useRef(false);
  const backPendingRef = useRef(false);
  const overlayOpenRef = useRef(false);
  overlayOpenRef.current = overlayOpen;
  const pushOverlayEntry = () => {
    overlayPushedRef.current = true;
    // Keep whatever state Next stored on the entry, so a later Forward onto it does not hard reload.
    const prev = window.history.state && typeof window.history.state === "object" ? window.history.state : {};
    window.history.pushState({ ...prev, mwOverlay: true }, "");
  };
  useEffect(() => {
    if (overlayOpen) {
      setEntry("");
      // If a close is still travelling back, the popstate handler pushes the entry again once it lands.
      if (!overlayPushedRef.current && !backPendingRef.current) pushOverlayEntry();
    } else if (overlayPushedRef.current) {
      overlayPushedRef.current = false;
      backPendingRef.current = true;
      window.history.back();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [overlayOpen]);
  useEffect(() => {
    const onPop = () => {
      if (backPendingRef.current) {
        // Our own close finished. If another overlay opened meanwhile, give it its entry now.
        backPendingRef.current = false;
        if (overlayOpenRef.current) pushOverlayEntry();
        return;
      }
      if (!overlayPushedRef.current) return;
      overlayPushedRef.current = false;
      sound.stopSpeech();
      const snap = session.getSnapshot();
      if (snap.activeLesson) session.exitShowMeHow();
      if (snap.mode === "practice") session.exitPractice();
      setProgressOpen(false);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [session]);

  /* ---------------- 1. LOADING ORBIT ---------------- */
  if (booting) {
    return (
      <main className="flex h-[100dvh] w-full flex-col items-center justify-center gap-4 bg-void text-ink-2">
        <div className="anim-spin flex h-14 w-14 items-center justify-center rounded-full border border-dashed border-line-3">
          <RingLogo size={26} />
        </div>
        <span className="type-label text-ink-3">Loading mission</span>
      </main>
    );
  }

  if (loadFailed) {
    return (
      <main className="flex h-[100dvh] w-full flex-col items-center justify-center gap-6 bg-void px-6 text-center text-approach">
        <NovaPortrait size={72} />
        <p className="m-0 max-w-[24ch] text-[22px] font-light leading-snug sm:text-[26px]">
          Could not reach the game. Try again.
        </p>
        <button type="button" onClick={() => void loadSession()} className="mw-btn mw-primary h-14 px-9 text-[16px]">
          Try again
        </button>
      </main>
    );
  }

  /* ---------------- 2. TITLE & CADET SIGN-UP (DIRECTLY ON THE COSMIC VOID) ---------------- */
  if (!player) {
    const selectedColorName = CADET_COLORS.find((c) => c.hex === pickedColor)?.name ?? "Sky blue";
    return (
      <main className="mw-signup relative flex h-[100dvh] w-full flex-col overflow-y-auto bg-void text-approach">
        {/* Quiet cosmic starfield */}
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 opacity-50"
          style={{
            backgroundImage:
              "radial-gradient(1.2px 1.2px at 14% 22%, #e6f1ff, transparent), radial-gradient(1.5px 1.5px at 82% 18%, #ffc857, transparent), radial-gradient(1.2px 1.2px at 26% 78%, #8fb4ec, transparent), radial-gradient(1px 1px at 74% 72%, #e6f1ff, transparent)",
          }}
        />

        <div className="mw-su-grid relative z-10 mx-auto grid w-full max-w-[1140px] flex-1 grid-cols-1 items-center gap-10 px-6 py-10 sm:px-12 lg:grid-cols-[minmax(0,540px)_1fr] lg:gap-16">
          {/* Left Column: Open Words & Sign-Up directly on Void */}
          <div className="mw-su-col anim-pop flex flex-col gap-7">
            <Wordmark size="lg" />

            <p className="m-0 max-w-[36ch] text-[18px] leading-relaxed text-ink-2 sm:text-[20px]">
              A space game for times tables. Count the alien fleet, fire the exact charge, and learn every trick step by step.
            </p>

            <form onSubmit={handleCreatePlayer} className="flex max-w-[440px] flex-col gap-5 pt-1">
              <div>
                <label htmlFor="pilot-name" className="mb-2 block text-[17px] font-normal text-approach">
                  What should we call you, cadet?
                </label>
                <input
                  id="pilot-name"
                  type="text"
                  autoFocus
                  autoComplete="off"
                  autoCapitalize="words"
                  value={nameInput}
                  onChange={(e) => {
                    setNameInput(limitCadetName(e.target.value));
                    if (authError) setAuthError(null);
                  }}
                  placeholder="Your first name"
                  aria-invalid={Boolean(authError)}
                  className="mw-input"
                />
                {authError && <p className="mt-2 text-[14px] text-ember">{authError}</p>}
              </div>

              <div>
                <div className="mb-2.5 flex items-baseline justify-between">
                  <span className="type-label text-ink-3">Rocket colour</span>
                  <span className="text-[14px] text-ink-2">{selectedColorName}</span>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  {CADET_COLORS.map((c) => {
                    const checked = pickedColor === c.hex;
                    return (
                      <button
                        key={c.hex}
                        type="button"
                        aria-label={c.name}
                        aria-pressed={checked}
                        data-checked={checked ? "true" : undefined}
                        onClick={() => setPickedColor(c.hex)}
                        className="mw-swatch"
                        style={{ backgroundColor: c.hex }}
                      >
                        {checked && <span className="h-2.5 w-2.5 rounded-full bg-void" />}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <div className="mb-2.5 flex items-baseline justify-between">
                  <span className="type-label text-ink-3">Avatar, if you like</span>
                  <span className="text-[14px] text-ink-2">{pickedAvatar ? AVATAR_NAMES[pickedAvatar] : "None"}</span>
                </div>
                <div className="flex flex-wrap items-center gap-2.5">
                  {AVATAR_IDS.map((id) => {
                    const checked = pickedAvatar === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        aria-label={AVATAR_NAMES[id]}
                        aria-pressed={checked}
                        data-checked={checked ? "true" : undefined}
                        onClick={() => setPickedAvatar(checked ? null : id)}
                        className="mw-avatar-pick"
                      >
                        <AvatarIcon id={id} size={24} color={checked ? pickedColor : "#9aa6bd"} />
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="pt-2">
                <button
                  type="submit"
                  disabled={authBusy}
                  className="mw-btn mw-primary h-15 w-full justify-between pl-7 pr-2.5 text-[15px] sm:w-auto sm:gap-6"
                >
                  <span>{authBusy ? "Launching..." : "Begin"}</span>
                  <RocketGlyph size={40} />
                </button>
              </div>
            </form>

            {playersList.length > 0 && (
              <div className="border-t border-line-1 pt-5">
                <div className="mb-3 type-label text-ink-3">Continue on this device</div>
                <div className="flex flex-wrap gap-2.5">
                  {playersList.slice(0, 6).map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      disabled={authBusy}
                      onClick={() => handleSwitchPlayer(p.id)}
                      className="mw-btn mw-secondary h-11 px-4 text-[15px]"
                    >
                      {p.avatar ? (
                        <AvatarIcon id={p.avatar} size={18} color={p.color} />
                      ) : (
                        <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: p.color }} />
                      )}
                      <span>{p.name}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Right Column (Desktop): Architectural Orbital Emblem — Pure Geometry */}
          <div className="hidden items-center justify-center lg:flex" aria-hidden="true">
            <svg viewBox="0 0 420 420" className="w-full max-w-[390px] overflow-visible">
              <circle cx="210" cy="210" r="185" fill="none" stroke="#e6f1ff" strokeOpacity="0.12" strokeWidth="1" />
              <circle cx="210" cy="210" r="132" fill="none" stroke="#8fb4ec" strokeOpacity="0.22" strokeWidth="1" strokeDasharray="3 7" />
              <circle cx="210" cy="210" r="76" fill="none" stroke="#ffc857" strokeOpacity="0.4" strokeWidth="1.2" />
              {/* Gold sun core */}
              <circle cx="210" cy="210" r="24" fill="#ffc857" />
              <circle cx="210" cy="210" r="34" fill="none" stroke="#ffc857" strokeOpacity="0.3" strokeWidth="1" />
              {/* Orbiting bodies */}
              <circle cx="286" cy="210" r="5" fill="#e6f1ff" />
              <circle cx="116" cy="118" r="8" fill="#8fb4ec" />
              <circle cx="348" cy="332" r="6" fill="#ff6a3d" />
              {/* Mini 3x4 fleet silhouette riding outer orbit */}
              <g transform="translate(274, 72)">
                {Array.from({ length: 2 }, (_, r) =>
                  Array.from({ length: 3 }, (__, c) => (
                    <circle key={`${r}-${c}`} cx={c * 14} cy={r * 12} r="3" fill="#e6f1ff" fillOpacity="0.75" />
                  ))
                )}
              </g>
            </svg>
          </div>
        </div>
      </main>
    );
  }

  /* ---------------- 3. BRIEF INTERACTIVE PREMISE GUIDE (NEW CADET OR "?" CLICK) ---------------- */
  if (showGuide) {
    return (
      <MissionBriefing
        playerName={player.name}
        accentColor={player.color}
        onFinish={handleFinishGuide}
      />
    );
  }

  const maxDigits = Math.max(3, String(question.a * question.b).length + 1);
  const displayedLast =
    lastResult ??
    (gameState.lastSolved
      ? {
          tone: "win" as const,
          text: `${gameState.lastSolved.a} × ${gameState.lastSolved.b} = ${gameState.lastSolved.answer}`,
        }
      : null);

  /* ---------------- 4. MAIN GAME SHELL (BATTLE · SHOW ME HOW · FLASHCARDS) ---------------- */
  return (
    <main className="mw-battle flex h-[100dvh] w-full flex-col overflow-hidden bg-void text-approach">
      {/* CLEAN STUDIO TOP BAR: WORDMARK · STATUS (LEFT) · PROGRESS/BAY · ? (HOW TO PLAY) · SOUND (RIGHT) */}
      <header className="mw-header z-30 flex h-15 shrink-0 items-center justify-between gap-2 border-b border-line-1 bg-void px-3 sm:h-[68px] sm:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <Wordmark size="sm" />

          <span className="hidden h-4 w-px bg-line-1 sm:inline-block" aria-hidden="true" />

          <span className={`whitespace-nowrap type-label text-ink-2 ${saveState === "needs-sign-in" ? "hidden sm:inline" : ""}`}>
            {progressOpen ? (
              <>
                <span className="sm:hidden">Bay</span>
                <span className="hidden sm:inline">Resting bay</span>
              </>
            ) : gameState.calibrating ? (
              <>
                <span className="sm:hidden">Warmup</span>
                <span className="hidden sm:inline">Finding your orbit</span>
              </>
            ) : (
              <>
                <span className="sm:hidden">{planetOfLevel(gameState.level).shortName}</span>
                <span className="hidden sm:inline">
                  {planetOfLevel(gameState.level).name} · {levelMeta(gameState.level).shortName}
                </span>
              </>
            )}
          </span>

          {!progressOpen && displayedLast && (
            <span
              className={`anim-pop hidden items-center gap-1.5 rounded-full border px-2.5 py-0.5 type-number text-[13px] font-medium lg:inline-flex ${
                displayedLast.tone === "level"
                  ? "border-gold/60 text-gold"
                  : displayedLast.tone === "info"
                  ? "border-sky/50 text-sky"
                  : "border-line-2 text-ink-2"
              }`}
            >
              <Check className="h-3.5 w-3.5 text-gold" />
              <span>{displayedLast.text}</span>
            </span>
          )}

          {saveState === "needs-sign-in" ? (
            <button
              type="button"
              onClick={() => void loadSession()}
              className="shrink-0 whitespace-nowrap rounded-full border border-gold/50 px-3 py-1 text-[13px] text-gold"
            >
              Sign in again to save
            </button>
          ) : showNotSaved ? (
            <span className="shrink-0 whitespace-nowrap text-[13px] text-ink-3">Not saved yet</span>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          {progressOpen ? (
            <button
              type="button"
              onClick={() => setProgressOpen(false)}
              aria-label="Back to battle"
              className="mw-btn mw-secondary h-10 px-3 text-[14px] sm:px-4"
            >
              <ArrowLeft className="h-4 w-4 text-gold" />
              <span className="sm:hidden">Battle</span>
              <span className="hidden sm:inline">Back to battle</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                sound.stopSpeech();
                clearTimers();
                setEntry("");
                if (activeLesson) session.exitShowMeHow();
                if (mode === "practice") session.exitPractice();
                setProgressOpen(true);
              }}
              aria-label="Progress & Resting Bay"
              className="mw-btn mw-secondary h-10 px-3 text-[14px] sm:px-4"
            >
              {player.avatar ? (
                <AvatarIcon id={player.avatar} size={18} color={player.color} />
              ) : (
                <BarChart3 className="h-4 w-4 text-sky" />
              )}
              <span className="hidden sm:inline">Progress</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              sound.unlock();
              sound.stopSpeech();
              setShowGuide(true);
            }}
            aria-label="How to play"
            title="How to play"
            className="mw-btn mw-icon"
          >
            <HelpCircle className="h-4 w-4 text-ink-2" />
          </button>

          <button
            type="button"
            onClick={() => sound.toggleMute()}
            aria-label={muted ? "Unmute sound" : "Mute sound"}
            title={muted ? "Sound off" : "Sound on"}
            className="mw-btn mw-icon"
          >
            {muted ? <VolumeX className="h-4 w-4 text-ember" /> : <Volume2 className="h-4 w-4 text-ink-1" />}
          </button>
        </div>
      </header>

      {/* BODY: SHOW ME HOW  |  FLASHCARDS (FROM BAY)  |  RESTING BAY PROGRESS HUB  |  ADAPTIVE BATTLE */}
      {activeLesson ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <ShowMeHowStage2D
            lesson={activeLesson}
            backLabel={
              lessonOrigin === "inspect"
                ? "Back to bay"
                : lessonOrigin === "practice"
                ? "Back to flashcards"
                : "Back to battle"
            }
            onWeDoAttempt={handleWeDoAttempt}
            onComplete={handleLessonComplete}
            onExit={handleExitLesson}
          />
        </div>
      ) : mode === "practice" && practice ? (
        <WeakSpotPracticeStage
          practice={practice}
          facts={gameState.facts}
          onSubmitAnswer={(opts) => session.recordPracticeAttempt(opts)}
          onShowMeHow={handleOpenPracticeLesson}
          onPracticeAgain={() => session.startPractice(5, Date.now(), practice.focusTable)}
          onExit={handleExitPracticeToBay}
          onBackToBattle={handleExitPracticeToBattle}
        />
      ) : progressOpen ? (
        <ProgressBayStage
          player={player}
          players={playersList}
          state={gameState}
          weakSpotCount={weakSpotCount}
          onContinueMission={() => setProgressOpen(false)}
          onStartPractice={handleStartPractice}
          onOpenLessonForFact={handleOpenInspectLesson}
          onSwitchPlayer={handleSwitchPlayer}
          onNewPlayer={handleNewPlayer}
        />
      ) : (
        <>
          {/* CLEAN QUESTION HERO (BOLD NUMBERS ONLY) + SPACIOUS VOICED NOVA HINT */}
          <div className="mw-qblock z-20 flex shrink-0 flex-col items-center justify-center px-4 pt-3.5 sm:pt-5">
            <div className="flex items-baseline justify-center text-center">
              <span data-question={`${question.a}x${question.b}`} className="type-number text-[46px] font-semibold leading-none tracking-[0.02em] sm:text-[64px]">
                <span className="text-sky">{question.a.toLocaleString()}</span>
                <span className="mx-3 text-[32px] font-normal text-ink-3 sm:mx-3.5 sm:text-[46px]">×</span>
                <span className="text-approach">{question.b.toLocaleString()}</span>
              </span>
            </div>

            {banner ? (
              <NovaLine size="lg" tone={banner.tone} singleLine className="mt-3 sm:mt-4">
                {banner.text}
              </NovaLine>
            ) : question.isTransfer ? (
              <NovaLine size="md" tone="gold" singleLine className="mt-3 sm:mt-4">
                Try the trick you just learned on this new one!
              </NovaLine>
            ) : null}
          </div>

          <BattleStage2D
            a={question.a}
            b={question.b}
            entry={entry}
            volley={volley}
            accentColor={player.color}
          />

          {/* MISS LADDER RUNG 2 (after 2 misses): 4 CRISP HAIRLINE CHOICES WITH BREATHING ROOM ABOVE COCKPIT */}
          {missRung === "choices" && volley.phase === "idle" && (
            <div data-choices className="mw-tiles anim-pop z-20 mx-auto flex w-full max-w-[560px] shrink-0 items-center justify-center gap-3 px-4 pt-1 pb-5 sm:pb-6">
              {questionChoices.map((choice) => (
                <button
                  key={choice}
                  type="button"
                  onClick={() => {
                    sound.unlock();
                    sound.stopSpeech();
                    setEntry("");
                    fireBattleGuess(choice, false, "choice");
                  }}
                  className="mw-tile flex h-13 flex-1 items-center justify-center border-sky/50 type-number text-[20px] font-medium text-approach sm:h-14 sm:text-[22px]"
                >
                  {choice.toLocaleString()}
                </button>
              ))}
            </div>
          )}

          <CockpitKeypad
            a={question.a}
            b={question.b}
            entry={entry}
            maxDigits={maxDigits}
            disabled={volley.phase === "firing" || volley.phase === "cleared"}
            nudgeLesson={attemptsOnQ >= 1}
            onDigit={handleDigit}
            onBackspace={handleBackspace}
            onClear={handleClear}
            onFire={() => {
              if (entry !== "") fireBattleGuess(Number(entry), false, "typed");
            }}
            onShowMeHow={handleOpenBattleLesson}
          />
        </>
      )}
    </main>
  );
}
