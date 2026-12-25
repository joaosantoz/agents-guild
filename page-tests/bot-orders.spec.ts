import type { Locator, Page } from "@playwright/test";
import { conversationOf, expect, inbox, openInbox, openRow, row, test, type Team, writeTo } from "./team.ts";

const reason = `It deletes files outside its folder.\n<b>Look</b> at the disk. ${"It went on after I asked it to stop. ".repeat(8)}`.trim();
const operator = (page: Page) => page.getByRole("checkbox", { name: "Turn other bots on and off" });
const profileOf = (page: Page, name: string) => page.getByRole("complementary", { name: `Profile of ${name}` });

async function openProfile(page: Page, name: string): Promise<void> {
  await openRow(page, name);
  if (await profileOf(page, name).isVisible()) return;
  await page.getByRole("button", { name: `${name}, profile` }).click();
}

async function withOperator(page: Page, team: Team): Promise<void> {
  const project = await team.project("Orchard", "ORC");
  await team.bot(project, "maple");
  await team.bot(project, "walter");
  await team.open();
  await openProfile(page, "maple");
  await operator(page).click();
  await page.getByRole("button", { name: "Give" }).click();
  await expect(operator(page)).toBeChecked();
}

const fits = (part: Locator) => part.evaluate((element) => element.scrollWidth <= element.clientWidth && element.getBoundingClientRect().right <= innerWidth && document.documentElement.scrollWidth <= innerWidth);

