import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type { ExerciseActual, Plan, Profile, Workout, WorkoutSession } from "../types";
import { buildSteps, newCardioSession, newSessionFrom } from "../features/workouts";
import {
  catchUp,
  clockMs,
  countdownSec,
  doneStep,
  isRepStep,
  newPlayer,
  pausePlayer,
  resetStopwatch,
  restorePlayer,
  runPlayer,
  setsDone,
  skipStep,
  startStopwatch,
  stepMs,
  stopwatchRunning,
  type PlayerState,
  type SetEntry,
} from "../features/player";
import {
  STOPWATCH,
  clearUnfinished,
  saveUnfinished,
  sessionIdFor,
  whatIsDone,
  type Stage,
  type Unfinished,
} from "../features/unfinished";
import { fasterWins, timedTests } from "../features/plan/program";
import { normalizeExerciseKey } from "../features/explainers/normalizeKey";
import { recordSessionAndAdapt } from "../features/plan/planService";
import { lastSetFor } from "../features/workoutHistory";
import { getRepository } from "../data/repository";
import { ProgressRing } from "../components/rings";
import { SetRecorder } from "../components/SetRecorder";
import { AskFirst } from "../components/AskFirst";
import { ExplainerDropdown } from "../components/ExplainerDropdown";
import { CardioPlayer } from "./CardioPlayer";
import { WorkoutSummary } from "./WorkoutSummary";
import { WorkoutOverview } from "./WorkoutOverview";
import { CoachReflect } from "./CoachReflect";
import { BurnEstimate } from "./BurnEstimate";
import { HoldButton } from "../components/HoldButton";
import { ChevronLeft } from "../components/icons";
import { fmtClock } from "../features/units";
import { useKeepCopy } from "../hooks/useKeepCopy";
import { useNoDoubleTap } from "../hooks/useNoDoubleTap";
import { useWakeLock } from "../hooks/useWakeLock";
import { useDialog } from "../hooks/useDialog";

// Shared workout helpers — used by both the Workouts library and the Plan tab's
// program section, so they live with the runner that all workouts flow through.

/** Whether a workout routes to the GPS distance tracker rather than the
 *  guided step player. */
export const isCardio = (w: Workout) => w.kind === "run" || w.kind === "bike";
/** Total prescribed sets across every exercise in a workout. */
export const setCount = (w: Workout) => w.exercises.reduce((s, e) => s + e.sets.length, 0);
/** One-line workout subtitle for cards and lists: modality for cardio,
 *  exercise + set counts for strength. */
export function metaLine(w: Workout): string {
  if (isCardio(w)) return w.kind === "run" ? "Run · track distance" : "Bike · track distance";
  return `${w.exercises.length} exercises · ${setCount(w)} sets`;
}

type RunnerView =
  | Stage
  | { screen: "overview" }
  | { screen: "player"; player?: undefined }
  | { screen: "cardio"; track?: undefined }
  | { screen: "reflect"; session: WorkoutSession };

/**
 * Runs a single workout end-to-end: overview splash → guided player (strength or
 * cardio) → summary → coach reflection, persisting the session and running the
 * adaptive loop on the way out. The app mounts this for a workout picked in the
 * Workouts library or the Plan tab and keeps it mounted behind the other tabs
 * (`shown` false) until it calls `onExit`. What is in progress is saved as it
 * goes (features/unfinished), and `saved` picks it up again.
 */
