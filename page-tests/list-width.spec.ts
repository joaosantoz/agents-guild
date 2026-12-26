import type { Locator, Page } from "@playwright/test";
import { png } from "./png.ts";
import { conversationOf, expect, openRoom, openRow, openSign, settle, test, type Team, writeTo } from "./team.ts";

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
const markRead = (area: Locator, texts: string) =>
  area.evaluate((element, inside) => {
    const { top } = element.getBoundingClientRect();
    const text = [...element.querySelectorAll<HTMLElement>(inside)].find((one) => one.getBoundingClientRect().bottom > top + 80);
    if (!text) throw new Error("there is no message at the line");
    const left = text.getBoundingClientRect().left + parseFloat(getComputedStyle(text).paddingLeft) + 3;
    for (let y = top + 80.1; y < top + 300; y += 4) {
      const found = document.caretPositionFromPoint(left, y);
      if (!(found?.offsetNode instanceof Text) || !found.offsetNode.parentElement?.closest(inside)) continue;
      const range = document.createRange();
      range.setStart(found.offsetNode, found.offset);
      range.setEnd(found.offsetNode, found.offset + 1);
      // Between two lines, the browser gives the one above.
      if (range.getBoundingClientRect().bottom <= top + 80) continue;
      (window as unknown as { read: Read }).read = { node: found.offsetNode, letter: found.offset, before: range.getBoundingClientRect().top };
      return found.offsetNode.data.slice(found.offset, found.offset + 12);
    }
    throw new Error("there is no text at the line");
  }, texts);
const wentBy = (page: Page) =>
  page.evaluate(() => {
    const { node, letter, before } = (window as unknown as { read: Read }).read;
    const range = document.createRange();
    range.setStart(node, letter);
    range.setEnd(node, letter + 1);
    return Math.abs(range.getBoundingClientRect().top - before);
  });

const words = "The boat goes out in the morning and comes back at night. ";
const paragraphs = (from: number) => Array.from({ length: 12 }, (_, index) => `Paragraph ${from + index}. ${words.repeat(6)}`).join("\n\n");
const code = `\`\`\`\n${Array.from({ length: 80 }, (_, index) => `const line${index} = ${index};`).join("\n")}\n\`\`\``;
const around = (text: string) => [paragraphs(0), text, paragraphs(12)].join("\n\n");
// The short lines don't break again in a narrow conversation, and the long text does.
const uneven = `${Array.from({ length: 80 }, (_, index) => `Seed ${index}`).join("\n")}\n${words.repeat(40)}`;

const oneLine = 23;
const answers = ".said:not(.user) .bubble";
// The hour of a message is at the middle of its height, or below it in a narrow conversation, so it is beside the large block.
const cases = [
  { what: "a block of code of an answer", place: "maple", answer: around(code), texts: answers, large: "pre" },
  { what: "a paragraph of an answer", place: "maple", answer: around(words.repeat(60)), texts: answers, large: `p:has-text("${words.repeat(8)}")` },
  { what: "a message of the user", place: "maple", asked: uneven, answer: paragraphs(0), texts: ".said.user .bubble", large: ".said.user .bubble" },
  { what: "an open message of another bot", place: "biscuit", answer: around(words.repeat(60)), texts: ".between .formatted", large: `p:has-text("${words.repeat(8)}")` },
  { what: "a room", place: "plans", answer: around(code), texts: answers, large: "pre" },
] as const;

