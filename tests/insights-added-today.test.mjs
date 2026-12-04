/**
 * Run: node tests/insights-added-today.test.mjs
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { countIngestedToday, addedTodayText, lisbonDateKey } = require("../insights/added-today.js");

const DEC4 = new Date("2026-12-04T12:00:00Z");

const dec4Entries = [
  { id: "ins_should-this-merge", at: "2026-12-04T06:37:33+00:00", kind: "ingested", videoId: "u97zh6Rx8to" },
  { id: "ins_harness", at: "2026-12-04T06:37:33+00:00", kind: "ingested", videoId: "hUCn9ZnXujQ" },
  { id: "ins_reckoning", at: "2026-12-04T06:37:33+00:00", kind: "ingested", videoId: "H09zz0PMOIQ" },
  { id: "ins_galpin", at: "2026-12-04T06:37:33+00:00", kind: "ingested", videoId: "69dViygYEyI" },
  { id: "ins_quick", at: "2026-12-04T06:37:33+00:00", kind: "ingested", videoId: "0HoDP4OTIDc" },
  { id: "skip_today", at: "2026-12-04T06:37:33+00:00", kind: "skipped", videoId: "xxxxxxxxxxx" },
  { id: "yesterday", at: "2026-12-03T06:40:00+00:00", kind: "ingested", videoId: "yyyyyyyyyyy" },
  { id: "bad-at", at: "not-a-date", kind: "ingested", videoId: "zzzzzzzzzzz" },
  null,
  { kind: "ingested" },
];

assert.equal(lisbonDateKey("2026-12-04T06:37:33+00:00"), "2026-12-04");
assert.equal(lisbonDateKey("2026-12-04T23:30:00Z"), "2026-12-04", "December is WET, so late UTC is still 4 Dec in Lisbon");
assert.equal(lisbonDateKey("2026-12-04T00:30:00+01:00"), "2026-12-03", "00:30 +01 is 23:30 UTC the previous Lisbon day");
assert.equal(lisbonDateKey("2026-06-21T23:30:00Z"), "2026-06-22", "summer WEST (UTC+1) crosses midnight in Lisbon");
assert.equal(lisbonDateKey("not-a-date"), "");

assert.equal(countIngestedToday(dec4Entries, DEC4), 5, "4 Dec 2026 is 5 ingested videos");
assert.equal(countIngestedToday(dec4Entries, new Date("2026-12-03T12:00:00Z")), 1);
assert.equal(countIngestedToday([], DEC4), 0);
assert.equal(countIngestedToday(null, DEC4), 0);
assert.equal(countIngestedToday(undefined, DEC4), 0);

const one = [{ at: "2026-12-04T06:37:33+00:00", kind: "ingested" }];
assert.equal(countIngestedToday(one, DEC4), 1);
assert.equal(addedTodayText(0), "0 videos added today");
assert.equal(addedTodayText(1), "1 video added today");
assert.equal(addedTodayText(5), "5 videos added today");

const summer = [
  { at: "2026-06-21T23:30:00Z", kind: "ingested" },
  { at: "2026-06-21T22:30:00Z", kind: "ingested" },
];
assert.equal(countIngestedToday(summer, new Date("2026-06-21T12:00:00Z")), 1);
assert.equal(countIngestedToday(summer, new Date("2026-06-22T12:00:00Z")), 1);
