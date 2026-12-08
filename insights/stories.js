/**
 * Wiki Stories (read-only). Data contract: "Wiki Stories (wiki-stories/)" in
 * Dong-Xuyong/progress-sync CONTRACT.md. This app never writes there.
 *
 *   normalizeIndex(data)        -> entries, unique by slug, newest first
 *   normalizeStory(data, slug)  -> story | null
 *   createStore({ gh, caches }) -> { loadIndex, loadStory, audioUrl }
 *       gh is GhSync (hasToken, readRaw, readBlob); the token never leaves it.
 *   initialState(), reduce(state, action), nextKey(order, key, failed)
 *       Pure expand/play state. One lesson plays at a time.
 */
(function (root) {
  "use strict";

  var INDEX_PATH = "wiki-stories/index.json";
  var STORY_DIR = "wiki-stories/";
  var AUDIO_DIR = "wiki-stories-audio/";
  var AUDIO_CACHE = "wiki-stories-audio-v1";
  // Cache API keys only; nothing is ever fetched from this origin.
  var CACHE_ORIGIN = "https://wiki-stories.invalid/";
  var SLUG_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

  function validSlug(slug) {
    return typeof slug === "string" && SLUG_RE.test(slug) && slug.indexOf("..") === -1;
  }

  function text(value) {
    return typeof value === "string" ? value.trim() : "";
  }

  function count(value) {
    var n = Number(value);
    return Number.isFinite(n) && n >= 0 ? n : 0;
  }

  function timeOf(iso) {
    var t = Date.parse(iso);
    return Number.isNaN(t) ? -Infinity : t;
  }

  function normalizeIndex(data) {
    if (!Array.isArray(data)) return [];
    var bySlug = new Map();
    data.forEach(function (raw) {
      if (!raw || typeof raw !== "object" || !validSlug(raw.slug)) return;
      var entry = {
        slug: raw.slug,
        videoId: text(raw.videoId),
        generatedAt: text(raw.generatedAt),
        lessons: Math.floor(count(raw.lessons)),
        audioBytes: count(raw.audioBytes),
      };
      var prev = bySlug.get(entry.slug);
      if (!prev || timeOf(entry.generatedAt) > timeOf(prev.generatedAt)) bySlug.set(entry.slug, entry);
    });
    return Array.from(bySlug.values()).sort(function (a, b) {
      var dt = timeOf(b.generatedAt) - timeOf(a.generatedAt);
      if (dt) return dt;
      return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
    });
  }

  function audioPath(raw, slug, n) {
    var path = text(raw);
    if (path.indexOf(AUDIO_DIR) === 0 && !/(^|\/)\.\.(\/|$)/.test(path)) return path;
    return AUDIO_DIR + slug + "/" + n + ".mp3";
  }

  function normalizeLesson(raw, slug) {
    if (!raw || typeof raw !== "object") return null;
    var n = Number(raw.n);
    if (!Number.isInteger(n) || n < 1) return null;
    return {
      n: n,
      title: text(raw.title) || "Lesson " + n,
      lesson: text(raw.lesson),
      story: text(raw.story),
      takeaway: text(raw.takeaway),
      phraseToSteal: text(raw.phraseToSteal),
      lifeTags: Array.isArray(raw.lifeTags) ? raw.lifeTags.map(text).filter(Boolean) : [],
      audio: audioPath(raw.audio, slug, n),
      durationSec: count(raw.durationSec),
      bytes: Math.floor(count(raw.bytes)),
      words: Math.floor(count(raw.words)),
    };
  }

  function normalizeStory(data, slug) {
    if (!data || typeof data !== "object" || Array.isArray(data)) return null;
    var id = validSlug(slug) ? slug : validSlug(data.slug) ? data.slug : "";
    if (!id || !Array.isArray(data.lessons)) return null;
    var byN = new Map();
    data.lessons.forEach(function (raw) {
      var lesson = normalizeLesson(raw, id);
      if (lesson && !byN.has(lesson.n)) byN.set(lesson.n, lesson);
    });
    var lessons = Array.from(byN.values()).sort(function (a, b) {
      return a.n - b.n;
    });
    if (!lessons.length) return null;
    return {
      slug: id,
      videoId: text(data.videoId),
      videoUrl: text(data.videoUrl),
      videoTitle: text(data.videoTitle),
      channel: text(data.channel),
      generatedAt: text(data.generatedAt),
      voice: text(data.voice),
      lessons: lessons,
    };
  }

  function parseJson(body) {
    if (body == null) return null;
    var trimmed = String(body).trim();
    if (!trimmed) return null;
    return JSON.parse(trimmed);
  }

  function createStore(opts) {
    opts = opts || {};
    var gh = opts.gh;
    var cacheStorage = opts.caches || null;
    var createObjectURL =
      opts.createObjectURL ||
      function (blob) {
        return URL.createObjectURL(blob);
      };
    var indexPromise = null;
    var stories = new Map();
    var audioUrls = new Map();

    function hasToken() {
      return !!(gh && typeof gh.hasToken === "function" && gh.hasToken());
    }

    function loadIndex(options) {
      if (indexPromise && !(options && options.refresh)) return indexPromise;
      if (!hasToken()) return Promise.resolve({ status: "no-token", entries: [] });
      indexPromise = gh
        .readRaw(INDEX_PATH)
        .then(function (body) {
          var entries = normalizeIndex(parseJson(body));
          return { status: entries.length ? "ok" : "empty", entries: entries };
        })
        .catch(function (err) {
          indexPromise = null;
          return { status: "error", entries: [], error: err && err.message ? err.message : "Load failed" };
        });
      return indexPromise;
    }

    function loadStory(slug) {
      if (!validSlug(slug)) return Promise.resolve(null);
      if (stories.has(slug)) return stories.get(slug);
      if (!hasToken()) return Promise.resolve(null);
      var pending = gh.readRaw(STORY_DIR + slug + ".json").then(function (body) {
        return normalizeStory(parseJson(body), slug);
      });
      stories.set(slug, pending);
      pending.catch(function () {
        stories.delete(slug);
      });
      return pending;
    }

    function openCache() {
      if (!cacheStorage || typeof cacheStorage.open !== "function") return Promise.resolve(null);
      return cacheStorage.open(AUDIO_CACHE).catch(function () {
        return null;
      });
    }

    function fetchAudio(lesson) {
      var key = CACHE_ORIGIN + lesson.audio + "?b=" + lesson.bytes;
      return openCache().then(function (cache) {
        var cached = cache
          ? cache.match(key).catch(function () {
              return null;
            })
          : Promise.resolve(null);
        return cached.then(function (hit) {
          if (hit) return hit.blob();
          return gh.readBlob(lesson.audio).then(function (blob) {
            if (!blob || !blob.size) return null;
            var mp3 = new Blob([blob], { type: "audio/mpeg" });
            if (cache) {
              cache
                .delete(CACHE_ORIGIN + lesson.audio, { ignoreSearch: true })
                .then(function () {
                  return cache.put(
                    key,
                    new Response(mp3, { headers: { "Content-Type": "audio/mpeg" } })
                  );
                })
                .catch(function () {});
            }
            return mp3;
          });
        });
      });
    }

    /** Resolves an object URL, or null when the MP3 is not in the repo yet. */
    function audioUrl(lesson) {
      if (!lesson || !lesson.audio) return Promise.resolve(null);
      if (audioUrls.has(lesson.audio)) return audioUrls.get(lesson.audio);
      if (!hasToken()) return Promise.resolve(null);
      var pending = fetchAudio(lesson).then(function (blob) {
        if (!blob) {
          audioUrls.delete(lesson.audio);
          return null;
        }
        var type = blob.type === "audio/mpeg" ? blob : new Blob([blob], { type: "audio/mpeg" });
        return createObjectURL(type);
      });
      audioUrls.set(lesson.audio, pending);
      pending.catch(function () {
        audioUrls.delete(lesson.audio);
      });
      return pending;
    }

    return { hasToken: hasToken, loadIndex: loadIndex, loadStory: loadStory, audioUrl: audioUrl };
  }

  function storyKey(slug, n) {
    return slug + "#" + n;
  }

  function initialState() {
    return { open: {}, current: null, status: "idle", time: 0, duration: 0, failed: {} };
  }

  function nextKey(order, key, failed) {
    var list = Array.isArray(order) ? order : [];
    var skip = failed || {};
    for (var i = list.indexOf(key) + 1; i > 0 && i < list.length; i++) {
      if (!skip[list[i]]) return list[i];
    }
    return null;
  }

  function assign(state, changes) {
    var out = {};
    Object.keys(state).forEach(function (k) {
      out[k] = state[k];
    });
    Object.keys(changes).forEach(function (k) {
      out[k] = changes[k];
    });
    return out;
  }

  function startState(state, key, duration) {
    var failed = assign(state.failed, {});
    delete failed[key];
    return assign(state, {
      current: key,
      status: "loading",
      time: 0,
      duration: count(duration),
      failed: failed,
    });
  }

  /**
   * Actions: toggle {key}, press {key, duration}, playing {key, duration},
   * paused {key}, progress {key, time, duration}, ended {key, order, autoplay},
   * fail {key, reason}, stop. A press on the paused lesson gives "resuming"
   * until the element reports "playing".
   */
  function reduce(state, action) {
    var s = state || initialState();
    var a = action || {};
    var mine = a.key != null && a.key === s.current;
    switch (a.type) {
      case "toggle": {
        var open = assign(s.open, {});
        if (open[a.key]) delete open[a.key];
        else open[a.key] = true;
        return assign(s, { open: open });
      }
      case "press":
        if (mine && s.status !== "paused" && s.status !== "idle") return assign(s, { status: "paused" });
        if (mine && s.status === "paused") return assign(s, { status: "resuming" });
        return startState(s, a.key, a.duration);
      case "playing":
        if (!mine) return s;
        return assign(s, { status: "playing", duration: count(a.duration) || s.duration });
      case "paused":
        if (!mine || s.status === "idle") return s;
        return assign(s, { status: "paused" });
      case "progress":
        if (!mine) return s;
        return assign(s, { time: count(a.time), duration: count(a.duration) || s.duration });
      case "ended": {
        if (!mine) return s;
        var next = a.autoplay ? nextKey(a.order, a.key, s.failed) : null;
        if (next) return startState(s, next, 0);
        return assign(s, { current: null, status: "idle", time: 0, duration: 0 });
      }
      case "fail": {
        var failed = assign(s.failed, {});
        failed[a.key] = a.reason || "error";
        if (!mine) return assign(s, { failed: failed });
        return assign(s, { failed: failed, current: null, status: "idle", time: 0, duration: 0 });
      }
      case "stop":
        return assign(s, { current: null, status: "idle", time: 0, duration: 0 });
      default:
        return s;
    }
  }

  function formatTime(seconds) {
    var total = Math.max(0, Math.floor(Number(seconds) || 0));
    var m = Math.floor(total / 60);
    var sec = total % 60;
    return m + ":" + (sec < 10 ? "0" : "") + sec;
  }

  var api = {
    INDEX_PATH: INDEX_PATH,
    AUDIO_CACHE: AUDIO_CACHE,
    validSlug: validSlug,
    normalizeIndex: normalizeIndex,
    normalizeStory: normalizeStory,
    createStore: createStore,
    storyKey: storyKey,
    initialState: initialState,
    reduce: reduce,
    nextKey: nextKey,
    formatTime: formatTime,
  };

  root.WikiStories = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
