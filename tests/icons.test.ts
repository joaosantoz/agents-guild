import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";

const file = (path: string) => new URL(`../web/${path}`, import.meta.url);
const page = readFileSync(file("index.html"), "utf8");
const manifest = JSON.parse(readFileSync(file("public/app.webmanifest"), "utf8"));

// The width and the height are at the start of every PNG.
const sizeOf = (address: string): string => {
  const bytes = readFileSync(file(`public${address}`));
  assert.equal(bytes.toString("latin1", 1, 4), "PNG");
  return `${bytes.readUInt32BE(16)}x${bytes.readUInt32BE(20)}`;
};

test("each icon of the page and of the manifest has the size that they say", () => {
  const ofPage = [...page.matchAll(/<link rel="(?:icon|apple-touch-icon)" href="([^"]+)" sizes="([^"]+)"/g)].map(([, src = "", sizes = ""]) => ({ src, sizes }));
  assert.deepEqual(ofPage.map(({ src }) => src), ["/tab-16.png", "/tab-32.png", "/tab-64.png", "/app-180-square.png"]);
  for (const { src, sizes } of [...ofPage, ...manifest.icons]) assert.equal(sizeOf(src), sizes, src);
});

test("the installed app has its name, and its address has no token", () => {
  assert.ok(page.includes('<link rel="manifest" href="/app.webmanifest" />'));
  assert.deepEqual([manifest.name, manifest.short_name, manifest.start_url, manifest.scope, manifest.display], ["agents-guild", "agents-guild", "/", "/", "standalone"]);
  assert.deepEqual(manifest.icons.map(({ src, purpose }: { readonly src: string; readonly purpose: string }) => [src, purpose]), [["/app-192.png", "any"], ["/app-512.png", "any"]]);
});

test("the old icon is gone", () => {
  assert.equal(existsSync(file("public/icon.svg")), false);
  assert.doesNotMatch(page, /icon\.svg/);
});
