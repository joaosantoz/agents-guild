import { randomBytes, randomUUID } from "node:crypto";
import { realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createAntigravity } from "./adapters/antigravity/agent.ts";
import { createAntigravityBackground } from "./adapters/antigravity/background.ts";
import { createAntigravityConversations } from "./adapters/antigravity/conversations.ts";
import { createAntigravityModels } from "./adapters/antigravity/models.ts";
import { createAntigravityPlaces } from "./adapters/antigravity/places.ts";
import { createClaude } from "./adapters/claude/agent.ts";
import { createClaudeBackground } from "./adapters/claude/background.ts";
import { createClaudeModels } from "./adapters/claude/models.ts";
import { createClaudePermissions } from "./adapters/claude/permission.ts";
import { createClaudePlaces } from "./adapters/claude/places.ts";
import { createClaudeRest } from "./adapters/claude/rest.ts";
import { createClaudeOldConversations } from "./adapters/claude/old-conversations.ts";
import { createClaudeConversations } from "./adapters/claude/conversations.ts";
import { createMachines } from "./adapters/workspaces/machines.ts";
import { createDevin } from "./adapters/harnesses/devin/agent.ts";
import { createDroid, createDroidBot } from "./adapters/harnesses/droid/agent.ts";
import { createDroidModels, createModelFiles } from "./adapters/harnesses/droid/models.ts";
import { createDroidConversations } from "./adapters/harnesses/droid/conversations.ts";
import { createFiles } from "./adapters/files/files.ts";
import { createImageFiles } from "./adapters/files/images.ts";
import { createSetupFiles } from "./adapters/files/setup-files.ts";
import { createFolders } from "./adapters/files/folders.ts";
import { createConflictReader } from "./adapters/git/conflicts.ts";
import { createWorktrees } from "./adapters/git/worktrees.ts";
import { createTerminals } from "./adapters/hc/terminals.ts";
import { fileOpenerOf } from "./adapters/desktop/opener.ts";
import { createMacAwake } from "./adapters/macos/awake.ts";
import { createPeers } from "./adapters/ps/peers.ts";
import { createProcesses } from "./adapters/ps/processes.ts";
import { TeamDatabaseError } from "./adapters/sqlite/files.ts";
import { openTeam, type OpenTeam } from "./adapters/sqlite/team.ts";
import { addressText, configurationAt, defaultConfigurationPath, explainAndExit, StartError, type Configuration, type ReadConfiguration, writersOf } from "./configuration.ts";
import { followAgents } from "./core/agents/live.ts";
import { createChanges } from "./core/tasks/changes.ts";
import { createTasks } from "./core/tasks/tasks.ts";
import { needsAwake, type TeamWork } from "./core/team/awake-reason.ts";
import { createKeepAwake, type KeepAwake } from "./core/team/keep-awake.ts";
import { type BackgroundFollower, followBackground } from "./core/team/background.ts";
import { createBotStarts } from "./core/team/bot-starts.ts";
import { announced, createBoardPage } from "./core/team/board-page.ts";
import { type BotFolders, createBotFolders } from "./core/team/bot-folders.ts";
import { createBotCreation, createInstructionsWriter } from "./core/team/bots.ts";
import { createTeamCommand } from "./core/team/command.ts";
import { createModelChanges, type ModelChanges } from "./core/team/model-changes.ts";
import { createMessages } from "./core/messages/messages.ts";
import { deliveryRules } from "./core/team/queue.ts";
import { isSameTerminal, stoppedSessions, workingSessions } from "./core/team/rules.ts";
import { createSaid } from "./core/team/said.ts";
import { createReminderClock, createReminderCommand, type ReminderClock } from "./core/team/own-reminders.ts";
import { reminderRoute } from "./http/reminders.ts";
import { createKeyHours, type KeyHours } from "./core/team/key-hours.ts";
import { followLimitQuestions, type LimitQuestions } from "./core/team/limit-questions.ts";
import { createLinks } from "./core/terminals/links.ts";
import { createSendHolds } from "./core/terminals/send-holds.ts";
import { createPageUse, type PageUse } from "./core/terminals/page-use.ts";
import { viewsOf } from "./core/terminals/views.ts";
import { type BotFilesNotice, followBotFiles } from "./core/team/bot-files.ts";
import { type CopyFollower, followDailyCopy, type CopyNotice } from "./core/team/daily-copy.ts";
import { commandInstructions } from "./core/team/instructions.ts";
import { createTurnStops } from "./core/team/turn-stops.ts";
import { createWorkingTurns, type WorkingTurns } from "./core/team/working-turns.ts";
import { createLiveTeam, type LiveTeam } from "./core/team/live.ts";
import { createConversation } from "./core/team/conversation.ts";
import { createOpenStep } from "./core/team/opened-step.ts";
import { createConversationAround } from "./core/team/conversation-around.ts";
import { createOpenFile, longestPicture } from "./core/team/files.ts";
import { createOpenOutside } from "./core/team/open-outside.ts";
import { createImages } from "./core/team/images.ts";
import { createImageRules, type ImageRules } from "./core/team/images-text.ts";
import { createRoomMessages } from "./core/team/room-messages.ts";
import { createRoomLoop, type RoomLoop } from "./core/team/room-loop.ts";
import { createSendRecords } from "./core/team/send-records.ts";
import { announcedRooms, createRoomsPage } from "./core/team/rooms-page.ts";
import { createBrowsers, type Browsers } from "./core/team/browsers.ts";
import { announcedNotes, createNotesPage } from "./core/team/notes-page.ts";
import { createSearch } from "./core/team/search.ts";
import { createTeamRestores } from "./core/team/restores.ts";
import { createSetupCreation } from "./core/team/setup-creation.ts";
import { createSetupWriting } from "./core/team/setup-writing.ts";
import { createTeamSetup } from "./core/team/team-setup.ts";
import { createSessions } from "./core/team/sessions.ts";
import { createEnterProof, type EnterProof } from "./core/team/enter-proof.ts";
import { createDelivering, type Delivering, type DeliveringOptions } from "./core/team/delivering.ts";
import { createOpeningMenus, type OpeningMenus } from "./core/team/opening-menus.ts";
import { createStartQuestions, followStartQuestions } from "./core/team/start-questions.ts";
import type { Follower } from "./core/team/follower.ts";
import { followLaterTexts, type LaterTexts } from "./core/team/later-texts.ts";
import { type PullRequestWatchOptions, watchPullRequests } from "./core/team/pull-request-watch.ts";
import { followReminders } from "./core/team/reminders.ts";
import { followSilentQuestions } from "./core/team/silent-questions.ts";
import { createGithubReader } from "./adapters/github/pull-requests.ts";
import { placeOfToken } from "./adapters/github/token.ts";
import { createResults } from "./core/team/run-results.ts";
import { followResults } from "./core/team/result-turns.ts";
import { followHours, type Hours } from "./core/team/hours.ts";
import { createAway } from "./core/team/away.ts";
import { awayRoutes } from "./http/away.ts";
import { followLongWaits, type LongWaits } from "./core/team/long-waits.ts";
import { followSilences, type Silences } from "./core/team/silences.ts";
import { createInboxLines } from "./core/team/inbox-lines.ts";
import { createCrashes } from "./core/team/crashes.ts";
import { createRuns } from "./core/team/run-start.ts";
import { createInbox } from "./core/team/inbox.ts";
import { userRules } from "./core/team/user-calls.ts";
import { createWake, type Wake } from "./core/team/wake.ts";
import { createTeamQueue, type TeamQueue } from "./core/team/team-queue.ts";
import { acceptsTasksAt, followWorkspaces } from "./core/workspaces/live.ts";
import { createCallers } from "./core/team/callers.ts";
import { createPermissions, type Permissions } from "./core/team/permissions.ts";
import { createQuestions, type Questions } from "./core/team/questions.ts";
import { permissionRoutes } from "./http/permissions.ts";
import { questionRoutes } from "./http/questions.ts";
import { commandFileOf, inShell, permissionHookOf } from "./core/team/command-file.ts";
import { CommandSocketError, openCommandSocket, socketPathOf } from "./http/command.ts";
import { conversationRoute, runStatesRoute, sentStatesRoute, stepRoute } from "./http/conversation.ts";
import { fileRoute, openFileRoute } from "./http/files.ts";
import { attachedFileRoutes } from "./http/attached-files.ts";
import { imageRoutes } from "./http/images.ts";
import { messageRoutes } from "./http/messages.ts";
import { readPage, type Page } from "./http/page.ts";
import { workspaceRoutes } from "./http/workspaces.ts";
import { browserRoutes, entryRoutes } from "./http/browsers.ts";
import { createAccess, createKeyProofs, createToken, startServer } from "./http/server.ts";
import { applicationStateOf, createStateSource } from "./http/state.ts";
import { noteRoutes } from "./http/notes.ts";
import { restoreRoutes } from "./http/restores.ts";
import { createCheckRunner, environmentOf } from "./adapters/checks/runner.ts";
import { createRepositoryLinks } from "./adapters/git/repository-links.ts";
import { createCardChecks } from "./core/team/card-checks.ts";
import { createConflictWatch } from "./core/team/conflict-watch.ts";
import { type CheckWorktrees, createCheckWorktrees } from "./core/team/check-worktrees.ts";
import { createCardWaits } from "./core/team/card-waits.ts";
import { createCheckRuns, type CheckRuns } from "./core/team/check-runs.ts";
import { checkRoutes } from "./http/checks.ts";
import { waitRoutes } from "./http/waits.ts";
import { boardRoutes } from "./http/board.ts";
import { botFolderRoutes } from "./http/bot-folders.ts";
import { botMemoryRoute } from "./http/bot-memory.ts";
import { botOperatorRoutes, botOrganizerRoutes, botModelChangerRoutes, botRecorderRoutes, botPermissionRoutes, botStartRoutes } from "./http/bot-starts.ts";
import { modelRoutes } from "./http/models.ts";
import { usageRoute } from "./http/usage.ts";
import { createClaudeLimits } from "./adapters/claude/limits.ts";
import { createClaudeUsage } from "./adapters/claude/usage.ts";
import { createAntigravityUsage } from "./adapters/antigravity/usage.ts";
import { isInTurn } from "./core/team/seen.ts";
import { createUsageCommand } from "./core/team/usage-command.ts";
import { createUsageView } from "./core/team/usage.ts";
import { createUsageReader } from "./core/team/usage-reading.ts";
import { changesRoutes } from "./http/changes.ts";
import { taskRoutes } from "./http/tasks.ts";
import { createInboxReader, inboxRoutes } from "./http/inbox.ts";
import { roomRoutes } from "./http/rooms.ts";
import { searchRoutes } from "./http/search.ts";
import { teamSetupRoutes } from "./http/team-setup.ts";
import { setupWritingRoute } from "./http/setup-writing.ts";
import { createTeamReader, knownLooks, teamRoutes } from "./http/team.ts";
import { createTerminalSockets } from "./http/terminals.ts";

