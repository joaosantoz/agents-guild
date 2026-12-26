import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { TeamAgent } from "../server/core/ports/agent.ts";
import type { TestContext } from "node:test";
import { createClaude } from "../server/adapters/claude/agent.ts";
import { createFolders } from "../server/adapters/files/folders.ts";
import { openTeam, type OpenTeam } from "../server/adapters/sqlite/team.ts";
import { type Address, formatAddress } from "../server/core/ports/address.ts";
import { type Conversations, type Entry, marksIn } from "../server/core/ports/conversations.ts";
import type { ReportedStatus, SendReport, Session, Terminal } from "../server/core/ports/terminals.ts";
import type { BackgroundView } from "../server/core/team/background.ts";
import { createDelivering, type Delivering, type DeliveringOptions } from "../server/core/team/delivering.ts";
import { createRoomLoop, type RoomLoop } from "../server/core/team/room-loop.ts";
import { createOpeningMenus } from "../server/core/team/opening-menus.ts";
import type { TeamRules } from "../server/core/ports/rooms.ts";
import { followLaterTexts, type LaterTexts } from "../server/core/team/later-texts.ts";
import type { Follower } from "../server/core/team/follower.ts";
import { deliveryRules } from "../server/core/team/queue.ts";
import { followReminders } from "../server/core/team/reminders.ts";
import { followSilentQuestions } from "../server/core/team/silent-questions.ts";
import { followResults } from "../server/core/team/result-turns.ts";
import { labelsOf } from "../server/core/team/rules.ts";
import { followLimitQuestions, type LimitQuestions } from "../server/core/team/limit-questions.ts";
import { followLongWaits, type LongWaits } from "../server/core/team/long-waits.ts";
import { createSendRecords } from "../server/core/team/send-records.ts";
import { createSessions, type Sessions } from "../server/core/team/sessions.ts";
import { createKeyHours, type KeyHours } from "../server/core/team/key-hours.ts";
import { createTeamQueue, type TeamQueue } from "../server/core/team/team-queue.ts";
import { rowsIn, temporaryFolder, writeIn } from "./team-folders.ts";
import { createImageRules } from "../server/core/team/images-text.ts";
import { FakeTerminals } from "./team-world.ts";

type Sent = { readonly to: string; readonly text: string; readonly onlyIfIdle: boolean; readonly onlyIfWorking?: true };
type State = ReportedStatus["state"];
type Told = Entry extends infer One ? (One extends Entry ? Omit<One, "id" | "atMilliseconds"> : never) : never;

export const complete: Told = { kind: "ended", how: "complete", reason: null, isTemporary: false };
export const failed = (isTemporary: boolean | "unknown"): Told => ({ kind: "ended", how: "failed", reason: "Example", isTemporary });
export const limited = (untilMilliseconds: number | null, model: string | null = null): Told => ({ ...failed(true), limit: { of: model === null ? "account" : "model", model, untilMilliseconds } }) as Told;
export const interrupted: Told = { kind: "ended", how: "interrupted", reason: null, isTemporary: false };

const settleOnce = async () => {
  for (let count = 0; count < 30; count += 1) await new Promise((resolve) => setImmediate(resolve));
};

export const emptyBox = "⏺ an old answer\n────────\n❯\n────────\n  ? for shortcuts\n";
export const boxWithText = emptyBox.replace("❯", "❯ a draft");

class TypingTerminals extends FakeTerminals {
  sent: readonly Sent[] = [];
  reads = 0;
  screensRead = 0;
  onScreen: () => void = () => undefined;
  onSend: (sent: Sent) => Promise<SendReport> = async () => ({ kind: "started" });

  override async read(address: Address): Promise<Terminal | null> {
    this.reads += 1;
    return super.read(address);
  }

  override async screen(address: Address): Promise<string> {
    this.screensRead += 1;
    this.onScreen();
    return this.screens.get(formatAddress(address)) ?? emptyBox;
  }

  async send(address: Address, text: string, { onlyIfIdle, onlyIfWorking = false }: { readonly onlyIfIdle: boolean; readonly onlyIfWorking?: boolean }): Promise<SendReport> {
    const sent = { to: formatAddress(address), text, onlyIfIdle, ...(onlyIfWorking && { onlyIfWorking }) };
    this.sent = [...this.sent, sent];
    return this.onSend(sent);
  }
}

