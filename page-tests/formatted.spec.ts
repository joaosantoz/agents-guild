import type { Locator, Page } from "@playwright/test";
import { code, formatted } from "./formatted.ts";
import { conversationOf, expect, messagesOf, openRoom, roomsPage, row, type Team, test, writeTo, roomsButton } from "./team.ts";

async function answered(page: Page, team: Team, answer: string) {
  const project = await team.project("website", "WEB");
  const maple = await team.bot(project, "maple");
  await team.card(project, "Paint the button");
  team.willAnswer("maple", answer);
  await team.open();
  await writeTo(page, "maple", "Look at **this** and\n- say `why`");
  const conversation = conversationOf(page, "maple");
  await expect(conversation.locator(".formatted")).toBeVisible();
  return { project, maple, conversation, message: conversation.locator(".formatted") };
}

test("an answer appears formatted, and the text of the user stays as it was typed", async ({ page, team }) => {
  const { conversation, message } = await answered(page, team, formatted);
  await expect(conversation.getByText("Look at **this** and\n- say `why`")).toBeVisible();
  await expect(message.getByRole("heading", { level: 3 })).toHaveText("What I found");
  await expect(message.getByRole("heading", { level: 4 })).toHaveText("Next steps");
  await expect(message.locator("strong")).toHaveText("each file twice");
  await expect(message.locator("em")).toHaveText("double");
  await expect(message.getByRole("list")).toHaveCount(3);
  await expect(message.locator(".number")).toHaveText(["3.", "4."]);
  await expect(message.getByRole("columnheader")).toHaveCount(7);
  await expect(message.getByRole("cell", { name: "The three pictures of more than 40 MB" })).toBeVisible();
  await expect(message.locator("blockquote")).toContainText("is read again");
  await expect(message.locator(".task")).toHaveText(["done Tests pass", "not done Try it with the big folder"]);
  await expect(message).toContainText("These stay as text: <b>not bold</b>, [a note](file:///notes.txt), **not closed.");
  await expect(message.getByRole("button", { name: "WEB-1", exact: true })).toHaveCount(1);
  await expect(row(page, "maple")).toContainText("What I found The import reads each file twice, so");
});

test("a link opens outside, with its address in view, and the rest of a long one is shown by its button", async ({ page, team }) => {
  const { message } = await answered(page, team, formatted);
  const links = message.getByRole("link");
  await expect(links).toHaveText(["the guide", "PR 158", "https://example.org/a"]);
  for (const link of await links.all()) {
    await expect(link).toHaveAttribute("target", "_blank");
    await expect(link).toHaveAttribute("rel", "noopener noreferrer");
  }
  await expect(message.locator(".address").nth(1)).toHaveText("example.com/pull/158");
  await expect(message).not.toContainText("when-a-file-changes");
  await message.getByRole("button", { name: "Show the whole address" }).press("Enter");
  await expect(message.locator(".address").first()).toHaveText("example.com/guide/import/files?page=2#order-of-reading-and-what-to-do-when-a-file-changes");
  await expect(message.getByRole("button", { name: "Show the whole address" })).toHaveCount(0);
  await expect(message.locator(".address").first()).toBeFocused();
});

