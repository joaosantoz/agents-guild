import type { Locator, Page } from "@playwright/test";
import { expect, openRow, test, type Team } from "./team.ts";

// The keys open the window from the opener, which is a menu for the categories.
type Opened = { readonly opener: Locator; readonly dialog: Locator; readonly keys?: readonly string[] };

async function start(team: Team): Promise<void> {
  const project = await team.project("website", "WEB");
  const maple = await team.bot(project, "maple");
  await team.card(project, "Paint the button", maple);
  await team.open();
}

const board = (page: Page) => page.getByRole("button", { name: "Board", exact: true }).click();
const dialogNamed = (page: Page, name: string | RegExp) => page.getByRole("dialog", { name });

async function profile(page: Page): Promise<void> {
  await openRow(page, "maple");
  await page.getByRole("button", { name: "maple, profile" }).click();
}

const windows: Readonly<Record<string, (page: Page) => Promise<Opened>>> = {
  "the card": async (page) => {
    await board(page);
    return { opener: page.getByRole("button", { name: /Paint the button/ }).first(), dialog: dialogNamed(page, "Card WEB-1") };
  },
  "the Check": async (page) => {
    await board(page);
    await page.getByRole("button", { name: /Paint the button/ }).first().click();
    return { opener: page.getByRole("button", { name: "Add a Check…" }), dialog: dialogNamed(page, "Check of WEB-1") };
  },
  "a new card": async (page) => {
    await board(page);
    return { opener: page.getByRole("button", { name: "New card", exact: true }), dialog: dialogNamed(page, "New card") };
  },
  "the epics": async (page) => {
    await board(page);
    return { opener: page.getByRole("button", { name: "Epics", exact: true }), dialog: dialogNamed(page, "Epics") };
  },
  "the details of a bot": async (page) => {
    await profile(page);
    return { opener: page.getByRole("button", { name: "Edit maple" }), dialog: dialogNamed(page, "Edit maple") };
  },
  "the model of a bot": async (page) => {
    await profile(page);
    return { opener: page.getByRole("button", { name: /^Model of maple/ }), dialog: dialogNamed(page, "Model of maple") };
  },
  "the question to turn off a bot": async (page) => {
    await profile(page);
    return { opener: page.getByRole("button", { name: "Turn off maple" }), dialog: dialogNamed(page, /^Turn off maple/) };
  },
  "the question to turn off a workspace": async (page) => {
    const workspace = { name: "orchard", machine: "orchard", template: "small", state: "running", acceptsTasks: true, deletionAtMilliseconds: null, problem: null, mayBeWorking: [] };
    await page.routeWebSocket(/\/api\/state/, (socket) => {
      socket.connectToServer().onMessage((text) => socket.send(JSON.stringify({ ...JSON.parse(String(text)), coder: { kind: "ready" }, workspaces: [workspace] })));
    });
    await page.reload();
    await page.getByRole("button", { name: "Other terminals" }).click();
    return { opener: page.getByRole("button", { name: "Turn off orchard" }), dialog: dialogNamed(page, /^Turn off orchard/) };
  },
  "the search": async (page) => ({ opener: page.getByRole("button", { name: "Search", exact: true }), dialog: dialogNamed(page, "Search") }),
  "the categories": async (page) => {
    await profile(page);
    return { opener: page.getByRole("button", { name: /^Category of maple/ }), dialog: dialogNamed(page, /^Categories of/), keys: ["Enter", "End", "Enter"] };
  },
};

// The browser says that a dialog closed after it gives the focus back. Here it says so only after the keys that open it again.
const holdLateEvents = (page: Page, presses: number) =>
  page.evaluate((most) => {
    const { showModal } = HTMLDialogElement.prototype;
    HTMLDialogElement.prototype.showModal = function show() {
      this.addEventListener("close", (event) => {
        if (!event.isTrusted) return;
        event.stopImmediatePropagation();
        document.body.dataset.lateClose = "held";
        let left = most;
        const count = () => {
          left -= 1;
          if (left) return;
          document.removeEventListener("click", count, true);
          setTimeout(() => {
            this.dispatchEvent(new Event("close"));
            document.body.dataset.lateClose = "told";
          });
        };
        document.addEventListener("click", count, true);
      }, { capture: true });
      showModal.call(this);
    };
  }, presses);

for (const [name, find] of Object.entries(windows)) {
  test(`${name} opens again with the key that follows its end`, async ({ page, team }) => {
    await start(team);
    const { opener, dialog, keys = ["Enter"] } = await find(page);
    await holdLateEvents(page, keys.filter((key) => key === "Enter").length);
    await opener.focus();
    for (const key of keys) await page.keyboard.press(key);
    const lateClose = (state: string) => expect(page.locator("body")).toHaveAttribute("data-late-close", state);
    for (let turn = 0; turn < 2; turn += 1) {
      await expect(dialog).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
      await expect(opener).toBeFocused();
      await lateClose("held");
      for (const key of keys) await page.keyboard.press(key);
      await lateClose("told");
      await expect(dialog).toBeVisible();
    }
  });
}
