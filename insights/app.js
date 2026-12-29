(() => {
  const root = document.getElementById("view-root");
  const topTitle = document.getElementById("topbar-title");
  const backBtn = document.getElementById("back-btn");
  const tabToggle = document.getElementById("tab-toggle");
  const fab = document.getElementById("fab");
  const fabCopy = document.getElementById("fab-copy");
  const fabShare = document.getElementById("fab-share");
  const tabbar = document.getElementById("tabbar");

  const LOCAL_KEY = "wiki-insights-local-v1";
  const PROGRESS_KEY = "wiki-insights-progress-v1";
  const GAME_KEY = "wiki-insights-game-v1";
  const RETURN_KEY = "wiki-insights-return-v1";
  const RESUME_MIN_SEC = 3;
  const RESUME_END_PAD_SEC = 5;
  const XP_STARTED = 10;
  const XP_COMPLETED = 40;
  const XP_PER_LEVEL = 250;
  const ASSET_VERSION = "dashboard11";
  const BILI_HOVER_RESET_KEY = "wiki-insights-bili-hover-reset-v2";
  const BILI_PROXY =
    "https://wiki-insights-bilibili-proxy.dong-xuyong.workers.dev/video";
  // Catalog, insight packs, and optional infographics stay in the wiki-insights Pages repo.
  const DATA_BASE = "/wiki-insights/data/";
  // Cards is the parent Study app on every host, including localhost.
  const FLASHCARDS_URL = "../";
  const PIPED = [
    "https://pipedapi.kavin.rocks",
    "https://pipedapi.adminforge.de",
    "https://api.piped.private.coffee",
  ];

  let CATALOG = null;
  let localVideos = [];
  let localInsights = {};
  let currentVideo = null;
  let currentInsights = null;
  let panel = "insights";
  const insightsCache = new Map();
  let ytApiPromise = null;
  let ytPlayer = null;
  let ytPlayerVideoId = null;
  let ytSaveTimer = null;
  let chaptersTimer = null;
  let chaptersIndexPromise = null;
  let ytHasPlayed = false;
  let biliVideo = null;
  let biliVideoId = null;
  let biliSaveTimer = null;
  let agentEntries = [];
  let agentLoadedEntries = null;
  let agentInsightsReady = false;
  let infographicPushed = false;
  let infographicIndexPromise = null;
  const AGENT_APP_ID = "wiki-insights-agent";
  const AGENT_KINDS = new Set(["ingested", "insight", "skipped", "note"]);
  const AGENT_ID_RE = /^[a-z0-9_-]+$/;
  const STORIES_KEY = "wiki-insights-stories-v1";
  const CUES_KEY = "wiki-insights-delivery-cues-v1";
  const STORIES_PAGE = 5;
  const HUB_URL = "https://dong-xuyong.github.io/";
  const storyStore =
    window.WikiStories && window.GhSync && typeof GhSync.readRaw === "function"
      ? WikiStories.createStore({ gh: window.GhSync, caches: window.caches || null })
      : null;
  let storyState = window.WikiStories ? WikiStories.initialState() : null;
  const storyLessons = new Map();
  let storyAudio = null;
  let storyAudioKey = null;
  let storyPageLimit = STORIES_PAGE;
  let renderedRouteKey = "";

  function esc(s) {
    return String(s ?? "").replace(/[&<>"']/g, (m) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m])
    );
  }
  function plainStoryText(value) {
    const text = String(value ?? "");
    return window.DeliveryCues ? DeliveryCues.strip(text) : text;
  }
  function storyCuesVisible() {
    try {
      return localStorage.getItem(CUES_KEY) !== "0";
    } catch {
      return true;
    }
  }
  function rich(s) {
    return esc(s).replace(/\*\*([^*]+)\*\*/g, '<mark class="hl">$1</mark>');
  }

  /** Inline marks only. Source is escaped first, so raw HTML cannot run. */
  function markdownInline(source) {
    return esc(source)
      .replace(/`([^`]+)`/g, "<code>$1</code>")
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  }

  function splitCells(row) {
    const parts = String(row).split("|").map((cell) => cell.trim());
    if (parts.length && parts[0] === "") parts.shift();
    if (parts.length && parts[parts.length - 1] === "") parts.pop();
    return parts;
  }

  function isSeparatorCells(cells) {
    return (
      cells.length >= 2 &&
      cells.every((cell) => /^:?-+:?$/.test(cell)) &&
      cells.some((cell) => /-{3,}/.test(cell))
    );
  }

  function splitRowLine(line) {
    const first = line.indexOf("|");
    if (first === -1) return { prose: line.trim(), row: "", trail: "" };
    const last = line.lastIndexOf("|");
    if (last === first) {
      if (!/^\s*\|/.test(line)) return { prose: line.trim(), row: "", trail: "" };
      return { prose: line.slice(0, first).trim(), row: line.slice(first).trim(), trail: "" };
    }
    return {
      prose: line.slice(0, first).trim(),
      row: line.slice(first, last + 1),
      trail: line.slice(last + 1).trim(),
    };
  }

  function isSeparatorLine(line) {
    const { row } = splitRowLine(line);
    return !!row && isSeparatorCells(splitCells(row));
  }

  /**
   * Concept copy is often stored as one line, so GFM tables and "- " lists
   * lose their line breaks. Put those breaks back before parsing.
   */
  function restoreMarkdownBreaks(source) {
    let text = String(source ?? "").replace(/\r\n/g, "\n");
    const flat = !text.includes("\n");
    if (flat && text.includes("|") && /-{3,}/.test(text)) {
      text = text.replace(/\|\s+\|/g, "|\n|");
    }
    if (!flat) return text;
    const marker = /:\s+-\s+/g;
    let out = "";
    let last = 0;
    let match;
    while ((match = marker.exec(text))) {
      out += text.slice(last, match.index) + ":\n";
      const rest = text.slice(match.index + match[0].length);
      const stopMatch = rest.match(/\s+[A-Z][A-Za-z0-9]*(?:\s+[A-Za-z][A-Za-z0-9]*){0,5}:\s*(?:\||$)/);
      const stop = stopMatch && stopMatch.index > 0 ? stopMatch.index : rest.length;
      const items = rest
        .slice(0, stop)
        .split(/\s+-\s+/)
        .map((item) => item.trim())
        .filter(Boolean);
      out += items.map((item) => `- ${item}`).join("\n");
      if (stop < rest.length) out += "\n";
      last = match.index + match[0].length + stop;
      marker.lastIndex = last;
    }
    return out + text.slice(last);
  }

  function renderMarkdown(source) {
    const text = restoreMarkdownBreaks(source).trim();
    if (!text) return "";
    const lines = text.split("\n");
    const html = [];
    for (let i = 0; i < lines.length; i++) {
      if (!lines[i].trim()) continue;
      if (i + 1 < lines.length && isSeparatorLine(lines[i + 1])) {
        const header = splitRowLine(lines[i]);
        if (header.prose) html.push(`<p>${markdownInline(header.prose)}</p>`);
        const rows = [splitCells(header.row)];
        let trail = header.trail;
        i += 1;
        while (!trail && i + 1 < lines.length) {
          const next = splitRowLine(lines[i + 1]);
          if (!next.row || next.prose || isSeparatorLine(lines[i + 1])) break;
          if (!splitCells(next.row).length) break;
          rows.push(splitCells(next.row));
          trail = next.trail;
          i += 1;
        }
        const head = rows[0].map((cell) => `<th>${markdownInline(cell)}</th>`).join("");
        const body = rows
          .slice(1)
          .map(
            (row) => `<tr>${row.map((cell) => `<td>${markdownInline(cell)}</td>`).join("")}</tr>`
          )
          .join("");
        html.push(
          `<div class="md-table-wrap"><table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`
        );
        if (trail) html.push(`<p>${markdownInline(trail)}</p>`);
        continue;
      }
      if (/^\s*-\s+/.test(lines[i])) {
        const items = [];
        while (i < lines.length && /^\s*-\s+/.test(lines[i])) {
          items.push(lines[i].replace(/^\s*-\s+/, "").trim());
          i += 1;
        }
        i -= 1;
        html.push(`<ul>${items.map((item) => `<li>${markdownInline(item)}</li>`).join("")}</ul>`);
        continue;
      }
      const { prose, row } = splitRowLine(lines[i]);
      html.push(`<p>${markdownInline(row ? lines[i].trim() : prose)}</p>`);
    }
    return html.join("");
  }

  let conceptDeckPromise = null;
  function loadConceptDeck() {
    if (!conceptDeckPromise) {
      conceptDeckPromise = fetch(`${FLASHCARDS_URL}data/concepts.json`)
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          const deck = new Map();
          for (const concept of data?.concepts || []) {
            if (concept && typeof concept.slug === "string") deck.set(concept.slug, concept);
          }
          return deck;
        })
        .catch(() => new Map());
    }
    return conceptDeckPromise;
  }

  function attachShowMore(block) {
    block.classList.add("is-clamped");
    requestAnimationFrame(() => {
      if (!block.isConnected) return;
      if (block.scrollHeight <= block.clientHeight + 8) {
        block.classList.remove("is-clamped");
        return;
      }
      const button = document.createElement("button");
      button.type = "button";
      button.className = "show-more";
      button.textContent = "Show more";
      button.setAttribute("aria-expanded", "false");
      button.addEventListener("click", () => {
        const clamped = block.classList.toggle("is-clamped");
        const expanded = !clamped;
        button.textContent = expanded ? "Show less" : "Show more";
        button.setAttribute("aria-expanded", String(expanded));
      });
      block.after(button);
    });
  }

  function toast(msg) {
    let el = document.querySelector(".toast");
    if (!el) {
      el = document.createElement("div");
      el.className = "toast";
      el.setAttribute("role", "status");
      el.setAttribute("aria-live", "polite");
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(toast._t);
    toast._t = setTimeout(() => el.classList.remove("show"), 1800);
  }

  function loadLocal() {
    try {
      const raw = JSON.parse(localStorage.getItem(LOCAL_KEY) || "{}");
      localVideos = Array.isArray(raw.videos) ? raw.videos : [];
      localInsights = raw.insights && typeof raw.insights === "object" ? raw.insights : {};
    } catch {
      localVideos = [];
      localInsights = {};
    }
  }
  function saveLocal() {
    localStorage.setItem(LOCAL_KEY, JSON.stringify({ videos: localVideos, insights: localInsights }));
  }

  function loadProgressMap() {
    try {
      const raw = JSON.parse(localStorage.getItem(PROGRESS_KEY) || "{}");
      return raw && typeof raw === "object" ? raw : {};
    } catch {
      return {};
    }
  }

  function wipeHoverBiliProgress() {
    try {
      if (localStorage.getItem(BILI_HOVER_RESET_KEY)) return;
      const map = loadProgressMap();
      const removed = [];
      for (const id of Object.keys(map)) {
        if (!/^BV[0-9A-Za-z]{10}$/.test(id)) continue;
        removed.push({ id, t: map[id]?.t });
        delete map[id];
      }
      localStorage.setItem(PROGRESS_KEY, JSON.stringify(map));
      localStorage.setItem(BILI_HOVER_RESET_KEY, "1");
    } catch {
      /* ignore */
    }
  }

  function emptyGameStore() {
    return { version: 1, days: {}, earnedBadges: [], seenBadges: [], bootstrapped: false };
  }

  function loadGameStore() {
    try {
      const raw = JSON.parse(localStorage.getItem(GAME_KEY) || "{}");
      const seenBadges = Array.isArray(raw.seenBadges) ? raw.seenBadges : [];
      return {
        version: 1,
        days: raw.days && typeof raw.days === "object" ? raw.days : {},
        earnedBadges: Array.isArray(raw.earnedBadges) ? raw.earnedBadges : [...seenBadges],
        seenBadges,
        bootstrapped: raw.bootstrapped === true,
      };
    } catch {
      return emptyGameStore();
    }
  }

  function saveGameStore(store) {
    try {
      localStorage.setItem(GAME_KEY, JSON.stringify(store));
    } catch {
      /* Private mode or storage quota: progress still works for this session. */
    }
  }

  function localDateKey(value = Date.now()) {
    const d = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(d.getTime())) return "";
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }

  function shiftDateKey(key, days) {
    const [y, m, d] = String(key).split("-").map(Number);
    const date = new Date(y, m - 1, d);
    date.setDate(date.getDate() + days);
    return localDateKey(date);
  }

  function recordActiveDay(timestamp = Date.now()) {
    const key = localDateKey(timestamp);
    if (!key) return;
    const game = loadGameStore();
    game.days[key] = 1;
    const keys = Object.keys(game.days).sort();
    for (const old of keys.slice(0, Math.max(0, keys.length - 730))) delete game.days[old];
    saveGameStore(game);
  }

  function activityStreak(days) {
    const has = (key) => !!days[key];
    const today = localDateKey();
    let cursor = has(today) ? today : shiftDateKey(today, -1);
    let count = 0;
    while (has(cursor)) {
      count += 1;
      cursor = shiftDateKey(cursor, -1);
    }
    return count;
  }

  function getSavedSeconds(videoId) {
    if (!videoId) return 0;
    const rec = loadProgressMap()[videoId];
    if (!rec || rec.done) return 0;
    const t = typeof rec.t === "number" ? rec.t : 0;
    return t >= RESUME_MIN_SEC ? Math.floor(t) : 0;
  }

  function setSavedSeconds(videoId, seconds, { done = false, clear = false } = {}) {
    if (!videoId) return;
    const map = loadProgressMap();
    const previous = map[videoId];
    if (clear) delete map[videoId];
    else if (done) {
      map[videoId] = { t: Math.floor(seconds || 0), updated: Date.now(), done: true };
    } else if (previous?.done) {
      map[videoId] = { ...previous, updated: Date.now(), done: true };
    } else if (seconds < RESUME_MIN_SEC) return;
    else map[videoId] = { t: Math.floor(seconds), updated: Date.now(), done: false };
    localStorage.setItem(PROGRESS_KEY, JSON.stringify(map));
    if (!clear) {
      recordActiveDay();
      celebrateNewAchievements();
    }
    paintDetailLabels();
  }

  function catalogProgress(v, progressMap) {
    const rec = v.video_id ? progressMap[v.video_id] : null;
    if (!rec) return { done: false, pct: 0, started: false };
    if (rec.done) return { done: true, pct: 100, started: true };
    const t = typeof rec.t === "number" ? rec.t : 0;
    if (t < RESUME_MIN_SEC) return { done: false, pct: 0, started: false };
    const dur = (Number(v.duration_min) || 0) * 60;
    const pct = dur > 0 ? Math.min(99, Math.max(6, Math.round((t / dur) * 100))) : 12;
    return { done: false, pct, started: true };
  }

  function thumbSrc(v) {
    if (v.thumbnail) return v.thumbnail;
    if (v.video_id && v.platform !== "bilibili") {
      return `https://i.ytimg.com/vi/${encodeURIComponent(v.video_id)}/mqdefault.jpg`;
    }
    return "";
  }

  function thumbProgressHtml(v, progress) {
    const { done, pct, started } = progress;
    const src = thumbSrc(v);
    const thumb = src
      ? `<img class="video-card-thumb" src="${esc(src)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="this.style.display='none'" />`
      : `<div class="video-card-thumb video-card-thumb-empty" aria-hidden="true"></div>`;
    const bar =
      started
        ? `<div class="video-card-progress${done ? " is-done" : ""}" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}" aria-label="${
            done ? "Completed" : `${pct}% watched`
          }"><span style="width:${pct}%"></span></div>`
        : "";
    const badge = done
      ? `<span class="video-card-status">Done</span>`
      : started
        ? `<span class="video-card-status is-watch">${pct}%</span>`
        : "";
    return `<div class="video-card-thumb-wrap">${thumb}${bar}${badge}</div>`;
  }

  function formatClock(seconds) {
    const s = Math.max(0, Math.floor(seconds));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = s % 60;
    if (h) return `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
    return `${m}:${String(sec).padStart(2, "0")}`;
  }

  function paintResumeBar(seconds, { done = false } = {}) {
    const bar = document.getElementById("resume-bar");
    const label = document.getElementById("resume-label");
    if (!bar || !label) return;
    if (done) {
      label.textContent = "Marked completed";
      bar.classList.remove("hidden");
      return;
    }
    if (seconds < RESUME_MIN_SEC) {
      label.textContent = "";
      bar.classList.add("hidden");
      return;
    }
    label.textContent = `Resuming from ${formatClock(seconds)}`;
    bar.classList.remove("hidden");
  }

  function persistPlayerTime({ done = false } = {}) {
    if (!ytPlayer || !ytPlayerVideoId) return 0;
    if (!done && !ytHasPlayed) return 0;
    try {
      const t = ytPlayer.getCurrentTime?.();
      const dur = ytPlayer.getDuration?.() || 0;
      if (typeof t !== "number" || !Number.isFinite(t)) return 0;
      const finished = done || (dur > 0 && t >= dur - RESUME_END_PAD_SEC);
      if (finished) {
        setSavedSeconds(ytPlayerVideoId, t, { done: true });
        paintResumeBar(0, { done: true });
        return t;
      }
      if (t < RESUME_MIN_SEC) return t;
      setSavedSeconds(ytPlayerVideoId, t);
      paintResumeBar(t);
      return t;
    } catch {
      return 0;
    }
  }

  function persistBilibiliTime({ done = false } = {}) {
    if (!biliVideo || !biliVideoId) return 0;
    const t = biliVideo.currentTime;
    const duration = biliVideo.duration || 0;
    if (!Number.isFinite(t)) return 0;
    const finished = done || (duration > 0 && t >= duration - RESUME_END_PAD_SEC);
    if (finished) {
      setSavedSeconds(biliVideoId, t, { done: true });
      paintResumeBar(0, { done: true });
    } else if (t >= RESUME_MIN_SEC) {
      setSavedSeconds(biliVideoId, t);
      paintResumeBar(t);
    }
    return t;
  }

  function stopProgressTimer() {
    if (!ytSaveTimer) return;
    clearInterval(ytSaveTimer);
    ytSaveTimer = null;
  }

  function destroyPlayer() {
    stopChaptersTimer();
    persistPlayerTime();
    persistBilibiliTime();
    stopProgressTimer();
    if (biliSaveTimer) clearInterval(biliSaveTimer);
    biliSaveTimer = null;
    biliVideo = null;
    biliVideoId = null;
    if (ytPlayer) {
      try {
        ytPlayer.destroy();
      } catch {
        /* already gone */
      }
      ytPlayer = null;
    }
    ytPlayerVideoId = null;
    ytHasPlayed = false;
  }

  function ensureYouTubeAPI() {
    if (window.YT && typeof window.YT.Player === "function") {
      return Promise.resolve(window.YT);
    }
    if (ytApiPromise) return ytApiPromise;
    ytApiPromise = new Promise((resolve) => {
      const prev = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = () => {
        if (typeof prev === "function") prev();
        resolve(window.YT);
      };
      const src = "https://www.youtube.com/iframe_api";
      if (!document.querySelector(`script[src="${src}"]`)) {
        const tag = document.createElement("script");
        tag.src = src;
        document.head.appendChild(tag);
      }
    });
    return ytApiPromise;
  }

  function youtubeEmbedSrc(videoId, startAt) {
    const params = new URLSearchParams({
      enablejsapi: "1",
      playsinline: "1",
      rel: "0",
      origin: location.origin,
    });
    if (startAt >= RESUME_MIN_SEC) params.set("start", String(startAt));
    return `https://www.youtube.com/embed/${videoId}?${params.toString()}`;
  }

  function bilibiliEmbedSrc(videoId) {
    const params = new URLSearchParams({
      bvid: videoId,
      page: "1",
      high_quality: "1",
      danmaku: "0",
    });
    return `https://player.bilibili.com/player.html?${params.toString()}`;
  }

  function bindResumePlayer(videoId, startAt) {
    ytPlayerVideoId = videoId;
    ensureYouTubeAPI().then((YT) => {
      const el = document.getElementById("yt-player");
      if (!el || currentVideo?.video_id !== videoId) return;
      ytPlayer = new YT.Player("yt-player", {
        events: {
          onReady(e) {
            if (startAt >= RESUME_MIN_SEC) {
              try {
                e.target.seekTo(startAt, true);
              } catch {
                /* first play still uses start= */
              }
            }
          },
          onStateChange(e) {
            if (e.data === YT.PlayerState.PLAYING) {
              ytHasPlayed = true;
              if (!ytSaveTimer) ytSaveTimer = setInterval(() => persistPlayerTime(), 5000);
              return;
            }
            if (e.data === YT.PlayerState.PAUSED) {
              persistPlayerTime();
              stopProgressTimer();
            } else if (e.data === YT.PlayerState.ENDED) {
              persistPlayerTime({ done: true });
              stopProgressTimer();
            }
          },
        },
      });
    });
  }

  function bindBilibiliNative(videoId, startAt) {
    const video = document.getElementById("bili-native-player");
    if (!video) return;
    biliVideo = video;
    biliVideoId = videoId;
    video.addEventListener("loadedmetadata", () => {
      if (startAt >= RESUME_MIN_SEC && startAt < video.duration - RESUME_END_PAD_SEC) {
        video.currentTime = startAt;
      }
    });
    video.addEventListener("play", () => {
      if (!biliSaveTimer) biliSaveTimer = setInterval(persistBilibiliTime, 5000);
    });
    video.addEventListener("pause", () => {
      persistBilibiliTime();
      if (biliSaveTimer) clearInterval(biliSaveTimer);
      biliSaveTimer = null;
    });
    video.addEventListener("seeked", () => persistBilibiliTime());
    video.addEventListener("ended", () => persistBilibiliTime({ done: true }));
    video.addEventListener("error", () => {
      const wrap = video.closest(".player-wrap");
      if (!wrap) return;
      wrap.innerHTML = `<iframe id="bili-player" src="${esc(
        bilibiliEmbedSrc(videoId)
      )}" title="Bilibili" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" allowfullscreen></iframe>`;
      biliVideo = null;
      biliVideoId = null;
    });
  }

  function bindResumeBar(videoId) {
    const restart = document.getElementById("restart-video");
    if (!restart) return;
    restart.addEventListener("click", () => {
      setSavedSeconds(videoId, 0, { clear: true });
      paintResumeBar(0);
      if (ytPlayer?.seekTo) {
        try {
          ytPlayer.seekTo(0, true);
        } catch {
          /* ignore */
        }
      }
      if (biliVideo && biliVideoId === videoId) biliVideo.currentTime = 0;
      const iframe = document.getElementById("bili-player");
      if (iframe && currentVideo?.video_id === videoId) {
        iframe.src = bilibiliEmbedSrc(videoId, 0);
      }
    });
  }

  function allVideos() {
    const map = new Map();
    const catalogVideoIds = new Set();
    for (const v of CATALOG.videos || []) {
      map.set(v.slug, v);
      if (v.video_id) catalogVideoIds.add(v.video_id);
    }
    for (const v of localVideos) {
      if (v.video_id && catalogVideoIds.has(v.video_id)) continue;
      map.set(v.slug, {
        section: "other",
        concepts: [],
        conceptCount: 0,
        ...v,
        local: true,
      });
    }
    return [...map.values()].sort((a, b) => {
      const da = a.updated || a.created || "";
      const db = b.updated || b.created || "";
      if (da !== db) return db.localeCompare(da);
      return String(a.title || "").localeCompare(String(b.title || ""));
    });
  }

  function sections() {
    const list = Array.isArray(CATALOG?.sections) ? CATALOG.sections : [];
    return list.length
      ? list
      : [{ id: "other", title: "Other", color: "#9a948a" }];
  }

  function creatorLabel(slug) {
    return String(slug || "Unknown")
      .split("-")
      .filter(Boolean)
      .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
      .join(" ");
  }

  function subscriptionOptions(videos) {
    const counts = new Map();
    for (const video of videos) {
      const id = video.creator || "";
      if (!id) continue;
      counts.set(id, (counts.get(id) || 0) + 1);
    }
    return [...counts]
      .filter(([, count]) => count > 1)
      .map(([id, count]) => ({ id, count, label: creatorLabel(id) }))
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
  }

  function knownSubscription(sub, videos) {
    if (!sub) return "";
    return subscriptionOptions(videos).some((option) => option.id === sub) ? sub : "";
  }

  function bySubscription(videos, sub) {
    if (!sub) return videos;
    return videos.filter((video) => video.creator === sub);
  }

  function subscriptionSelectHtml(videos, sub) {
    const options = subscriptionOptions(videos)
      .map(
        (option) =>
          `<option value="${esc(option.id)}"${option.id === sub ? " selected" : ""}>${esc(
            option.label
          )} (${option.count})</option>`
      )
      .join("");
    return `
      <label class="sub-filter">
        <span>Subscription</span>
        <select id="sub-select">
          <option value="">All</option>
          ${options}
        </select>
      </label>`;
  }

  function bindSubscriptionSelect(onChange) {
    document.getElementById("sub-select")?.addEventListener("change", (event) => {
      onChange(event.target.value);
    });
  }

  function sectionOf(id) {
    return (
      sections().find((section) => section.id === id) ||
      sections().find((section) => section.id === "other") || {
        id: "other",
        title: "Other",
        color: "#9a948a",
      }
    );
  }

  function watchState(progress) {
    if (progress.done) return "completed";
    if (progress.started) return "in-progress";
    return "not-started";
  }

  function watchLabel(progress, { compact = false } = {}) {
    if (progress.done) return "Completed";
    if (progress.started) return compact ? `${progress.pct}%` : `${progress.pct}% watched`;
    return "Not started";
  }

  function progressCounts(videos, progressMap) {
    const counts = { total: videos.length, completed: 0, inProgress: 0, notStarted: 0 };
    for (const video of videos) {
      const state = watchState(catalogProgress(video, progressMap));
      if (state === "completed") counts.completed += 1;
      else if (state === "in-progress") counts.inProgress += 1;
      else counts.notStarted += 1;
    }
    return counts;
  }

  function categoryProgress(videos, progressMap, sectionId) {
    const members = videos.filter((video) => (video.section || "other") === sectionId);
    const counts = progressCounts(members, progressMap);
    return {
      ...counts,
      pct: counts.total ? Math.round((counts.completed / counts.total) * 100) : 0,
    };
  }

  function learningSummary(videos, progressMap = loadProgressMap(), game = loadGameStore()) {
    const counts = progressCounts(videos, progressMap);
    const started = counts.inProgress + counts.completed;
    const explored = new Set();
    const concepts = new Set();
    for (const video of videos) {
      const progress = catalogProgress(video, progressMap);
      if (progress.started && (video.section || "other") !== "other") {
        explored.add(video.section);
      }
      if (progress.done) {
        for (const concept of video.concepts || []) concepts.add(concept.slug);
      }
    }
    const xp = started * XP_STARTED + counts.completed * XP_COMPLETED;
    const level = Math.floor(xp / XP_PER_LEVEL) + 1;
    return {
      ...counts,
      started,
      xp,
      level,
      levelXp: xp % XP_PER_LEVEL,
      completionPct: counts.completed
        ? Math.max(1, Math.round((counts.completed / counts.total) * 100))
        : 0,
      streak: activityStreak(game.days || {}),
      activeDays: Object.keys(game.days || {}).length,
      exploredCategories: explored.size,
      conceptsEncountered: concepts.size,
    };
  }

  function achievements(summary, game = loadGameStore()) {
    const definitions = [
      {
        id: "first-start",
        icon: "▶",
        title: "First step",
        description: "Start your first video",
        current: summary.started,
        goal: 1,
      },
      {
        id: "first-finish",
        icon: "✓",
        title: "First finish",
        description: "Complete one video",
        current: summary.completed,
        goal: 1,
      },
      {
        id: "five-finished",
        icon: "5",
        title: "Building momentum",
        description: "Complete five videos",
        current: summary.completed,
        goal: 5,
      },
      {
        id: "three-day-streak",
        icon: "3",
        title: "Three-day rhythm",
        description: "Learn for three days in a row",
        current: summary.streak,
        goal: 3,
      },
      {
        id: "category-explorer",
        icon: "◇",
        title: "Category explorer",
        description: "Start videos in three categories",
        current: summary.exploredCategories,
        goal: 3,
      },
      {
        id: "ten-finished",
        icon: "10",
        title: "Committed learner",
        description: "Complete ten videos",
        current: summary.completed,
        goal: 10,
      },
      {
        id: "seven-day-streak",
        icon: "7",
        title: "Seven-day streak",
        description: "Learn for seven days in a row",
        current: summary.streak,
        goal: 7,
      },
      {
        id: "twenty-five-finished",
        icon: "25",
        title: "Insight collector",
        description: "Complete twenty-five videos",
        current: summary.completed,
        goal: 25,
      },
    ];
    return definitions.map((badge) => ({
      ...badge,
      current: Math.min(badge.current, badge.goal),
      qualified: badge.current >= badge.goal,
      unlocked: badge.current >= badge.goal || game.earnedBadges.includes(badge.id),
    }));
  }

  function bootstrapGamification() {
    const game = loadGameStore();
    if (game.bootstrapped) return;
    const progressMap = loadProgressMap();
    let hadProgress = false;
    for (const record of Object.values(progressMap)) {
      if (!record || typeof record !== "object") continue;
      const active = record.done || Number(record.t) >= RESUME_MIN_SEC;
      if (!active) continue;
      hadProgress = true;
      const day = record.updated ? localDateKey(record.updated) : "";
      if (day) game.days[day] = 1;
    }
    game.bootstrapped = true;
    if (hadProgress) {
      const summary = learningSummary(allVideos(), progressMap, game);
      const unlocked = achievements(summary, game)
        .filter((badge) => badge.unlocked)
        .map((badge) => badge.id);
      game.earnedBadges = unlocked;
      game.seenBadges = unlocked;
    }
    saveGameStore(game);
  }

  function celebrateNewAchievements() {
    if (!CATALOG) return;
    const game = loadGameStore();
    if (!game.bootstrapped) return;
    const summary = learningSummary(allVideos(), loadProgressMap(), game);
    const fresh = achievements(summary, game).filter(
      (badge) => badge.qualified && !game.earnedBadges.includes(badge.id)
    );
    if (!fresh.length) return;
    game.earnedBadges = [
      ...new Set([...game.earnedBadges, ...fresh.map((badge) => badge.id)]),
    ];
    game.seenBadges = [...new Set([...game.seenBadges, ...fresh.map((badge) => badge.id)])];
    saveGameStore(game);
    toast(
      `Achievement unlocked: ${fresh[0].title}${fresh.length > 1 ? ` +${fresh.length - 1} more` : ""}`
    );
  }

  function sortVideos(videos, sort, progressMap) {
    const list = [...videos];
    if (sort === "az") {
      return list.sort((a, b) => String(a.title || "").localeCompare(String(b.title || "")));
    }
    if (sort === "updated") {
      return list.sort((a, b) =>
        String(b.updated || b.created || "").localeCompare(String(a.updated || a.created || ""))
      );
    }
    const rank = { "in-progress": 0, "not-started": 1, completed: 2 };
    return list.sort((a, b) => {
      const pa = catalogProgress(a, progressMap);
      const pb = catalogProgress(b, progressMap);
      const stateA = watchState(pa);
      const stateB = watchState(pb);
      if (rank[stateA] !== rank[stateB]) return rank[stateA] - rank[stateB];
      const activityA = progressMap[a.video_id]?.updated || 0;
      const activityB = progressMap[b.video_id]?.updated || 0;
      if (activityA !== activityB) return activityB - activityA;
      const dateA = a.updated || a.created || "";
      const dateB = b.updated || b.created || "";
      if (dateA !== dateB) return dateB.localeCompare(dateA);
      return String(a.title || "").localeCompare(String(b.title || ""));
    });
  }

  function formatUpdated(iso) {
    const raw = String(iso || "").trim();
    const m = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return "";
    const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const month = months[Number(m[2]) - 1];
    if (!month) return raw;
    return `${Number(m[3])} ${month} ${m[1]}`;
  }

  function videoUpdatedLabel(v) {
    const formatted = formatUpdated(v.updated || v.created);
    return formatted ? `Updated ${formatted}` : "";
  }

  function todayIso() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }

  function extractVideoId(input) {
    const value = String(input || "").trim();
    const patterns = [
      /(?:youtu\.be\/|youtube\.com\/(?:embed|shorts)\/)([\w-]{11})/,
      /[?&]v=([\w-]{11})/,
      /^([\w-]{11})$/,
    ];
    for (const re of patterns) {
      const m = value.match(re);
      if (m) return m[1];
    }
    return null;
  }

  function extractBilibiliId(input) {
    const match = String(input || "").trim().match(/BV[0-9A-Za-z]{10}/);
    return match ? match[0] : null;
  }

  function extractAnyVideoId(input) {
    return extractVideoId(input) || extractBilibiliId(input);
  }

  function findByUrlOrId(input) {
    const id = extractAnyVideoId(input);
    const videos = allVideos();
    if (id) {
      const hit = videos.find((v) => v.video_id === id);
      if (hit) return hit;
    }
    const raw = String(input || "").trim().toLowerCase();
    if (!raw) return null;
    return videos.find((v) => (v.url || "").toLowerCase() === raw || v.slug === raw) || null;
  }

  function parseRoute() {
    const raw = (location.hash || "#/").replace(/^#/, "");
    const [path, query = ""] = raw.split("?");
    const m = path.match(/^\/v\/([^/?#]+)/);
    if (m) return { name: "detail", slug: decodeURIComponent(m[1]) };
    if (/^\/browse\/?$/.test(path)) {
      const params = new URLSearchParams(query);
      const statusValues = new Set(["all", "not-started", "in-progress", "completed"]);
      const sortValues = new Set(["smart", "updated", "az"]);
      const status = params.get("status") || "all";
      const sort = params.get("sort") || "smart";
      return {
        name: "browse",
        q: params.get("q") || "",
        status: statusValues.has(status) ? status : "all",
        section: params.get("section") || "",
        sort: sortValues.has(sort) ? sort : "smart",
        sub: params.get("sub") || "",
      };
    }
    if (/^\/progress\/?$/.test(path)) return { name: "progress" };
    if (/^\/stories\/?$/.test(path)) return { name: "stories" };
    const create = path.match(/^\/create\/?/);
    if (create) return { name: "create" };
    if (path === "/" || path === "") {
      return { name: "home", sub: new URLSearchParams(query).get("sub") || "" };
    }
    return { name: "home", sub: "" };
  }

  function queryUrlParam() {
    const sp = new URLSearchParams(location.search);
    return sp.get("url") || sp.get("v") || "";
  }

  function navigate(hash) {
    location.hash = hash;
  }

  function browseHash(state = {}) {
    const params = new URLSearchParams();
    if (state.q) params.set("q", state.q);
    if (state.status && state.status !== "all") params.set("status", state.status);
    if (state.section) params.set("section", state.section);
    if (state.sort && state.sort !== "smart") params.set("sort", state.sort);
    if (state.sub) params.set("sub", state.sub);
    const query = params.toString();
    return `#/browse${query ? `?${query}` : ""}`;
  }

  function updateBrowseState(changes, { replace = false, focusSearch = false } = {}) {
    const routeState = parseRoute();
    const current =
      routeState.name === "browse"
        ? routeState
        : { q: "", status: "all", section: "", sort: "smart", sub: "" };
    const hash = browseHash({ ...current, ...changes });
    if (!replace) {
      navigate(hash);
      return;
    }
    history.replaceState(history.state, "", `${location.pathname}${location.search}${hash}`);
    route().then(() => {
      if (!focusSearch) return;
      const input = document.getElementById("browse-search");
      if (!input) return;
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    });
  }

  function rememberReturnRoute() {
    try {
      sessionStorage.setItem(
        RETURN_KEY,
        JSON.stringify({ hash: location.hash || "#/", scrollY: window.scrollY })
      );
    } catch {
      /* Session storage may be unavailable. */
    }
  }

  function returnRoute() {
    try {
      const saved = JSON.parse(sessionStorage.getItem(RETURN_KEY) || "{}");
      if (typeof saved.hash === "string" && saved.hash.startsWith("#/")) return saved;
    } catch {
      /* Fall back to Home. */
    }
    return { hash: "#/", scrollY: 0 };
  }

  function restoreReturnScroll() {
    const saved = returnRoute();
    if (saved.hash !== (location.hash || "#/")) return;
    try {
      sessionStorage.removeItem(RETURN_KEY);
    } catch {
      /* Ignore. */
    }
    if (saved.scrollY) {
      requestAnimationFrame(() => window.scrollTo({ top: saved.scrollY, behavior: "auto" }));
    }
  }

  function returnFromDetail() {
    const saved = returnRoute();
    const url = new URL(location.href);
    url.searchParams.delete("url");
    url.searchParams.delete("v");
    history.replaceState(
      history.state,
      "",
      `${url.pathname}${url.search}${saved.hash || "#/"}`
    );
    route({ focusView: true });
  }

  function openVideo(slug) {
    rememberReturnRoute();
    navigate(`#/v/${encodeURIComponent(slug)}`);
  }

  function setChrome({ title, showBack, showTabs, activeTab = "", showNav = true }) {
    const name = title || "Wiki Insights";
    topTitle.textContent = name;
    document.title = name;
    topTitle.classList.remove("hidden");
    backBtn.classList.toggle("hidden", !showBack);
    tabToggle.classList.toggle("hidden", !showTabs);
    fab.classList.toggle("hidden", !showTabs);
    tabbar?.classList.toggle("hidden", !showNav);
    root.classList.toggle("is-detail", !!showTabs);
    tabbar?.querySelectorAll(".nav-tab").forEach((button) => {
      const active = button.dataset.tab === activeTab;
      button.classList.toggle("active", active);
      if (active) button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
    });
  }

  function insightsPlainText(pack, video) {
    const lines = [plainStoryText(video.title), ""];
    for (const sec of pack.sections || []) {
      lines.push(plainStoryText(sec.title));
      for (const it of sec.items || []) {
        lines.push(`${it.e || ""} Q: ${plainStoryText(it.q)}`.trim());
        lines.push(`A: ${plainStoryText(String(it.a).replace(/\*\*/g, ""))}`);
        lines.push("");
      }
    }
    return lines.join("\n").trim();
  }

  async function loadInsights(slug) {
    if (localInsights[slug]) return localInsights[slug];
    if (insightsCache.has(slug)) return insightsCache.get(slug);
    try {
      const res = await fetch(
        `${DATA_BASE}insights/${encodeURIComponent(slug)}.json?v=${ASSET_VERSION}`
      );
      if (!res.ok) throw new Error("missing");
      const data = await res.json();
      insightsCache.set(slug, data);
      return data;
    } catch {
      insightsCache.set(slug, null);
      return null;
    }
  }

  function keywordChips(keywords, limit = 2) {
    const list = (keywords || []).slice(0, limit);
    if (!list.length) return "";
    return `<div class="kw-row">${list
      .map((k) => `<button type="button" class="kw-chip" data-kw="${esc(k)}">${esc(k)}</button>`)
      .join("")}</div>`;
  }

  function matchesQuery(v, q) {
    if (!q) return true;
    const hay = [v.title, v.creator, v.slug, ...(v.tags || []), ...(v.keywords || [])]
      .map((part) => plainStoryText(part))
      .join(" ")
      .toLowerCase();
    return q.split(/\s+/).filter(Boolean).every((term) => hay.includes(term));
  }

  function categoryPillHtml(video) {
    const section = sectionOf(video.section || "other");
    return `<span class="category-pill"><span class="category-dot" style="--section-color:${esc(
      section.color
    )}"></span>${esc(section.title)}</span>`;
  }

  function statusBadgeHtml(progress) {
    const state = watchState(progress);
    const symbol = state === "completed" ? "✓" : state === "in-progress" ? "▶" : "○";
    return `<span class="watch-status ${state}">${symbol} ${esc(
      watchLabel(progress, { compact: state === "in-progress" })
    )}</span>`;
  }

  function paintDetailLabels() {
    const labels = document.getElementById("detail-labels");
    if (!labels || !currentVideo) return;
    const progress = catalogProgress(currentVideo, loadProgressMap());
    labels.innerHTML = `${statusBadgeHtml(progress)}${categoryPillHtml(currentVideo)}${completeButtonHtml(currentVideo, progress)}`;
    bindCompleteButtons(labels);
  }

  function completeButtonHtml(video, progress) {
    if (!video.video_id || progress.done) return "";
    return `<button type="button" class="complete-btn" data-complete="${esc(
      video.video_id
    )}">Complete</button>`;
  }

  function videoCardActionsHtml(video, progress) {
    const chips = keywordChips(video.keywords, 2);
    const btn = completeButtonHtml(video, progress);
    if (!chips && !btn) return "";
    return `<div class="video-card-actions">${chips}${btn}</div>`;
  }

  function markVideoComplete(videoId) {
    setSavedSeconds(videoId, 0, { done: true });
    if (currentVideo?.video_id === videoId) {
      paintResumeBar(0, { done: true });
      return;
    }
    const y = window.scrollY;
    route().then(() => window.scrollTo({ top: y, behavior: "auto" }));
  }

  function bindCompleteButtons(container = root) {
    container.querySelectorAll("[data-complete]").forEach((btn) => {
      btn.addEventListener("click", (event) => {
        event.stopPropagation();
        markVideoComplete(btn.dataset.complete);
      });
    });
  }

  function videoCardHtml(video, progress, { compact = false } = {}) {
    const updated = videoUpdatedLabel(video);
    return `
      <article class="video-card${compact ? " is-compact" : ""}" data-slug="${esc(
        video.slug
      )}" tabindex="0" role="link" aria-label="${esc(`${video.title}. ${watchLabel(progress)}`)}">
        <div class="video-card-top">
          ${thumbProgressHtml(video, progress)}
          <div class="video-card-body">
            <p class="video-card-title">${esc(video.title)}${
              video.local ? ` <span class="badge-local">Local</span>` : ""
            }</p>
            <div class="video-card-meta">
              ${video.creator ? `<span>${esc(String(video.creator).replace(/-/g, " "))}</span>` : ""}
              ${video.duration_min ? `<span>${video.duration_min} min</span>` : ""}
              ${video.conceptCount ? `<span>${video.conceptCount} concepts</span>` : ""}
              ${!compact && updated ? `<span>${esc(updated)}</span>` : ""}
            </div>
            <div class="video-card-labels">
              ${statusBadgeHtml(progress)}
              ${categoryPillHtml(video)}
              ${
                video.has_insights === false
                  ? `<span class="content-badge">Summary only</span>`
                  : ""
              }
              ${
                agentEntriesForVideo(video).length
                  ? `<span class="agent-marker">added by agent</span>`
                  : ""
              }
            </div>
          </div>
        </div>
        ${compact ? "" : videoCardActionsHtml(video, progress)}
      </article>`;
  }

  function isCardAction(event) {
    return !!event.target.closest(".kw-chip, .complete-btn");
  }

  function bindVideoCards(container = root) {
    container.querySelectorAll(".video-card").forEach((card) => {
      const open = () => openVideo(card.dataset.slug);
      card.addEventListener("click", (event) => {
        if (isCardAction(event)) return;
        open();
      });
      card.addEventListener("keydown", (event) => {
        if (isCardAction(event)) return;
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          open();
        }
      });
    });
    container.querySelectorAll(".kw-chip").forEach((chip) => {
      chip.addEventListener("click", (event) => {
        event.stopPropagation();
        navigate(browseHash({ q: chip.dataset.kw || "", status: "all", section: "", sort: "smart" }));
      });
    });
    bindCompleteButtons(container);
  }

  function completionBar(pct, label) {
    return `
      <div class="progress-track" role="progressbar" aria-valuemin="0" aria-valuemax="100"
        aria-valuenow="${pct}" aria-label="${esc(label)}">
        <span class="progress-fill" style="width:${pct}%"></span>
      </div>`;
  }

  function categoryRowHtml(section, stats, visibleCount = stats.total, status = "all") {
    const filteredLabel =
      status === "all"
        ? `${stats.completed} of ${stats.total} completed`
        : `${visibleCount} ${status.replace("-", " ")}`;
    return `
      <button type="button" class="category-row${visibleCount ? "" : " is-empty"}"
        data-section="${esc(section.id)}" ${visibleCount ? "" : "disabled"}>
        <span class="category-icon" style="--section-color:${esc(section.color)}"></span>
        <span class="category-row-main">
          <span class="category-row-title">${esc(section.title)}</span>
          <span class="category-row-count">${esc(filteredLabel)}${
            stats.inProgress ? ` · ${stats.inProgress} in progress` : ""
          }</span>
          ${completionBar(stats.pct, `${section.title}: ${stats.pct}% completed`)}
        </span>
        <span class="category-chevron" aria-hidden="true">›</span>
      </button>`;
  }

  function renderHome(state = {}) {
    destroyPlayer();
    setChrome({
      title: "Wiki Insights",
      showBack: false,
      showTabs: false,
      activeTab: "home",
      showNav: true,
    });
    currentVideo = null;
    currentInsights = null;
    const library = allVideos();
    const sub = knownSubscription(state.sub, library);
    const videos = bySubscription(library, sub);
    const scopeLabel = sub ? creatorLabel(sub) : "your library";
    const progressMap = loadProgressMap();
    const game = loadGameStore();
    const account = learningSummary(library, progressMap, game);
    const summary = sub ? learningSummary(videos, progressMap, game) : account;
    const badges = achievements(account);
    const nextBadge = badges.find((badge) => !badge.unlocked);
    const inProgress = videos
      .filter((video) => watchState(catalogProgress(video, progressMap)) === "in-progress")
      .sort(
        (a, b) =>
          (progressMap[b.video_id]?.updated || 0) - (progressMap[a.video_id]?.updated || 0)
      );
    const notStarted = videos.find(
      (video) => watchState(catalogProgress(video, progressMap)) === "not-started"
    );
    const primaryVideo = inProgress[0] || notStarted || null;
    const primaryProgress = primaryVideo ? catalogProgress(primaryVideo, progressMap) : null;
    const primaryLabel = primaryVideo
      ? primaryProgress.started
        ? `Continue at ${primaryProgress.pct}%`
        : "Start learning"
      : "Review completed videos";

    const visibleSections = sections().filter(
      (section) => !sub || categoryProgress(videos, progressMap, section.id).total
    );

    root.innerHTML = `
      ${addedTodayHtml()}
      ${subscriptionSelectHtml(library, sub)}
      <section class="learning-hero" aria-labelledby="learning-title">
        <div class="hero-topline">
          <span class="eyebrow">Level ${account.level}</span>
          <span class="hero-xp">${account.xp} XP</span>
        </div>
        <h2 id="learning-title">${summary.completionPct}% of ${esc(scopeLabel)} completed</h2>
        ${completionBar(summary.completionPct, `${summary.completionPct}% of ${scopeLabel} completed`)}
        <div class="status-stats">
          <button type="button" data-home-status="not-started">
            <strong>${summary.notStarted}</strong><span>Not started</span>
          </button>
          <button type="button" data-home-status="in-progress">
            <strong>${summary.inProgress}</strong><span>In progress</span>
          </button>
          <button type="button" data-home-status="completed">
            <strong>${summary.completed}</strong><span>Completed</span>
          </button>
        </div>
      </section>

      <button type="button" id="home-primary" class="primary-action"${
        primaryVideo ? ` data-slug="${esc(primaryVideo.slug)}"` : ""
      }>
        <span>
          <small>${esc(primaryLabel)}</small>
          <strong>${esc(primaryVideo?.title || "You completed the whole library")}</strong>
        </span>
        <span class="primary-arrow" aria-hidden="true">→</span>
      </button>

      ${
        inProgress.length
          ? `<section class="home-section" aria-labelledby="continue-title">
              <div class="section-heading">
                <div><span class="eyebrow">Pick up where you left off</span><h2 id="continue-title">Continue watching</h2></div>
                <button type="button" class="text-action" data-home-status="in-progress">See all</button>
              </div>
              <div class="video-grid">
                ${inProgress
                  .slice(0, 3)
                  .map((video) => videoCardHtml(video, catalogProgress(video, progressMap), { compact: true }))
                  .join("")}
              </div>
            </section>`
          : ""
      }

      <section class="home-section" aria-labelledby="categories-title">
        <div class="section-heading">
          <div><span class="eyebrow">Explore your library</span><h2 id="categories-title">Categories</h2></div>
          <button type="button" class="text-action" id="browse-all">Browse all</button>
        </div>
        <div class="category-list">
          ${visibleSections
            .map((section) =>
              categoryRowHtml(section, categoryProgress(videos, progressMap, section.id))
            )
            .join("")}
        </div>
      </section>

      <section class="milestone-card" aria-labelledby="milestone-title">
        <div class="milestone-icon" aria-hidden="true">${esc(nextBadge?.icon || "✓")}</div>
        <div>
          <span class="eyebrow">${nextBadge ? "Next achievement" : "Achievements complete"}</span>
          <h2 id="milestone-title">${esc(nextBadge?.title || "Every badge unlocked")}</h2>
          <p>${
            nextBadge
              ? `${esc(nextBadge.description)} · ${nextBadge.current}/${nextBadge.goal}`
              : "You have reached every current milestone."
          }</p>
        </div>
        <button type="button" id="view-progress" aria-label="Open progress">›</button>
      </section>
      ${renderLooseAgentHtml()}
    `;

    bindSubscriptionSelect((next) => navigate(next ? `#/?sub=${encodeURIComponent(next)}` : "#/"));
    root.querySelectorAll("[data-home-status]").forEach((button) => {
      button.addEventListener("click", () =>
        navigate(
          browseHash({
            q: "",
            status: button.dataset.homeStatus,
            section: "all",
            sort: "smart",
            sub,
          })
        )
      );
    });
    root.querySelectorAll(".category-row").forEach((button) => {
      button.addEventListener("click", () =>
        navigate(
          browseHash({ q: "", status: "all", section: button.dataset.section, sort: "smart", sub })
        )
      );
    });
    document.getElementById("browse-all").addEventListener("click", () =>
      navigate(browseHash({ sub }))
    );
    document.getElementById("view-progress").addEventListener("click", () => navigate("#/progress"));
    document.getElementById("home-primary").addEventListener("click", () => {
      if (primaryVideo) openVideo(primaryVideo.slug);
      else navigate(browseHash({ q: "", status: "completed", section: "all", sort: "smart" }));
    });
    bindVideoCards();
    restoreReturnScroll();
  }

  function renderBrowse(state) {
    destroyPlayer();
    setChrome({
      title: "Browse",
      showBack: false,
      showTabs: false,
      activeTab: "browse",
      showNav: true,
    });
    currentVideo = null;
    currentInsights = null;
    const library = allVideos();
    const sub = knownSubscription(state.sub, library);
    const videos = bySubscription(library, sub);
    const progressMap = loadProgressMap();
    const validSections = new Set(["all", ...sections().map((section) => section.id)]);
    if (state.section && !validSections.has(state.section)) state.section = "";

    const totals = progressCounts(videos, progressMap);
    const q = state.q.trim().toLowerCase();
    let filtered = videos.filter((video) => matchesQuery(video, q));
    if (state.status !== "all") {
      filtered = filtered.filter(
        (video) => watchState(catalogProgress(video, progressMap)) === state.status
      );
    }
    if (state.section && state.section !== "all") {
      filtered = filtered.filter((video) => (video.section || "other") === state.section);
    }
    filtered = sortVideos(filtered, state.sort, progressMap);

    const showVideos = !!state.section || !!q;
    const selectedSection =
      state.section && state.section !== "all" ? sectionOf(state.section) : null;
    const statusOptions = [
      ["all", "All", totals.total],
      ["not-started", "Not started", totals.notStarted],
      ["in-progress", "In progress", totals.inProgress],
      ["completed", "Completed", totals.completed],
    ];
    const resultLabel = selectedSection
      ? `${selectedSection.title} · ${filtered.length} video${filtered.length === 1 ? "" : "s"}`
      : state.section === "all" || q
        ? `${filtered.length} video${filtered.length === 1 ? "" : "s"}`
        : "Choose a category";

    root.innerHTML = `
      <section class="browse-tools" aria-label="Browse controls">
        <label class="sr-only" for="browse-search">Search videos</label>
        <div class="search-field">
          <span aria-hidden="true">⌕</span>
          <input id="browse-search" type="search" placeholder="Search title, creator, or keyword"
            value="${esc(state.q)}" autocomplete="off" />
        </div>
        ${subscriptionSelectHtml(library, sub)}
        <div class="filter-row" aria-label="Watch status">
          ${statusOptions
            .map(
              ([value, label, count]) =>
                `<button type="button" class="filter-chip${state.status === value ? " active" : ""}"
                  data-status="${value}" aria-pressed="${state.status === value}">
                  ${label}<span>${count}</span>
                </button>`
            )
            .join("")}
        </div>
        <details class="add-video">
          <summary>Add a YouTube video</summary>
          <div class="url-bar">
            <label class="sr-only" for="url-input">YouTube URL</label>
            <input id="url-input" type="url" placeholder="Paste a YouTube link" autocomplete="off" />
            <button type="button" id="url-go" class="url-go">Open</button>
          </div>
        </details>
      </section>

      <div class="browse-result-head">
        <div>
          ${state.section ? `<button type="button" id="back-categories" class="back-link">← Categories</button>` : ""}
          <p class="result-label">${esc(resultLabel)}</p>
        </div>
        ${
          showVideos
            ? `<label class="sort-label">Sort
                <select id="sort-select">
                  <option value="smart"${state.sort === "smart" ? " selected" : ""}>Continue / newest</option>
                  <option value="updated"${state.sort === "updated" ? " selected" : ""}>Recently updated</option>
                  <option value="az"${state.sort === "az" ? " selected" : ""}>A–Z</option>
                </select>
              </label>`
            : ""
        }
      </div>

      ${
        showVideos
          ? `<div id="catalog-list" class="video-grid">
              ${
                filtered.length
                  ? filtered
                      .map((video) => videoCardHtml(video, catalogProgress(video, progressMap)))
                      .join("")
                  : `<div class="empty-state">
                      <div aria-hidden="true">⌕</div>
                      <h2>No videos match</h2>
                      <p>Try another status, category, or search.</p>
                      <button type="button" id="clear-filters" class="secondary-action">Clear filters</button>
                    </div>`
              }
            </div>`
          : `<div class="category-list browse-categories">
              <button type="button" class="category-row all-videos-row" data-section="all">
                <span class="category-icon all-icon" aria-hidden="true">≡</span>
                <span class="category-row-main">
                  <span class="category-row-title">All videos</span>
                  <span class="category-row-count">${totals.total} total · ${totals.inProgress} in progress · ${totals.completed} completed</span>
                </span>
                <span class="category-chevron" aria-hidden="true">›</span>
              </button>
              ${sections()
                .filter((section) => !sub || categoryProgress(videos, progressMap, section.id).total)
                .map((section) => {
                  const stats = categoryProgress(videos, progressMap, section.id);
                  const visible =
                    state.status === "all"
                      ? stats.total
                      : state.status === "completed"
                        ? stats.completed
                        : state.status === "in-progress"
                          ? stats.inProgress
                          : stats.notStarted;
                  return categoryRowHtml(section, stats, visible, state.status);
                })
                .join("")}
            </div>`
      }
    `;

    bindSubscriptionSelect((next) => updateBrowseState({ sub: next }));
    const input = document.getElementById("browse-search");
    input.addEventListener("input", () => {
      updateBrowseState({ q: input.value }, { replace: true, focusSearch: true });
    });
    input.addEventListener("keydown", (e) => {
      if (e.key !== "Enter") return;
      const id = extractAnyVideoId(input.value);
      if (id) {
        e.preventDefault();
        handleIncomingUrl(input.value);
      }
    });
    root.querySelectorAll("[data-status]").forEach((button) => {
      button.addEventListener("click", () => {
        const status = button.dataset.status;
        updateBrowseState({
          status,
          section: !state.section && status !== "all" ? "all" : state.section,
        });
      });
    });
    root.querySelectorAll(".category-row").forEach((button) => {
      button.addEventListener("click", () =>
        updateBrowseState({ section: button.dataset.section, q: "" })
      );
    });
    document.getElementById("back-categories")?.addEventListener("click", () =>
      updateBrowseState({ section: "", q: "" })
    );
    document.getElementById("sort-select")?.addEventListener("change", (event) =>
      updateBrowseState({ sort: event.target.value })
    );
    document.getElementById("clear-filters")?.addEventListener("click", () =>
      navigate("#/browse")
    );
    document.getElementById("url-go").addEventListener("click", () => {
      handleIncomingUrl(document.getElementById("url-input").value);
    });
    document.getElementById("url-input").addEventListener("keydown", (e) => {
      if (e.key === "Enter") handleIncomingUrl(e.target.value);
    });
    bindVideoCards();
    restoreReturnScroll();
  }

  function renderProgress() {
    destroyPlayer();
    setChrome({
      title: "Progress",
      showBack: false,
      showTabs: false,
      activeTab: "progress",
      showNav: true,
    });
    currentVideo = null;
    currentInsights = null;
    const videos = allVideos();
    const progressMap = loadProgressMap();
    const summary = learningSummary(videos, progressMap);
    const badges = achievements(summary);
    const levelPct = Math.round((summary.levelXp / XP_PER_LEVEL) * 100);
    const nextBadge = badges.find((badge) => !badge.unlocked);

    root.innerHTML = `
      <section class="level-card" aria-labelledby="level-title">
        <div class="level-orb" aria-hidden="true">${summary.level}</div>
        <div class="level-main">
          <span class="eyebrow">Current level</span>
          <h2 id="level-title">Level ${summary.level}</h2>
          <p>${summary.levelXp} / ${XP_PER_LEVEL} XP to level ${summary.level + 1}</p>
          ${completionBar(levelPct, `${summary.levelXp} of ${XP_PER_LEVEL} XP toward next level`)}
        </div>
        <strong>${summary.xp} XP</strong>
      </section>

      <div class="progress-stat-grid">
        <button type="button" data-progress-status="completed">
          <strong>${summary.completed}</strong><span>Completed</span>
        </button>
        <div><strong>${summary.streak}</strong><span>Day streak</span></div>
        <div><strong>${summary.exploredCategories}</strong><span>Categories</span></div>
      </div>

      <section class="progress-overview" aria-labelledby="overview-title">
        <div class="section-heading">
          <div><span class="eyebrow">Library progress</span><h2 id="overview-title">${summary.completionPct}% completed</h2></div>
          <strong>${summary.completed}/${summary.total}</strong>
        </div>
        ${completionBar(summary.completionPct, `${summary.completionPct}% of library completed`)}
        <div class="progress-metrics">
          <div><strong>${summary.inProgress}</strong><span>In progress</span></div>
          <div><strong>${summary.conceptsEncountered}</strong><span>Concepts encountered</span></div>
          <div><strong>${summary.activeDays}</strong><span>Active days</span></div>
        </div>
      </section>

      ${
        nextBadge
          ? `<section class="next-badge">
              <span class="milestone-icon" aria-hidden="true">${esc(nextBadge.icon)}</span>
              <div><span class="eyebrow">Next achievement</span><h2>${esc(nextBadge.title)}</h2>
              <p>${esc(nextBadge.description)} · ${nextBadge.current}/${nextBadge.goal}</p></div>
            </section>`
          : ""
      }

      <section class="home-section" aria-labelledby="badges-title">
        <div class="section-heading">
          <div><span class="eyebrow">Milestones</span><h2 id="badges-title">Achievements</h2></div>
          <span class="achievement-total">${badges.filter((badge) => badge.unlocked).length}/${badges.length}</span>
        </div>
        <div class="achievement-grid">
          ${badges
            .map(
              (badge) => `
                <article class="achievement-card${badge.unlocked ? " unlocked" : " locked"}">
                  <div class="achievement-icon" aria-hidden="true">${esc(badge.icon)}</div>
                  <h3>${esc(badge.title)}</h3>
                  <p>${esc(badge.description)}</p>
                  <span>${badge.unlocked ? "Unlocked" : `${badge.current}/${badge.goal}`}</span>
                </article>`
            )
            .join("")}
        </div>
      </section>

      <section class="home-section" aria-labelledby="sync-title">
        <div class="section-heading">
          <div><span class="eyebrow">Backup</span><h2 id="sync-title">Sync completed videos</h2></div>
        </div>
        <p class="local-note">Synced through these GitHub apps</p>
        <a class="secondary-action" href="/wiki-flashcards/insights/">Wiki Insights</a>
        <a class="secondary-action" href="/wiki-flashcards/">Wiki Flashcards</a>
        <a class="secondary-action" href="https://dong-xuyong.github.io/chinese-library/#library">Chinese Library</a>
      </section>

      <p class="local-note">Progress, XP, streaks, and badges are stored only in this browser.</p>
    `;
    root.querySelectorAll("[data-progress-status]").forEach((button) => {
      button.addEventListener("click", () =>
        navigate(
          browseHash({
            q: "",
            status: button.dataset.progressStatus,
            section: "all",
            sort: "smart",
          })
        )
      );
    });
    restoreReturnScroll();
  }

  function completedPayload() {
    const completed = {};
    for (const [id, rec] of Object.entries(loadProgressMap())) if (rec?.done) completed[id] = rec;
    return { app: "wiki-insights", version: 1, exportedAt: new Date().toISOString(), completed };
  }

  function exportCompleted() {
    const payload = completedPayload();
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(payload)], { type: "application/json" }));
    a.download = `wiki-insights-completed-${localDateKey()}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    toast(`Exported ${Object.keys(payload.completed).length} completed videos`);
  }

  /** Adds completions from a backup; never un-completes. Returns how many were new. */
  function applyCompleted(data) {
    if (!data || data.app !== "wiki-insights" || !data.completed || typeof data.completed !== "object") {
      throw new Error("This file is not a Wiki Insights backup");
    }
    const map = loadProgressMap();
    let added = 0;
    for (const [id, rec] of Object.entries(data.completed)) {
      if (!rec?.done || map[id]?.done) continue;
      map[id] = { t: Number(rec.t) || 0, updated: Number(rec.updated) || Date.now(), done: true };
      added += 1;
    }
    localStorage.setItem(PROGRESS_KEY, JSON.stringify(map));
    return added;
  }

  function importCompleted(text) {
    try {
      const added = applyCompleted(JSON.parse(text));
      toast(`Imported ${added} new completed video${added === 1 ? "" : "s"}`);
    } catch (e) {
      toast(e instanceof SyntaxError ? "Not a valid JSON file" : e.message);
      return;
    }
    renderProgress();
  }

  function safeHttpUrl(value) {
    if (typeof value !== "string" || !value) return "";
    try {
      const url = new URL(value);
      if (url.protocol !== "http:" && url.protocol !== "https:") return "";
      return url.href;
    } catch {
      return "";
    }
  }

  function normalizeAgentEntry(raw) {
    if (!raw || typeof raw !== "object") return null;
    const id = typeof raw.id === "string" ? raw.id : "";
    const at = typeof raw.at === "string" ? raw.at : "";
    const memberId = typeof raw.memberId === "string" ? raw.memberId : "";
    const kind = typeof raw.kind === "string" ? raw.kind : "";
    if (!AGENT_ID_RE.test(id) || !at || !memberId || !AGENT_KINDS.has(kind)) return null;
    const links = [];
    if (Array.isArray(raw.links)) {
      for (const link of raw.links) {
        if (!link || typeof link !== "object") continue;
        const url = safeHttpUrl(link.url);
        if (!url) continue;
        const label = typeof link.label === "string" && link.label.trim() ? link.label.trim() : url;
        links.push({ label, url });
      }
    }
    const insights = Array.isArray(raw.insights)
      ? raw.insights.filter((item) => typeof item === "string" && item.trim()).map((item) => item.trim())
      : [];
    const goals = Array.isArray(raw.goals)
      ? raw.goals.filter((item) => typeof item === "string" && item.trim()).map((item) => item.trim())
      : [];
    const conceptSlugs = Array.isArray(raw.conceptSlugs)
      ? raw.conceptSlugs.filter((item) => typeof item === "string" && AGENT_ID_RE.test(item))
      : [];
    const wikiPaths = Array.isArray(raw.wikiPaths)
      ? raw.wikiPaths.filter((item) => typeof item === "string" && item.trim()).map((item) => item.trim())
      : [];
    const score = typeof raw.score === "number" && raw.score >= 1 && raw.score <= 5 ? raw.score : null;
    return {
      id,
      at,
      memberId,
      kind,
      links,
      videoId: typeof raw.videoId === "string" ? raw.videoId : "",
      slug: typeof raw.slug === "string" ? raw.slug : "",
      title: typeof raw.title === "string" ? raw.title : "",
      channel: typeof raw.channel === "string" ? raw.channel : "",
      url: safeHttpUrl(raw.url),
      score,
      goals,
      reason: typeof raw.reason === "string" ? raw.reason.trim() : "",
      insights,
      conceptSlugs,
      wikiPaths,
    };
  }

  /** Union by id. Existing ids stay as first read; nothing is edited or dropped. */
  function unionAgentEntries(data) {
    if (!data || typeof data !== "object" || Array.isArray(data)) return 0;
    if (data.app && data.app !== AGENT_APP_ID) return 0;
    const incoming = Array.isArray(data.entries) ? data.entries : [];
    if (!incoming.length) return 0;
    const byId = new Map(agentEntries.map((entry) => [entry.id, entry]));
    let added = 0;
    const fresh = [];
    for (const raw of incoming) {
      const entry = normalizeAgentEntry(raw);
      if (!entry || byId.has(entry.id)) continue;
      byId.set(entry.id, entry);
      fresh.push(entry);
      added += 1;
    }
    if (!added) return 0;
    agentEntries = agentEntries.concat(fresh);
    return added;
  }

  function agentEntryMatches(entry, video) {
    if (!entry || !video) return false;
    if (entry.videoId && video.video_id && entry.videoId === video.video_id) return true;
    if (entry.slug && video.slug && entry.slug === video.slug) return true;
    return false;
  }

  function agentEntriesForVideo(video) {
    return agentEntries.filter((entry) => agentEntryMatches(entry, video));
  }

  function agentMarkerHtml() {
    return `<span class="agent-marker">added by agent</span>`;
  }

  function formatAgentWhen(at) {
    const date = new Date(at);
    if (Number.isNaN(date.getTime())) return "";
    return date.toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
  }

  function agentMetaHtml(entry) {
    const when = formatAgentWhen(entry.at);
    return `<p class="agent-meta">${esc(entry.memberId)} · ${esc(entry.kind)}${when ? ` · ${esc(when)}` : ""}</p>`;
  }

  function agentLinksHtml(entry) {
    if (!entry.links.length) return "";
    return `<div class="agent-links">${entry.links
      .map(
        (link) =>
          `<a href="${esc(link.url)}" target="_blank" rel="noopener noreferrer">${esc(link.label)}</a>`
      )
      .join("")}</div>`;
  }

  function agentDisplayText(value) {
    if (typeof value !== "string") return "";
    const text = value.replace(/\s+/g, " ").trim();
    return text && !isAgentPlaceholder(text) ? text : "";
  }

  function isAgentPlaceholder(text) {
    const normalized = text.trim().toLowerCase().replace(/\s+/g, " ").replace(/[.。]+$/, "");
    if (!normalized) return true;
    if (/^\((?:no|none|n\/a|na|empty|not available|unavailable)\b[^)]*\)$/.test(normalized)) return true;
    if (normalized === "no structured insights in report") return true;
    return /^(?:n\/a|na|none|null|undefined|empty|-|—|–)$/.test(normalized);
  }

  function agentDisplayList(items) {
    return (Array.isArray(items) ? items : []).map((item) => agentDisplayText(item)).filter(Boolean);
  }

  function agentEntryBody(entry, options = {}) {
    const bits = [];
    const title = options.omitTitle ? "" : agentDisplayText(entry.title);
    const channel = options.omitChannel ? "" : agentDisplayText(entry.channel);
    const reason = options.omitReason ? "" : agentDisplayText(entry.reason);
    const insights = agentDisplayList(entry.insights);
    const goals = agentDisplayList(entry.goals);
    const wikiPaths = agentDisplayList(entry.wikiPaths);
    if (title) bits.push(`<p class="agent-title">${esc(title)}</p>`);
    if (channel) bits.push(`<p>${esc(channel)}</p>`);
    if (entry.score) bits.push(`<p>Score ${esc(entry.score)}/5</p>`);
    if (reason) bits.push(`<p>${esc(reason)}</p>`);
    if (insights.length) {
      bits.push(`<ul class="key-list">${insights.map((item) => `<li>${esc(item)}</li>`).join("")}</ul>`);
    }
    if (goals.length) bits.push(`<p>${goals.map((goal) => esc(goal)).join(" · ")}</p>`);
    if (entry.conceptSlugs.length) {
      bits.push(
        `<div class="concept-grid">${entry.conceptSlugs
          .map(
            (slug) =>
              `<a class="concept-chip" href="${esc(
                `${FLASHCARDS_URL}#/c/${encodeURIComponent(slug)}`
              )}"><span class="concept-name">${esc(slug)}</span></a>`
          )
          .join("")}</div>`
      );
    }
    if (wikiPaths.length) {
      bits.push(
        `<ul class="key-list">${wikiPaths.map((path) => `<li><code>${esc(path)}</code></li>`).join("")}</ul>`
      );
    }
    return bits.join("");
  }

  function agentLooseLabel(entry) {
    const title = agentDisplayText(entry.title);
    if (title) return { label: title, omit: "title" };
    const reason = agentDisplayText(entry.reason);
    if (reason) return { label: reason, omit: "reason" };
    const channel = agentDisplayText(entry.channel);
    if (channel) return { label: channel, omit: "channel" };
    return { label: entry.kind || "Note", omit: "" };
  }

  function agentLooseHasContent(entry) {
    return Boolean(
      agentDisplayText(entry.title) ||
        agentDisplayText(entry.channel) ||
        entry.score ||
        agentDisplayText(entry.reason) ||
        agentDisplayList(entry.insights).length ||
        agentDisplayList(entry.goals).length ||
        entry.conceptSlugs.length ||
        agentDisplayList(entry.wikiPaths).length ||
        entry.links.length
    );
  }

  function agentLooseNoteHtml(entry) {
    const { label, omit } = agentLooseLabel(entry);
    const body = agentEntryBody(entry, {
      omitTitle: true,
      omitReason: omit === "reason",
      omitChannel: omit === "channel",
    });
    const links = agentLinksHtml(entry);
    return `<details class="agent-entry agent-note">
      <summary class="agent-title"><span class="agent-note-label">${esc(label)}</span><span class="agent-chevron" aria-hidden="true"></span></summary>
      <div class="agent-note-body">${agentMetaHtml(entry)}${body}${links}</div>
    </details>`;
  }

  function renderLooseAgentHtml() {
    const library = allVideos();
    const loose = agentEntries.filter(
      (entry) => agentLooseHasContent(entry) && !library.some((video) => agentEntryMatches(entry, video))
    );
    if (!loose.length) return "";
    return `<section class="home-section" aria-labelledby="agent-loose-title">
      <details class="agent-fold">
        <summary class="agent-fold-summary">
          <span class="eyebrow">Not in the library</span>
          <h2 id="agent-loose-title">Agent notes (${loose.length}) <span class="agent-chevron" aria-hidden="true"></span>${agentMarkerHtml()}</h2>
        </summary>
        <div class="agent-fold-body">
          ${loose.map((entry) => agentLooseNoteHtml(entry)).join("")}
        </div>
      </details>
    </section>`;
  }

  function refreshAgentNotes() {
    const current = parseRoute();
    if (current.name === "detail") return;
    const y = window.scrollY;
    route().then(() => window.scrollTo({ top: y, behavior: "auto" }));
  }

  /**
   * Read-only. A missing or empty side file adds nothing and raises no error.
   * Never passed to GhSync.save or GhSync.load.
   */
  function addedTodayHtml() {
    const api = window.WikiInsightsAdded;
    if (!api || !agentInsightsReady) return "";
    return `<p class="added-today">${esc(api.addedTodayText(api.countIngestedToday(agentLoadedEntries)))}</p>`;
  }

  function readAgentInsights() {
    if (!window.GhSync || typeof GhSync.read !== "function") return Promise.resolve(0);
    return GhSync.read(AGENT_APP_ID).then(
      (data) => {
        if (data && typeof data === "object" && !Array.isArray(data) && Array.isArray(data.entries)) {
          agentLoadedEntries = data.entries;
          agentInsightsReady = true;
        }
        return unionAgentEntries(data);
      },
      () => 0
    );
  }

  function githubSync(mode) {
    if (!window.GhSync) return toast("GitHub sync unavailable");
    const run =
      mode === "save"
        ? GhSync.save("wiki-insights", completedPayload, applyCompleted)
        : GhSync.load("wiki-insights", applyCompleted);
    const agent = readAgentInsights();
    run.then(
      (msg) => agent.then(() => {
        toast(msg);
        renderProgress();
      }),
      (err) => agent.then(() => toast(err.message))
    );
  }

  /* Wiki Stories: read-only, from wiki-stories/ in progress-sync via GhSync.readRaw/readBlob. */
  function storyAutoplay() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORIES_KEY) || "{}");
      return saved.autoplay !== false;
    } catch {
      return true;
    }
  }

  function setStoryAutoplay(on) {
    try {
      localStorage.setItem(STORIES_KEY, JSON.stringify({ autoplay: !!on }));
    } catch {
      /* Storage may be unavailable. */
    }
    document.querySelectorAll("[data-story-autoplay]").forEach((input) => {
      input.checked = !!on;
    });
  }

  function storyParagraphs(text) {
    if (window.DeliveryCues) {
      return DeliveryCues.renderStoryHtml(text, { showCues: storyCuesVisible() });
    }
    return String(text || "")
      .split(/\n\s*\n/)
      .map((p) => p.trim())
      .filter(Boolean)
      .map((p) => `<p>${esc(p).replace(/\n/g, "<br />")}</p>`)
      .join("");
  }

  function storyCueIds(lessons, { openOnly = false } = {}) {
    if (!window.DeliveryCues) return [];
    const texts = [];
    (lessons || []).forEach((lesson) => {
      texts.push(lesson.story || "", lesson.lesson || "");
    });
    if (openOnly) {
      const openTexts = [];
      storyLessons.forEach((entry, key) => {
        if (storyState?.open[key]) openTexts.push(entry.lesson.story || entry.lesson.lesson || "");
      });
      if (openTexts.length) return DeliveryCues.collectCues(openTexts);
    }
    return DeliveryCues.collectCues(texts);
  }

  function storyCueBarHtml(lessons) {
    const ids = storyCueIds(lessons);
    if (!ids.length) return "";
    const on = storyCuesVisible();
    return `<div class="cue-bar" data-cue-bar>
      <label class="cue-toggle">
        <input type="checkbox" data-cues-toggle${on ? " checked" : ""} />
        <span>Show cues</span>
      </label>
      <div class="cue-legend-slot">${on ? DeliveryCues.legendHtml(ids) : ""}</div>
    </div>`;
  }

  function hideCueTooltip() {
    const tip = document.getElementById("cue-tooltip");
    if (!tip) return;
    tip.hidden = true;
    tip.classList.add("hidden");
    tip.replaceChildren();
    document.querySelectorAll(".cue-span[aria-expanded='true'], .cue-point[aria-expanded='true']").forEach((el) => {
      el.setAttribute("aria-expanded", "false");
      el.removeAttribute("aria-describedby");
    });
  }

  function showCueTooltip(button) {
    const tip = document.getElementById("cue-tooltip");
    if (!tip || !window.DeliveryCues) return;
    const model = DeliveryCues.tooltipModel(button.dataset.cue, button.dataset.note || "");
    if (!model) return;
    const already = button.getAttribute("aria-expanded") === "true";
    hideCueTooltip();
    if (already) return;
    const name = document.createElement("strong");
    name.className = "cue-tooltip-name";
    name.textContent = `${model.symbol} ${model.name}`;
    const meaning = document.createElement("p");
    meaning.className = "cue-tooltip-meaning";
    meaning.textContent = model.meaning;
    tip.append(name, meaning);
    if (model.splitNote && (model.action || model.reason)) {
      if (model.action) {
        const action = document.createElement("p");
        action.className = "cue-tooltip-note";
        action.textContent = `Action: ${model.action}`;
        tip.append(action);
      }
      if (model.reason) {
        const reason = document.createElement("p");
        reason.className = "cue-tooltip-note";
        reason.textContent = `Reason: ${model.reason}`;
        tip.append(reason);
      }
    } else if (model.note) {
      const note = document.createElement("p");
      note.className = "cue-tooltip-note";
      note.textContent = model.note;
      tip.append(note);
    }
    tip.hidden = false;
    tip.classList.remove("hidden");
    button.setAttribute("aria-expanded", "true");
    button.setAttribute("aria-describedby", "cue-tooltip");
    const rect = button.getBoundingClientRect();
    const tipRect = tip.getBoundingClientRect();
    const left = Math.min(
      Math.max(8, rect.left),
      Math.max(8, window.innerWidth - tipRect.width - 8)
    );
    let top = rect.bottom + 8;
    if (top + tipRect.height > window.innerHeight - 8) top = Math.max(8, rect.top - tipRect.height - 8);
    tip.style.left = `${left}px`;
    tip.style.top = `${top}px`;
  }

  function paintCueChrome() {
    document.body.classList.toggle("cues-off", !storyCuesVisible());
    document.querySelectorAll("[data-cue-bar]").forEach((bar) => {
      const scope = bar.closest(".stories-page, .story-section") || document;
      const lessons = [];
      scope.querySelectorAll(".story-row[data-story-key]").forEach((row) => {
        const entry = storyLessons.get(row.dataset.storyKey);
        if (entry) lessons.push(entry.lesson);
      });
      const ids = storyCueIds(lessons, { openOnly: true });
      const slot = bar.querySelector(".cue-legend-slot");
      const toggle = bar.querySelector("[data-cues-toggle]");
      if (toggle) toggle.checked = storyCuesVisible();
      if (slot) slot.innerHTML = storyCuesVisible() && ids.length ? DeliveryCues.legendHtml(ids) : "";
      bar.hidden = !ids.length && !scope.querySelector("[data-cue]");
    });
  }

  function repaintStoryTexts() {
    hideCueTooltip();
    document.querySelectorAll(".story-row[data-story-key]").forEach((row) => {
      const entry = storyLessons.get(row.dataset.storyKey);
      const box = row.querySelector(".story-text");
      if (!box || !entry) return;
      box.innerHTML = storyParagraphs(entry.lesson.story) || storyParagraphs(entry.lesson.lesson);
    });
    paintCueChrome();
  }

  function setStoryCuesVisible(on) {
    try {
      localStorage.setItem(CUES_KEY, on ? "1" : "0");
    } catch {
      /* Storage may be unavailable. */
    }
    document.querySelectorAll("[data-cues-toggle]").forEach((input) => {
      input.checked = !!on;
    });
    repaintStoryTexts();
  }

  function storyAutoplayHtml() {
    return `<label class="story-autoplay">
      <input type="checkbox" data-story-autoplay${storyAutoplay() ? " checked" : ""} />
      <span class="story-switch" aria-hidden="true"></span>
      <span>Autoplay next</span>
    </label>`;
  }

  const STORY_PLAY_ICON = `<svg class="icon-play" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.2-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5Z" fill="currentColor"/></svg>`;
  const STORY_PAUSE_ICON = `<svg class="icon-pause" viewBox="0 0 24 24" aria-hidden="true"><rect x="6.5" y="5" width="4" height="14" rx="1.2" fill="currentColor"/><rect x="13.5" y="5" width="4" height="14" rx="1.2" fill="currentColor"/></svg>`;

  function storyLessonHtml(story, lesson) {
    const key = WikiStories.storyKey(story.slug, lesson.n);
    const id = `story-${story.slug.replace(/[^A-Za-z0-9_-]/g, "_")}-${lesson.n}`;
    const title = plainStoryText(lesson.title);
    const lessonLine = plainStoryText(lesson.lesson);
    const takeaway = plainStoryText(lesson.takeaway);
    const phrase = plainStoryText(lesson.phraseToSteal);
    const tags = lesson.lifeTags.length
      ? `<div class="story-tags">${lesson.lifeTags
          .map((tag) => `<span class="story-tag">${esc(plainStoryText(tag))}</span>`)
          .join("")}</div>`
      : "";
    return `
      <li class="story-row" data-story-key="${esc(key)}">
        <div class="story-head">
          <button type="button" class="story-toggle" aria-expanded="false" aria-controls="${id}-body">
            <span class="story-num" aria-hidden="true">${lesson.n}</span>
            <span class="story-main">
              <span class="story-title">${esc(title)}</span>
              ${lessonLine ? `<span class="story-lesson">${esc(lessonLine)}</span>` : ""}
            </span>
            <span class="story-chevron" aria-hidden="true"></span>
          </button>
          <button type="button" class="story-play" data-story-play aria-label="Play lesson ${lesson.n}: ${esc(
            title
          )}">${STORY_PLAY_ICON}${STORY_PAUSE_ICON}</button>
        </div>
        <div class="story-progress">
          <div class="story-progress-inner">
            <div class="story-progress-row">
              <div class="story-bar" role="slider" tabindex="-1" aria-label="Seek lesson ${lesson.n}"
                aria-valuemin="0" aria-valuemax="0" aria-valuenow="0" aria-valuetext="0:00">
                <span class="story-bar-fill"></span>
              </div>
              <span class="story-time" aria-hidden="true">0:00</span>
            </div>
          </div>
        </div>
        <div class="story-body" id="${id}-body" inert aria-hidden="true">
          <div class="story-body-inner">
            <div class="story-body-content">
              ${takeaway ? `<p class="story-takeaway"><strong>${esc(takeaway)}</strong></p>` : ""}
              <div class="story-text">${storyParagraphs(lesson.story) || storyParagraphs(lesson.lesson)}</div>
              ${
                phrase
                  ? `<figure class="story-phrase"><figcaption class="eyebrow">Phrase to steal</figcaption><blockquote>${esc(
                      phrase
                    )}</blockquote></figure>`
                  : ""
              }
              ${tags}
            </div>
          </div>
        </div>
      </li>`;
  }

  function registerStory(story) {
    const order = story.lessons.map((lesson) => WikiStories.storyKey(story.slug, lesson.n));
    story.lessons.forEach((lesson, index) => {
      storyLessons.set(order[index], { story, lesson, order });
    });
  }

  function storyListHtml(story) {
    registerStory(story);
    return `<ol class="story-list">${story.lessons.map((lesson) => storyLessonHtml(story, lesson)).join("")}</ol>`;
  }

  function storyDuration(key) {
    if (storyState.current === key && storyState.duration) return storyState.duration;
    return storyLessons.get(key)?.lesson.durationSec || 0;
  }

  function paintStoryProgress(row) {
    const key = row.dataset.storyKey;
    const current = storyState.current === key;
    const duration = storyDuration(key);
    const time = current ? Math.min(storyState.time, duration || storyState.time) : 0;
    const pct = duration ? Math.min(100, (time / duration) * 100) : 0;
    const fill = row.querySelector(".story-bar-fill");
    if (fill) fill.style.width = `${pct}%`;
    const bar = row.querySelector(".story-bar");
    if (bar) {
      bar.setAttribute("aria-valuemax", String(Math.round(duration)));
      bar.setAttribute("aria-valuenow", String(Math.round(time)));
      bar.setAttribute("aria-valuetext", WikiStories.formatTime(time));
      bar.tabIndex = current ? 0 : -1;
    }
    const label = row.querySelector(".story-time");
    if (label) {
      label.textContent = duration
        ? `${WikiStories.formatTime(time)} / ${WikiStories.formatTime(duration)}`
        : WikiStories.formatTime(time);
    }
  }

  function paintStoryRow(row) {
    const key = row.dataset.storyKey;
    const entry = storyLessons.get(key);
    const open = !!storyState.open[key];
    const current = storyState.current === key;
    const status = current ? storyState.status : "idle";
    const playing = status === "playing";
    const loading = status === "loading" || status === "resuming";
    const missing = storyState.failed[key] === "missing";
    row.classList.toggle("is-open", open);
    row.classList.toggle("is-current", current);
    row.classList.toggle("is-playing", playing);
    row.classList.toggle("is-loading", loading);
    row.classList.toggle("is-missing", missing);
    row.querySelector(".story-toggle")?.setAttribute("aria-expanded", String(open));
    const body = row.querySelector(".story-body");
    if (body) {
      body.inert = !open;
      body.setAttribute("aria-hidden", String(!open));
    }
    const button = row.querySelector("[data-story-play]");
    if (button && entry) {
      const verb = playing || loading ? "Pause" : current ? "Resume" : "Play";
      button.setAttribute("aria-label", `${verb} lesson ${entry.lesson.n}: ${plainStoryText(entry.lesson.title)}`);
      button.title = missing ? "Audio isn't ready yet" : verb;
      button.setAttribute("aria-pressed", String(playing || loading));
      button.setAttribute("aria-busy", String(loading));
    }
    paintStoryProgress(row);
  }

  function paintStories() {
    root.querySelectorAll(".story-row[data-story-key]").forEach(paintStoryRow);
    paintStoryMediaSession();
    paintCueChrome();
  }

  function paintStoryMediaSession() {
    if (!("mediaSession" in navigator)) return;
    const entry = storyState.current ? storyLessons.get(storyState.current) : null;
    try {
      if (!entry) {
        navigator.mediaSession.playbackState = "none";
        return;
      }
      if (typeof MediaMetadata === "function") {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: plainStoryText(entry.lesson.title),
          artist: entry.story.channel || "Wiki Stories",
          album: entry.story.videoTitle || "Wiki Stories",
        });
      }
      navigator.mediaSession.playbackState = storyState.status === "playing" ? "playing" : "paused";
    } catch {
      /* Media Session is optional. */
    }
  }

  function currentStoryRow() {
    if (!storyState.current) return null;
    return [...root.querySelectorAll(".story-row[data-story-key]")].find(
      (row) => row.dataset.storyKey === storyState.current
    );
  }

  function ensureStoryAudio() {
    if (storyAudio) return storyAudio;
    storyAudio = new Audio();
    storyAudio.preload = "auto";
    storyAudio.addEventListener("playing", () => {
      storyDispatch({ type: "playing", key: storyAudioKey, duration: storyAudio.duration });
    });
    storyAudio.addEventListener("pause", () => {
      if (!storyAudio.paused || storyAudio.ended) return;
      storyDispatch({ type: "paused", key: storyAudioKey });
    });
    storyAudio.addEventListener("timeupdate", () => {
      if (storyState.current !== storyAudioKey) return;
      storyState = WikiStories.reduce(storyState, {
        type: "progress",
        key: storyAudioKey,
        time: storyAudio.currentTime,
        duration: storyAudio.duration,
      });
      const row = currentStoryRow();
      if (row) paintStoryProgress(row);
    });
    storyAudio.addEventListener("ended", () => {
      const entry = storyLessons.get(storyAudioKey);
      storyDispatch({
        type: "ended",
        key: storyAudioKey,
        order: entry ? entry.order : [],
        autoplay: storyAutoplay(),
      });
    });
    storyAudio.addEventListener("error", () => {
      if (!storyAudioKey || !storyAudio.getAttribute("src")) return;
      storyDispatch({ type: "fail", key: storyAudioKey, reason: "error" });
      toast("Couldn't play this audio");
    });
    if ("mediaSession" in navigator) {
      const press = () => storyState.current && storyDispatch({ type: "press", key: storyState.current });
      const handlers = {
        play: press,
        pause: press,
        nexttrack: () => {
          const entry = storyLessons.get(storyState.current);
          const next = entry && WikiStories.nextKey(entry.order, storyState.current, storyState.failed);
          if (next) storyDispatch({ type: "press", key: next, duration: storyLessons.get(next)?.lesson.durationSec });
        },
      };
      Object.entries(handlers).forEach(([action, handler]) => {
        try {
          navigator.mediaSession.setActionHandler(action, handler);
        } catch {
          /* Unsupported action. */
        }
      });
    }
    return storyAudio;
  }

  function pauseVideoPlayers() {
    try {
      if (ytPlayer && typeof ytPlayer.pauseVideo === "function") ytPlayer.pauseVideo();
    } catch {
      /* Player not ready. */
    }
    if (biliVideo && !biliVideo.paused) biliVideo.pause();
  }

  function startStoryAudio(key) {
    const entry = storyLessons.get(key);
    if (!entry || !storyStore) {
      storyDispatch({ type: "fail", key, reason: "missing" });
      return;
    }
    const audio = ensureStoryAudio();
    pauseVideoPlayers();
    storyStore.audioUrl(entry.lesson).then(
      (url) => {
        if (storyState.current !== key) return;
        if (!url) {
          storyDispatch({ type: "fail", key, reason: "missing" });
          toast("Audio isn't ready yet");
          return;
        }
        storyAudioKey = key;
        if (audio.getAttribute("src") !== url) audio.src = url;
        audio.currentTime = 0;
        if (storyState.status !== "loading") return;
        audio.play().catch(() => storyDispatch({ type: "paused", key }));
      },
      () => {
        if (storyState.current !== key) return;
        storyDispatch({ type: "fail", key, reason: "error" });
        toast("Couldn't load this audio");
      }
    );
  }

  function storyDispatch(action) {
    if (!storyState) return;
    const prev = storyState;
    storyState = WikiStories.reduce(prev, action);
    const next = storyState;
    if (next.current !== prev.current) {
      if (storyAudio && !storyAudio.paused) storyAudio.pause();
      if (next.current && next.status === "loading") startStoryAudio(next.current);
    } else if (next.current) {
      if (next.status === "paused" && prev.status !== "paused" && storyAudio && !storyAudio.paused) {
        storyAudio.pause();
      } else if (next.status === "resuming" && prev.status !== "resuming") {
        if (storyAudioKey === next.current && storyAudio?.getAttribute("src")) {
          pauseVideoPlayers();
          storyAudio.play().catch(() => storyDispatch({ type: "paused", key: next.current }));
        } else {
          storyState = { ...storyState, status: "loading" };
          startStoryAudio(next.current);
        }
      }
    }
    if (prev !== storyState) paintStories();
  }

  function stopStoryAudio() {
    if (!storyState || !storyState.current) return;
    if (storyAudio && !storyAudio.paused) storyAudio.pause();
    storyDispatch({ type: "stop" });
  }

  function seekStory(row, ratio) {
    const key = row.dataset.storyKey;
    if (!storyAudio || storyState.current !== key || storyAudioKey !== key) return;
    const duration = storyAudio.duration || storyDuration(key);
    if (!duration) return;
    storyAudio.currentTime = Math.max(0, Math.min(duration, ratio * duration));
  }

  function bindStoryLists(scope) {
    if (!scope || scope.dataset.storyBound) return;
    scope.dataset.storyBound = "1";
    scope.addEventListener("click", (event) => {
      const cue = event.target.closest(".cue-span, .cue-point");
      if (cue) {
        event.preventDefault();
        showCueTooltip(cue);
        return;
      }
      const row = event.target.closest(".story-row[data-story-key]");
      if (!row) return;
      const key = row.dataset.storyKey;
      if (event.target.closest(".story-toggle")) {
        storyDispatch({ type: "toggle", key });
        return;
      }
      if (event.target.closest("[data-story-play]")) {
        storyDispatch({ type: "press", key, duration: storyLessons.get(key)?.lesson.durationSec });
        return;
      }
      const bar = event.target.closest(".story-bar");
      if (bar) {
        const rect = bar.getBoundingClientRect();
        if (rect.width) seekStory(row, (event.clientX - rect.left) / rect.width);
      }
    });
    scope.addEventListener("keydown", (event) => {
      const bar = event.target.closest(".story-bar");
      if (!bar || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
      const row = bar.closest(".story-row");
      const duration = storyDuration(row.dataset.storyKey);
      if (!duration || !storyAudio) return;
      const now = storyAudio.currentTime;
      const target =
        event.key === "Home" ? 0 : event.key === "End" ? duration : now + (event.key === "ArrowRight" ? 5 : -5);
      seekStory(row, target / duration);
      event.preventDefault();
    });
    scope.addEventListener("change", (event) => {
      if (event.target.matches("[data-story-autoplay]")) setStoryAutoplay(event.target.checked);
      if (event.target.matches("[data-cues-toggle]")) setStoryCuesVisible(event.target.checked);
    });
  }

  function storyEntryForVideo(entries, video) {
    return (
      entries.find((entry) => entry.slug === video.slug) ||
      (video.video_id ? entries.find((entry) => entry.videoId && entry.videoId === video.video_id) : null) ||
      null
    );
  }

  // ---- Topic chapters (data/chapters/, see wiki-insights CHAPTERS.md) ----
  function stopChaptersTimer() {
    if (chaptersTimer) clearInterval(chaptersTimer);
    chaptersTimer = null;
  }

  function loadChaptersIndex() {
    if (!chaptersIndexPromise) {
      chaptersIndexPromise = fetch(`${DATA_BASE}chapters/index.json?v=${ASSET_VERSION}`, { cache: "no-cache" })
        .then((res) => (res.ok ? res.json() : null))
        .catch(() => null);
    }
    return chaptersIndexPromise;
  }

  async function loadChapters(videoId) {
    const index = await loadChaptersIndex();
    if (index && typeof index === "object" && !(videoId in index)) return [];
    try {
      const res = await fetch(
        `${DATA_BASE}chapters/${encodeURIComponent(videoId)}.json?v=${ASSET_VERSION}`,
        { cache: "no-cache" }
      );
      if (!res.ok) return [];
      return window.InsightsChapters.normalize(await res.json());
    } catch {
      return [];
    }
  }

  function playerCurrentTime(videoId) {
    try {
      if (ytPlayer && ytPlayerVideoId === videoId && typeof ytPlayer.getCurrentTime === "function") {
        return ytPlayer.getCurrentTime();
      }
    } catch {
      /* not ready */
    }
    if (biliVideo && biliVideoId === videoId) return biliVideo.currentTime;
    return null;
  }

  /** Seek the in-page player; false when there is no usable player (the link then opens the watch URL). */
  function seekPlayerTo(videoId, seconds) {
    if (ytPlayer && ytPlayerVideoId === videoId && typeof ytPlayer.seekTo === "function") {
      try {
        ytPlayer.seekTo(seconds, true);
        if (typeof ytPlayer.playVideo === "function") ytPlayer.playVideo();
        return true;
      } catch {
        return false;
      }
    }
    if (biliVideo && biliVideoId === videoId) {
      biliVideo.currentTime = seconds;
      const p = biliVideo.play();
      if (p && typeof p.catch === "function") p.catch(() => {});
      return true;
    }
    return false;
  }

  function paintCurrentChapter(section, chapters, videoId) {
    const t = playerCurrentTime(videoId);
    if (t == null) return;
    const idx = window.InsightsChapters.currentIndex(chapters, t);
    section.querySelectorAll(".chapter-row").forEach((row) => {
      const on = Number(row.dataset.ch) === idx;
      row.classList.toggle("is-current", on);
      if (on) row.setAttribute("aria-current", "true");
      else row.removeAttribute("aria-current");
    });
  }

  async function mountChapters(v) {
    const section = document.getElementById("chapters-section");
    if (!section || !window.InsightsChapters) return;
    const chapters = await loadChapters(v.video_id);
    if (currentVideo?.slug !== v.slug || !section.isConnected || !chapters.length) return;
    section.innerHTML = window.InsightsChapters.sectionHtml(chapters, {
      platform: v.platform,
      videoId: v.video_id,
    });
    section.hidden = false;
    section.addEventListener("click", (e) => {
      const more = e.target.closest("[data-chapters-more]");
      if (more) {
        section.querySelectorAll(".chapter-item[hidden]").forEach((li) => (li.hidden = false));
        more.remove();
        return;
      }
      const row = e.target.closest(".chapter-row");
      if (!row) return;
      const start = Number(row.dataset.start) || 0;
      if (seekPlayerTo(v.video_id, start)) {
        e.preventDefault();
        section.querySelectorAll(".chapter-row").forEach((r) => r.classList.toggle("is-current", r === row));
        document.querySelector(".player-wrap")?.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    });
    stopChaptersTimer();
    chaptersTimer = setInterval(() => {
      if (!section.isConnected) return stopChaptersTimer();
      paintCurrentChapter(section, chapters, v.video_id);
    }, 1000);
  }

  async function mountStorySection(video) {
    const section = document.getElementById("story-section");
    if (!section || !storyStore) return;
    const index = await storyStore.loadIndex();
    const entry = index.status === "ok" ? storyEntryForVideo(index.entries, video) : null;
    if (!entry) return;
    let story = null;
    try {
      story = await storyStore.loadStory(entry.slug);
    } catch {
      story = null;
    }
    if (!story || currentVideo?.slug !== video.slug || !section.isConnected) return;
    section.innerHTML = `
      <div class="story-heading">
        <div>
          <span class="eyebrow">${story.lessons.length} lesson${story.lessons.length === 1 ? "" : "s"} · tap to read, play to listen</span>
          <h2 id="story-title" class="section-title">Story</h2>
        </div>
        ${storyAutoplayHtml()}
      </div>
      ${storyCueBarHtml(story.lessons)}
      ${storyListHtml(story)}`;
    section.hidden = false;
    bindStoryLists(section);
    paintStories();
  }

  function storiesEmptyHtml(result) {
    const hint =
      result.status === "no-token"
        ? `Connect GitHub sync in <a href="${esc(FLASHCARDS_URL)}">Cards</a> to load them on this device.`
        : result.status === "error"
          ? "GitHub could not be reached just now."
          : "Each new video gets a short story per lesson, with audio to listen to.";
    return `
      <div class="empty-state story-empty">
        <div aria-hidden="true">🎧</div>
        <h2>Stories appear here for new insights</h2>
        <p>${hint}</p>
        ${result.status === "error" ? `<button type="button" class="secondary-action" id="stories-retry">Try again</button>` : ""}
      </div>`;
  }

  function storyGroupHtml(entry, story) {
    const video = allVideos().find((v) => v.slug === entry.slug) || null;
    const title = plainStoryText(story?.videoTitle || video?.title || entry.slug);
    const meta = [story?.channel || (video ? creatorLabel(video.creator) : ""), formatUpdated(entry.generatedAt)]
      .filter(Boolean)
      .join(" · ");
    const headingId = `story-group-${entry.slug.replace(/[^A-Za-z0-9_-]/g, "_")}`;
    return `
      <section class="story-group" aria-labelledby="${headingId}">
        <div class="story-group-head">
          <div>
            ${meta ? `<span class="eyebrow">${esc(meta)}</span>` : ""}
            <h2 id="${headingId}">${esc(title)}</h2>
          </div>
          ${
            video
              ? `<button type="button" class="text-action" data-open-video="${esc(video.slug)}">Video</button>`
              : ""
          }
        </div>
        ${story ? storyListHtml(story) : `<div class="missing-insights">This story is not available right now.</div>`}
      </section>`;
  }

  async function renderStories() {
    destroyPlayer();
    setChrome({ title: "Stories", showBack: false, showTabs: false, activeTab: "stories", showNav: true });
    currentVideo = null;
    currentInsights = null;
    if (!root.querySelector(".stories-page")) root.innerHTML = `<div class="empty">Loading stories…</div>`;
    const result = storyStore
      ? await storyStore.loadIndex()
      : { status: "no-token", entries: [] };
    if (parseRoute().name !== "stories") return;
    if (result.status !== "ok") {
      root.innerHTML = storiesEmptyHtml(result);
      document.getElementById("stories-retry")?.addEventListener("click", () => {
        storyStore.loadIndex({ refresh: true }).then(() => route());
      });
      return;
    }
    const entries = result.entries.slice(0, storyPageLimit);
    const stories = await Promise.all(entries.map((entry) => storyStore.loadStory(entry.slug).catch(() => null)));
    if (parseRoute().name !== "stories") return;
    const lessonTotal = result.entries.reduce((sum, entry) => sum + entry.lessons, 0);
    const y = window.scrollY;
    const rerender = !!root.querySelector(".stories-page");
    root.innerHTML = `
      <div class="stories-page">
        <section class="stories-hero" aria-labelledby="stories-title">
          <span class="eyebrow">Listen and remember</span>
          <h2 id="stories-title">${result.entries.length} ${result.entries.length === 1 ? "video" : "videos"} · ${lessonTotal} ${
            lessonTotal === 1 ? "lesson" : "lessons"
          }</h2>
          <p>Tap a lesson to read its story. Press play to listen.</p>
          ${storyAutoplayHtml()}
        </section>
        ${storyCueBarHtml(stories.flatMap((story) => story?.lessons || []))}
        ${entries.map((entry, i) => storyGroupHtml(entry, stories[i])).join("")}
        ${
          result.entries.length > entries.length
            ? `<button type="button" class="secondary-action stories-more" id="stories-more">Show older stories</button>`
            : ""
        }
      </div>`;
    const page = root.querySelector(".stories-page");
    bindStoryLists(page);
    page.querySelectorAll("[data-open-video]").forEach((button) => {
      button.addEventListener("click", () => openVideo(button.dataset.openVideo));
    });
    document.getElementById("stories-more")?.addEventListener("click", () => {
      storyPageLimit += STORIES_PAGE;
      renderStories();
    });
    paintStories();
    if (rerender) window.scrollTo({ top: y, behavior: "auto" });
    else restoreReturnScroll();
  }

  function qaLead(marker) {
    const value = String(marker || "").trim();
    if (!value) return `<span class="emoji" aria-hidden="true">💡</span>`;
    if (/^[A-Za-z][A-Za-z0-9][A-Za-z0-9 +/&-]{0,18}$/.test(value)) {
      return `<span class="qa-tag">${esc(value)}</span>`;
    }
    return `<span class="emoji" aria-hidden="true">${esc(value)}</span>`;
  }

  function renderInsightsHtml(pack) {
    if (!pack || !pack.sections || !pack.sections.length) {
      return `<div class="missing-insights">Insights pack not available yet. Check the Summary tab.</div>`;
    }
    return pack.sections
      .map((sec, sectionIndex) => {
        const items = (sec.items || [])
          .map((it, itemIndex) => {
            const answerId = `qa-a-${sectionIndex}-${itemIndex}`;
            return `
        <div class="qa-block">
          <button type="button" class="qa-q" aria-expanded="false" aria-controls="${answerId}">
            ${qaLead(it.e)}
            <span class="qa-q-text"><span class="label">Q:</span> ${rich(it.q)}<span class="qa-hint">Tap to reveal</span></span>
          </button>
          <div class="qa-a" id="${answerId}" hidden><span class="label">A:</span> ${rich(it.a)}</div>
        </div>`;
          })
          .join("");
        return `
      <details class="qa-section" open>
        <summary class="qa-section-summary">
          <span class="section-title">${esc(sec.title)}</span>
          <span class="fold-chevron" aria-hidden="true"></span>
        </summary>
        <div class="qa-section-body">${items}</div>
      </details>`;
      })
      .join("");
  }

  function bindQaReveal(scope) {
    scope.querySelectorAll(".qa-q").forEach((button) => {
      button.addEventListener("click", () => {
        const answer = document.getElementById(button.getAttribute("aria-controls"));
        if (!answer) return;
        const willOpen = answer.hasAttribute("hidden");
        answer.toggleAttribute("hidden", !willOpen);
        button.setAttribute("aria-expanded", String(willOpen));
      });
    });
  }

  function renderConceptsHtml(v) {
    const list = v.concepts || [];
    if (!list.length) {
      return `<div class="missing-insights">${
        v.local
          ? "Local videos have no wiki concepts yet. Ingest it into the vault to get flashcards."
          : "No concepts linked to this video yet. Add a <code>## Sources</code> entry on a concept page."
      }</div>`;
    }
    const studyUrl = `${FLASHCARDS_URL}#/v/${encodeURIComponent(v.slug)}`;
    return `
      <a class="study-cta" href="${esc(studyUrl)}">
        Study ${list.length} concept${list.length === 1 ? "" : "s"} &rarr;
      </a>
      <div class="concept-grid">
        ${list
          .map(
            (c) => `<article class="concept-card">
            <a class="concept-chip" href="${esc(
              `${FLASHCARDS_URL}#/c/${encodeURIComponent(c.slug)}`
            )}">
              <span class="concept-emoji">${esc(c.e || "💡")}</span>
              <span class="concept-name">${esc(c.title)}</span>
            </a>
            <div class="concept-md" data-concept-md="${esc(c.slug)}" hidden></div>
          </article>`
          )
          .join("")}
      </div>`;
  }

  function hydrateConceptMarkdown(video) {
    loadConceptDeck().then((deck) => {
      if (!currentVideo || currentVideo.slug !== video.slug || panel !== "concepts") return;
      const body = document.getElementById("detail-body");
      if (!body) return;
      body.querySelectorAll("[data-concept-md]").forEach((block) => {
        const concept = deck.get(block.dataset.conceptMd);
        const source = concept && typeof concept.definition === "string" ? concept.definition.trim() : "";
        if (!source) return;
        block.innerHTML = renderMarkdown(source);
        block.hidden = false;
        attachShowMore(block);
      });
    });
  }

  function renderSummaryHtml(v) {
    const paras = (v.summary || "")
      .split(/\n\n+/)
      .filter(Boolean)
      .map((p) => `<p>${esc(p)}</p>`)
      .join("");
    const keys =
      v.key_insights && v.key_insights.length
        ? `<h2 class="section-title">Key insights</h2><ul class="key-list">${v.key_insights
            .map((k) => `<li>${esc(k)}</li>`)
            .join("")}</ul>`
        : "";
    const kws = (v.keywords || []).length
      ? `<h2 class="section-title">Keywords</h2>${keywordChips(v.keywords, 12)}`
      : "";
    return `<div class="summary-body">${paras || "<p>No summary on file.</p>"}${keys}${kws}</div>`;
  }

  function paintDetailBody() {
    const body = document.getElementById("detail-body");
    if (!body || !currentVideo) return;
    body.setAttribute("aria-labelledby", `tab-${panel}`);
    tabToggle.querySelectorAll(".seg").forEach((b) => {
      const active = b.dataset.panel === panel;
      b.classList.toggle("active", active);
      b.setAttribute("aria-selected", String(active));
      b.tabIndex = active ? 0 : -1;
    });
    body.innerHTML =
      panel === "summary"
        ? renderSummaryHtml(currentVideo)
        : panel === "concepts"
          ? renderConceptsHtml(currentVideo)
          : renderInsightsHtml(currentInsights);
    bindQaReveal(body);
    if (panel === "concepts") hydrateConceptMarkdown(currentVideo);
    body.querySelectorAll(".kw-chip").forEach((chip) => {
      chip.addEventListener("click", () => {
        navigate(
          browseHash({ q: chip.dataset.kw || "", status: "all", section: "", sort: "smart" })
        );
      });
    });
  }

  function detailHash(slug, { infographic = false } = {}) {
    const params = new URLSearchParams();
    if (infographic) params.set("infographic", "1");
    const query = params.toString();
    return `#/v/${encodeURIComponent(slug)}${query ? `?${query}` : ""}`;
  }

  function infographicRoute(url) {
    let hash = "";
    try {
      hash = new URL(url, location.origin).hash;
    } catch {
      return null;
    }
    const [path, query = ""] = hash.replace(/^#/, "").split("?");
    const match = path.match(/^\/v\/([^/?#]+)/);
    if (!match) return null;
    return {
      slug: decodeURIComponent(match[1]),
      open: new URLSearchParams(query).get("infographic") === "1",
    };
  }

  function hashHasInfographic() {
    return infographicRoute(location.href)?.open === true;
  }

  /**
   * index.json may be an array of video ids (or {video_id|id} objects),
   * a map whose keys are video ids, or an object with video_ids/ids/videos/items.
   * Returns null when the payload is not a manifest.
   */
  function infographicIdsFromIndex(data) {
    const ids = new Set();
    const add = (value) => {
      if (typeof value === "string") {
        const id = value.trim();
        if (id) ids.add(id);
        return;
      }
      if (!value || typeof value !== "object") return;
      const id = value.video_id || value.videoId || value.id;
      if (typeof id === "string" && id.trim()) ids.add(id.trim());
    };
    const addMap = (map) => {
      for (const [key, value] of Object.entries(map)) {
        if (typeof value === "string") add(value);
        if (value) add(key);
      }
    };
    if (Array.isArray(data)) {
      data.forEach(add);
      return ids;
    }
    if (!data || typeof data !== "object") return null;
    const listKeys = ["video_ids", "ids", "videos", "items", "infographics"];
    if (listKeys.some((key) => Object.prototype.hasOwnProperty.call(data, key))) {
      for (const key of listKeys) {
        if (!Object.prototype.hasOwnProperty.call(data, key)) continue;
        const value = data[key];
        if (Array.isArray(value)) value.forEach(add);
        else if (value && typeof value === "object") addMap(value);
      }
      return ids;
    }
    addMap(data);
    return ids;
  }

  function loadInfographicIndex() {
    if (!infographicIndexPromise) {
      infographicIndexPromise = fetch(`${DATA_BASE}infographics/index.json?v=${ASSET_VERSION}`)
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => (data == null ? null : infographicIdsFromIndex(data)))
        .catch(() => null);
    }
    return infographicIndexPromise;
  }

  function infographicSrc(videoId) {
    return `${DATA_BASE}infographics/${encodeURIComponent(videoId)}.webp?v=${ASSET_VERSION}`;
  }

  function discardInfographicOverlay() {
    infographicPushed = false;
    document.getElementById("app")?.removeAttribute("inert");
    document.documentElement.classList.remove("infographic-open");
    document.body.querySelector(":scope > #infographic-lightbox")?.remove();
  }

  function stripInfographicHash(video) {
    if (!video || !hashHasInfographic() || currentVideo?.slug !== video.slug) return;
    history.replaceState(
      history.state,
      "",
      `${location.pathname}${location.search}${detailHash(video.slug)}`
    );
  }

  function rememberInfographicHistory() {
    const slug = currentVideo?.slug;
    if (!slug || infographicPushed) return;
    const flagged = `${location.pathname}${location.search}${detailHash(slug, { infographic: true })}`;
    const plain = `${location.pathname}${location.search}${detailHash(slug)}`;
    if (history.state?.infographic === 1 && hashHasInfographic()) {
      infographicPushed = true;
      return;
    }
    if (!hashHasInfographic()) {
      history.pushState({ infographic: 1 }, "", flagged);
      infographicPushed = true;
      return;
    }
    history.replaceState({ infographic: 0 }, "", plain);
    history.pushState({ infographic: 1 }, "", flagged);
    infographicPushed = true;
  }

  function openInfographic({ fromHistory = false } = {}) {
    const box = document.getElementById("infographic-lightbox");
    const img = document.getElementById("infographic-img");
    const full = document.getElementById("infographic-lightbox-img");
    if (!box || !img?.getAttribute("src") || !full) return;
    full.alt = img.alt;
    if (full.getAttribute("src") !== img.getAttribute("src")) full.src = img.src;
    if (box.parentElement !== document.body) document.body.appendChild(box);
    box.classList.remove("hidden");
    document.documentElement.classList.add("infographic-open");
    document.getElementById("app")?.setAttribute("inert", "");
    box.querySelector(".infographic-close")?.focus({ preventScroll: true });
    if (fromHistory) infographicPushed = true;
    else rememberInfographicHistory();
  }

  function closeInfographic({ fromHistory = false } = {}) {
    const box = document.getElementById("infographic-lightbox");
    const wasOpen = !!(box && !box.classList.contains("hidden"));
    if (box) box.classList.add("hidden");
    document.documentElement.classList.remove("infographic-open");
    document.getElementById("app")?.removeAttribute("inert");
    if (wasOpen) document.getElementById("infographic-open")?.focus({ preventScroll: true });
    if (fromHistory) {
      infographicPushed = false;
      return;
    }
    if (infographicPushed) {
      infographicPushed = false;
      history.back();
      return;
    }
    if (currentVideo && hashHasInfographic()) stripInfographicHash(currentVideo);
  }

  function syncInfographicFromHash(event) {
    const prev = infographicRoute(event.oldURL);
    const next = infographicRoute(event.newURL);
    if (!prev || !next || prev.slug !== next.slug || prev.open === next.open) return false;
    if (currentVideo?.slug !== next.slug || !document.getElementById("infographic-open")) return false;
    if (next.open) {
      const img = document.getElementById("infographic-img");
      if (!img?.getAttribute("src")) return false;
      openInfographic({ fromHistory: true });
    } else {
      closeInfographic({ fromHistory: true });
    }
    return true;
  }

  function infographicBlockHtml(video) {
    const alt = esc(video.title);
    return `
      <section id="infographic-block" class="infographic-block hidden" aria-labelledby="infographic-heading">
        <h2 id="infographic-heading" class="section-title">Infographic</h2>
        <button type="button" class="infographic-open" id="infographic-open">
          <img id="infographic-img" alt="${alt}" width="1920" height="1080" loading="lazy" decoding="async" />
          <span class="infographic-hint" aria-hidden="true">Tap to enlarge</span>
        </button>
      </section>
      <div id="infographic-lightbox" class="infographic-lightbox hidden" role="dialog" aria-modal="true" aria-labelledby="infographic-heading">
        <button type="button" class="infographic-close" aria-label="Close">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>
        </button>
        <img id="infographic-lightbox-img" alt="${alt}" />
      </div>`;
  }

  async function mountInfographic(video) {
    const block = document.getElementById("infographic-block");
    const img = document.getElementById("infographic-img");
    if (!block || !img || !video?.video_id) return;
    const index = await loadInfographicIndex();
    if (!block.isConnected || currentVideo?.slug !== video.slug) return;
    if (index && !index.has(video.video_id)) {
      stripInfographicHash(video);
      return;
    }
    const src = infographicSrc(video.video_id);
    const probe = new Image();
    probe.onload = () => {
      if (!block.isConnected || currentVideo?.slug !== video.slug || !img.isConnected) return;
      img.alt = video.title || "";
      const full = document.getElementById("infographic-lightbox-img");
      if (full) full.alt = video.title || "";
      img.addEventListener(
        "error",
        () => {
          block.classList.add("hidden");
          stripInfographicHash(video);
        },
        { once: true }
      );
      img.src = src;
      block.classList.remove("hidden");
      if (hashHasInfographic()) openInfographic();
    };
    probe.onerror = () => {
      if (!block.isConnected || currentVideo?.slug !== video.slug) return;
      block.classList.add("hidden");
      stripInfographicHash(video);
    };
    probe.src = src;
  }

  function bindInfographic(video) {
    const openBtn = document.getElementById("infographic-open");
    const box = document.getElementById("infographic-lightbox");
    if (!openBtn || !box) return;
    openBtn.addEventListener("click", () => openInfographic());
    box.querySelector(".infographic-close")?.addEventListener("click", (event) => {
      event.stopPropagation();
      closeInfographic();
    });
    box.addEventListener("click", (event) => {
      if (event.target === box) closeInfographic();
    });
    mountInfographic(video);
  }

  async function renderDetail(slug) {
    const v = allVideos().find((x) => x.slug === slug);
    if (!v) {
      destroyPlayer();
      discardInfographicOverlay();
      root.innerHTML = `<div class="empty">Video not found.</div>`;
      return;
    }
    destroyPlayer();
    discardInfographicOverlay();
    setChrome({ title: "Video", showBack: true, showTabs: true, showNav: false });
    currentVideo = v;
    panel = "insights";
    const startAt = v.video_id ? getSavedSeconds(v.video_id) : 0;
    const isBilibili = v.platform === "bilibili" || /^BV[0-9A-Za-z]{10}$/.test(v.video_id || "");
    const progress = catalogProgress(v, loadProgressMap());
    const showResumeBar = startAt >= RESUME_MIN_SEC || progress.done;
    root.innerHTML = `
      <div class="player-wrap">
        ${
          v.video_id
            ? isBilibili
              ? `<video id="bili-native-player" src="${BILI_PROXY}?bvid=${encodeURIComponent(
                  v.video_id
                )}" title="${esc(v.title)}" controls playsinline preload="metadata" crossorigin="anonymous"></video>`
              : `<iframe id="yt-player" src="${esc(
                  youtubeEmbedSrc(v.video_id, startAt)
                )}" title="${esc(
                  v.title
                )}" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" allowfullscreen></iframe>`
            : `<div class="missing-insights">No video id</div>`
        }
      </div>
      <div id="resume-bar" class="resume-bar${showResumeBar ? "" : " hidden"}">
        <span id="resume-label">${
          progress.done ? "Marked completed" : startAt ? `Resuming from ${formatClock(startAt)}` : ""
        }</span>
        <button type="button" id="restart-video">Start over</button>
      </div>
      <h1 class="detail-title">${esc(v.title)}${
        videoUpdatedLabel(v) ? ` · ${esc(videoUpdatedLabel(v))}` : ""
      }</h1>
      <div id="detail-labels" class="detail-labels"></div>
      <section id="chapters-section" class="chapters-section" aria-labelledby="chapters-title" hidden></section>
      ${keywordChips(v.keywords, 8)}
      ${v.video_id ? infographicBlockHtml(v) : ""}
      <section id="story-section" class="story-section" aria-labelledby="story-title" hidden></section>
      <div id="detail-body" role="tabpanel" tabindex="0"><div class="empty">Loading…</div></div>
    `;
    paintDetailLabels();
    if (v.video_id) bindInfographic(v);
    mountStorySection(v);
    if (v.video_id) mountChapters(v);
    root.querySelectorAll(".kw-chip").forEach((chip) => {
      chip.addEventListener("click", () => {
        navigate(
          browseHash({ q: chip.dataset.kw || "", status: "all", section: "", sort: "smart" })
        );
      });
    });
    if (v.video_id) {
      if (isBilibili) {
        bindResumeBar(v.video_id);
        bindBilibiliNative(v.video_id, startAt);
      } else {
        bindResumeBar(v.video_id);
        bindResumePlayer(v.video_id, startAt);
      }
    }
    const insights = await loadInsights(slug);
    const activeRoute = parseRoute();
    if (
      currentVideo?.slug !== slug ||
      activeRoute.name !== "detail" ||
      activeRoute.slug !== slug
    ) {
      return;
    }
    currentInsights = insights;
    paintDetailBody();
  }

  function highlightAnswer(text) {
    if (text.includes("**")) return text;
    const words = text.split(/\s+/);
    if (words.length > 10) {
      const n = Math.max(4, Math.floor(words.length / 4));
      const chunk = words.slice(0, n).join(" ");
      return text.replace(chunk, `**${chunk}**`);
    }
    return `**${text}**`;
  }

  function packFromText(slug, title, text) {
    const emojis = ["💡", "🔑", "📊", "🎯", "⚡", "🧠", "💰", "🏆", "🔄", "🚀"];
    const sents = String(text || "")
      .replace(/\s+/g, " ")
      .split(/(?<=[.!?])\s+/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 48 && s.length <= 320)
      .slice(0, 12);
    const items = (sents.length ? sents : [`Key themes from “${title}”.`]).map((sent, i) => ({
      e: emojis[i % emojis.length],
      q: "What should you remember from this part of the talk?",
      a: highlightAnswer(sent),
    }));
    const sections = [];
    for (let i = 0; i < items.length; i += 2) {
      sections.push({
        title: i === 0 ? "Core insights" : `Further takeaways ${i / 2 + 1}`,
        items: items.slice(i, i + 2),
      });
    }
    return { slug, sections: sections.slice(0, 6) };
  }

  async function fetchOEmbed(videoId) {
    const url = `https://www.youtube.com/oembed?url=${encodeURIComponent(
      `https://www.youtube.com/watch?v=${videoId}`
    )}&format=json`;
    const res = await fetch(url);
    if (!res.ok) throw new Error("Could not load video metadata");
    return res.json();
  }

  async function fetchPipedStream(videoId) {
    let lastErr = null;
    for (const base of PIPED) {
      try {
        const res = await fetch(`${base}/streams/${videoId}`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return await res.json();
      } catch (err) {
        lastErr = err;
      }
    }
    throw lastErr || new Error("No Piped mirror available");
  }

  function subtitlesToText(subtitlesJson) {
    // Piped returns URL to subtitles file; sometimes JSON body already
    if (typeof subtitlesJson === "string") return subtitlesJson;
    return "";
  }

  async function fetchCaptionText(stream) {
    const subs = stream.subtitles || stream.captions || [];
    const preferred =
      subs.find((s) => /^en/i.test(s.code || s.languageCode || "")) ||
      subs.find((s) => /auto/i.test(s.name || "")) ||
      subs[0];
    if (!preferred || !preferred.url) return stream.description || "";
    try {
      const res = await fetch(preferred.url);
      const text = await res.text();
      // VTT / SRT → plain
      return text
        .replace(/WEBVTT[\s\S]*?\n\n/, "")
        .replace(/\d{2}:\d{2}:\d{2}[.,]\d{3}\s-->\s[\d:.,]+\s*/g, "")
        .replace(/^\d+\s*$/gm, "")
        .replace(/<[^>]+>/g, "")
        .replace(/\n{2,}/g, "\n")
        .trim();
    } catch {
      return stream.description || "";
    }
  }

  function keywordsFromTitle(title, author) {
    const stop = new Set([
      "the",
      "a",
      "an",
      "and",
      "or",
      "to",
      "of",
      "in",
      "on",
      "for",
      "with",
      "how",
      "why",
      "what",
      "your",
      "you",
      "i",
      "is",
      "my",
      "from",
    ]);
    const parts = String(title)
      .split(/[^a-zA-Z0-9]+/)
      .filter((w) => w.length > 2 && !stop.has(w.toLowerCase()))
      .slice(0, 8);
    if (author) parts.unshift(author);
    return [...new Set(parts.map((p) => p.replace(/-/g, " ")))].slice(0, 10);
  }

  async function createFromYoutube(urlOrId) {
    const videoId = extractVideoId(urlOrId);
    if (!videoId) {
      toast("Not a YouTube link");
      return;
    }
    const existing = findByUrlOrId(videoId);
    if (existing) {
      navigate(`#/v/${existing.slug}`);
      return;
    }

    setChrome({ title: "Creating", showBack: true, showTabs: false, showNav: false });
    root.innerHTML = `<div class="empty">Generating Insights from captions…<br/><span class="muted">This stays in your browser until you ingest it into the wiki.</span></div>`;

    try {
      let title = videoId;
      let author = "";
      let duration_min = null;
      let summary = "";
      let bodyText = "";

      try {
        const stream = await fetchPipedStream(videoId);
        title = stream.title || title;
        author = stream.uploader || stream.uploaderName || "";
        if (stream.duration) duration_min = Math.max(1, Math.round(stream.duration / 60));
        summary = stream.description || "";
        bodyText = await fetchCaptionText(stream);
        if (!bodyText || bodyText.length < 80) bodyText = summary;
      } catch {
        const meta = await fetchOEmbed(videoId);
        title = meta.title || title;
        author = meta.author_name || "";
        bodyText = `${title}. ${author}`;
        summary = bodyText;
      }

      const slug = `local-${videoId}`;
      const keywords = keywordsFromTitle(title, author);
      const pack = packFromText(slug, title, bodyText);
      const video = {
        slug,
        title,
        video_id: videoId,
        url: `https://www.youtube.com/watch?v=${videoId}`,
        duration_min,
        creator: author,
        section: "other",
        tags: [],
        keywords,
        summary: summary.slice(0, 1600),
        key_insights: (pack.sections || [])
          .flatMap((s) => s.items || [])
          .slice(0, 5)
          .map((it) => it.a.replace(/\*\*/g, "")),
        has_insights: true,
        local: true,
        updated: todayIso(),
        created: todayIso(),
      };

      localVideos = [video, ...localVideos.filter((v) => v.slug !== slug)];
      localInsights[slug] = pack;
      saveLocal();
      insightsCache.set(slug, pack);
      toast("Insights created (local)");
      const next = new URL(location.href);
      next.searchParams.delete("url");
      next.searchParams.delete("v");
      history.replaceState(null, "", `${next.pathname}${next.search}#/v/${slug}`);
      await renderDetail(slug);
    } catch (err) {
      root.innerHTML = `<div class="empty">Could not create Insights.<br/>${esc(
        err.message || err
      )}<br/><br/>Vault ingest:<br/><code>python scripts/create_wiki_insights_from_url.py "https://youtu.be/${esc(
        videoId
      )}" --sync</code></div>`;
    }
  }

  async function handleIncomingUrl(raw) {
    const value = String(raw || "").trim();
    if (!value) return;
    const hit = findByUrlOrId(value);
    if (hit) {
      openVideo(hit.slug);
      return;
    }
    if (extractVideoId(value)) {
      rememberReturnRoute();
      await createFromYoutube(value);
      return;
    }
    const bvid = extractBilibiliId(value);
    if (bvid) {
      root.innerHTML = `<div class="empty">Bilibili transcription runs in the vault so it can use browser cookies and Whisper.<br/><br/><code>python scripts/create_wiki_insights_from_url.py "https://www.bilibili.com/video/${esc(
        bvid
      )}/" --sync</code></div>`;
      return;
    }
    toast("Paste a YouTube or Bilibili URL");
  }

  async function route({ focusView = false } = {}) {
    discardInfographicOverlay();
    if (!CATALOG) return;
    const pending = queryUrlParam();
    if (pending && !location.hash.includes("/v/")) {
      // Consume query once into create/open flow
      const u = new URL(location.href);
      u.searchParams.delete("url");
      u.searchParams.delete("v");
      history.replaceState(null, "", u.pathname + u.hash);
      await handleIncomingUrl(pending);
      if (focusView) requestAnimationFrame(() => root.focus({ preventScroll: true }));
      return;
    }
    const r = parseRoute();
    const routeKey = r.name === "detail" ? `detail:${r.slug}` : r.name;
    if (routeKey !== renderedRouteKey) stopStoryAudio();
    renderedRouteKey = routeKey;
    if (r.name === "detail") await renderDetail(r.slug);
    else if (r.name === "browse") renderBrowse(r);
    else if (r.name === "progress") renderProgress();
    else if (r.name === "stories") await renderStories();
    else renderHome(r);
    if (focusView) {
      requestAnimationFrame(() => {
        if (!document.documentElement.classList.contains("infographic-open")) {
          root.focus({ preventScroll: true });
        }
      });
    }
  }

  backBtn.addEventListener("click", returnFromDetail);
  tabbar?.addEventListener("click", (event) => {
    const button = event.target.closest(".nav-tab");
    if (!button) return;
    const sub = parseRoute().sub || "";
    const routes = {
      home: sub ? `#/?sub=${encodeURIComponent(sub)}` : "#/",
      browse: browseHash({ sub }),
      stories: "#/stories",
      progress: "#/progress",
    };
    navigate(routes[button.dataset.tab] || "#/");
  });
  tabToggle.addEventListener("click", (e) => {
    const btn = e.target.closest(".seg");
    if (!btn) return;
    panel = btn.dataset.panel;
    paintDetailBody();
  });
  tabToggle.addEventListener("keydown", (event) => {
    if (!["ArrowLeft", "ArrowRight"].includes(event.key)) return;
    const buttons = [...tabToggle.querySelectorAll(".seg")];
    const current = Math.max(0, buttons.findIndex((button) => button.dataset.panel === panel));
    const delta = event.key === "ArrowRight" ? 1 : -1;
    const next = buttons[(current + delta + buttons.length) % buttons.length];
    panel = next.dataset.panel;
    paintDetailBody();
    next.focus();
    event.preventDefault();
  });

  fabCopy.addEventListener("click", async () => {
    if (!currentVideo) return;
    const text =
      panel === "summary"
        ? `${plainStoryText(currentVideo.title)}\n\n${plainStoryText(currentVideo.summary || "")}\n\n${(
            currentVideo.key_insights || []
          )
            .map((k) => `• ${plainStoryText(k)}`)
            .join("\n")}`
        : currentInsights
          ? insightsPlainText(currentInsights, currentVideo)
          : plainStoryText(currentVideo.summary || "");
    try {
      await navigator.clipboard.writeText(text.trim());
      toast("Copied");
    } catch {
      toast("Copy failed");
    }
  });

  fabShare.addEventListener("click", async () => {
    if (!currentVideo) return;
    const text = currentInsights
      ? insightsPlainText(currentInsights, currentVideo)
      : plainStoryText(currentVideo.summary || currentVideo.title);
    const pageUrl = currentVideo.url
      ? `${location.origin}${location.pathname}?url=${encodeURIComponent(currentVideo.url)}`
      : location.href;
    const shareData = { title: plainStoryText(currentVideo.title), text, url: pageUrl };
    try {
      if (navigator.share) await navigator.share(shareData);
      else {
        await navigator.clipboard.writeText(`${shareData.title}\n${shareData.url}\n\n${text}`);
        toast("Copied link + text");
      }
    } catch {
      /* cancelled */
    }
  });

  topTitle.setAttribute("role", "link");
  topTitle.tabIndex = 0;
  topTitle.title = "Back to apps hub";
  function goHub() {
    location.href = HUB_URL;
  }
  topTitle.addEventListener("click", goHub);
  topTitle.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    goHub();
  });
  document.addEventListener("click", (event) => {
    if (event.target.closest(".cue-span, .cue-point, #cue-tooltip")) return;
    hideCueTooltip();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") hideCueTooltip();
  });
  window.addEventListener("scroll", hideCueTooltip, { passive: true });

  window.addEventListener("hashchange", (event) => {
    if (syncInfographicFromHash(event)) return;
    route({ focusView: true });
  });
  window.addEventListener("popstate", () => {
    const box = document.getElementById("infographic-lightbox");
    if (!box || box.classList.contains("hidden") || hashHasInfographic()) return;
    closeInfographic({ fromHistory: true });
  });
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    const box = document.getElementById("infographic-lightbox");
    if (!box || box.classList.contains("hidden")) return;
    event.preventDefault();
    closeInfographic();
  });
  window.addEventListener("pagehide", () => {
    persistPlayerTime();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") persistPlayerTime();
    else readAgentInsights().then((added) => {
      if (added) refreshAgentNotes();
    });
  });

  loadLocal();
  wipeHoverBiliProgress();
  const agentReady = readAgentInsights();
  fetch(`${DATA_BASE}catalog.json?v=${ASSET_VERSION}`)
    .then((r) => {
      if (!r.ok) throw new Error("catalog missing");
      return r.json();
    })
    .then((data) => {
      CATALOG = data;
      bootstrapGamification();
      return route();
    })
    .then(() => agentReady)
    .then((added) => {
      const homeNeedsLine =
        agentInsightsReady && parseRoute().name === "home" && !document.querySelector(".added-today");
      if (added || homeNeedsLine) refreshAgentNotes();
    })
    .catch((err) => {
      root.innerHTML = `<div class="empty">Failed to load catalog.<br/>${esc(err.message)}</div>`;
    });
})();
