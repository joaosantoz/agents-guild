import type { BotStartRefusal } from "../ports/bot-orders.ts";
import { normalName } from "../ports/names.ts";
import type { Store } from "../ports/store.ts";
import type { LiveTeam } from "./live.ts";
import { whyOff } from "./notices.ts";
import type { BotState } from "./rules.ts";

export type StartBotAction = { readonly kind: "startBot"; readonly bot: string };

// What was seen of the bot after it opened. "opening" is all that the server knew at the end of the wait.
export type SeenAfterStart = "ready" | "waitsForUser" | "opening" | "off" | "notOpened";

export type StartBotAnswer = { readonly kind: "botStarted"; readonly bot: string; readonly now: SeenAfterStart } | { readonly kind: "refused"; readonly reason: string };

export type StartBotParts = { readonly store: Pick<Store, "botsBeside">; readonly live: Pick<LiveTeam, "startAsBot" | "bots">; readonly wait: (milliseconds: number) => Promise<void> };

type Result = Awaited<ReturnType<LiveTeam["startAsBot"]>>;
type Told = Exclude<Result["kind"], "turnedOn" | "callerNotFound" | "offByAnother" | "offByApp" | "limitOfBot" | "limitOfCaller">;

const looks = 40;
const lookInterval = 500;

const byUser = "Only the user can turn it on.";

const hourOf = (milliseconds: number) => new Date(milliseconds).toISOString();

const ofLimit = ({ kind, untilMilliseconds }: Extract<BotStartRefusal, { readonly untilMilliseconds: number }>, name: string) =>
  `${kind === "limitOfBot" ? `Bots already started ${name} 3 times in 1 hour.` : "Your bot already started others 20 times in 24 hours."} It can be started again after ${hourOf(untilMilliseconds)}.`;

const fixed = (name: string): Readonly<Record<Told, string>> => ({
  mayNotStart: "Your bot doesn't have the permission to start and stop bots, which only the user gives.",
  notFound: `There is no other bot ${name} in this project.`,
  itself: "A bot can't start itself.",
  beingRemoved: `${name} is being removed.`,
  botArchived: `${name} is archived. Only the user can bring it back.`,
  alreadyOn: `${name} is already on.`,
  neverOn: `${name} was never on. The first time, only the user can turn it on.`,
  offByUser: `The user turned ${name} off. ${byUser}`,
  stillClosing: `The terminal of ${name} is still closing. Try again in a minute.`,
  modelChanging: `${name} is being opened, or its model is being changed. Try again in a minute.`,
  agentNotConfigured: `The agent of ${name} isn't in the configuration of the app.`,
  folderMissing: `The folder of ${name} doesn't exist or can't be reached.`,
  nameInUse: `Another terminal has the name of the one of ${name}. The user has to close it.`,
  oldTerminal: `An old terminal of ${name} is still open. The user has to close it.`,
  agentInFolder: `Another agent is open in the folder of ${name}.`,
  conversationMissing: `The conversation that the user chose for ${name} wasn't found. ${byUser}`,
  conversationUnreadable: `The conversations of ${name} can't be read.`,
  conversationOpen: `The conversation of ${name} is open in another program.`,
  conversationNotChosen: `The folder of ${name} has old conversations, and the user didn't choose one yet. ${byUser}`,
  conversationNotOffered: `The conversation of ${name} can't be chosen now. ${byUser}`,
  conversationNotFound: `The conversation of ${name} wasn't found. ${byUser}`,
  conversationOfBot: `The conversation of ${name} is of another bot. ${byUser}`,
  confirmationNeeded: `The user has to confirm the conversation of ${name}. ${byUser}`,
});

// Null when it wasn't refused.
function refusalText(refusal: Result, name: string): string | null {
  if (refusal.kind === "turnedOn" || refusal.kind === "callerNotFound") return null;
  if (refusal.kind === "offByAnother") return `${refusal.name} stopped ${name}. Only the bot that stopped it or the user can turn it on.`;
  if (refusal.kind === "offByApp") return `${name} is off, because ${whyOff[refusal.reason]}. ${byUser}`;
  return "untilMilliseconds" in refusal ? ofLimit(refusal, name) : fixed(name)[refusal.kind];
}

const seenIn: Partial<Readonly<Record<BotState["kind"], SeenAfterStart>>> = { ready: "ready", asking: "waitsForUser", off: "off", turningOff: "off", removing: "off", stuck: "notOpened" };

export function createStartBotCommand({ store, live, wait }: StartBotParts) {
  async function seenAfterStart(bot: number, looksLeft = looks): Promise<SeenAfterStart> {
    const state = live.bots().find(({ id }) => id === bot)?.state;
    const seen = state ? seenIn[state.kind] : "off";
    if (seen || looksLeft === 0) return seen ?? "opening";
    await wait(lookInterval);
    return seenAfterStart(bot, looksLeft - 1);
  }

  return async (session: number, { bot: given }: StartBotAction): Promise<StartBotAnswer | null> => {
    const name = normalName(given);
    // An id that no bot has goes on, so that the permission is what is read first.
    const bot = store.botsBeside(session).find((other) => other.name === name)?.id ?? 0;
    const result = await live.startAsBot({ session, bot });
    if (result.kind === "callerNotFound") return null;
    const refusal = refusalText(result, name);
    return refusal === null ? { kind: "botStarted", bot: name, now: await seenAfterStart(bot) } : { kind: "refused", reason: `${refusal} Nothing was started.` };
  };
}

// What `guild bots` says after "on" or "off", when there is something to say.
export function noteOfState(state: BotState | undefined): string | null {
  if (state?.kind === "asking") return "waits for the user";
  if (state?.kind === "stuck") return "couldn't open";
  if (state?.kind !== "off") return null;
  if (state.stoppedBy) return `${state.stoppedBy.name} stopped it`;
  return state.reason === null || state.reason === "stopped by a bot" ? null : whyOff[state.reason];
}