test("the code is copied letter by letter, and a refusal of the browser is said", async ({ page, team, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const { message } = await answered(page, team, formatted);
  const copy = message.locator(".copy").first();
  const { width } = (await copy.boundingBox()) ?? {};
  await copy.click();
  await expect(copy).toHaveText("Copied");
  await expect(message.getByRole("status").first()).toHaveText("Copied");
  expect((await copy.boundingBox())?.width).toBe(width);
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(code);
  await expect(copy).toHaveText("Copy");
  await page.evaluate(() => Object.defineProperty(navigator.clipboard, "writeText", { value: () => Promise.reject(new Error("refused")) }));
  await copy.click();
  await expect(copy).toHaveText("Not copied");
  expect((await copy.boundingBox())?.width).toBe(width);
});

test("a wide code or table scrolls inside and is a stop of the keyboard, and one that fits isn't", async ({ page, team }) => {
  await page.setViewportSize({ width: 420, height: 900 });
  const { message } = await answered(page, team, formatted);
  const table = message.getByRole("group", { name: "Table" });
  await expect(message.getByRole("group", { name: "Code" }).first()).toHaveAttribute("tabindex", "0");
  await table.focus();
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => table.evaluate(({ scrollLeft }) => scrollLeft)).toBeGreaterThan(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  const { x = 0, width = 0 } = (await message.boundingBox()) ?? {};
  expect(x + width).toBeLessThan(420);
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(message.locator(".isOneLine .code")).not.toHaveAttribute("tabindex");
});

const hostile = [
  "<script>window.ran = 1</script><img src=https://example.net/a.png onerror='window.ran = 1'><style>*{display:none}</style>",
  "[a](javascript:window.ran=1) [b](JAVASCRIPT:window.ran=1) [c](data:text/html,<script>window.ran=1</script>) [d](vbscript:x)",
  "[e](https://bank.example@example.net/) https://user:word@example.net/x <javascript:window.ran=1>",
  "![picture](https://example.net/b.png) ![](https://example.net/c.png)",
  "[f\" onclick=\"window.ran=1](https://example.net/\"onclick=\"window.ran=1)",
  "[https://bank.example](https://example.net/g) [h\u202Emoc.elpmaxe](https://example.net/h) https://\u0430pple.example/",
  "```<script>window.ran=1</script>\ncode\n```",
  "| <img src=x onerror=window.ran=1> | b |\n|---|---|\n| [i](javascript:window.ran=1) | c |",
].join("\n\n");

test("a hostile text runs nothing, asks for nothing outside, and shows its words", async ({ page, team }) => {
  const outside: string[] = [];
  page.on("request", (request) => {
    if (!request.url().startsWith("http://127.0.0.1") && !request.url().startsWith("http://localhost")) outside.push(request.url());
  });
  const { message } = await answered(page, team, hostile);
  await expect(message).toContainText("<script>window.ran = 1</script>");
  await expect(message).toContainText("[a](javascript:window.ran=1)");
  await expect(message).toContainText("[e](https://bank.example@example.net/)");
  await expect(message.locator("img, script, style, iframe, svg, [style], [onclick], [onerror], [id]")).toHaveCount(0);
  const addresses = await message.getByRole("link").evaluateAll((links) => links.map((link) => link.getAttribute("href")));
  expect(addresses).toEqual(["https://example.net/a.png", "https://example.net/b.png", "https://example.net/c.png", "https://example.net/%22onclick=%22window.ran=1", "https://example.net/g", "https://example.net/h", "https://xn--pple-43d.example/"]);
  await expect(message).toContainText("https://bank.example example.net/g");
  await expect(message).toContainText("xn--pple-43d.example/");
  expect(await page.evaluate(() => "ran" in window)).toBe(false);
  expect(outside).toEqual([]);
});

// The text of the page stays right when the letters are drawn backwards, so this looks at where each letter is.
const isInOrder = (link: Locator) => link.evaluate((element) => {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  const places: { readonly left: number; readonly top: number }[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    for (let at = 0; at < (node.textContent ?? "").length; at += 1) {
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + 1);
      const { left, top, width } = range.getBoundingClientRect();
      if (width) places.push({ left, top });
    }
  }
  return places.length > 5 && places.every(({ left, top }, index) => {
    const before = places[index - 1];
    return !before || top > before.top + 5 || left > before.left;
  });
});

test("nothing before a link turns it or its address", async ({ page, team }) => {
  const turn = "\u202E";
  const address = "https://example.net/moc.elpmaxe.knab//:sptth";
  const texts = [
    `${turn}${address}`,
    `${turn}[the guide](${address})`,
    `**bold ${turn}** ${address}`,
    `[a ${turn}first](https://example.org/a) ${address}`,
    `\`${turn}code\` [the guide](${address})`,
    `${turn.repeat(130)}${address}`,
    `\u2067${"\u202B".repeat(130)}[the guide](${address})`,
    `\u05D0\u05D1\u05D2 [1.2 \u2067guide](${address}) \u05D0\u05D1`,
  ];
  const { message } = await answered(page, team, texts.join("\n\n"));
  const links = message.locator(".outside");
  await expect(links).toHaveCount(texts.length + 1);
  for (const link of await links.all()) expect(await isInOrder(link), (await link.textContent()) ?? "").toBe(true);
});

test("an address that begins with a number stays after its link, also when the text of the link is read from the right", async ({ page, team }) => {
  const { message } = await answered(page, team, "[\u05D0\u05D1\u05D2](https://192.0.2.1/guide)");
  const link = (await message.getByRole("link").boundingBox()) ?? { x: 0, width: 0 };
  const first = await message.locator(".address").evaluate((element) => {
    const range = document.createRange();
    range.setStart(element.firstChild ?? element, 0);
    range.setEnd(element.firstChild ?? element, 1);
    return range.getBoundingClientRect().left;
  });
  expect(first).toBeGreaterThanOrEqual(link.x + link.width);
});

