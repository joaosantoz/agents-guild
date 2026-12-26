import type { Locator, Page, WebSocketRoute } from "@playwright/test";
import { expect, openRow, type Team, test } from "./team.ts";

type Size = { readonly columns: number; readonly rows: number };

const takesMouse = "\u001B[?1003h\u001B[?1006h";

// A program of the test in the place of the one of the terminal. It keeps what the page types for it.
async function openTerminal(page: Page, team: Team, beside = false) {
  const typed: string[] = [];
  let size: Size = { columns: 0, rows: 0 };
  let socket: WebSocketRoute | null = null;
  await page.routeWebSocket(/\/api\/terminals\//, (route) => {
    socket = route;
    route.onMessage((data) => {
      const message = JSON.parse(String(data));
      if (message.type === "resize") size = message;
      if (message.type === "ping") route.send(JSON.stringify({ type: "beat", number: 1, freshMilliseconds: 600_000 }));
      if (message.type === "input") typed.push(message.data);
    });
    route.send(Buffer.from(takesMouse));
  });
  const cedar = beside ? await team.bot(await team.project("garden", "GAR"), "cedar") : null;
  const project = await team.project("website", "WEB");
  const maple = await team.bot(project, "maple");
  await team.open();
  await openRow(page, "maple");
  await page.getByRole("button", { name: "Open the terminal of maple" }).click();
  const screen = page.locator(".terminals .xterm-screen");
  await expect(screen).toBeVisible();
  await expect.poll(() => size.columns).toBeGreaterThan(20);
  return { cedar, maple, screen, typed, size: () => size, write: (text: string) => socket?.send(Buffer.from(text)) };
}

async function placeOf(screen: Locator, { columns, rows }: Size, row: number, column: number) {
  const box = await screen.boundingBox();
  if (!box) throw new Error("the terminal isn't on the page");
  return { x: box.x + (column + 0.5) * box.width / columns, y: box.y + (row + 0.5) * box.height / rows };
}

const marks = (page: Page) => page.locator(".terminalMark");
const lines = (screen: Locator) => screen.locator(".xterm-rows > div");

