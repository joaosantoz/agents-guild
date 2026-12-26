import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import { botClasses, botColors, type BotLook, type BotLookRequest } from "../contract/team.ts";
import { createLookChoices, lookOf } from "../web/bots/choice.ts";
import { shades } from "../web/bots/colors.ts";
import { drawings } from "../web/bots/drawings.ts";
import { type Course, courseAfter, createMotions, stillPose, type Step } from "../web/bots/motion.ts";
import { paint, squaresInFile } from "../web/bots/paint.ts";
import type { Sent } from "../web/team/requests.ts";

const file = (path: string) => new URL(`../web/${path}`, import.meta.url);

// Time that the test moves by hand.
function clock() {
  let now = 0;
  let works: { readonly at: number; readonly work: () => void }[] = [];
  const after = (milliseconds: number, work: () => void) => {
    const one = { at: now + milliseconds, work };
    works.push(one);
    return () => void (works = works.filter((other) => other !== one));
  };
  const pass = async (milliseconds: number) => {
    const end = now + milliseconds;
    for (;;) {
      const [next] = works.filter(({ at }) => at <= end).toSorted((one, other) => one.at - other.at);
      if (!next) break;
      now = next.at;
      works = works.filter((other) => other !== next);
      next.work();
      await new Promise(setImmediate);
    }
    now = end;
    await new Promise(setImmediate);
  };
  return { after, pass, now: () => now, waiting: () => works.length };
}

test("every class of the contract has its two files, and no file is without a class", () => {
  const wanted = botClasses.flatMap((name) => [`${name}-body.webp`, `${name}-hat.webp`]);
  assert.deepEqual(readdirSync(file("bots/drawings/")).toSorted(), wanted.toSorted());
  assert.deepEqual(Object.keys(drawings), [...botClasses]);
  assert.ok(wanted.every((name) => existsSync(file(`bots/drawings/${name}`))));
});

test("the colors that the page paints are the ones of its styles", () => {
  const styles = readFileSync(file("styles.css"), "utf8");
  assert.deepEqual(Object.keys(shades), [...botColors]);
  for (const color of botColors) assert.ok(styles.includes(`--bot-${color}: light-dark(${shades[color].light}, ${shades[color].dark});`), color);
});

// One pixel: how light it is, its shine, its tone, if its color is fixed, and its shape.
const pixel = (...values: readonly [number, number, number, number, number]) => new Uint8ClampedArray(values.flatMap((value) => [value, value, value, 255]));

test("a pixel has the color of the bot, or the fixed one, and nothing outside of the shape", () => {
  assert.equal(squaresInFile, 5);
  const [red = 0, green = 0, blue = 0, opacity] = paint(pixel(160, 0, 128, 0, 255), 1, "#5b90f5", []);
  assert.ok(blue > green && green > red, "blue");
  assert.equal(opacity, 255);
  assert.deepEqual([...paint(pixel(160, 0, 128, 0, 0), 1, "#5b90f5", [])], [0, 0, 0, 0]);
  const wood = paint(pixel(160, 0, 128, 255, 255), 1, "#5b90f5", ["#a9764a"]);
  assert.deepEqual(wood, paint(pixel(160, 0, 128, 255, 255), 1, "#ec5b66", ["#a9764a"]));
  const [woodRed = 0, , woodBlue = 0] = wood;
  assert.ok(woodRed > woodBlue, "brown");
  const [dark = 0, light = 0] = [80, 220].map((value) => paint(pixel(value, 0, 128, 0, 255), 1, "#5b90f5", [])[1] ?? 0);
  assert.ok(dark < light);
  const isRedder = [40, 200].map((tone) => {
    const [r = 0, g = 0] = paint(pixel(160, 0, tone, 255, 255), 1, "#5b90f5", ["#ff0000", "#00ff00"]);
    return r > g;
  });
  assert.deepEqual(isRedder, [true, false], "the tone says which fixed color");
});

test("without a choice, a bot has the class without a name and the color of its number", () => {
  assert.deepEqual(lookOf(8, null), { class: "apprentice", color: "orange" });
  // A longer list of classes changes no bot that never had one chosen.
  assert.deepEqual(new Set(Array.from({ length: 60 }, (_, bot) => lookOf(bot + 1, { class: null, color: null }).class)), new Set(["apprentice"]));
  assert.deepEqual(lookOf(8, { class: "mage", color: null }), { class: "mage", color: "orange" });
  assert.deepEqual(lookOf(8, { class: "mage", color: "blue" }, { color: "lime" }), { class: "mage", color: "lime" });
});

function choices(answers: readonly (Sent<{ readonly version: number }> | "silent")[] = []) {
  const time = clock();
  let saved: BotLook = { version: 3, class: null, color: null };
  const sent: BotLookRequest[] = [];
  const left = [...answers];
  const looks = createLookChoices({
    savedOf: () => saved,
    send: async (_, request) => {
      sent.push(request);
      const next = left.shift();
      return next && next !== "silent" ? next : { kind: "done", answer: { version: request.version + 1 } };
    },
    after: time.after,
    box: (value) => ({ value }),
  });
  return { ...time, looks, sent, save: (next: BotLook) => void (saved = next) };
}
const refusal = (code: string) => ({ kind: "refused", refusal: { code, message: "No.", address: null } }) as const;

test("a choice appears at once, only the last one is sent, and it stays until the state has it", async () => {
  const { looks, sent, pass, save } = choices();
  looks.choose(1, { class: "mage" });
  await pass(300);
  looks.choose(1, { class: "bard" });
  looks.choose(1, { color: "lime" });
  assert.deepEqual([looks.lookOf(1), sent], [{ class: "bard", color: "lime" }, []]);
  await pass(400);
  assert.deepEqual(sent, [{ version: 3, class: "bard", color: "lime" }]);
  assert.deepEqual(looks.lookOf(1), { class: "bard", color: "lime" });
  save({ version: 5, class: "smith", color: "lime" });
  assert.deepEqual(looks.lookOf(1), { class: "smith", color: "lime" });
});

