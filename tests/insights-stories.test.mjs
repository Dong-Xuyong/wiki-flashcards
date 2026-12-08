/**
 * Wiki Stories: index/story loading, expand/play state, and audio Blob URLs.
 * Stubbed GitHub contents API with TEST-ONLY fixtures from tests/_fixtures/.
 * Never touches Dong-Xuyong/progress-sync.
 * Run: node tests/insights-stories.test.mjs
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const WikiStories = require("../insights/stories.js");

const fixture = (name) =>
  fs.readFileSync(new URL(`./_fixtures/wiki-stories/${name}`, import.meta.url), "utf8");
const FIXTURE_INDEX = fixture("index.json");
const FIXTURE_NEWEST = fixture("fixture-newest-insight.json");
const FIXTURE_OLDER = fixture("fixture-older-insight.json");
const TOKEN = "github_pat_TEST_ONLY_not_a_real_token";
const API = "https://api.github.com/repos/Dong-Xuyong/progress-sync/contents/";

/* ---------- normalizeIndex ---------- */
{
  const entries = WikiStories.normalizeIndex(JSON.parse(FIXTURE_INDEX));
  assert.deepEqual(
    entries.map((e) => [e.slug, e.lessons]),
    [
      ["fixture-newest-insight", 3],
      ["fixture-older-insight", 2],
    ],
    "newest first, unique by slug, the newer duplicate wins"
  );
  assert.equal(entries[0].audioBytes, 744000);
  assert.equal(entries[0].videoId, "FIXTURE0001");
  assert.deepEqual(WikiStories.normalizeIndex(null), []);
  assert.deepEqual(WikiStories.normalizeIndex({ slug: "x" }), []);
  assert.deepEqual(
    WikiStories.normalizeIndex([null, 3, { slug: "../etc" }, { slug: "" }, { slug: "ok", lessons: "2" }]).map(
      (e) => [e.slug, e.lessons]
    ),
    [["ok", 2]],
    "drops invalid and path-like slugs"
  );
}

/* ---------- normalizeStory ---------- */
{
  const story = WikiStories.normalizeStory(JSON.parse(FIXTURE_NEWEST), "fixture-newest-insight");
  assert.equal(story.videoTitle, "Fixture: How small daily reps beat big plans");
  assert.equal(story.channel, "Fixture Channel");
  assert.deepEqual(story.lessons.map((l) => l.n), [1, 2, 3], "sorted by n, duplicate n dropped");
  assert.equal(story.lessons[0].title, "Reps beat plans");
  assert.equal(story.lessons[0].takeaway, "I protect the streak first and grow the size later.");
  assert.equal(story.lessons[0].phraseToSteal, "Small enough to start, steady enough to stack.");
  assert.equal(story.lessons[1].phraseToSteal, "", "phraseToSteal is optional");
  assert.equal(story.lessons[0].audio, "wiki-stories-audio/fixture-newest-insight/1.mp3");
  assert.equal(story.lessons[0].durationSec, 62.4);

  const older = WikiStories.normalizeStory(JSON.parse(FIXTURE_OLDER), "fixture-older-insight");
  assert.equal(older.lessons[1].takeaway, "", "takeaway is optional (not in the contract)");
  assert.equal(
    older.lessons[1].audio,
    "wiki-stories-audio/fixture-older-insight/2.mp3",
    "missing audio path falls back to the contract layout"
  );
  const hostile = WikiStories.normalizeStory(
    { lessons: [{ n: 1, title: "x", audio: "wiki-stories-audio/../secrets.json" }] },
    "s"
  );
  assert.equal(hostile.lessons[0].audio, "wiki-stories-audio/s/1.mp3");
  assert.equal(WikiStories.normalizeStory(null, "s"), null);
  assert.equal(WikiStories.normalizeStory([], "s"), null);
  assert.equal(WikiStories.normalizeStory({ lessons: [] }, "s"), null);
  assert.equal(WikiStories.normalizeStory({ lessons: [{ n: 0 }, { n: "x" }] }, "s"), null);
  assert.equal(WikiStories.normalizeStory({ lessons: [{ n: 4 }] }, "s").lessons[0].title, "Lesson 4");
}

