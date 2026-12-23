/**
 * The words on the consent-to-collect screen (components/HealthConsentGate).
 * Per-app: they must describe what THIS app collects and sends. A material
 * change here means bumping HEALTH_CONSENT_VERSION in healthConsent.ts, and
 * CHAT_CONSENT_VERSION with package.json's conjureos.aiAgreement, so Chat asks
 * again too rather than reading as withdrawn (features/chatConsent.ts).
 */

export const CONSENT_APP_NAME = "Conjure Fitness";

export const CONSENT_BODY: string[] = [
  "Conjure Fitness keeps a record of things about your body and your training: your plan and goals, your answers to its safety questions (age, pregnancy, a heart condition, injuries), the workouts you do and how they went, your benchmark results, your weight if you log it, and anything you tell the coach or answer in a check-in. Privacy laws such as Washington's My Health My Data Act call this consumer health data, and we ask for your agreement before we collect any.",
  "It is stored on your device and in your ConjureOS account. It is never sold, and never used for advertising.",
  "Other ConjureOS apps can read your workouts only when you allow them.",
  "Some features send part of it to an AI to work. This is every one of them.",
];

/**
 * The first line of the screen for someone who has used the app before: their
 * agreement was to an older wording, or it could not be read.
 */
export const CONSENT_AGAIN: Record<"older" | "unread", string> = {
  older:
    "You agreed to this before. We now list everything the app sends to the AI, so please read it again.",
  unread:
    "We could not check whether you agreed before. If you did, close the app and open it again.",
};

/** After it, while they are. */
export const STILL_HERE = "Your plan and workouts are still here.";

/** One request to the AI: when it goes, what it carries, and the module that sends it. */
export interface AiSend {
  when: string;
  carries: string;
  from: string;
}

/**
 * Every request to the AI, for the agreement and the policy alike
 * (components/AiSendsList.tsx). `aiAgreement.test.ts` fails when a module
 * sends something and is not here.
 */
export const AI_SENDS_ASKED: AiSend[] = [
  {
    when: "Building a plan, or building it again",
    carries:
      "your goal in your own words and anything you ask to change, the plan's length, your units, training experience, days per week and equipment, the movements your injuries rule out, whether you are 60 or older, and whether your safety answers mean a plan without workouts.",
    from: "features/plan/generate.ts",
  },
  {
    when: "Talking to the coach",
    carries:
      "your message with up to 15 before it, and what the coach knows about you: your injuries, and whether you are pregnant, have a heart condition or are under 18; your plan with its workouts and benchmark results; the totals of your last 8 workouts; your newest and oldest weigh-in; your evening check-ins of the last 7 days; your last 3 past plans; and what it remembers from earlier talks and check-ins.",
    from: "features/coach/coach.ts",
  },
  {
    when: "Sending a check-in, after a workout or in the evening",
    carries: "your answers, and what the coach knows about you, as above.",
    from: "features/coach/coach.ts",
  },
  {
    when: "Starting your next group of workouts",
    carries:
      "the exercises in your plan, your benchmark results, your last 6 workouts set by set (reps, weight, time and how hard each felt), and what the coach remembers about you, such as an injury you mentioned.",
    from: "features/plan/groups.ts",
  },
  {
    when: "Opening how to do an exercise",
    carries: "only the exercise's name.",
    from: "features/explainers/resolve.ts",
  },
];

/** The ones nobody taps for. */
export const AI_SENDS_BY_ITSELF: AiSend[] = [
  {
    when: "After every workout",
    carries:
      "how many sets you did, how hard they felt, and how many were slow or a new record, or the distance and time of a run or ride. It picks which check-in questions to show.",
    from: "features/coach/questions.ts",
  },
  {
    when: "When the evening check-in opens",
    carries: "which of the day's plan goals are not ticked, to pick its questions.",
    from: "features/coach/questions.ts",
  },
  {
    when: "After a benchmark's first result, measured or typed in (tried again when you open the app if it did not get through), and after every third workout",
    carries:
      "the exercises in your plan, your benchmark results, your last 6 workouts set by set, and what the coach remembers about you. It adjusts your plan to how training is going.",
    from: "features/plan/analyze.ts",
  },
  {
    when: "After a workout, when your weight is not known",
    carries: "the workout's name, length and distance, and your sex and age, to estimate the calories it burned.",
    from: "features/calories.ts",
  },
];

export const CONSENT_CHECKBOX =
  "I agree that ConjureOS LLC may collect and store my health data in Conjure Fitness, and use it for these features, including sending it to an AI as described, as the Consumer Health Data Privacy policy describes.";

/**
 * Shown on the agreement screen when a withdrawal could not clear the stored
 * agreement. Collection stops for the session either way, but the next session
 * reads the file, so without this the person would find the app collecting
 * again after a reload (ConjureOS #1156 review). Draft copy, pending the
 * owner's approval.
 */
export const WITHDRAW_NOT_SAVED =
  "Your withdrawal was not saved. Collection stays stopped until you close the app, and starts again when you reopen it.";

/**
 * Shown there instead when everything but ConjureOS Chat's file was saved
 * (healthConsent.ts "chat_not_saved"). Collection stays stopped after a
 * reload, so WITHDRAW_NOT_SAVED would be wrong, and ConjureOS reads Chat's
 * file alone, so until it is saved Chat's withdrawal holds only while the app
 * is open (#1230 review). Draft copy, pending the owner's approval.
 */
export const WITHDRAW_CHAT_NOT_SAVED =
  "Your withdrawal was saved, except for ConjureOS Chat. Chat's withdrawal holds only while the app stays open. Try again so it holds after you close it.";
