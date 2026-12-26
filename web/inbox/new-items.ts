import type { InboxLineView, InboxView } from "../../contract/inbox.ts";
import { keyOf } from "./lines.ts";
import { crashNotice, crashTitle, keyOfCrash } from "./crash-text.ts";
import { crashesOf } from "./crashes.ts";
import { asksUser } from "./waits.ts";

export type Notice = { readonly title: string; readonly body: string; readonly tag: string; readonly line: string | null };
export type Seen = { readonly team: string; readonly inbox: InboxView; readonly nameOf: (bot: number) => string | null };
type Item = { readonly line: string; readonly bot: string; readonly what: string };
type Items = ReadonlyMap<string, Item>;

type NoticeOptions = {
  readonly storage: () => Pick<Storage, "getItem" | "setItem">;
  readonly isInUse: () => boolean;
  readonly isAllowed: () => boolean;
  readonly after: (milliseconds: number, work: () => void) => void;
  readonly show: (notice: Notice) => void;
};

export const millisecondsTogether = 3000;
const toldKey = "agents-guild.inbox-told";

const texts: Readonly<Record<InboxLineView["kind"], string>> = {
  asks: "Asks you",
  needsUser: "Asks you",
  checkFailed: "Has a Check that failed",
  checkNeedsUser: "Has a Check that needs you",
  waitedCardRemoved: "Has a card that needs you",
  confirmDone: "Has a card that waits for your confirmation",
  waitEnded: "Has a card that didn't start",
  question: "Has a question open",
  off: "Was turned off by the app",
  oldTerminal: "Has an old terminal open",
  stopped: "Has a message that needs you",
  failed: "Has a message that failed",
  pair: "Is held by the app",
  waits: "Has messages that wait too long",
  silent: "Has nothing new for 20 minutes",
  limit: "Reached a limit",
};

function idsOf(line: InboxLineView): readonly string[] {
  if (line.kind === "asks") return [`call ${line.call}`];
  if (line.kind === "needsUser") return [`run ${line.run} question ${line.question}`];
  if (line.kind === "checkFailed" || line.kind === "checkNeedsUser" || line.kind === "waitEnded") return [`${keyOf(line)} ${line.sinceMilliseconds}`];
  if (line.kind === "silent") return [`${keyOf(line)} ${line.sinceMilliseconds}`];
  if (line.kind === "waitedCardRemoved" || line.kind === "confirmDone") return line.cards.map((card) => `${keyOf(line)} ${line.sinceMilliseconds} ${card}`);
  if (line.kind === "failed") return line.failures.map(({ delivery }) => `delivery ${delivery}`);
  if (line.kind === "stopped") return [...[...line.inDoubt, ...line.interrupted.map(({ delivery }) => delivery)].map((delivery) => `delivery ${delivery}`), ...(line.box ? [`box ${line.bot}`] : [])];
  return [keyOf(line)];
}

function whatOf(line: InboxLineView): string {
  if (line.kind === "off" && line.reason === "stopped by a bot") return "Was turned off by another bot";
  // Without a text, the bot asked nothing.
  if (line.kind === "needsUser" && line.text === null) return "Ended without a result";
  return texts[line.kind];
}

function itemsOf({ inbox, nameOf }: Seen): Items {
  const crashes = crashesOf(inbox).map((crash) => [keyOfCrash(crash.crash), { line: keyOfCrash(crash.crash), bot: crashTitle(crash), what: crashNotice(crash) }] as const);
  // A bot in silence asks for nothing, but it can be stuck, so it is told once.
  const lines = inbox.lines.filter((line) => asksUser(line) || line.kind === "silent").flatMap((line) => {
    const bot = line.kind === "waitEnded" ? line.owner.name : nameOf(line.bot);
    return bot === null ? [] : idsOf(line).map((id) => [id, { line: keyOf(line), bot, what: whatOf(line) }] as const);
  });
  return new Map([...crashes, ...lines]);
}

const isQuestion = (id: string) => id.startsWith("question ");

export function noticeOf(team: string, items: Items): Notice {
  const tag = `agents-guild ${team} ${[...items.keys()].toSorted().join()}`;
  const [first] = items.values();
  const lines = new Set([...items.values()].map(({ line }) => line));
  if (first && items.size === 1) return { title: first.bot, body: first.what, tag, line: first.line };
  return { title: `${items.size} new items in the Inbox`, body: [...new Set([...items.values()].map(({ bot }) => bot))].join(", "), tag, line: first && lines.size === 1 ? first.line : null };
}

export function createNotices({ storage, isInUse, isAllowed, after, show }: NoticeOptions) {
  let team: string | null = null;
  let known: ReadonlySet<string> = new Set();
  let fresh: Items = new Map();
  let isWaiting = false;
  let hasSeenQuestions = false;

  function told(): readonly string[] {
    try {
      const saved = JSON.parse(storage().getItem(toldKey) ?? "null");
      return saved?.team === team && Array.isArray(saved.ids) ? saved.ids : [];
    } catch {
      return [];
    }
  }

  function saveTold(ids: readonly string[]): void {
    try {
      storage().setItem(toldKey, JSON.stringify({ team, ids: [...new Set(ids)] }));
    } catch {
      return;
    }
  }

  function tell(isSilent: boolean): void {
    const already = new Set(told());
    const untold = new Map([...fresh].filter(([id]) => !already.has(id)));
    fresh = new Map();
    if (team === null || !untold.size) return;
    saveTold([...already, ...untold.keys()]);
    if (!isSilent && isAllowed()) show(noticeOf(team, untold));
  }

  return (seen: Seen): void => {
    const items = itemsOf(seen);
    const isHidden = (id: string) => isQuestion(id) && !seen.inbox.areQuestionsKnown;
    const isGone = (id: string) => !items.has(id) && !isHidden(id);
    const isFirst = seen.team !== team;
    if (isFirst) {
      team = seen.team;
      known = new Set(items.keys());
      fresh = new Map();
      hasSeenQuestions = false;
    }
    const before = known;
    const isFirstWithQuestions = !hasSeenQuestions && seen.inbox.areQuestionsKnown;
    const wasThere = (id: string) => before.has(id) || (isFirstWithQuestions && isQuestion(id));
    hasSeenQuestions ||= seen.inbox.areQuestionsKnown;
    known = new Set([...items.keys(), ...[...before].filter(isHidden)]);
    // An item can be solved while no page is open, so the first look also forgets what was told and isn't there.
    const gone = (isFirst || isFirstWithQuestions ? told() : [...before]).filter(isGone);
    if (gone.length) saveTold(told().filter((id) => !gone.includes(id)));
    if (isFirst) return;
    fresh = new Map([...items].filter(([id]) => fresh.has(id) || !wasThere(id)));
    if (isInUse()) return tell(true);
    if (!fresh.size || isWaiting) return;
    isWaiting = true;
    after(millisecondsTogether, () => {
      isWaiting = false;
      tell(isInUse());
    });
  };
}