/* ---------- GhSync.readRaw / readBlob through a stubbed fetch ---------- */
const memory = new Map();
const localStorage = {
  getItem: (key) => (memory.has(key) ? memory.get(key) : null),
  setItem: (key, value) => memory.set(key, String(value)),
  removeItem: (key) => memory.delete(key),
};
const calls = [];
let routes = {};
const logged = [];
const spyConsole = {
  log: (...a) => logged.push(a.join(" ")),
  warn: (...a) => logged.push(a.join(" ")),
  error: (...a) => logged.push(a.join(" ")),
  info: (...a) => logged.push(a.join(" ")),
};
const context = vm.createContext({
  localStorage,
  console: spyConsole,
  JSON,
  Object,
  Array,
  Error,
  Promise,
  String,
  encodeURIComponent,
  decodeURIComponent,
  unescape,
  escape,
  btoa: (v) => Buffer.from(v, "binary").toString("base64"),
  atob: (v) => Buffer.from(v, "base64").toString("binary"),
  fetch: async (url, opts = {}) => {
    calls.push({ url, opts });
    const path = url.startsWith(API) ? url.slice(API.length) : url;
    const route = routes[path];
    if (typeof route === "function") return route(url, opts);
    if (route == null) return new Response("Not Found", { status: 404 });
    return new Response(route, { status: 200 });
  },
  prompt: () => {
    throw new Error("read paths must never prompt");
  },
  confirm: () => {
    throw new Error("read paths must never confirm");
  },
});
context.window = context;
vm.runInContext(
  fs.readFileSync(new URL("../insights/dong-ui/gh-sync.js", import.meta.url), "utf8"),
  context
);
const gh = context.GhSync;

function setToken() {
  localStorage.setItem("dong-gh-sync", JSON.stringify({ token: TOKEN, repo: "Dong-Xuyong/progress-sync" }));
}

function assertRawGet(call, path) {
  assert.equal(call.url, API + path);
  assert.equal(call.opts.method, "GET");
  assert.equal(call.opts.headers.Authorization, `Bearer ${TOKEN}`);
  assert.equal(call.opts.headers.Accept, "application/vnd.github.raw");
  assert.ok(!call.url.includes(TOKEN), "token never goes in the URL");
}

/* No token: nothing is fetched, nothing prompts. */
{
  memory.clear();
  calls.length = 0;
  const store = WikiStories.createStore({ gh });
  assert.equal(gh.hasToken(), false);
  assert.deepEqual(await store.loadIndex(), { status: "no-token", entries: [] });
  assert.equal(await store.loadStory("fixture-newest-insight"), null);
  assert.equal(await gh.readRaw("wiki-stories/index.json"), null);
  assert.equal(calls.length, 0);
}

/* Index and story loading. */
{
  setToken();
  calls.length = 0;
  routes = {
    "wiki-stories/index.json": FIXTURE_INDEX,
    "wiki-stories/fixture-newest-insight.json": FIXTURE_NEWEST,
  };
  const store = WikiStories.createStore({ gh });
  const index = await store.loadIndex();
  assert.equal(index.status, "ok");
  assert.deepEqual(index.entries.map((e) => e.slug), ["fixture-newest-insight", "fixture-older-insight"]);
  assert.equal(calls.length, 1);
  assertRawGet(calls[0], "wiki-stories/index.json");
  assert.equal(calls[0].opts.cache, "no-store", "JSON is always fresh");
  await store.loadIndex();
  assert.equal(calls.length, 1, "index is memoized");
  await store.loadIndex({ refresh: true });
  assert.equal(calls.length, 2, "refresh refetches");

  const story = await store.loadStory("fixture-newest-insight");
  assert.equal(story.lessons.length, 3);
  assertRawGet(calls[2], "wiki-stories/fixture-newest-insight.json");
  assert.equal(await store.loadStory("fixture-newest-insight"), story, "story is memoized");
  assert.equal(calls.length, 3);

  assert.equal(await store.loadStory("fixture-older-insight"), null, "404 story is null");
  assert.equal(await store.loadStory("../CONTRACT"), null, "invalid slug never fetches");
  assert.equal(calls.length, 4);
}

