import type { Locator, Page } from "@playwright/test";
import { expect, openRow, test, type Team } from "./team.ts";

type States = Readonly<Record<number, object>>;

// The turns are made here, because no bot of these tests works for long.
async function withStates(page: Page, lines: readonly object[] | null = null) {
  let states: States = {};
  let last = "";
  let push: (() => void) | null = null;
  await page.routeWebSocket(/\/api\/state/, (socket) => {
    const server = socket.connectToServer();
    push = () => {
      const state = JSON.parse(last);
      const bots = state.team?.bots?.map((bot: { readonly id: number }) => ({ ...bot, ...states[bot.id] }));
      const inbox = lines && state.inbox ? { ...state.inbox, lines } : state.inbox;
      socket.send(bots ? JSON.stringify({ ...state, team: { ...state.team, bots }, inbox }) : last);
    };
    server.onMessage((text) => {
      last = String(text);
      push?.();
    });
  });
  return (next: States) => {
    states = next;
    push?.();
  };
}

const turn = (doing: string) => ({ turn: { kind: "running", doing } });
const answered = { turn: { kind: "none" }, unseenAnswer: { entry: "a", atMilliseconds: Date.now() }, lastMessage: { author: { kind: "self" }, atMilliseconds: Date.now(), text: "The page is ready." } };
const inRow = (page: Page, name: string) => page.locator(".listRow", { hasText: name }).locator(".picture");
const inPill = (page: Page) => page.getByRole("main").locator(".picture").first();
const eyes = (picture: ReturnType<typeof inRow>) => picture.locator(".gaze").evaluate((element) => getComputedStyle(element).transform);
const color = (picture: ReturnType<typeof inRow>) => picture.evaluate((element) => (element as HTMLElement).style.getPropertyValue("--bot"));
const radio = (page: Page, name: string) => page.getByRole("radio", { name, exact: true });

async function twoBots(team: Team): Promise<{ readonly project: number; readonly maple: number; readonly pebble: number }> {
  const project = await team.project("website", "WEB");
  return { project, maple: await team.bot(project, "maple"), pebble: await team.bot(project, "pebble") };
}

async function openChoice(page: Page): Promise<void> {
  await openRow(page, "maple");
  await page.getByRole("button", { name: "maple, profile" }).click();
  await page.getByText("Change class and color").click();
}

// The page waits after the last choice before it sends. With the clock of the page stopped, how long the clicks take doesn't count.
async function stopTheClock(page: Page): Promise<() => Promise<void>> {
  // The profile moves with this clock. Stopped too early, it stays halfway, with a part of the choice out of the screen.
  await expect.poll(() => page.locator(".profile, .names, .conversation").evaluateAll((parts) => parts.map((part) => (part as HTMLElement).style.transform).join(""))).toBe("");
  await page.clock.pauseAt(Date.now() + 60_000);
  return async () => {
    await page.clock.runFor(400);
    await page.clock.resume();
  };
}

const looksSent = (page: Page) => {
  const sent: object[] = [];
  page.on("request", (request) => void (request.url().endsWith("/look") && sent.push(request.postDataJSON())));
  return sent;
};

test("a class and a color appear at once in every place, only the last ones are sent, and they stay", async ({ page, team }) => {
  await twoBots(team);
  const sent = looksSent(page);
  await page.clock.install();
  await team.open();
  await openChoice(page);
  await expect(page.getByText("Apprentice · ", { exact: false })).toBeVisible();
  const wait = await stopTheClock(page);
  await radio(page, "Bard").click();
  await radio(page, "Warrior").click();
  await radio(page, "Blue").click();
  expect(await color(inRow(page, "maple"))).toBe("var(--bot-blue)");
  expect(sent).toEqual([]);
  const saved = page.waitForResponse((response) => response.url().endsWith("/look"));
  await wait();
  await saved;
  expect(sent.length).toBe(1);
  expect(sent[0]).toMatchObject({ class: "warrior", color: "blue" });
  await page.reload();
  await expect.poll(() => color(inRow(page, "maple"))).toBe("var(--bot-blue)");
  await expect.poll(() => color(inRow(page, "pebble"))).toBe("var(--bot-green)");
});

