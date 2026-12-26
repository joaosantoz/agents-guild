import { conversationOf, expect, openRow, openSign, test, writeTo } from "./team.ts";

test("a message of another bot enters the open conversation by itself, once, also when it was written in the middle of a turn", async ({ page, team }) => {
  const project = await team.project("website", "WEB");
  await team.bot(project, "maple");
  const biscuit = await team.bot(project, "biscuit");
  team.willAnswer("maple", { writesTo: "biscuit", text: "The door is open" }, { writesTo: "biscuit", text: "The door is closed" });
  team.willAnswer("biscuit", "I saw it", { writesTo: "maple", text: "I am busy", waitsFor: "go" }, "I saw it again");
  await team.open();
  await writeTo(page, "maple", "tell biscuit");
  await openRow(page, "biscuit");
  await page.evaluate(() => Object.assign(window, { isSamePage: true }));
  const conversation = conversationOf(page, "biscuit");
  const from = (text: string) => conversation.getByRole("article").filter({ hasText: text });
  await openSign(conversation, /^Message from maple/);
  await expect(from("The door is open")).toHaveCount(1);
  await expect(from("The door is open")).toContainText("maple");
  // A message that waits is shown too, and one of the user goes before it in the queue. So the user writes after biscuit answered it.
  await expect.poll(() => team.received("biscuit").length).toBe(1);
  await expect(from("I saw it")).toHaveCount(1);

  await writeTo(page, "biscuit", "a long work");
  await expect(from("a long work")).toHaveCount(1);
  await expect.poll(() => team.received("biscuit").length).toBe(2);
  await team.writeToBot(project, 1, "tell biscuit again");
  const waiting = page.getByRole("list", { name: "Messages of bots to biscuit" });
  const waits = conversation.getByRole("button", { name: "Message from maple, Waiting" });
  await waits.click();
  await expect(waiting).toContainText("The door is closed");
  await expect(from("The door is closed")).toHaveCount(1);
  team.goOn("go");
  await expect(waits).toHaveCount(0);
  await expect(waiting).toHaveCount(0);
  await conversation.getByRole("button", { name: /^\d? ?[Mm]essages? .*maple/, expanded: false }).click();
  await expect(from("The door is closed")).toHaveCount(1);
  await expect(from("I saw it again")).toHaveCount(1);
  const texts = await conversation.getByRole("article").allInnerTexts();
  const places = ["The door is open", "a long work", "The door is closed", "I saw it again"].map((text) => texts.findIndex((shown) => shown.includes(text)));
  expect(places).toEqual(places.toSorted((one, other) => one - other));
  expect(await page.evaluate(() => "isSamePage" in window)).toBe(true);
  expect(biscuit).toBe(2);
});