type Agent = ReturnType<typeof createDroid>;
type ConfiguredAgent = { readonly entry: string; readonly command: readonly string[]; readonly kind: string; readonly agent: Agent };

const coderTimeout = 20_000;
const turnTimeout = 10 * 60_000;
const longestStop = 10_000;
type TeamProgram = Programs extends ReadonlyMap<string, infer Program> ? Program : never;
type Programs = Parameters<typeof createSessions>[0]["programs"];
type TeamParts = {
  readonly pageUse: Pick<PageUse, "of">;
  readonly setup: ReadConfiguration["setup"];
  readonly folder: string;
  readonly team: OpenTeam;
  readonly teamCommand: string;
  readonly permissionReaders: Parameters<typeof createPermissions>[0]["readers"];
  readonly answers: { readonly permissions: boolean; readonly questions: boolean };
  readonly checkRunner: ReturnType<typeof createCheckRunner>;
  readonly checkWorktrees: CheckWorktrees;
  readonly terminals: ReturnType<typeof createTerminals>;
  readonly agents: readonly Agent[];
  readonly programs: Programs;
  readonly menus: OpeningMenus;
  readonly live: Parameters<typeof createLiveTeam>[0]["terminals"];
  readonly messages: ReturnType<typeof createMessages>;
  readonly isConnected: () => boolean;
  readonly onChange: () => void;
  readonly onImagesDeleted: () => void;
  readonly keepUsage: (bot: number) => Promise<void>;
};
// `onNewToken` is for the program that started this server, which gives the token again after a restart.
export type Development = { readonly token: string; readonly onListening: (port: number) => void; readonly onNewToken: (token: string) => void };
type RunningTeam = { readonly ownReminders: ReminderClock; readonly isInTurn: (bot: number) => boolean; readonly hours: Hours; readonly silences: Silences; readonly botFolders: BotFolders; readonly workingTurns: WorkingTurns; readonly createFromSetup: ReturnType<typeof createSetupCreation>; readonly images: ImageRules; readonly permissions: Permissions; readonly questions: Questions; readonly limitQuestions: LimitQuestions; readonly wake: Wake; readonly rooms: RoomLoop; readonly live: LiveTeam; readonly models: ModelChanges; readonly background: BackgroundFollower; readonly enterProof: EnterProof; readonly delivering: Delivering; readonly queue: TeamQueue; readonly keyHours: Pick<KeyHours, "save">; readonly laterTexts: LaterTexts; readonly results: Follower; readonly checkRuns: CheckRuns; readonly reminders: Follower; readonly silentQuestions: Follower; readonly followLongWaits: () => LongWaits };

