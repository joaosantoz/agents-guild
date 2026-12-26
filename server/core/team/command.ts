import type { BoardStore } from "../ports/board.ts";
import type { NoteStore } from "../ports/notes.ts";
import type { RoomStore } from "../ports/rooms.ts";
import type { ListedUserMessage } from "../ports/user-approvals.ts";
import type { BotMessage, Store } from "../ports/store.ts";
import { type BotStarts } from "./bot-starts.ts";
import { type BoardAction, type BoardAnswer, createBoardCommand } from "./board-command.ts";
import { createBoard } from "./board.ts";
import type { Caller } from "./callers.ts";
import type { CheckWorktrees } from "./check-worktrees.ts";
import { type AnsweredAction, createAnsweredCommand, createResultCommand, type ResultAction, type ResultAnswer } from "./result-command.ts";
import type { createResults } from "./run-results.ts";
import { createStartBotCommand, noteOfState, type StartBotAction, type StartBotAnswer } from "./start-bot-command.ts";
import { createStopCommand, type StopAction, type StopAnswer } from "./stop-command.ts";
import { createTeamChangeCommand, type KnownLooks, type TeamAction, type TeamAnswer } from "./team-command.ts";
import { createStartCommand, type StartAction, type StartAnswer } from "./start-command.ts";
import { createNoteCommand, type NoteAction, type NoteAnswer } from "./notes.ts";
import type { ReminderAction, ReminderAnswer } from "./own-reminders.ts";
import { createRoomCommand, type RoomAction, type RoomAnswer } from "./room-command.ts";
import { createModelCommand, type ModelAction, type ModelAnswer } from "./model-command.ts";
import type { ModelChanges } from "./model-changes.ts";
import type { LiveTeam } from "./live.ts";
import type { TeamQueue } from "./team-queue.ts";
import { problemWithText } from "./text.ts";
import type { UsageAction, UsageCommand, UsageCommandAnswer } from "./usage-command.ts";
import { waitText } from "./wait-text.ts";

type MessageAction =
  | { readonly kind: "bots" }
  | { readonly kind: "message"; readonly to: readonly string[]; readonly text: string }
  | { readonly kind: "list" }
  | { readonly kind: "listOfUser"; readonly room: string | null }
  | { readonly kind: "cancel"; readonly message: number };

export type Action = MessageAction | BoardAction | ResultAction | AnsweredAction | StartAction | StartBotAction | StopAction | ModelAction | TeamAction | NoteAction | ReminderAction | RoomAction | UsageAction;

export type Answer =
  | { readonly kind: "bots"; readonly bots: readonly { readonly name: string; readonly agent: string; readonly description: string; readonly isOn: boolean; readonly note?: string }[] }
  | { readonly kind: "saved"; readonly message: number; readonly deliveries: BotMessage["deliveries"] }
  | { readonly kind: "messages"; readonly messages: readonly BotMessage[] }
  | { readonly kind: "messagesOfUser"; readonly messages: readonly ListedUserMessage[] }
  | { readonly kind: "cancelled"; readonly bots: readonly string[] }
  | BoardAnswer
  | ResultAnswer
  | StartAnswer
  | StartBotAnswer
  | StopAnswer
  | ModelAnswer
  | TeamAnswer
  | NoteAnswer
  | ReminderAnswer
  | RoomAnswer
  | UsageCommandAnswer;

export type CommandParts = {
  readonly store: Pick<Store, "botsBeside" | "rolesFor" | "saveMessage" | "messagesOf" | "cancelMessage">;
  readonly board: BoardStore;
  readonly notes: NoteStore;
  readonly results: Pick<ReturnType<typeof createResults>, "give" | "closeAnswered">;
  readonly starts: BotStarts;
  readonly worktrees: Pick<CheckWorktrees, "find">;
  readonly rooms: Pick<RoomStore, "roomsOf" | "writeAsBot">;
  readonly usage: UsageCommand;
  readonly looks: KnownLooks;
  // The command as a bot runs it, with its path in quotes.
  readonly team: string;
  readonly now: () => number;
  // Without them, no bot starts or describes another, and without the first one none stops another.
  readonly live?: Pick<LiveTeam, "startAsBot" | "stopAsBot" | "describeAsBot" | "changeCategoriesAsBot" | "chooseLookAsBot" | "chooseLeadAsBot" | "bots">;
  // Without them, no bot reads or changes a model.
  readonly models?: Pick<ModelChanges, "changeAsBot" | "modelsFor" | "readOptionsFor"> | null;
  // Without it, no bot sets a reminder.
  readonly reminders?: ((session: number, action: ReminderAction) => ReminderAnswer | null) | null;
  readonly wait?: (milliseconds: number) => Promise<void>;
  readonly queue?: Pick<TeamQueue, "whyWaits"> & { readonly changed: () => void };
};

export type TeamCommand = (caller: Promise<Caller | null>, action: Action) => Promise<Answer>;

const listed = 20;
const listedOfUser = 10;
const refused = (reason: string): Answer => ({ kind: "refused", reason });
const notABot = refused("This command works only in the terminal of a bot of this team that is on.");
const unknownCaller = refused("The server couldn't find out which bot is calling. Nothing was saved. Try again.");

