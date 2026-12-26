import { expect, test } from "./team.ts";

test("the page reads its icons and its manifest, and the policy refuses none", async ({ page, team }) => {
  const refused: string[] = [];
  page.on("console", (message) => message.type() === "error" && refused.push(message.text()));
  await team.project("website", "WEB");
  await team.open();
  const icons = await page.locator("link[rel=icon], link[rel=apple-touch-icon]").evaluateAll((links) => links.map((link) => (link as HTMLLinkElement).href));
  // A browser without a window asks for the manifest only this way.
  const { url, errors, data } = await (await page.context().newCDPSession(page)).send("Page.getAppManifest");
  expect(errors).toEqual([]);
  expect(new URL(url).pathname).toBe("/app.webmanifest");
  const ofApp = JSON.parse(data ?? "{}").icons.map(({ src }: { readonly src: string }) => new URL(src, url).href);
  const widths = await page.evaluate(async (addresses) => {
    const images = addresses.map((address) => Object.assign(new Image(), { src: address }));
    await Promise.all(images.map((image) => image.decode()));
    return images.map(({ naturalWidth }) => naturalWidth);
  }, [...icons, ...ofApp]);
  expect(widths).toEqual([16, 32, 64, 180, 192, 512]);
  expect(refused).toEqual([]);
});
