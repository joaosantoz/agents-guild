import type { ModelAndEffort } from "./models.ts";

export type Work = {
  readonly key: string;
  readonly kind: "command" | "subagent";
  readonly name: string | null;
  readonly startedAtMilliseconds: number;
};

export type WorkCall = { readonly id: string; readonly name: string };

export type OpenWorks = { readonly calls: readonly WorkCall[]; readonly works: readonly Work[] };

export type WorkChange =
  | { readonly kind: "called"; readonly calls: readonly WorkCall[] }
  | { readonly kind: "answered"; readonly calls: readonly string[]; readonly work: Work | null; readonly nameOfCall: boolean; readonly stopped: readonly string[] }
  | { readonly kind: "told"; readonly keys: readonly string[]; readonly hasEnded: boolean }
  | { readonly kind: "unknown" };

const mostCalls = 50;

const without = (works: readonly Work[], keys: readonly string[]): readonly Work[] => (works.some(({ key }) => keys.includes(key)) ? works.filter(({ key }) => !keys.includes(key)) : works);

// Null means that the works aren't known anymore.
export function afterWork({ calls, works }: OpenWorks, change: WorkChange): OpenWorks | null {
  if (change.kind === "unknown") return null;
  if (change.kind === "called") return { calls: [...calls.filter(({ id }) => !change.calls.some((call) => call.id === id)), ...change.calls].slice(-mostCalls), works };
  if (change.kind === "told") {
    if (!works.some(({ key }) => change.keys.includes(key))) return { calls, works };
    return change.hasEnded ? { calls, works: without(works, change.keys) } : null;
  }
  const { work } = change;
  const call = calls.find(({ id }) => change.calls.includes(id));
  const left = without(works, change.stopped);
  const isNew = work !== null && !left.some(({ key }) => key === work.key);
  return { calls: call ? calls.filter(({ id }) => !change.calls.includes(id)) : calls, works: isNew ? [...left, { ...work, name: work.name ?? (change.nameOfCall ? (call?.name ?? null) : null) }] : left };
}

export type Doing = "command" | "reading" | "editing" | "searching" | "web" | "message" | "tool";

// Without a call that runs, the model thinks.
export type TurnRead = { readonly kind: "ended" } | { readonly kind: "running"; readonly calls: readonly { readonly id: string; readonly doing: Doing }[] };

export type Written = { readonly kind: "received" | "reply"; readonly atMilliseconds: number; readonly text: string };

export type Answer = { readonly entry: string; readonly atMilliseconds: number };

export type News = { readonly written: readonly Written[]; readonly answer: Answer | null };

export type BackgroundReading = {
  readonly conversation: string;
  readonly position: string | null;
  readonly provenAtMilliseconds: number;
  readonly calls: readonly WorkCall[];
  readonly works: readonly Work[];
  // What the last answer that was read says. Null until there is one in this session.
  readonly used?: ModelAndEffort | null;
  // It isn't saved, so nobody knows it after a restart until the next step.
  readonly turn?: TurnRead | null;
};

export type BackgroundStep = ({ readonly kind: "read"; readonly reading: BackgroundReading; readonly hasMore: boolean } & Partial<News>) | { readonly kind: "notKnown" };

export type NewConversation = { readonly conversation: string; readonly createdAtMilliseconds: number };

export interface Background {
  // False for an agent whose files don't say which works are running. For it the app knows only that nothing runs, when the agent is stopped.
  readonly tellsWorks?: false;
  endOf(folder: string, conversation: string): Promise<string | null>;
  read(folder: string, from: BackgroundReading): Promise<BackgroundStep>;
  createdAfter(folder: string, milliseconds: number): Promise<readonly NewConversation[]>;
}

export interface Rest {
  restingSince(folder: string, conversation: string): Promise<number | null>;
  receivedAfter(folder: string, conversation: string, milliseconds: number): Promise<readonly string[]>;
}

export type OpenSession = {
  readonly id: number;
  readonly bot: number;
  readonly agent: string;
  readonly folder: string;
  readonly conversation: string | null;
  readonly provenAtMilliseconds: number;
};

export interface BackgroundStore {
  openSessions(): readonly OpenSession[];
  saved(session: number): BackgroundReading | null;
  save(session: number, reading: BackgroundReading | null): void;
}
