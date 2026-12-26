import type { BoxHeld, BotQueue, OpenDelivery, ReleasePairRequest, TeamPause, WaitReason } from "../../contract/queue.ts";
import { hourText, longText } from "../list/time.ts";
import type { Tone } from "./text.ts";

type Simple = Exclude<WaitReason["kind"], "boxMayHaveText" | "terminal" | "tooEarly" | "limit" | "limitOfPair" | "pairHeld">;
type TerminalProblem = Extract<WaitReason, { readonly kind: "terminal" }>["because"];

const longestText = 300;
const unknownReason = "It waits for a reason that this page doesn't know. Load the page again.";
const day = 24 * 60 * 60_000;

const simple: Readonly<Record<Simple, string>> = {
  paused: "The team is paused.",
  botOff: "The bot is off.",
  botStarting: "The bot is starting.",
  inAnotherTurn: "The bot hasn't finished an earlier message.",
  working: "The agent is working.",
  questionOpen: "The agent has a question open. Answer in its terminal.",
  unknownStatus: "The app doesn't know what the agent is doing.",
  twoFailedTurns: 'The last two turns of this bot failed, so only what you write to it goes out. When one of your messages ends well, the others go too. Press "Go on" to let them go out before that.',
  inLine: "Other messages go first.",
  waitsTurn: "Another bot has the turn in the room.",
};

const terminals: Readonly<Record<TerminalProblem, string>> = {
  unreachable: "The machine of its terminal isn't connected.",
  notStartedAsAgent: "Its terminal didn't start as an agent.",
  ownedByAnotherServer: "Another server owns its terminal.",
  outlivesItsProgram: "Its terminal stays open after its agent ends.",
  programNotRunning: "Its agent isn't running.",
  unknown: "The app doesn't know enough about its terminal.",
  anotherTerminal: "Its terminal isn't the one that the app opened.",
};

const boxes: Readonly<Record<BoxHeld, string>> = {
  stopped: "The agent was stopped, and its message box may have the stopped message.",
  "typed text": "Its message box may have typed text or an open menu.",
  "unconfirmed message": "Its message box may have a message that wasn't confirmed.",
};

export const states: Readonly<Record<OpenDelivery["state"], { readonly text: string; readonly tone: Tone }>> = {
  waiting: { text: "Waiting", tone: "waits" },
  sending: { text: "Being sent", tone: "starting" },
  arrived: { text: "With the bot", tone: "working" },
  unconfirmed: { text: "Not confirmed", tone: "error" },
};

export function timeText(milliseconds: number, now: number): string {
  const isNear = Math.abs(milliseconds - now) < day && new Date(milliseconds).getDate() === new Date(now).getDate();
  return isNear ? hourText(milliseconds) : longText(milliseconds);
}

export const boxText = (because: BoxHeld): string => boxes[because] ?? "Its message box may have text.";

export const emptyText = (address: string): string => `Before you press this, look at the terminal ${address}: erase any text in its message box, and close any open menu. Text that stays there goes out together with the next message.`;

const mayHave: Readonly<Record<BoxHeld, string>> = {
  stopped: "the stopped message",
  "typed text": "text",
  "unconfirmed message": "the message that wasn't confirmed",
};

export type HeldText = { readonly first: string; readonly next: string; readonly care: string };

// What the first message that the box holds says, beside its buttons.
export const heldText = (because: BoxHeld, name: string): HeldText => ({
  first: `Not sent yet. Look at the terminal of ${name} first.`,
  next: `Its message box may still have ${mayHave[because] ?? "text"}. Erase it and close any open menu, then press "The box is empty", and this message goes.`,
  care: "Text that stays there goes out together with this message.",
});

export const heldDelivery = <One extends Pick<OpenDelivery, "state" | "waitsBecause">>(deliveries: readonly One[]): One | null => deliveries.find(({ state, waitsBecause }) => state === "waiting" && waitsBecause?.kind === "boxMayHaveText") ?? null;

export function waitText(reason: WaitReason, now: number): string {
  switch (reason.kind) {
    case "boxMayHaveText":
      return "The message box of the bot may have text.";
    case "terminal":
      return terminals[reason.because] ?? unknownReason;
    case "tooEarly":
      return `The app tries again at ${timeText(reason.untilMilliseconds, now)}.`;
    case "limit":
      return reason.untilMilliseconds === null ? "The limit of its agent ended, and the bots go on one at a time." : `Its agent reached its limit. It goes out at ${timeText(reason.untilMilliseconds, now)}.`;
    case "limitOfPair":
      return `These two bots wrote too many messages in the last hour. It can go out at ${timeText(reason.untilMilliseconds, now)}.`;
    case "pairHeld":
      return `These two bots wrote too many messages, so the app holds what they write to each other since ${timeText(reason.sinceMilliseconds, now)}. Write to one of them or press "Release", and they go on.`;
    default:
      return simple[reason.kind] ?? unknownReason;
  }
}

