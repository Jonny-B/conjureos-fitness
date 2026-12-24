import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Goals, MealType, Plan, Profile, SafetyIntake } from "./types";
import { DEFAULT_GOALS } from "./types";
import { onStoreArrived } from "./data/mockRepository";
import { getRepository } from "./data/repository";
import { tellPlanGone } from "./data/saveFailure";
import { registerActions } from "./bridge/actions";
import { onAgreementRequest } from "./bridge/agreement";
import { HealthConsentGate } from "./components/HealthConsentGate";
import { ChatConsentSheet } from "./components/ChatConsentSheet";
import {
  agreementBefore,
  healthAgreementOnFile,
  healthConsentGranted,
  loadHealthConsent,
  recordHealthConsent,
  withdrawHealthConsent,
  type WithdrawalSaved,
} from "./features/healthConsent";
import { chatAgreedOnFile, recordChatAgreement, refuseChatAgreement } from "./features/chatConsent";
import { CHAT_AGREEMENT_NOT_SAVED } from "./features/chatConsentCopy";
import { todayISO } from "./features/diary";
import {
  archivePlan,
  calibrateIfDue,
  commitNewPlan,
  latestPlan,
  loadPlan,
  modifyPlanInPlace,
  targetsToGoals,
  type CommitContext,
  type PlanEdit,
  type WizardBody,
} from "./features/plan/planService";
import { DiaryScreen } from "./screens/DiaryScreen";
import { MealDetailScreen } from "./screens/MealDetailScreen";
import { WizardScreen } from "./screens/WizardScreen";
import { PlanBanner } from "./components/PlanBanner";
import { workoutSurfaceHidden } from "./features/safety/intakeGate";
import { injuryFlags } from "./features/workouts";
import { DayCheckinBanner, DayCheckinSheet, isEvening } from "./components/DayCheckin";
import { recordPlanStarted } from "./features/coach/memory";
import { AddFoodScreen, type AddMode } from "./screens/AddFoodScreen";
import { PlanScreen } from "./screens/PlanScreen";
import { JournalScreen } from "./screens/JournalScreen";
import { WorkoutsScreen } from "./screens/WorkoutsScreen";
import { COACH_AND_WORKOUTS_ENABLED, NUTRITION_ENABLED } from "./features/flags";
import { HomeScreen } from "./screens/HomeScreen";
import { CoachScreen } from "./screens/CoachScreen";
import { SettingsSheet, type SettingsView } from "./screens/SettingsSheet";
import { AppHeader } from "./components/AppHeader";
import { SaveFailedNotice } from "./components/SaveFailedNotice";
import {
  AddIcon,
  CalendarIcon,
  CoachIcon,
  DiaryIcon,
  HomeIcon,
  TrendsIcon,
  WorkoutsIcon,
} from "./components/icons";
import { MEAL_LABELS } from "./types";
import type { ComponentType } from "react";
import { AskFirst } from "./components/AskFirst";
import { UnfinishedCard } from "./components/UnfinishedCard";
import {
  UNFINISHED_KEY,
  clearUnfinished,
  isLive,
  readUnfinished,
  sessionIdFor,
  wouldBeLost,
  type Unfinished,
  type WorkoutRun,
} from "./features/unfinished";
import { WorkoutRunner } from "./screens/WorkoutRunner";
import { useToday } from "./hooks/useToday";

type Tab = "home" | "diary" | "meal" | "add" | "plan" | "journal" | "workouts" | "coach";

/** Where the app opens, and where it returns after building a plan. With food
 *  tracking off (features/flags) the Diary is unreachable, so Home it is. */
const START_TAB: Tab = NUTRITION_ENABLED ? "diary" : "home";

/** Sensible default meal when opening Add from the tab bar (no meal context) —
 *  by time of day. The user can still switch it in the Add screen. */
function mealForNow(): MealType {
  const h = new Date().getHours();
  if (h < 11) return "breakfast";
  if (h < 15) return "lunch";
  if (h < 21) return "dinner";
  return "snacks";
}

/**
 * Root component and the app's single source of navigation + shared state.
 *
 * Owns the active tab, the selected date, and the cached profile/goals/plan
 * that most screens read, passing them down rather than letting screens hit the
 * repository independently. A `nonce` counter is bumped after any write so
 * mounted children re-read; that's the app-wide invalidation signal.
 */