/* Empty and missing wiki-stories/ give the empty state; errors are retryable. */
{
  for (const body of [null, "", "[]", "{}"]) {
    routes = { "wiki-stories/index.json": body };
    const res = await WikiStories.createStore({ gh }).loadIndex();
    assert.deepEqual(res, { status: "empty", entries: [] }, `body ${JSON.stringify(body)} is empty`);
  }
  routes = { "wiki-stories/index.json": () => new Response("boom", { status: 500 }) };
  const store = WikiStories.createStore({ gh });
  const failed = await store.loadIndex();
  assert.equal(failed.status, "error");
  assert.match(failed.error, /GitHub error 500/);
  routes = { "wiki-stories/index.json": FIXTURE_INDEX };
  assert.equal((await store.loadIndex()).status, "ok", "an error is not memoized");

  routes = { "wiki-stories/index.json": "{not json" };
  assert.equal((await WikiStories.createStore({ gh }).loadIndex()).status, "error");
}

/* 401 drops the stored token like the rest of gh-sync. */
{
  routes = { "wiki-stories/index.json": () => new Response("", { status: 401 }) };
  const res = await WikiStories.createStore({ gh }).loadIndex();
  assert.equal(res.status, "error");
  assert.equal(localStorage.getItem("dong-gh-sync"), null);
  setToken();
}

/* ---------- audio: lazy Blob URL, Cache API, missing files ---------- */
function fakeCaches() {
  const stores = new Map();
  return {
    stores,
    async open(name) {
      if (!stores.has(name)) stores.set(name, new Map());
      const map = stores.get(name);
      return {
        async match(key) {
          const hit = map.get(String(key));
          return hit ? new Response(hit, { headers: { "Content-Type": hit.type } }) : undefined;
        },
        async put(key, res) {
          map.set(String(key), await res.blob());
        },
        async delete(key, opts = {}) {
          for (const k of [...map.keys()]) {
            if (opts.ignoreSearch ? k.split("?")[0] === String(key).split("?")[0] : k === String(key)) map.delete(k);
          }
          return true;
        },
      };
    },
  };
}

