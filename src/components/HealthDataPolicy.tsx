/**
 * Conjure Fitness's Consumer Health Data Privacy Policy.
 *
 * A SEPARATE document rather than a section of a general privacy policy:
 * Washington's My Health My Data Act requires a distinct consumer health data
 * policy, linked in its own right, and Nevada's SB 370 is close enough that one
 * document serves both.
 *
 * Written for Fitness as it is after the split from Conjure Health: nutrition
 * is off (NUTRITION_ENABLED), so the Journal tab, Find patterns and the food
 * coach are unreachable and this page does not describe them. If nutrition
 * comes back on, this page must describe those flows again (Conjure Health's
 * version renders them from DISCLOSURE_SENDS).
 *
 * The rule for editing it: describe what the code actually does. Every AI
 * request is listed under "When it leaves", from the list the agreement screen
 * shows too (features/healthConsentCopy.ts); add one there when you add one to
 * the code. What ConjureOS Chat can read is the read
 * actions in bridge/fitnessActions.ts, said the same way as the Chat sheet
 * (features/chatConsentCopy.ts).
 *
 * Plain-language policy written against how the app behaves. Final copy as of
 * POLICY_UPDATED; keep it true when a data flow changes.
 */

import { AiSendsList } from "./AiSendsList";
import { useDialog } from "../hooks/useDialog";

/** Last material revision. Shown so a reader can tell what they agreed to. */
export const POLICY_UPDATED = "2026-12-23";

