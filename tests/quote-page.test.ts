import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import type { ConversationEntry } from "../contract/conversation.ts";
import { openTeam } from "../server/adapters/sqlite/team.ts";
import { deliveryRules } from "../server/core/team/queue.ts";
import { createSearch } from "../server/core/team/search.ts";
import { searchRoutes } from "../server/http/search.ts";
import type { Ask } from "../web/connection.ts";
import { entryOf } from "../web/conversation/target.ts";
import { searchRequests } from "../web/search/requests.ts";
import { savedText } from "../web/search/text.ts";
import { temporaryFolder, writeIn } from "./team-folders.ts";

const longText = `The river is high. ${"Look at the bridge. ".repeat(20)}`;
const entry: ConversationEntry = { kind: "message", id: "original", atMilliseconds: 0, text: longText, cutFrom: null, author: { kind: "app" }, delivery: 1, message: 1, quote: null, state: "finished" };
const piece = { text: `${longText.slice(0, 200)}…`, matches: [], isCutBefore: false, isCutAfter: false };

async function pressQuoteOf(context: TestContext, author: "'app', null" | "'bot', 2") {
  const place = temporaryFolder(context);
  const folder = join(place, "team");
  const team = await openTeam({ rules: deliveryRules, folder, now: () => 1 });
  context.after(() => team.close());
  team.store.createProject({ name: "one", cardPrefix: "ONE" });
  ["maple", "pebble"].forEach((name) => {
    mkdirSync(join(place, name));
    team.store.createBot({ project: 1, name, agent: "claude", folder: join(place, name), description: "", reusesFolder: false }, 1);
  });
  writeIn(join(folder, "team.db"), `insert into message (project, author, author_bot, text, created_ms) values (1, ${author}, '${longText}', 1); insert into delivery (message, project, bot) values (1, 1, 1)`);
  team.store.removeBot(2, 2);
  const route = searchRoutes(createSearch({ store: team.search, now: () => 1, after: () => () => undefined, tell: assert.fail })).find(({ pattern }) => pattern.endsWith("/:message")) ?? assert.fail();
  const ask: Ask = async (path) => {
    const { pathname, searchParams } = new URL(path, "http://page");
    const [, , , project = "", , message = ""] = pathname.split("/");
    const { status, body } = await route.answer({ parameters: { project, message }, query: searchParams, body: null });
    return Response.json(body, { status });
  };
  const sent = await searchRequests(ask).message(1, 1, 1);
  const target = sent.kind === "done" ? sent.answer.target : null;
  return { opened: target && entryOf([entry], target), saved: savedText(sent, piece, "quote") };
}

test("a quote of a message of the app leads to the original, and its whole text is there when the original isn't", async (context) => {
  assert.deepEqual(await pressQuoteOf(context, "'app', null"), { opened: "original", saved: { text: longText, note: "" } });
});

test("a quote of a bot that was removed later leads to the original, and its whole text is there when the original isn't", async (context) => {
  assert.deepEqual(await pressQuoteOf(context, "'bot', 2"), { opened: "original", saved: { text: longText, note: "" } });
});