export type DeliveryText = { readonly state: string; readonly tone: Tone; readonly author: string; readonly text: string; readonly notes: readonly string[] };

const authors = { user: "You", app: "The app" } as const;

function lastTry({ reason, tries, state }: OpenDelivery): string | null {
  if (reason === null) return null;
  return state === "waiting" && tries > 0 ? `Tried ${tries === 1 ? "once" : `${tries} times`}. The last answer: ${reason}` : `Reason: ${reason}`;
}

export function deliveryText(delivery: OpenDelivery, now: number): DeliveryText {
  const { state, author, roomName, text, createdAtMilliseconds, waitsBecause, nextTryAtMilliseconds, waysOut } = delivery;
  const name = author.kind === "bot" ? author.name : authors[author.kind];
  return {
    state: states[state].text,
    tone: states[state].tone,
    author: `${name}${roomName === null ? "" : ` in ${roomName}`} · ${timeText(createdAtMilliseconds, now)}`,
    text: text.length < longestText ? text : `${text}…`,
    notes: [
      waitsBecause && waitText(waitsBecause, now),
      state === "waiting" && !waitsBecause ? "It goes out next." : null,
      state === "unconfirmed" ? "The bot may have received it. Look at its terminal." : null,
      waysOut.includes("newTerminal") ? "The next messages wait until it is confirmed, or until you turn the bot off and on again." : null,
      state !== "waiting" && nextTryAtMilliseconds !== null ? `The app tries again at ${timeText(nextTryAtMilliseconds, now)}.` : null,
      lastTry(delivery),
    ].filter((note) => note !== null),
  };
}

export const messagesText = (count: number): string => `${count} ${count === 1 ? "message" : "messages"}`;

export function hiddenText({ waiting, deliveries }: BotQueue): string | null {
  const hidden = waiting - deliveries.filter(({ state }) => state === "waiting").length;
  return hidden > 0 ? `${messagesText(hidden)} more ${hidden === 1 ? "waits" : "wait"}.` : null;
}

export function pauseText({ because, sinceMilliseconds }: TeamPause, now: number): string {
  const since = timeText(sinceMilliseconds, now);
  if (because === "firstStart") return `Paused since ${since}, because messages were already waiting when the app began to deliver them. They may be old: cancel the ones that you don't want.`;
  return `Paused since ${since}. The bots end what they are doing, and nothing else goes out.`;
}

export const goOnText = ({ willGoOut }: TeamPause): string => (willGoOut ? `Resume and send ${messagesText(willGoOut)}` : "Resume");

// The button of the bar. It says how many messages go out before the user presses it.
export const pauseButtonOf = (pause: TeamPause | null): { readonly text: string; readonly label: string; readonly tip: string } => (pause ? { text: "Resume", label: "Resume messages", tip: pause.willGoOut ? goOnText(pause) : "Resume messages" } : { text: "Pause", label: "Pause messages", tip: "Pause messages" });

const goneText = "This message isn't in the list anymore. Look at the bot before you decide.";

export function sendAgainText(delivery: OpenDelivery | null): string {
  if (!delivery) return goneText;
  if (!delivery.waysOut.includes("sendAgain")) return "This message isn't in doubt anymore, so it can't be sent again.";
  const twice = "The bot may have received this message already. If it did, it receives it twice.";
  return delivery.waysOut.includes("newTerminal") ? `${twice} The new one waits until you look at the terminal and say that its message box is empty.` : twice;
}

export function giveUpText(delivery: OpenDelivery | null): string {
  if (!delivery) return goneText;
  return delivery.waysOut.includes("giveUp") ? "The app stops trying, and the message ends as failed." : "The app isn't waiting for another try of this message, so there is nothing to give up.";
}

export function heldPairOf({ author, waitsBecause }: OpenDelivery): ReleasePairRequest | null {
  return author.kind === "bot" && waitsBecause?.kind === "pairHeld" ? { other: author.bot, heldAtMilliseconds: waitsBecause.sinceMilliseconds } : null;
}

export function cancelText(delivery: OpenDelivery | null): string {
  if (!delivery) return "This message isn't in the list anymore. The bot may have received it already.";
  const { state, waysOut } = delivery;
  if (state === "sending") return "The app is sending it to the bot now, so it can't be cancelled.";
  if (state === "arrived") return "The bot already received it, so it can't be cancelled.";
  if (state === "waiting") return "The bot won't receive it.";
  const inDoubt = "The app stops waiting for its confirmation. The bot may have received it";
  return waysOut.includes("newTerminal") ? `${inDoubt}, and the next messages wait until you say that its message box is empty.` : `${inDoubt}.`;
}