const teamKind = "claude";
const antigravityKinds = ["antigravity", "agy"];
const droidKind = "droid";
export const isOnlyOfTeam = (kind: string): boolean => kind === teamKind || antigravityKinds.includes(kind);
export const isTeamKind = (kind: string): boolean => kind === droidKind || isOnlyOfTeam(kind);
const adapters = new Map<string, (command: readonly string[]) => Agent>([
  [droidKind, createDroid],
  ["devin", createDevin],
  [teamKind, createClaude],
  ...antigravityKinds.map((kind) => [kind, createAntigravity] as const),
]);

const noTerminals: TeamParts["live"] = () => [];
const neverConnected = () => false;
const nothing = (): void => undefined;

const codeOf = (error: unknown) => (error instanceof Error && "code" in error ? error.code : null);

const problemOf = (error: unknown) => String(codeOf(error) ?? (error instanceof Error ? error.message : "unknown error"));

const writeLog = (text: string) => console.error(`${new Date().toISOString()} ${text}`);

function logged<Value>(what: string, run: () => Value, otherwise: Value): Value {
  try {
    return run();
  } catch (error) {
    writeLog(`${what}: ${problemOf(error)}`);
    return otherwise;
  }
}

function after(milliseconds: number, run: () => void): () => void {
  const timer = setTimeout(run, milliseconds);
  return () => clearTimeout(timer);
}

async function builtPage(): Promise<Page> {
  const page = await readPage(fileURLToPath(new URL("../dist", import.meta.url))).catch((error: unknown) => {
    if (codeOf(error) === "ENOENT") return null;
    throw error;
  });
  if (!page?.has("/")) throw new StartError("The page isn't built. Run: npm run build");
  return page;
}

export function agentsOf({ configuration, fileOf }: ReadConfiguration): readonly ConfiguredAgent[] {
  return Object.entries(configuration.agents).map(([entry, command]) => {
    const kind = [entry, basename(command[0] ?? "")].find((name) => adapters.has(name)) ?? "";
    const create = adapters.get(kind);
    if (!create) throw new StartError(`${fileOf(`agents.${entry}`)}: agents.${entry}: isn't an agent that this app knows. Name the entry droid, devin, claude or antigravity, or begin its command with one of these programs.`);
    return { entry, command, kind, agent: create(command) };
  });
}

export function startErrorOf(error: unknown): unknown {
  const isKnown = error instanceof TeamDatabaseError || error instanceof CommandSocketError;
  return isKnown ? new StartError(`team.folder: ${error.message}`) : error;
}

export async function teamOf(team: Configuration["team"], filesSeenBy: readonly string[]): Promise<OpenTeam | null> {
  if (!team) return null;
  try {
    socketPathOf(team.folder);
    return await openTeam({ folder: team.folder, now: Date.now, rules: { ...deliveryRules, filesSeenBy, ...(team.user !== null && { user: userRules(team.user) }) } });
  } catch (error) {
    throw startErrorOf(error);
  }
}

function textOf(notice: CopyNotice): string {
  if (notice.kind === "copyFailed") return `The daily copy of the team failed, and the server tries again every 30 minutes: ${notice.reason}`;
  const { problem } = notice;
  if (problem.kind === "filesNotDeleted") return `The old copy ${problem.file} of the team stays, because the files of the bots of that day couldn't be deleted. The server tries again with the next daily copy.`;
  const problems = { fewerRows: "has more rows than the copy of today", dateAfterToday: "has a date after today", unreadable: "can't be read" };
  return `No old copy of the team was deleted, because ${problem.file} ${problems[problem.kind]}.`;
}

function textOfFiles(notice: BotFilesNotice): string {
  if (notice.kind === "botFilesFailed") return `The daily copy of the files of the bots failed, and the server tries again every 30 minutes: ${notice.reason}`;
  return `The daily copy of the files of the bots was made without ${notice.files.map(({ bot, file, reason }) => `${file} of the bot ${bot} (${reason})`).join(", ")}.`;
}

function programsOf(configured: readonly ConfiguredAgent[], teamFolder: string | null, hook: string | null, answers: Parameters<typeof createClaude>[2]): Programs {
  const places = createClaudePlaces(homedir());
  const conversations = createClaudeConversations(homedir(), places);
  const oldConversations = createClaudeOldConversations(homedir(), createProcesses().startOf);
  const background = createClaudeBackground(homedir(), places);
  const rest = createClaudeRest(homedir(), places);
  const claude = (command: readonly string[]) => ({ agent: createClaude(command, hook, answers), conversations, oldConversations, background, rest, models: createClaudeModels(command, process.env) });
  const antigravityPlaces = createAntigravityPlaces(homedir());
  const antigravityConversations = createAntigravityConversations(homedir(), antigravityPlaces);
  const antigravityBackground = createAntigravityBackground(antigravityPlaces);
  const antigravity = (command: readonly string[]) => ({ agent: createAntigravity(command), conversations: antigravityConversations, background: antigravityBackground, models: createAntigravityModels(command, process.env) });
  const droidConversations = createDroidConversations(homedir());
  const droid = (command: readonly string[]) => {
    const models = teamFolder === null ? null : createDroidModels(command, process.env, homedir());
    return { agent: createDroidBot(command, models && teamFolder !== null ? createModelFiles(join(teamFolder, "droid-models")) : undefined), conversations: droidConversations, ...(models && { models }) };
  };
  const creators = new Map<string, (command: readonly string[]) => TeamProgram>([[teamKind, claude], [droidKind, droid], ...antigravityKinds.map((kind) => [kind, antigravity] as const)]);
  return new Map(configured.flatMap(({ entry, command, kind }) => {
    const create = creators.get(kind);
    return create ? [[entry, create(command)] as const] : [];
  }));
}

const permissionReadersOf = (configured: readonly ConfiguredAgent[], hook: string | null): TeamParts["permissionReaders"] =>
  new Map(hook === null ? [] : configured.filter(({ kind }) => kind === teamKind).map(({ entry, command }) => [entry, createClaudePermissions(command, hook)]));

type UsageSources = Parameters<typeof createUsageReader>[0]["sources"];
type UsageSource = NonNullable<ReturnType<UsageSources["get"]>>;

function usageSourcesOf(configured: readonly ConfiguredAgent[]): UsageSources {
  const claude: UsageSource = { files: createClaudeUsage(homedir()), readLimits: createClaudeLimits(homedir()) };
  const antigravity: UsageSource = { files: createAntigravityUsage(homedir()), hasUntoldRequests: true };
  const sources = new Map([[teamKind, claude], ...antigravityKinds.map((kind) => [kind, antigravity] as const)]);
  return new Map(configured.flatMap(({ entry, kind }) => {
    const source = sources.get(kind);
    return source ? [[entry, source] as const] : [];
  }));
}