export async function deliveringWorld(context: TestContext, names: readonly string[] = ["ant", "bay", "cod"], rules: TeamRules = deliveryRules, agent: TeamAgent = createClaude(["claude"])) {
  const folder = temporaryFolder(context);
  const clock = { now: 1_000_000_000 };
  const terminals = new TypingTerminals();
  const menus = createOpeningMenus(() => clock.now);
  const shown = () => menus.shownIn(terminals.live());
  const talks = new Map<string, Entry[]>();
  const errors: string[] = [];
  const recordErrors: unknown[] = [];
  const typed = new Set<string>();
  const uses = new Map<string, number>();
  const boxes: { of: DeliveringOptions["boxOf"]; release: (address: string, createdAtMilliseconds: number) => void; hold: (session: Session) => void } = { hold: (session) => opened().sessions.saveBox(session, "stopped"), release: () => undefined, of: ({ address }) => ({ wasStopped: false, hasTypedText: typed.has(formatAddress(address)), uses: uses.get(formatAddress(address)) ?? 0 }) };
  // What the agent has in its line, by mark. `elsewhere` has the messages that went to another conversation, and `asks` the bots with a question that only the app knows.
  const early = { line: new Set<string>(), elsewhere: new Map<string, "enteredTurn" | "beganTurn">(), asks: new Set<number>(), looks: 0, fails: false, isDeleted: false };
  const broken = { conversations: false };
  const during = { read: (): unknown => null, search: (): unknown => null };
  const files: { digestOf: (folder: string) => string | null | Promise<string | null> } = { digestOf: () => null };
  // The folders are real, so their answer can take longer than the turns of the event loop that are waited for.
  const asked = new Set<Promise<unknown>>();
  const settle = async () => {
    await settleOnce();
    while (asked.size) {
      await Promise.allSettled(asked);
      await settleOnce();
    }
  };
  const timers = new Set<{ readonly at: number; readonly run: () => void }>();
  let marks = 0;
  let team: OpenTeam | null = null;
  let delivering: Delivering | null = null;
  let actions: TeamQueue | null = null;
  let keyHours: KeyHours | null = null;
  let followWaits: (() => LongWaits) | null = null;
  let roomLoop: RoomLoop | null = null;
  let laterTexts: LaterTexts | null = null;
  let results: Follower | null = null;
  let reminders: Follower | null = null;
  let silentQuestions: Follower | null = null;
  let limitQuestions: LimitQuestions | null = null;
  let liveSessions: Sessions | null = null;
  const link = { isConnected: true };
  const awake = { since: -Infinity };
  const resting = { cached: new Set<number>(), look: async (bot: number): Promise<boolean> => resting.cached.has(bot) };
  const isAtRest = (bot: number) => resting.cached.has(bot);
  const ended = { bots: new Set<number>(), asked: 0, look: async (bot: number): Promise<boolean> => ended.bots.has(bot) };
  const works = { running: new Map<number, readonly string[] | null>(), startedAtMilliseconds: 0, look: (_bot: number): void => undefined };
  const viewOf = (bot: number): BackgroundView => {
    const keys = works.running.get(bot);
    return keys === null ? { kind: "notKnown" } : { kind: "known", total: keys?.length ?? 0, works: (keys ?? []).map((name) => ({ kind: "command", name, startedAtMilliseconds: works.startedAtMilliseconds })), keys: keys ?? [] };
  };
  const released: string[] = [];
  let changes = 0;
  let runs = 0;
  let lates = 0;

  const talk = (place: string) => talks.get(place) ?? talks.set(place, []).get(place) ?? assert.fail();
  const requireReadable = () => assert.ok(!broken.conversations, "the conversation can't be read");
  // A bot can go on in a conversation of an older folder, so each search has to name it.
  const requireLast = (place: string, last: string | null | undefined) => {
    const bot = names.findIndex((name) => join(folder, name) === place) + 1;
    assert.equal(last, opened().sessions.lastConversation(bot), "the search names the last conversation of the bot");
  };
  const conversations: Conversations = {
    exists: async () => !early.isDeleted,
    earlyPlaceOf: async (place, conversation, mark, position) => {
      early.looks += 1;
      if (early.fails || early.isDeleted) throw new Error("the conversation can't be read");
      const other = early.elsewhere.get(mark);
      if (conversation === "elsewhere") return other ? { kind: other, atMilliseconds: clock.now } : { kind: "notKnown" };
      const entry = talk(place).slice(Number(position ?? 0)).find((one) => one.kind === "received" && marksIn(one.text).includes(mark));
      if (entry?.kind === "received") return { kind: entry.enteredTurn ? "enteredTurn" : "beganTurn", atMilliseconds: entry.atMilliseconds };
      return early.line.has(mark) ? { kind: "waitsInAgent", atMilliseconds: clock.now } : { kind: "notKnown" };
    },
    readPage: () => assert.fail(),
    positionOf: () => assert.fail(),
    find: async (place, mark, _since, last) => {
      requireReadable();
      requireLast(place, last);
      if (early.elsewhere.has(mark)) return { conversation: "elsewhere", position: "0", arrivedAtMilliseconds: clock.now };
      const entries = talk(place);
      const index = entries.findIndex((entry) => entry.kind === "received" && marksIn(entry.text).includes(mark));
      return index === -1 ? null : { conversation: `talk of ${place}`, position: String(index), arrivedAtMilliseconds: entries[index]?.atMilliseconds ?? 0 };
    },
    findReceipt: async (place, receipt, _givenAt, last) => {
      requireReadable();
      requireLast(place, last);
      during.search();
      const entries = talk(place);
      const index = entries.findIndex((entry) => entry.kind === "receipt" && entry.receipt === receipt);
      return index === -1 ? null : { conversation: `talk of ${place}`, position: String(index), arrivedAtMilliseconds: entries[index]?.atMilliseconds ?? 0 };
    },
    read: async (place, _conversation, position) => {
      requireReadable();
      during.read();
      const entries = talk(place);
      const startsAgain = Number(position) > entries.length;
      const first = startsAgain ? 0 : Number(position);
      const end = Math.min(first + 2, entries.length);
      return { entries: entries.slice(first, end), position: String(end), startsAgain, hasMore: end < entries.length };
    },
  };

  const after = (milliseconds: number, run: () => void) => {
    const timer = { at: clock.now + milliseconds, run };
    timers.add(timer);
    return () => void timers.delete(timer);
  };
  const opened = () => team ?? assert.fail();
  const loop = () => delivering ?? assert.fail();
  const nameOf = (bot: number) => names[bot - 1] ?? assert.fail();
  const placeOf = (bot: number) => join(folder, nameOf(bot));

  const changed = () => {
    changes += 1;
    roomLoop?.ask();
  };

  async function start(): Promise<void> {
    team = await openTeam({ rules, folder: join(folder, "team"), now: () => clock.now });
    const { id, store, sessions, queue } = team;
    const real = createFolders();
    const realPath = (place: string) => {
      const answer = real.realPath(place);
      asked.add(answer);
      void answer.catch(() => undefined).then(() => asked.delete(answer));
      return answer;
    };
    const folders = { ...real, realPath, digestOf: async (place: string) => files.digestOf(place) };
    const programs = new Map([["claude", { agent, conversations }]]);
    const live = createSessions({ team: id, store, sessions, models: team.models, terminals, folders, agents: [agent], programs, now: () => clock.now, newConversation: () => assert.fail() });
    liveSessions = live;
    const rooms = createRoomLoop({ store: team.roomTurns, isPaused: () => queue.paused() !== null, bot: sessions.bot, terminals: shown, isConnected: () => link.isConnected, isAtRest, now: () => clock.now, after, wake: (bot) => delivering?.look(bot), onChange: () => void (changes += 1), onError: (error) => void errors.push(String(error)) });
    roomLoop = rooms;
    const sight = { team: id, live, programs, isAtRest, rooms: rooms.sight, awakeSince: () => awake.since, backgroundOf: viewOf, boxOf: (session: Session) => boxes.of(session) };
    delivering = createDelivering({
      ...sight, live, sessions, queue, terminals, menus, folders,
      records: createSendRecords({ store: team.sendRecords, pageUse: () => ({ visits: [], resizedAtMilliseconds: [], inputs: { wheel: { count: 1, firstAtMilliseconds: 7, lastAtMilliseconds: 7 } } }), boxOf: sight.boxOf, now: () => clock.now, onError: (error) => void recordErrors.push(error) }),
      asksUser: (bot) => early.asks.has(bot),
      lookForRest: (bot) => resting.look(bot),
      lookForWorks: async (bot) => works.look(bot),
      stopAskedFor: team.turnStops.lastOf,
      box: { released: (session, terminal) => (actions ?? assert.fail()).boxReleased(session, terminal), held: (terminal) => boxes.hold(terminal) },
      now: () => clock.now,
      after,
      newMark: () => `m${(marks += 1)}`,
      onError: (bot, error) => void errors.push(`${bot} ${error instanceof Error ? error.message : String(error)}`),
      onChange: changed,
    });
    const hours = createKeyHours({ save: (session, atMilliseconds) => sessions.saveKeys(session, atMilliseconds), onError: (error) => void errors.push(`keys ${error instanceof Error ? error.message : String(error)}`) });
    keyHours = hours;
    actions = createTeamQueue({
      keyHours: hours,
      images: createImageRules("/images", ["claude"]),
      sight, sessions, queue, delivering,
      terminals: shown,
      release: (address, createdAtMilliseconds) => {
        released.push(address);
        boxes.release(address, createdAtMilliseconds);
      },
      onChange: changed,
      now: () => clock.now,
      newRun: () => `run${(runs += 1)}`,
      after,
    });
    const { changed: queueChanged } = actions;
    limitQuestions = followLimitQuestions({ sight, queue, sessions, live, background: { viewOf, lookNow: async () => undefined }, terminals, listed: shown, isConnected: () => link.isConnected, lastKeyOf: hours.lastOf, now: () => clock.now, after, onChange: changed, onSettled: (bot) => delivering?.look(bot), onError: (bot, error) => void errors.push(`limit ${bot} ${error instanceof Error ? error.message : String(error)}`) });
    laterTexts = followLaterTexts({ store: team.laterTexts, awakeSince: () => awake.since, sessions, programs, background: { viewOf, isAtRest }, terminals: shown, isConnected: () => link.isConnected, now: () => clock.now, after, onSettled: queueChanged, onError: (bot, error) => void errors.push(`later ${bot} ${error instanceof Error ? error.message : String(error)}`) });
    results = followResults({ store: team.board, team: "/t/bin/guild", sessions, programs, background: { isAtRest }, terminals: shown, isConnected: () => link.isConnected, now: () => clock.now, after, onSettled: queueChanged, onError: (bot, error) => void errors.push(`result ${bot} ${error instanceof Error ? error.message : String(error)}`) });
    reminders = followReminders({ store: team.board, team: "/t/bin/guild", programs, awakeSince: () => awake.since, sessions, background: { isAtRest, viewOf }, terminals: shown, isConnected: () => link.isConnected, now: () => clock.now, after, onSettled: queueChanged, onError: (bot, error) => void errors.push(`reminder ${bot} ${error instanceof Error ? error.message : String(error)}`) });
    silentQuestions = followSilentQuestions({ store: team.board, sessions, background: { isAtRest, viewOf }, terminals: shown, isConnected: () => link.isConnected, now: () => clock.now, after, onSettled: queueChanged, onError: (bot, error) => void errors.push(`silent ${bot} ${error instanceof Error ? error.message : String(error)}`) });
    followWaits = () => followLongWaits({ sight, sessions, queue, terminals: shown, isConnected: () => link.isConnected, hasEnded: (bot) => {
      ended.asked += 1;
      return ended.look(bot);
    }, now: () => clock.now, after, onTold: queueChanged, onLate: () => void (lates += 1), onError: (error) => void errors.push(String(error)) });
  }

  async function stop(): Promise<void> {
    roomLoop?.stop();
    laterTexts?.stop();
    results?.stop();
    reminders?.stop();
    silentQuestions?.stop();
    limitQuestions?.stop();
    keyHours?.save();
    await loop().stop();
    timers.clear();
    await opened().close();
    team = null;
  }

  function openBot(bot: number): void {
    const session = opened().sessions.begin(bot, `talk of ${placeOf(bot)}`, clock.now);
    const terminal = terminals.add({ labels: labelsOf(opened().id, session), command: ["claude"], foregroundProgram: "claude", directory: placeOf(bot), status: { state: "idle", program: "claude", blockedKind: null, message: null }, statusChangedAtMilliseconds: clock.now, turn: 1 });
    opened().sessions.locate(session, terminal.session);
  }

  await start();
  opened().store.createProject({ name: "one", cardPrefix: "ONE" });
  names.forEach((name, index) => {
    mkdirSync(join(folder, name));
    assert.equal(opened().store.createBot({ project: 1, name, agent: "claude", folder: join(folder, name), description: "", reusesFolder: false }, clock.now).kind, "created");
    openBot(index + 1);
  });
  context.after(async () => {
    if (team) await stop();
  });

  const path = join(folder, "team", "team.db");
  const terminalOf = (bot: number) => String(rowsIn(path, `select address from session where bot = ${bot} and ended_ms is null`).flat()[0]);
  const look = async (...bots: readonly number[]) => {
    bots.forEach((bot) => loop().look(bot));
    await settle();
  };
  const tell = (bot: number, ...entries: readonly Told[]) => void talk(placeOf(bot)).push(...entries.map((entry, index) => ({ ...entry, id: `${clock.now}/${talk(placeOf(bot)).length + index}`, atMilliseconds: clock.now }) as Entry));
  const status = (bot: number, state: State) => terminals.change(terminalOf(bot), { status: { state, program: "claude", blockedKind: null, message: null }, statusChangedAtMilliseconds: clock.now });

  return {
    placeOf, menus, shown, after, awake, clock, resting, ended, terminals, conversations, errors, recordErrors, typed, uses, boxes, early, broken, during, files, timers, start, stop, settle, look, tell, status, openBot, terminalOf, path,
    askRooms: async () => {
      roomLoop?.ask();
      await settle();
    },
    roomClock: () => (roomLoop ?? assert.fail()).clock(),
    limitQuestions: () => limitQuestions ?? assert.fail(),
    sessions: () => liveSessions ?? assert.fail(),
    works, viewOf, followLater: () => (laterTexts ?? assert.fail()).start(),
    followReminders: () => {
      (reminders ?? assert.fail()).start();
      (silentQuestions ?? assert.fail()).start();
    },
    followResults: () => (results ?? assert.fail()).start(),
    link, followWaits: () => (followWaits ?? assert.fail())(), team: opened, loop, released, changes: () => changes, lates: () => lates, queue: () => actions ?? assert.fail(), talk: (bot: number) => talk(placeOf(bot)),
    lookAtAll: async () => {
      loop().lookAtAll();
      await settle();
    },
    advance: async (milliseconds: number) => {
      const end = clock.now + milliseconds;
      for (;;) {
        const next = [...timers].filter(({ at }) => at <= end).toSorted((one, other) => one.at - other.at)[0];
        if (!next) break;
        clock.now = Math.max(clock.now, next.at);
        timers.delete(next);
        next.run();
        await settle();
      }
      clock.now = end;
    },
    receives: (bot: number) => {
      const text = terminals.sent.findLast(({ to }) => to === terminalOf(bot))?.text ?? assert.fail("nothing was sent");
      tell(bot, { kind: "received", text });
      status(bot, "working");
    },
    fromUser: (text: string, ...to: readonly number[]) => opened().queue.saveUserMessage({ project: 1, to, text }, clock.now),
    fromBot: (from: number, to: number, text = "hello") => opened().store.saveMessage({ session: Number(rowsIn(path, `select id from session where bot = ${from} and ended_ms is null`).flat()[0]), to: [nameOf(to)], text }, clock.now),
    states: () => rowsIn(path, "select state from delivery order by id").flat(),
    reasons: () => rowsIn(path, "select reason from delivery order by id").flat(),
    held: (bot: number) => rowsIn(path, `select held from session where bot = ${bot} order by id desc limit 1`).flat()[0],
    rows: (sql: string) => rowsIn(path, sql),
    write: (sql: string) => writeIn(path, sql),
  };
}
