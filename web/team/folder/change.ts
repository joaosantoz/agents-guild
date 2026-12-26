import type { LookAtFolderAnswer, LookAtFolderRequest, LostFolder } from "../../../contract/bot-folder.ts";
import type { FolderRefusal, FolderRequests } from "./requests.ts";

export type PossibleFolder = Extract<LostFolder, { readonly problem: null }>;
// "from" is the folder that the bot had when the server looked.
export type Seen = { readonly asked: LookAtFolderRequest; readonly from: string; readonly look: LookAtFolderAnswer };
export type Looked = { readonly kind: "seen"; readonly seen: Seen } | { readonly kind: "refused"; readonly refusal: FolderRefusal };
// "changed" has how many folders are new. "refused" has what the server says now, or null when it can't say.
export type Changed = { readonly kind: "changed"; readonly count: number } | { readonly kind: "refused"; readonly refusal: FolderRefusal; readonly seen: Seen | null };

export type FolderChangeOptions = {
  readonly requests: FolderRequests;
  readonly folder: () => string;
  readonly wait: (milliseconds: number) => Promise<void>;
};

const pause = 50;
const mostPauses = 40;

export const isPossible = (one: LostFolder): one is PossibleFolder => one.problem === null;

// What was marked stays, and what wasn't there before comes marked.
export function marksAfter(look: LookAtFolderAnswer, before: { readonly look: LookAtFolderAnswer; readonly marked: ReadonlySet<number> } | null): ReadonlySet<number> {
  const known = new Set(before?.look.others?.bots.map(({ bot }) => bot));
  return new Set((look.others?.bots ?? []).filter((one) => isPossible(one) && (!known.has(one.bot) || before?.marked.has(one.bot))).map(({ bot }) => bot));
}

export function createFolderChange({ requests, folder, wait }: FolderChangeOptions) {
  async function look(asked: LookAtFolderRequest): Promise<Looked> {
    const from = folder();
    const sent = await requests.look(asked);
    return sent.kind === "done" ? { kind: "seen", seen: { asked, from, look: sent.answer } } : sent;
  }

  // The page has the new path a little after the answer.
  async function changed(from: string, count: number): Promise<Changed> {
    for (let pauses = 0; pauses < mostPauses && folder() === from; pauses += 1) await wait(pause);
    return { kind: "changed", count };
  }

  async function change({ asked, from, look: { folder: real, conversation, others } }: Seen, marked: ReadonlySet<number>): Promise<Changed> {
    const together = (others?.bots ?? []).filter(isPossible).filter(({ bot }) => marked.has(bot));
    const sent = await requests.change({ folder: real, reusesFolder: asked.reusesFolder, from, conversation, others: together.map((one) => ({ bot: one.bot, folder: one.folder, from: one.from, conversation: one.conversation })) });
    if (sent.kind === "done") return changed(from, together.length + 1);
    const again = await look({ ...asked, folder: real });
    // Only this change gives the bot this folder, so a lost answer was a yes.
    if (sent.refusal.code === "no_answer" && again.kind === "refused" && again.refusal.code === "same_folder") return changed(from, together.length + 1);
    return { kind: "refused", refusal: sent.refusal, seen: again.kind === "seen" ? again.seen : null };
  }

  return { look, change };
}
