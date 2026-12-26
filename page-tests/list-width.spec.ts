import type { Locator, Page } from "@playwright/test";
import { conversationOf, expect, openRow, test, type Team, writeTo } from "./team.ts";

const edgeOf = (page: Page) => page.getByRole("separator", { name: "Width of the list" });
const listOf = (page: Page) => page.getByRole("complementary", { name: "Bots and rooms" });
const widthOf = async (page: Page) => (await listOf(page).boundingBox())?.width;
const says = (page: Page, text: string) => expect(edgeOf(page)).toHaveAttribute("aria-valuetext", text);

async function openTeam(page: Page, team: Team): Promise<void> {
  await team.bot(await team.project("website", "WEB"), "maple");
  await team.open();
  await openRow(page, "maple");
  await expect(edgeOf(page)).toBeVisible();
}

async function take(page: Page, from: number): Promise<(to: number) => Promise<void>> {
  await page.mouse.move(from, 400);
  await page.mouse.down();
  return async (to) => {
    await page.mouse.move(to, 400, { steps: 4 });
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  };
}

test("the edge changes the width, closes the list to its pictures and opens it, and a reload keeps it", async ({ page, team }) => {
  await openTeam(page, team);
  const drag = await take(page, 301);
  for (const [to, width] of [[341, 340], [600, 400], [180, 220], [130, 68], [145, 68], [160, 220], [251, 250]] as const) {
    await drag(to);
    expect(await widthOf(page), `the hand at ${to}`).toBe(width);
  }
  await page.mouse.up();
  await says(page, "250 pixels");
  await page.reload();
  await says(page, "250 pixels");
  expect(await widthOf(page)).toBe(250);

  const close = await take(page, 251);
  await close(100);
  await page.mouse.up();
  await says(page, "Only the pictures");
  await page.reload();
  await expect.poll(() => widthOf(page)).toBe(68);
  await page.getByRole("button", { name: "Open the list" }).click();
  expect(await widthOf(page)).toBe(250);
  await edgeOf(page).dblclick();
  await says(page, "300 pixels");
});

test("Escape and a lost pointer go back to the width from before, and the field keeps the focus", async ({ page, team }) => {
  await openTeam(page, team);
  const field = page.getByRole("form", { name: "Message to maple" }).getByRole("textbox");
  await field.focus();
  for (const to of [380, 90]) {
    const drag = await take(page, 301);
    await drag(to);
    expect(await widthOf(page)).not.toBe(300);
    if (to === 380) await page.keyboard.press("Escape");
    else await page.evaluate(() => window.dispatchEvent(new Event("blur")));
    await expect.poll(() => widthOf(page)).toBe(300);
    await drag(350);
    expect(await widthOf(page)).toBe(300);
    await page.mouse.up();
    await expect(field).toBeFocused();
  }
  expect(await page.evaluate(() => localStorage.getItem("agents-guild.list-width"))).toBeNull();
});

test("the keys change the width, and the edge isn't there in a narrow window", async ({ page, team }) => {
  await openTeam(page, team);
  await edgeOf(page).focus();
  for (const [key, text] of [["ArrowRight", "310 pixels"], ["Shift+ArrowLeft", "270 pixels"], ["End", "400 pixels"], ["Home", "Only the pictures"], ["ArrowRight", "220 pixels"], ["ArrowLeft", "Only the pictures"], ["Enter", "220 pixels"]] as const) {
    await page.keyboard.press(key);
    await says(page, text);
    await expect(edgeOf(page)).toBeFocused();
  }
  await expect(page.locator(".seek kbd")).toBeHidden();
  await expect(page.getByRole("button", { name: "Board", exact: true })).toBeVisible();
  await page.keyboard.press("End");
  await page.setViewportSize({ width: 780, height: 800 });
  await says(page, "380 pixels");
  await expect(edgeOf(page)).toHaveAttribute("aria-valuemax", "380");
  await page.setViewportSize({ width: 1280, height: 800 });
  await says(page, "400 pixels");
  await page.setViewportSize({ width: 760, height: 800 });
  await expect(edgeOf(page)).toHaveCount(0);
  await page.getByRole("button", { name: "Open the list" }).click();
  expect(await widthOf(page)).toBe(300);
});