test("Healer is in the choice between Rogue and Apprentice, and stays after a reload", async ({ page, team }) => {
  await twoBots(team);
  await team.open();
  await openChoice(page);
  const names = await page.getByRole("radio").evaluateAll((all) => all.map((one) => (one as HTMLInputElement).value));
  expect(names.slice(names.indexOf("rogue"), names.indexOf("apprentice") + 1)).toEqual(["rogue", "healer", "apprentice"]);
  const saved = page.waitForResponse((response) => response.url().endsWith("/look"));
  await radio(page, "Healer").click();
  await expect(page.getByText("Support and recovery")).toBeVisible();
  await saved;
  await page.reload();
  await openChoice(page);
  await expect(radio(page, "Healer")).toBeChecked();
});

test("the arrows of the keyboard pass by the colors, and one choice is sent", async ({ page, team }) => {
  await twoBots(team);
  const sent = looksSent(page);
  await page.clock.install();
  await team.open();
  await openChoice(page);
  await radio(page, "Red").focus();
  const wait = await stopTheClock(page);
  for (const name of ["Orange", "Yellow", "Lime"]) {
    await page.keyboard.press("ArrowRight");
    await expect(radio(page, name)).toBeFocused();
  }
  await expect(radio(page, "Lime")).toBeChecked();
  expect(sent).toEqual([]);
  await wait();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]).toMatchObject({ color: "lime" });
});