{
  const mp3Bytes = new Uint8Array([0x49, 0x44, 0x33, 3, 0, 0, 0, 0, 0, 1, 0xff, 0xfb]);
  const story = WikiStories.normalizeStory(JSON.parse(FIXTURE_NEWEST), "fixture-newest-insight");
  const lesson = story.lessons[0];
  routes = {
    [lesson.audio]: (url, opts) => {
      assert.equal(opts.headers.Accept, "application/vnd.github.raw");
      return new Response(mp3Bytes, { status: 200, headers: { "Content-Type": "application/octet-stream" } });
    },
  };
  const made = [];
  const createObjectURL = (blob) => {
    made.push(blob);
    return `blob:test/${made.length}`;
  };
  const caches = fakeCaches();
  calls.length = 0;
  const store = WikiStories.createStore({ gh, caches, createObjectURL });

  assert.equal(calls.length, 0, "nothing is fetched before the first play");
  const [a, b] = await Promise.all([store.audioUrl(lesson), store.audioUrl(lesson)]);
  assert.equal(a, "blob:test/1");
  assert.equal(b, a, "concurrent plays share one fetch");
  assert.equal(calls.length, 1);
  assertRawGet(calls[0], "wiki-stories-audio/fixture-newest-insight/1.mp3");
  assert.equal(made.length, 1);
  assert.ok(made[0] instanceof Blob);
  assert.equal(made[0].type, "audio/mpeg", "Blob is re-typed as audio/mpeg");
  assert.deepEqual(new Uint8Array(await made[0].arrayBuffer()), mp3Bytes);
  assert.equal(await store.audioUrl(lesson), a, "URL is memoized per lesson");

  await new Promise((r) => setTimeout(r, 0));
  const cached = caches.stores.get(WikiStories.AUDIO_CACHE);
  assert.equal(cached.size, 1, "MP3 is written to the Cache API");
  const [cacheKey] = cached.keys();
  assert.ok(cacheKey.includes(lesson.audio) && cacheKey.includes(`b=${lesson.bytes}`));
  assert.ok(!cacheKey.includes(TOKEN), "cache key carries no token");

  calls.length = 0;
  const fresh = WikiStories.createStore({ gh, caches, createObjectURL });
  assert.equal(await fresh.audioUrl(lesson), "blob:test/2");
  assert.equal(calls.length, 0, "a new session plays from the cache without fetching");

  const regenerated = { ...lesson, bytes: lesson.bytes + 1 };
  await WikiStories.createStore({ gh, caches, createObjectURL }).audioUrl(regenerated);
  assert.equal(calls.length, 1, "a changed byte size refetches");
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(cached.size, 1, "the stale cache entry for that path is replaced");

  calls.length = 0;
  const missing = story.lessons[1];
  routes = {};
  const noCache = WikiStories.createStore({ gh, caches: null, createObjectURL });
  assert.equal(await noCache.audioUrl(missing), null, "404 audio resolves null");
  assert.equal(await noCache.audioUrl(missing), null);
  assert.equal(calls.length, 2, "a missing file is retried on the next play");
  routes = { [missing.audio]: () => new Response(new Uint8Array(0), { status: 200 }) };
  assert.equal(await noCache.audioUrl(missing), null, "an empty file counts as missing");
  routes = { [missing.audio]: () => new Response("", { status: 503 }) };
  await assert.rejects(noCache.audioUrl(missing), /GitHub error 503/);
  assert.equal(await WikiStories.createStore({ gh, createObjectURL }).audioUrl(null), null);
}

assert.ok(!logged.some((line) => line.includes(TOKEN)), "token is never logged");