type Read = { readonly node: Text; readonly letter: number; readonly before: number };

// Marks a letter at the left of the line that is 80 px below the top, and says later how far it went.
const markRead = (area: Locator) =>
  area.evaluate((element) => {
    const { top } = element.getBoundingClientRect();
    const left = [...element.querySelectorAll(".said:not(.user) .bubble")].map((bubble) => bubble.getBoundingClientRect().left + 17)[0] ?? 0;
    for (let y = top + 80.1; y < top + 300; y += 4) {
      const found = document.caretPositionFromPoint(left, y);
      if (!(found?.offsetNode instanceof Text) || !found.offsetNode.parentElement?.closest(".bubble")) continue;
      const range = document.createRange();
      range.setStart(found.offsetNode, found.offset);
      range.setEnd(found.offsetNode, found.offset + 1);
      // Between two lines, the browser gives the one above.
      if (range.getBoundingClientRect().bottom <= top + 80) continue;
      (window as unknown as { read: Read }).read = { node: found.offsetNode, letter: found.offset, before: range.getBoundingClientRect().top };
      return found.offsetNode.data.slice(found.offset, found.offset + 12);
    }
    throw new Error("there is no text at the line");
  });
const wentBy = (page: Page) =>
  page.evaluate(() => {
    const { node, letter, before } = (window as unknown as { read: Read }).read;
    const range = document.createRange();
    range.setStart(node, letter);
    range.setEnd(node, letter + 1);
    return Math.abs(range.getBoundingClientRect().top - before);
  });

// What the bot was doing leaves the page after its answer, and changes the height of what is above.
async function settle(area: Locator): Promise<void> {
  let height = -1;
  await expect.poll(async () => {
    const before = height;
    height = await area.evaluate((element) => element.scrollHeight);
    return height === before;
  }, { intervals: [500] }).toBe(true);
}

const words = "The boat goes out in the morning and comes back at night. ";
const paragraphs = (from: number) => Array.from({ length: 12 }, (_, index) => `Paragraph ${from + index}. ${words.repeat(6)}`).join("\n\n");
const code = `\`\`\`\n${Array.from({ length: 80 }, (_, index) => `const line${index} = ${index};`).join("\n")}\n\`\`\``;
// The hour of an answer is at the middle of its height, or below it in a narrow conversation, so it is beside this block.
const talls = { "a block of code": code, "a paragraph": words.repeat(60) } as const;

const oneLine = 23;

for (const [place, kind] of [["conversation", "a block of code"], ["conversation", "a paragraph"], ["room", "a block of code"]] as const) {
  test(`the line that is read stays in a ${place}, in ${kind} larger than the view and at its end, when the hour changes its place`, async ({ page, team }) => {
    await page.setViewportSize({ width: 860, height: 700 });
    const project = await team.project("website", "WEB");
    const maple = await team.bot(project, "maple");
    const room = await team.room(project, "plans", [maple]);
    team.willAnswer("maple", [paragraphs(0), talls[kind], paragraphs(12)].join("\n\n"), "Second");
    await team.open();
    await openRow(page, place === "room" ? "plans" : "maple");
    const area = place === "room" ? page.getByLabel("Messages of plans", { exact: true }) : conversationOf(page, "maple");
    const say = (text: string) => (place === "room" ? team.writeInRoom(room, `@maple ${text}`, [maple]) : writeTo(page, "maple", text));
    await say("Tell me");
    await expect(area).toContainText("Paragraph 23.");
    await say("And now");
    await expect(area).toContainText("Second");
    await settle(area);
    const edge = edgeOf(page);
    await edge.focus();
    await page.keyboard.press("Home");
    await page.keyboard.press("ArrowRight");
    await page.waitForTimeout(150);
    const large = area.locator(kind === "a paragraph" ? "p" : "pre", { hasText: kind === "a paragraph" ? words.repeat(8) : "line79" }).first();
    for (const [block, part] of [[large, 0.3], [large, 0.6], [large, 0.97], [area.locator("p", { hasText: "Paragraph 5." }), 0.6]] as const) {
      const put = async () => {
        await block.evaluate((element, ofIt) => {
          const scrolled = element.closest(".entries");
          const box = element.getBoundingClientRect();
          if (scrolled) scrolled.scrollTop += box.top + box.height * ofIt - scrolled.getBoundingClientRect().top - 80;
        }, part);
        await page.waitForTimeout(80);
        return markRead(area);
      };
      const stays = async (how: string, text: string) => {
        await page.waitForTimeout(80);
        // The page can hold another letter of the same line, which goes to the next line in another width.
        expect(await wentBy(page), `at ${part}, ${how}, "${text}"`).toBeLessThanOrEqual(oneLine);
      };
      const text = await put();
      await edge.focus();
      await page.keyboard.press("End");
      await stays("wider list", text);
      await page.keyboard.press("Home");
      await stays("narrower list", text);
      const again = await put();
      const drag = await take(page, (await widthOf(page) ?? 0) + 1);
      await drag(341);
      await stays("in the drag", again);
      await page.mouse.up();
      await page.waitForTimeout(80);
      expect(await wentBy(page), `at ${part}, after the drag`).toBeLessThanOrEqual(oneLine);
      // The release holds the line of now, which can begin with another letter.
      const last = await markRead(area);
      await page.setViewportSize({ width: 1200, height: 700 });
      await stays("wider window", last);
      await page.setViewportSize({ width: 860, height: 700 });
      await stays("narrower window", last);
    }
  });
}

