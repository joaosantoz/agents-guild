import { doubtRestoredTries } from "./early-tries.ts";
import { randomUUID } from "node:crypto";
import { realpathSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { BackgroundStore } from "../../core/ports/background.ts";
import type { ResultStore } from "../../core/ports/results.ts";
import type { BoardStore } from "../../core/ports/board.ts";
import type { CheckRunStore } from "../../core/ports/check-runs.ts";
import type { CheckStore } from "../../core/ports/card-checks.ts";
import type { WaitStore } from "../../core/ports/card-waits.ts";
import type { ImageStore } from "../../core/ports/images.ts";
import type { InboxStore } from "../../core/ports/inbox.ts";
import type { BoardPageStore } from "../../core/ports/board-page.ts";
import type { QueueStore } from "../../core/ports/deliveries.ts";
import type { LaterTextStore } from "../../core/ports/later-texts.ts";
import type { RoomStore, TeamRules } from "../../core/ports/rooms.ts";
import type { RoomsPageStore } from "../../core/ports/rooms-page.ts";
import type { RoomTurnsStore } from "../../core/ports/room-turns.ts";
import type { ModelStore } from "../../core/ports/models.ts";
import type { BotCopies } from "../../core/ports/bot-copies.ts";
import type { CrashStore } from "../../core/ports/crashes.ts";
import type { NoteStore } from "../../core/ports/notes.ts";
import type { OldTeam, RestoreStore } from "../../core/ports/restores.ts";
import type { SaidStore } from "../../core/ports/said.ts";
import type { SearchStore } from "../../core/ports/search.ts";
import type { SessionStore } from "../../core/ports/sessions.ts";
import type { SetupCreationStore } from "../../core/ports/setup-creation.ts";
import type { BotFolderStore } from "../../core/ports/bot-folders.ts";
import type { Store } from "../../core/ports/store.ts";
import type { UsageStore } from "../../core/ports/usage.ts";
import { createCrashStore } from "./crashes.ts";
import { createBotCopies, removeUnfinishedBotCopies } from "./bot-copies.ts";
import { createBackgroundStore } from "./background.ts";
import { createBotFolderStore } from "./bot-folders.ts";
import { createBoardStore } from "./board.ts";
import { createCheckStore } from "./card-checks.ts";
import { createWaitStore } from "./card-waits.ts";
import { createBoardPageStore } from "./board-page.ts";
import { copyBeforeMigration, copyDaily, hasCopies, lastGoodCopy, removeUnfinishedCopies } from "./copies.ts";
import { createCreations } from "./creations.ts";
import { createCardConflictStore } from "./card-conflicts.ts";
import type { CardConflictStore } from "../../core/ports/card-conflicts.ts";
import { createSetupCreationStore } from "./setup-creation.ts";
import { createDeliveries } from "./deliveries.ts";
import { byteAt, entryAt, messageOf, preparePrivateFile, preparePrivateFolder, TeamDatabaseError } from "./files.ts";
import { migrate, readMigrations, versionOf, type Migration } from "./migrations.ts";
import { createImageStore } from "./images.ts";
import { createInboxStore } from "./inbox.ts";
import { endAllWaits } from "./later-texts.ts";
import { createNoteStore } from "./notes.ts";
import { becomeOwner } from "./owner.ts";
import { keepingFailed } from "./room-queue.ts";
import { createRooms } from "./rooms.ts";
import { createRoomsPageStore } from "./rooms-page.ts";
import { createRestoreStore, oldTeamsOf, saveRestore } from "./restores.ts";
import { inTransaction, numberOf, requireIntact, tablesOf, textOf } from "./rows.ts";
import { endRuns } from "./runs.ts";
import { createSaidStore, forgetSaid } from "./said.ts";
import { createWorkStore } from "./works.ts";
import type { WorkStore } from "../../core/ports/works.ts";
import { createSearchStore } from "./search.ts";
import { createUsageStore } from "./usage.ts";
import type { SendRecordStore } from "../../core/ports/send-records.ts";
import { createSendRecordStore } from "./send-records.ts";
import { createSessionStore } from "./sessions.ts";
import { cancelModelChanges, createModelStore } from "./models.ts";
import { createStore } from "./store.ts";
import { createQuestionAnswerStore } from "./question-answers.ts";
import type { AwayStore, HoursStore } from "../../core/ports/away.ts";
import type { OwnReminderStore } from "../../core/ports/own-reminders.ts";
import { cancelDueReminders, createOwnReminderStore } from "./own-reminders.ts";
import { createAwayStore, createHoursStore } from "./away.ts";
import type { BrowserStore } from "../../core/ports/browsers.ts";
import { createBrowserStore } from "./browsers.ts";
import type { PullRequestLookStore } from "../../core/ports/pull-request-looks.ts";
import type { SilenceStore } from "../../core/ports/silences.ts";
import { createTurnStopStore } from "./turn-stops.ts";
import type { TurnStopStore } from "../../core/ports/turn-stops.ts";
import type { QuestionAnswerStore } from "../../core/ports/question-answers.ts";
import { createTeamImport } from "./team-import.ts";
import type { TeamImport } from "../../core/ports/team-import.ts";

export type TeamOptions = {
  readonly folder: string;
  readonly now: () => number;
  readonly rules: TeamRules;
  readonly migrations?: readonly Migration[];
};

export type OpenTeam = {
  readonly id: string;
  readonly store: Store;
  readonly sessions: SessionStore;
  readonly background: BackgroundStore;
  readonly said: SaidStore;
  readonly questionAnswers: QuestionAnswerStore;
  readonly queue: QueueStore;
  readonly board: BoardStore & ResultStore & CheckRunStore;
  readonly boardPage: BoardPageStore;
  readonly works: WorkStore;
  readonly cardConflicts: CardConflictStore;
  readonly checks: CheckStore;
  readonly waits: WaitStore;
  readonly rooms: RoomStore;
  readonly roomsPage: RoomsPageStore;
  readonly roomTurns: RoomTurnsStore;
  readonly laterTexts: LaterTextStore;
  readonly hours: HoursStore;
  readonly ownReminders: OwnReminderStore;
  readonly away: AwayStore;
  readonly browsers: BrowserStore;
  readonly silences: SilenceStore;
  readonly pullRequests: PullRequestLookStore;
  readonly sendRecords: SendRecordStore;
  readonly oldTeams: readonly OldTeam[];
  readonly restores: RestoreStore;
  readonly notes: NoteStore;
  readonly crashes: CrashStore;
  readonly turnStops: TurnStopStore;
  readonly botCopies: BotCopies;
  readonly inbox: InboxStore;
  readonly images: ImageStore;
  // The real path of the private folder of their files.
  readonly imagesFolder: string;
  // Each bot has a folder here, by its number, with the images that it received.
  readonly botImagesFolder: string;
  readonly search: SearchStore;
  readonly usage: UsageStore;
  readonly models: ModelStore;
  readonly setupCreation: SetupCreationStore;
  readonly botFolders: BotFolderStore;
  readonly teamImport: TeamImport;
  readonly close: () => Promise<void>;
};

const copyLimitAtTheEnd = 10_000;
const formatByte = 18;
const rollbackFormat = 1;

function refuseChangesOfAnotherFile(path: string): void {
  if (byteAt(path, formatByte) !== rollbackFormat || !entryAt(`${path}-wal`)?.size) return;
  throw new TeamDatabaseError("unreadable", `${path} is a copy, and ${path}-wal has changes of another file. Move away ${path}-wal and ${path}-shm, and start again`);
}

function versionOfFile(path: string): number {
  refuseChangesOfAnotherFile(path);
  const database = new DatabaseSync(path, { readOnly: true });
  try {
    requireIntact(database);
    const version = versionOf(database);
    if (version === 0 && tablesOf(database).length) throw new Error("it has tables and no version of this app");
    if (version > 0 && !tablesOf(database).includes("team")) throw new Error("it has no team");
    return version;
  } catch (error) {
    throw new TeamDatabaseError("unreadable", `${path} isn't a database of a team, or it is damaged. Nothing was changed: ${messageOf(error)}`);
  } finally {
    database.close();
  }
}

function savedVersion(path: string, copies: string, known: number): number {
  const version = entryAt(path)?.size ? versionOfFile(path) : 0;
  if (version > known) throw new TeamDatabaseError("newer", `${path} has version ${version}, and this app knows up to ${known}. Use the newer app`);
  const isEmpty = version === 0;
  if (isEmpty && (hasCopies(copies) || (!entryAt(path)?.size && entryAt(`${path}-wal`)?.size))) {
    throw new TeamDatabaseError("missing", `${path} is missing or empty, but the team had data. Put a file of ${copies} in its place, or choose another folder`);
  }
  return version;
}

const settings = [
  ["synchronous", 2],
  ["fullfsync", 1],
  ["checkpoint_fullfsync", 1],
  ["foreign_keys", 1],
] as const;

export function openDatabase(path: string): DatabaseSync {
  const database = new DatabaseSync(path, { timeout: 5000 });
  settings.forEach(([name, value]) => database.exec(`pragma ${name} = ${value}`));
  const isReady = textOf(database, "pragma journal_mode = wal") === "wal" && settings.every(([name, value]) => numberOf(database, `pragma ${name}`) === value);
  if (isReady) return database;
  database.close();
  throw new TeamDatabaseError("unreadable", `${path} doesn't accept the way that the team saves its data`);
}

async function migrateAll(database: DatabaseSync, version: number, migrations: readonly Migration[], copies: string, nowMilliseconds: number): Promise<void> {
  const pending = migrations.slice(version);
  if (version > 0) nameTeam(database);
  const [first] = pending;
  if (first && version > 0) await copyBeforeMigration(database, copies, first.number, nowMilliseconds);
  pending.forEach((migration) => migrate(database, migration));
}

function nameTeam(database: DatabaseSync): void {
  database.prepare("insert into team (only_row, id) select 1, ? where not exists (select 1 from team)").run(randomUUID());
}

function identityOf(folder: string): string {
  const path = realpathSync.native(folder);
  return `${statSync(path, { bigint: true }).ino} ${path}`;
}

const saveFolder = (database: DatabaseSync, folder: string) => void database.prepare("update team set folder = ?1 where folder is not ?1").run(folder);

function startCopy(database: DatabaseSync, isCopy: boolean, folder: string, nowMilliseconds: number, { runs }: Pick<TeamRules, "runs">): void {
  inTransaction(database, () => {
    if (!isCopy) return saveFolder(database, folder);
    const [old] = database.prepare("select id from team where folder = ?").all(folder);
    saveRestore(database, nowMilliseconds, old ? String(old["id"]) : null, endRuns(database, "team", null, runs.endWithRestore, nowMilliseconds));
    doubtRestoredTries(database, nowMilliseconds);
    database.exec(`update mention set waits = 0, ${keepingFailed("(select delivery.id from delivery join message on message.room = delivery.room where message.id = mention.message and delivery.bot = mention.bot and delivery.state = 'waiting')")} where waits = 1`);
    database.prepare("update delivery set state = 'cancelled', reason = 'restored from a copy, may have been sent', ended_ms = ? where state = 'waiting' or (ended_ms is null and message in (select id from message where run is not null))").run(nowMilliseconds);
    database.exec("update delivery set state = 'unconfirmed', reason = 'restored from a copy' where state = 'sending'");
    database.prepare("update session set ended_ms = ? where ended_ms is null").run(nowMilliseconds);
    database.exec("delete from permission where name in ('start cards', 'start and stop bots', 'organize the team', 'change models', 'record approvals')");
    // The key of one that the user removed after the copy would enter again.
    database.exec("delete from browser");
    database.prepare("update card_run set starter_told_ms = ? where started_by <> bot and starter_told_ms is null").run(nowMilliseconds);
    cancelModelChanges(database, nowMilliseconds);
    // The user may have continued it after the copy.
    database.prepare("update crash set closed_ms = ? where closed_ms is null").run(nowMilliseconds);
    forgetSaid(database);
    endAllWaits(database, nowMilliseconds);
    cancelDueReminders(database, nowMilliseconds);
    database.prepare("update team set id = ?, is_copy = 0").run(randomUUID());
    saveFolder(database, folder);
  });
}

function readingTable<Result>(table: string, path: string, copies: string, read: () => Result): Result {
  try {
    return read();
  } catch (error) {
    throw new TeamDatabaseError("unreadable", `the table "${table}" of ${path} has a value that can't be read: ${messageOf(error)}. To go back to a copy of ${copies}, follow "Going back to a copy of the team" in the README`);
  }
}

async function openOwned(folder: string, now: () => number, migrations: readonly Migration[], rules: TeamRules): Promise<{ readonly database: DatabaseSync; readonly copies: string; readonly oldTeams: readonly OldTeam[] }> {
  const path = join(folder, "team.db");
  const copies = join(folder, "copies");
  preparePrivateFolder(copies);
  removeUnfinishedCopies(copies);
  removeUnfinishedBotCopies(copies);
  const version = savedVersion(path, copies, migrations.length);
  preparePrivateFile(path);
  const database = openDatabase(path);
  try {
    await migrateAll(database, version, migrations, copies, now());
    nameTeam(database);
    const isCopy = readingTable("team", path, copies, () => numberOf(database, "select is_copy from team") !== 0);
    startCopy(database, isCopy, identityOf(folder), now(), rules);
    return { database, copies, oldTeams: readingTable("restore", path, copies, () => oldTeamsOf(database)) };
  } catch (error) {
    database.close();
    throw error;
  }
}

export async function waitAtMost(milliseconds: number, work: Promise<unknown>): Promise<void> {
  const limit = Promise.withResolvers<void>();
  const timer = setTimeout(limit.resolve, milliseconds);
  await Promise.race([work, limit.promise]);
  clearTimeout(timer);
}

export async function openTeam({ folder: givenFolder, now, rules, migrations = readMigrations() }: TeamOptions): Promise<OpenTeam> {
  const folder = resolve(givenFolder);
  preparePrivateFolder(folder);
  const images = join(folder, "images", "saved");
  preparePrivateFolder(images);
  const botImages = join(folder, "images", "bots");
  preparePrivateFolder(botImages);
  const owner = becomeOwner(join(folder, "owner.db"));
  try {
    const { database, copies, oldTeams } = await openOwned(folder, now, migrations, rules);
    let lastCopy: Promise<unknown> = Promise.resolve();
    const copyInTurn = (day: string) => {
      const copy = lastCopy.then(() => copyDaily(database, copies, day));
      lastCopy = copy.catch(() => undefined);
      return copy;
    };
    const deliveries = createDeliveries(database, rules, folder, realpathSync.native(join(folder, "images")));
    const creations = createCreations(database, realpathSync.native(folder), deliveries.userCalls.isUserName);
    const search = createSearchStore(database, folder);
    const board = createBoardStore(database, deliveries, rules.runs);
    return {
      id: textOf(database, "select id from team"),
      store: createStore(database, creations, { copyDaily: copyInTurn, lastGoodCopy: (today) => lastGoodCopy(database, copies, today) }, deliveries, rules, board.takeStartsBack, now),
      sessions: createSessionStore(database, deliveries, rules),
      background: createBackgroundStore(database),
      said: createSaidStore(database),
      questionAnswers: createQuestionAnswerStore(database),
      turnStops: createTurnStopStore(database),
      queue: { ...deliveries.queue, giveUpLostStarts: board.giveUpLostStarts },
      board,
      boardPage: createBoardPageStore(database),
      works: createWorkStore(database),
      cardConflicts: createCardConflictStore(database),
      checks: createCheckStore(database),
      waits: createWaitStore(database, board.letGo),
      rooms: createRooms(database, deliveries, rules.rooms),
      roomsPage: createRoomsPageStore(database, rules.later.most),
      roomTurns: deliveries.roomTurns,
      laterTexts: deliveries.laterTexts,
      hours: createHoursStore(database),
      ownReminders: createOwnReminderStore(database),
      away: createAwayStore(database),
      browsers: createBrowserStore(database),
      silences: deliveries.silences,
      pullRequests: deliveries.pullRequests,
      sendRecords: createSendRecordStore(database),
      oldTeams,
      restores: createRestoreStore(database, deliveries.rooms),
      notes: createNoteStore(database),
      crashes: createCrashStore(database),
      inbox: createInboxStore(database, rules.longestWaitMilliseconds),
      images: createImageStore(database),
      imagesFolder: realpathSync.native(images),
      botImagesFolder: realpathSync.native(botImages),
      search,
      usage: createUsageStore(database),
      models: createModelStore(database),
      setupCreation: createSetupCreationStore(database, creations, now),
      botFolders: createBotFolderStore(database, realpathSync.native(folder)),
      teamImport: createTeamImport(database),
      botCopies: createBotCopies(copies),
      close: async () => {
        search.close();
        await waitAtMost(copyLimitAtTheEnd, lastCopy);
        database.close();
        owner.close();
      },
    };
  } catch (error) {
    owner.close();
    throw error;
  }
}