export function createTeamCommand({ store, board, notes, rooms, results, starts, usage, looks, team, worktrees, now, live, models, reminders, queue, wait }: CommandParts): TeamCommand {
  const onBoard = createBoardCommand(board, createBoard(board, now));
  const onResult = createResultCommand(board, results, worktrees);
  const onAnswered = createAnsweredCommand(board, results);
  const onStart = createStartCommand(board, starts, team);
  const onStartBot = live && wait ? createStartBotCommand({ store, live, wait }) : null;
  const onStop = live ? createStopCommand({ store, live }) : null;
  const onModel = models ? createModelCommand({ models, team }) : null;
  const onTeam = createTeamChangeCommand({ store, live, team, looks });
  const onNotes = createNoteCommand(notes, now, team);
  const inRooms = createRoomCommand(rooms, now, team);

  function withReasons(message: number, deliveries: BotMessage["deliveries"]): BotMessage["deliveries"] {
    const reasons = deliveries.some(({ state }) => state === "waiting") ? queue?.whyWaits(message) : undefined;
    return deliveries.map((delivery) => {
      const reason = delivery.state === "waiting" ? reasons?.get(delivery.bot) : undefined;
      return reason ? { ...delivery, reason: waitText(reason) } : delivery;
    });
  }

  function send(session: number, to: readonly string[], text: string): Answer {
    const problem = problemWithText(text);
    if (problem) return refused(problem);
    const saved = store.saveMessage({ session, to, text }, now());
    if (saved.kind === "sessionEnded") return notABot;
    if (saved.kind === "itself") return refused("A bot can't write to itself. Nothing was saved.");
    if (saved.kind === "botNotFound") return refused(`There is no bot ${saved.name} in this project. Nothing was saved.`);
    if (saved.kind === "botArchived") return refused(`${saved.name} is archived, so it receives no messages. Only the user can bring it back. Nothing was saved.`);
    const answer = { ...saved, deliveries: withReasons(saved.message, saved.deliveries) };
    queue?.changed();
    return answer;
  }

  function cancel(session: number, message: number): Answer {
    const cancelled = store.cancelMessage(session, message, now());
    queue?.changed();
    if (cancelled.kind === "notFound") return refused(`You have no message ${message}.`);
    return cancelled.bots.length ? cancelled : refused(`Message ${message} no longer waits, so it can't be cancelled.`);
  }

  function startCard(session: number, action: StartAction): Answer {
    const answer = onStart(session, action) ?? notABot;
    if (answer.kind === "cardStarted") queue?.changed();
    return answer;
  }

  function botsFor(session: number): Answer {
    const states = new Map(live?.bots().map(({ id, state }) => [id, state]));
    return {
      kind: "bots",
      bots: store.botsBeside(session).filter(({ archivedAtMilliseconds }) => archivedAtMilliseconds === null).map(({ id, name, agent, description, isOn }) => {
        const note = noteOfState(states.get(id));
        return { name, agent, description, isOn, ...(note && { note }) };
      }),
    };
  }

  function listOfUser(session: number, room: string | null): Answer {
    const messages = board.messagesOfUser(session, room, listedOfUser);
    if (messages === "notMember") return refused(`You aren't in a room with this name. To see your rooms, run: ${team} room list`);
    return messages ? { kind: "messagesOfUser", messages } : notABot;
  }

  async function answerTo(session: number, action: Action): Promise<Answer> {
    if (action.kind === "bots") return botsFor(session);
    if (action.kind === "list") return { kind: "messages", messages: store.messagesOf(session, listed).map((message) => ({ ...message, deliveries: withReasons(message.id, message.deliveries) })) };
    if (action.kind === "listOfUser") return listOfUser(session, action.room);
    if (action.kind === "cancel") return cancel(session, action.message);
    if (action.kind === "listNotes" || action.kind === "addNote" || action.kind === "removeNote" || action.kind === "listRemovedNotes" || action.kind === "editNote" || action.kind === "restoreNote") return onNotes(session, action) ?? notABot;
    if (action.kind === "closeQuestion") return onAnswered(session, action) ?? notABot;
    if (action.kind === "giveResult") return (await onResult(session, action)) ?? notABot;
    if (action.kind === "startCard") return startCard(session, action);
    if (action.kind === "startBot") return onStartBot ? ((await onStartBot(session, action)) ?? notABot) : refused("The server doesn't follow the bots now. Nothing was started.");
    if (action.kind === "stopBot") return onStop ? ((await onStop(session, action)) ?? notABot) : refused("The server doesn't follow the bots now. Nothing was stopped.");
    if (action.kind === "showModels" || action.kind === "changeModel") return onModel ? ((await onModel(session, action)) ?? notABot) : refused("The server doesn't follow the bots now. Nothing was changed.");
    if (action.kind === "showTeam" || action.kind === "describeBot" || action.kind === "changeCategories" || action.kind === "chooseLook" || action.kind === "chooseLead") return onTeam(session, action) ?? notABot;
    if (action.kind === "addReminder" || action.kind === "listReminders" || action.kind === "cancelReminder") return reminders ? (reminders(session, action) ?? notABot) : refused("The server doesn't follow the bots now. Nothing was changed.");
    if (action.kind === "listRooms" || action.kind === "writeInRoom") return inRooms(session, action) ?? notABot;
    if (action.kind === "readUsage") return (await usage(session, action)) ?? notABot;
    return action.kind === "message" ? send(session, action.to, action.text) : (onBoard(session, action) ?? notABot);
  }

  return async (calling, action) => {
    const caller = await calling.then(
      (found) => ({ session: found?.session ?? null }),
      () => null,
    );
    if (!caller) return unknownCaller;
    return caller.session === null ? notABot : answerTo(caller.session, action);
  };
}