test("the permission is given after the question, and taken back at once", async ({ page, team }) => {
  await withOperator(page, team);
  await expect(page.getByText("Only the bots of Orchard, and never on again one that you turned off.")).toBeVisible();
  await expect(operator(page)).toBeFocused();
  await operator(page).press("Space");
  await expect(operator(page)).not.toBeChecked();
  await expect(page.getByText("Taken back.", { exact: true })).toBeVisible();
  await operator(page).press("Space");
  const question = page.getByRole("dialog", { name: "Let maple turn other bots on and off?" });
  await expect(question.getByRole("button", { name: "Cancel" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(operator(page)).not.toBeChecked();
});

test("a bot that another one turned off says who, when and why, and turns on in the conversation", async ({ page, team }) => {
  team.willAnswer("maple", { turnsOff: "walter", reason, waitsFor: "go" });
  await withOperator(page, team);
  await writeTo(page, "maple", "look at walter");
  await openProfile(page, "walter");
  const field = page.getByRole("form", { name: "Message to walter" }).getByRole("textbox");
  await field.fill("a draft");
  team.goOn("go");
  const box = conversationOf(page, "walter").getByRole("status").filter({ hasText: "maple turned walter off at" });
  await expect(box).toContainText("<b>Look</b> at the disk.");
  await expect(field).toBeFocused();
  await expect(page.getByText("walter is off.")).toBeVisible();
  await expect(row(page, "walter")).toContainText("Turned off by maple");
  const profile = profileOf(page, "walter");
  await expect(profile.getByText(/^Turned off by maple at/)).toBeVisible();
  await profile.getByRole("button", { name: "Show all" }).click();
  await expect(profile.getByRole("button", { name: "Show all" })).toHaveCount(0);
  await expect(profile.getByRole("list", { name: "Turned on and off by bots" })).toContainText(reason);
  await expect(page).toHaveTitle("agents-guild");
  await openInbox(page);
  const line = inbox(page).getByRole("listitem").filter({ hasText: "Turned off by maple" });
  await expect(line).toContainText("It deletes files outside its folder.");
  await expect(inbox(page).getByText("Nothing waits for you.")).toBeVisible();
  await line.getByRole("button", { name: "Conversation: walter" }).click();
  await box.getByRole("button", { name: "Turn on walter" }).click();
  await expect(box).toHaveCount(0);
  await expect(field).toBeFocused();
  await expect(profile.getByRole("list", { name: "Turned on and off by bots" })).toBeVisible();
  await expect(profile.getByText(/^Turned off by maple at/)).toHaveCount(0);
});

test("a long reason without a space breaks, also on a narrow page", async ({ page, team }) => {
  const long = "x".repeat(500);
  team.willAnswer("maple", { turnsOff: "walter", reason: long });
  await withOperator(page, team);
  await writeTo(page, "maple", "look at walter");
  await openProfile(page, "walter");
  const history = profileOf(page, "walter").getByRole("list", { name: "Turned on and off by bots" });
  const box = conversationOf(page, "walter").getByRole("status").filter({ hasText: "maple turned walter off at" });
  const line = inbox(page).getByRole("listitem").filter({ hasText: "Turned off by maple" });
  await expect(history).toContainText(long);
  await expect(history.getByRole("button", { name: "Show all" })).toBeVisible();
  await expect.poll(() => fits(history)).toBe(true);
  await expect.poll(() => fits(box)).toBe(true);
  await openInbox(page);
  await expect(line).toContainText(long);
  await expect.poll(() => fits(line)).toBe(true);
  await page.setViewportSize({ width: 320, height: 640 });
  await expect.poll(() => fits(line)).toBe(true);
  await line.getByRole("button", { name: "Conversation: walter" }).click();
  await page.getByRole("button", { name: /^Close .*profile/i }).click();
  await expect(box.getByRole("button", { name: "Keep walter off" })).toBeVisible();
  await expect.poll(() => fits(box)).toBe(true);
});

test("Keep it off makes the choice of the user, and a message that waits makes the line count", async ({ page, team }) => {
  team.willAnswer("maple", { turnsOff: "walter", reason: "It deletes files" });
  await withOperator(page, team);
  await writeTo(page, "maple", "look at walter");
  await expect(page.getByText(/^Last time: turned walter off at/)).toBeVisible();
  await openRow(page, "walter");
  const conversation = conversationOf(page, "walter");
  const field = page.getByRole("form", { name: "Message to walter" }).getByRole("textbox");
  await field.fill("are you there?");
  await field.press("Enter");
  await expect(page).toHaveTitle("(1) agents-guild");
  await openInbox(page);
  await expect(inbox(page).getByText("1 message waits for walter.")).toBeVisible();
  await openRow(page, "walter");
  await page.route(/keep-off$/, (route) => route.abort());
  const keep = conversation.getByRole("button", { name: "Keep walter off" });
  await keep.click();
  await expect(conversation.getByRole("alert")).toContainText("The server didn't answer. It is safe to try again.");
  await page.unroute(/keep-off$/);
  // The server keeps it off, and only the answer is lost.
  await page.route(/keep-off$/, async (route) => {
    await route.fetch();
    // The page hears first that the bot stays off, and only then that the answer was lost.
    await expect(row(page, "walter")).not.toContainText("Turned off by");
    await route.abort();
  });
  const lostAnswer = page.waitForEvent("requestfailed", (request) => request.url().endsWith("/keep-off"));
  await keep.click();
  await expect(keep).toHaveCount(0);
  await lostAnswer;
  // The page has to draw what it does with the error.
  await page.evaluate(() => new Promise((done) => { requestAnimationFrame(() => requestAnimationFrame(done)); }));
  await expect(field).toBeFocused();
  await expect(page.getByText("The server didn't answer.")).toHaveCount(0);
  await expect(row(page, "walter")).not.toContainText("Turned off by");
  await expect(page).toHaveTitle("agents-guild");
});

test("a bot that has to choose a conversation says first who turned it off, and a double click on Keep it off never turns it on", async ({ page, team }) => {
  const project = await team.project("Orchard", "ORC");
  await team.bot(project, "maple");
  await team.offBot(project, "walter");
  for (const text of ["The prices are right now", "The boxes", "The labels", "The trucks", "The fences"]) team.oldConversation("walter", text);
  team.willAnswer("maple", { turnsOff: "walter", reason: "It deletes files" });
  await team.open();
  await openProfile(page, "maple");
  await operator(page).click();
  await page.getByRole("button", { name: "Give" }).click();
  await expect(operator(page)).toBeChecked();
  await openRow(page, "walter");
  const fresh = page.getByRole("button", { name: "New conversation" });
  const field = page.getByRole("form", { name: "Message to walter" }).getByRole("textbox");
  await fresh.click();
  await expect(page.getByRole("button", { name: "Choose another", exact: true })).toBeVisible();
  await writeTo(page, "maple", "look at walter");
  await expect(row(page, "walter")).toContainText("Turned off by maple");
  await openRow(page, "walter");
  const title = page.getByRole("heading", { name: "Which conversation does walter continue?" });
  const box = conversationOf(page, "walter").getByRole("status").filter({ hasText: "maple turned walter off at" });
  await expect(title).toBeVisible();
  await expect(box).toContainText("It deletes files");
  await expect(box.getByRole("button")).toHaveText(["Keep it off"]);
  await expect(page.getByText("Off. Choose a conversation above.")).toBeVisible();
  // The list is longer than the window, and it was turned off while another conversation was open.
  await expect.poll(() => conversationOf(page, "walter").evaluate((element) => [element.scrollTop, element.scrollHeight > element.clientHeight])).toEqual([0, true]);
  const [above, below] = [await box.boundingBox(), await page.locator("#old-conversations .asks").boundingBox()];
  expect((below?.y ?? 0) - (above?.y ?? 0) - (above?.height ?? 0)).toBeCloseTo(24, 0);

  await page.route(/keep-off$/, (route) => route.abort());
  await box.getByRole("button", { name: "Keep walter off" }).click();
  await expect(box.getByRole("alert")).toContainText("The server didn't answer. It is safe to try again.");
  await page.unroute(/keep-off$/);

  // The second click comes when the list has just moved under the mouse.
  const starts: string[] = [];
  page.on("request", (request) => { if (request.url().endsWith("/start")) starts.push(request.url()); });
  await fresh.evaluate((button) => {
    const list = button.closest("#old-conversations");
    const seen = new MutationObserver(() => {
      if (list?.querySelector(".stoppedBy")) return;
      seen.disconnect();
      button.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 2 }));
      document.body.dataset.secondClick = "sent";
    });
    if (list) seen.observe(list, { childList: true });
  });
  await box.getByRole("button", { name: "Keep walter off" }).click();
  await expect(box).toHaveCount(0);
  await expect(page.locator("body")).toHaveAttribute("data-second-click", "sent");
  await expect(title).toBeVisible();
  await expect(field).toBeFocused();
  await expect(row(page, "walter")).not.toContainText("Turned off by");
  expect(starts).toEqual([]);
  await page.waitForTimeout(500);
  await fresh.click();
  await expect(title).toHaveCount(0);
});

test("a history that can't be read says so, and is read again", async ({ page, team }) => {
  await page.route(/\/orders$/, (route) => route.abort());
  await team.bot(await team.project("Orchard", "ORC"), "maple");
  await team.open();
  await openProfile(page, "maple");
  await expect(profileOf(page, "maple").getByRole("alert")).toContainText("The history couldn't be read.");
  await page.unroute(/\/orders$/);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("The history couldn't be read.")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Turned on and off by bots" })).toHaveCount(0);
});