export function WorkoutRunner({
  workout,
  programWorkoutId,
  benchmarkId,
  benchmarkIds,
  isBenchmark,
  fromPlan,
  plan,
  units,
  onPlanChange,
  onExit,
  onEditWorkouts,
  onEditPlan,
  saved,
  shown = true,
}: {
  workout: Workout;
  /** The plan ProgramWorkout being run — finishing checks it off in its group. */
  programWorkoutId?: string;
  benchmarkId?: string;
  /** All benchmarks this run measures (a multi-part assessment). */
  benchmarkIds?: string[];
  isBenchmark?: boolean;
  fromPlan?: boolean;
  plan: Plan | null;
  units: Profile["units"];
  onPlanChange: (plan: Plan | null) => void;
  onExit: () => void;
  onEditWorkouts?: () => void;
  /** Edit plan, or a new one when there is none. */
  onEditPlan?: () => void;
  /** The unfinished workout to pick up. */
  saved?: Unfinished;
  /** False while another tab covers it. */
  shown?: boolean;
}) {
  const [view, setView] = useState<RunnerView>(() => saved?.stage ?? { screen: "overview" });
  useNoDoubleTap(view.screen);
  const startedAtRef = useRef(saved?.startedAt ?? 0);
  const timedRef = useRef(saved?.timed ?? []);
  const aliveRef = useRef(true);
  useEffect(() => {
    aliveRef.current = true;
    return () => void (aliveRef.current = false);
  }, []);

  const keep = (stage: Stage) =>
    saveUnfinished({
      v: 1,
      run: { workout, programWorkoutId, benchmarkId, benchmarkIds, isBenchmark, fromPlan },
      timed: timedRef.current,
      startedAt: startedAtRef.current,
      stage,
    });
  const discard = () => {
    clearUnfinished(startedAtRef.current);
    onExit();
  };
  useKeepCopy(
    view.screen === "summary" || view.screen === "burn" ? view.screen : null,
    () => {
      if (view.screen === "summary" || view.screen === "burn") keep(view);
    },
    !shown,
  );

  // Persist a finished session and run the adaptive loop via the plan service
  // (benchmark fold-in + group check-off, handed up at once; then the periodic
  // AI adaptation), then hand the new plan back up.
  const saveSession = useCallback(
    async (session: WorkoutSession) => {
      const next = await recordSessionAndAdapt(plan, session, { programWorkoutId, onSaved: onPlanChange });
      onPlanChange(next);
    },
    [plan, onPlanChange, programWorkoutId],
  );

  const tests = benchmarkIds ?? (benchmarkId ? [benchmarkId] : []);
  const begin = () => {
    startedAtRef.current = Date.now();
    timedRef.current = timedTests(plan?.program, tests);
    setView(isCardio(workout) ? { screen: "cardio" } : { screen: "player" });
  };

  if (view.screen === "cardio") {
    return (
      <CardioPlayer
        workout={workout}
        units={units}
        saved={view.track}
        onKeep={(track) => keep({ screen: "cardio", track })}
        onFinish={(cardio) => {
          const session = newCardioSession(workout, cardio, benchmarkId, benchmarkIds);
          setView({ screen: "burn", session: { ...session, id: sessionIdFor(startedAtRef.current) } });
        }}
        onCancel={discard}
      />
    );
  }

  if (view.screen === "player") {
    return (
      <StrengthPlayer
        workout={workout}
        units={units}
        timed={timedRef.current}
        faster={fasterWins(plan?.program)}
        saved={view.player}
        shown={shown}
        onKeep={(player) => keep({ screen: "player", player })}
        onFinish={(byExercise, elapsedSec) =>
          setView({ screen: "summary", byExercise, elapsedSec, endedAt: Date.now() })
        }
        onCancel={discard}
      />
    );
  }

  if (view.screen === "summary") {
    const { byExercise, elapsedSec, endedAt } = view;
    return (
      <WorkoutSummary
        workout={workout}
        byExercise={byExercise}
        units={units}
        faster={fasterWins(plan?.program)}
        benchmarkIds={tests}
        onChange={(sets) => setView({ ...view, byExercise: sets })}
        onContinue={() => {
          const session = newSessionFrom(workout, byExercise, benchmarkId, benchmarkIds, elapsedSec, endedAt);
          setView({ screen: "burn", session: { ...session, id: sessionIdFor(startedAtRef.current) } });
        }}
        onDiscard={discard}
      />
    );
  }

  // Estimate + confirm calories burned, THEN persist (the slow adaptive save
  // runs here, behind the hold-to-finish's busy state) and go to reflection.
  if (view.screen === "burn") {
    const commit = async (session: WorkoutSession) => {
      keep({ screen: "burn", session, saving: true });
      try {
        await saveSession(session);
      } catch (err) {
        keep({ screen: "burn", session }); // still to be saved
        throw err;
      }
      // Left while it was saving: there may be another workout in progress.
      clearUnfinished(startedAtRef.current);
      if (aliveRef.current) setView({ screen: "reflect", session });
    };
    return (
      <BurnEstimate
        session={view.session}
        workout={workout}
        onConfirm={(kcal) => commit({ ...view.session, caloriesBurned: kcal })}
        onSkip={() => commit(view.session)}
      />
    );
  }

  if (view.screen === "reflect") {
    return <CoachReflect session={view.session} onDone={onExit} onPlanChange={onPlanChange} onEditPlan={onEditPlan} />;
  }

  return (
    <WorkoutOverview
      workout={workout}
      units={units}
      isBenchmark={isBenchmark}
      onBack={onExit}
      onStart={begin}
      onEdit={fromPlan ? onEditWorkouts : undefined}
    />
  );
}