test("the spaces that a bot wrote outside a block of code stay", async ({ page, team }) => {
  const { message } = await answered(page, team, "Name      Size\ndoor      2 m\n\n| a |\n|---|\n| b      c |");
  const [paragraph, cell] = [message.getByText(/^Name/), message.getByRole("cell")];
  expect(await paragraph.evaluate((element) => (element as HTMLElement).innerText)).toBe("Name      Size\ndoor      2 m");
  expect(await cell.evaluate((element) => (element as HTMLElement).innerText)).toBe("b      c");
});

test("in a room, only the text of a bot is formatted", async ({ page, team }) => {
  const project = await team.project("website", "WEB");
  const maple = await team.bot(project, "maple");
  const room = await team.room(project, "plans", [maple]);
  team.willAnswer("maple", "## Done\n\n- the **door**");
  await team.writeInRoom(room, "@maple, is the **door** ready?", [maple]);
  await team.open();
  await openRoom(page, "plans");
  const messages = messagesOf(page, "plans");
  await expect(messages.getByRole("heading", { level: 4, name: "Done" })).toBeVisible();
  await expect(messages.getByText("@maple, is the **door** ready?")).toBeVisible();
  await roomsButton(page).click();
  await expect(roomsPage(page).getByRole("button", { name: /^plans/ })).toContainText("maple: Done");
});

test("the result of a card is formatted, with its links and mentions", async ({ page, team }) => {
  const project = await team.project("website", "WEB");
  await team.bot(project, "maple");
  await team.card(project, "Paint the button");
  await team.card(project, "Paint the door");
  team.willAnswer("maple", { result: "done", text: "The button is **blue** now.\n\n- see WEB-2\n- [PR 158](https://example.com/pull/158)" });
  await team.open();
  await page.getByRole("button", { name: "Board", exact: true }).click();
  await page.getByRole("button", { name: /Paint the button/ }).first().click();
  const dialog = page.getByRole("dialog");
  const work = dialog.getByRole("region", { name: "Work" });
  await dialog.getByRole("combobox", { name: "Bot" }).selectOption("maple");
  await work.getByRole("button", { name: "Start" }).click();
  await expect(work).toContainText("Done by maple");
  await expect(work.locator("strong")).toHaveText("blue");
  await expect(work.getByRole("link", { name: "PR 158" })).toHaveAttribute("href", "https://example.com/pull/158");
  await work.getByRole("button", { name: "WEB-2", exact: true }).click();
  await expect(page.getByRole("dialog").getByRole("textbox", { name: "Title" })).toHaveValue("Paint the door");
});

// The reader begins by splitting the text into lines. The words that are counted are after the ones that a row of the list shows.
test("a text is read once: a key, a new state and a new message don't read it again", async ({ page, team }) => {
  await page.addInitScript(() => {
    const { split } = String.prototype;
    const counted = window as unknown as { reads: number };
    counted.reads = 0;
    const counting = function (this: string, ...given: Parameters<typeof split>) {
      if ((given[0] as unknown) === "\n" && this.includes("the last words")) counted.reads += 1;
      return Reflect.apply(split, this, given);
    };
    Reflect.set(String.prototype, "split", counting);
  });
  const reads = () => page.evaluate(() => (window as unknown as { reads: number }).reads);
  const { conversation } = await answered(page, team, `${"The import reads **each file twice**. ".repeat(10)}\n\n- the last words`);
  await expect(conversation).toContainText("the last words");
  expect(await reads()).toBe(1);
  team.willAnswer("maple", "The *second* answer");
  await writeTo(page, "maple", "And now?");
  await expect(conversation).toContainText("The second answer");
  await page.keyboard.type("some more letters");
  await expect(conversation.locator(".formatted")).toHaveCount(2);
  expect(await reads()).toBe(1);
});

test("the question of a bot in a card is formatted", async ({ page, team }) => {
  const project = await team.project("website", "WEB");
  await team.bot(project, "maple");
  await team.card(project, "Paint the button");
  await team.card(project, "Paint the door");
  team.willAnswer("maple", { result: "needs-user", text: "Which color, **red** or white? WEB-2 uses `white`." });
  await team.open();
  await page.getByRole("button", { name: "Board", exact: true }).click();
  await page.getByRole("button", { name: /Paint the button/ }).first().click();
  const dialog = page.getByRole("dialog");
  const work = dialog.getByRole("region", { name: "Work" });
  await dialog.getByRole("combobox", { name: "Bot" }).selectOption("maple");
  await work.getByRole("button", { name: "Start" }).click();
  await expect(work).toContainText("maple needs you");
  await expect(work.locator("strong")).toHaveText("red");
  await expect(work.getByRole("button", { name: "WEB-2", exact: true })).toBeVisible();
});