test("the choice goes again over a version that another page made, and not for ever", async () => {
  const once = choices([refusal("look_changed")]);
  once.looks.choose(1, { class: "mage" });
  await once.pass(400);
  once.save({ version: 7, class: "bard", color: null });
  await once.pass(400);
  assert.deepEqual(once.sent.map(({ version }) => version), [3, 7]);
  assert.equal(once.looks.failedOf(1), null);
  const always = choices(Array.from({ length: 9 }, () => refusal("look_changed")));
  always.looks.choose(1, { class: "mage" });
  await always.pass(9000);
  assert.deepEqual([always.sent.length, always.looks.failedOf(1)], [3, { class: "mage" }]);
});

test("a choice that wasn't saved goes back, is offered again, and a newer one takes its place", async () => {
  const { looks, sent, pass } = choices([refusal("no_answer")]);
  looks.choose(1, { class: "mage" });
  await pass(400);
  assert.deepEqual([looks.lookOf(1).class, looks.failedOf(1)], ["apprentice", { class: "mage" }]);
  looks.tryAgain(1);
  assert.deepEqual([looks.lookOf(1).class, looks.failedOf(1)], ["mage", null]);
  await pass(400);
  assert.equal(sent.length, 2);
  looks.choose(1, { class: "druid" });
  await pass(400);
  assert.deepEqual(sent.at(-1), { version: 4, class: "druid" });
});

function motions() {
  const time = clock();
  return { ...time, follow: createMotions({ after: time.after, now: time.now }) };
}
function follower() {
  const taken: { readonly course: Course; readonly now: number }[] = [];
  let [jumps, rests] = [0, 0];
  return { taken, jumps: () => jumps, rests: () => rests, take: (course: Course, now: number) => void taken.push({ course, now }), rest: () => void (rests += 1), jump: () => void (jumps += 1) };
}

// The step that a picture shows at a moment, and how long it has been in it.
function stepAt({ course, now }: { readonly course: Course; readonly now: number }, at: number): { readonly step: Pick<Step, "x" | "y">; readonly endsAt: number } {
  let endsAt = now;
  for (const { x, y, milliseconds } of [...course.start, ...course.turn, ...course.turn]) {
    endsAt += milliseconds;
    if (at < endsAt) return { step: { x, y }, endsAt: Math.round(endsAt) };
  }
  return assert.fail("no step");
}

test("the pictures of one bot move together, also the one that arrives later, and another bot is at another point", async () => {
  const { follow, pass } = motions();
  const [row, pill, other] = [follower(), follower(), follower()];
  follow(1, "works", row);
  await pass(700);
  follow(1, "works", pill);
  follow(2, "works", other);
  const [ofRow, ofPill, ofOther] = [row, pill, other].map(({ taken }) => taken[0] ?? assert.fail());
  const times = Array.from({ length: 60 }, (_, index) => 710 + index * 97);
  assert.deepEqual(times.map((at) => stepAt(ofPill ?? assert.fail(), at)), times.map((at) => stepAt(ofRow ?? assert.fail(), at)));
  assert.notDeepEqual(times.map((at) => stepAt(ofOther ?? assert.fail(), at)), times.map((at) => stepAt(ofRow ?? assert.fail(), at)));
  assert.equal(row.taken.length, 1, "the page gives the sequence once");
});

test("a bot begins at its own step, with a part of its time, and a picture that arrives in the middle doesn't blink", () => {
  const turn: readonly Step[] = [100, 200, 300].map((milliseconds, x) => ({ x, y: 0, milliseconds, blinks: true }));
  const first = (bot: number, passed: number) => courseAfter(turn, bot, passed).start[0];
  assert.deepEqual(first(1, 0), { x: 1, y: 0, milliseconds: 74, blinks: true });
  assert.deepEqual(first(1, 70), { x: 1, y: 0, milliseconds: 4, blinks: false });
  assert.deepEqual(first(1, 74), { x: 2, y: 0, milliseconds: 300, blinks: true });
  assert.deepEqual(first(1, 74 + 600 * 9 + 350), { x: 0, y: 0, milliseconds: 50, blinks: false });
  assert.deepEqual(courseAfter(turn, 1, 0).start.slice(1), [turn[2], ...turn]);
});

test("a face that leaves and comes back begins again", async () => {
  const { follow, pass } = motions();
  const [one, again] = [follower(), follower()];
  const leave = follow(1, "thinks", one);
  await pass(500);
  leave();
  follow(1, "thinks", again);
  assert.deepEqual(again.taken[0]?.course, one.taken[0]?.course);
});

test("who asks jumps every five seconds, and nothing runs for a still face or after the last picture leaves", async () => {
  const { follow, pass, waiting } = motions();
  const asks = follower();
  const leave = follow(1, "asks", asks);
  await pass(10_800);
  assert.equal(asks.jumps(), 3);
  leave();
  assert.equal(waiting(), 0);
  for (const face of ["stopped", "problem", "done", "off", "unknown", "awake"] as const) {
    const picture = follower();
    follow(1, face, picture);
    assert.deepEqual([picture.rests(), picture.taken.length], [1, 0]);
  }
  assert.equal(waiting(), 0);
});

test("without movement, who thinks still looks up and who works still looks to a side", () => {
  assert.ok(stillPose("thinks").y < 0 && stillPose("works").y > 0 && stillPose("works").x !== 0);
  assert.deepEqual(stillPose("stopped"), { x: 0, y: 0 });
});