function createTeam({ folder, setup, team, teamCommand, permissionReaders, answers, checkRunner, checkWorktrees, terminals, agents, programs, menus, live, messages, pageUse, isConnected, onChange: tellPage, onImagesDeleted, keepUsage }: TeamParts): RunningTeam {
  const folders = createFolders();
  const said = createSaid({ store: team.said, sentWith: team.queue.sentWith, imagesOf: team.queue.imagesOf });
  const background = followBackground({ store: team.background, programs, said, working: () => workingSessions(live(), team.id), stoppedSince: (session) => stoppedSessions(live(), team.id).get(session) ?? null, now: Date.now, after, onChange: tellPage, onRest: (bot) => {
    delivering.look(bot);
    onChange();
  }, onError: (bot, error) => writeLog(`The work in the background of the bot ${bot} isn't known: ${problemOf(error)}`) });
  const imageLimits = Object.fromEntries([...programs].flatMap(([entry, { agent }]) => (agent.imageLimits ? [[entry, agent.imageLimits]] : [])));
  const images = createImageRules(team.botImagesFolder, [...programs].filter(([, { agent }]) => agent.readsImages).map(([entry]) => entry), imageLimits, [...programs].filter(([, { agent }]) => agent.readsFiles).map(([entry]) => entry));
  const sessions = createSessions({ background, imagesOf: images.folderOf, models: team.models, team: team.id, oldTeams: team.oldTeams, store: { removeBot: (...given) => {
    const removed = team.store.removeBot(...given);
    if (removed === "removed") onImagesDeleted();
    return removed;
  } }, sessions: team.sessions, terminals, folders, command: commandFileOf(folder), agents, programs, now: Date.now, newConversation: randomUUID });
  const writeInstructions = createInstructionsWriter({ folders, programs, instructionsOf: (name) => `# ${name}\n\n${commandInstructions(name, commandFileOf(folder))}` });
  const create = createBotCreation({ store: team.store, sessions: team.sessions, programs, writeInstructions, now: Date.now });
  const createFromSetup = createSetupCreation({ setup, files: createSetupFiles(), home: homedir(), programs, store: team.setupCreation, writeInstructions, newRequest: randomUUID, now: Date.now });
  const rooms: RoomLoop = createRoomLoop({
    store: team.roomTurns, isPaused: () => team.queue.paused() !== null, bot: team.sessions.bot, terminals: live, isConnected, isAtRest: background.isAtRest, now: Date.now, after,
    wake: (bot) => delivering.look(bot),
    onChange: tellPage,
    onError: (error) => writeLog(`The turns in the rooms weren't looked at: ${problemOf(error)}`),
  });
  const onChange = () => {
    tellPage();
    rooms.ask();
  };
  const wake = createWake({ now: Date.now, after, onWake: () => {
    ownReminders.look();
    delivering.lookAtAll();
  }, onError: (error) => writeLog(`The queue wasn't looked at after the computer woke, and tries again: ${problemOf(error)}`) });
  const sight = { team: team.id, live: sessions, programs, boxOf: messages.boxOf, isAtRest: background.isAtRest, rooms: rooms.sight, awakeSince: wake.since, backgroundOf: background.viewOf };
  const asksUser: NonNullable<DeliveringOptions["asksUser"]> = (id, terminal) => {
    const bot = team.sessions.bot(id);
    const given = [id, bot?.session?.id ?? null, bot?.agent ?? "", terminal] as const;
    return permissions.viewOf(...given).open !== null || questions.viewOf(...given).open !== null;
  };
  const delivering: Delivering = createDelivering({
    ...sight,
    records: createSendRecords({ store: team.sendRecords, pageUse: pageUse.of, boxOf: messages.boxOf, now: Date.now, onError: (error) => writeLog(`The record of a send without proof wasn't saved: ${problemOf(error)}`) }),
    folders,
    asksUser,
    lookForRest: background.lookForRest,
    lookForWorks: background.lookNow,
    stopAskedFor: team.turnStops.lastOf,
    box: { released: (session, terminal) => queue.boxReleased(session, terminal), held: messages.hold },
    live: sessions,
    sessions: team.sessions,
    queue: team.queue,
    terminals,
    menus,
    now: Date.now,
    after,
    newMark: () => randomBytes(6).toString("hex"),
    onError: (bot, error) => writeLog(`The queue of the bot ${bot} tries again: ${problemOf(error)}`),
    onChange,
  });
  const keyHours = createKeyHours({ save: team.sessions.saveKeys, onError: (error) => writeLog(`The hour of the last key in a terminal wasn't saved, and the next keys try again: ${codeOf(error) ?? "unknown error"}`) });
  const queue = createTeamQueue({ images, keyHours, sight, sessions: team.sessions, queue: team.queue, delivering, terminals: live, release: messages.release, onChange, now: Date.now, newRun: () => randomBytes(4).toString("hex"), after });
  const ownReminders = createReminderClock({ store: team.ownReminders, now: Date.now, after, onSent: queue.changed, onError: (error) => writeLog(`The reminders of the bots weren't looked at, and the server tries again: ${problemOf(error)}`) });
  const models = createModelChanges({ models: team.models, sessions: team.sessions, live: sessions, programs, background, terminals, listed: live, boxOf: messages.boxOf, now: Date.now, after, onChange, onSettled: delivering.look, onError: (bot, error) => writeLog(`The change of model of the bot ${bot} tries again: ${problemOf(error)}`) });
  const checkRuns = createCheckRuns({ store: team.board, runner: checkRunner, team: teamCommand, worktrees: checkWorktrees, now: Date.now, after, onChange: () => queue.changed(), onError: (error) => writeLog(`A Check of a card had a problem: ${problemOf(error)}`) });
  const limitQuestions = followLimitQuestions({ sight, queue: team.queue, sessions: team.sessions, live: sessions, background, terminals, listed: live, isConnected, lastKeyOf: keyHours.lastOf, now: Date.now, after, onChange, onSettled: delivering.look, onError: (bot, error) => writeLog(`The question about a limit of the bot ${bot} wasn't looked at: ${problemOf(error)}`) });
  const questions = createQuestions({
    isOn: answers.questions,
    readers: permissionReaders,
    programs,
    sessions: team.sessions,
    store: team.questionAnswers,
    listed: live,
    newRequest: randomUUID,
    now: Date.now,
    after,
    onChange: tellPage,
    onError: (error) => writeLog(`The answer to a question wasn't read: ${codeOf(error) ?? "unknown error"}`),
  });
  const permissions = createPermissions({
    readers: permissionReaders,
    isOn: answers.permissions,
    questions,
    sessions: team.sessions,
    terminals,
    listed: live,
    newRequest: randomUUID,
    now: Date.now,
    after,
    onChange: tellPage,
    onError: (error) => writeLog(`A request for a permission wasn't read: ${codeOf(error) ?? "unknown error"}`),
  });
  const workingTurns = createWorkingTurns(live, Date.now);
  const turnStops = createTurnStops({ sessions: team.sessions, store: team.turnStops, programs, terminals: live, turns: workingTurns, background, permissions, questions, press: messages.stopTurn, now: Date.now, after });
  const hours = followHours({
    store: team.hours, isConnected, now: Date.now, after,
    working: () => {
      const inTurn = workingSessions(live(), team.id);
      return inTurn.size ? team.background.openSessions().filter(({ id, bot }) => inTurn.has(id) && background.stepOf(bot, id).kind !== "onlyBackground").map(({ bot }) => bot) : [];
    },
    onError: (error) => writeLog(`The hours of the bots weren't saved: ${problemOf(error)}`),
  });
  const liveTeam = createLiveTeam({ background, images, turnStops, reminders: team.ownReminders, said, models, permissions, questions, store: team.store, sessionStore: team.sessions, sessions, command: commandFileOf(folder), create, terminals: live, onChange, onBot: delivering.look, duringWorkOf: (bot, agent) => (programs.get(agent)?.conversations.earlyPlaceOf ? { isClosed: team.queue.isEarlyClosed(bot) } : null), now: Date.now, after });
  const silences = followSilences({
    store: team.silences, team: () => ({ bots: liveTeam.bots(), queue: queue.view() }), progressOf: background.progressOf, isConnected, now: Date.now, after, onTold: queue.changed, onChange: tellPage,
    onError: (error) => writeLog(`The bots that work in silence weren't looked at: ${problemOf(error)}`),
  });
  return {
    ownReminders,
    isInTurn: (id) => {
      const bot = team.sessions.bot(id);
      return bot !== null && isInTurn(background, bot, live());
    },
    hours,
    silences,
    workingTurns,
    botFolders: createBotFolders({ store: team.botFolders, sessions: team.sessions, live: sessions, programs, terminals, agents, oldTeams: team.oldTeams, folders, runner: checkRunner, keepUsage, onChange }),
    createFromSetup: (choice) => createFromSetup(choice).finally(onChange),
    images,
    permissions,
    questions,
    limitQuestions,
    rooms,
    wake,
    checkRuns,
    background,
    models,
    enterProof: createEnterProof({ sessions: team.sessions, background, now: Date.now, after }),
    live: liveTeam, delivering, queue, keyHours,
    laterTexts: followLaterTexts({ store: team.laterTexts, awakeSince: wake.since, sessions: team.sessions, programs, background, terminals: live, isConnected, now: Date.now, after, onSettled: queue.changed, onError: (bot, error) => writeLog(`The later texts of the bot ${bot} weren't read: ${problemOf(error)}`) }),
    results: followResults({ store: team.board, team: teamCommand, sessions: team.sessions, programs, background, terminals: live, isConnected, now: Date.now, after, onSettled: () => {
      queue.changed();
      checkRuns.look();
    }, onError: (bot, error) => writeLog(`The results of the bot ${bot} weren't read: ${problemOf(error)}`) }),
    reminders: followReminders({ store: team.board, team: teamCommand, programs, awakeSince: wake.since, sessions: team.sessions, background, terminals: live, isConnected, now: Date.now, after, onSettled: queue.changed, onError: (bot, error) => writeLog(`The reminder of the bot ${bot} wasn't sent: ${problemOf(error)}`) }),
    silentQuestions: followSilentQuestions({ store: team.board, sessions: team.sessions, background, terminals: live, isConnected, now: Date.now, after, onSettled: queue.changed, onError: (bot, error) => writeLog(`The app didn't see if the bot ${bot} works again: ${problemOf(error)}`) }),
    followLongWaits: () => followLongWaits({ sight, sessions: team.sessions, queue: team.queue, terminals: live, isConnected, hasEnded: background.hasEnded, now: Date.now, after, onTold: queue.changed, onLate: onChange, onError: (error) => writeLog(`The long waits of the queue weren't looked at: ${problemOf(error)}`) }),
  };
}

