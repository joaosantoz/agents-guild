import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { test as base, expect, type Locator, type Page } from "@playwright/test";

export { expect };

export async function freePort(): Promise<number> {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  server.close();
  return port;
}

const isRunning = (pid: number): boolean => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};

export const programsOf = (folder: string): readonly number[] => readFileSync(`${folder}/programs`, "utf8").split("\n").filter(Boolean).map(Number);

// A program that the server started can go on after it, such as an `hc run`, and write in the folder.
async function waitForPrograms(folder: string): Promise<void> {
  await expect.poll(() => programsOf(folder).filter(isRunning), { message: "programs that the server started and are still running", timeout: 10_000 }).toEqual([]);
}

async function launch(folder: string, port: number, claudeOptions: readonly string[]) {
  writeFileSync(`${folder}/config.json`, JSON.stringify({ port, hc: `${folder}/hc`, agents: { claude: [`${folder}/claude`, ...claudeOptions] }, team: { folder: `${folder}/team`, user: "zoe", setup: "team.json" } }));
  const environment = { PATH: process.env.PATH, HOME: `${folder}/home`, FAKE_HC_FOLDER: folder, PROGRAMS_FILE: `${folder}/programs` };
  const options = ["--import", new URL("fakes/children.ts", import.meta.url).href, fileURLToPath(new URL("../server/main.ts", import.meta.url)), `${folder}/config.json`];
  const child = spawn(process.execPath, options, { env: environment, stdio: ["ignore", "pipe", "pipe"] });
  const ended = once(child, "exit");
  let log = "";
  child.stderr.on("data", (data) => void (log += data));
  const url = await new Promise<string>((resolve, reject) => {
    let output = "";
    child.stdout.on("data", (data) => {
      output += data;
      const [, found] = /^Open (\S+)\n/.exec(output) ?? [];
      if (found) resolve(found);
    });
    child.once("close", () => reject(new Error(`the server ended: ${log}`)));
  });
  const stop = async () => {
    const timer = setTimeout(() => child.kill("SIGKILL"), 10_000);
    child.kill("SIGTERM");
    await ended;
    clearTimeout(timer);
    writeFileSync(`${folder}/stopped`, "");
    await waitForPrograms(folder);
  };
  return { url, stop, ended, log: () => log };
}

// Another program can take the port between the moment it is chosen and the moment the server opens it.
export async function startServer(folder: string, choosePort: () => Promise<number> = freePort, attempts = 3, claudeOptions: readonly string[] = []): ReturnType<typeof launch> {
  const port = await choosePort();
  return launch(folder, port, claudeOptions).catch((error: Error) => {
    if (attempts === 1 || !error.message.includes(`port: ${port} is in use`)) throw error;
    return startServer(folder, choosePort, attempts - 1, claudeOptions);
  });
}

