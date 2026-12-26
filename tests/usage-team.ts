import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { type TestContext } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { createClaudeLimits } from "../server/adapters/claude/limits.ts";
import { createClaudeUsage } from "../server/adapters/claude/usage.ts";
import { openTeam } from "../server/adapters/sqlite/team.ts";
import type { UsageSource, UsageTokens } from "../server/core/ports/usage.ts";
import { deliveryRules } from "../server/core/team/queue.ts";
import { createUsageReader } from "../server/core/team/usage-reading.ts";
import { createUsageView } from "../server/core/team/usage.ts";
import { rowsIn, temporaryFolder, writeIn } from "./team-folders.ts";

export const hour = 3_600_000;
export const day = 24 * hour;
export const noon = new Date(2026, 11, 25, 12).getTime();
export const secret = "a text that nobody may see";

export type Numbers = readonly [input: number, cacheWritten: number, cacheRead: number, output: number];
export type Given = { readonly at?: number; readonly model?: string; readonly tokens?: Numbers; readonly usage?: unknown; readonly folder?: string };

export const tokens = (...[input, cacheWritten, cacheRead, output]: Numbers): UsageTokens => ({ input, cacheWritten, cacheRead, output });
export const usageOf = ([input, written, read, output]: Numbers) => ({ input_tokens: input, cache_creation_input_tokens: written, cache_read_input_tokens: read, output_tokens: output });
export const textOf = (...lines: readonly unknown[]) => lines.map((line) => `${typeof line === "string" ? line : JSON.stringify(line)}\n`).join("");

export async function until(what: string, isDone: () => boolean): Promise<void> {
  const limit = Date.now() + 10_000;
  while (!isDone()) {
    assert.ok(Date.now() < limit, `waited too long for ${what}`);
    await pause(5);
  }
}

export async function place(context: TestContext) {
  const root = temporaryFolder(context);
  const home = `${root}/home`;
  mkdirSync(home);
  const team = await openTeam({ rules: deliveryRules, folder: `${root}/team`, now: () => noon });
  context.after(team.close);
  const clock = { now: noon };
  team.store.createProject({ name: "one", cardPrefix: "ONE" });
  team.store.createProject({ name: "two", cardPrefix: "TWO" });
  const add = (name: string, { agent = "claude", folder = name, project = 1 } = {}) => {
    mkdirSync(`${root}/${folder}`, { recursive: true });
    const made = team.store.createBot({ project, name, agent, folder: `${root}/${folder}`, description: "", reusesFolder: true }, clock.now);
    assert.equal(made.kind, "created");
    return made.kind === "created" ? made.id : 0;
  };
  const answer = (id: string, { at = noon - hour, model = "model-a", tokens: numbers = [1, 10, 100, 1000], usage = usageOf(numbers), folder = "maple" }: Given = {}) => ({
    type: "assistant", timestamp: new Date(at).toISOString(), cwd: `${root}/${folder}`, message: { id, model, usage, content: [{ type: "text", text: secret }] },
  });
  const pathOf = (folder: string, name: string) => join(home, ".claude", "projects", `${root}/${folder}`.replace(/[^a-zA-Z0-9]/g, "-"), `${name}.jsonl`);
  const write = (folder: string, name: string, ...lines: readonly unknown[]) => {
    mkdirSync(dirname(pathOf(folder, name)), { recursive: true });
    writeFileSync(pathOf(folder, name), textOf(...lines));
    return pathOf(folder, name);
  };
  const errors: (readonly [number, unknown])[] = [];
  const start = (others: Readonly<Record<string, UsageSource>> = {}) => {
    let changes = 0;
    const files = createClaudeUsage(home);
    const sources = new Map<string, UsageSource>([["claude", { files, readLimits: createClaudeLimits(home) }], ...Object.entries(others)]);
    const waits: { readonly milliseconds: number; readonly run: () => void }[] = [];
    const reader = createUsageReader({
      store: team.usage, sources, now: () => clock.now, onChange: () => void (changes += 1), onError: (bot, error) => void errors.push([bot, error]),
      after: (milliseconds, run) => {
        if (milliseconds < 1000) setImmediate(run);
        else waits.push({ milliseconds, run });
        return () => undefined;
      },
    });
    context.after(reader.stop);
    const usage = createUsageView({ store: team.usage, reader, sources, now: () => clock.now });
    const ends = async (run: () => unknown) => {
      const before = changes;
      await run();
      await until("the reading to end", () => changes >= before + 2);
    };
    const readAll = () => {
      clock.now += 61_000;
      return ends(reader.ask);
    };
    const view = async (project = 1) => {
      const found = await usage.read(project);
      assert.ok(found);
      return found;
    };
    const ready = async (project = 1) => {
      const { usage: found } = await view(project);
      assert.ok("bots" in found, found.kind);
      return found;
    };
    return { files, reader, usage, ends, readAll, view, ready, waits, changes: () => changes };
  };
  const database = `${root}/team/team.db`;
  return { root, home, team, clock, add, answer, write, pathOf, errors, start, rows: (sql: string) => rowsIn(database, sql), change: (sql: string) => writeIn(database, sql) };
}

export type Ready = Awaited<ReturnType<ReturnType<Awaited<ReturnType<typeof place>>["start"]>["ready"]>>;
export type Period = Ready["today"] | Ready["lastSevenDays"] | Ready["allTime"];
export const known = (period: Period) => {
  assert.ok(period.kind === "known", period.kind);
  return period;
};
export const ofBot = (period: Period, bot: number) => known(period).bots.find((found) => found.bot === bot);
export const tokensOf = (period: Period, bot: number) => {
  const found = ofBot(period, bot);
  return found?.kind === "known" ? found.tokens : (found?.kind ?? null);
};
