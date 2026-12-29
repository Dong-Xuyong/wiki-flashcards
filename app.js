/* Wiki Flashcards — vanilla JS, no dependencies. */
(() => {
  "use strict";

  const STORE_KEY = "wiki-flashcards-v1";
  const DAY = 24 * 60 * 60 * 1000;
  const GRADE_KEYS = ["again", "hard", "good", "easy"];
  const GRADE_LABELS = ["Again", "Hard", "Good", "Easy"];
  const ROUTE_TITLES = {
    home: "Study",
    library: "Library",
    study: "Study",
    analytics: "Progress",
    aws: "AWS",
    concept: "Concept",
    video: "Video",
  };

  // Insights is a sub-folder of this app. Relative so it resolves on every host.
  const INSIGHTS_URL = "insights/";

  let DATA = null; // { sections, videos, concepts }
  let bySlug = {};
  let session = null; // { queue, idx, flipped, hint, total, sectionId, videoSlug, done, goal, grades }
  let sessionPaused = false;
  let studyFullscreen = false;
  let store = load();
  let pendingDepth = null; // history depth to stamp on the entry go() is creating
  let detailReveal = { slug: null, on: false };

  const root = document.getElementById("view-root");
  const topTitle = document.getElementById("topbar-title");
  const topMeta = document.getElementById("topbar-meta");
  const backBtn = document.getElementById("back-btn");
  const tabs = document.querySelectorAll("#tabbar .tab");

  // ---------- persistence ----------
  function emptyGrades() {
    return { again: 0, hard: 0, good: 0, easy: 0 };
  }

  function hydrateSession(raw) {
    if (!raw || !Array.isArray(raw.queue) || !raw.queue.length) return null;
    if ((Number(raw.idx) || 0) >= raw.queue.length) return null;
    const g = raw.grades || {};
    return {
      queue: raw.queue.slice(),
      idx: Number(raw.idx) || 0,
      flipped: !!raw.flipped,
      hint: !!raw.hint,
      total: Number(raw.total) || raw.queue.length,
      sectionId: raw.sectionId || null,
      sectionIds: Array.isArray(raw.sectionIds) ? raw.sectionIds.filter((id) => typeof id === "string" && id) : null,
      videoSlug: raw.videoSlug || null,
      done: Number(raw.done) || 0,
      goal: Number(raw.goal) || 5,
      grades: {
        again: Number(g.again) || 0,
        hard: Number(g.hard) || 0,
        good: Number(g.good) || 0,
        easy: Number(g.easy) || 0,
      },
    };
  }

  function load() {
    let data = { cards: {}, streak: { last: null, count: 0 }, libOpen: {} };
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object") Object.assign(data, parsed);
      }
    } catch (e) { /* corrupted store -> start fresh */ }
    session = hydrateSession(data.session);
    sessionPaused = !!session;
    return data;
  }
  function save() {
    localStorage.setItem(STORE_KEY, JSON.stringify(store));
    if (!applyingRemote) queueMicrotask(scheduleIfChanged);
  }
  function saveSession() {
    if (!session) return;
    store.session = {
      queue: session.queue,
      idx: session.idx,
      flipped: session.flipped,
      hint: session.hint,
      total: session.total,
      sectionId: session.sectionId,
      sectionIds: session.sectionIds || null,
      videoSlug: session.videoSlug,
      done: session.done,
      goal: session.goal,
      grades: session.grades || emptyGrades(),
    };
    save();
  }
  function clearStoredSession() {
    delete store.session;
    save();
  }
  function card(slug) {
    if (!store.cards[slug]) store.cards[slug] = { st: null, reps: 0, int: 0, ease: 2.5, due: 0 };
    return store.cards[slug];
  }

  // ---------- card state helpers ----------
  const isKnown = (s) => (store.cards[s] || {}).st === "known";
  const isUnknown = (s) => (store.cards[s] || {}).st === "unknown";
  const isNew = (s) => !store.cards[s] || (store.cards[s].reps === 0 && !store.cards[s].st);
  const isDue = (s) => {
    const c = store.cards[s];
    if (!c || isKnown(s)) return false;
    return (c.reps > 0 || c.st === "unknown") && c.due <= Date.now();
  };

  function markKnown(slug) {
    const c = card(slug);
    c.st = "known";
    c.last = Date.now();
    save();
    window.WikiAnalytics?.record({ type: "known", slug });
  }
  function clearMark(slug) {
    const c = card(slug);
    c.st = null;
    c.last = Date.now();
    save();
  }

  function clamp(n, lo, hi) {
    return Math.max(lo, Math.min(hi, n));
  }

  function dailyGoal(scope) {
    const st = stats(scope);
    return clamp(st.due + Math.min(5, st.fresh), 5, 20);
  }

  function todayReviews() {
    return window.WikiAnalytics?.getSummary?.()?.today?.reviews || 0;
  }

  function studyStreak() {
    return window.WikiAnalytics?.getSummary?.()?.dayStreakStudy || 0;
  }

  function progressFor(dueCount) {
    return window.WikiAnalytics?.getProgress?.({ dueCount }) || {};
  }

  function sessionLeft() {
    if (!session || !session.queue) return 0;
    return Math.max(0, session.queue.length - session.idx);
  }

  // SM-2 lite. grade: 0 again, 1 hard, 2 good, 3 easy
  function grade(slug, g) {
    const c = card(slug);
    c.reps += 1;
    c.last = Date.now();
    if (g === 0) {
      c.ease = Math.max(1.3, c.ease - 0.2);
      c.int = 0;
      c.due = Date.now(); // repeats within the session
      c.st = "unknown";
    } else {
      if (g === 1) {
        c.ease = Math.max(1.3, c.ease - 0.15);
        c.int = c.int === 0 ? 1 : Math.max(c.int + 1, Math.round(c.int * 1.2));
      } else if (g === 2) {
        c.int = c.int === 0 ? 1 : Math.round(c.int * c.ease);
      } else {
        c.ease = Math.min(3.0, c.ease + 0.15);
        c.int = c.int === 0 ? 3 : Math.round(c.int * c.ease * 1.3);
      }
      c.int = Math.min(c.int, 365);
      c.due = Date.now() + c.int * DAY;
      if (c.st === "unknown" && g >= 2) c.st = null;
    }
    if (session) {
      if (!session.grades) session.grades = emptyGrades();
      session.grades[GRADE_KEYS[g]] = (session.grades[GRADE_KEYS[g]] || 0) + 1;
    }
    save();
    const goal = (session && session.goal) || dailyGoal(null);
    noteDailyAnswer(slug, goal, { grade: g });
  }

  // One counted answer toward today's goal. Mark as known uses this without a grade.
  function noteDailyAnswer(slug, goal, extra) {
    const before = todayReviews();
    const event = { type: "review", slug };
    if (extra && extra.grade != null) event.grade = extra.grade;
    window.WikiAnalytics?.record(event);
    const after = window.WikiAnalytics?.getSummary?.()?.today?.reviews ?? (before + 1);
    if (before < goal && after >= goal) {
      window.WikiAnalytics?.record({ type: "daily_goal_met" });
    }
    window.WikiAnalytics?.celebrateNewAchievements?.({ dueCount: stats(null).due });
  }

  function bumpStreak() {
    const today = new Date().toISOString().slice(0, 10);
    const s = store.streak;
    if (s.last === today) return;
    const yesterday = new Date(Date.now() - DAY).toISOString().slice(0, 10);
    s.count = s.last === yesterday ? s.count + 1 : 1;
    s.last = today;
  }

  // ---------- queue building ----------
  function textField(value) {
    if (value == null) return "";
    return String(value).trim();
  }
  /**
   * Question and answer for a concept. Deck cards use q/a. Older and agent
   * records sometimes use question/answer, prompt/response, or front/back.
   */
  function reviewText(c) {
    if (!c || typeof c !== "object") return { q: "", a: "" };
    const q = textField(c.q) || textField(c.question) || textField(c.prompt) || textField(c.front);
    const a = textField(c.a) || textField(c.answer) || textField(c.response) || textField(c.back);
    return { q, a };
  }
  /** Concepts matching a scope: whole deck, one section, or one source video. */
  function hasReviewText(c) {
    const qa = reviewText(c);
    return !!(qa.q && qa.a);
  }
  function poolFor(opts) {
    const { sectionId, sectionIds, videoSlug } = opts || {};
    let pool = DATA.concepts.filter(
      (c) =>
        hasReviewText(c) &&
        (!videoSlug || (c.videos || []).includes(videoSlug))
    );
    const ids = Array.isArray(sectionIds) && sectionIds.length ? sectionIds : (sectionId ? [sectionId] : null);
    if (ids && window.StudyFilter) pool = StudyFilter.filterByCategories(pool, ids);
    else if (ids) pool = pool.filter((c) => ids.includes(c.section));
    return pool;
  }

  function buildQueue(opts) {
    const pool = poolFor(opts);
    if (opts && opts.all) {
      const every = pool.map((c) => c.slug);
      shuffle(every);
      return every;
    }
    const due = pool.filter((c) => isDue(c.slug)).map((c) => c.slug);
    const fresh = pool.filter((c) => isNew(c.slug)).map((c) => c.slug);
    shuffle(due);
    shuffle(fresh);
    // A video session is a finite, named set — study all of it, not a slice.
    if (opts && opts.videoSlug) return due.concat(fresh);
    let queue = due.concat(fresh.slice(0, Math.min(10, fresh.length)));
    if (queue.length > 20) queue = due.concat(fresh).slice(0, 20);
    return queue;
  }
  function shuffle(a) {
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
  }

  // ---------- stats ----------
  function stats(scope) {
    const pool = poolFor(typeof scope === "string" || !scope ? { sectionId: scope } : scope);
    let due = 0, known = 0, unknown = 0, fresh = 0;
    for (const c of pool) {
      if (isKnown(c.slug)) known++;
      else if (isDue(c.slug)) due++;
      if (isUnknown(c.slug)) unknown++;
      if (isNew(c.slug)) fresh++;
    }
    return { total: pool.length, due, known, unknown, fresh };
  }

  // ---------- rendering ----------
  function esc(s) {
    return String(s).replace(/[&<>"']/g, (m) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m]));
  }
  /** Escape HTML, then turn **bold** into highlight spans. */
  function rich(s) {
    return esc(s).replace(/\*\*([^*]+)\*\*/g, '<mark class="hl">$1</mark>');
  }
  function videoOf(slug) {
    return (DATA.videos && DATA.videos[slug]) || null;
  }
  function thumbUrl(v) {
    if (v && v.thumbnail) return v.thumbnail;
    if (v && v.id && !String(v.id).startsWith("BV")) {
      return `https://i.ytimg.com/vi/${encodeURIComponent(v.id)}/mqdefault.jpg`;
    }
    return "";
  }
  function insightsUrl(slug) {
    return `${INSIGHTS_URL}#/v/${encodeURIComponent(slug)}`;
  }
  function videoSubtitle(v) {
    return [v.author, v.min ? `${v.min} min` : "", v.n ? `${v.n} concepts` : ""].filter(Boolean).join(" · ");
  }
  function watchLabel(url) {
    return /youtube\.com|youtu\.be/i.test(url || "") ? "YouTube" : "Watch";
  }
  function insightsReturnUrl() {
    try { return sessionStorage.getItem("wiki-flashcards-return") || ""; }
    catch (e) { return ""; }
  }
  function captureInsightsReturn() {
    try {
      const ref = document.referrer || "";
      if (/wiki-insights|\/wiki-flashcards\/insights\//i.test(ref)) sessionStorage.setItem("wiki-flashcards-return", ref);
    } catch (e) { /* private mode */ }
  }

  /** Source videos behind a concept. Compact drops thumbnails to keep study cards tight. */
  function videoRowsHtml(slugs, compact) {
    let list = (slugs || []).filter(videoOf);
    if (session && session.videoSlug) {
      list = list.filter((x) => x === session.videoSlug);
      if (!list.length && videoOf(session.videoSlug)) list = [session.videoSlug];
    }
    if (!list.length) return "";
    return `<div class="video-list ${compact ? "compact" : ""}">
      ${list.map((slug) => {
        const v = videoOf(slug);
        const thumb = !compact && thumbUrl(v)
          ? `<img class="video-thumb" src="${esc(thumbUrl(v))}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="this.style.display='none'" />`
          : `<span class="video-yt">▶</span>`;
        const sub = videoSubtitle(v);
        const insights = v.insights
          ? `<a class="video-act primary" href="${esc(insightsUrl(slug))}" onclick="event.stopPropagation()">Insights</a>`
          : "";
        return `<div class="video-row" onclick="event.stopPropagation()">
          ${thumb}
          <span class="video-meta">
            <span class="video-title">${esc(v.title)}</span>
            ${sub ? `<span class="video-author">${esc(sub)}</span>` : ""}
          </span>
          <span class="video-actions">
            ${insights}
            <a class="video-act" href="${esc(v.url)}" target="_blank" rel="noopener noreferrer" onclick="event.stopPropagation()" aria-label="${esc(v.title)} (opens in new tab)">${watchLabel(v.url)}</a>
          </span>
        </div>`;
      }).join("")}
    </div>`;
  }
  function sectionOf(id) {
    return DATA.sections.find((s) => s.id === id) || { title: id, color: "#888" };
  }
  function isAgentSection(id) {
    return !!(window.WikiAgent && id === WikiAgent.AGENT_SECTION.id);
  }
  /** Section name shown on a concept. The agent bucket is not a library section. */
  function sectionLabel(id) {
    if (isAgentSection(id)) return "Library";
    return sectionOf(id).title;
  }

  function setChrome(title, meta, showBack) {
    const name = title || "Study";
    topTitle.textContent = name;
    topTitle.setAttribute("aria-label", "Back to apps hub");
    document.title = name;
    topMeta.textContent = meta || "";
    backBtn.classList.toggle("hidden", !showBack);
  }

  function setStudyStatus(msg) {
    const el = document.getElementById("study-status");
    if (el) el.textContent = msg || "";
  }

  function studyChromeMeta(goal) {
    return `${todayReviews()}/${goal || dailyGoal(null)} today · streak ${studyStreak()}`;
  }

  function primaryStudyBtn(id, queued, goalOverride) {
    const left = sessionLeft();
    if (left > 0) {
      return `<button type="button" class="primary-action" id="${id}">
        <span><small>Continue</small><strong>Resume ${left} left</strong></span>
        <span class="primary-arrow" aria-hidden="true">→</span>
      </button>`;
    }
    const goal = goalOverride == null ? dailyGoal(null) : goalOverride;
    return `<button type="button" class="primary-action" id="${id}" ${queued === 0 ? "disabled" : ""}>
      <span>
        <small>${queued ? "Daily goal" : "You're caught up"}</small>
        <strong>${queued ? `Study today's ${goal}` : "No cards waiting"}</strong>
      </span>
      <span class="primary-arrow" aria-hidden="true">→</span>
    </button>`;
  }

  function resumeOrStart() {
    if (sessionLeft() > 0) {
      sessionPaused = false;
      window.WikiAnalytics?.record({
        type: "session_resume",
        sectionId: session.sectionId,
        videoSlug: session.videoSlug,
      });
      saveSession();
      go("#/study");
      return;
    }
    startSession(null);
  }

  function maybePauseSession(routeName) {
    if (routeName === "study") return;
    if (session && session.idx < session.queue.length && !sessionPaused) {
      sessionPaused = true;
      saveSession();
      window.WikiAnalytics?.record({
        type: "session_pause",
        sectionId: session.sectionId,
        videoSlug: session.videoSlug,
      });
    }
  }

  function badgeTitle(badge) {
    if (!badge) return "";
    if (typeof badge === "string") return badge;
    return badge.title || badge.name || badge.label || "";
  }

  // ---------- routing ----------
  const TAB_ROUTES = { home: "#/", library: "#/library", study: "#/study", analytics: "#/analytics", aws: "#/aws" };
  // Detail views live under the Library tab.
  const TAB_FOR = { home: "home", library: "library", study: "study", analytics: "analytics", aws: "aws", concept: "library", video: "library" };

  function parseRoute() {
    const h = (location.hash || "#/").replace(/^#/, "");
    let m = h.match(/^\/c\/([^/?#]+)/);
    if (m) return { name: "concept", slug: decodeURIComponent(m[1]) };
    m = h.match(/^\/v\/([^/?#]+)/);
    if (m) return { name: "video", slug: decodeURIComponent(m[1]) };
    if (h.startsWith("/library")) return { name: "library" };
    if (h.startsWith("/study")) return { name: "study" };
    if (h.startsWith("/analytics")) return { name: "analytics" };
    if (h.startsWith("/aws")) return { name: "aws" };
    return { name: "home" };
  }

  /** How many in-app hops led to the current history entry. */
  function depth() {
    return (history.state && history.state.d) || 0;
  }

  function go(hash) {
    if (location.hash === hash || (hash === "#/" && !location.hash)) {
      render();
      return;
    }
    pendingDepth = depth() + 1;
    location.hash = hash;
  }

  function goBack() {
    const ret = insightsReturnUrl();
    const r = parseRoute();
    if (ret && (depth() === 0 || r.name === "video")) {
      location.href = ret;
      return;
    }
    if (depth() > 0) history.back();
    else location.hash = "#/library";
  }

  function render() {
    const r = parseRoute();
    maybePauseSession(r.name);
    document.title = ROUTE_TITLES[r.name] || "Study";
    tabs.forEach((b) => {
      const on = b.dataset.tab === TAB_FOR[r.name];
      b.classList.toggle("active", on);
      if (on) b.setAttribute("aria-current", "page");
      else b.removeAttribute("aria-current");
    });
    const suiteCurrent = r.name === "aws" ? "aws" : "cards";
    document.querySelectorAll(".suite-nav a").forEach((a) => {
      if (a.dataset.suite === suiteCurrent) a.setAttribute("aria-current", "page");
      else a.removeAttribute("aria-current");
    });
    if (r.name !== "study") setStudyFullscreen(false);
    if (r.name === "concept") return renderDetail(r.slug);
    if (r.name === "video") return renderVideo(r.slug);
    if (r.name === "library") return renderLibrary();
    if (r.name === "study") return renderStudy();
    if (r.name === "analytics") return renderAnalytics();
    if (r.name === "aws") {
      if (window.AwsStudy && typeof window.AwsStudy.render === "function") return window.AwsStudy.render(root);
      root.textContent = "AWS study failed to load.";
      return;
    }
    return renderHome();
  }

  function renderAnalytics() {
    setChrome("Progress", "your progress", false);
    root.innerHTML = `<div id="analytics-root"></div>`;
    const el = root.querySelector("#analytics-root");
    if (window.WikiAnalytics && typeof WikiAnalytics.render === "function") {
      WikiAnalytics.render(el, {
        esc,
        stats,
        store,
        DATA,
        sectionOf,
        isKnown,
        go,
      });
    } else {
      el.innerHTML = `<div class="timeline-empty">Analytics module loading…</div>`;
    }
  }

  // ---------- automatic GitHub sync ----------
  const BACKUP_APP = "wiki-flashcards";
  const AGENT_APP = "wiki-flashcards-agent";
  const SAVE_DELAY = 2500;
  const syncLabel = document.getElementById("sync-label");
  const connectEl = document.getElementById("connect");
  const connectBtn = document.getElementById("btn-connect");
  let saveTimer = null;
  let saving = false;
  let loadingSync = false;
  let saveAgain = false;
  let retried = false;
  let applyingRemote = false;
  let syncedSnapshot = null;
  let agentUnion = [];
  let agentList = [];
  let agentViewDirty = false;
  let studyFilterOpen = false;
  let swipeHintDismissed = false;

  function pad2(n) {
    return (n < 10 ? "0" : "") + n;
  }
  function hhmm() {
    const now = new Date();
    return pad2(now.getHours()) + ":" + pad2(now.getMinutes());
  }
  function hasToken() {
    try {
      const cfg = JSON.parse(localStorage.getItem("dong-gh-sync") || "null");
      return !!(cfg && cfg.token);
    } catch (e) {
      return false;
    }
  }
  function setSyncStatus(text) {
    if (!syncLabel) return;
    syncLabel.textContent = text || "";
    syncLabel.title = text || "";
  }
  function showConnect() {
    if (connectEl) connectEl.hidden = hasToken();
  }
  function progressSnapshot() {
    return JSON.stringify({
      cards: store.cards,
      analytics: window.WikiAnalytics?.load?.() || null,
    });
  }
  function failSync(err) {
    setSyncStatus(err && err.message ? err.message : String(err));
    showConnect();
  }
  function refreshIfProgressChanged(before) {
    if (!DATA || progressSnapshot() === before) return;
    if (document.querySelector("#study-wrap, .done-panel")) return;
    const active = document.activeElement;
    if (active && (active.tagName === "INPUT" || active.tagName === "TEXTAREA" || active.isContentEditable)) return;
    render();
  }
  function refreshAgentView() {
    if (!DATA || !agentViewDirty) return;
    agentViewDirty = false;
    if (document.querySelector("#study-wrap, .done-panel")) return;
    const active = document.activeElement;
    if (active && (active.tagName === "INPUT" || active.tagName === "TEXTAREA" || active.isContentEditable)) return;
    render();
  }
  function projectAgentEntries() {
    if (!DATA || !window.WikiAgent) return;
    const sectionId = WikiAgent.AGENT_SECTION.id;
    DATA.concepts = DATA.concepts.filter((c) => !c.fromAgent);
    DATA.sections = DATA.sections.filter((s) => s.id !== sectionId);
    bySlug = {};
    for (const c of DATA.concepts) bySlug[c.slug] = c;
    const surface = WikiAgent.surface(DATA.concepts, agentUnion, DATA.sections.map((s) => s.id));
    if (surface.cards.some((c) => c.section === sectionId)) DATA.sections.push(WikiAgent.AGENT_SECTION);
    for (const card of surface.cards) {
      DATA.concepts.push(card);
      bySlug[card.slug] = card;
    }
    agentList = surface.list;
  }
  function applyAgentFile(data) {
    if (!window.WikiAgent) return;
    const next = WikiAgent.unionEntries(agentUnion, data);
    if (next === agentUnion) return;
    agentUnion = next;
    if (DATA) projectAgentEntries();
    agentViewDirty = true;
  }
  function loadAgentSideFile() {
    if (!window.GhSync || !window.WikiAgent || !hasToken()) return Promise.resolve();
    let run;
    try {
      run = GhSync.load(AGENT_APP, applyAgentFile);
    } catch (e) {
      return Promise.resolve();
    }
    return run.then(() => {
      refreshAgentView();
    }, () => {
      agentViewDirty = false;
    });
  }
  function visibleAgentItems() {
    if (!agentList.length) return [];
    if (libSearch) {
      const q = libSearch.toLowerCase();
      return agentList.filter((item) =>
        `${item.title} ${item.note} ${item.conceptSlug} ${item.q} ${item.a}`.toLowerCase().includes(q)
      );
    }
    return libFilter === "all" ? agentList : [];
  }
  function isCommitLink(link) {
    const label = String((link && link.label) || "").trim().toLowerCase();
    const url = String((link && link.url) || "");
    return label === "commit" || /github\.com\/[^/]+\/[^/]+\/commit\//i.test(url);
  }
  function agentListHtml(items) {
    if (!items || !items.length) return "";
    const rows = items.map((item) => {
      const kind = (window.WikiAgent && WikiAgent.KIND_LABELS[item.kind]) || item.kind;
      const open = item.openSlug
        ? `<button type="button" class="agent-open" data-slug="${esc(item.openSlug)}">Open card</button>`
        : "";
      const links = (item.links || []).filter((link) => !isCommitLink(link)).map((link) =>
        `<a class="agent-link" href="${esc(link.url)}" target="_blank" rel="noopener noreferrer">${esc(link.label)}</a>`
      ).join("");
      const note = item.note ? `<div class="row-author">${esc(item.note)}</div>` : "";
      const question = item.q ? `<div class="row-author">Q: ${esc(item.q)}</div>` : "";
      const actions = open || links ? `<div class="agent-actions">${open}${links}</div>` : "";
      return `<div class="agent-row">
        <div class="t"><span>${esc(item.title)}</span><span class="badge agent">${esc(kind)}</span></div>
        ${note}${question}${actions}
      </div>`;
    }).join("");
    return `<section class="home-section" aria-labelledby="agent-title">
      <details class="agent-fold">
        <summary class="section-heading agent-fold-summary">
          <div>
            <span class="eyebrow">From the agent log</span>
            <h2 id="agent-title">Added by agent (${items.length}) <span class="agent-chevron" aria-hidden="true"></span></h2>
          </div>
        </summary>
        ${rows}
      </details>
    </section>`;
  }
  function bindAgentList(scope) {
    scope.querySelectorAll(".agent-open").forEach((btn) => {
      btn.onclick = () => go(`#/c/${encodeURIComponent(btn.dataset.slug)}`);
    });
  }
  function scheduleIfChanged() {
    if (progressSnapshot() === syncedSnapshot) return;
    scheduleSync();
  }
  function scheduleSync() {
    if (!window.GhSync || !hasToken()) {
      showConnect();
      if (!hasToken()) setSyncStatus("Not synced");
      return;
    }
    retried = false;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(pushNow, SAVE_DELAY);
  }
  function progressPayload() {
    return {
      app: BACKUP_APP,
      version: 1,
      exportedAt: new Date().toISOString(),
      cards: store.cards,
      analytics: window.WikiAnalytics?.load?.() || null,
    };
  }
  function applyProgress(data) {
    if (!data || data.app !== BACKUP_APP || !data.cards || typeof data.cards !== "object") {
      throw new Error("This file is not a Wiki Flashcards backup");
    }
    const preKey = `${STORE_KEY}-pre-import`;
    if (localStorage.getItem(preKey) == null) {
      localStorage.setItem(preKey, JSON.stringify({ cards: store.cards, analytics: window.WikiAnalytics?.load?.() }));
    }
    applyingRemote = true;
    try {
      store.cards = WikiAnalytics.mergeCards(store.cards, data.cards);
      save();
      if (data.analytics) WikiAnalytics.mergeFrom(data.analytics);
    } finally {
      applyingRemote = false;
    }
  }
  function pushNow() {
    clearTimeout(saveTimer);
    saveTimer = null;
    if (!window.GhSync || !hasToken()) {
      showConnect();
      if (!hasToken()) setSyncStatus("Not synced");
      return Promise.resolve();
    }
    if (saving || loadingSync) {
      saveAgain = true;
      return Promise.resolve();
    }
    saving = true;
    setSyncStatus("Syncing…");
    const before = progressSnapshot();
    let run;
    try {
      run = GhSync.save(BACKUP_APP, progressPayload, applyProgress, { quiet: true });
    } catch (e) {
      saving = false;
      failSync(e);
      return Promise.resolve();
    }
    return run.then(() => {
      saving = false;
      retried = false;
      syncedSnapshot = progressSnapshot();
      setSyncStatus("Synced " + hhmm());
      showConnect();
      refreshIfProgressChanged(before);
      if (saveAgain) {
        saveAgain = false;
        return pushNow();
      }
    }, (err) => {
      saving = false;
      showConnect();
      if (!retried && /another device/.test(String(err && err.message))) {
        retried = true;
        setSyncStatus("Syncing…");
        saveTimer = setTimeout(pushNow, 1000);
        return;
      }
      failSync(err);
    });
  }
  function pull() {
    if (!window.GhSync) {
      setSyncStatus("GitHub sync failed to load.");
      return Promise.resolve();
    }
    if (saving) {
      saveAgain = true;
      return Promise.resolve();
    }
    if (loadingSync) return Promise.resolve();
    loadingSync = true;
    setSyncStatus("Syncing…");
    const before = progressSnapshot();
    let run;
    try {
      run = GhSync.load(BACKUP_APP, applyProgress);
    } catch (e) {
      loadingSync = false;
      failSync(e);
      return Promise.resolve();
    }
    return run.then(() => {
      loadingSync = false;
      showConnect();
      refreshIfProgressChanged(before);
      return loadAgentSideFile().then(() => pushNow());
    }, (err) => {
      loadingSync = false;
      failSync(err);
    });
  }
  function autoLoad() {
    showConnect();
    if (!window.GhSync) {
      setSyncStatus("GitHub sync failed to load.");
      return;
    }
    if (!hasToken()) {
      setSyncStatus("Not synced");
      return;
    }
    if (loadingSync || saving || saveTimer) return;
    pull();
  }

  function completionBar(pct, label) {
    return `
      <div class="progress-track" role="progressbar" aria-valuemin="0" aria-valuemax="100"
        aria-valuenow="${pct}" aria-label="${esc(label)}">
        <span class="progress-fill" style="width:${pct}%"></span>
      </div>`;
  }

  function sectionRowHtml(s, ss, mode) {
    const pct = ss.total ? Math.round((ss.known / ss.total) * 100) : 0;
    const counts = mode === "study"
      ? `${ss.due} due · ${ss.fresh} new`
      : `${ss.known}/${ss.total} known${ss.due ? ` · ${ss.due} due` : ""}`;
    return `
      <button type="button" class="section-row" data-section="${s.id}">
        <span class="section-dot" style="background:${s.color}"></span>
        <span class="section-row-main">
          <span class="name">${esc(s.title)}</span>
          <span class="counts">${counts}</span>
          ${completionBar(pct, `${s.title}: ${pct}% known`)}
        </span>
        <span class="section-chevron" aria-hidden="true">›</span>
      </button>`;
  }

  // ----- home -----
  function renderHome() {
    const st = stats(null);
    const goal = dailyGoal(null);
    const reviews = todayReviews();
    const pct = goal ? Math.round(Math.min(100, (reviews / goal) * 100)) : 0;
    const queued = st.due + st.fresh;
    const progress = progressFor(st.due);
    const xpLine = progress.level != null ? `Level ${progress.level}` : `${progress.xp || 0} XP`;
    const next = progress.nextBadge;
    setChrome("Study", studyChromeMeta(goal), false);
    let html = `
      <section class="learning-hero" aria-labelledby="learning-title">
        <div class="hero-topline">
          <span class="eyebrow">Today</span>
          <span class="hero-xp">${esc(xpLine)}</span>
        </div>
        <h2 id="learning-title">Today · ${reviews} / ${goal} reviews</h2>
        ${completionBar(pct, `${reviews} of ${goal} reviews today`)}
        <div class="status-stats">
          <button type="button" id="stat-due"><strong>${st.due}</strong><span>Due</span></button>
          <button type="button" id="stat-today"><strong>${reviews}</strong><span>Today</span></button>
          <button type="button" id="stat-streak"><strong>${studyStreak()}</strong><span>Streak</span></button>
        </div>
      </section>
      ${primaryStudyBtn("study-all", queued)}
      ${agentListHtml(agentList)}`;
    if (next && badgeTitle(next)) {
      html += `
        <button type="button" class="milestone-card" id="milestone-card">
          <span class="milestone-icon" aria-hidden="true">★</span>
          <span>
            <span class="eyebrow">Next badge</span>
            <strong>${esc(badgeTitle(next))}</strong>
          </span>
        </button>`;
    }
    html += `
      <section class="home-section" aria-labelledby="sections-title">
        <div class="section-heading">
          <div>
            <span class="eyebrow">Explore your library</span>
            <h2 id="sections-title">Sections</h2>
          </div>
        </div>`;
    for (const s of DATA.sections) {
      if (isAgentSection(s.id)) continue;
      html += sectionRowHtml(s, stats(s.id));
    }
    html += `</section>`;
    root.innerHTML = html;
    root.querySelector("#study-all").onclick = resumeOrStart;
    const dueBtn = root.querySelector("#stat-due");
    if (dueBtn) dueBtn.onclick = () => { libFilter = "due"; go("#/library"); };
    const todayBtn = root.querySelector("#stat-today");
    if (todayBtn) todayBtn.onclick = () => go("#/study");
    const streakBtn = root.querySelector("#stat-streak");
    if (streakBtn) streakBtn.onclick = () => go("#/analytics");
    const mile = root.querySelector("#milestone-card");
    if (mile) mile.onclick = () => go("#/analytics");
    root.querySelectorAll(".section-row").forEach((el) => {
      el.onclick = () => {
        store.libOpen[el.dataset.section] = true;
        save();
        libFilter = "all";
        go("#/library");
      };
    });
    bindAgentList(root);
  }

  // ----- library -----
  let libFilter = "all";
  let libSearch = "";

  function renderLibrary() {
    const st = stats(null);
    setChrome("Library", `${st.total} concepts`, false);
    root.innerHTML = `
      <label class="sr-only" for="search-box">Search concepts</label>
      <input id="search-box" type="search" placeholder="Search concepts or keywords&hellip;" value="${esc(libSearch)}" aria-label="Search concepts" />
      <div class="filter-row">
        ${["all", "unknown", "known", "due", "new"].map((f) =>
          `<button type="button" class="filter-chip ${libFilter === f ? "active" : ""}" data-f="${f}" aria-pressed="${libFilter === f}">${f[0].toUpperCase() + f.slice(1)}</button>`).join("")}
      </div>
      <div id="lib-list"></div>`;
    const box = root.querySelector("#search-box");
    box.oninput = () => { libSearch = box.value; renderLibList(); };
    root.querySelectorAll(".filter-chip").forEach((b) => {
      b.onclick = () => { libFilter = b.dataset.f; renderLibrary(); };
    });
    renderLibList();
  }

  function conceptMatches(c) {
    if (libFilter === "known" && !isKnown(c.slug)) return false;
    if (libFilter === "unknown" && !isUnknown(c.slug)) return false;
    if (libFilter === "due" && !isDue(c.slug)) return false;
    if (libFilter === "new" && !isNew(c.slug)) return false;
    if (libSearch) {
      const q = libSearch.toLowerCase();
      const sources = (c.videos || [])
        .map((s) => { const v = videoOf(s); return v ? `${v.author || ""} ${v.title || ""}` : ""; })
        .join(" ");
      const hay = `${c.title} ${c.slug} ${(c.keywords || []).join(" ")} ${sources}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  }

  function conceptEmoji(c) {
    if (window.WikiAgent && typeof WikiAgent.emojiOf === "function") return WikiAgent.emojiOf(c);
    if (!c || typeof c !== "object") return "";
    const emoji = c.e == null ? "" : String(c.e).trim();
    return emoji || (c.emoji == null ? "" : String(c.emoji).trim());
  }
  /** Same markup older concepts use. A missing emoji leaves the slot empty. */
  function emojiTag(c, tag, className) {
    const emoji = conceptEmoji(c);
    if (!emoji) return "";
    return `<${tag} class="${className}">${esc(emoji)}</${tag}>`;
  }

  function conceptRow(c) {
    let badge = "";
    if (isKnown(c.slug)) badge = `<span class="badge known">Known</span>`;
    else if (isUnknown(c.slug)) badge = `<span class="badge unknown">Unknown</span>`;
    else if (isDue(c.slug)) badge = `<span class="badge due">Due</span>`;
    const kws = (c.keywords || []).slice(0, 4).map((k) => `<span class="kw">${esc(k)}</span>`).join("");
    const emoji = emojiTag(c, "span", "row-emoji");
    const authors = (c.videos || []).map((s) => (videoOf(s) || {}).author).filter(Boolean);
    const uniqAuthors = [...new Set(authors)].slice(0, 2);
    const authorLine = uniqAuthors.length
      ? `<span class="row-author">${esc(uniqAuthors.join(" · "))}</span>`
      : "";
    return `
      <button type="button" class="concept-row" data-slug="${c.slug}">
        <span class="t">${emoji}<span>${esc(c.title)}</span>${badge}</span>
        ${authorLine}
        ${kws ? `<span class="kw-row">${kws}</span>` : ""}
      </button>`;
  }

  function renderLibList() {
    const list = root.querySelector("#lib-list");
    if (!list) return;
    const searching = !!libSearch || libFilter !== "all";
    let html = "";
    if (searching) {
      const matches = DATA.concepts.filter(conceptMatches).slice(0, 200);
      html = matches.length
        ? matches.map(conceptRow).join("")
        : `<div class="empty-note">No concepts match.</div>`;
    } else {
      const loose = DATA.concepts.filter((c) => isAgentSection(c.section) || !DATA.sections.some((s) => s.id === c.section));
      if (loose.length) html += loose.map(conceptRow).join("");
      for (const s of DATA.sections) {
        if (isAgentSection(s.id)) continue;
        const members = DATA.concepts.filter((c) => c.section === s.id);
        if (!members.length) continue;
        const open = !!store.libOpen[s.id];
        const bodyId = `lib-body-${s.id}`;
        html += `
          <div class="lib-group ${open ? "open" : ""}" data-section="${s.id}">
            <button type="button" class="lib-group-head" aria-expanded="${open}" aria-controls="${bodyId}">
              <span class="section-dot" style="background:${s.color}"></span>
              <span class="name">${esc(s.title)}</span>
              <span class="cnt">${members.length}</span>
              <span class="chev">&#8250;</span>
            </button>
            <div class="lib-group-body ${open ? "" : "hidden"}" id="${bodyId}">
              ${open ? members.map(conceptRow).join("") : ""}
            </div>
          </div>`;
      }
    }
    list.innerHTML = html;
    list.querySelectorAll(".lib-group-head").forEach((h) => {
      h.onclick = () => {
        const g = h.closest(".lib-group");
        store.libOpen[g.dataset.section] = !store.libOpen[g.dataset.section];
        save();
        renderLibList();
      };
    });
    bindConceptRows(list);
  }

  function bindConceptRows(scope) {
    scope.querySelectorAll(".concept-row").forEach((r) => {
      r.onclick = () => go(`#/c/${encodeURIComponent(r.dataset.slug)}`);
    });
  }

  // ----- detail -----
  function renderDetail(slug) {
    const c = bySlug[slug];
    if (!c) return renderMissing("Concept not found.");
    setChrome("Concept", "", true);
    if (detailReveal.slug !== slug) {
      detailReveal = { slug, on: false };
    }
    const revealed = detailReveal.on;
    const known = isKnown(slug);
    const qa = reviewText(c);
    const emoji = emojiTag(c, "span", "detail-emoji");
    root.innerHTML = `
      <div class="detail-title">${emoji}${esc(c.title)}
        ${known ? '<span class="badge known">Known</span>' : isUnknown(slug) ? '<span class="badge unknown">Unknown</span>' : ""}
      </div>
      ${c.keywords.length ? `<div class="kw-row">${c.keywords.map((k) => `<span class="kw">${esc(k)}</span>`).join("")}</div>` : ""}
      <div class="panel qa-block">
        <div class="q">Q: ${rich(qa.q)}</div>
        ${revealed ? `<div class="a">A: ${rich(qa.a)}</div>${c.x ? `<div class="x">Example: ${rich(c.x)}</div>` : ""}`
          : `<button type="button" class="reveal-answer" id="reveal-answer">Reveal answer</button>`}
      </div>
      ${c.definition ? `<div class="detail-def">${esc(c.definition)}</div>` : ""}
      ${(c.videos && c.videos.length) ? `<h2 class="head">From these videos</h2>${videoRowsHtml(c.videos, false)}` : ""}
      ${revealed ? `<button type="button" class="toggle-known-btn ${known ? "is-known" : ""}" id="toggle-known">
        ${known ? "&#10003; Marked as known — tap to unmark" : "Mark as known"}
      </button>` : ""}
      ${c.related.length ? `<h2 class="head">Related concepts</h2>
        <div class="related-list">
          ${c.related.map((r) => bySlug[r] ? `<button type="button" class="related-link" data-slug="${r}">${esc(bySlug[r].title)}</button>` : "").join("")}
        </div>` : ""}`;
    const revealBtn = root.querySelector("#reveal-answer");
    if (revealBtn) revealBtn.onclick = () => {
      detailReveal = { slug, on: true };
      render();
    };
    const toggle = root.querySelector("#toggle-known");
    if (toggle) toggle.onclick = () => {
      known ? clearMark(slug) : markKnown(slug);
      render();
    };
    root.querySelectorAll(".related-link").forEach((b) => {
      b.onclick = () => go(`#/c/${encodeURIComponent(b.dataset.slug)}`);
    });
    root.scrollTop = 0;
  }

  function renderMissing(msg) {
    setChrome("Not found", "", true);
    root.innerHTML = `<div class="empty-note">${esc(msg)}</div>
      <button type="button" class="big-btn secondary" id="to-library">Browse the library</button>`;
    root.querySelector("#to-library").onclick = () => go("#/library");
  }

  // ----- one video's concepts (landing target from Wiki Insights) -----
  function renderVideo(slug) {
    const v = videoOf(slug);
    if (!v) return renderMissing("That video is not in this deck yet.");
    const members = poolFor({ videoSlug: slug });
    const st = stats({ videoSlug: slug });
    const queued = st.due + st.fresh;
    const thumb = thumbUrl(v);
    setChrome("Video", `${members.length} concepts`, true);
    root.innerHTML = `
      <div class="vid-hero">
        ${thumb ? `<img class="vid-hero-thumb" src="${esc(thumb)}" alt="" loading="lazy" decoding="async" />` : ""}
        <div class="vid-hero-title">${esc(v.title)}</div>
        ${videoSubtitle(v) ? `<div class="vid-hero-meta">${esc(videoSubtitle(v))}</div>` : ""}
        <div class="vid-hero-actions">
          ${v.insights ? `<a class="vid-act primary" href="${esc(insightsUrl(slug))}">Open insights</a>` : ""}
          <a class="vid-act" href="${esc(v.url)}" target="_blank" rel="noopener noreferrer" aria-label="${esc(v.title)} (opens in new tab)">${watchLabel(v.url)}</a>
        </div>
      </div>
      <div class="status-stats">
        <div><strong>${st.due}</strong><span>Due</span></div>
        <div><strong>${st.known}</strong><span>Known</span></div>
        <div><strong>${st.fresh}</strong><span>New</span></div>
      </div>
      <button type="button" class="primary-action" id="study-video" ${members.length ? "" : "disabled"}>
        <span>
          <small>${queued ? "Study this video" : "Review this video"}</small>
          <strong>${queued ? `Study ${queued} concept${queued === 1 ? "" : "s"}` : `Review all ${members.length}`}</strong>
        </span>
        <span class="primary-arrow" aria-hidden="true">→</span>
      </button>
      <section class="home-section" aria-labelledby="vid-concepts-title">
        <div class="section-heading">
          <div>
            <span class="eyebrow">From this video</span>
            <h2 id="vid-concepts-title">Concepts</h2>
          </div>
        </div>
        <div id="vid-list">${members.map(conceptRow).join("") || `<div class="empty-note">No concepts linked yet.</div>`}</div>
      </section>`;
    root.querySelector("#study-video").onclick = () =>
      startSession({ videoSlug: slug, all: queued === 0 });
    bindConceptRows(root.querySelector("#vid-list"));
    root.scrollTop = 0;
  }

  // ----- study -----
  function startSession(opts) {
    const scope = typeof opts === "string" || !opts ? { sectionId: opts || null } : opts;
    const queue = buildQueue(scope);
    sessionPaused = false;
    session = {
      queue,
      idx: 0,
      flipped: false,
      hint: false,
      total: queue.length,
      sectionId: scope.sectionId || null,
      sectionIds: Array.isArray(scope.sectionIds) && scope.sectionIds.length ? scope.sectionIds.slice() : null,
      videoSlug: scope.videoSlug || null,
      done: 0,
      goal: dailyGoal(scope),
      grades: emptyGrades(),
    };
    saveSession();
    window.WikiAnalytics?.record({
      type: "session_start",
      sectionId: session.sectionId,
      videoSlug: session.videoSlug,
    });
    go("#/study");
  }

  function studyProgressHtml() {
    const n = session.done + 1;
    const pct = session.total ? Math.round((n / session.total) * 100) : 0;
    return `<div id="study-progress">${n} / ${session.total}
      ${completionBar(pct, `Card ${n} of ${session.total}`)}</div>`;
  }

  function bindFlipCard(el) {
    const flip = (e) => {
      if (e.target.closest && (e.target.closest("#hint-btn") || e.target.closest("a"))) return;
      session.flipped = true;
      saveSession();
      setStudyStatus("Answer revealed");
      render();
    };
    el.onclick = flip;
    el.onkeydown = (e) => {
      if (e.target !== el) return;
      if (e.key === " " || e.key === "Enter") {
        e.preventDefault();
        flip(e);
      }
    };
  }

  function setStudyFullscreen(on) {
    studyFullscreen = !!on;
    document.documentElement.classList.toggle("study-fullscreen", studyFullscreen);
  }

  function studyFullscreenBtn() {
    const on = studyFullscreen;
    const label = on ? "Exit full screen" : "Full screen";
    return `<button type="button" class="icon-btn study-fullscreen-btn" id="fullscreen-btn" aria-pressed="${on ? "true" : "false"}" aria-label="${label}">${label}</button>`;
  }

  function bindStudyFullscreen() {
    setStudyFullscreen(studyFullscreen);
    const btn = root.querySelector("#fullscreen-btn");
    if (!btn) return;
    btn.onclick = (e) => {
      e.stopPropagation();
      e.preventDefault();
      setStudyFullscreen(!studyFullscreen);
      render();
    };
  }

  function markSessionKnown() {
    if (!session || session.idx >= session.queue.length) return;
    const slug = session.queue[session.idx];
    markKnown(slug);
    noteDailyAnswer(slug, (session && session.goal) || dailyGoal(null));
    setStudyStatus("Marked as known");
    let extra = 0;
    for (let i = session.queue.length - 1; i > session.idx; i--) {
      if (session.queue[i] === slug) {
        session.queue.splice(i, 1);
        extra += 1;
      }
    }
    session.queue.splice(session.idx, 1);
    session.total = Math.max(session.done + 1, session.total - extra);
    session.flipped = false;
    session.hint = false;
    session.done += 1;
    saveSession();
    render();
  }

  const STUDY_CATS_KEY = "wiki-flashcards-study-cats";
  const SWIPE_HINT_KEY = "wiki-flashcards-swipe-hint";

  function studyCategoryChoices() {
    return (DATA.sections || []).filter((s) => !isAgentSection(s.id));
  }
  function readStudyCategories() {
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(STUDY_CATS_KEY) || "null"); }
    catch (e) { saved = null; }
    const known = studyCategoryChoices().map((s) => s.id);
    const ids = window.StudyFilter ? StudyFilter.resolveStudyCategories(saved, known) : [];
    if (Array.isArray(saved) && saved.length && !ids.length) {
      try { localStorage.removeItem(STUDY_CATS_KEY); } catch (e) { /* keep the fallback in memory */ }
    }
    return ids;
  }
  function writeStudyCategories(ids) {
    try {
      if (!ids || !ids.length) localStorage.removeItem(STUDY_CATS_KEY);
      else localStorage.setItem(STUDY_CATS_KEY, JSON.stringify(ids));
    } catch (e) { /* private mode */ }
  }
  function studyFilterScope() {
    const ids = readStudyCategories();
    return ids.length ? { sectionIds: ids } : null;
  }
  function reviewScope(recap) {
    if (recap && recap.videoSlug) return { videoSlug: recap.videoSlug };
    if (recap && recap.sectionIds && recap.sectionIds.length) return { sectionIds: recap.sectionIds };
    if (recap && recap.sectionId) return recap.sectionId;
    return studyFilterScope();
  }
  function studyFilterLabel(ids) {
    if (!ids.length) return "All";
    if (ids.length === 1) return sectionOf(ids[0]).title;
    return `${ids.length} categories`;
  }
  function studyFilterHtml(due) {
    const ids = readStudyCategories();
    const selected = new Set(ids);
    const choices = studyCategoryChoices();
    const options = [`<label class="study-filter-opt"><input type="checkbox" data-cat="" ${ids.length ? "" : "checked"}> <span>All</span></label>`]
      .concat(choices.map((s) =>
        `<label class="study-filter-opt"><input type="checkbox" data-cat="${esc(s.id)}" ${selected.has(s.id) ? "checked" : ""}> <span>${esc(s.title)}</span></label>`
      )).join("");
    return `<div class="study-filter">
      <button type="button" class="study-filter-btn" id="study-filter-btn" aria-expanded="${studyFilterOpen ? "true" : "false"}" aria-controls="study-filter-panel">
        <span class="study-filter-label">${esc(studyFilterLabel(ids))}</span>
        <span class="study-filter-due">${due} due</span>
        <span class="study-filter-chevron" aria-hidden="true">${studyFilterOpen ? "▾" : "▸"}</span>
      </button>
      <div id="study-filter-panel" class="study-filter-panel" role="group" aria-label="Categories" ${studyFilterOpen ? "" : "hidden"}>
        ${options}
      </div>
    </div>`;
  }
  function bindStudyFilter() {
    const btn = root.querySelector("#study-filter-btn");
    if (btn) btn.onclick = () => {
      studyFilterOpen = !studyFilterOpen;
      render();
      const next = root.querySelector("#study-filter-btn");
      if (next) next.focus();
    };
    root.querySelectorAll(".study-filter-opt input").forEach((input) => {
      input.onchange = () => {
        const choices = studyCategoryChoices().map((s) => s.id);
        const current = readStudyCategories();
        const id = input.dataset.cat || "";
        if (!id) writeStudyCategories([]);
        else if (input.checked) {
          const next = current.concat(id).filter((value, index, all) => all.indexOf(value) === index);
          writeStudyCategories(next.length >= choices.length ? [] : next);
        } else {
          const base = current.length ? current : choices.slice();
          writeStudyCategories(base.filter((value) => value !== id));
        }
        studyFilterOpen = true;
        render();
        const again = root.querySelector(`.study-filter-opt input[data-cat="${CSS.escape(id)}"]`);
        if (again) again.focus();
      };
    });
  }
  function swipeHintSeen() {
    if (swipeHintDismissed) return true;
    try { return localStorage.getItem(SWIPE_HINT_KEY) === "1"; }
    catch (e) { return true; }
  }
  function swipeHintHtml() {
    if (swipeHintSeen()) return "";
    return `<div class="swipe-hint" id="swipe-hint" role="dialog" aria-modal="true" aria-labelledby="swipe-hint-title">
      <div class="swipe-hint-card">
        <span class="eyebrow">Gestures</span>
        <h2 id="swipe-hint-title">Swipe to review</h2>
        <p>Tap the card, or swipe down, to show the answer.</p>
        <div class="swipe-hint-map">
          <span>← Again</span>
          <span>→ Good</span>
          <span>↑ Easy</span>
          <span>↓ Hard</span>
        </div>
        <button type="button" id="swipe-hint-ok">Got it</button>
      </div>
    </div>`;
  }
  function bindSwipeHint() {
    const btn = root.querySelector("#swipe-hint-ok");
    if (!btn) return;
    btn.onclick = () => {
      swipeHintDismissed = true;
      try { localStorage.setItem(SWIPE_HINT_KEY, "1"); } catch (e) { /* private mode */ }
      const el = root.querySelector("#swipe-hint");
      if (el) el.remove();
    };
    btn.focus();
  }
  function commitGesture(action) {
    if (!session || !window.StudyGestures) return;
    if (action === "reveal") {
      if (session.flipped) return;
      session.flipped = true;
      saveSession();
      setStudyStatus("Answer revealed");
      render();
      return;
    }
    if (StudyGestures.gradeFor(action) == null) return;
    applySessionGrade(StudyGestures.gradeFor(action));
  }
  function bindCardSwipe(card) {
    if (!card || !window.StudyGestures || card.dataset.swipeBound) return;
    card.dataset.swipeBound = "1";
    let pointer = null;
    const label = card.querySelector(".swipe-label");
    const reduced = () => !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    const verticalCanScroll = (dy) => {
      const dir = dy < 0 ? "up" : "down";
      return [card, document.getElementById("view-root")].some((node) =>
        node && StudyGestures.canScroll(dir, node.scrollTop, node.scrollHeight, node.clientHeight)
      );
    };
    const paint = (action) => {
      card.classList.remove("is-again", "is-hard", "is-good", "is-easy", "is-reveal");
      const name = StudyGestures.labelFor(action);
      if (label) {
        label.textContent = name;
        label.classList.toggle("is-on", !!name);
      }
      if (name) card.classList.add(action === "reveal" ? "is-reveal" : `is-${action}`);
    };
    const clearDrag = (snap) => {
      card.classList.remove("is-dragging", "is-flying", "is-again", "is-hard", "is-good", "is-easy", "is-reveal");
      if (label) {
        label.textContent = "";
        label.classList.remove("is-on");
      }
      if (snap && !reduced()) {
        card.style.transition = "transform 0.18s var(--ease-out, ease)";
        card.style.transform = "";
        setTimeout(() => { card.style.transition = ""; }, 200);
      } else {
        card.style.transition = "";
        card.style.transform = "";
      }
    };
    const swallowNextClick = () => {
      let stop;
      const timer = setTimeout(() => document.removeEventListener("click", stop, true), 500);
      stop = (event) => {
        clearTimeout(timer);
        event.preventDefault();
        event.stopPropagation();
        document.removeEventListener("click", stop, true);
      };
      document.addEventListener("click", stop, true);
    };
    card.addEventListener("pointerdown", (event) => {
      if (pointer) return;
      if (event.pointerType === "mouse" && event.button !== 0) return;
      const nested = event.target.closest("a, input, textarea, select, button");
      if (nested && nested !== card) return;
      pointer = {
        id: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        t: performance.now(),
        dx: 0,
        dy: 0,
        claimed: false,
        scroll: false,
      };
    });
    card.addEventListener("pointermove", (event) => {
      if (!pointer || event.pointerId !== pointer.id) return;
      pointer.dx = event.clientX - pointer.x;
      pointer.dy = event.clientY - pointer.y;
      const ax = Math.abs(pointer.dx);
      const ay = Math.abs(pointer.dy);
      if (!pointer.claimed && !pointer.scroll) {
        if (ax < 8 && ay < 8) return;
        const preview = StudyGestures.gestureAction({
          dx: pointer.dx,
          dy: pointer.dy,
          flipped: !!(session && session.flipped),
          canScroll: ay > ax && verticalCanScroll(pointer.dy),
          phase: "preview",
        });
        if (preview === "scroll") {
          pointer.scroll = true;
          return;
        }
        pointer.claimed = true;
        if (card.setPointerCapture) {
          try { card.setPointerCapture(event.pointerId); } catch (e) { /* already released */ }
        }
      }
      if (!pointer.claimed || pointer.scroll) return;
      const action = StudyGestures.gestureAction({
        dx: pointer.dx,
        dy: pointer.dy,
        flipped: !!(session && session.flipped),
        canScroll: false,
        phase: "preview",
      });
      card.classList.add("is-dragging");
      card.style.transition = "none";
      card.style.transform = StudyGestures.dragTransform(pointer.dx, pointer.dy, reduced());
      paint(action);
    });
    const endPointer = (event, act) => {
      if (!pointer || event.pointerId !== pointer.id) return;
      const dx = pointer.dx;
      const dy = pointer.dy;
      const claimed = pointer.claimed;
      const dt = Math.max(1, performance.now() - pointer.t);
      pointer = null;
      if (!act || !claimed) {
        clearDrag(true);
        return;
      }
      if (Math.abs(dx) >= 12 || Math.abs(dy) >= 12) swallowNextClick();
      const action = StudyGestures.gestureAction({
        dx, dy, dt,
        flipped: !!(session && session.flipped),
        canScroll: false,
        phase: "commit",
      });
      if (action === "snap" || action === "scroll" || action === "none" || action === "tap") {
        clearDrag(true);
        return;
      }
      const fly = StudyGestures.flyTransform(action, reduced());
      if (!fly) {
        clearDrag(false);
        commitGesture(action);
        return;
      }
      card.classList.add("is-flying");
      card.style.transition = "transform 0.2s var(--ease-out, ease)";
      card.style.transform = fly;
      setTimeout(() => commitGesture(action), 180);
    };
    card.addEventListener("pointerup", (event) => endPointer(event, true));
    card.addEventListener("pointercancel", (event) => endPointer(event, false));
    card.addEventListener("touchmove", (event) => {
      if (!pointer || !pointer.claimed) return;
      if (event.cancelable) event.preventDefault();
    }, { passive: false });
  }

  function renderStudy() {
    if (!session || session.idx >= session.queue.length) return renderStudyEntryOrDone();
    if (sessionPaused) {
      sessionPaused = false;
      window.WikiAnalytics?.record({
        type: "session_resume",
        sectionId: session.sectionId,
        videoSlug: session.videoSlug,
      });
      saveSession();
    }
    const slug = session.queue[session.idx];
    const c = bySlug[slug];
    if (!c) {
      advance();
      return;
    }
    const sec = sectionOf(c.section);
    const qa = reviewText(c);
    setChrome("Study", studyChromeMeta(session.goal), false);

    if (!session.flipped) {
      root.innerHTML = `
        <div id="study-wrap">
          <div class="study-tools">${studyFullscreenBtn()}</div>
          ${studyProgressHtml()}
          <button type="button" class="flashcard" id="card" aria-label="Reveal answer">
            <div class="swipe-label" aria-hidden="true"></div>
            <div class="side-label"><span class="side-dot" style="background:${sec.color}" aria-hidden="true"></span>Question &middot; ${esc(sectionLabel(c.section))}</div>
            ${emojiTag(c, "div", "card-emoji")}
            <div class="q-text">${rich(qa.q)}</div>
            <div class="tap-hint">Tap card to reveal answer</div>
          </button>
          ${session.hint
            ? `<div class="kw-row" style="margin-top:14px">${c.keywords.map((k) => `<span class="kw">${esc(k)}</span>`).join("")}</div>`
            : `<button type="button" class="hint-btn" id="hint-btn">Show keywords hint</button>`}
        </div>
        ${swipeHintHtml()}`;
      root.querySelector("#card").onclick = () => {
        session.flipped = true;
        saveSession();
        setStudyStatus("Answer revealed");
        render();
      };
      const hb = root.querySelector("#hint-btn");
      if (hb) hb.onclick = () => {
        session.hint = true;
        saveSession();
        render();
      };
      bindStudyFullscreen();
      bindCardSwipe(root.querySelector("#card"));
      bindSwipeHint();
    } else {
      root.innerHTML = `
        <div id="study-wrap">
          <div class="study-tools">${studyFullscreenBtn()}</div>
          ${studyProgressHtml()}
          <div class="flashcard" id="card">
            <div class="swipe-label" aria-hidden="true"></div>
            <div class="side-label"><span class="side-dot" style="background:${sec.color}" aria-hidden="true"></span>Answer</div>
            <p class="answer-swipe-hint">👉 Swipe right = Good · 👈 Swipe left = Again</p>
            ${emojiTag(c, "div", "card-emoji small")}
            <div class="a-text">${rich(qa.a)}</div>
            ${c.x ? `<div class="x-text"><span class="x-label">Example</span>${rich(c.x)}</div>` : ""}
            <div class="concept-name">${esc(c.title)}</div>
            ${c.keywords.length ? `<div class="kw-row" style="margin-top:10px">${c.keywords.slice(0, 5).map((k) => `<span class="kw">${esc(k)}</span>`).join("")}</div>` : ""}
            ${videoRowsHtml((c.videos || []).slice(0, 2), true)}
          </div>
          <div class="grade-row">
            <button type="button" class="known-btn mark-known" id="mark-known-btn" aria-label="Mark as known">Mark as known</button>
          </div>
        </div>
        ${swipeHintHtml()}`;
      const knownBtn = root.querySelector("#mark-known-btn");
      if (knownBtn) knownBtn.onclick = () => markSessionKnown();
      bindStudyFullscreen();
      bindCardSwipe(root.querySelector("#card"));
      bindSwipeHint();
    }
  }

  function applySessionGrade(g) {
    if (!session || !session.flipped || session.idx >= session.queue.length) return;
    const slug = session.queue[session.idx];
    const when = g === 0 ? "repeat now" : `again in ${previewInterval(slug, g)}`;
    grade(slug, g);
    setStudyStatus(`${GRADE_LABELS[g]} — ${when}`);
    if (g === 0) {
      const pos = Math.min(session.queue.length, session.idx + 4);
      session.queue.splice(pos, 0, slug);
      session.total += 1;
    }
    saveSession();
    advance();
  }

  function previewInterval(slug, g) {
    const c = store.cards[slug] || { int: 0, ease: 2.5 };
    let d;
    if (g === 1) d = c.int === 0 ? 1 : Math.max(c.int + 1, Math.round(c.int * 1.2));
    else if (g === 2) d = c.int === 0 ? 1 : Math.round(c.int * c.ease);
    else d = c.int === 0 ? 3 : Math.round(c.int * c.ease * 1.3);
    d = Math.min(d, 365);
    return d === 1 ? "1 day" : d < 30 ? `${d} days` : `${Math.round(d / 30)} mo`;
  }

  function advance() {
    session.idx += 1;
    session.done += 1;
    session.flipped = false;
    session.hint = false;
    saveSession();
    render();
  }

  function renderStudyEntryOrDone() {
    setStudyFullscreen(false);
    const finished = session && session.idx >= session.queue.length && session.total > 0;
    const scope = finished ? reviewScope(session) : studyFilterScope();
    const st = stats(scope);
    const goal = (session && session.goal) || dailyGoal(scope);
    setChrome("Study", studyChromeMeta(goal), false);
    if (finished) {
      const recap = session;
      const g = recap.grades || emptyGrades();
      if (recap.done >= 1) {
        window.WikiAnalytics?.record({
          type: "session_end",
          cards: recap.done,
          sectionId: recap.sectionId,
          videoSlug: recap.videoSlug,
          grades: recap.grades,
        });
      }
      const fromVideo = recap.videoSlug;
      const progress = progressFor(st.due);
      const reviews = todayReviews();
      const met = reviews >= (recap.goal || goal);
      const next = badgeTitle(progress.nextBadge);
      const xpLine = progress.level != null
        ? `Level ${progress.level} · ${progress.xp || 0} XP`
        : `${progress.xp || 0} XP`;
      session = null;
      sessionPaused = false;
      clearStoredSession();
      root.innerHTML = `
        <div class="done-panel">
          <span class="eyebrow">Session</span>
          <h3>Session complete</h3>
          <p>${recap.done} reviewed · ${g.again} again · ${g.hard} hard · ${g.good} good · ${g.easy} easy</p>
          <p>${st.due} still due · ${esc(xpLine)}${met ? " · Daily goal met" : ""}</p>
          ${next ? `<p>Next badge: ${esc(next)}</p>` : ""}
          <button type="button" class="primary-action" id="again-btn" ${st.due + st.fresh === 0 ? "disabled" : ""}>
            <span><small>Keep going</small><strong>Study more</strong></span>
            <span class="primary-arrow" aria-hidden="true">→</span>
          </button>
          ${fromVideo ? `<button type="button" class="big-btn secondary" id="video-btn">Back to the video</button>` : ""}
          ${insightsReturnUrl() ? `<a class="big-btn secondary" id="insights-btn" href="${esc(insightsReturnUrl())}">Back to Insights</a>` : ""}
          <button type="button" class="big-btn secondary" id="home-btn">Back to home</button>
        </div>`;
      root.querySelector("#again-btn").onclick = () => startSession(reviewScope(recap));
      const videoBtn = root.querySelector("#video-btn");
      if (videoBtn) videoBtn.onclick = () => go(`#/v/${encodeURIComponent(fromVideo)}`);
      root.querySelector("#home-btn").onclick = () => go("#/");
      return;
    }
    const queued = st.due + st.fresh;
    let html = `
      ${studyFilterHtml(st.due)}
      <section class="learning-hero" aria-labelledby="study-title">
        <span class="eyebrow">Study queue</span>
        <h2 id="study-title">${st.due} due · ${st.fresh} new</h2>
        <div class="status-stats">
          <div><strong>${st.due}</strong><span>Due</span></div>
          <div><strong>${st.fresh}</strong><span>New</span></div>
          <div><strong>${st.known}</strong><span>Known</span></div>
        </div>
      </section>
      ${primaryStudyBtn("study-all", queued, goal)}
      <section class="home-section" aria-labelledby="study-sections-title">
        <div class="section-heading">
          <div>
            <span class="eyebrow">Narrow the queue</span>
            <h2 id="study-sections-title">Study one section</h2>
          </div>
        </div>`;
    for (const s of DATA.sections) html += sectionRowHtml(s, stats(s.id), "study");
    html += `</section>`;
    root.innerHTML = html;
    bindStudyFilter();
    root.querySelector("#study-all").onclick = () => startSession(studyFilterScope());
    root.querySelectorAll(".section-row").forEach((el) => {
      el.onclick = () => startSession(el.dataset.section);
    });
  }

  // ---------- boot ----------
  captureInsightsReturn();
  backBtn.onclick = goBack;
  tabs.forEach((b) => (b.onclick = () => {
    go(TAB_ROUTES[b.dataset.tab]);
  }));
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && studyFullscreen) {
      e.preventDefault();
      setStudyFullscreen(false);
      if (DATA) render();
      return;
    }
    if (!session || !session.flipped) return;
    const t = e.target;
    if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
    const n = Number(e.key);
    if (n >= 1 && n <= 4) {
      e.preventDefault();
      applySessionGrade(2);
    }
  });
  window.addEventListener("hashchange", () => {
    if (pendingDepth !== null) {
      history.replaceState({ d: pendingDepth }, "");
      pendingDepth = null;
    } else if (!history.state) {
      // Hash changed from outside the app (pasted link, external anchor).
      history.replaceState({ d: 0 }, "");
    }
    if (DATA) {
      render();
      root.focus();
    }
  });
  if (!history.state) history.replaceState({ d: 0 }, "");

  if (connectBtn) {
    connectBtn.addEventListener("click", () => {
      if (!loadingSync && !saving) pull();
    });
  }
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden" && saveTimer) pushNow();
    if (document.visibilityState === "visible") autoLoad();
  });
  showConnect();
  if (!window.GhSync) setSyncStatus("GitHub sync failed to load.");
  else setSyncStatus(hasToken() ? "Syncing…" : "Not synced");

  function attachAwsCourse(pack) {
    if (!pack || !window.AwsStudy || !AwsStudy.core || typeof AwsStudy.core.cardsFromCourse !== "function") return;
    const built = AwsStudy.core.cardsFromCourse(pack);
    if (!built.cards.length || !built.section) return;
    if (!DATA.sections.some((s) => s.id === built.section.id)) DATA.sections.push(built.section);
    DATA.videos[built.video.slug] = built.video;
    for (const card of built.cards) {
      if (!card || !card.slug || bySlug[card.slug]) continue;
      DATA.concepts.push(card);
      bySlug[card.slug] = card;
    }
  }

  Promise.all([
    fetch("data/concepts.json").then((r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.json();
    }),
    fetch("data/aws-course.json?v=2").then((r) => (r.ok ? r.json() : null)).catch(() => null),
  ])
    .then(([data, coursePack]) => {
      DATA = data;
      DATA.videos = DATA.videos || {};
      for (const c of data.concepts) {
        if (!c) continue;
        c.e = conceptEmoji(c);
        const qa = reviewText(c);
        if (!textField(c.q) && qa.q) c.q = qa.q;
        if (!textField(c.a) && qa.a) c.a = qa.a;
        bySlug[c.slug] = c;
      }
      attachAwsCourse(coursePack);
      session = hydrateSession(store.session);
      sessionPaused = !!session;
      window.WikiAnalytics?.bootstrapGamification?.({ dueCount: stats(null).due });
      syncedSnapshot = progressSnapshot();
      render();
      if (window.GhSync) {
        setInterval(autoLoad, 60000);
        autoLoad();
      }
    })
    .catch((err) => {
      root.innerHTML = `<div class="empty-note">Failed to load data (${esc(err.message)}).<br>This app must be served over HTTP, not opened as a file.</div>`;
    });
})();
