/**
 * Delivery-cue parser (insights/delivery-cues.js).
 * Run: node tests/insights-delivery-cues.test.mjs
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const Cues = require("../insights/delivery-cues.js");

function oldParagraphs(text) {
  const esc = (s) =>
    String(s ?? "").replace(/[&<>"']/g, (m) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m])
    );
  return String(text || "")
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => `<p>${esc(p).replace(/\n/g, "<br />")}</p>`)
    .join("");
}

/* ---------- span ---------- */
{
  const tokens = Cues.parse("Keep [[slow:He guards two.]] going.");
  assert.equal(tokens[0].type, "text");
  assert.equal(tokens[0].text, "Keep ");
  assert.equal(tokens[1].type, "span");
  assert.equal(tokens[1].cue, "slow");
  assert.equal(tokens[1].spoken, "He guards two.");
  assert.equal(tokens[1].note, "");
  assert.equal(tokens[2].text, " going.");
  const html = Cues.renderStoryHtml("Keep [[slow:He guards two.]] going.");
  assert.match(html, /cue-slow/);
  assert.match(html, /Slow down/);
  assert.match(html, /He guards two\./);
  assert.doesNotMatch(html, /\[\[/);
}

/* ---------- note ---------- */
{
  const tokens = Cues.parse("[[soft|draws listeners closer:I put the spoon down.]]");
  assert.equal(tokens[0].cue, "soft");
  assert.equal(tokens[0].note, "draws listeners closer");
  assert.equal(tokens[0].spoken, "I put the spoon down.");
  const colon = Cues.parse("[[slow|highlight the lesson:He said: wait.]]");
  assert.equal(colon[0].spoken, "He said: wait.", "splits on the first colon after the note");
  const gesture = Cues.parse(
    "[[gesture|spread both hands apart; show the huge size:an enormous Christmas tree]]"
  );
  assert.equal(gesture[0].action, "spread both hands apart");
  assert.equal(gesture[0].reason, "show the huge size");
  const face = Cues.tooltipModel("face", "wrinkle your nose; show disappointment");
  assert.equal(face.action, "wrinkle your nose");
  assert.equal(face.reason, "show disappointment");
  assert.equal(face.name, "Facial expression");
}

/* ---------- point ---------- */
{
  const tokens = Cues.parse("Wait. [[pause]] Then [[pause-long]] breathe [[breath]] now.");
  assert.deepEqual(
    tokens.filter((t) => t.type === "point").map((t) => t.cue),
    ["pause", "pause-long", "breath"]
  );
  const html = Cues.renderStoryHtml("Wait. [[pause]] Then [[pause-long]] breathe [[breath]] now.");
  assert.match(html, /cue-pause/);
  assert.match(html, /cue-pause-long/);
  assert.match(html, /cue-breath/);
  assert.match(html, />‖</);
  assert.match(html, />‖ ‖</);
  assert.match(html, />~</);
  assert.doesNotMatch(html, /\[\[/);
}

/* ---------- unknown ---------- */
{
  const tokens = Cues.parse("Say [[whisper:keep this]] and [[mystery]] aloud.");
  assert.equal(tokens.map((t) => t.text || t.cue).join(""), "Say keep this and mystery aloud.");
  assert.ok(tokens.every((t) => t.type === "text"));
  const html = Cues.renderStoryHtml("Say [[whisper:keep this]] and [[mystery]] aloud.");
  assert.equal(html, "<p>Say keep this and mystery aloud.</p>");
  assert.doesNotMatch(html, /\[\[/);
  assert.doesNotMatch(html, /cue-span|cue-point/);
}

/* ---------- escaping ---------- */
{
  const hostile = '[[slow|<img src=x onerror=alert(1)>:Hello <script>alert(1)</script> & "quotes"]]';
  const html = Cues.renderStoryHtml(hostile);
  assert.doesNotMatch(html, /<script>/);
  assert.doesNotMatch(html, /<img /);
  assert.match(html, /Hello &lt;script&gt;alert\(1\)&lt;\/script&gt; &amp; &quot;quotes&quot;/);
  assert.match(html, /data-note="&lt;img src=x onerror=alert\(1\)&gt;"/);
  const point = Cues.renderStoryHtml("[[pause]]");
  assert.match(point, /<button /);
  assert.doesNotMatch(Cues.legendHtml(["slow", "pause"]), /<script>/);
}

/* ---------- no-markup passthrough ---------- */
{
  const plain = "You sit down to write.\nA second line.\n\nThen another paragraph.";
  assert.equal(Cues.strip(plain), plain);
  assert.equal(Cues.hasMarkup(plain), false);
  assert.equal(Cues.renderStoryHtml(plain), oldParagraphs(plain));
  const angled = "Use 2 < 3 & 4 > 1.";
  assert.equal(Cues.renderStoryHtml(angled), oldParagraphs(angled));
}

/* ---------- strip-to-plain ---------- */
{
  assert.equal(Cues.strip("Keep [[slow:He guards two.]] going."), "Keep He guards two. going.");
  assert.equal(
    Cues.strip("[[soft|draws listeners closer:I put the spoon down.]]"),
    "I put the spoon down."
  );
  assert.equal(Cues.strip("Wait. [[pause]] Then go."), "Wait. Then go.");
  assert.equal(Cues.strip("A [[pause-long]] B [[breath]] C"), "A B C");
  assert.equal(Cues.strip("Say [[whisper:keep this]] now."), "Say keep this now.");
  assert.equal(
    Cues.strip("Start [[pause]]\n\nNext [[slow:line]]."),
    "Start\n\nNext line."
  );
  assert.deepEqual(Cues.cuesIn("[[fast:Go]] [[pause]] [[slow:Stop]] [[fast:Again]]"), [
    "pause",
    "slow",
    "fast",
  ]);
}

console.log("insights-delivery-cues: ok");