test("a choice that wasn't saved goes back and is offered again, and without the server nothing can be chosen", async ({ page, team }) => {
  await twoBots(team);
  await page.route("**/look", (route) => route.abort());
  await team.open();
  await openChoice(page);
  await radio(page, "Mage").click();
  await expect(page.getByRole("alert")).toHaveText("Not saved. Try again.");
  await expect(radio(page, "Apprentice")).toBeChecked();
  await page.unroute("**/look");
  await page.getByRole("button", { name: "Try again", exact: true }).click();
  await expect(radio(page, "Mage")).toBeChecked();
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("the pictures of a bot move together, and stop in a terminal, in a hidden tab and with less movement", async ({ page, team }) => {
  const { maple } = await twoBots(team);
  const show = await withStates(page);
  await page.addInitScript(() => {
    const own = CanvasRenderingContext2D.prototype.drawImage;
    const counted = window as unknown as { painted: number };
    counted.painted = 0;
    CanvasRenderingContext2D.prototype.drawImage = function draw(this: CanvasRenderingContext2D, ...given: Parameters<typeof own>) {
      counted.painted += 1;
      return own.apply(this, given);
    } as typeof own;
  });
  await team.open();
  await openRow(page, "maple");
  show({ [maple]: turn("thinking") });
  await expect(inRow(page, "maple").locator("canvas")).toHaveCount(2);
  await expect(inPill(page).locator("canvas")).toHaveCount(2);
  const painted = () => page.evaluate(() => (window as unknown as { painted: number }).painted);
  const before = await painted();
  const seen = new Set<string>();
  await expect.poll(async () => {
    const [row = "", pill = ""] = await page.evaluate(() => [".listRow", "main"].map((place) => [...document.querySelectorAll(`${place} .is-thinks .gaze`)].map((gaze) => getComputedStyle(gaze).transform)[0] ?? ""));
    const [inTheRow = 0, inThePill = 0] = [row, pill].map((text) => Number.parseFloat(text.split(", ")[4] ?? ""));
    expect(Math.abs(inTheRow / 38 - inThePill / 26)).toBeLessThan(0.002);
    return seen.add(row).size;
  }, { timeout: 15_000 }).toBeGreaterThan(2);
  expect(await painted()).toBe(before);

  // The page hears a change a little after it is asked. No picture moves once it has, and the eyes are in their still place by then.
  const isStill = async () => {
    await expect(page.locator(".picture.isMoving")).toHaveCount(0);
    const first = await eyes(inRow(page, "maple"));
    await page.waitForTimeout(1800);
    expect(await eyes(inRow(page, "maple"))).toBe(first);
    expect(await page.evaluate(() => document.querySelectorAll(".picture.isMoving").length)).toBe(0);
  };
  await page.emulateMedia({ reducedMotion: "reduce" });
  await isStill();
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await expect(page.locator(".picture.isMoving").first()).toBeAttached();
  await page.evaluate(() => {
    const screen = document.createElement("div");
    screen.className = "screen";
    screen.innerHTML = "<textarea></textarea>";
    document.body.append(screen);
    screen.querySelector("textarea")?.focus();
  });
  await isStill();
  await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  await expect(page.locator(".picture.isMoving").first()).toBeAttached();
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await isStill();
});

test("a bot that changes its face goes on from where it is, and the page does nothing while the face is the same", async ({ page, team }) => {
  const { maple } = await twoBots(team);
  const show = await withStates(page);
  // What each part shows when its movement is taken away, and where the next one begins.
  await page.addInitScript(() => {
    const kept = window as unknown as { animated: number; changes: [string, string, string][] };
    kept.animated = 0;
    kept.changes = [];
    const left = new WeakMap<Element, string>();
    const { cancel } = Animation.prototype;
    Animation.prototype.cancel = function stop(this: Animation) {
      const { target } = this.effect as KeyframeEffect;
      if (target?.isConnected) left.set(target, getComputedStyle(target).transform);
      cancel.call(this);
    };
    const { animate } = Element.prototype;
    Element.prototype.animate = function start(this: Element, ...given: Parameters<typeof animate>) {
      kept.animated += 1;
      const before = left.get(this);
      left.delete(this);
      const [first] = given[0] as Keyframe[];
      if (before !== undefined) kept.changes.push([this.getAttribute("class") ?? "", before, String(first?.["transform"])]);
      return animate.apply(this, given);
    };
  });
  show({ [maple]: turn("thinking") });
  await team.open();
  await expect(inRow(page, "maple")).toHaveClass(/is-thinks/);
  await expect(inRow(page, "maple").locator("canvas")).toHaveCount(2);
  // The hat of an Apprentice waits for its own turn, less than two seconds.
  await page.waitForTimeout(2200);
  const animated = () => page.evaluate(() => (window as unknown as { animated: number }).animated);
  const before = await animated();
  const places = new Set<string>();
  await expect.poll(async () => places.add(await eyes(inRow(page, "maple"))).size).toBeGreaterThan(3);
  expect(await animated()).toBe(before);
  // With two movements for one part, the browser would draw each frame with the page.
  const movements = () => inRow(page, "maple").evaluate((element) => element.getAnimations({ subtree: true }).map((animation) => `${((animation.effect as KeyframeEffect).target as Element).getAttribute("class")} ${animation.effect?.getTiming().iterations}`).toSorted());
  expect(await movements()).toEqual(["eyes 1", "gaze 1", "hat Infinity"]);
  await inRow(page, "maple").evaluate((element) => element.getAnimations({ subtree: true }).filter((animation) => animation.effect?.getTiming().iterations === 1).forEach((animation) => animation.finish()));
  await expect.poll(movements).toEqual(["eyes Infinity", "gaze Infinity", "hat Infinity"]);
  for (const [doing, face] of [["command", "works"], ["thinking", "thinks"], ["command", "works"]] as const) {
    show({ [maple]: turn(doing) });
    await expect(inRow(page, "maple")).toHaveClass(new RegExp(`is-${face}`));
    await page.waitForTimeout(130);
  }
  show({ [maple]: turn("thinking") });
  show({ [maple]: {} });
  await expect(inRow(page, "maple")).toHaveClass(/is-stopped/);
  const jumps = await page.evaluate(() =>
    (window as unknown as { changes: [string, string, string][] }).changes.flatMap(([part, from, to]) => {
      const [one, other] = [from, to].map((text) => new DOMMatrixReadOnly(text));
      const apart = (["a", "b", "c", "d", "e", "f"] as const).map((name) => Math.abs((one?.[name] ?? 0) - (other?.[name] ?? 0)));
      return Math.max(...apart) > 0.01 ? [`${part}: ${from} then ${to}`] : [];
    }));
  expect(jumps).toEqual([]);
  expect(await page.evaluate(() => (window as unknown as { changes: unknown[] }).changes.length)).toBeGreaterThan(5);
  await page.waitForTimeout(700);
  expect(await inRow(page, "maple").evaluate((element) => element.getAnimations({ subtree: true }).length)).toBe(0);
  expect(await eyes(inRow(page, "maple"))).toBe("none");
});

const classes = ["mage", "warrior", "hunter", "master", "smith", "bard", "druid", "rogue", "healer", "apprentice"] as const;
const hatClasses: readonly string[] = ["master", "druid", "apprentice"];
const looksOf = (bots: readonly number[]) => Object.fromEntries(bots.map((bot, index) => [bot, { look: { class: classes[index], color: "blue", version: 1 } }]));

const movingIn = (picture: Locator) => picture.evaluate((element) => element.getAnimations({ subtree: true }).map(({ effect }) => ((effect as KeyframeEffect).target as Element).className).filter((name) => name === "tool" || name === "hat"));

test("the tool or the hat of each class moves while the bot works, in the list, among the pinned ones and above the field, and is still after it", async ({ page, team }) => {
  const project = await team.project("website", "WEB");
  const bots: number[] = [];
  for (const name of classes) bots.push(await team.bot(project, name));
  const looks = looksOf(bots);
  const show = await withStates(page);
  const all = (state: object) => Object.fromEntries(bots.map((bot) => [bot, { ...looks[bot], ...state }]));
  show(all(turn("command")));
  await page.setViewportSize({ width: 1280, height: 1000 });
  await team.pin(bots[0] ?? 0);
  await team.open();
  await openRow(page, "smith");
  const pictureOf = (name: string) => (name === "mage" ? page.locator(".pin .picture") : inRow(page, name));
  for (const name of classes) await expect.poll(() => movingIn(pictureOf(name)), name).toEqual([hatClasses.includes(name) ? "hat" : "tool"]);
  const aboveTheField = page.locator(".foot .picture, .working .picture").first();
  await expect.poll(() => movingIn(aboveTheField)).toEqual(["tool"]);
  show(all({}));
  await expect.poll(() => page.locator(".tool, .hat").evaluateAll((parts) => parts.flatMap((part) => part.getAnimations()).length)).toBe(0);
});

test("a tool goes on when the bot passes from thinking to working, goes back from where it is, and is still at once in a terminal", async ({ page, team }) => {
  const { maple } = await twoBots(team);
  const show = await withStates(page);
  const look = { look: { class: "smith", color: "red", version: 1 } };
  show({ [maple]: { ...look, ...turn("thinking") } });
  await team.open();
  const tool = inRow(page, "maple").locator(".tool");
  const movement = () => tool.evaluate((element) => element.getAnimations().map((animation) => [Number(animation.startTime), animation.effect?.getTiming().iterations]));
  await expect.poll(async () => (await movement())[0]?.[1]).toBe(Infinity);
  // The hammer can be read only in front of the glasses, which are the hat of the Smith.
  expect(await tool.evaluate((element) => element.previousElementSibling?.className)).toBe("hat");
  const [first] = await movement();
  show({ [maple]: { ...look, ...turn("command") } });
  await expect(inRow(page, "maple")).toHaveClass(/is-works/);
  expect((await movement())[0]).toEqual(first);
  // In the middle of a stroke, 20% into the turn, the tool is far from its place.
  const turned = () => tool.evaluate((element) => { const { a, b } = new DOMMatrixReadOnly(getComputedStyle(element).transform); return (Math.atan2(b, a) * 180) / Math.PI; });
  await tool.evaluate((element) => { const [animation] = element.getAnimations(); if (!animation) return; animation.pause(); animation.currentTime = 340; });
  await expect.poll(turned).toBeCloseTo(-24, 0);
  await page.evaluate(() => {
    const own = Element.prototype.animate;
    Element.prototype.animate = function animate(this: Element, ...given: Parameters<typeof own>) {
      const made = own.apply(this, given);
      if (this.classList.contains("tool")) made.pause();
      return made;
    };
  });
  show({ [maple]: look });
  await expect(inRow(page, "maple")).toHaveClass(/is-stopped/);
  expect(await turned()).toBeCloseTo(-24, 0);
  await tool.evaluate((element) => element.getAnimations().forEach((animation) => animation.finish()));
  await expect.poll(turned).toBeCloseTo(0, 3);
  show({ [maple]: { ...look, ...turn("command") } });
  await expect.poll(async () => (await movement()).length).toBe(1);
  await page.evaluate(() => {
    const screen = document.createElement("div");
    screen.className = "screen";
    screen.innerHTML = "<textarea></textarea>";
    document.body.append(screen);
    screen.querySelector("textarea")?.focus();
  });
  await expect.poll(movement).toEqual([]);
  expect(await turned()).toBe(0);
});

test("a bot that is stopped or off has its eyes closed at once, also in the middle of a blink, and open when it works", async ({ page, team }) => {
  const { maple, pebble } = await twoBots(team);
  const show = await withStates(page);
  show({ [maple]: turn("thinking"), [pebble]: { state: { kind: "off" } } });
  await team.open();
  await openRow(page, "maple");
  const lines = (picture: ReturnType<typeof inRow>) => picture.locator(".eyes path").evaluateAll((all) => all.map((line) => line.getAttribute("d")?.replace(/^M\S+ \S+?(?=[qh])/, "")));
  const curved = [expect.stringMatching(/^q\S+ [\d.]+ /), expect.stringMatching(/^q\S+ [\d.]+ /)];
  const blinks = (picture: ReturnType<typeof inRow>) => picture.locator(".eyes").evaluate((element) => element.getAnimations().length);
  expect(await lines(inRow(page, "pebble"))).toEqual(curved);
  await expect(inRow(page, "maple").locator(".lid")).toHaveCount(2);
  await expect.poll(() => blinks(inRow(page, "maple"))).toBe(1);
  await inRow(page, "maple").locator(".eyes").evaluate((element) => new Promise<void>((resolve) => {
    const look = () => (new DOMMatrixReadOnly(getComputedStyle(element).transform).d < 0.9 ? resolve() : void requestAnimationFrame(look));
    look();
  }));
  show({ [maple]: {}, [pebble]: { state: { kind: "off" } } });
  for (const picture of [inRow(page, "maple"), inPill(page)]) {
    await expect(picture).toHaveClass(/is-stopped/);
    expect(await lines(picture)).toEqual(curved);
    expect(await blinks(picture)).toBe(0);
    expect(await picture.locator(".eyes").evaluate((element) => getComputedStyle(element).transform)).toBe("none");
  }
  show({ [maple]: turn("command"), [pebble]: { state: { kind: "off" } } });
  await expect(inRow(page, "maple").locator(".lid")).toHaveCount(2);
  await expect(inRow(page, "maple").locator(".eyes path")).toHaveCount(0);
});

test("the light of who works is off until the user turns it on, stays after a reload, and is still in a terminal and with less movement", async ({ page, team }) => {
  const { maple, pebble } = await twoBots(team);
  const show = await withStates(page);
  show({ [maple]: turn("command"), [pebble]: {} });
  await team.pin(pebble);
  await team.open();
  await openRow(page, "maple");
  await expect(inRow(page, "maple")).toHaveClass(/is-works/);
  const lights = page.locator(".workLight");
  await expect(lights).toHaveCount(0);
  await page.locator(".dock").getByText("Team", { exact: true }).click();
  const choice = page.getByRole("switch", { name: "Light up who is working" });
  await expect(choice).not.toBeChecked();
  const height = await page.locator(".listRow", { hasText: "maple" }).evaluate((element) => element.clientHeight);
  await choice.focus();
  await page.keyboard.press("Space");
  await expect(page.locator(".listRow .workLight")).toHaveCount(1);
  expect(await page.locator(".listRow", { hasText: "maple" }).evaluate((element) => element.clientHeight)).toBe(height);
  await page.reload();
  await expect(choice).toBeChecked();
  await openRow(page, "maple");
  await expect(page.locator(".stand .workLight")).toHaveCount(1);
  const breathing = () => lights.evaluateAll((all) => all.map((one) => one.getAnimations().length));
  await expect.poll(breathing).toEqual([1, 1]);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect.poll(breathing).toEqual([0, 0]);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await expect.poll(breathing).toEqual([1, 1]);
  await page.evaluate(() => {
    const screen = document.createElement("div");
    screen.className = "screen";
    screen.innerHTML = "<textarea></textarea>";
    document.body.append(screen);
    screen.querySelector("textarea")?.focus();
  });
  await expect.poll(breathing).toEqual([0, 0]);
  show({ [maple]: {}, [pebble]: turn("thinking") });
  await expect(page.locator(".pin .workLight")).toHaveCount(1);
  await expect(lights).toHaveCount(1);
});

test("a bot hops once when its answer arrives, not when the page opens on one, and a change in the middle leaves it straight", async ({ page, team }) => {
  const { maple, pebble } = await twoBots(team);
  const show = await withStates(page);
  await page.addInitScript(() => {
    const own = Element.prototype.animate;
    const counted = window as unknown as { hops: number };
    counted.hops = 0;
    Element.prototype.animate = function animate(this: Element, ...given: Parameters<typeof own>) {
      if (JSON.stringify(given[0]).includes("scale\":") && !this.closest("form, .conversation")) counted.hops += 1;
      return own.apply(this, given);
    };
  });
  const hops = () => page.evaluate(() => (window as unknown as { hops: number }).hops);
  show({ [maple]: turn("command"), [pebble]: answered });
  await team.open();
  await expect(inRow(page, "pebble")).toHaveClass(/is-done/);
  await expect(inRow(page, "maple")).toHaveClass(/isMoving/);
  await openRow(page, "maple");
  await expect(inPill(page)).toHaveClass(/is-works/);
  await openRow(page, "pebble");
  await expect(inPill(page)).toHaveClass(/is-done/);
  expect(await hops()).toBe(0);
  show({ [maple]: answered, [pebble]: answered });
  await expect.poll(hops).toBe(1);
  await page.waitForTimeout(200);
  show({ [maple]: {}, [pebble]: answered });
  await expect(inRow(page, "maple")).toHaveClass(/is-stopped/);
  await page.waitForTimeout(700);
  expect(await inRow(page, "maple").locator(".figure").evaluate((element) => [getComputedStyle(element).transform, element.getAnimations().length])).toEqual(["none", 0]);
  expect(await hops()).toBe(1);
});

test("without its drawing, a bot is a circle of its color with two eyes, in the same place", async ({ page, team }) => {
  await twoBots(team);
  await page.route("**/*.webp", (route) => route.abort());
  await team.open();
  await expect(inRow(page, "maple")).toHaveClass(/hasFailed/);
  await expect(inRow(page, "maple").locator(".plain ellipse")).toHaveCount(2);
  expect(await inRow(page, "maple").evaluate((element) => [element.clientWidth, element.clientHeight])).toEqual([38, 38]);
});

test("a new bot sends a class and a color only when they were chosen", async ({ page, team }) => {
  await twoBots(team);
  const sent: Record<string, unknown>[] = [];
  await page.route("**/api/team/bots", async (route) => {
    sent.push(route.request().postDataJSON());
    await route.fulfill({ status: 409, json: { error: { code: "name_taken", message: "Taken." } } });
  });
  await team.open();
  await page.getByRole("button", { name: "New", exact: true }).click();
  await page.getByRole("menuitem", { name: "New bot" }).click();
  const form = page.getByRole("form", { name: "New bot in website" });
  await form.getByLabel("Name").fill("walnut");
  await form.getByLabel("Folder").fill(`${team.folder}/walnut`);
  await page.getByText("Change class and color").click();
  await expect(radio(page, "Apprentice")).toBeChecked();
  await expect(radio(page, "Yellow")).toBeChecked();
  const send = form.getByRole("button", { name: "Create bot" });
  await send.click();
  await expect.poll(() => sent.length).toBe(1);
  expect([sent[0]?.class, sent[0]?.color]).toEqual([undefined, undefined]);
  await radio(page, "Yellow").click();
  await send.click();
  await expect.poll(() => sent.length).toBe(2);
  expect([sent[1]?.class, sent[1]?.color]).toEqual([undefined, "yellow"]);
});

test("in the line of who waits, the eyes follow the mark, and the figure is straight and still", async ({ page, team }) => {
  const { project, pebble } = await twoBots(team);
  const walnut = await team.bot(project, "walnut");
  const sinceMilliseconds = Date.now() - 240_000;
  const asks = { kind: "asks", bot: pebble, call: 901, calls: 1, paragraph: "Which color?", place: { kind: "chat", delivery: 1 }, sinceMilliseconds };
  await withStates(page, [asks, { kind: "off", bot: walnut, sinceMilliseconds, reason: "terminal closed" }]);
  await team.open();
  await openRow(page, "maple");
  const inLine = (bot: string) => page.locator(".needsLine").getByRole("button", { name: new RegExp(`^${bot}: `) }).locator(".picture");
  await expect(inLine("pebble")).toHaveClass(/is-asks/);
  await expect(inLine("walnut")).toHaveClass(/is-problem/);
  await expect(inLine("walnut").locator(".figure")).toBeVisible();
  expect(await inLine("walnut").locator(".figure").evaluate((element) => [getComputedStyle(element).rotate, getComputedStyle(element).transform])).toEqual(["none", "none"]);
  await expect(page.locator(".needsLine .isMoving")).toHaveCount(0);
});

test("the card of a bot has its picture, and follows the color that the bot gets", async ({ page, team }) => {
  const { project, maple } = await twoBots(team);
  await team.card(project, "Paint the button", maple);
  await team.open();
  await page.getByRole("button", { name: "Board" }).click();
  const card = page.getByRole("button", { name: /Paint the button/ });
  await expect(card.locator(".picture")).toHaveCount(1);
  await openChoice(page);
  await radio(page, "Blue").click();
  await page.getByRole("button", { name: "Board" }).click();
  await expect.poll(() => color(card.locator(".picture"))).toBe("var(--bot-blue)");
});

const drawn = (picture: ReturnType<typeof inRow>) => picture.locator("canvas").evaluate((element) => (element as HTMLCanvasElement).toDataURL());

// Large enough on the screen, and painted with all the pixels of the drawing, so that only the drawing can differ.
// The picture of the card is turned into the one that lives, with the parts of the row, and the two are compared on the screen.
async function differenceFromTheLiving(page: Page, card: ReturnType<typeof inRow>, row: ReturnType<typeof inRow>): Promise<number> {
  await card.evaluate((picture) => (picture as HTMLElement).style.setProperty("--size", "160px"));
  const still = (await card.screenshot()).toString("base64");
  const parts = await row.locator(".figure").elementHandle();
  await card.evaluate((picture, figure) => {
    const living = (figure as Element).cloneNode(true) as HTMLElement;
    living.removeAttribute("style");
    const pixels = picture.querySelector("canvas")?.width ?? 0;
    const originals = (figure as Element).querySelectorAll("canvas");
    living.querySelectorAll("canvas").forEach((canvas, index) => {
      canvas.width = pixels;
      canvas.height = pixels;
      const pen = canvas.getContext("2d") as CanvasRenderingContext2D;
      pen.imageSmoothingQuality = "high";
      pen.drawImage(originals[index] as HTMLCanvasElement, 0, 0, pixels, pixels);
    });
    living.querySelectorAll<HTMLElement>(".eyes, .hat").forEach((part) => part.removeAttribute("style"));
    // Where the browser shows the eyes at the size of the card, against its canvases.
    living.querySelector<SVGElement>(".eyes")?.style.setProperty("translate", "-2.5% -2.5%");
    picture.querySelector(".figure")?.replaceWith(living);
  }, parts);
  const living = (await card.screenshot()).toString("base64");
  return page.evaluate(async (images) => {
    const [first, second] = await Promise.all(images.map(async (image) => {
      const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(image), (letter) => letter.charCodeAt(0))], { type: "image/png" }));
      const pen = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d") as OffscreenCanvasRenderingContext2D;
      pen.drawImage(bitmap, 0, 0);
      return pen.getImageData(0, 0, bitmap.width, bitmap.height).data;
    }));
    return (first?.reduce((sum, value, index) => sum + Math.abs(value - (second?.[index] ?? Number.NaN)), 0) ?? Number.NaN) / (first?.length ?? 1);
  }, [still, living]);
}