test("with the key held, a path and an address of a terminal open once, and the program doesn't receive the click", async ({ page, team }) => {
  const terminal = await openTerminal(page, team);
  const asked: object[] = [];
  await page.route("**/open-file", async (route) => {
    asked.push(route.request().postDataJSON());
    await route.fulfill({ json: { path: "/x" } });
  });
  // The second path is broken by the terminal, and starts again in the third line.
  const long = `/home/me/${"orchard/".repeat(Math.ceil(terminal.size().columns / 8))}index.html`;
  terminal.write(`\u001B[2J\u001B[Hsee docs/page.html:12\r\n${long}\r\nand https://example.com/plan`);
  await expect(lines(terminal.screen).first()).toContainText("docs/page.html");
  const at = async (row: number, column: number) => placeOf(terminal.screen, terminal.size(), row, column);
  const first = await at(0, 8);
  await page.mouse.move(first.x, first.y);
  await expect.poll(() => terminal.typed.length).toBeGreaterThan(0);
  await expect(marks(page)).toHaveCount(0);
  await page.keyboard.down("Control");
  await expect(marks(page)).toHaveCount(1);
  const before = terminal.typed.length;
  await page.mouse.dblclick(first.x, first.y);
  await expect.poll(() => asked).toEqual([{ path: "docs/page.html", folders: "all" }]);
  const second = await at(2, 3);
  await page.mouse.move(second.x, second.y);
  await expect(marks(page)).toHaveCount(2);
  await page.mouse.click(second.x, second.y);
  await expect.poll(() => asked[1]).toEqual({ path: long, folders: "all" });
  await page.context().route("https://example.com/**", (route) => route.fulfill({ body: "plan" }));
  const other = page.waitForEvent("popup");
  const third = await at(3, 10);
  await page.mouse.click(third.x, third.y);
  expect((await other).url()).toBe("https://example.com/plan");
  await page.bringToFront();
  await page.keyboard.up("Control");
  await expect(marks(page)).toHaveCount(0);
  // The movement goes to the program as before. A button is 0, 1 or 2, with 16 more for Ctrl.
  const buttons = () => terminal.typed.slice(before).filter((data) => /^.\[<(?:0|1|2|16|17|18);/.test(data));
  expect(buttons()).toEqual([]);
  await page.mouse.click(first.x, first.y);
  await expect.poll(() => buttons().length).toBe(2);
  expect(asked).toHaveLength(2);
});

test("a refusal says why below the path, and Esc closes it without reaching the program", async ({ page, team }) => {
  const terminal = await openTerminal(page, team);
  await page.route("**/open-file", (route) => route.fulfill({ status: 415, json: { error: { code: "file_kind_not_opened", message: "" } } }));
  terminal.write("\u001B[2J\u001B[Hsee src/a.ts now");
  await expect(lines(terminal.screen).first()).toContainText("src/a.ts");
  const place = await placeOf(terminal.screen, terminal.size(), 0, 6);
  await page.keyboard.down("Control");
  await page.mouse.move(place.x, place.y);
  await expect(marks(page)).toHaveCount(0);
  await page.mouse.click(place.x, place.y);
  await page.keyboard.up("Control");
  const note = page.locator(".fileNote");
  await expect(note.getByRole("alert")).toHaveText("This kind of file isn't opened outside the app.");
  const box = await note.boundingBox();
  expect((box?.y ?? 0) - place.y).toBeGreaterThan(0);
  expect((box?.y ?? 0) - place.y).toBeLessThan(40);
  const size = terminal.size();
  await page.keyboard.press("Escape");
  await expect(note).toHaveCount(0);
  await page.keyboard.type("x");
  await expect.poll(() => terminal.typed.at(-1)).toBe("x");
  expect(terminal.typed).not.toContain("\u001B");
  expect(terminal.size()).toEqual(size);
  // A key closes the box and goes to the program.
  const click = async () => {
    await page.keyboard.down("Control");
    await page.mouse.click(place.x, place.y);
    await page.keyboard.up("Control");
    await expect(note.getByRole("alert")).toBeVisible();
  };
  await click();
  await page.keyboard.type("y");
  await expect(note).toHaveCount(0);
  await expect.poll(() => terminal.typed.at(-1)).toBe("y");
  // The program writes in another line, and then over the path.
  await click();
  terminal.write("\u001B[5;1Hworking");
  await expect(lines(terminal.screen).nth(4)).toContainText("working");
  await expect(note).toBeVisible();
  terminal.write("\u001B[Hother words are here");
  await expect(note).toHaveCount(0);
});

test("what the terminal writes takes the line away, and the next movement reads the new text", async ({ page, team }) => {
  const terminal = await openTerminal(page, team);
  terminal.write("\u001B[2J\u001B[Hsee docs/page.html");
  await expect(lines(terminal.screen).first()).toContainText("docs/page.html");
  const place = await placeOf(terminal.screen, terminal.size(), 0, 8);
  await page.keyboard.down("Control");
  await page.mouse.move(place.x, place.y);
  await expect(marks(page)).toHaveCount(1);
  terminal.write("\u001B[2J\u001B[Honly words are here now");
  await expect(marks(page)).toHaveCount(0);
  await page.mouse.move(place.x + 1, place.y);
  await expect(marks(page)).toHaveCount(0);
  await page.keyboard.up("Control");
});

test("when the bot of an open terminal is turned off, a whole path is asked from the bot that has its folder, in any project", async ({ page, team }) => {
  const terminal = await openTerminal(page, team, true);
  const asked: string[] = [];
  await page.route("**/open-file", async (route) => {
    asked.push(new URL(route.request().url()).pathname);
    await route.fulfill({ json: { path: "/x" } });
  });
  await team.turnOff(terminal.maple);
  await expect(page.getByRole("button", { name: "Turn on" }).first()).toBeVisible();
  terminal.write(`\u001B[2J\u001B[H${team.folder}/maple/page.html\r\n${team.folder}/cedar/page.html\r\ndocs/page.html`);
  await expect(lines(terminal.screen).first()).toContainText("/");
  await page.keyboard.down("Control");
  const lengths = ["maple", "cedar"].map((name) => `${team.folder}/${name}/page.html`.length);
  const { columns } = terminal.size();
  const second = Math.ceil((lengths[0] ?? 0) / columns);
  const third = second + Math.ceil((lengths[1] ?? 0) / columns);
  for (const row of [0, second, third]) {
    const { x, y } = await placeOf(terminal.screen, terminal.size(), row, 5);
    await page.mouse.click(x, y);
    await page.waitForTimeout(100);
  }
  await page.keyboard.up("Control");
  await expect.poll(() => asked).toEqual([`/api/team/bots/${terminal.maple}/open-file`, `/api/team/bots/${terminal.cedar}/open-file`]);
});
