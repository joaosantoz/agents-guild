import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import test, { type TestContext } from "node:test";
import { hourText, longText, stampText } from "../web/list/time.ts";
import { timeText } from "../web/team/queue-text.ts";
import { hourText as usageHour } from "../web/usage/hours.ts";

const hour = 3_600_000;
const at = (hours: number, minutes = 0) => new Date(2026, 4, 6, hours, minutes).getTime();

function inZone(context: TestContext, zone: string): void {
  const before = process.env["TZ"];
  context.after(() => {
    if (before === undefined) delete process.env["TZ"];
    else process.env["TZ"] = before;
  });
  process.env["TZ"] = zone;
}

test("every page writes the hour with 24 hours and two digits", () => {
  const now = at(13);
  for (const [moment, text] of [[at(0), "00:00"], [at(9, 5), "09:05"], [at(12), "12:00"], [at(15), "15:00"], [at(23, 59), "23:59"]] as const) {
    assert.deepEqual([hourText(moment), timeText(moment, now), usageHour(moment, now)], [text, text, text]);
    assert.equal(longText(moment), `May 6, 2026, ${text}`);
    assert.match(stampText(moment), new RegExp(`2026, ${text}$`));
  }
});

test("the hour is the one of the reader's time zone", (context) => {
  const moment = Date.UTC(2026, 4, 6, 18, 30);
  inZone(context, "Asia/Tokyo");
  assert.deepEqual([hourText(moment), longText(moment)], ["03:30", "May 7, 2026, 03:30"]);
  process.env["TZ"] = "America/Los_Angeles";
  assert.deepEqual([hourText(moment), longText(moment)], ["11:30", "May 6, 2026, 11:30"]);
});

test("on the days that the clock changes, the hour is the one of the clock", (context) => {
  inZone(context, "America/New_York");
  const spring = Date.UTC(2026, 2, 8, 6, 30);
  assert.deepEqual([hourText(spring), hourText(spring + hour)], ["01:30", "03:30"]);
  const autumn = Date.UTC(2026, 10, 1, 5, 30);
  assert.deepEqual([hourText(autumn), hourText(autumn + hour), hourText(autumn + 2 * hour)], ["01:30", "01:30", "02:30"]);
});

test("no page has its own way to write an hour", () => {
  const ways = /toLocaleTimeString|timeStyle|toLocaleString\(\)|DateTimeFormat|getHours/;
  const files = globSync("web/**/*.{ts,vue}").filter((file) => ways.test(readFileSync(file, "utf8")));
  assert.deepEqual(files, ["web/list/time.ts"]);
});
