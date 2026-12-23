/**
 * Run: node tests/study-review.test.mjs
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

function load(file, name) {
  const context = vm.createContext({ console });
  context.window = context;
  context.globalThis = context;
  vm.runInContext(fs.readFileSync(new URL(file, import.meta.url), "utf8"), context);
  return context[name];
}

const StudyGestures = load("../study-gestures.js", "StudyGestures");
const StudyFilter = load("../study-filter.js", "StudyFilter");

function act(extra) {
  return StudyGestures.gestureAction(Object.assign({ phase: "commit", dt: 400 }, extra));
}

assert.equal(act({ dx: 2, dy: 3, flipped: false }), "tap");
assert.equal(act({ dx: 2, dy: 1, flipped: true }), "none");
assert.equal(act({ dx: 4, dy: 90, flipped: false, canScroll: false }), "reveal");
assert.equal(act({ dx: 0, dy: 90, flipped: false, canScroll: true }), "scroll");
assert.equal(act({ dx: -90, dy: 4, flipped: true }), "again");
assert.equal(act({ dx: 90, dy: 0, flipped: true }), "good");
assert.equal(act({ dx: 4, dy: -90, flipped: true, canScroll: false }), "easy");
assert.equal(act({ dx: 0, dy: 90, flipped: true, canScroll: false }), "hard");
assert.equal(act({ dx: 0, dy: -90, flipped: true, canScroll: true }), "scroll", "up still scrolls a long answer");
assert.equal(act({ dx: 0, dy: 90, flipped: true, canScroll: true }), "scroll", "down scrolls until the top");
assert.equal(act({ dx: -90, dy: 10, flipped: true, canScroll: true }), "again", "sideways grades even mid-scroll");
assert.equal(act({ dx: -80, dy: 0, flipped: false }), "snap", "sideways does not reveal");
assert.equal(act({ dx: -30, dy: 0, flipped: true, dt: 400 }), "snap");
assert.equal(act({ dx: 40, dy: 0, flipped: true, dt: 40 }), "good", "a short flick still grades");
assert.equal(StudyGestures.gradeFor("again"), 0);
assert.equal(StudyGestures.gradeFor("hard"), 1);
assert.equal(StudyGestures.gradeFor("good"), 2);
assert.equal(StudyGestures.gradeFor("easy"), 3);
assert.equal(StudyGestures.gradeFor("reveal"), null);
assert.equal(StudyGestures.labelFor("hard"), "Hard");
assert.equal(StudyGestures.dragTransform(42, -10, true), "");
assert.equal(StudyGestures.flyTransform("again", true), "");
assert.match(StudyGestures.dragTransform(42, -8, false), /rotate\(/);
assert.match(StudyGestures.flyTransform("good", false), /translate3d/);
assert.equal(StudyGestures.canScroll("down", 0, 800, 400), false);
assert.equal(StudyGestures.canScroll("up", 0, 800, 400), true);
assert.equal(StudyGestures.canScroll("down", 120, 800, 400), true);
assert.equal(StudyGestures.canScroll("up", 400, 800, 400), false);

const known = ["architecture", "agents", "mind"];
const ids = (value) => Array.from(StudyFilter.resolveStudyCategories(value, known));
assert.deepEqual(ids(null), []);
assert.deepEqual(ids([]), []);
assert.deepEqual(ids(["mind"]), ["mind"]);
assert.deepEqual(ids(["mind", "agents", "mind"]), ["mind", "agents"]);
assert.deepEqual(ids(["mind", "retired"]), [], "a missing category falls back to All");
assert.deepEqual(ids(known), [], "every category is All");

const concepts = [
  { slug: "a", section: "architecture" },
  { slug: "b", section: "agents" },
  { slug: "c", section: "mind" },
];
const slugs = (selected) => Array.from(StudyFilter.filterByCategories(concepts, selected), (c) => c.slug);
assert.deepEqual(slugs([]), ["a", "b", "c"]);
assert.deepEqual(slugs(["agents", "mind"]), ["b", "c"]);

const app = fs.readFileSync(new URL("../app.js", import.meta.url), "utf8");
assert.match(app, /StudyFilter\.filterByCategories/);
assert.match(app, /StudyFilter\.resolveStudyCategories/);
assert.match(app, /StudyGestures\.gestureAction/);
assert.match(app, /wiki-flashcards-study-cats/);
assert.match(app, /wiki-flashcards-swipe-hint/);
assert.match(app, /applySessionGrade\(StudyGestures\.gradeFor\(action\)\)/);
assert.match(app, /class="answer-swipe-hint"/);
assert.match(app, /answer-swipe-hint[\s\S]{0,500}class="a-text"/);
assert.match(app, /Swipe right = Good/);
assert.match(app, /Swipe left = Again/);
assert.match(app, /id="mark-known-btn"/);
assert.match(app, /Mark as known/);
assert.doesNotMatch(app, /grade-btn/);
assert.doesNotMatch(app, /aria-label="Good,/);
assert.match(app, /applySessionGrade\(2\)/);
assert.doesNotMatch(app, /applySessionGrade\(n - 1\)/);
assert.equal(StudyGestures.gestureAction({ dx: 90, dy: 0, flipped: true, phase: "commit", dt: 400 }), "good");
assert.equal(StudyGestures.gestureAction({ dx: -90, dy: 4, flipped: true, phase: "commit", dt: 400 }), "again");

const indexHtml = fs.readFileSync(new URL("../index.html", import.meta.url), "utf8");
const insightsHtml = fs.readFileSync(new URL("../insights/index.html", import.meta.url), "utf8");
assert.match(indexHtml, /aria-label="Back to apps hub"/);
assert.match(indexHtml, />Study</);
assert.doesNotMatch(indexHtml, /dong-home-link/);
assert.match(insightsHtml, /aria-label="Back to apps hub"/);
assert.match(insightsHtml, />Wiki Insights</);
assert.doesNotMatch(insightsHtml, /dong-home-link/);
assert.match(app, /setChrome\("Study"/);
assert.match(app, /setChrome\("Library"/);
assert.match(app, /setChrome\("Progress"/);
assert.match(app, /setChrome\("Concept"/);
assert.match(app, /setChrome\("Video"/);
assert.match(app, /noteDailyAnswer\(slug/);

console.log("study review tests passed");