for (const { what, place, answer, texts, large, ...rest } of cases) {
  test(`the line that is read stays in ${what} larger than the view, and at its end, when the hour changes its place`, async ({ page, team }) => {
    await page.setViewportSize({ width: 860, height: 700 });
    const project = await team.project("website", "WEB");
    const maple = await team.bot(project, "maple");
    const room = await team.room(project, "plans", [maple]);
    if (place === "biscuit") await team.bot(project, "biscuit");
    team.willAnswer("maple", place === "biscuit" ? { writesTo: "biscuit", text: answer } : answer, "Second");
    if (place === "biscuit") team.willAnswer("biscuit", "Second", "Third");
    await team.open();
    await (place === "plans" ? openRoom(page, "plans") : openRow(page, "maple"));
    const area = place === "plans" ? page.getByLabel("Messages of plans", { exact: true }) : conversationOf(page, place);
    const say = (text: string) => (place === "plans" ? team.writeInRoom(room, `@maple ${text}`, [maple]) : writeTo(page, place === "biscuit" ? "maple" : place, text));
    await say("asked" in rest ? rest.asked : "Tell me");
    if (place === "biscuit") await openRow(page, "biscuit");
    else {
      await expect(area.locator(large).first()).toBeVisible();
      await say("And now");
    }
    await expect(area).toContainText("Second");
    await settle(area);
    if (place === "biscuit") await openSign(area, /^Message from maple/);
    const edge = edgeOf(page);
    await edge.focus();
    await page.keyboard.press("Home");
    await page.keyboard.press("ArrowRight");
    await page.waitForTimeout(150);
    const block = area.locator(large).first();
    for (const part of [0.3, 0.8, 0.97]) {
      const put = async () => {
        await block.evaluate((element, ofIt) => {
          const scrolled = element.closest(".entries");
          const box = element.getBoundingClientRect();
          if (scrolled) scrolled.scrollTop += box.top + box.height * ofIt - scrolled.getBoundingClientRect().top - 80;
        }, part);
        await page.waitForTimeout(80);
        return markRead(area, texts);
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
      const last = await markRead(area, texts);
      // The hour goes from below the message to its side.
      await page.setViewportSize({ width: 1400, height: 700 });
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

test("the wheel in the middle of a drag chooses another line, and the drag goes on from it", async ({ page, team }) => {
  await page.setViewportSize({ width: 860, height: 700 });
  await team.bot(await team.project("website", "WEB"), "maple");
  team.willAnswer("maple", around(words.repeat(60)));
  await team.open();
  await openRow(page, "maple");
  await writeTo(page, "maple", "Tell me");
  const area = conversationOf(page, "maple");
  await expect(area).toContainText("Paragraph 23.");
  await settle(area);
  await area.evaluate((element) => (element.scrollTop = 600));
  await page.waitForTimeout(80);
  const drag = await take(page, 301);
  await drag(321);
  await area.evaluate((element) => (element.scrollTop += 400));
  await page.waitForTimeout(80);
  const text = await markRead(area, answers);
  await drag(361);
  expect(await wentBy(page), text).toBeLessThanOrEqual(oneLine);
  await page.mouse.up();
  await page.waitForTimeout(80);
  expect(await wentBy(page), text).toBeLessThanOrEqual(oneLine);
});

for (const { what, count, text } of [{ what: "an image without text", count: 1, text: "" }, { what: "the first of four images above a text", count: 4, text: "Look at them" }]) {
  test(`${what} keeps its place when the width of the window changes`, async ({ page, team }) => {
    await page.setViewportSize({ width: 860, height: 500 });
    await team.bot(await team.project("website", "WEB"), "maple");
    team.willAnswer("maple", "Done", words.repeat(200));
    await team.open();
    await openRow(page, "maple");
    await writeTo(page, "maple", "Wait for the images");
    const area = conversationOf(page, "maple");
    await expect(area).toContainText("Done");
    await page.locator(".imageChooser").setInputFiles(Array.from({ length: count }, (_, index) => ({ name: `${index}.png`, mimeType: "image/png", buffer: png(160 + index, 120) })));
    if (text) await page.getByRole("textbox", { name: "Message to maple" }).fill(text);
    await expect(page.getByRole("button", { name: "Send" })).toBeEnabled();
    await page.getByRole("button", { name: "Send" }).click();
    await expect(area).toContainText(words);
    const images = area.locator(".said .sentImage");
    await expect(images).toHaveCount(count);
    await settle(area);
    const topOf = () => images.first().evaluate((image) => image.getBoundingClientRect().top - (image.closest(".entries")?.getBoundingClientRect().top ?? 0));
    // A change of the last answer can still take who was at the end back there.
    await expect(async () => {
      const top = await topOf();
      await area.evaluate((element, by) => (element.scrollTop += by), top - 20);
      await page.waitForTimeout(100);
      expect(Math.abs((await topOf()) - 20)).toBeLessThanOrEqual(1);
    }).toPass();
    const before = await topOf();
    for (const width of [1400, 860]) {
      await page.setViewportSize({ width, height: 500 });
      await page.waitForTimeout(100);
      expect(Math.abs((await topOf()) - before), `at ${width}`).toBeLessThanOrEqual(1);
    }
  });
}