export function teamOf(page: Page, folder: string, url: string) {
  const { origin, hash } = new URL(url);
  const headers = { Authorization: `Bearer ${hash.slice("#token=".length)}`, Origin: origin };
  const post = async (path: string, data: object = {}) => {
    const response = await page.request.post(`${origin}/api/${path}`, { headers, data });
    expect(response.ok(), `${path}: ${response.status()} ${await response.text()}`).toBe(true);
    const text = await response.text();
    return text ? JSON.parse(text) : null;
  };
  const offBot = async (project: number, name: string, own = `${folder}/${name}`): Promise<number> => {
    mkdirSync(own, { recursive: true });
    return (await post("team/bots", { project, name, agent: "claude", folder: own, description: "", reusesFolder: false })).id;
  };
  return {
    folder,
    url,
    open: (tab = page) => tab.goto(url),
    project: async (name: string, cardPrefix: string): Promise<number> => (await post("team/projects", { name, cardPrefix })).id,
    bot: async (project: number, name: string): Promise<number> => {
      const id = await offBot(project, name);
      await post(`team/bots/${id}/start`);
      return id;
    },
    offBot,
    letOrganize: (project: number, bot: number) => post(`board/bots/${bot}/organizer`, { project, isOrganizer: true }),
    letRecord: (project: number, bot: number) => post(`board/bots/${bot}/recorder`, { project, isRecorder: true }),
    category: async (project: number, version: number, name: string): Promise<number> => (await post(`team/projects/${project}/categories`, { version, name })).id,
    removeCategory: (category: number, version: number) => post(`team/categories/${category}/remove`, { version }),
    chooseCategory: (bot: number, version: number, category: number | null) => post(`team/bots/${bot}/category`, { version, category }),
    lead: (bot: number, version: number, lead: number | null) => post(`team/bots/${bot}/lead`, { version, lead }),
    remove: (bot: number) => post(`team/bots/${bot}/remove`),
    archive: (bot: number) => post(`team/bots/${bot}/archive`),
    bringBack: (bot: number) => post(`team/bots/${bot}/bring-back`),
    describe: (bot: number, description: string) => post(`team/bots/${bot}/describe`, { description }),
    pin: (bot: number) => post(`team/bots/${bot}/pin`),
    makeFolder: (name: string) => mkdirSync(`${folder}/${name}`),
    turnOn: (bot: number) => post(`team/bots/${bot}/start`),
    // A conversation that Claude Code has in the folder of this bot, from before the bot. Without a text it has no message.
    oldConversation: (bot: string, text: string | null, author: "user" | "assistant" = "assistant", minutesAgo = 5): string => {
      const cwd = `${folder}/${bot}`;
      const place = `${folder}/home/.claude/projects/${cwd.replaceAll(/[^a-zA-Z0-9]/g, "-")}`;
      const id = randomUUID();
      const timestamp = new Date(Date.now() - minutesAgo * 60_000).toISOString();
      const message = author === "user" ? { role: "user", content: text } : { role: "assistant", stop_reason: "end_turn", content: [{ type: "text", text }] };
      mkdirSync(place, { recursive: true });
      writeFileSync(`${place}/${id}.jsonl`, `${JSON.stringify(text === null ? { type: "summary", cwd } : { type: author, uuid: randomUUID(), cwd, timestamp, message })}\n`);
      return id;
    },
    room: async (project: number, name: string, members: readonly number[]): Promise<number> => (await post("rooms", { project, name, members })).id,
    removeRoom: (room: number) => post(`rooms/${room}/remove`),
    turnOff: (bot: number) => post(`team/bots/${bot}/stop`),
    card: (project: number, title: string, bot: number | null = null) => post(`board/${project}/cards`, { id: randomUUID(), title, details: "", doneWhen: "", priority: null, cardKind: null, bot }),
    epic: async (project: number, name: string): Promise<number> => (await post(`board/${project}/epics`, { id: randomUUID(), name })).epic.id,
    doneCard: async (project: number, title: string, choices: { readonly bot?: number; readonly priority?: string; readonly epic?: number } = {}): Promise<void> => {
      const { card } = await post(`board/${project}/cards`, { id: randomUUID(), title, details: "", doneWhen: "", priority: null, cardKind: null, bot: null, epic: null, ...choices });
      await post(`board/${project}/cards/${card.number}/move`, { version: card.version, place: "done", before: null });
    },
    // Many cards that the user moved to Done, one after another. They are written in the database, because each one would be two requests.
    doneCards: (project: number, titles: readonly string[]): void => {
      const database = new DatabaseSync(`${folder}/team/team.db`);
      database.exec("pragma busy_timeout = 5000; begin immediate");
      const { last } = database.prepare("select max(number) as last from card where project = ?").get(project) ?? {};
      const card = database.prepare("insert into card (project, number, title, place, position) values (?, ?, ?, 'done', ?)");
      const change = database.prepare("insert into card_change (card, project, author, field, previous, value, created_ms) values (?, ?, 'user', 'place', 'backlog', 'done', ?)");
      titles.forEach((title, index) => change.run(card.run(project, Number(last) + index + 1, title, index + 1).lastInsertRowid, project, Date.now() + index));
      database.exec("commit");
      database.close();
    },
    comment: (project: number, card: number, text: string) => post(`board/${project}/cards/${card}/comment`, { id: randomUUID(), text }),
    approve: (project: number, card: number, version: number) => post(`board/${project}/cards/${card}/approve`, { version }),
    writeDetails: (project: number, card: number, details: string, version = 1) => post(`board/${project}/cards/${card}/edit`, { version, details }),
    removeCard: (project: number, card: number, version: number) => post(`board/${project}/cards/${card}/remove`, { version }),
    // A card whose Check failed and needs the user. The run is written in the database, because no bot of these tests gives a result.
    failedCheck: async (project: number, bot: number, title: string, output: string): Promise<void> => {
      const { card } = await post(`board/${project}/cards`, { id: randomUUID(), title, details: "", doneWhen: "", priority: null, cardKind: null, bot });
      const at = `board/${project}/cards/${card.number}`;
      await post(`${at}/move`, { version: card.version, place: "doing", before: null });
      const { place } = await (await page.request.get(`${origin}/api/${at}/check`, { headers })).json();
      await post(`${at}/check/save`, { command: "npm test", folderIdentity: place.identity, seen: null, isTeamDataConfirmed: false, allowsWorktree: false });
      const database = new DatabaseSync(`${folder}/team/team.db`);
      database.exec(`pragma busy_timeout = 5000; begin immediate;
        insert into session (id, bot, opened_ms, ended_ms) values (900, ${bot}, 1, 1);
        insert into card_run (id, card, project, bot, card_version, started_ms, check_at_start, state, asked_ms) select 900, card, project, ${bot}, 1, 1, id, 'needs user', 2 from card_check;
        insert into message (id, project, author, text, created_ms, run, run_part) values (900, ${project}, 'app', 'go', 1, 900, 'card');
        insert into delivery (message, project, bot, state, ended_ms) values (900, ${project}, ${bot}, 'cancelled', 1);
        insert into card_result (id, run, session, kind, text, receipt, given_ms, settled_ms, outcome) values (900, 900, 900, 'done', 'The button is blue now', '${"1".repeat(32)}', 1, 1, 'counted');`);
      database
        .prepare("insert into check_run (run, card, saved_check, result, state, ending, code, output, left_open, started_ms, ended_ms, ended_by, after_change, step, created_ms) select 900, card, id, 900, 'failed', 'exit code', 1, ?, 0, 1000, 49000, 'app', (select max(id) from card_change where card = card_check.card), 9, 1 from card_check")
        .run(output);
      database.exec("commit");
      database.close();
    },
    // The second card is started, and waits for the first.
    waitingCard: async (project: number, bot: number, first: string, second: string): Promise<{ readonly removeFirst: () => Promise<void> }> => {
      const create = async (title: string): Promise<number> => (await post(`board/${project}/cards`, { id: randomUUID(), title, details: "", doneWhen: "", priority: null, cardKind: null, bot })).card.number;
      const [waited, number] = [await create(first), await create(second)];
      const at = `board/${project}/cards/${number}`;
      await post(`${at}/waits/add`, { version: 1, card: waited });
      const { card, history } = await (await page.request.get(`${origin}/api/${at}`, { headers })).json();
      const { source, id } = history.at(-1);
      await post(`${at}/start`, { request: randomUUID(), version: card.version, lastLine: { source, id }, check: null, missing: null });
      return { removeFirst: () => post(`board/${project}/cards/${waited}/remove`, { version: 1 }) };
    },
    // A bot that manages the board moved the card to Done. It is written in the database, because no bot of these tests has a turn for it.
    movedToDoneBy: (project: number, bot: number, number: number): void => {
      const database = new DatabaseSync(`${folder}/team/team.db`);
      database.exec(`pragma busy_timeout = 5000; begin immediate;
        insert into card_change (card, project, author, author_bot, field, previous, value, created_ms) select id, project, 'bot', ${bot}, 'place', place, 'done', 1 from card where project = ${project} and number = ${number};
        update card set place = 'done', version = version + 1 where project = ${project} and number = ${number};
        commit`);
      database.close();
    },
    saveCheck: async (project: number, card: number, command: string): Promise<void> => {
      const at = `board/${project}/cards/${card}/check`;
      const { check, place } = await (await page.request.get(`${origin}/api/${at}`, { headers })).json();
      await post(`${at}/save`, { command, folderIdentity: place.identity, seen: check?.id ?? null, isTeamDataConfirmed: false, allowsWorktree: false });
    },
    rename: (project: number, card: number, title: string) => post(`board/${project}/cards/${card}/edit`, { version: 1, title }),
    writeToBot: (project: number, bot: number, text: string) => post("team/messages", { request: randomUUID(), project, to: [bot], text }),
    writeInRoom: (room: number, text: string, bots: readonly number[]) => post(`rooms/${room}/messages`, { id: randomUUID(), text, bots }),
    messagesIn: async (room: number): Promise<number> => (await (await page.request.get(`${origin}/api/rooms/${room}/messages`, { headers })).json()).messages.length,
    saveLimits: (percent: number) => {
      const saved = { accountUuid: "made-up", fetchedAtMs: Date.now(), utilization: { limits: [{ kind: "session", percent, resets_at: new Date(Date.now() + 3_600_000).toISOString() }] } };
      writeFileSync(`${folder}/home/.claude.json`, JSON.stringify({ oauthAccount: { accountUuid: "made-up" }, cachedUsageUtilization: saved }));
    },
    // A result is given with the command of the team, as the stop of another bot, and "waitsFor" is a file that lets the turn go on.
    willAnswer: (bot: string, ...answers: readonly (string | { readonly boards: readonly string[]; readonly waitsFor?: string } | { readonly organizes: readonly string[]; readonly waitsFor?: string } | { readonly describes: string; readonly version: number; readonly text: string; readonly waitsFor?: string } | { readonly dresses: string; readonly version: number; readonly class: string; readonly waitsFor?: string } | { readonly turnsOff: string; readonly reason: string; readonly waitsFor?: string } | { readonly writesTo: string; readonly text: string; readonly waitsFor?: string } | { readonly result: "done" | "not-finished" | "needs-user"; readonly text: string; readonly waitsFor?: string })[]) => appendFileSync(`${folder}/answers-${bot}`, answers.map((answer) => `${JSON.stringify(answer)}\n`).join("")),
    // How many messages arrived at the bots, and how many already have their answer saved.
    delivered: (): { readonly arrived: number; readonly ended: number } => {
      const database = new DatabaseSync(`${folder}/team/team.db`, { readOnly: true });
      const { arrived, ended } = database.prepare("select count(arrived_ms) as arrived, count(ended_ms) as ended from delivery").get() ?? {};
      database.close();
      return { arrived: Number(arrived), ended: Number(ended) };
    },
    goOn: (file: string) => writeFileSync(`${folder}/${file}`, ""),
    received: (bot: string): readonly string[] => (existsSync(`${folder}/received-${bot}`) ? readFileSync(`${folder}/received-${bot}`, "utf8") : "").split("\n").filter(Boolean).map((line) => JSON.parse(line)),
  };
}

