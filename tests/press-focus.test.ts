import assert from "node:assert/strict";
import test from "node:test";
import { takesFocus } from "../web/press-focus.ts";

type Part = { readonly contains: (other: Part | null) => boolean };
const part = (...inside: readonly Part[]): Part => {
  const own: Part = { contains: (other) => other === own || inside.some((one) => one.contains(other)) };
  return own;
};
const button = part();
const list = part(button);
const field = part();
const body = part(list, field);
const press = { wasPrevented: false, clicks: 1 };

test("a button that is clicked takes the focus only when the browser left it in no place, or in what is around the button", () => {
  assert.deepEqual([null, body, list].map((active) => takesFocus(button, active, body, press)), [true, true, true]);
  assert.deepEqual([button, field].map((active) => takesFocus(button, active, body, press)), [false, false]);
});

test("a press that keeps the focus where it was, and one by the keyboard, change nothing", () => {
  assert.equal(takesFocus(button, body, body, { wasPrevented: true, clicks: 1 }), false);
  assert.equal(takesFocus(button, body, body, { wasPrevented: false, clicks: 0 }), false);
});
