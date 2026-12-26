import { expect, type Page, test } from "@playwright/test";
import { measure } from "./measure.ts";

const found = async (page: Page, body: string) => {
  await page.setViewportSize({ width: 420, height: 600 });
  await page.setContent(`<!doctype html><body style="margin:0;background:white;color:black;font:16px sans-serif">${body}</body>`);
  return (await measure(page)).map(({ kind, element }) => `${kind}: ${element}`);
};

test("a text cut without its whole text elsewhere is found", async ({ page }) => {
  const cut = `style="width:60px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis"`;
  expect(await found(page, `<p class="cut" ${cut}>a long title of a card</p>`)).toEqual(["text out of its place: p.cut"]);
  expect(await found(page, `<p class="cut" title="a long title of a card" ${cut}>a long title of a card</p>`)).toEqual([]);
  expect(await found(page, `<div style="position:absolute;width:2px;height:2px;overflow:hidden;clip-path:inset(50%)"><p style="width:200px">only for a screen reader</p></div>`)).toEqual([]);
  expect(await found(page, `<p style="width:60px;overflow:auto;white-space:nowrap">a long title of a card</p>`)).toEqual([]);
});

test("a text put whole beside its holder isn't cut, unless the holder hides it", async ({ page }) => {
  const beside = `<span style="flex:none;width:96px;margin-right:-106px">15:00</span>`;
  expect(await found(page, `<div style="display:flex;width:200px"><p style="flex:1">words</p>${beside}</div>`)).toEqual([]);
  expect(await found(page, `<div style="display:flex;width:200px;overflow:hidden"><p style="flex:1">words</p>${beside}</div>`)).toEqual(["text out of its place: span"]);
  expect(await found(page, `<div style="width:60px;white-space:nowrap"><p>a long title of a card</p></div>`)).toEqual(["text out of its place: p"]);
});

test("a low contrast is found, through a background with transparency, and one over a picture is said to be unknown", async ({ page }) => {
  expect(await found(page, `<p style="color:#999">quiet</p>`)).toEqual(["low contrast: p"]);
  expect(await found(page, `<div style="background:rgb(0 0 0 / 60%)"><p style="color:#444">quiet</p></div>`)).toEqual(["low contrast: p"]);
  expect(await found(page, `<p style="color:#777;font-size:30px">large</p>`)).toEqual([]);
  expect(await found(page, `<div style="background-image:linear-gradient(red,blue)"><p>words</p></div>`)).toEqual(["contrast unknown: p"]);
});

test("a button smaller than 24 px is found, and a link in a sentence isn't one", async ({ page }) => {
  expect(await found(page, `<button style="width:20px;height:20px;padding:0">x</button>`)).toEqual([`small button: button "x"`]);
  expect(await found(page, `<button style="width:40px;height:23.99px;padding:0">x</button>`)).toEqual([]);
  expect(await found(page, `<label class="check" style="display:block"><input type="checkbox"> one choice</label>`)).toEqual(["small button: input in label.check"]);
  expect(await found(page, `<p>See <a href="/">the notes</a> first.</p>`)).toEqual([]);
  const label = `<span role="button" class="inlineButton">WEB-1</span>`;
  expect(await found(page, `<p>look at ${label} today</p>`)).toEqual([]);
  expect(await found(page, `<p>${label}</p>`)).toEqual([`small button: span.inlineButton "WEB-1"`]);
  expect(await found(page, `<p>look at <button style="height:20px;padding:0">this</button></p>`)).toEqual([`small button: button "this"`]);
});

test("a page that scrolls sideways is found", async ({ page }) => {
  expect(await found(page, `<div style="width:600px;height:10px"></div>`)).toEqual(["scrolls sideways: page"]);
});

test("a movement that stays with less movement is found", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  expect(await found(page, `<p class="slow" style="transition:color 1s">words</p>`)).toEqual(["moves with less movement: p.slow"]);
});

test("a text cut at the bottom by its box is found", async ({ page }) => {
  expect(await found(page, `<p class="low" style="height:6px;overflow:hidden">words</p>`)).toEqual(["text out of its place: p.low"]);
});

test("the opacity of a parent counts in the contrast", async ({ page }) => {
  expect(await found(page, `<div style="opacity:0.3"><p class="faded">words</p></div>`)).toEqual(["low contrast: p.faded"]);
});

test("an animation that stays with less movement is found", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  expect(await found(page, `<style>@keyframes fade { to { opacity: 0.9 } }</style><p class="spin" style="animation:fade 9s infinite">words</p>`)).toEqual(["moves with less movement: p.spin"]);
});