export function makeFolder(): string {
  const folder = realpathSync(mkdtempSync("/tmp/agents-guild-page-"));
  mkdirSync(`${folder}/home`);
  for (const program of ["hc", "claude"]) symlinkSync(fileURLToPath(new URL(`fakes/${program}.ts`, import.meta.url)), `${folder}/${program}`);
  return folder;
}

export type Team = ReturnType<typeof teamOf>;

export const test = base.extend<{ readonly team: Team; readonly claudeOptions: readonly string[] }>({
  // What the command of claude in the configuration has after its name.
  claudeOptions: [[], { option: true }],
  team: async ({ page, claudeOptions }, use, testInfo) => {
    const folder = makeFolder();
    const problems: string[] = [];
    page.on("pageerror", ({ message }) => problems.push(message));
    const server = await startServer(folder, freePort, 3, claudeOptions);
    await use(teamOf(page, folder, server.url));
    // The page still reads while the server stops, and a route that a test changed would fail the test without an answer.
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await server.stop();
    rmSync(folder, { recursive: true, force: true });
    if (testInfo.status !== testInfo.expectedStatus) console.log(`The server of "${testInfo.title}" wrote:\n${server.log()}`);
    expect(problems, "errors of the page").toEqual([]);
  },
});

export const inbox = (page: Page) => page.getByRole("region", { name: /^Inbox/ });
export const conversationOf = (page: Page, bot: string) => page.getByLabel(`Conversation of ${bot}`, { exact: true });
export const messagesOf = (page: Page, room: string) => page.getByLabel(`Messages of ${room}`, { exact: true });

