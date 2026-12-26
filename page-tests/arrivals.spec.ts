import type { Page } from "@playwright/test";
import { conversationOf, expect, messagesOf, openRoom, openRow, type Team, test } from "./team.ts";

type Frame = { readonly down: number; readonly bottom: number; readonly opacity: number };

// Longer than the time in which a conversation that was just opened appears without movement.
const settling = 2700;
const field = (page: Page) => page.getByRole("form", { name: "Message to maple" }).getByRole("textbox");

async function watchFrames(page: Page): Promise<() => Promise<readonly Frame[]>> {
  await page.evaluate(() => {
    const frames: object[] = [];
    Object.assign(window, { frames });
    const look = () => {
      const [area, talk] = [document.querySelector(".entries"), document.querySelector(".talk")];
      const last = [...document.querySelectorAll(".said, .waitingOne")].at(-1);
      if (area && talk) frames.push({ down: new DOMMatrix(getComputedStyle(talk).transform).f, bottom: area.scrollHeight - area.scrollTop - area.clientHeight, opacity: last ? Number(getComputedStyle(last).opacity) : 1 });
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
  return () => page.evaluate(() => (window as unknown as { readonly frames: Frame[] }).frames.splice(0));
}

async function withMaple(page: Page, team: Team): Promise<{ readonly project: number; readonly bot: number }> {
  const project = await team.project("Orchard", "ORC");
  const bot = await team.bot(project, "maple");
  await team.open();
  await openRow(page, "maple");
  await expect(field(page)).toBeVisible();
  await page.waitForTimeout(settling);
  return { project, bot };
}

// A busy computer draws fewer frames, and the movement takes longer.
const ended = (page: Page) => expect.poll(() => page.locator(".talk").evaluate((talk) => talk.style.transform)).toBe("");
const isMoving = (frames: readonly Frame[]) => frames.some(({ down }) => down > 1);

test("a message sent with the button comes from behind the field, and with Enter it is there at once", async ({ page, team }) => {
  await withMaple(page, team);
  team.willAnswer("maple", { result: "done", text: "one", waitsFor: "go" }, "two");
  const frames = await watchFrames(page);
  await field(page).fill("Paint the button");
  await page.getByRole("form", { name: "Message to maple" }).getByRole("button", { name: "Send" }).click();
  await expect(conversationOf(page, "maple")).toContainText("Paint the button");
  await ended(page);
  const sent = await frames();
  expect(isMoving(sent)).toBe(true);
  expect(Math.max(...sent.map(({ down }) => down))).toBeLessThanOrEqual(160);
  expect(Math.max(...sent.map(({ bottom }) => bottom)), "the area doesn't get longer").toBeLessThan(2);
  await expect(page.locator(".talkCover")).not.toHaveAttribute("style", /overflow/);
  await field(page).fill("And the page");
  await field(page).press("Enter");
  await expect(conversationOf(page, "maple")).toContainText("And the page");
  await page.waitForTimeout(400);
  expect(isMoving(await frames())).toBe(false);
});

test("an answer moves also after Enter, and not while the user reads above", async ({ page, team }) => {
  await withMaple(page, team);
  // An answer that comes while the message still waits below it appears in its place, so each one waits for the conversation to have the message.
  team.willAnswer("maple", { result: "done", text: "one", waitsFor: "first" }, "a long line of the answer\n\n".repeat(60), { result: "done", text: "three", waitsFor: "third" });
  const frames = await watchFrames(page);
  const send = async (text: string) => {
    await field(page).fill(text);
    await field(page).press("Enter");
  };
  const received = async (text: string) => {
    await expect(conversationOf(page, "maple").getByRole("article").filter({ hasText: text })).toBeVisible();
    await expect(page.locator(".waitingOne")).toHaveCount(0);
  };
  await send("Paint the button");
  await received("Paint the button");
  await page.waitForTimeout(300);
  expect(isMoving(await frames())).toBe(false);
  team.goOn("first");
  await expect(conversationOf(page, "maple")).toContainText("I gave the result.");
  await expect.poll(async () => isMoving(await frames())).toBe(true);
  await send("Write a lot");
  await expect(conversationOf(page, "maple")).toContainText("a long line");
  await page.waitForTimeout(700);
  expect(Math.max(...(await frames()).map(({ down }) => down))).toBeLessThanOrEqual(160);
  await send("And now");
  await received("And now");
  await ended(page);
  await frames();
  // The page knows of a scroll one frame later. What changes in that frame can take it to the end again.
  await expect(async () => {
    const top = await conversationOf(page, "maple").evaluate(async (area) => {
      area.scrollTop = 300;
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      return area.scrollTop;
    });
    expect(top).toBe(300);
  }).toPass();
  team.goOn("third");
  await expect(page.getByRole("button", { name: "New text below" })).toBeVisible();
  await page.waitForTimeout(300);
  expect(isMoving(await frames())).toBe(false);
});

test("in a room the message of a bot moves, and with less movement it only fades", async ({ page, team }) => {
  const project = await team.project("Orchard", "ORC");
  const maple = await team.bot(project, "maple");
  const plans = await team.room(project, "plans", [maple]);
  await team.open();
  await openRoom(page, "plans");
  await expect(page.getByText("No messages in this room.")).toBeVisible();
  await page.waitForTimeout(settling);
  const frames = await watchFrames(page);
  for (const [reducedMotion, answer] of [["no-preference", "blue"], ["reduce", "red"]] as const) {
    await page.emulateMedia({ reducedMotion });
    team.willAnswer("maple", { result: "done", text: answer, waitsFor: answer });
    await team.writeInRoom(plans, `@maple is it ${answer}?`, [maple]);
    await expect(messagesOf(page, "plans")).toContainText(`is it ${answer}?`);
    const before = await page.locator(".said").count();
    await frames();
    team.goOn(answer);
    await expect(page.locator(".said")).toHaveCount(before + 1);
    await expect.poll(() => page.locator(".said").last().evaluate((last) => last.style.opacity)).toBe("");
    await ended(page);
    await page.waitForTimeout(100);
    const seen = await frames();
    expect(isMoving(seen), reducedMotion).toBe(reducedMotion === "no-preference");
    expect(seen.some(({ opacity }) => opacity < 0.9), reducedMotion).toBe(true);
    expect(seen.at(-1)).toMatchObject({ down: 0, opacity: 1 });
  }
});

test("the box of a question pushes the conversation up, and leaves at once", async ({ page, team }) => {
  const changes: ((isAsking: boolean) => void)[] = [];
  await page.routeWebSocket(/\/api\/state/, (socket) => {
    const server = socket.connectToServer();
    let last = "";
    changes.push((isAsking) => {
      const state = JSON.parse(last);
      socket.send(JSON.stringify({ ...state, team: { ...state.team, bots: state.team.bots.map((bot: object) => ({ ...bot, ...(isAsking ? { state: { kind: "asking" } } : {}) })) } }));
    });
    server.onMessage((message) => {
      last = String(message);
      socket.send(last);
    });
  });
  await withMaple(page, team);
  const frames = await watchFrames(page);
  changes.at(-1)?.(true);
  const box = page.locator(".needs");
  await expect(box).toBeVisible();
  await expect.poll(async () => isMoving(await frames())).toBe(true);
  await ended(page);
  await frames();
  changes.at(-1)?.(false);
  await expect(box).toHaveCount(0);
  await page.waitForTimeout(200);
  expect(isMoving(await frames())).toBe(false);
});

test("a movement ends at once when the user scrolls, with any means, or selects a text", async ({ page, team }) => {
  await withMaple(page, team);
  await page.setViewportSize({ width: 1280, height: 330 });
  const means = ["wheel", "scroll", "selection"] as const;
  team.willAnswer("maple", ...means.map((one) => ({ result: "done" as const, text: one, waitsFor: one })));
  for (const one of means) {
    await field(page).fill(`Paint ${one}`);
    await field(page).press("Enter");
    await expect(conversationOf(page, "maple").getByRole("article").filter({ hasText: `Paint ${one}` })).toBeVisible();
    await expect(page.locator(".waitingOne")).toHaveCount(0);
    // It is done in the page, as soon as the movement begins, so it is always in the middle.
    const places = page.evaluate(async (by) => {
      const [area, talk] = [document.querySelector<HTMLElement>(".entries"), document.querySelector<HTMLElement>(".talk")];
      if (!area || !talk) return null;
      while (!talk.style.transform) await new Promise(requestAnimationFrame);
      const before = talk.style.transform;
      if (by === "wheel") area.dispatchEvent(new WheelEvent("wheel", { deltaY: -10 }));
      if (by === "selection") document.getSelection()?.selectAllChildren(talk);
      // Four frames are much less than the movement. The scroll goes on in each one, as a drag of the bar does.
      for (let count = 0; count < 4; count += 1) {
        if (by === "scroll") area.scrollTop -= 15;
        await new Promise(requestAnimationFrame);
      }
      const after = talk.style.transform;
      document.getSelection()?.removeAllRanges();
      area.scrollTop = area.scrollHeight;
      return { before, after };
    }, one);
    team.goOn(one);
    expect((await places)?.before, one).not.toBe("");
    expect((await places)?.after, one).toBe("");
    await page.waitForTimeout(300);
  }
});
