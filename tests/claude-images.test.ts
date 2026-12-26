import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import test from "node:test";
import { createFiles } from "../server/adapters/files/files.ts";
import { createImageFiles } from "../server/adapters/files/images.ts";
import { createImages } from "../server/core/team/images.ts";
import { claudeTeam, eventually, skip } from "./claude-team.ts";
import { realPng } from "./pictures.ts";

test("real Claude Code: a bot opens the image of a message without asking, in a new conversation and in a resumed one, and the command keeps its own rule", { skip, timeout: 90_000 }, async (context) => {
  const { sessions, team, folder, ready, startQueue, answers } = await claudeTeam(context, undefined, ["--allowedTools", "Bash(touch:*)"]);
  const images = createImages({ store: team.images, files: createImageFiles({ folder: team.imagesFolder, ofBots: team.botImagesFolder, files: createFiles(), longest: 1_000_000 }), now: Date.now, onError: (error) => assert.fail(String(error)) });
  const ids = ["00000000-0000-4000-8000-000000000001", "00000000-0000-4000-8000-000000000002"];
  for (const id of ids) assert.equal((await images.save(id, realPng)).kind, "saved");
  const { write } = startQueue();
  const answered = (count: number) => eventually(`the answer ${count}, and not ${JSON.stringify(answers())}`, async () => (answers().filter((answer) => String(answer).startsWith("finished")).length >= count ? true : null));

  assert.deepEqual(await sessions.turnOn(1), { kind: "turnedOn" });
  await ready();
  assert.equal(write("what is in it?", ids.slice(0, 1)).kind, "saved");
  await answered(1);
  write("asks: touch made");
  await answered(2);
  assert.ok(existsSync(`${folder}/made`));

  assert.equal(await sessions.turnOff(1), "turnedOff");
  assert.deepEqual(await sessions.turnOn(1), { kind: "turnedOn" });
  await ready();
  write("", ids.slice(1));
  await answered(3);
  const said = answers();
  assert.deepEqual([said[0], said[2]], ["finished: I received an image", "finished: I received an image"]);
});