const rowOf = (page: Page, name: string) => page.getByRole("navigation", { name: "Conversations" }).getByRole("button", { name: new RegExp(`^${name}(,| |$)`) });

export const inboxButton = (page: Page) => page.getByRole("button", { name: /^Inbox(,|$)/ });
export const roomsButton = (page: Page) => page.locator(".dock").getByRole("button", { name: /^Rooms(,|$)/ });

// Pressing the button of the page that is open closes that page, so an open Inbox is only read.
export async function openInbox(page: Page): Promise<void> {
  if (!(await inbox(page).isVisible())) await inboxButton(page).click();
}

export async function pauseTeam(page: Page): Promise<void> {
  await page.locator(".dock").getByText("Team", { exact: true }).click();
  await page.getByRole("button", { name: /^Pause all the bots/ }).click();
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  await expect(page.locator(".pausedTeam")).toBeVisible();
}

export const openRow = (page: Page, name: string) => rowOf(page, name).click();
export const row = rowOf;
export const roomsPage = (page: Page) => page.getByRole("region", { name: "Rooms", exact: true });

export async function openRoom(page: Page, name: string): Promise<void> {
  if (!(await roomsPage(page).isVisible())) await roomsButton(page).click();
  await roomsPage(page).getByRole("button", { name: new RegExp(`^${name}(,| |$)`) }).click();
}

