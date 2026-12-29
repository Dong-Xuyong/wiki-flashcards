/**
 * Run: node tests/dong-ui-wave2.test.mjs
 * Verifies Wave 2 canonical dong-ui alignment across both root Study and insights/.
 */
import assert from "node:assert/strict";
import fs from "node:fs";

const read = (rel) => fs.readFileSync(new URL(rel, import.meta.url), "utf8");

const rootHtml = read("../index.html");
const insightsHtml = read("../insights/index.html");
const rootThemeCss = read("../dong-ui/theme.css");
const insightsThemeCss = read("../insights/dong-ui/theme.css");
const rootThemeJs = read("../dong-ui/theme.js");
const insightsThemeJs = read("../insights/dong-ui/theme.js");
const rootStyles = read("../styles.css");
const insightsStyles = read("../insights/styles.css");

// 1. Canonical dong-ui copies stay identical between root and insights/
assert.equal(rootThemeCss, insightsThemeCss, "root and insights dong-ui/theme.css match");
assert.equal(rootThemeJs, insightsThemeJs, "root and insights dong-ui/theme.js match");

// 2. Canonical palette, typography, and primitives in dong-ui/theme.css
for (const token of [
  "--bg-hex: #f6f4ef;",
  "--card-hex: #ffffff;",
  "--muted-hex: #ebeae5;",
  "--fg-hex: #0d0b08;",
  "--muted-fg-hex: #5c574f;",
  "--border-hex: #e2e0d9;",
  "--primary-hex: #2563eb;",
  "--bg-hex: #141414;",
  "--card-hex: #1f1f1f;",
  "--border-hex: #2b2b2b;",
  "--fg-hex: #efeeec;",
  "--muted-fg-hex: #b8b8b8;",
  "--primary-hex: #3b82f6;",
  ".dong-topbar",
  ".dong-topbar__back",
  ".dong-topbar__title",
  ".ui-card",
  ".ui-chip",
  ".ui-btn",
  ".ui-btn-ghost",
  "tabular-nums",
]) {
  assert.ok(rootThemeCss.includes(token), `dong-ui/theme.css includes ${token}`);
}

// 3. theme.js reads dong-ui-theme and listens to cross-tab storage events
assert.match(rootThemeJs, /var STORAGE_KEY = "dong-ui-theme";/);
assert.match(rootThemeJs, /addEventListener\("storage"/);
assert.match(rootThemeJs, /prefers-color-scheme: dark/);

// 4. Both apps use sticky .dong-topbar.nav-glass; the title returns to the Hub.
for (const [label, html, title] of [
  ["Study", rootHtml, "Study"],
  ["Wiki Insights", insightsHtml, "Wiki Insights"],
]) {
  assert.match(html, /family=Encode\+Sans:wght@400;500;600;700/, `${label} loads Encode Sans`);
  assert.match(html, /<header[^>]*id="topbar"[^>]*class="[^"]*dong-topbar[^"]*nav-glass/, `${label} uses .dong-topbar.nav-glass`);
  assert.doesNotMatch(html, /id="hub-link"/, `${label} has no separate Hub button`);
  assert.doesNotMatch(html, /&#8592; Hub/, `${label} has no ← Hub text`);
  assert.match(
    html,
    new RegExp(
      `<a[^>]*id="topbar-title"[^>]*class="dong-topbar__title"[^>]*href="https:\\/\\/dong-xuyong\\.github\\.io\\/"[^>]*aria-label="Back to apps hub"[^>]*>${title}<\\/a>`
    ),
    `${label} title links to the Hub`
  );
  assert.match(html, /id="back-btn"/, `${label} keeps the in-app Back button`);
  assert.doesNotMatch(html, /data-dong-theme-toggle/, `${label} has NO theme toggle attribute`);
  assert.doesNotMatch(html, /dong-theme-toggle/, `${label} has NO theme toggle class`);
  assert.match(html, /dong-ui\/theme\.js\?v=\d+/, `${label} cache-busts theme.js`);
  assert.match(html, /dong-ui\/theme\.css\?v=\d+/, `${label} cache-busts theme.css`);
}

// 5. Both app stylesheets use canonical warm-cream light and obsidian dark canvases
assert.match(rootStyles, /--bg:\s*#f6f4ef;/);
assert.match(rootStyles, /--bg:\s*#141414;/);
assert.match(insightsStyles, /--bg:\s*#f6f4ef;/);
assert.match(insightsStyles, /--bg:\s*#141414;/);

console.log("dong-ui wave 2 tests passed");
