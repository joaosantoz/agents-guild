import assert from "node:assert/strict";
import { test } from "node:test";
import { failedCopyText } from "../web/list/failed-copy.ts";

const now = new Date(2026, 0, 31, 12).getTime();
const rest = "The app tries again every 30 minutes, and the bots go on working.";

test("the day of the last good copy is the one that the server wrote, in any time zone, with the year only when it isn't this one", () => {
  const zone = process.env.TZ;
  try {
    for (const one of ["America/Los_Angeles", "UTC", "Pacific/Auckland"]) {
      process.env.TZ = one;
      const texts = ["2026-01-31", "2026-01-30", "2025-12-28"].map((lastGoodDay) => failedCopyText({ lastGoodDay }, now));
      assert.deepEqual(texts, ["Jan 31", "Jan 30", "Dec 28, 2025"].map((day) => `The last good copy is from ${day}. ${rest}`), one);
    }
  } finally {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  }
});

test("without a good copy the notice says that none is known", () => {
  assert.equal(failedCopyText({ lastGoodDay: null }, now), `No good copy is known. ${rest}`);
});
