/**
 * Topic chapters helpers (insights/chapters.js).
 * Run: node tests/insights-chapters.test.mjs
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const C = require("../insights/chapters.js");

const raw = { chapters: [
  { start_seconds: 130, title: "Second topic" },
  { start_seconds: 0, title: "Opening topic" },
  { start_seconds: 130, title: "duplicate start" },
  { start_seconds: -4, title: "bad" },
  { start_seconds: 600, title: "" },
  { start_seconds: 3725.9, title: "Late topic" },
] };
const ch = C.normalize(raw);
assert.deepEqual(ch.map((c) => c.start_seconds), [0, 130, 3725]);
assert.equal(C.currentIndex(ch, 0), 0);
assert.equal(C.currentIndex(ch, 129), 0);
assert.equal(C.currentIndex(ch, 130), 1);
assert.equal(C.currentIndex(ch, 9999), 2);
assert.equal(C.currentIndex([], 10), -1);
assert.equal(C.clock(3725), "1:02:05");
assert.equal(C.clock(130), "2:10");
assert.equal(C.watchUrl("youtube", "hgLI491ajG0", 130), "https://www.youtube.com/watch?v=hgLI491ajG0&t=130s");
assert.equal(C.watchUrl("bilibili", "BV1vybN6UEaX", 61), "https://www.bilibili.com/video/BV1vybN6UEaX/?t=61");
const html = C.sectionHtml(ch, { platform: "youtube", videoId: "abc" });
assert.match(html, /data-start="130"/);
assert.match(html, /t=130s/);
assert.ok(!html.includes("Show all"));
const many = C.normalize(Array.from({ length: 14 }, (_, i) => ({ start_seconds: i * 60, title: "Topic " + i + " here" })));
const h2 = C.sectionHtml(many, { platform: "youtube", videoId: "abc" });
assert.match(h2, /Show all 14 chapters/);
assert.equal((h2.match(/chapter-item" hidden/g) || []).length, 14 - C.COLLAPSE_AT);
assert.ok(!C.sectionHtml([], {}));
assert.match(C.sectionHtml([{ start_seconds: 0, title: "<b>x</b>" }], {}), /&lt;b&gt;/);
console.log("insights-chapters: ok");