test("while it is dragged, what is read stays in its place, and the terminal takes its new size once, at the end", async ({ page, team }) => {
  await page.setViewportSize({ width: 1440, height: 800 });
  await openTeam(page, team);
  team.willAnswer("maple", Array.from({ length: 60 }, (_, index) => `Paragraph ${index}. ${"The boat goes out in the morning and comes back at night. ".repeat(6)}`).join("\n\n"), "Second");
  await writeTo(page, "maple", "Tell me");
  const conversation = conversationOf(page, "maple");
  await expect(conversation).toContainText("Paragraph 59");
  await writeTo(page, "maple", "And now");
  await expect(conversation).toContainText("Second");
  // The paragraph whose first line is the one that is read. Each step of a drag can round it by a part of a pixel.
  const topOf = () => read.evaluate((element) => element.getBoundingClientRect().top);
  const read = conversation.locator("p", { hasText: "Paragraph 45." });
  const toRead = () => read.evaluate((element) => {
    const area = element.closest(".entries");
    if (area) area.scrollTop += element.getBoundingClientRect().top - area.getBoundingClientRect().top - 75;
  });
  await settle(conversation);
  await page.setViewportSize({ width: 900, height: 800 });
  await page.waitForTimeout(100);
  await toRead();
  await page.waitForTimeout(100);
  const alone = await topOf();
  for (const [from, to] of [[301, 401], [401, 90], [69, 301]] as const) {
    const drag = await take(page, from);
    await drag(to);
    await page.mouse.up();
    await page.waitForTimeout(100);
    expect(Math.abs((await topOf()) - alone), `from ${from} to ${to}`).toBeLessThanOrEqual(3);
  }
  await page.setViewportSize({ width: 1440, height: 800 });
  await page.getByRole("button", { name: "Open the terminal of maple" }).click();
  const terminal = page.locator(".terminals");
  await expect(terminal).toBeVisible();
  // Who is at the end stays at the end, so this one reads above it.
  await toRead();
  await page.waitForTimeout(300);
  const before = await topOf();
  await terminal.evaluate((element) => {
    const counted = window as unknown as { sizes: number };
    counted.sizes = -1;
    new ResizeObserver(() => (counted.sizes += 1)).observe(element);
  });
  const sizes = () => page.evaluate(() => (window as unknown as { sizes: number }).sizes);
  await expect.poll(sizes).toBe(0);
  const drag = await take(page, 301);
  for (const to of [390, 230, 90, 350]) {
    await drag(to);
    expect(Math.abs((await topOf()) - before), `the hand at ${to}`).toBeLessThanOrEqual(3);
  }
  expect(await sizes()).toBe(0);
  await page.mouse.up();
  await expect.poll(sizes).toBe(1);
  expect(Math.abs((await topOf()) - before)).toBeLessThanOrEqual(3);
});
