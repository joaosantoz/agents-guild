import type { BotLeadAnswer, BotLeadRequest, BotView } from "../../contract/team.ts";
import type { Refusal, Sent } from "../team/requests.ts";
import { belowOf } from "./tree.ts";

type Cell<Value> = { value: Value };
type Led = Pick<BotView, "id" | "name" | "lead">;
// "version" is null until the server answers.
type Wanted = { readonly bot: number; readonly lead: number | null; readonly version: number | null };
type Moved = { readonly bot: number; readonly from: number | null; readonly to: number | null; readonly version: number };
type Problem = { readonly bot: number; readonly text: string; readonly version: number; readonly isLost: boolean };

export type LeadChangesOptions<Bot extends Led> = {
  readonly send: (bot: number, request: BotLeadRequest) => Promise<Sent<BotLeadAnswer>>;
  readonly bots: () => readonly Bot[];
  // Changes what the page draws. "isByHand" says if it can move.
  readonly draw: (apply: () => void, isByHand: boolean) => void;
  readonly cell: <Value>(value: Value) => Cell<Value>;
};

const changedText = "The team changed. Try again.";
const changedCodes: readonly string[] = ["lead_changed", "lead_not_found", "lead_circle"];

export const leadNow = ({ lead }: Pick<Led, "lead">, bots: readonly Pick<Led, "id">[]): number | null => (bots.some(({ id }) => id === lead.bot) ? lead.bot : null);

export const canLead = (lead: number | null, bot: number, bots: readonly Led[]): boolean => lead === null || (bots.some(({ id }) => id === lead) && !belowOf(bot, bots).has(lead));

const nameOf = (lead: number | null, bots: readonly Led[]): string => bots.find(({ id }) => id === lead)?.name ?? "you";

// What will happen if the hand lets go here. "over" is undefined outside of a lead.
export function aimOf(bot: Led, over: number | null | undefined, bots: readonly Led[]): { readonly lead: number | null | undefined; readonly text: string } {
  if (over === undefined || !canLead(over, bot.id, bots)) return { lead: undefined, text: "Drop it on its new lead" };
  if (over === leadNow(bot, bots)) return { lead: undefined, text: `Already answers to ${nameOf(over, bots)}` };
  return { lead: over, text: `Answers to ${nameOf(over, bots)}` };
}

// The team as the server has it, with the changes that it didn't show yet. One that would make a circle now is left out.
export function drawnOf<Bot extends Led>(bots: readonly Bot[], wanted: readonly Wanted[]): readonly Bot[] {
  return wanted.reduce((drawn, { bot, lead, version }) => {
    const one = drawn.find(({ id }) => id === bot);
    if (!one || (version !== null && one.lead.version >= version) || !canLead(lead, bot, drawn)) return drawn;
    return drawn.map((other) => (other === one ? { ...one, lead: { ...one.lead, bot: lead, removed: null } } : other));
  }, bots);
}

function problemText({ code, message }: Refusal): string {
  if (changedCodes.includes(code)) return changedText;
  return code === "no_answer" ? "The server didn't answer. It is safe to try again." : message;
}

// The lead of a bot, changed by dragging it. The page draws the change at once, and takes it back if the server refuses it.
export function createLeadChanges<Bot extends Led>({ send, bots, draw, cell }: LeadChangesOptions<Bot>) {
  const wanted = cell<readonly Wanted[]>([]);
  const moved = cell<Moved | null>(null);
  const problem = cell<Problem | null>(null);
  // The version of the last answer about each bot, which can come before the team that has it.
  const versions = new Map<number, number>();
  const sending = new Map<number, Promise<unknown>>();
  let changes = 0;

  const drawn = (): readonly Bot[] => drawnOf(bots(), wanted.value);
  const versionOf = (bot: number): number | null => bots().find(({ id }) => id === bot)?.lead.version ?? null;

  // A second change of the same bot goes after the first one, with its version.
  async function save(bot: number, lead: number | null, version: number, isByHand: boolean): Promise<number | null> {
    const own: Wanted = { bot, lead, version: null };
    draw(() => (wanted.value = [...wanted.value.filter((one) => one.bot !== bot), own]), isByHand);
    const before = sending.get(bot);
    const sent = (async () => {
      await before;
      const at = Math.max(version, versions.get(bot) ?? 0);
      return { at, answer: await send(bot, { version: at, lead }) };
    })();
    sending.set(bot, sent);
    const { at, answer } = await sent;
    if (sending.get(bot) === sent) sending.delete(bot);
    if (answer.kind === "done") {
      const { version: saved } = answer.answer;
      versions.set(bot, saved);
      wanted.value = wanted.value.map((one) => (one === own ? { ...own, version: saved } : one));
      return saved;
    }
    problem.value = { bot, text: problemText(answer.refusal), version: at, isLost: answer.refusal.code === "no_answer" };
    if (wanted.value.includes(own)) draw(() => (wanted.value = wanted.value.filter((one) => one !== own)), isByHand);
    return null;
  }

  function begin(): number {
    moved.value = null;
    problem.value = null;
    changes += 1;
    return changes;
  }

  // "version" is the one that the page showed when the hand took the bot.
  async function drop(bot: number, lead: number | null, version: number): Promise<void> {
    const own = begin();
    const now = drawn();
    const one = now.find(({ id }) => id === bot);
    if (!one || !canLead(lead, bot, now)) return void (problem.value = { bot, text: changedText, version, isLost: false });
    const from = leadNow(one, now);
    const saved = await save(bot, lead, version, true);
    if (saved !== null && own === changes) moved.value = { bot, from, to: lead, version: saved };
  }

  async function undo(isByHand: boolean): Promise<void> {
    const last = moved.value;
    if (!last) return;
    const own = begin();
    const saved = await save(last.bot, last.from, last.version, isByHand);
    if (saved === null && own === changes) moved.value = last;
  }

  // What the last change did, until somebody changes the same bot.
  function line(): { readonly text: string; readonly canUndo: boolean } | null {
    const [last, wrong, team] = [moved.value, problem.value, bots()];
    const one = last && team.find(({ id }) => id === last.bot);
    const isLast = last && one && one.lead.version <= last.version;
    const canUndo = Boolean(isLast && canLead(last.from, last.bot, drawn()));
    // A change whose answer was lost can appear later.
    if (wrong && !(wrong.isLost && (versionOf(wrong.bot) ?? 0) > wrong.version)) return { text: wrong.text, canUndo };
    return isLast ? { text: `${one.name} answers to ${nameOf(last.to, team)} now.`, canUndo } : null;
  }

  return { drawn, drop, undo, line, moved: (): number | null => moved.value?.bot ?? null };
}