for (const colorScheme of ["light", "dark"] as const) {
  test(`the still picture of a card looks as the living one, ${colorScheme}`, async ({ page, team }) => {
    const set = await withStates(page);
    await page.addInitScript(() => Object.defineProperty(window, "devicePixelRatio", { value: 20 }));
    const { project, maple } = await twoBots(team);
    await team.card(project, "Paint the button", maple);
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    await team.open();
    await expect(inRow(page, "maple").locator("canvas").first()).toBeAttached();
    // Its eyes are open while it turns on.
    set({ [maple]: { state: { kind: "starting" }, turn: { kind: "none" } } });
    await page.getByRole("button", { name: "Board" }).click();
    const card = page.getByRole("button", { name: /Paint the button/ }).locator(".picture");
    await expect(card.locator("canvas")).toBeVisible();
    await expect(inRow(page, "maple").locator(".eyes .lid")).toHaveCount(2);
    const difference = await differenceFromTheLiving(page, card, inRow(page, "maple"));
    // Under 0.1 when both are right. A wrong eye, shine or gradient gives 0.35 or more.
    expect(difference).toBeLessThan(0.2);
  });
}

test("a still picture follows the theme and the color of its bot", async ({ page, team }) => {
  const { project, maple } = await twoBots(team);
  await team.card(project, "Paint the button", maple);
  await page.emulateMedia({ colorScheme: "light" });
  await team.open();
  await page.getByRole("button", { name: "Board" }).click();
  const card = page.getByRole("button", { name: /Paint the button/ }).locator(".picture");
  await expect(card.locator("canvas")).toBeVisible();
  const inLight = await drawn(card);
  await page.emulateMedia({ colorScheme: "dark" });
  await expect.poll(() => drawn(card)).not.toBe(inLight);
  const inDark = await drawn(card);
  await openChoice(page);
  await radio(page, "Blue").click();
  await page.getByRole("button", { name: "Board" }).click();
  await expect.poll(() => drawn(card)).not.toBe(inDark);
});

