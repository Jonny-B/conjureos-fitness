/**
 * The coach conversation. It lives in the Coach tab and nowhere else:
 * `coach-chat.json` is its whole record, proposal cards included. Conjure
 * Fitness takes no place in the ConjureOS Chat panel (ConjureOS removed the
 * app chat hub, #513; an anchor app works as any outside app would).
 */

import type { ChatMessage } from "../../bridge/ai";
import { readJsonToEdit, writeJsonOrThrow } from "../../bridge/vfs";
import { persistTellingOnce } from "../../data/saveFailure";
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

/** The AI's words as the app can show them: it draws no markdown, so bold marks
 *  and heading marks would be read as they are (bug hunt D8 L26). */
export function withoutMarkdown(said: string): string {
  return said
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
