import { expect, test, type Team } from "./team.ts";
import type { Page } from "@playwright/test";

async function open(page: Page, team: Team) {
  await page.setViewportSize({ width: 1440, height: 900 });
  const project = await team.project("website", "WEB");
  for (let i = 1; i <= 80; i++) await team.card(project, `Card ${i} of the board`);
  await team.open();
  await page.getByRole("button", { name: "Board" }).click();
  await expect(page.locator(".card")).toHaveCount(80);
  await page.locator(".page").evaluate((e) => e.scrollTo(0, 4000));
  await page.waitForTimeout(500);
  await page.evaluate(() => {
    const w = window as any;
    w.read = () => { const c = document.activeElement!; const n = c.closest(".column")?.querySelector("h3"); return [Math.round(c.getBoundingClientRect().top), Math.round(n?.getBoundingClientRect().bottom ?? -1), document.querySelector(".page")!.scrollTop].join("/"); };
    w.log = [];
    const focus = HTMLElement.prototype.focus;
    const by = Element.prototype.scrollBy;
    HTMLElement.prototype.focus = function (...a) { w.log.push(`before ${w.read()}`); focus.apply(this, a as any); w.log.push(`focused ${w.read()}`); for (const t of [0, 16, 50, 200]) setTimeout(() => w.log.push(`+${t} ${w.read()}`), t); };
    Element.prototype.scrollBy = function (...a: any[]) { w.log.push(`scrollBy ${this.className} ${a}`); (by as any).apply(this, a); w.log.push(`scrolled ${w.read()}`); };
  });
}

const variants: Record<string, string> = {
  "as it is": "",
  "scroll-padding": ".page { scroll-padding-top: 102px } .board button.card { scroll-margin-top: 0 !important }",
  "without clip": ".board .column { overflow: visible !important }",
};
for (const [name, css] of Object.entries(variants)) test(`look ${name}`, async ({ page, team }) => {
  await open(page, team);
  if (css) await page.addStyleTag({ content: css }).catch((e) => console.log("style refused", e.message));
  const first = await page.locator(".card").evaluateAll((cards) => cards.map((c) => ({ n: (c as HTMLElement).dataset["card"], t: c.getBoundingClientRect().top })).find(({ t }) => t > 300)?.n);
  await page.locator(`[data-card="${first}"]`).focus();
  for (let i = 1; i <= 6; i++) {
    await page.evaluate(() => ((window as any).log = []));
    await page.keyboard.press("ArrowUp");
    const at = await page.evaluate(() => (window as any).read());
    await page.waitForTimeout(300);
    console.log(`LOOK ${name} | ${i} | test reads ${at} | ${await page.evaluate(() => (window as any).log.join(" | "))}`);
  }
});