export function App() {
  const [tab, setTab] = useState<Tab>(START_TAB);
  const today = useToday();
  const [date, setDate] = useState<string>(today);
  const [goals, setGoals] = useState<Goals>(DEFAULT_GOALS);
  const [profile, setProfile] = useState<Profile | null>(null);
  // v2: the active plan. null → show the "build your plan" banner (no longer a
  // full-screen gate; the app is usable for logging without a plan).
  const [plan, setPlan] = useState<Plan | null>(null);
  const [ready, setReady] = useState(false);
  // Consent to collect health data (features/healthConsent.ts). Until it is
  // "yes", only the consent screen renders, and every cross-app action
  // refuses with ConjureOS's needs-consent answer (bridge/actions.ts).
  const [consent, setConsent] = useState<"unknown" | "yes" | "no">("unknown");
  // What a withdrawal in this session saved. When not everything, the
  // consent screen says so (in Chat's own words when only its file was not
  // cleared) and offers a retry.
  const [withdrawal, setWithdrawal] = useState<WithdrawalSaved>("saved");
  // The Chat sheet (features/chatConsent.ts) is up: opened because ConjureOS
  // Chat asked (`asked`) or from Settings. `try` remounts it after an Allow
  // that could not be saved.
  const [chatAsk, setChatAsk] = useState<{ try: number; notSaved: boolean; asked: boolean } | null>(null);
  // Chat asked while the agreement to keep health data was not in place: that
  // agreement comes first, and the Chat sheet follows once it is given.
  const chatAfterKeep = useRef(false);
  // Settings sheet: closed, or open on a specific sub-view (main / program editor).
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsView, setSettingsView] = useState<SettingsView>("main");
  // Plan wizard as a dismissible dialog, plus a per-session dismiss for its
  // banner (resets on reload = shows again while there's still no plan).
  const [planWizardOpen, setPlanWizardOpen] = useState(false);
  // Read by the Chat agreement request, which has no room for its sheet while
  // the full-screen wizard is up (ConjureOS #1230 review).
  const planWizardOpenRef = useRef(false);
  planWizardOpenRef.current = planWizardOpen;
  // The plan currently being edited (edit mode) vs null = create-a-new-plan.
  // Both open the same full-screen WizardScreen.
  const [planEditor, setPlanEditor] = useState<Plan | null>(null);
  /** The safety answers stored when a new plan was started. */
  const [storedAnswers, setStoredAnswers] = useState<SafetyIntake | null>(null);
  /** Edit plan opens on the safety answers instead of its first step. */
  const [atAnswers, setAtAnswers] = useState(false);
  const [planBannerDismissed, setPlanBannerDismissed] = useState(false);
  // The meal the Add flow should default to when opened from a meal's "+".
  const [addMeal, setAddMeal] = useState<MealType>("breakfast");
  // Which input the Add screen opens on (Scan when launched from a meal's Scan CTA).
  const [addMode, setAddMode] = useState<AddMode>("search");
  // Where the Add screen returns on log/cancel: back to the meal it came from,
  // or the diary. Keeps "add another to lunch" flowing without a detour.
  const [addReturn, setAddReturn] = useState<Tab>("diary");
  // The meal shown by the meal-detail screen.
  const [activeMeal, setActiveMeal] = useState<MealType>("breakfast");
  // A question submitted from the Plan tab's coach launcher — handed to the
  // Coach chat so it opens already-answering. Cleared when consumed.
  const [coachInitialPrompt, setCoachInitialPrompt] = useState<string | null>(null);
  // Bumped after any write so the Diary reloads from the repository.
  const [nonce, setNonce] = useState(0);
  // End-of-day coach check-in (banner only): whether today is already checked
  // in, a per-session dismiss, and the sheet's open state.
  const [checkinDone, setCheckinDone] = useState(true);
  const [checkinDismissed, setCheckinDismissed] = useState(false);
  const [checkinOpen, setCheckinOpen] = useState(false);

  // Past midnight: whoever was looking at today still is.
  const shownToday = useRef(today);
  useEffect(() => {
    const was = shownToday.current;
    if (today === was) return;
    shownToday.current = today;
    setDate((d) => (d === was ? today : d));
    setNonce((n) => n + 1);
  }, [today]);

  // The workout in the runner, which stays mounted behind the other tabs, and
  // whether it is on screen.
  const [run, setRun] = useState<{ id: number; run: WorkoutRun; saved?: Unfinished } | null>(null);
  const [runnerOpen, setRunnerOpen] = useState(false);
  // The workout in progress while it is not on screen: left with a tab tap, or
  // from before the app was closed. Offered as Resume or Discard.
  const [unfinished, setUnfinished] = useState<Unfinished | null>(null);
  // Asking before an unfinished workout is thrown away, for `next` or for good.
  const [discarding, setDiscarding] = useState<{ next?: WorkoutRun } | null>(null);

  const closeRun = useCallback(() => {
    setRun(null);
    setRunnerOpen(false);
    setUnfinished(null);
    setDiscarding(null);
    setNonce((n) => n + 1);
  }, []);

  /** Another tab, or the plan wizard, takes the screen: a workout in progress
   *  waits behind it, one not started (or already saved) closes. */
  const leaveRunner = useCallback(() => {
    if (!runnerOpen) return;
    const left = readUnfinished();
    if (left && !(left.stage.screen === "burn" && left.stage.saving)) {
      setUnfinished(left);
      setRunnerOpen(false);
    } else closeRun();
  }, [runnerOpen, closeRun]);

  const goTo = useCallback(
    (next: Tab) => {
      leaveRunner();
      setTab(next);
    },
    [leaveRunner],
  );

  const startRun = (next: WorkoutRun, saved?: Unfinished) => {
    setRun({ id: (run?.id ?? 0) + 1, run: next, saved });
    setRunnerOpen(true);
    setUnfinished(null);
    setDiscarding(null);
  };

  /** The waiting workout as it stands now, null when it is over: another tab can
   *  have finished it or thrown it away. One this tab has itself stays its own. */
  const waitingLive = run != null && unfinished != null && isLive(unfinished);
  const waiting = (): Unfinished | null => {
    const left = readUnfinished();
    if (left?.startedAt === unfinished?.startedAt) return left;
    return run && (left || waitingLive) ? unfinished : null;
  };
  const takeStored = () => {
    closeRun();
    setUnfinished(readUnfinished());
  };

  // Another tab went on with it, or ended it.
  useEffect(() => {
    if (!unfinished || waitingLive) return;
    const onStorage = (e: StorageEvent) => {
      if (e.key !== UNFINISHED_KEY && e.key !== null) return;
      const left = readUnfinished();
      if (!run || !left || left.startedAt === unfinished.startedAt) takeStored();
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  });

  const resumeRun = () => {
    if (!unfinished) return;
    const left = waiting();
    if (!left) return takeStored();
    setTab(unfinished.run.fromPlan ? "plan" : "workouts");
    if (!run) return startRun(left.run, left);
    setRunnerOpen(true);
    setUnfinished(null);
    setDiscarding(null);
  };

  const discardRun = (next?: WorkoutRun) => {
    clearUnfinished(unfinished?.startedAt);
    closeRun();
    if (next) startRun(next);
  };

  const units = profile?.units ?? "metric";
  // What discarding the unfinished workout would lose, in words.
  const wouldLose = unfinished && wouldBeLost(unfinished, units);

  const askDiscard = (next?: WorkoutRun) => {
    const left = waiting();
    if (!left && (!next || readUnfinished())) return takeStored();
    if (!left || !wouldBeLost(left, units)) return discardRun(next);
    setUnfinished(left);
    setDiscarding({ next });
  };

  const openWorkout = (next: WorkoutRun) => (unfinished ? askDiscard(next) : startRun(next));

  /**
   * Re-read everything a reset, or another device, can have changed. Bumping
   * `nonce` alone only makes mounted screens refetch THEIR data — the plan lives
   * in App state, so clearing it left the Plan tab rendering a plan that no
   * longer existed.
   */
  const onDataCleared = useCallback(async () => {
    const repo = await getRepository();
    const [g, p, existingPlan] = await Promise.all([repo.getGoals(), repo.getProfile(), loadPlan()]);
    setGoals(g);
    setProfile(p);
    setPlan(existingPlan);
    setNonce((n) => n + 1);
  }, []);

  const onCleared = () => {
    // Clearing the workout history takes the one in progress with it.
    if (!readUnfinished()) closeRun();
    void onDataCleared();
  };

  // What another device or tab saved, taken in while this one is open.
  useEffect(() => onStoreArrived(() => void onDataCleared()), [onDataCleared]);

  useEffect(() => {
    let alive = true;
    void loadHealthConsent().then((ok) => {
      if (alive) setConsent(ok ? "yes" : "no");
    });
    return () => {
      alive = false;
    };
  }, []);

  const openChatAsk = useCallback((asked: boolean) => {
    setChatAsk((cur) => cur ?? { try: 0, notSaved: false, asked });
  }, []);

  // ConjureOS Chat asks the app to show its agreement when it needs one
  // (#1230). What Chat needs is its own yes or no (features/chatConsent.ts,
  // PM decision 2026-11-06), and it cannot stand without the agreement to
  // keep health data, so that one comes first. Both are read from their files:
  // the session's own "yes" can be stale (a withdrawal on another device, or
  // an agreement here that did not save).
  //
  //   - No agreement to keep health data: its screen is up, which is what is
  //     shown, and the Chat sheet follows once the person agrees there.
  //     Agreeing there never agrees Chat.
  //   - That agreement, and not Chat's: the Chat sheet.
  //   - Both: nothing to show.
  //
  // A boolean, which is what the shells' shims read.
  useEffect(
    () =>
      onAgreementRequest(async () => {
        // The wizard covers the app and draws no Chat sheet: answer that nothing
        // was shown, so ConjureOS says where to agree instead of waiting on it.
        if (planWizardOpenRef.current) return false;
        const collecting = await loadHealthConsent();
        setConsent(collecting ? "yes" : "no");
        if (!collecting) {
          chatAfterKeep.current = true;
          return true;
        }
        if ((await chatAgreedOnFile()) !== undefined) return false;
        openChatAsk(true);
        return true;
      }),
    [openChatAsk],
  );

  // Registered at startup, consent or not (ConjureOS #1156). Each action checks
  // the agreement itself and refuses without one, so nothing is read or kept
  // before the person agrees. An app that registered nothing until then left
  // ConjureOS waiting out its timeout and saying the app "did not register the
  // action", where the refusal lets Chat say what is needed and offer to open
  // the app. The fitness actions always; the food ones only while food
  // tracking is on (registerActions decides, to match package.json).
  useEffect(() => {
    registerActions().catch(() => {
      /* cross-app integration is non-fatal */
    });
  }, []);

  useEffect(() => {
    let alive = true;
    (async () => {
      const repo = await getRepository();
      const [g, p, existingPlan] = await Promise.all([repo.getGoals(), repo.getProfile(), loadPlan()]);
      if (!alive) return;
      setGoals(g);
      setProfile(p);
      setPlan(existingPlan);
      // One whose save got through before the app closed is not unfinished.
      const left = readUnfinished();
      const session = left && sessionIdFor(left.startedAt);
      const done = session && (await repo.listWorkoutSessions(50).catch(() => [])).some((s) => s.id === session);
      if (!alive) return;
      if (done) clearUnfinished();
      else setUnfinished(left);
      setReady(true);
    })();
    return () => {
      alive = false;
    };
  }, []);

  // The app was closed before the workouts were sized to a first benchmark result.
  useEffect(() => {
    if (consent !== "yes" || !ready || !plan?.program?.calibrationDue) return;
    void calibrateIfDue(plan).then((next) => setPlan((cur) => (cur?.id === plan.id ? next : cur)));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per open
  }, [consent, ready]);

  // Whether today's coach check-in exists (drives the evening banner).
  useEffect(() => {
    let alive = true;
    (async () => {
      const repo = await getRepository();
      const log = await repo.getDayLog(todayISO()).catch(() => null);
      if (alive) setCheckinDone(Boolean(log?.checkin));
    })();
    return () => {
      alive = false;
    };
  }, [nonce]);

  // The diary's rings read from the plan's targets when it tracks food, falling
  // back to the separately-stored goals otherwise.
  const effectiveGoals = useMemo(() => targetsToGoals(plan, goals), [plan, goals]);

  const openAdd = useCallback(
    (meal: MealType, mode: AddMode = "search", returnTo: Tab = "diary") => {
      setAddMeal(meal);
      setAddMode(mode);
      setAddReturn(returnTo);
      goTo("add");
    },
    [goTo],
  );

  const openMeal = useCallback((meal: MealType) => {
    setActiveMeal(meal);
    setTab("meal");
  }, []);

  // Open the Coach chat from the Plan launcher, optionally auto-submitting a
  // starter question. Back from the chat returns to Plan.
  const openCoach = useCallback((question?: string) => {
    setCoachInitialPrompt(question ?? null);
    goTo("coach");
  }, [goTo]);

  const openSettings = useCallback((view: SettingsView = "main") => {
    setSettingsView(view);
    setSettingsOpen(true);
  }, []);

  const onLogged = useCallback(() => {
    setNonce((n) => n + 1);
    setTab(addReturn);
  }, [addReturn]);

  const onSaveGoals = useCallback((g: Goals, p: Profile | null) => {
    setGoals(g);
    if (p) setProfile(p);
  }, []);

  const onWizardComplete = useCallback(
    async (created: Plan, body: WizardBody, seen: CommitContext["seen"]) => {
      // Rebuilding over an existing plan: archive the outgoing one first so
      // history/insight survives (diary/weight/workout history is separate and
      // untouched).
      const outgoing = await latestPlan();
      if (outgoing) await archivePlan(outgoing);
      const res = await commitNewPlan(created, { body, currentProfile: profile, currentGoals: goals, seen });
      // Coach continuity: the plan swap is a new episode on an unbroken
      // history — record it so the coach references the archive, not confusion.
      // Never throws: a failed write is reported to the user inside remember().
      void recordPlanStarted(res.plan, outgoing);
      setPlan(res.plan);
      setProfile(res.profile);
      setGoals(res.goals);
      setPlanWizardOpen(false);
      setPlanEditor(null);
      setPlanBannerDismissed(false);
      setNonce((n) => n + 1);
      setTab(START_TAB);
    },
    [profile, goals],
  );

  // Edit-mode, non-forking change: modify the current plan in place (keep id,
  // program, group progress) and recompute the calorie target. No archive, no
  // recordPlanStarted — this is the same plan, not a new episode.
  const onModifyPlan = useCallback(
    async (body: WizardBody, patch: PlanEdit, seen: CommitContext["seen"]) => {
      if (!planEditor) return;
      const stored = await latestPlan();
      if (stored?.id === planEditor.id) {
        const res = await modifyPlanInPlace(stored, body, patch, {
          currentProfile: profile,
          currentGoals: goals,
          seen,
        });
        if (res.profile) setProfile(res.profile);
        setGoals(res.goals);
      }
      // Another device may have ended or replaced it, and a save brings that in.
      const now = await loadPlan();
      setPlan(now);
      if (now?.id !== planEditor.id) tellPlanGone(now);
      setPlanWizardOpen(false);
      setPlanEditor(null);
      setNonce((n) => n + 1);
      setTab("plan");
    },
    [planEditor, profile, goals],
  );

  /** Open the wizard to build a brand-new plan (no plan to edit). One from another
   *  device can have arrived by now: its safety answers are the person's. */
  const startNewPlan = useCallback(async () => {
    leaveRunner();
    setSettingsOpen(false);
    setPlanEditor(null);
    setStoredAnswers((await latestPlan().catch(() => null))?.safety ?? null);
    setPlanWizardOpen(true);
  }, [leaveRunner]);

  /** Open the wizard in edit mode, prefilled from the plan. */
  const editPlan = useCallback(() => {
    if (!plan) return;
    leaveRunner();
    setSettingsOpen(false);
    setAtAnswers(false);
    setPlanEditor(plan);
    setPlanWizardOpen(true);
  }, [leaveRunner, plan]);

  /** From something they told the coach: to the safety answers of the plan, or of
   *  a new one. What was asked or answered there is not sent again on the way back. */
  const openPlanAnswers = useCallback(() => {
    setCheckinOpen(false);
    setCoachInitialPrompt(null);
    if (plan) editPlan();
    else void startNewPlan();
    setAtAnswers(true);
  }, [plan, editPlan, startNewPlan]);

  /**
   * Save a withdrawal: clear the stored agreement, and say on the agreement
   * screen when that failed. Collection stops for the session either way, but
   * the next session reads the file, so a failure kept quiet would let a
   * reload switch collection back on (ConjureOS #1156 review). Calling it
   * again is the retry.
   */
  const saveWithdrawal = useCallback(async () => {
    const saved = await withdrawHealthConsent();
    // Agreeing again meanwhile overrules the withdrawal: nothing left to say.
    if (!healthConsentGranted()) setWithdrawal(saved);
  }, []);

  /**
   * Withdraw consent to collect health data. The app goes to the agreement
   * screen at once, before and whatever the save does, so nothing that
   * collects (a GPS cardio session, its wake lock) stays mounted behind
   * Settings.
   */
  const withdrawCollection = useCallback(() => {
    setSettingsOpen(false);
    // Chat goes with it (withdrawHealthConsent withdraws Chat's agreement).
    setChatAsk(null);
    chatAfterKeep.current = false;
    clearUnfinished();
    closeRun();
    setConsent("no");
    setWithdrawal("saved");
    void saveWithdrawal();
  }, [saveWithdrawal, closeRun]);

  // The plan wizard, opened from the banner, owns the screen while active but is
  // fully dismissible (no longer a mandatory first-run gate).
  if (consent === "unknown") return null;
  if (consent === "no") {
    return (
      <HealthConsentGate
        before={agreementBefore()}
        withdrawal={withdrawal}
        onRetryWithdrawal={saveWithdrawal}
        onDataCleared={onCleared}
        onAgree={() => {
          setWithdrawal("saved");
          const chatAsked = chatAfterKeep.current;
          chatAfterKeep.current = false;
          void recordHealthConsent().then(async () => {
            // Chat asked first: its own question follows, unanswered. This
            // agreement never answers it.
            if (chatAsked && (await chatAgreedOnFile()) === undefined) openChatAsk(true);
          });
          setConsent("yes");
        }}
      />
    );
  }

  // Keyed, so that it is the same one under the wizard and under the tabs.
  const runner = run && (
    <main key="runner" className="screen" hidden={!runnerOpen}>
      <WorkoutRunner
        key={run.id}
        {...run.run}
        saved={run.saved}
        shown={runnerOpen}
        plan={plan}
        units={units}
        onPlanChange={setPlan}
        onExit={closeRun}
        onEditWorkouts={() => openSettings("program")}
        onEditPlan={openPlanAnswers}
      />
    </main>
  );

  if (ready && planWizardOpen) {
    return (
      <div className="app">
        {runner}
        <SaveFailedNotice />
        <main className="screen">
          <WizardScreen
            onComplete={onWizardComplete}
            onModify={onModifyPlan}
            editPlan={planEditor}
            answers={storedAnswers}
            atAnswers={atAnswers}
            onClose={() => {
              setPlanWizardOpen(false);
              setPlanEditor(null);
            }}
            units={profile?.units ?? "metric"}
            profile={profile}
          />
        </main>
      </div>
    );
  }

  const loggingOnly = plan != null && workoutSurfaceHidden(plan);

  const planBanner =
    ready && !plan && !planBannerDismissed ? (
      <PlanBanner onOpen={() => setPlanWizardOpen(true)} onDismiss={() => setPlanBannerDismissed(true)} />
    ) : null;

  // Evening-only, banner-only (no notifications by design): nudge a coach
  // check-in until today has one. Paused with the coach.
  const checkinBanner =
    COACH_AND_WORKOUTS_ENABLED && ready && !checkinDone && !checkinDismissed && isEvening() ? (
      <DayCheckinBanner onOpen={() => setCheckinOpen(true)} onDismiss={() => setCheckinDismissed(true)} />
    ) : null;

  const banners =
    planBanner || checkinBanner ? (
      <>
        {planBanner}
        {checkinBanner}
      </>
    ) : null;

  const homeScreen = (
    <HomeScreen
      plan={plan}
      units={profile?.units ?? "metric"}
      nonce={nonce}
      banner={banners}
      onOpenWorkouts={() => setTab("workouts")}
      onOpenPlan={() => setTab("plan")}
      onAskCoach={openCoach}
    />
  );

  const diaryScreen = (
    <DiaryScreen
      date={date}
      goals={effectiveGoals}
      onMutated={() => setNonce((n) => n + 1)}
      banner={banners}
      nonce={nonce}
      plan={plan}
      profile={profile}
      onChangeDate={setDate}
      onOpenMeal={openMeal}
      onOpenPlan={() => setTab("plan")}
      onOpenWorkouts={() => setTab("workouts")}
    />
  );

  // Context-aware header: title + optional back per current surface.
  const header: { title: string; onBack?: () => void } =
    tab === "meal"
      ? { title: MEAL_LABELS[activeMeal], onBack: () => setTab("diary") }
      : tab === "add"
        ? {
            title: addMode === "scan" ? "Scan Barcode" : addMode === "ai" ? "AI" : "Search",
            onBack: () => setTab(addReturn),
          }
        : tab === "plan"
          ? { title: "Plan" }
          : tab === "journal"
            ? { title: "Journal" }
          : tab === "workouts"
            ? COACH_AND_WORKOUTS_ENABLED
              ? { title: "Workouts" }
              : { title: "Exercise", onBack: () => setTab("diary") }
            : tab === "coach"
              ? NUTRITION_ENABLED
                ? { title: "Coach", onBack: () => setTab("plan") }
                : { title: "Coach" }
              : { title: "Conjure Fitness" };

  return (
    <div className="app">
      <AppHeader title={header.title} onBack={header.onBack} onSettings={() => openSettings("main")} />
      <SaveFailedNotice />

      {runner}
      <main className="screen" hidden={runnerOpen}>
        {!runnerOpen && unfinished && (tab === "home" || tab === "plan" || tab === "workouts") && (
          <UnfinishedCard
            unfinished={unfinished}
            live={run != null && isLive(unfinished)}
            onHold={loggingOnly || injuryFlags(unfinished.run.workout, plan?.safety?.injuries ?? []).length > 0}
            units={units}
            onResume={resumeRun}
            onDiscard={() => askDiscard()}
          />
        )}
        {runnerOpen ? null : !ready ? (
          <div className="center-fill">
            <div className="spinner" />
          </div>
        ) : tab === "home" ? (
          homeScreen
        ) : tab === "diary" && NUTRITION_ENABLED ? (
          diaryScreen
        ) : tab === "meal" ? (
          <MealDetailScreen
            date={date}
            meal={activeMeal}
            goals={effectiveGoals}
            nonce={nonce}
            onScan={() => openAdd(activeMeal, "scan", "meal")}
            onSearch={() => openAdd(activeMeal, "search", "meal")}
            onAi={() => openAdd(activeMeal, "ai", "meal")}
            onMutated={() => setNonce((n) => n + 1)}
            units={profile?.units ?? "metric"}
          />
        ) : tab === "add" ? (
          <AddFoodScreen
            date={date}
            defaultMeal={addMeal}
            defaultMode={addMode}
            onLogged={onLogged}
            onCancel={() => setTab(addReturn)}
            onModeChange={setAddMode}
            units={profile?.units ?? "metric"}
          />
        ) : tab === "journal" ? (
          <JournalScreen units={profile?.units ?? "metric"} nonce={nonce} />
        ) : tab === "plan" ? (
          <PlanScreen
            nonce={nonce}
            profile={profile}
            plan={plan}
            goals={effectiveGoals}
            units={profile?.units ?? "metric"}
            onPlanChange={setPlan}
            onRun={openWorkout}
            onAskCoach={openCoach}
            onEditPlan={editPlan}
            onChangeAnswers={openPlanAnswers}
            onEditWorkouts={() => openSettings("program")}
            onStartPlan={startNewPlan}
          />
        ) : tab === "workouts" && !loggingOnly ? (
          <WorkoutsScreen
            exerciseOnly={!COACH_AND_WORKOUTS_ENABLED}
            plan={plan}
            onRun={openWorkout}
            date={date}
            nonce={nonce}
            onMutated={() => setNonce((n) => n + 1)}
          />
        ) : tab === "coach" && COACH_AND_WORKOUTS_ENABLED ? (
          <CoachScreen plan={plan} onPlanChange={setPlan} onEditPlan={openPlanAnswers} initialPrompt={coachInitialPrompt} />
        ) : NUTRITION_ENABLED ? (
          diaryScreen
        ) : (
          homeScreen
        )}
      </main>
      {discarding && unfinished && (
        <AskFirst
          title={discarding.next ? `${unfinished.run.workout.name} is not finished` : "Discard this workout?"}
          body={
            discarding.next
              ? `Starting ${discarding.next.workout.name} discards it: ${wouldLose} will not be saved.`
              : `${wouldLose} will not be saved.`
          }
          keep={discarding.next ? `Resume ${unfinished.run.workout.name}` : "Keep it"}
          lose={discarding.next ? "Discard it and start" : "Discard workout"}
          onKeep={discarding.next ? resumeRun : () => setDiscarding(null)}
          onLose={() => discardRun(discarding.next)}
          onCancel={discarding.next && (() => setDiscarding(null))}
        />
      )}

      <nav className="tabbar">
        {/* Desktop only (hidden below the rail breakpoint): with the tab bar
            turned into a left rail, the rail is where the app's identity
            belongs — otherwise the nav starts flush against the header. */}
        <div className="rail-brand" aria-hidden>
          <span className="brand-mark">
            <WorkoutsIcon />
          </span>
          <span className="rail-brand-name">Conjure Fitness</span>
        </div>
        {NUTRITION_ENABLED ? (
          <>
            <TabButton label="Diary" Icon={DiaryIcon} active={tab === "diary" || tab === "meal"} onClick={() => goTo("diary")} />
            <TabButton label="Add" Icon={AddIcon} active={tab === "add"} onClick={() => openAdd(mealForNow())} />
            <TabButton label="Plan" Icon={TrendsIcon} active={tab === "plan" || tab === "coach"} onClick={() => goTo("plan")} />
            <TabButton label="Journal" Icon={CalendarIcon} active={tab === "journal"} onClick={() => goTo("journal")} />
          </>
        ) : (
          <>
            <TabButton label="Home" Icon={HomeIcon} active={tab === "home"} onClick={() => goTo("home")} />
            <TabButton label="Plan" Icon={TrendsIcon} active={tab === "plan"} onClick={() => goTo("plan")} />
            <TabButton label="Coach" Icon={CoachIcon} active={tab === "coach"} onClick={() => openCoach()} />
          </>
        )}
        {!loggingOnly && COACH_AND_WORKOUTS_ENABLED && (
          <TabButton label="Workouts" Icon={WorkoutsIcon} active={tab === "workouts"} onClick={() => goTo("workouts")} />
        )}
      </nav>

      <div className="app-version">v{__APP_VERSION__}</div>

      {checkinOpen && COACH_AND_WORKOUTS_ENABLED && (
        <DayCheckinSheet
          date={todayISO()}
          onClose={() => setCheckinOpen(false)}
          onComplete={() => {
            setCheckinDone(true);
            setNonce((n) => n + 1);
          }}
          onPlanChange={setPlan}
          onEditPlan={openPlanAnswers}
        />
      )}

      {settingsOpen && (
        <SettingsSheet
          goals={goals}
          profile={profile}
          plan={plan}
          initialView={settingsView}
          onClose={() => setSettingsOpen(false)}
          onSave={onSaveGoals}
          onPlanChange={setPlan}
          onEditPlan={editPlan}
          onDataCleared={onCleared}
          onWithdrawHealthConsent={withdrawCollection}
          onAllowChat={() => openChatAsk(false)}
        />
      )}

      {chatAsk && (
        <ChatConsentSheet
          key={chatAsk.try}
          asked={chatAsk.asked}
          notice={chatAsk.notSaved ? CHAT_AGREEMENT_NOT_SAVED : undefined}
          onDismiss={() => setChatAsk(null)}
          onDontAllow={() => {
            void refuseChatAgreement();
            setChatAsk(null);
          }}
          onAllow={async () => {
            // Chat cannot be allowed without the agreement to keep health data
            // on file. One that did not save is asked for again first.
            if (!(await healthAgreementOnFile())) {
              setChatAsk(null);
              setSettingsOpen(false);
              chatAfterKeep.current = true;
              setConsent("no");
              return;
            }
            // Saved before anything else: an agreement that lives only in
            // memory is not a record.
            const saved = await recordChatAgreement();
            // A sheet closed meanwhile (a withdrawal, which also overrules
            // this Allow) stays closed.
            setChatAsk((cur) => (saved || !cur ? null : { ...cur, try: cur.try + 1, notSaved: true }));
          }}
        />
      )}
    </div>
  );
}

function TabButton({
  label,
  Icon,
  active,
  onClick,
}: {
  label: string;
  Icon: ComponentType<{ size?: number }>;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button className={`tab${active ? " active" : ""}`} onClick={onClick} aria-current={active ? "page" : undefined}>
      <span className="tab-icon" aria-hidden>
        <Icon size={22} />
      </span>
      <span className="tab-label">{label}</span>
    </button>
  );
}