test("a still picture whose drawing doesn't load has the plain face of the living one", async ({ page, team }) => {
  const { project, maple } = await twoBots(team);
  await team.card(project, "Paint the button", maple);
  await page.route(/-body.*\.webp/, (route) => route.abort());
  await team.open();
  await page.getByRole("button", { name: "Board" }).click();
  const card = page.getByRole("button", { name: /Paint the button/ }).locator(".picture.hasFailed");
  await expect(card.locator(".plain ellipse")).toHaveCount(2);
  expect(await card.locator(".plain").innerHTML()).toBe(await inRow(page, "maple").locator(".plain").innerHTML());
});

// The middle of the dark pixels of a picture, which are its eyes.
async function middleOfTheEyes(page: Page, picture: ReturnType<typeof inRow>): Promise<readonly [number, number]> {
  const image = (await picture.screenshot()).toString("base64");
  return page.evaluate(async (png) => {
    const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(png), (letter) => letter.charCodeAt(0))], { type: "image/png" }));
    const pen = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d") as OffscreenCanvasRenderingContext2D;
    pen.drawImage(bitmap, 0, 0);
    let weight = 0;
    let across = 0;
    let down = 0;
    pen.getImageData(0, 0, bitmap.width, bitmap.height).data.forEach((value, index, data) => {
      if (index % 4) return;
      const dark = Math.max(0, 90 - (value + (data[index + 1] ?? 0) + (data[index + 2] ?? 0)) / 3);
      weight += dark;
      across += dark * ((index / 4) % bitmap.width);
      down += dark * Math.floor(index / 4 / bitmap.width);
    });
    return [across / weight, down / weight] as const;
  }, image);
}

