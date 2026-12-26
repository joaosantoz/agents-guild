import { conversationOf, expect, messagesOf, roomsPage, test, roomsButton } from "./team.ts";

test("the rooms are on their page, and the button of the bar says how many have something new until they are opened", async ({ page, team }) => {
  const garden = await team.project("garden", "GAR");
  const maple = await team.bot(garden, "maple");
  const plans = await team.room(garden, "plans", [maple]);
  await team.room(garden, "sketches", [maple]);
  const website = await team.project("website", "WEB");
  const colors = await team.room(website, "colors", []);
  await team.open();
  await expect(conversationOf(page, "maple")).toBeVisible();
  for (const room of [plans, colors]) await team.writeInRoom(room, "The door is white.", []);
  const rooms = roomsButton(page);
  await expect(rooms).toHaveAccessibleName("Rooms, 2 new");
  const list = page.getByRole("navigation", { name: "Conversations" });
  await expect(list.getByText(/^(plans|sketches|colors)$/)).toHaveCount(0);
  await rooms.focus();
  await page.keyboard.press("Enter");
  await expect(roomsPage(page).getByRole("listitem")).toHaveText([/^plans/, /^sketches/]);
  await expect(page).toHaveURL(/#rooms\/1$/);
  await roomsPage(page).getByRole("button", { name: /^plans ?, new/ }).focus();
  await page.keyboard.press("Enter");
  await expect(messagesOf(page, "plans")).toContainText("The door is white.");
  await expect(page.getByRole("textbox", { name: "Message to the room" })).toBeFocused();
  await expect(rooms).toHaveAccessibleName("Rooms, 1 new");
  await expect(rooms).toHaveAttribute("aria-pressed", "true");
  await rooms.click();
  await page.getByRole("button", { name: "Rooms · garden" }).click();
  await page.getByRole("menuitemradio", { name: "website · 1 new", exact: true }).click();
  await expect(roomsPage(page).getByRole("listitem")).toHaveText([/^colors/]);
  await page.getByRole("button", { name: "Close the list" }).click();
  await expect(rooms).toHaveAccessibleName("Rooms, 1 new");
  await expect(rooms.getByText("Rooms")).toBeHidden();
  await expect(rooms.locator(".newDot")).toBeVisible();
});

test("a project without rooms says so, and its new room opens", async ({ page, team }) => {
  await team.bot(await team.project("garden", "GAR"), "maple");
  await team.open();
  await roomsButton(page).click();
  await expect(roomsPage(page)).toContainText("No rooms yet.");
  await roomsPage(page).getByRole("button", { name: "New room" }).click();
  await page.getByRole("textbox", { name: "Name" }).fill("plans");
  await page.getByRole("checkbox", { name: "maple" }).check();
  await page.getByRole("button", { name: "Create" }).click();
  await expect(messagesOf(page, "plans")).toBeVisible();
  await expect(roomsButton(page)).toHaveAccessibleName("Rooms");
});