const never = (because: "turnedOff" | "otherSystem"): KeepAwake => ({ view: () => ({ kind: "off", because }), start: nothing, stop: nothing });

const awakeProblems = {
  requestFailed: "The system didn't accept the request to stay awake, and the server tries again.",
  workNotRead: "The server couldn't see if the team works, so it doesn't ask the system to stay awake.",
};

const pullRequestProblems: Readonly<Record<Parameters<PullRequestWatchOptions["onProblem"]>[0], string>> = {
  noToken: "There is no file with the token of GitHub.",
  unsafeToken: "The file with the token of GitHub isn't used. It must be a file of your user, not a link, that no other user can open: chmod 600.",
  wrongToken: "The file with the token of GitHub has no fine-grained token, which begins with github_pat_.",
  tokenRefused: "GitHub refused the token. It may have ended. Put a new one in the file.",
  waitsForGithub: "GitHub asked the app to wait, because it received too many requests.",
  noAnswer: "GitHub gave no answer that the app can read.",
  notFound: "GitHub doesn't show the pull request.",
};

export function keepAwakeOf(isWanted: boolean, needed: () => boolean, onChange: () => void, platform: NodeJS.Platform = process.platform): KeepAwake {
  if (platform !== "darwin") return never("otherSystem");
  if (!isWanted) return never("turnedOff");
  return createKeepAwake({ system: createMacAwake({ server: process.pid }), needsAwake: needed, now: Date.now, after, onChange, onProblem: (problem) => writeLog(awakeProblems[problem]) });
}

function workOf({ board }: OpenTeam, { live, queue, limitQuestions, wake }: RunningTeam): TeamWork {
  const { pause, bots: queues, limits } = queue.view();
  return { isPaused: pause !== null, bots: live.bots(), queues, limits, runsCheck: board.runningChecks().length > 0, awakeSinceMilliseconds: wake.since(), willCloseQuestion: limitQuestions.willClose };
}

