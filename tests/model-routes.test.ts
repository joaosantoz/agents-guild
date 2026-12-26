import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { request } from "node:http";
import { text } from "node:stream/consumers";
import test from "node:test";
import type { Asked, ModelChanges } from "../server/core/team/model-changes.ts";
import { commandPath } from "../contract/command.ts";
import { socketPathOf } from "../server/http/command.ts";
import { modelRoutes } from "../server/http/models.ts";
import { parametersOf } from "../server/http/routes.ts";
import { runAs, sessions, teamIn } from "./command-team.ts";
import { rowsIn, writeIn } from "./team-folders.ts";

const asked = { request: randomUUID(), model: "claude-opus-5-6", effort: "high", background: { kind: "wait" } };

const unused = () => assert.fail("not used");

function routes(changes: Partial<ModelChanges> = {}) {
  const all = modelRoutes({ viewOf: unused, optionsOf: unused, change: unused, changeAsBot: unused, modelsFor: unused, undo: unused, cancel: unused, hide: unused, turnOn: unused, turnOff: unused, startAsBot: unused, stopAsBot: unused, remove: unused, start: unused, stop: unused, ...changes });
  return async (method: "GET" | "POST", path: string, body: unknown = null) => {
    for (const route of all) {
      const parameters = route.method === method ? parametersOf(route.pattern, path) : null;
      if (parameters) return route.answer({ parameters, query: new URLSearchParams(), body });
    }
    return assert.fail("no route");
  };
}

const codeOf = ({ status, body }: { readonly status: number; readonly body?: unknown }) => `${status} ${(body as { readonly error?: { readonly code: string } } | undefined)?.error?.code}`;

test("a request that isn't right changes nothing", async () => {
  const send = routes();
  const wrong = [null, [], {}, { ...asked, request: "1" }, { ...asked, model: "" }, { ...asked, model: 1 }, { ...asked, effort: "x".repeat(201) }, { ...asked, background: "wait" }, { ...asked, background: { kind: "stop" } }, { ...asked, background: { kind: "stop", keys: [1] } }];
  for (const body of wrong) assert.equal(codeOf(await send("POST", "/api/team/bots/1/model", body)), "400 invalid_body");
  assert.equal(codeOf(await send("POST", "/api/team/model-changes/1/undo", {})), "400 invalid_body");
  assert.equal(codeOf(await send("POST", "/api/team/bots/x/model", asked)), "404 bot_not_found");
});

test("the choice arrives whole, and each refusal has its own code", async () => {
  const calls: unknown[] = [];
  const answers = { change: { kind: "saved", change: 7 } as Asked };
  const send = routes({ change: (...values) => {
    calls.push(values);
    return answers.change;
  }, undo: () => answers.change });
  assert.deepEqual(await send("POST", "/api/team/bots/3/model", { ...asked, background: { kind: "stop", keys: ["a"] } }), { status: 202, body: { change: 7 } });
  assert.deepEqual(calls, [[3, { request: asked.request, to: { model: asked.model, effort: asked.effort }, accepts: { kind: "stop", keys: ["a"] } }]]);
  const codes = { botNotFound: "404 bot_not_found", changeNotFound: "404 change_not_found", modelChanging: "409 model_changing", botCantChange: "409 bot_cant_change", changeReplaced: "409 change_replaced", worksChanged: "409 works_changed", optionNotFound: "400 option_not_found", modelsNotRead: "409 models_not_read", alreadyUses: "409 already_uses", requestReused: "409 request_reused", wouldStopWork: "409 would_stop_work" } as const;
  for (const [kind, code] of Object.entries(codes)) {
    answers.change = { kind } as Asked;
    assert.deepEqual([codeOf(await send("POST", "/api/team/bots/3/model", asked)), codeOf(await send("POST", "/api/team/model-changes/3/undo", { request: asked.request }))], [code, code]);
  }
});

test("the list of models arrives, or the answer says that the agent didn't give it", async () => {
  const answers = [{ kind: "options", options: [], present: null }, { kind: "modelsNotKnown" }, { kind: "botCantChange" }] as const;
  const send = routes({ optionsOf: async (id) => answers[id - 1] ?? { kind: "botNotFound" } });
  const sent = await Promise.all([1, 2, 3, 4].map((id) => send("GET", `/api/team/bots/${id}/models`)));
  assert.deepEqual(sent[0], { status: 200, body: { options: [], present: null } });
  assert.deepEqual(sent.slice(1).map(codeOf), ["503 models_not_known", "409 bot_cant_change", "404 bot_not_found"]);
});

test("cancel and close say what happened", async () => {
  const send = routes({ cancel: (id) => (["cancelled", "changing", "replaced", "notFound"] as const)[id - 1] ?? "notFound", hide: (id) => (["hidden", "replaced", "notFound"] as const)[id - 1] ?? "notFound" });
  assert.deepEqual(await Promise.all([1, 2, 3, 4].map(async (id) => codeOf(await send("POST", `/api/team/model-changes/${id}/cancel`)))), ["204 undefined", "409 model_changing", "409 change_replaced", "404 change_not_found"]);
  assert.deepEqual(await Promise.all([1, 2, 3].map(async (id) => codeOf(await send("POST", `/api/team/model-changes/${id}/close`)))), ["204 undefined", "409 change_replaced", "404 change_not_found"]);
});

test("without its permission a bot has no way to change a model: not by its command, not by its socket, also with manage the board", async (context) => {
  const team = await teamIn(context);
  writeIn(team.path, sessions);
  const post = (path: string, body: unknown) => new Promise<number>((resolve, reject) => {
    const sent = request({ socketPath: socketPathOf(team.folder), path, method: "POST" }, (response) => void text(response).then(() => resolve(response.statusCode ?? 0)));
    sent.on("error", reject).end(JSON.stringify(body));
  });
  for (const isManager of [false, true]) {
    team.board.setManager(1, isManager, 1);
    for (const words of [["model", "claude-opus-5-6"], ["bots", "model", "ant", "claude-opus-5-6"], ["undo", "1"], ["model", "bay", "--model", asked.model, "--effort", asked.effort, "--reason", "Example"]]) assert.notEqual((await runAs(team, "t1", words)).code, 0);
    for (const path of ["/api/team/bots/1/model", "/api/team/bots/1/models", "/api/team/model-changes/1/undo", "/api/team/model-changes/1/cancel"]) assert.equal(await post(path, asked), 404);
    for (const kind of ["model", "changeModel", "undoModel", "cancelModel"]) assert.equal(await post(commandPath, { action: { kind, bot: 1, ...asked } }), 400);
  }
  assert.deepEqual(rowsIn(team.path, "select (select count(*) from model_change), (select count(*) from bot where model is not null)"), [[0, 0]]);
});
