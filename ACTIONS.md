# Conjure Fitness: cross-app actions

What other ConjureOS apps, and ConjureChat, can ask Conjure Fitness for. The
handlers are in `src/bridge/fitnessActions.ts`; the schemas the host checks are
the `conjureos.actions` block in `package.json`. This page explains them.

| Action | Kind | What it's for |
|---|---|---|
| [`listWorkouts`](#listworkouts) | read | The workouts the user recorded, with duration and calories |
| [`trainingSummary`](#trainingsummary) | read | One week at a glance: workouts, active days vs goal, minutes, kcal, km |
| [`nextWorkout`](#nextworkout) | read | The next workout in the training plan, with its sets |
| [`logWorkout`](#logworkout) | write | Record a workout done outside the app |

ConjureOS asks the person before another app's call runs, reads and
`logWorkout` alike (Allow once / Always allow / Block), unless they chose Always
allow for that app. ConjureOS runs one without that question only when the
person asked for it in their own words, and Chat asks before it first reads this
app to answer a question. A closed Conjure Fitness is started off-screen to
answer.

## Rules that hold for every action

- **Chat reads need both agreements as they stand.** ConjureOS Chat has its
  own yes or no, separate from the agreement to keep health data (PM decision
  2026-11-06), so a no to Chat costs nobody the app. `conjureos.aiAgreement`
  in `package.json` names it (`chat-consent.json`, version 2), so ConjureOS
  Chat and the orchestrator check it before any of this app's data reaches a
  model (ConjureOS #1230). The file holds `{ acceptedAt, version: 2 }` when
  allowed, `{ refusedAt }` after Don't allow, and `null` after a withdrawal.
  ConjureOS stamps a call with `__caller.forModel`: `true` for Chat or the
  orchestrator, `false` for another app. The stamp is taken off the params
  before a handler runs. A read with `forModel` true, or with no stamp outside
  the phone's WebView, needs both `health-consent.json` and
  `chat-consent.json` in place, reads both files again before the handler and
  after it, and is refused with `NEEDS_CONSENT:` when either is missing or a
  withdrawal of either lands while the handler runs. A write, and a read with
  `forModel` false, keep the rule below. What ConjureOS hears follows
  `chat-consent.json`: a withdrawal or Don't allow at once, before the file is
  written, and Allow after it is saved. Withdrawing the agreement to keep
  health data writes `chat-consent.json` null too and reports a withdrawal;
  agreeing to keep health data does not allow Chat. When ConjureOS asks the
  app to show its agreement, the agreement to keep health data comes first if
  it is not in place, and the Chat sheet follows it. Settings, under Privacy,
  has Allow and Withdraw for Chat.
- **Answers come from this device's copy.** Devices on one account exchange what
  they hold through a synced file (no shared backend), so another device may
  answer differently until it has synced.
- **Wearable workouts are not included.** Sessions synced from Apple Health or
  Health Connect are left out of the read actions. Conjure Health reads Apple
  Health itself, so including them would count those workouts twice.
- **Reads never call AI.** A background read must not spend the user's credits,
  so missing calorie figures are estimated with a MET formula: bodyweight when
  the profile has one, about 6 kcal a minute otherwise. `caloriesEstimated` says
  when that happened.
- **Dates are `YYYY-MM-DD`** in the user's local calendar and must be real
  dates (`2026-02-30` is refused). Bad params reject with a plain message. A
  positive number outside a field's range is clamped to its nearest edge
  (`durationMin: 900` records 600); a non-number, or a zero or negative where
  the field must be positive, is refused.
- **Every answer carries `value`**, one line a person reads, in their units
  ("This week: 3 workouts, 2 of 4 active days, 95 min, 640 kcal"). ConjureOS
  Chat shows an action's answer through it. `logWorkout` also returns
  `display: { title, text }`, the card Chat shows under that line.
- **Nothing answers without consent to keep health data.** Every action then
  rejects with `NEEDS_CONSENT:Open Conjure Fitness and agree to let it keep
  your health data.` ConjureOS Chat turns that into "Conjure Fitness needs your
  agreement first", with an Open button; another app sees `HANDLER_THREW` with
  that message. The actions are registered at startup, agreement or not, so a
  call before it gets this answer rather than none.

## listWorkouts

`{ from?, to?, limit? }` → `{ from, to, workouts: Workout[], value }`, newest first.

- `to` defaults to today, `from` to 6 days before `to`. A range wider than 92
  days is cut to the most recent 92 (the answer's `from` says where it
  started). `limit` is 1–100, default 50.
- Each workout: `id`, `date`, `name`, `type` (`"strength"`, `"cardio"`,
  `"workout"` when nothing says more, or the activity a caller logged,
  lowercase), `durationMin`, `caloriesBurned`,
  `caloriesEstimated`, `completedAt` (ISO), and `distanceKm` when the workout has
  a distance (runs, rides, and anything logged with one). A run's route is never
  included.

**This is a published contract.** ConjureOS matches other apps' `needs` against
this `returns` schema structurally, and the match fails closed: drop a field
from the item's `required` list, or narrow a type, and every consumer quietly
disconnects with no error anywhere. Conjure Health's `workoutSource` need
(requires `id`, `date`, `caloriesBurned`) feeds its calorie ring from this
action. Add fields freely; never remove or rename one. The contract test in
`src/bridge/fitnessActions.test.ts` pins the required list.

To check a change against Conjure Health with ConjureOS's own matcher:

```js
// npm i @conjureos/bridge, then node this file (as .mjs)
import { schemaSatisfies } from "@conjureos/bridge";
import { readFileSync } from "node:fs";
const fit = JSON.parse(readFileSync("conjureos-fitness/package.json", "utf8")).conjureos;
const health = JSON.parse(readFileSync("conjureos-health/package.json", "utf8")).conjureos;
const need = health.needs.find((n) => n.id === "workoutSource");
console.log(schemaSatisfies(fit.actions.listWorkouts.returns, need.shape)); // { ok: true }
```

## trainingSummary

`{ date? }` → the Monday-to-`date` week containing `date` (default today;
future dates are refused): `weekStart`, `through`, `workouts`, `activeDays`,
`activeDates`, `weeklyGoalDays` (the plan's days-per-week target, 0 when there
is none), `minutes`, `caloriesBurned`, `distanceKm`, `hasPlan`, and `value`.

## nextWorkout

No params → `{ hasPlan, hasProgram, message, value, workout?, group?,
groupDone?, groupSize?, evaluation? }`.

- `message` is one line a caller can show or say as-is ("Next up: Full-Body
  Express (1 of 3 done in group 2)."). `value` is the same line.
- `workout` is the first unfinished workout in the current group: `id`, `name`,
  `type` (`strength`, `run` or `bike`), `summary?`, `target?` (a run or ride's
  goal, e.g. `"5 km"` or `"30 min"`), and `exercises: { name, prescription }[]`
  where `prescription` reads like `"3 × 10 reps"`, `"3 × 10 reps @ 12 kg"` or
  `"4 × 45s"`.
- `workout` is absent when there is no plan, the plan has no program, the
  current group is finished, the workout waits for the person's OK on the Plan
  tab, or their safety answers (pregnancy, a heart condition, under 18) mean no
  workouts at all; `message` says which. `evaluation` is true when
  the group re-tests the plan's benchmarks.

## logWorkout

`{ durationMin, name?, type?, distanceKm?, calories?, date? }` →
`{ id, date, name, durationMin, caloriesBurned, caloriesEstimated, value, display }`.

- Only `durationMin` (1–600) is required. `type` is the activity (`running`,
  `cycling`, `yoga`, …, up to 40 characters) and names the workout when `name`
  (up to 60) is absent. `distanceKm` (0.01–500) records a run, ride or swim's
  distance. `date` defaults to today and cannot be in the future.
- Pass `calories` (0–5000) only when the user or a device states the number;
  otherwise the app estimates it and says so.
- The workout appears in Conjure Fitness's history and the read actions above,
  and so reaches Conjure Health's calorie ring through `listWorkouts`. Log it
  in one app, not both.
- **Conjure Health has a `logWorkout` too**, which only adds a burn to its
  calorie budget. The two descriptions name each other, so ConjureOS's router
  sends a workout the person did here and keeps Health's for a burn that should
  only change the calorie budget.

## Deliberately not exposed

- **Plan, goal and program writes.** A plan passes the safety intake and injury
  exclusions when it is built; a caller editing one would skip both.
- **The safety intake** (age band, pregnancy, heart condition, injuries),
  **coach memory** and **check-in answers**.
- **GPS routes.** Distance only.
- **Deletes and bulk clears.** Irreversible; no caller need outweighs an agent
  wiping someone's training history by mistake.

## Ideas not built yet

From the 2026-09-28 review, in rough order of value: `getWorkout` (one session
in full, with sets and PRs), `personalRecords` (best per exercise, plan
benchmarks), `listWorkoutLibrary`, `importWorkoutFromImage` (a whiteboard WOD
or program screenshot), a `startWorkout` deep-link intent, and reading food, weight and sleep from
Conjure Health's `dayNutrition` / `recentWellbeing` so the coach and the burn
estimate have them.
