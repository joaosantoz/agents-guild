import type { CommandAnswer } from "../../contract/command.ts";

// The names of the fields that can be left out, at any depth.
type OptionalIn<Value> = Value extends readonly (infer Item)[]
  ? OptionalIn<Item>
  : Value extends object
    ? { [Name in keyof Value]-?: (undefined extends Value[Name] ? Name : never) | OptionalIn<Exclude<Value[Name], undefined>> }[keyof Value]
    : never;

// The types refuse these two lists when a name is missing.
const optional: Readonly<Record<OptionalIn<CommandAnswer>, true>> = { agentWithUntoldRequests: true, archived: true, conflicts: true, editedBy: true, isInQueue: true, note: true, pullRequests: true, recorded: true, reviewer: true, startedBy: true, waitingApproval: true, writtenNotTold: true };

const kinds: Readonly<Record<CommandAnswer["kind"], true>> = {
  alreadyInRoom: true,
  approvalRecorded: true,
  botDescribed: true,
  botStarted: true,
  botStopped: true,
  bots: true,
  cancelled: true,
  card: true,
  cardInEpic: true,
  cardSaved: true,
  cardStarted: true,
  cards: true,
  categoriesChanged: true,
  commented: true,
  epicSaved: true,
  epics: true,
  leadChosen: true,
  lookChosen: true,
  messages: true,
  messagesOfUser: true,
  modelAsked: true,
  models: true,
  noteAdded: true,
  noteAlreadyActive: true,
  noteAlreadyEdited: true,
  noteAlreadyRemoved: true,
  noteAlreadyThere: true,
  noteEdited: true,
  noteRemoved: true,
  noteRestored: true,
  notes: true,
  ownRooms: true,
  pullRequestTold: true,
  questionClosed: true,
  refused: true,
  reminderAdded: true,
  reminderAlreadyThere: true,
  reminderCancelled: true,
  reminders: true,
  removedNotes: true,
  resultSaved: true,
  saved: true,
  stale: true,
  team: true,
  usage: true,
  usageOfPeriod: true,
  writtenInRoom: true,
};

// The language looks for these two in any value: an await for "then", and JSON for "toJSON".
const canBeMissing = (name: string): boolean => name === "then" || name === "toJSON" || Object.hasOwn(optional, name);

const strict: ProxyHandler<object> = {
  get: (fields, name) => {
    if (typeof name === "string" && !(name in fields) && !canBeMissing(name)) throw new Error(`the answer has no ${name}`);
    return Reflect.get(fields, name);
  },
};

// A field that a text needs and that isn't there throws, so half an answer never becomes a text. A new field that no text uses is ignored.
export function answerIn(body: string): CommandAnswer {
  const answer = JSON.parse(body, (_name, value: unknown) => (typeof value === "object" && value !== null && !Array.isArray(value) ? new Proxy(value, strict) : value));
  if (!Object.hasOwn(kinds, answer.kind)) throw new Error("the kind of the answer isn't known");
  return answer;
}
