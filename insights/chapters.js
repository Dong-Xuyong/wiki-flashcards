/* Topic chapters for a video page (Study · Insights).
 * Data: /wiki-insights/data/chapters/index.json  -> { "<video_id>": "youtube" | "generated", ... }
 *       /wiki-insights/data/chapters/<video_id>.json -> { video_id, chapters_source, chapters: [{ start_seconds, title }] }
 * Pure helpers are exported for tests (node require); the browser gets window.InsightsChapters.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.InsightsChapters = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  function clock(seconds) {
    const s = Math.max(0, Math.floor(Number(seconds) || 0));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = s % 60;
    if (h) return h + ":" + String(m).padStart(2, "0") + ":" + String(sec).padStart(2, "0");
    return m + ":" + String(sec).padStart(2, "0");
  }

  /** Keep valid rows, sort by start, drop duplicate starts. */
  function normalize(data) {
    const list = Array.isArray(data) ? data : data && Array.isArray(data.chapters) ? data.chapters : [];
    const out = [];
    const seen = new Set();
    for (const c of list) {
      const start = Math.floor(Number(c && c.start_seconds));
      const title = String((c && c.title) || "").trim();
      if (!Number.isFinite(start) || start < 0 || !title || seen.has(start)) continue;
      seen.add(start);
      out.push({ start_seconds: start, title });
    }
    out.sort((a, b) => a.start_seconds - b.start_seconds);
    return out;
  }

  /** Index of the chapter playing at time t (seconds), or -1 before the first one. */
  function currentIndex(chapters, t) {
    let idx = -1;
    for (let i = 0; i < chapters.length; i++) {
      if (chapters[i].start_seconds <= t + 0.5) idx = i;
      else break;
    }
    return idx;
  }

  function watchUrl(platform, videoId, seconds) {
    const s = Math.max(0, Math.floor(seconds));
    if (platform === "bilibili" || /^BV[0-9A-Za-z]{10}$/.test(videoId || "")) {
      return "https://www.bilibili.com/video/" + encodeURIComponent(videoId) + "/?t=" + s;
    }
    return "https://www.youtube.com/watch?v=" + encodeURIComponent(videoId) + "&t=" + s + "s";
  }

  function esc(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  }

  const COLLAPSE_AT = 8;

  function sectionHtml(chapters, { platform, videoId, expanded = false } = {}) {
    if (!chapters.length) return "";
    const collapse = chapters.length > COLLAPSE_AT + 2 && !expanded;
    const rows = chapters
      .map((c, i) => {
        const hidden = collapse && i >= COLLAPSE_AT ? " hidden" : "";
        return (
          '<li class="chapter-item"' + hidden + '><a class="chapter-row" data-ch="' + i + '" data-start="' + c.start_seconds +
          '" href="' + esc(watchUrl(platform, videoId, c.start_seconds)) + '" target="_blank" rel="noopener">' +
          '<span class="chapter-time">' + clock(c.start_seconds) + "</span>" +
          '<span class="chapter-title">' + esc(c.title) + "</span></a></li>"
        );
      })
      .join("");
    const more = collapse
      ? '<button type="button" class="chapters-more" data-chapters-more>Show all ' + chapters.length + " chapters</button>"
      : "";
    return (
      '<div class="chapters-heading"><h2 class="section-title" id="chapters-title">⏱️ Chapters</h2>' +
      '<span class="chapters-count">' + chapters.length + "</span></div>" +
      '<ol class="chapters-list">' + rows + "</ol>" + more
    );
  }

  return { clock, normalize, currentIndex, watchUrl, sectionHtml, COLLAPSE_AT };
});