async function start(path: string, development: Development | null): Promise<void> {
  // The program that reads the log can end first. What is lost is a line of the log, so only these two streams ignore their errors.
  [process.stdout, process.stderr].forEach((stream) => stream.on("error", () => undefined));
  const read = await configurationAt(path);
  const { configuration } = read;
  if (read.warning && !development) console.error(read.warning);
  const configured = agentsOf(read);
  const agents = configured.map(({ agent }) => agent);
  const taskAgents = configured.filter(({ kind }) => !isOnlyOfTeam(kind)).map(({ entry, agent }) => ({ ...agent, name: entry }));
  const page: Page = development ? new Map() : await builtPage();
  const hook = configuration.team && permissionHookOf(configuration.team.folder);
  const answers = { permissions: configuration.team?.answersPermissions ?? false, questions: configuration.team?.answersQuestions ?? false };
  const programs = programsOf(configured, configuration.team?.folder ?? null, answers.permissions || answers.questions ? hook : null, answers.permissions ? "all" : "questions");
  const filesSeenBy = [...programs].filter(([, { agent }]) => agent.readsFiles).map(([entry]) => entry);
  const team = await teamOf(configuration.team, filesSeenBy);
  const foldersOfApp = [...read.folders, ...(configuration.team ? [await realpath(configuration.team.folder)] : []), ...(configuration.github ? [await placeOfToken(configuration.github.tokenFile)] : [])];
  const token = development?.token ?? createToken();
  const showAddress = (shown: string) => console.log(addressText(read, shown));
  const access = createAccess({ allowedOrigins: configuration.allowedOrigins, token, onNewAddress: development?.onNewToken ?? showAddress });
  const readState = () => {
    const seen = readTeam?.() ?? null;
    return applicationStateOf(liveAgents, liveWorkspaces, seen, boardPage?.revision(), roomsPage?.summaries(), notesPage?.revision(), readInbox?.(seen?.kind === "ready" ? seen : null), usage?.revision(), awake?.view(), browsers?.revision());
  };
  const browsers: Browsers | null = team && createBrowsers({ store: team.browsers, entries: { tokenOf: access.tokenOfBrowser, end: access.endBrowser, renewAddress: access.renewAddress }, now: Date.now, changed: () => source.changed() });
  const source = createStateSource({ read: readState, after });
  const sendHolds = createSendHolds(after);
  const ofHc = createTerminals({ command: configuration.hc, environment: process.env });
  const terminals = { ...ofHc, send: sendHolds.around(ofHc.send) };
  const links = createLinks({ terminals, now: () => performance.now(), after, onError: (error) => writeLog(`Keys for a terminal of another computer weren't sent: ${codeOf(error) ?? "unknown error"}`) });
  let listedTerminals = noTerminals;
  const menus = createOpeningMenus(Date.now);
  const startQuestions = createStartQuestions();
  const shownTerminals = () => startQuestions.shownIn(menus.shownIn(listedTerminals()));
  let teamMessageSaved = nothing;
  let isConnected = neverConnected;
  const messages = createMessages({ terminals, agents, listed: (session) => shownTerminals().find((terminal) => isSameTerminal(terminal, session)) ?? null, now: () => performance.now(), onBox: (session, held) => logged("The state of a message box wasn't saved", () => runningTeam?.queue.boxChanged(session, held), undefined), savedHeld: (session) => logged("The state of a message box couldn't be read", () => runningTeam?.queue.savedHeld(session) ?? null, "typed text"), enterProof: (session) => logged("The work in the background couldn't be read", () => runningTeam?.enterProof(session) ?? null, null), answers: links.answers, isReachable: (machine) => machine === null || liveAgents.machineState(machine) === "connected", onChange: source.changed });
  const typed: typeof messages.typed = (session, keys) => {
    messages.typed(session, keys);
    menus.typed(session, keys);
    runningTeam?.queue.typed(session);
  };
  const pageUse = createPageUse(Date.now);
  const attached = createTerminalSockets(viewsOf(terminals, typed, links, pageUse, sendHolds.isSending), (error) => writeLog(`The connection of a terminal was closed: ${codeOf(error) ?? "unknown error"}`));
  const { repositories } = configuration;
  const tasks = createTasks({
    repositories,
    agents: taskAgents,
    terminals,
    worktrees: createWorktrees(terminals),
    acceptsTasks: (machine) => acceptsTasksAt(machine, liveWorkspaces?.known() ?? null, liveAgents.machineState),
    isListed: (address) => liveAgents.agents().some((agent) => agent.address === address),
    now: Date.now,
    newName: () => `task-${randomBytes(4).toString("hex")}`,
  });
  const options = { runsOnThisComputer: configuration.coder === null, repositories: repositories.map(({ name, defaultBase }) => ({ name, defaultBase })), agents: taskAgents.map(({ name }) => name) };
  const checkRunner = createCheckRunner({ environment: process.env });
  const checkWorktrees = team && configuration.team && createCheckWorktrees({
    links: createRepositoryLinks({ environment: environmentOf(process.env) }),
    runner: checkRunner,
    botFolders: () => team.store.projects().flatMap(({ id }) => team.store.bots(id).map(({ folder }) => folder)),
    teamFolder: configuration.team.folder,
    onError: (error) => writeLog(`Git couldn't confirm the worktree of a Check: ${codeOf(error) ?? "unknown error"}`),
  });
  const teamCommand = configuration.team ? inShell(commandFileOf(configuration.team.folder)) : "";
  const files = createFiles();
  const images = team && createImages({ store: team.images, files: createImageFiles({ folder: team.imagesFolder, ofBots: team.botImagesFolder, files, longest: longestPicture }), now: Date.now, onError: (error) => writeLog(`An image of a message had a problem: ${codeOf(error) ?? "unknown error"}`) });
  await images?.start();
  const runningTeam = configuration.team && team && checkWorktrees && createTeam({ setup: read.setup, keepUsage: async (bot) => usageReader?.keepFilesOf(bot), onImagesDeleted: () => void images?.clean(), permissionReaders: permissionReadersOf(configured, hook), answers, checkRunner, checkWorktrees, folder: configuration.team.folder, team, teamCommand, terminals, agents, programs, menus, live: shownTerminals, messages, pageUse, isConnected: () => isConnected(), onChange: source.changed });
  const conflictWatch = team && runningTeam && configuration.team && createConflictWatch({
    store: team.cardConflicts, reader: createConflictReader({ environment: environmentOf(process.env), folder: join(configuration.team.folder, "comparisons") }), repositories, team: teamCommand, now: Date.now, after,
    onTold: runningTeam.queue.changed, onChange: source.changed, onError: (error) => writeLog(`The work of two cards wasn't compared: ${problemOf(error)}`),
  });
  const startQuestionsFollower = team && followStartQuestions({ startQuestions, sessions: team.sessions, programs, terminals, listed: () => listedTerminals(), after, onChange: source.changed, onError: (bot, error) => writeLog(`The screen of the bot ${bot} couldn't be read: ${problemOf(error)}`) });
  const pullRequests = team && runningTeam && configuration.github && watchPullRequests({
    store: team.pullRequests, reader: createGithubReader({ tokenFile: configuration.github.tokenFile, now: Date.now }), now: Date.now, after, onTold: runningTeam.queue.changed, onChange: source.changed,
    onProblem: (problem) => writeLog(`The checks of the pull requests aren't read, and the app tries again. ${pullRequestProblems[problem]}`),
    onError: (error) => writeLog(`The pull requests weren't looked at: ${problemOf(error)}`),
  });
  const awake = team && runningTeam && configuration.team && keepAwakeOf(configuration.team.keepsAwake, () => needsAwake(workOf(team, runningTeam), Date.now()), source.changed);
  const restores = team && runningTeam && createTeamRestores({ store: team.restores, onChange: runningTeam.queue.changed, now: Date.now });
  const inbox = team && runningTeam && createInbox({ store: team.inbox, onChange: runningTeam.queue.changed, now: Date.now });
  const crashes = team && runningTeam && createCrashes({ store: team.crashes, runs: createRuns(team.board, Date.now, checkRunner.identityOf, teamCommand), boardRevision: team.boardPage.revision, onChange: runningTeam.queue.changed, now: Date.now });
  const user = configuration.team?.user ?? null;
  let longWaits: LongWaits | null = null;
  let dailyCopy: CopyFollower | null = null;
  let isGuildClosed = false;
  const readInbox = team && createInboxReader(createInboxLines({ store: team.inbox, waits: team.waits, ...(crashes && { crashes }), user: user === null ? null : { name: user, isUserName: userRules(user).isUserName }, isConnected: () => liveAgents.connection() === "connected", agents: () => liveAgents.agents(), hasEnded: (bot) => longWaits?.hasEnded(bot) ?? false, silences: () => runningTeam?.silences.view() ?? [], willClose: (bot) => runningTeam?.limitQuestions.willClose(bot) ?? false, now: Date.now }), writeLog);
  const readTeam = team && runningTeam && restores && createTeamReader(team.id, runningTeam.live, runningTeam.queue, restores, () => dailyCopy?.failed() ?? null, () => isGuildClosed, [...programs.keys()], writeLog);
  const board = team && announced(team.board, () => {
    source.changed();
    runningTeam?.checkRuns.look();
  });
  const checks = team && configuration.team && createCardChecks({ board: team.board, store: team.checks, botsOf: team.store.bots, runner: checkRunner, teamFolder: configuration.team.folder, onChange: source.changed, now: Date.now });
  const waits = team && createCardWaits({
    board: team.board,
    store: team.waits,
    onChange: () => {
      source.changed();
      teamMessageSaved();
    },
    now: Date.now,
  });
  const boardPage = team && board && waits && createBoardPage({ store: board, team: teamCommand, works: team.works, waits, viewOf: (bot, session) => runningTeam?.background.viewOf(bot, session) ?? { kind: "notKnown" }, isInTurn: (bot) => runningTeam?.isInTurn(bot) ?? false, onMessage: () => teamMessageSaved(), identityOf: checkRunner.identityOf, command: checkRunner, pageStore: team.boardPage, pullRequests, projects: team.store.projects, botsOf: team.store.bots, now: Date.now });
  const rooms = team && announcedRooms(team.rooms, runningTeam ? runningTeam.queue.changed : source.changed, () => void images?.clean());
  const roomsPage = team && rooms && runningTeam && createRoomsPage(rooms, { ...team.roomsPage, ...team.roomTurns }, runningTeam.rooms.clock, Date.now);
  const notes = team && announcedNotes(team.notes, source.changed);
  const notesPage = notes && createNotesPage(notes, Date.now);
  const usageSources = usageSourcesOf(configured);
  const usageReader = team && createUsageReader({ store: team.usage, sources: usageSources, now: Date.now, after, onChange: source.changed, onError: (bot, error) => writeLog(`The tokens of ${bot ? `the bot ${bot}` : "the team"} couldn't be read: ${problemOf(error)}`) });
  const usage = team && usageReader && createUsageView({ store: team.usage, reader: usageReader, sources: usageSources, now: Date.now });
  const search = team && createSearch({ store: team.search, now: Date.now, after, tell: ({ problem }) => writeLog(`The search stopped, and the rest goes on: ${problem}`) });
  const remindersChanged = runningTeam && (() => {
    runningTeam.ownReminders.look();
    source.changed();
  });
  const commandSocket =
    configuration.team &&
    team &&
    board &&
    rooms &&
    notes &&
    usage &&
    checkWorktrees &&
    (await openCommandSocket({
      folder: configuration.team.folder,
      client: fileURLToPath(new URL("command/team.ts", import.meta.url)),
      command: createTeamCommand({ reminders: remindersChanged && createReminderCommand({ store: team.ownReminders, now: Date.now, onChange: remindersChanged, team: teamCommand }), models: runningTeam?.models ?? null, wait: (milliseconds) => new Promise((resolve) => void after(milliseconds, resolve)), team: teamCommand, store: team.store, board, notes, rooms, starts: createBotStarts(board, Date.now, checkRunner.identityOf, teamCommand), looks: knownLooks, usage: createUsageCommand({ usage, store: team.usage, now: Date.now }), worktrees: checkWorktrees, results: createResults({ store: board, team: teamCommand, hasReceipts: (agent) => programs.get(agent)?.conversations?.findReceipt !== undefined, newReceipt: () => randomBytes(16).toString("hex"), now: Date.now }), now: Date.now, ...(runningTeam && { live: runningTeam.live, queue: { whyWaits: runningTeam.queue.whyWaits, changed: () => teamMessageSaved() } }) }),
      peers: createPeers(),
      callerOf: createCallers({ sessions: team.sessions, terminals }),
      permissions: runningTeam ? runningTeam.permissions : null,
      log: writeLog,
      onClosed: () => {
        isGuildClosed = true;
        source.changed();
      },
    }).catch((error: unknown) => {
      throw startErrorOf(error);
    }));
  const server = await startServer({
    port: development ? 0 : configuration.port,
    access,
    page,
    // The empty lines let two branches change groups that are side by side without a conflict.
    routes: [
      ...taskRoutes(tasks, options),

      ...messageRoutes(messages),

      ...changesRoutes(createChanges({ terminals, worktrees: createWorktrees(terminals) })),

      ...(configuration.coder ? workspaceRoutes(() => liveWorkspaces) : []),

      ...(runningTeam ? [...teamRoutes(runningTeam.live, runningTeam.queue), ...modelRoutes(runningTeam.models), ...permissionRoutes(runningTeam.permissions), ...questionRoutes(runningTeam.questions)] : []),

      ...(runningTeam ? botFolderRoutes(runningTeam.botFolders) : []),

      ...(team && remindersChanged ? [reminderRoute((bot, reminder) => {
        const cancelled = team.ownReminders.cancel(bot, reminder, Date.now());
        remindersChanged();
        return cancelled;
      })] : []),

      ...(team ? [botMemoryRoute(files, () => team.store.projects().flatMap(({ id }) => team.store.bots(id)))] : []),

      ...(restores ? restoreRoutes(restores) : []),

      ...(inbox && crashes ? inboxRoutes(inbox, crashes) : []),

      ...(team && runningTeam ? awayRoutes(createAway({ store: team.away, off: () => team.inbox.troubles(Date.now()).off, limits: () => runningTeam.queue.view().limits, now: Date.now })) : []),

      ...(team && runningTeam ? teamSetupRoutes(createTeamSetup({ setup: read.setup, files: createSetupFiles(), store: team.store, models: team.models, home: homedir(), writersOf }), runningTeam.createFromSetup) : []),

      ...(team ? [setupWritingRoute(createSetupWriting({ files: createSetupFiles(), store: team.store, models: team.models, home: homedir() }))] : []),

      ...(checks && runningTeam ? checkRoutes(checks, runningTeam.checkRuns) : []),

      ...(waits ? waitRoutes(waits) : []),

      ...(boardPage ? [...boardRoutes(boardPage), runStatesRoute(boardPage.runStates), ...botPermissionRoutes(boardPage), ...botStartRoutes(boardPage), ...botOperatorRoutes(boardPage), ...botOrganizerRoutes(boardPage), ...botModelChangerRoutes(boardPage), ...botRecorderRoutes(boardPage)] : []),

      ...(notesPage ? noteRoutes(notesPage) : []),

      ...(browsers ? browserRoutes(browsers) : []),

      ...(team ? [conversationRoute(createConversation({ sessions: team.sessions, queue: team.queue, questionAnswers: team.questionAnswers, turnStops: team.turnStops, programs }), createConversationAround({ sessions: team.sessions, queue: team.queue, questionAnswers: team.questionAnswers, turnStops: team.turnStops, programs })), sentStatesRoute(team.queue.sentStates), stepRoute(createOpenStep({ sessions: team.sessions, queue: team.queue, questionAnswers: team.questionAnswers, turnStops: team.turnStops, programs, realPath: createFolders().realPath, foldersOfApp })), fileRoute(createOpenFile({ store: team.store, files, openFolders: read.openFolders, foldersOfApp })), openFileRoute(createOpenOutside({ store: team.store, files, opener: fileOpenerOf(process.platform, process.env), openFolders: read.openFolders, foldersOfApp, now: Date.now }))] : []),

      ...(images ? [...imageRoutes(images), ...attachedFileRoutes(images)] : []),

      ...(search ? searchRoutes(search) : []),

      ...(usage ? [usageRoute(usage)] : []),

      ...(rooms && roomsPage && runningTeam ? roomRoutes(createRoomMessages(rooms, Date.now, runningTeam.images), roomsPage) : []),
    ],
    openRoutes: team && browsers ? entryRoutes({ browsers, proofs: createKeyProofs(() => performance.now()), server: team.id }) : [],
    sockets: [source.route, attached.route],
    log: ({ method, route, status }) => writeLog(`${method} ${route} ${status}`),
  }).catch((error: unknown) => {
    if (codeOf(error) === "EADDRINUSE") throw new StartError(`port: ${configuration.port} is in use by another program.`);
    throw error;
  });
  const terminalsChanged = () => {
    messages.terminalsChanged();
    runningTeam?.workingTurns.changed();
    runningTeam?.background.terminalsChanged();
    runningTeam?.hours.look();
    runningTeam?.permissions.terminalsChanged();
    runningTeam?.questions.terminalsChanged();
    source.changed();
    logged("The queue couldn't look at the terminals", () => runningTeam?.queue.terminalsChanged(), undefined);
    runningTeam?.rooms.ask();
  };
  const liveAgents = followAgents({ terminals, agents, after, onChange: terminalsChanged, heldBecause: messages.heldBecause, onCreated: messages.created });
  const liveWorkspaces = configuration.coder && followWorkspaces({
    machines: createMachines({ ...configuration.coder, environment: process.env, timeoutMilliseconds: coderTimeout, turnTimeoutMilliseconds: turnTimeout }),
    agents: liveAgents.agents,
    isCreatingTask: tasks.isCreatingTask,
    after,
    onChange: source.changed,
  });
  listedTerminals = liveAgents.terminals;
  isConnected = () => liveAgents.connection() === "connected";
  if (runningTeam) {
    teamMessageSaved = runningTeam.delivering.lookAtNew;
    runningTeam.live.start();
    runningTeam.background.start();
    runningTeam.models.start();
    runningTeam.laterTexts.start();
    runningTeam.results.start();
    runningTeam.checkRuns.look();
    runningTeam.reminders.start();
    runningTeam.silentQuestions.start();
    runningTeam.wake.start();
    runningTeam.ownReminders.look();
    runningTeam.limitQuestions.start();
    startQuestionsFollower?.start();
    runningTeam.delivering.lookAtAll();
    runningTeam.rooms.ask();
  }
  search?.start();
  usageReader?.start();
  longWaits = runningTeam?.followLongWaits() ?? null;
  runningTeam?.hours.start();
  runningTeam?.silences.start();
  conflictWatch?.start();
  pullRequests?.start();
  const botFiles = team && followBotFiles({ bots: () => team.store.projects().flatMap(({ id }) => team.store.bots(id)), files, copies: team.botCopies, now: Date.now, after, tell: (notice) => console.error(textOfFiles(notice)) });
  const copyDaily = async (day: string, { store }: OpenTeam) => {
    const copy = await store.copyDaily(day);
    botFiles?.look();
    return copy;
  };
  dailyCopy = team && followDailyCopy({ copy: (day) => copyDaily(day, team), lastGoodCopy: team.store.lastGoodCopy, now: Date.now, after, tell: (notice) => console.error(textOf(notice)), onChange: source.changed });

  awake?.start();
  void images?.separate();

  const stop = async () => {
    awake?.stop();
    longWaits?.stop();
    runningTeam?.hours.stop();
    runningTeam?.ownReminders.stop();
    runningTeam?.silences.stop();
    conflictWatch?.stop();
    pullRequests?.stop();
    search?.stop();
    usageReader?.stop();
    runningTeam?.rooms.stop();
    runningTeam?.wake.stop();
    runningTeam?.limitQuestions.stop();
    startQuestionsFollower?.stop();
    runningTeam?.live.stop();
    runningTeam?.models.stop();
    const backgroundEnded = runningTeam?.background.stop();
    runningTeam?.laterTexts.stop();
    runningTeam?.results.stop();
    runningTeam?.reminders.stop();
    runningTeam?.silentQuestions.stop();
    const checksEnded = runningTeam?.checkRuns.stop();
    const delivered = runningTeam?.delivering.stop();
    liveAgents.stop();
    terminals.stopReading();
    liveWorkspaces?.stop();
    attached.closeAll();
    runningTeam?.keyHours.save();
    links.stop();
    dailyCopy?.stop();
    botFiles?.stop();
    await server.close();
    await commandSocket?.close();
    await delivered;
    await checksEnded;
    await backgroundEnded;
    await team?.close();
    process.exit(0);
  };
  let stoppingSince: number | null = null;
  const askToStop = () => {
    if (stoppingSince === null) {
      stoppingSince = performance.now();
      void stop();
      return;
    }
    if (performance.now() - stoppingSince <= longestStop) return;
    console.error(`The server didn't stop in ${longestStop / 1000} seconds and was ended. A message that it was sending can be left as not confirmed.`);
    process.exit(1);
  };
  (["SIGINT", "SIGTERM", "SIGHUP"] as const).forEach((signal) => process.on(signal, askToStop));
  if (development) development.onListening(server.port);
  if (!development) showAddress(token);
}

export const startApplication = (path: string, development: Development | null = null): Promise<void> => start(path, development).catch(explainAndExit);

if (import.meta.main) await startApplication(process.argv[2] ?? defaultConfigurationPath());