// The messages between bots come closed, in signs.
export async function openSign(area: Locator, name: string | RegExp): Promise<void> {
  const sign = area.getByRole("button", { name });
  if ((await sign.getAttribute("aria-expanded")) === "false") await sign.click();
}

export async function writeTo(page: Page, bot: string, text: string): Promise<void> {
  const letter = page.getByRole("form", { name: `Message to ${bot}` });
  if (!(await letter.isVisible())) await openRow(page, bot);
  await letter.getByRole("textbox").fill(text);
  await letter.getByRole("button", { name: "Send", exact: true }).click();
}

// What the bot was doing leaves the page after its answer, and changes the height of what is above.
export async function settle(area: Locator): Promise<void> {
  let height = -1;
  await expect.poll(async () => {
    const before = height;
    height = await area.evaluate((element) => element.scrollHeight);
    return height === before;
  }, { intervals: [500] }).toBe(true);
}

// Drawing a message writes its time, so the times that are written count the drawings of the message of that moment.
export async function countDrawings(page: Page, atMilliseconds: number): Promise<() => Promise<number>> {
  await page.addInitScript((time) => {
    const counted = globalThis as unknown as { drawings: number; Date: DateConstructor };
    counted.drawings = 0;
    counted.Date = class extends Date {
      override toISOString() {
        if (this.getTime() === time) counted.drawings += 1;
        return super.toISOString();
      }
    } as DateConstructor;
  }, atMilliseconds);
  return () => page.evaluate(() => (globalThis as unknown as { drawings: number }).drawings);
}
