import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import test from "node:test";
import { crc32, deflateSync } from "node:zlib";
import { receivedIn } from "../server/core/team/received.ts";
import { claudeTeam, eventually, skip } from "./claude-team.ts";

function chunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type), data]);
  const [size, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
  size.writeUInt32BE(data.length);
  sum.writeUInt32BE(crc32(body));
  return Buffer.concat([size, body, sum]);
}

// Random colors, so the size of the file is the one of the picture. Each line begins with a filter byte of 0.
function png(width: number, height: number): Buffer {
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, 2], 8);
  const row = width * 3 + 1;
  const colors = randomBytes(row * height);
  for (let line = 0; line < height; line += 1) colors[line * row] = 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", deflateSync(colors, { level: 1 })), chunk("IEND", Buffer.alloc(0))]);
}

test("real Claude Code: a line with only the path of an image arrives with its message, whole and alone, also when the image is large", { skip, timeout: 60_000 }, async (context) => {
  const { sessions, team, folder, ready, startQueue, answers, entriesOf } = await claudeTeam(context);
  const at = (name: string) => `${folder}/pictures/${name}`;
  mkdirSync(at(""));
  writeFileSync(at("small one.png"), png(40, 30));
  writeFileSync(at("large.png"), png(1900, 1840));
  writeFileSync(`${folder}/notes.txt`, "words");
  const texts = [`first\n${at("large.png")}\nlast`, `first\n  ${at("small one.png")}\n"${at("large.png")}"\n${at("large.png")} ${at("small one.png")}\n${at("large.png")} ${folder}/notes.txt\n${folder}/notes.txt ${at("large.png")} ${folder}/notes.txt\nlast`, at("small one.png"), "the next message"];
  assert.deepEqual(await sessions.turnOn(1), { kind: "turnedOn" });
  await ready();
  const { write } = startQueue();
  texts.forEach((text) => write(text));
  await eventually(`${texts.length} answers, and not ${JSON.stringify(answers())}`, async () => (answers().filter((state) => state === "finished: made-up answer").length === texts.length ? true : null));
  const entries = await entriesOf(team.sessions.bot(1)?.session?.conversation ?? "");
  const received = entries.flatMap((entry) => (entry.kind === "received" ? [receivedIn(entry.text, (marks) => team.queue.sentWith(1, marks))] : []));
  assert.deepEqual(received.map((parts) => parts.map(({ text, sent }) => [text, sent?.author.kind])), texts.map((text) => [[text, "user"]]));
  assert.equal(await sessions.turnOff(1), "turnedOff");
});
