/**
 * The coach conversation. It lives in the Coach tab and nowhere else:
 * `coach-chat.json` is its whole record, proposal cards included. Conjure
 * Fitness takes no place in the ConjureOS Chat panel (ConjureOS removed the
 * app chat hub, #513; an anchor app works as any outside app would).
 */

import { accountLineOf, type ChatMessage } from "../../bridge/ai";
import { readJsonToEdit, writeJsonOrThrow } from "../../bridge/vfs";
import { persistTellingOnce } from "../../data/saveFailure";
import type { Plan } from "../../types";
import { alsoTold, notInPlan, toldSafety, type ToldSafety } from "../safety/toldSafety";
import type { CoachChatItem, CoachProposal } from "./model";

export const CHAT_PATH = "coach-chat.json";
export const MAX_STORED = 40;
/** What "Leave it as is" says. */
export const DECLINED = "Leave my plan as it is for now.";
/** Initial proposal plus one follow-up, as in the Coach tab. */
export const MAX_PROPOSAL_ROUNDS = 2;

/** The AI sees plain role/content; a proposal carries its question and options along. */
export function toChatMessages(items: CoachChatItem[]): ChatMessage[] {
  return items.map((m) => ({ role: m.role, content: m.proposal ? withProposal(m.content, m.proposal) : m.content }));
}

function withProposal(content: string, p: CoachProposal): string {
  return `${content ? `${content}\n\n` : ""}${p.question}\nOptions: ${p.options.map((o) => o.label).join(" / ")}`;
}

/** Whether the last item is a proposal still waiting for an answer. */
export function hasPendingProposal(items: CoachChatItem[]): boolean {
  const last = items[items.length - 1];
  return Boolean(last?.proposal && !last.answered);
}

/** Lock the trailing proposal once it has been answered. */
export function markAnswered(items: CoachChatItem[]): CoachChatItem[] {
  return items.map((m, i) => (i === items.length - 1 && m.proposal && !m.answered ? { ...m, answered: true } : m));
}

/** What the coach said or asked in an item, for reading the answer to it. */
export function askedIn(item: CoachChatItem | undefined): string {
  return item?.role === "assistant" ? `${item.content}\n${item.proposal?.question ?? ""}` : "";
}

/** What the person told the coach that their plan does not have, and the last
 *  message (by index) that tells it. Null when there is nothing. */
export function toldNotInPlan(items: CoachChatItem[], plan: Plan | null): { at: number; left: ToldSafety } | null {
  let at = -1;
  let left: ToldSafety | null = null;
  items.forEach((m, i) => {
    if (m.role !== "user" || m.settled) return;
    const here = notInPlan(toldSafety(m.content, askedIn(items[i - 1])), plan);
    if (!here) return;
    at = i;
    left = alsoTold(left, here);
  });
  return left && { at, left };
}

/** The person said none of it has to go into their plan: not asked again. */
export const settleTold = (items: CoachChatItem[]): CoachChatItem[] =>
  items.map((m, i) =>
    m.role === "user" && !m.settled && toldSafety(m.content, askedIn(items[i - 1])) ? { ...m, settled: true } : m,
  );

/** Keep with the last question what ConjureOS said in place of an answer, so that
 *  it is still there when the person comes back. */
export const withSaid = (items: CoachChatItem[], said: string): CoachChatItem[] =>
  items.map((m, i) => (i === items.length - 1 && m.role === "user" ? { ...m, said } : m));

/** The coach answers: what was said in place of this answer goes, and so does why
 *  the account was turned away. What was said to someone in danger stays with an
 *  earlier message. */
export const answeredAgain = (items: CoachChatItem[]): CoachChatItem[] =>
  items.map((m, i) => {
    if (!m.said || (i < items.length - 1 && !accountLineOf(m.said))) return m;
    const { said: _said, ...rest } = m;
    return rest;
  });

async function readThread(): Promise<CoachChatItem[]> {
  const raw = await readJsonToEdit<CoachChatItem[]>(CHAT_PATH);
  return Array.isArray(raw) ? raw : [];
}

/** The conversation, oldest first. Never throws. */
export async function loadCoachHistory(): Promise<CoachChatItem[]> {
  const items = await readThread().catch(() => []);
  return items.map((m) =>
    m.role === "assistant" && m.content ? { ...m, content: withoutMarkdown(m.content) } : m,
  );
}

const cells = (row: string): string[] => row.replace(/^[ \t]*\|?|\|?[ \t]*$/g, "").split("|").map((c) => c.trim());
/** "| Mon | Legs | 40 min |" as "Mon: Legs, 40 min". */
const tableRow = (row: string): string => {
  const [first, ...rest] = cells(row);
  return rest.some(Boolean) ? `${first ? `${first}: ` : ""}${rest.filter(Boolean).join(", ")}` : (first ?? "");
};
const TABLE = /^([^\n]*\|[^\n]*)\n[ \t]*\|?[ \t]*:?-{2,}:?[ \t]*(?:\|[ \t]*:?-{2,}:?[ \t]*)*\|?[ \t]*$((?:\n[^\n]*\|[^\n]*)*)/gm;

/** The AI's words as the app can show them: it draws no markdown, so bold marks,
 *  heading marks, code marks, links and tables would be read as they are (bug
 *  hunt D8 L26). A coach's tags and the JSON in them come through whole. */
export function withoutMarkdown(said: string): string {
  return said
    .replace(TABLE, (_all, head: string, rows: string) =>
      [tableRow(head), ...rows.split("\n").filter((r) => r.trim()).map((r) => `• ${tableRow(r)}`)].join("\n"),
    )
    .replace(/^[ \t]*```[^\n`]*(?:\n|$)/gm, "")
    .replace(/(`{1,3})([^`\n]+)\1/g, "$2")
    .replace(/!?\[([^\][\n{}"]+)\]\(((?:https?:|mailto:|tel:|\/|#)[^\s)"]*)\)/g, (_all, words: string, to: string) =>
      /^https?:/.test(to) && words !== to ? `${words} (${to})` : words,
    )
    .replace(/\*\*/g, "")
    .replace(/__([^_\n]+)__/g, "$1")
    .replace(/(^|[\s(])\*([^\s*][^*\n]*)\*(?=[\s).,!?:;]|$)/gm, "$1$2")
    .replace(/^#{1,6}[ \t]+/gm, "")
    .replace(/^([ \t]*)[*-][ \t]+/gm, "$1• ");
}

/**
 * Change the conversation on file, as it is right now, trimmed to the most
 * recent MAX_STORED items. A file that is there but cannot be read is never
 * written over; the person is told once that the chat is not being saved.
 */
export async function editCoachHistory(edit: (items: CoachChatItem[]) => CoachChatItem[]): Promise<void> {
  await persistTellingOnce("your coach chat", async () => {
    const items = await readThread();
    const next = edit(items);
    if (next !== items) await writeJsonOrThrow(CHAT_PATH, next.slice(-MAX_STORED));
  });
}

/**
 * The turn waiting for the coach's answer, if there is one. It outlives the
 * Coach tab: someone who leaves and comes back finds it still running, then
 * its answer in the file. Resolves to what went wrong, or null.
 */
let inFlight: Promise<string | null> | null = null;

export function coachTurnInFlight(): Promise<string | null> | null {
  return inFlight;
}

export async function runCoachTurn(turn: Promise<string | null>): Promise<string | null> {
  inFlight = turn;
  try {
    return await turn;
  } finally {
    if (inFlight === turn) inFlight = null;
  }
}