test.describe("on a screen of two pixels in each", () => {
  test.use({ deviceScaleFactor: 2 });

  test("the eyes of a still picture are where the living one has them, at the size of the card", async ({ page, team }) => {
    const set = await withStates(page);
    const { project, maple } = await twoBots(team);
    await team.card(project, "Paint the button", maple);
    await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
    set({ [maple]: { state: { kind: "starting" }, turn: { kind: "none" } } });
    await team.open();
    await openRow(page, "maple");
    await page.getByRole("button", { name: "Board" }).click();
    const card = page.getByRole("button", { name: /Paint the button/ }).locator(".picture");
    await expect(card.locator("canvas")).toBeVisible();
    const row = inRow(page, "maple").locator(".figure");
    await expect(row.locator("canvas")).toHaveCount(2);
    await expect(row.locator(".lid")).toHaveCount(2);
    const still = await middleOfTheEyes(page, card);
    const figure = await row.elementHandle();
    await card.evaluate((picture, original) => {
      const living = (original as Element).cloneNode(true) as HTMLElement;
      living.removeAttribute("style");
      const pixels = picture.querySelector("canvas")?.width ?? 0;
      const sources = (original as Element).querySelectorAll("canvas");
      living.querySelectorAll("canvas").forEach((canvas, index) => {
        canvas.width = pixels;
        canvas.height = pixels;
        canvas.getContext("2d")?.drawImage(sources[index] as HTMLCanvasElement, 0, 0, pixels, pixels);
      });
      living.querySelectorAll<HTMLElement>(".eyes, .hat").forEach((part) => part.removeAttribute("style"));
      picture.querySelector(".figure")?.replaceWith(living);
    }, figure);
    const living = await middleOfTheEyes(page, card);
    // In pixels of the screen. Without the move of the eyes, they are a whole pixel lower.
    expect(Math.abs(still[0] - living[0])).toBeLessThan(0.5);
    expect(Math.abs(still[1] - living[1])).toBeLessThan(0.5);
  });
});