// ── Guided strength player: timers, rest, per-set recording ──────────────

/** A countdown that ran out longer ago than this, with the phone asleep, is
 *  not worth a beep on return. */
const BEEP_LATE_MS = 3000;

/** Rests end and countdowns start by themselves: this far in, nobody has. */
const BARELY_BEGUN_MS = 5000;

function StrengthPlayer({
  workout,
  units,
  timed,
  faster,
  saved,
  shown,
  onKeep,
  onFinish,
  onCancel,
}: {
  workout: Workout;
  units: Profile["units"];
  timed: string[];
  /** The exercises whose shortest time is the record. */
  faster: string[];
  saved?: PlayerState;
  shown: boolean;
  onKeep: (player: PlayerState) => void;
  onFinish: (byExercise: ExerciseActual[], elapsedSec: number) => void;
  onCancel: () => void;
}) {
  const [steps] = useState(() => buildSteps(workout, timed));
  const [player, setPlayer] = useState(() =>
    saved ? restorePlayer(saved, steps, Date.now()) : newPlayer(steps, Date.now()),
  );
  const playerRef = useRef(player);
  // Global pause: an overlay that stops timers and offers Resume or a
  // deliberate hold-to-finish (so a stray tap can't end the workout).
  const [paused, setPaused] = useState(false);
  const [asking, setAsking] = useState(false);
  // What would throw away the time on a running stopwatch, while it asks.
  const [losing, setLosing] = useState<"skip" | "reset" | null>(null);
  // A test for speed that Hold to finish cut short: done, or given up?
  const [cutShort, setCutShort] = useState(false);
  // The Pause beside a countdown.
  const [held, setHeld] = useState(false);
  const [sessions, setSessions] = useState<WorkoutSession[]>([]);
  const beep = useBeep();

  // Load prior sessions once, for "last time" + overload suggestions.
  useEffect(() => {
    let alive = true;
    getRepository()
      .then((r) => r.listWorkoutSessions(200))
      .then((s) => alive && setSessions(s))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const finish = (keepTime = true) => {
    const now = Date.now();
    let end = playerRef.current;
    const at = steps[end.index];
    // A timed effort that has run is kept. A rep set waits for its Done, and a
    // countdown that has only just begun by itself is not an effort.
    const began = at?.kind === "work" && (at.stopwatch || stepMs(end, now) >= BARELY_BEGUN_MS);
    if (keepTime && began && !isRepStep(at)) end = doneStep(end, steps, {}, now);
    const by = setsDone(end, steps);
    if (by.length === 0) onCancel();
    else onFinish(by, Math.round(clockMs(end, now) / 1000));
  };
  const put = (next: PlayerState) => {
    playerRef.current = next;
    if (next.index >= steps.length) finish();
    else setPlayer(next);
  };
  const putRef = useRef(put);
  putRef.current = put;

  // Another tab stops everything but a stopwatch: that person is out running.
  const going = !paused && !held && (shown || stopwatchRunning(player, steps));
  useEffect(() => {
    const now = Date.now();
    putRef.current(going ? runPlayer(playerRef.current, now) : pausePlayer(playerRef.current, now));
    if (!going) return;
    const tick = () => {
      const { state, ended } = catchUp(playerRef.current, steps, Date.now());
      if (ended && ended.lateMs <= BEEP_LATE_MS) beep(ended.kind === "rest" ? "high" : "low");
      putRef.current(state);
    };
    const id = window.setInterval(tick, 250);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [going, steps, beep]);
  useWakeLock(going);
  useKeepCopy(`${player.index} ${player.stepAt} ${going}`, () => onKeep(playerRef.current), !going);
  useNoDoubleTap(`${player.index} ${stopwatchRunning(player, steps)} ${held} ${paused} ${asking} ${losing} ${cutShort}`);

  const step = steps[player.index];
  const dur = countdownSec(step);
  const spent = stepMs(player, Date.now()) / 1000;
  const left = dur == null ? null : Math.min(dur, Math.max(0, Math.ceil(dur - spent)));
  useEffect(() => {
    if (going && left != null && left > 0 && left <= 3) beep("tick");
  }, [going, left, beep]);

  if (!step) return null;

  const last = step.kind === "work" ? lastSetFor(sessions, normalizeExerciseKey(step.exerciseName)) : undefined;
  const entry: SetEntry =
    step.kind === "work"
      ? {
          reps: step.reps ?? last?.reps ?? undefined,
          weightKg: step.weightKg ?? last?.weightKg ?? undefined,
          ...player.entry,
        }
      : {};
  const done = () => {
    setHeld(false);
    put(doneStep(player, steps, entry, Date.now()));
  };
  const skip = () => {
    setHeld(false);
    put(skipStep(player, steps, Date.now()));
  };

  const isLast = player.index === steps.length - 1;
  const totalWork = steps.filter((s) => s.kind === "work").length;
  const workDone = steps.slice(0, player.index + 1).filter((s) => s.kind === "work").length;
  const ringPct = dur ? Math.min(100, (spent / dur) * 100) : 100;
  const watch = step.kind === "work" && step.stopwatch;
  const watching = stopwatchRunning(player, steps);
  const isFaster = step.kind === "work" && faster.includes(normalizeExerciseKey(step.exerciseName));

  const frameTone = step.kind === "rest" ? "rest" : isRepStep(step) ? "reps" : "timed";
  const pauseButton = (
    <button className="btn" onClick={() => setHeld((h) => !h)}>
      {held ? "Resume" : "Pause"}
    </button>
  );
  const skipButton = (
    <button className="btn" onClick={() => (watching ? setLosing("skip") : skip())}>
      Skip
    </button>
  );
  const doneButton = (label: string) => (
    <button className="btn primary" onClick={done}>
      {isLast ? "Finish" : label}
    </button>
  );
  const setsToLose = whatIsDone({ screen: "player", player }, units) ?? (watching ? STOPWATCH : null);

  return (
    <div className={`player ${step.kind} ${frameTone}`}>
      <div className="player-top">
        <button className="link-btn back-link" onClick={() => setPaused(true)}>
          <ChevronLeft size={16} /> Pause
        </button>
        <span className="player-progress">
          Set {Math.min(workDone, totalWork)} / {totalWork}
        </span>
      </div>

      {paused && !asking && !cutShort && (
        <PauseCard onResume={() => setPaused(false)}>
          {isRepStep(step) && Object.keys(player.entry).length > 0 && (
            <p className="muted small">The set you are on is saved when you tap Done set, not by finishing here.</p>
          )}
          <HoldButton label="Hold to finish" className="btn block" onComplete={() => (watching && isFaster ? setCutShort(true) : finish())} />
          <button className="link-btn danger-text" onClick={() => (setsToLose ? setAsking(true) : onCancel())}>
            Discard workout
          </button>
        </PauseCard>
      )}
      {asking && (
        <AskFirst
          title="Discard this workout?"
          body={`${setsToLose} will not be saved.`}
          keep="Keep it"
          lose="Discard workout"
          onKeep={() => setAsking(false)}
          onLose={onCancel}
        />
      )}
      {cutShort && step.kind === "work" && (
        <AskFirst
          title={`Save ${fmtClock(Math.floor(spent))} for ${step.exerciseName}?`}
          body="Save it only if you did all of it. The rest of your workout is kept either way."
          keep="Save it"
          lose="Leave it out"
          onKeep={() => finish()}
          onLose={() => finish(false)}
          onCancel={() => setCutShort(false)}
        />
      )}
      {losing && (
        <AskFirst
          title={losing === "skip" ? "Skip this one?" : "Reset the stopwatch?"}
          body={`${fmtClock(Math.floor(spent))} on the stopwatch will not be saved.`}
          keep="Keep going"
          lose={losing === "skip" ? "Skip it" : "Reset"}
          onKeep={() => setLosing(null)}
          onLose={() => {
            setLosing(null);
            if (losing === "skip") skip();
            else put(resetStopwatch(playerRef.current));
          }}
        />
      )}

      {step.kind === "work" ? (
        <div className="player-body">
          <div className="player-phase">EXERCISE</div>
          <h2 className="player-exercise">{step.exerciseName}</h2>
          <div className="player-setline">
            Set {step.setIndex + 1} of {step.setCount}
          </div>

          {isRepStep(step) ? (
            <SetRecorder
              key={player.index}
              units={units}
              prescribed={{ reps: step.reps, weightKg: step.weightKg, durationSec: step.durationSec }}
              last={last}
              value={entry}
              onChange={(next) => put({ ...playerRef.current, entry: next })}
            />
          ) : (
            <ProgressRing pct={ringPct} tone="accent">
              <div className="timer big">{fmtClock(left ?? Math.floor(spent))}</div>
            </ProgressRing>
          )}
          {watch && !watching && (
            <p className="muted small">Start the stopwatch as you begin, and stop it when you finish.</p>
          )}

          {step.notes && <div className="player-notes">{step.notes}</div>}
          <ExplainerDropdown name={step.exerciseName} />
        </div>
      ) : (
        <div className="player-body">
          <div className="player-phase">REST</div>
          <ProgressRing pct={ringPct} tone="rest">
            <div className="timer big rest">{fmtClock(left ?? step.durationSec)}</div>
          </ProgressRing>
          <div className="player-next">Next: {step.nextExerciseName}</div>
        </div>
      )}

      <div className="player-controls">
        {step.kind === "rest" ? (
          <>
            {pauseButton}
            {skipButton}
          </>
        ) : isRepStep(step) ? (
          <>
            {skipButton}
            {doneButton("Done set")}
          </>
        ) : !watch ? (
          <>
            {pauseButton}
            {skipButton}
            {doneButton("Done")}
          </>
        ) : !watching ? (
          <>
            {skipButton}
            <button className="btn primary" onClick={() => put(startStopwatch(player, Date.now()))}>
              Start
            </button>
          </>
        ) : (
          <>
            <button className="btn" onClick={() => setLosing("reset")}>
              Reset
            </button>
            {skipButton}
            {doneButton("Done")}
          </>
        )}
      </div>
    </div>
  );
}

/** WebAudio cue generator — short beeps for ticks + phase transitions. No
 *  asset files; tones are synthesized so the bundle stays tiny. */
function useBeep() {
  const ctxRef = useRef<AudioContext | null>(null);
  return useCallback((kind: "tick" | "low" | "high") => {
    try {
      const Ctor = window.AudioContext ?? (window as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return;
      const ctx = (ctxRef.current ??= new Ctor());
      // A phone that slept suspends it.
      if (ctx.state !== "running") void ctx.resume();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = kind === "high" ? 880 : kind === "low" ? 440 : 660;
      gain.gain.value = 0.0008;
      osc.connect(gain).connect(ctx.destination);
      const now = ctx.currentTime;
      gain.gain.exponentialRampToValueAtTime(0.15, now + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0008, now + (kind === "tick" ? 0.08 : 0.2));
      osc.start(now);
      osc.stop(now + (kind === "tick" ? 0.09 : 0.22));
    } catch {
      /* audio is best-effort */
    }
  }, []);
}

/** Over the player while it is paused. Escape goes back to the workout. */
function PauseCard({ onResume, children }: { onResume: () => void; children: ReactNode }) {
  const { dialog } = useDialog("Workout paused", onResume);
  return (
    <div className="pause-overlay" {...dialog}>
      <div className="pause-card">
        <h2>Paused</h2>
        <button className="btn primary block" onClick={onResume}>
          Resume
        </button>
        {children}
      </div>
    </div>
  );
}
