import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const styles = readFileSync(new URL("../web/styles.css", import.meta.url), "utf8");
const panel = /\n\n\.terminal \{([^}]*)\}/.exec(styles)?.[1] ?? assert.fail();

function luminance(color: string): number {
  const [red = 0, green = 0, blue = 0] = [1, 3, 5].map((start) => {
    const part = Number.parseInt(color.slice(start, start + 2), 16) / 255;
    return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

const contrastOnBlack = (color: string) => (luminance(color) + 0.05) / 0.05;

test("the panel of a terminal is black in both themes, so it always uses the colors of the dark one", () => {
  assert.match(panel, /color-scheme: dark;/);
  assert.match(panel, /background: #000;/);
  assert.match(styles, /^:root,\n\.terminal \{\n  --page: light-dark/m);
});

test("every text color of the dark theme can be read on the black panel", () => {
  const colors = ["text", "quiet", "alert", "review", "active", "good"].map((name) => new RegExp(`--${name}: light-dark\\(#\\w{6}, (#\\w{6})\\)`).exec(styles)?.[1] ?? assert.fail(name));
  assert.deepEqual(colors.filter((color) => contrastOnBlack(color) < 4.5), []);
});