export function HealthDataPolicy({ onClose }: { onClose: () => void }) {
  const { layer, dialog } = useDialog("Consumer Health Data Privacy", onClose);
  return (
    <div className="sheet-backdrop" {...layer}>
      <div className="sheet policy" {...dialog}>
        <header className="sheet-head">
          <h2>Consumer Health Data Privacy</h2>
        </header>

        <div className="sheet-body policy-body">
          <p className="muted small">Last updated {POLICY_UPDATED}.</p>

          <h3>What this covers</h3>
          <p>
            Conjure Fitness records things about your body and your training: your plan and its
            goals, your answers to its safety questions (age, pregnancy, a heart condition,
            injuries), the workouts you do and how they went, your benchmark results, your
            weight if you log it, and anything you tell the coach or answer in a check-in. Some
            privacy laws call this <strong>consumer health data</strong>. This page explains
            what happens to it.
          </p>
          <p>
            Conjure Fitness is made by ConjureOS LLC. It is not a doctor, a clinic, an insurer, or
            any other kind of healthcare provider, and it is not part of one. That means your
            entries here are not medical records and HIPAA does not apply to them. The
            protections described on this page are the ones we actually implement, not ones
            HIPAA imposes on us.
          </p>

          <h3>Where it lives</h3>
          <p>
            Your entries are stored on your device and in your own ConjureOS account, so they can
            follow you between devices you sign in on. Other people cannot see any of it. ConjureOS LLC can access stored data only to run and secure the service,
            or when the law requires it. It is never sold, and it is never used for advertising
            or marketing, by us or by anyone we send it to.
          </p>

          <h3>When it leaves</h3>
          <p>
            Some features need an AI to work. Each one sends only what is listed here. Some of
            them send by themselves while you use the app; nothing is sent while it is closed.
          </p>
          <AiSendsList />
          <p>None of these send your name, email, or account details.</p>

          <h3>Other apps</h3>
          <p>
            Other ConjureOS apps can ask Conjure Fitness for your workout list and a training
            summary, for example so Conjure Health can count your workouts on its calorie ring.
            ConjureOS asks you before any app can read them, and you can turn cross-app
            connections off in ConjureOS Settings.
          </p>

          <h3>ConjureOS Chat</h3>
          <p>
            ConjureOS Chat, and the prompt on the ConjureOS home screen, use your Fitness data to
            answer you only if you allow it. You are asked the first time Chat needs it, and
            saying no changes nothing else in Conjure Fitness. If you allow it, Chat can read
            your workouts (the day, name and kind of each, how long it took, the calories it
            burned, and the distance of a run or ride), a summary of a week's training, and your
            next planned workout, and it sends what it reads to the AI that writes its answer,
            as described under Who processes it. It never gets your routes or location, your
            weight or the rest of your profile, what you tell the coach, or your name, email and
            account details. You can allow or withdraw it at any time in Settings, under
            Privacy, and withdrawing your agreement to keep health data withdraws it too.
          </p>

          <h3>Location</h3>
          <p>
            When you record a run or another outdoor workout on the ConjureOS phone app, Conjure
            Fitness uses your precise location, with your permission, to measure distance and
            pace. The route is saved with that workout in your ConjureOS account so you can see
            it later; clearing your workout history in Settings, under Reset health data,
            deletes it. The route is never sent to the AI
            coach, and other apps that read your workouts get the distance, never the route.
            Location is used only while you are recording, and only while the app is on screen.
          </p>

          <h3>Apple Health and Health Connect</h3>
          <p>
            On the ConjureOS phone app, Conjure Fitness can read from Apple Health (iPhone) or Health
            Connect (Android) if you allow it. ConjureOS asks you first, then your phone shows
            its own Health screen where you choose what to share. Conjure Fitness reads one kind of
            data: your workouts and the energy they burned, to show the workouts you recorded elsewhere, such as on a watch, alongside the ones you do here. It never writes anything to
            Apple Health or Health Connect, never puts what it reads in iCloud Drive or
            CloudKit, and never uses it for advertising, marketing or anything other than your
            own health and fitness tracking. You can stop it at any time in your phone's Health
            settings, or in ConjureOS under Settings, Manage apps.
          </p>

          <h3>Who processes it</h3>
          <p>
            AI requests go through ConjureOS. By default they are sent to{" "}
            <strong>Anthropic</strong>, our AI provider, which processes them to produce the
            answer and, under its commercial terms, does not train its models on them. If you
            have added your own AI provider key in ConjureOS Settings, requests go to that
            provider instead, under your own agreement with them. We do not disclose your health
            data to anyone else, except where the law requires it.
          </p>

          <h3>Your choices and rights</h3>
          <ul className="consent-list">
            <li>
              Conjure Fitness collects nothing until you agree on its first screen, which also
              tells you what the coach and plan builder send to the AI. You can withdraw that
              agreement at any time in Settings, under Privacy, and collection stops at once.
            </li>
            <li>
              ConjureOS Chat uses your Fitness data only after you allow it, which is a separate
              choice. You can withdraw it in Settings, under Privacy.
            </li>
            <li>
              You can delete your data, all of it or one kind at a time, in Settings, under Reset
              health data. Deleting is permanent.
            </li>
            <li>
              To ask what we hold about you, get a copy of it, or delete it along with your
              ConjureOS account, email{" "}
              <a href="mailto:abuse@conjureos.com">abuse@conjureos.com</a>. We answer within 45
              days. If we turn down a request, reply to ask us to reconsider; if you live in
              Washington and still disagree, you can contact the Washington State Attorney
              General.
            </li>
          </ul>

          <h3>If something goes wrong</h3>
          <p>
            If health data is ever exposed to someone who should not have it, we will tell you
            and any regulator we are required to notify.
          </p>

          <h3>Contact</h3>
          <p>
            ConjureOS LLC, Ohio, USA.{" "}
            <a href="mailto:abuse@conjureos.com">abuse@conjureos.com</a>. This page sits
            alongside the ConjureOS{" "}
            <a href="https://www.conjureos.com/privacy.html" target="_blank" rel="noreferrer">
              privacy policy
            </a>
            , which covers your ConjureOS account as a whole.
          </p>
        </div>

        <footer className="sheet-foot">
          <button className="btn" onClick={onClose}>
            Done
          </button>
        </footer>
      </div>
    </div>
  );
}
