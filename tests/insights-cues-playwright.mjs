/**
 * Playwright check for delivery-cue rendering on Wiki Insights.
 * Uses the generic fixture tests/_fixtures/wiki-stories/fixture-cues-demo.json.
 * Run after serving the parent of this repo as /wiki-flashcards/.
 *
 *   node tests/insights-cues-playwright.mjs
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
const playwright = await import(process.env.PLAYWRIGHT_MODULE || "playwright");
const { chromium } = playwright.chromium ? playwright : playwright.default;

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FIXTURE = fs.readFileSync(path.join(ROOT, "tests/_fixtures/wiki-stories/fixture-cues-demo.json"), "utf8");
const INDEX = fs.readFileSync(path.join(ROOT, "tests/_fixtures/wiki-stories/cues-index.json"), "utf8");
const ARTIFACTS = process.env.CUES_ARTIFACTS || "/opt/cursor/artifacts";
const TOKEN = "github_pat_TEST_ONLY_not_a_real_token";

const CATALOG = {
  generated: true,
  videoCount: 1,
  insightsCount: 0,
  conceptCount: 0,
  sections: [{ id: "other", title: "Other", color: "#77b7ff" }],
  sectionCounts: { other: 1 },
  videos: [
    {
      slug: "fixture-cues-demo",
      title: "Fixture: Delivery cues demo",
      video_id: "FIXTURECUES1",
      platform: "youtube",
      url: "https://youtu.be/FIXTURECUES1",
      duration_min: 4,
      creator: "fixture-channel",
      updated: "2026-12-20",
      created: "2026-12-20",
      section: "other",
      tags: ["fixture"],
      keywords: ["delivery cues"],
    },
  ],
};

function contentType(file) {
  if (file.endsWith(".html")) return "text/html; charset=utf-8";
  if (file.endsWith(".js")) return "text/javascript; charset=utf-8";
  if (file.endsWith(".css")) return "text/css; charset=utf-8";
  if (file.endsWith(".json")) return "application/json; charset=utf-8";
  if (file.endsWith(".svg")) return "image/svg+xml";
  return "application/octet-stream";
}

function startServer() {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    if (url.pathname === "/wiki-insights/data/catalog.json") {
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify(CATALOG));
      return;
    }
    if (url.pathname.startsWith("/wiki-insights/")) {
      res.writeHead(404);
      res.end("missing");
      return;
    }
    let rel = url.pathname;
    if (rel === "/wiki-flashcards" || rel === "/wiki-flashcards/") rel = "/wiki-flashcards/index.html";
    if (rel === "/wiki-flashcards/insights" || rel === "/wiki-flashcards/insights/") {
      rel = "/wiki-flashcards/insights/index.html";
    }
    if (!rel.startsWith("/wiki-flashcards/")) {
      res.writeHead(404);
      res.end("not found");
      return;
    }
    const file = path.join(ROOT, rel.slice("/wiki-flashcards/".length));
    if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404);
      res.end("not found");
      return;
    }
    res.writeHead(200, { "Content-Type": contentType(file) });
    res.end(fs.readFileSync(file));
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve(server));
  });
}

async function mockGithub(page) {
  await page.route("https://api.github.com/**", async (route) => {
    const url = route.request().url();
    if (url.includes("/contents/wiki-stories/index.json")) {
      await route.fulfill({ status: 200, contentType: "application/json", body: INDEX });
      return;
    }
    if (url.includes("/contents/wiki-stories/fixture-cues-demo.json")) {
      await route.fulfill({ status: 200, contentType: "application/json", body: FIXTURE });
      return;
    }
    await route.fulfill({ status: 404, body: "missing" });
  });
}

async function openStories(page, origin, theme) {
  await page.addInitScript(
    ({ theme, token }) => {
      localStorage.setItem("dong-ui-theme", theme);
      localStorage.setItem("dong-gh-sync", JSON.stringify({ token, repo: "Dong-Xuyong/progress-sync" }));
      localStorage.setItem("wiki-insights-delivery-cues-v1", "1");
    },
    { theme, token: TOKEN }
  );
  await mockGithub(page);
  const errors = [];
  page.on("pageerror", (err) => errors.push(String(err)));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });
  await page.goto(`${origin}/wiki-flashcards/insights/#/stories`, { waitUntil: "networkidle" });
  await page.waitForSelector(".story-row");
  return errors;
}

async function assertNoRawMarkup(page) {
  const text = await page.locator("body").innerText();
  assert.equal(text.includes("[["), false, "raw [[ must not be visible");
  assert.equal(text.includes("]]"), false, "raw ]] must not be visible");
}

async function assertNoOverflow(page) {
  const overflow = await page.evaluate(() => {
    const doc = document.documentElement;
    return {
      scrollWidth: doc.scrollWidth,
      clientWidth: doc.clientWidth,
      bodyScroll: document.body.scrollWidth,
    };
  });
  assert.ok(
    overflow.scrollWidth <= overflow.clientWidth + 1,
    `horizontal overflow: ${overflow.scrollWidth} > ${overflow.clientWidth}`
  );
}

async function runTheme(browser, origin, theme) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    colorScheme: theme,
  });
  const page = await context.newPage();
  const errors = await openStories(page, origin, theme);

  assert.equal(await page.locator("#hub-link").count(), 0, "no separate Hub button");
  assert.equal((await page.locator("#topbar").innerText()).includes("Hub"), false, "topbar has no Hub label");
  const title = page.locator("#topbar-title");
  assert.equal(await title.evaluate((el) => el.tagName), "A");
  assert.equal(await title.getAttribute("href"), "https://dong-xuyong.github.io/");
  assert.equal(await title.getAttribute("aria-label"), "Back to apps hub");
  const titleBox = await title.boundingBox();
  assert.ok(titleBox && titleBox.height >= 44, `title tap target ${titleBox && titleBox.height}`);
  await page.locator('[data-tab="home"]').click();
  await page.waitForSelector("#tabbar .nav-tab.active[data-tab='home']");
  await page.locator('[data-tab="stories"]').click();
  await page.waitForSelector(".story-row");
  fs.mkdirSync(ARTIFACTS, { recursive: true });
  await page.locator("#topbar").screenshot({
    path: path.join(ARTIFACTS, `insights_topbar_${theme}.png`),
  });

  await page.locator(".story-toggle").click();
  await page.waitForSelector(".story-row.is-open .cue-span");
  await page.waitForTimeout(350);
  await assertNoRawMarkup(page);
  await assertNoOverflow(page);

  const cueCount = await page.locator(".cue-span, .cue-point").count();
  assert.ok(cueCount >= 12, `expected every cue type, got ${cueCount} markers`);

  const slow = page.locator(".cue-span.cue-slow");
  await slow.scrollIntoViewIfNeeded();
  await slow.click();
  const tip = page.locator("#cue-tooltip");
  await tip.waitFor({ state: "visible" });
  const tipText = await tip.innerText();
  assert.match(tipText, /Slow down/);
  assert.match(tipText, /Slow down to highlight an important point/);
  assert.match(tipText, /highlight the central lesson/);

  const gesture = page.locator(".cue-span.cue-gesture");
  await gesture.scrollIntoViewIfNeeded();
  await gesture.click();
  await tip.waitFor({ state: "visible" });
  const gestureText = await tip.innerText();
  assert.match(gestureText, /Gesture/);
  assert.match(gestureText, /Action: spread both hands apart/);
  assert.match(gestureText, /Reason: show the scale of the plan/);

  const legend = page.locator(".cue-legend");
  await legend.locator("summary").click();
  await page.waitForSelector(".cue-legend[open]");
  const legendText = await legend.innerText();
  for (const name of [
    "Pause",
    "Long pause",
    "Breath",
    "Slow down",
    "Speed up",
    "Louder",
    "Softer",
    "Raise pitch",
    "Drop pitch",
    "Stress a word",
    "Gesture",
    "Facial expression",
  ]) {
    assert.match(legendText, new RegExp(name));
  }

  fs.mkdirSync(ARTIFACTS, { recursive: true });
  await page.locator(".cue-legend").scrollIntoViewIfNeeded();
  await page.screenshot({
    path: path.join(ARTIFACTS, `insights_cues_${theme}_legend.png`),
  });
  await page.locator(".story-text").scrollIntoViewIfNeeded();
  await page.screenshot({
    path: path.join(ARTIFACTS, `insights_cues_${theme}_story.png`),
  });
  await slow.scrollIntoViewIfNeeded();
  await slow.click();
  await tip.waitFor({ state: "visible" });
  await page.screenshot({
    path: path.join(ARTIFACTS, `insights_cues_${theme}_tooltip.png`),
  });

  await page.locator("[data-cues-toggle]").uncheck();
  await page.waitForSelector(".cue-span", { state: "detached" });
  await assertNoRawMarkup(page);
  const hidden = await page.locator(".story-text").innerText();
  assert.match(hidden, /Say the point once, then let it land/);
  assert.equal(await page.evaluate(() => localStorage.getItem("wiki-insights-delivery-cues-v1")), "0");

  await page.locator("[data-cues-toggle]").check();
  await page.waitForSelector(".cue-span.cue-slow");
  await assertNoRawMarkup(page);
  await assertNoOverflow(page);

  const filtered = errors.filter(
    (msg) => !/favicon|Failed to load resource|net::ERR|404/.test(msg)
  );
  assert.deepEqual(filtered, [], `page errors: ${filtered.join(" | ")}`);
  await page.goto(`${origin}/wiki-flashcards/insights/#/v/fixture-cues-demo`, { waitUntil: "networkidle" });
  await page.waitForSelector("#back-btn:not(.hidden)");
  assert.equal(await page.locator("#hub-link").count(), 0);
  await page.locator("#back-btn").click();
  await page.waitForSelector("#tabbar");
  assert.equal(await page.locator("#back-btn").evaluate((el) => el.classList.contains("hidden")), true);

  await page.goto(`${origin}/wiki-flashcards/`, { waitUntil: "networkidle" });
  assert.equal(await page.locator("#hub-link").count(), 0, "Study has no separate Hub button");
  assert.equal(await page.locator("#topbar-title").getAttribute("href"), "https://dong-xuyong.github.io/");
  await page.locator('#tabbar [data-tab="library"]').click();
  await page.waitForSelector('#tabbar [data-tab="library"].active, #tabbar [data-tab="library"][aria-current="page"]');

  await context.close();
}

const server = await startServer();
const { port } = server.address();
const origin = `http://127.0.0.1:${port}`;
const browser = await chromium.launch({
  channel: "chrome",
  headless: true,
  args: ["--no-sandbox", "--disable-dev-shm-usage"],
});
try {
  await runTheme(browser, origin, "light");
  await runTheme(browser, origin, "dark");
  console.log("insights-cues-playwright: ok");
} finally {
  await browser.close();
  server.close();
}