/* ---------- expand / play state ---------- */
{
  const { reduce, initialState, nextKey, storyKey } = WikiStories;
  const k1 = storyKey("s", 1);
  const k2 = storyKey("s", 2);
  const k3 = storyKey("s", 3);
  const order = [k1, k2, k3];
  let s = initialState();
  assert.deepEqual(s, { open: {}, current: null, status: "idle", time: 0, duration: 0, failed: {} });

  s = reduce(s, { type: "toggle", key: k1 });
  assert.equal(s.open[k1], true);
  s = reduce(s, { type: "toggle", key: k2 });
  assert.deepEqual(Object.keys(s.open).sort(), [k1, k2].sort(), "several rows can be open");
  s = reduce(s, { type: "toggle", key: k1 });
  assert.equal(s.open[k1], undefined);
  assert.equal(s.current, null, "expanding never plays");

  const before = s;
  s = reduce(s, { type: "press", key: k1, duration: 62.4 });
  assert.notEqual(s, before, "reducer is pure");
  assert.equal(before.current, null);
  assert.deepEqual([s.current, s.status, s.duration], [k1, "loading", 62.4]);
  s = reduce(s, { type: "playing", key: k1, duration: 63 });
  assert.deepEqual([s.status, s.duration], ["playing", 63]);
  s = reduce(s, { type: "progress", key: k1, time: 12.5, duration: 63 });
  assert.equal(s.time, 12.5);
  assert.equal(reduce(s, { type: "progress", key: k2, time: 50 }), s, "other rows cannot move the bar");

  s = reduce(s, { type: "press", key: k1 });
  assert.equal(s.status, "paused");
  s = reduce(s, { type: "press", key: k1 });
  assert.equal(s.status, "resuming");
  assert.equal(s.time, 12.5, "resume keeps the position");
  s = reduce(s, { type: "playing", key: k1 });
  assert.equal(s.status, "playing");

  s = reduce(s, { type: "press", key: k2 });
  assert.deepEqual([s.current, s.status, s.time], [k2, "loading", 0], "playing one lesson stops the other");
  assert.equal(reduce(s, { type: "playing", key: k1 }), s, "late events from the old lesson are ignored");
  s = reduce(s, { type: "press", key: k2 });
  assert.equal(s.status, "paused", "pressing while loading cancels the play");
  s = reduce(s, { type: "press", key: k2 });
  assert.equal(s.status, "resuming");
  s = reduce(s, { type: "playing", key: k2 });

  s = reduce(s, { type: "ended", key: k2, order, autoplay: true });
  assert.deepEqual([s.current, s.status], [k3, "loading"], "autoplay moves to the next lesson");
  s = reduce(s, { type: "playing", key: k3 });
  s = reduce(s, { type: "ended", key: k3, order, autoplay: true });
  assert.deepEqual([s.current, s.status], [null, "idle"], "the last lesson ends the run");

  s = reduce(s, { type: "press", key: k1 });
  s = reduce(s, { type: "ended", key: k1, order, autoplay: false });
  assert.deepEqual([s.current, s.status], [null, "idle"], "autoplay off stops after one lesson");

  s = reduce(s, { type: "press", key: k2 });
  s = reduce(s, { type: "fail", key: k2, reason: "missing" });
  assert.deepEqual([s.current, s.status, s.failed[k2]], [null, "idle", "missing"]);
  s = reduce(s, { type: "press", key: k1 });
  s = reduce(s, { type: "ended", key: k1, order, autoplay: true });
  assert.equal(s.current, k3, "autoplay skips lessons whose audio is missing");
  s = reduce(s, { type: "press", key: k2 });
  assert.equal(s.failed[k2], undefined, "pressing a missing lesson retries it");
  assert.equal(s.current, k2);
  s = reduce(s, { type: "fail", key: k1, reason: "error" });
  assert.equal(s.current, k2, "a failure elsewhere keeps the current lesson");
  s = reduce(s, { type: "stop" });
  assert.deepEqual([s.current, s.status], [null, "idle"]);
  assert.equal(reduce(s, { type: "paused", key: k2 }), s);
  assert.equal(reduce(s, { type: "nope" }), s);

  assert.equal(nextKey(order, k1, {}), k2);
  assert.equal(nextKey(order, k1, { [k2]: "missing" }), k3);
  assert.equal(nextKey(order, k3, {}), null);
  assert.equal(nextKey(order, "unknown", {}), null);
  assert.equal(nextKey(null, k1), null);
}

/* ---------- formatting ---------- */
assert.equal(WikiStories.formatTime(0), "0:00");
assert.equal(WikiStories.formatTime(62.4), "1:02");
assert.equal(WikiStories.formatTime(605), "10:05");
assert.equal(WikiStories.formatTime(NaN), "0:00");
assert.equal(WikiStories.formatTime(-3), "0:00");

/* ---------- wiring: app loads stories.js, fixtures stay out of the app ---------- */
{
  const html = fs.readFileSync(new URL("../insights/index.html", import.meta.url), "utf8");
  const app = fs.readFileSync(new URL("../insights/app.js", import.meta.url), "utf8");
  const order = ["dong-ui/gh-sync.js", "stories.js", "app.js"].map((s) => html.indexOf(`src="${s}`));
  assert.ok(order.every((i) => i > 0) && order[0] < order[1] && order[1] < order[2], "script order");
  assert.match(html, /data-tab="stories"/);
  assert.match(app, /Stories appear here for new insights/);
  assert.match(app, /stories: "#\/stories"/);
  for (const file of fs.readdirSync(new URL("../insights/", import.meta.url))) {
    if (!/\.(js|html|css)$/.test(file)) continue;
    const src = fs.readFileSync(new URL(`../insights/${file}`, import.meta.url), "utf8");
    assert.ok(!/_fixtures|fixture-newest|TEST-ONLY/.test(src), `${file} has no test fixtures`);
  }
}

console.log("insights stories ok");
