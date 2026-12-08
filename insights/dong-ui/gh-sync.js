/**
 * dong-ui GitHub progress sync: one JSON file per app in a private repo.
 * The token lives in localStorage, shared by every app on this origin.
 *
 *   GhSync.save(appId, getPayload, applyPayload) -> Promise<message>
 *   GhSync.load(appId, applyPayload)             -> Promise<message>
 *   GhSync.read(appId) -> Promise<data|null>
 *       GET only, same Contents request and token as load/save. Does not
 *       prompt. Resolves null when there is no token, the file is missing
 *       (404), or the body is empty. Never writes. save refuses "*-agent".
 *   GhSync.hasToken() -> boolean
 *   GhSync.readRaw(path)  -> Promise<string|null>
 *   GhSync.readBlob(path) -> Promise<Blob|null>
 *       GET any repo path with Accept: application/vnd.github.raw, so the
 *       body is the file itself (no base64 .content, no 1 MB JSON cap).
 *       Same token and 401 handling as read. Resolve null when there is no
 *       token or the file is missing (404). Never prompt, never write.
 */
(function (global) {
  "use strict";

  var CONFIG_KEY = "dong-gh-sync";
  var DEFAULT_REPO = "Dong-Xuyong/progress-sync";
  var API = "https://api.github.com/repos/";

  function peekConfig() {
    try {
      var cfg = JSON.parse(localStorage.getItem(CONFIG_KEY) || "null");
      if (cfg && cfg.token) return cfg;
    } catch (e) {}
    return null;
  }

  function isAgentSideFile(appId) {
    return /-agent$/.test(String(appId || ""));
  }

  function getConfig() {
    var cfg = peekConfig();
    if (cfg) return cfg;
    var token = global.prompt(
      "Paste a GitHub fine-grained token with Contents read/write on " +
        DEFAULT_REPO +
        " only.\nIt is saved in this browser for all your apps."
    );
    if (!token || !token.trim()) throw new Error("No GitHub token, sync cancelled");
    cfg = { token: token.trim(), repo: DEFAULT_REPO };
    localStorage.setItem(CONFIG_KEY, JSON.stringify(cfg));
    return cfg;
  }

  function toBase64(str) {
    return btoa(unescape(encodeURIComponent(str)));
  }

  function fromBase64(b64) {
    return decodeURIComponent(escape(atob(String(b64).replace(/\s/g, ""))));
  }

  function request(cfg, method, path, body) {
    return fetch(API + cfg.repo + "/contents/" + path, {
      method: method,
      cache: "no-store",
      headers: {
        Authorization: "Bearer " + cfg.token,
        Accept: "application/vnd.github+json",
      },
      body: body ? JSON.stringify(body) : undefined,
    }).then(function (res) {
      if (res.status === 401) {
        localStorage.removeItem(CONFIG_KEY);
        throw new Error("GitHub token rejected; you will be asked for a new one");
      }
      if (res.status === 404 && method === "GET") return null;
      if (res.status === 409) throw new Error("Saved from another device meanwhile; try again");
      if (!res.ok) throw new Error("GitHub error " + res.status);
      return res.json();
    });
  }

  function fetchRemote(cfg, appId) {
    return request(cfg, "GET", appId + ".json").then(function (file) {
      if (!file) return null;
      return { sha: file.sha, data: JSON.parse(fromBase64(file.content)) };
    });
  }

  function read(appId) {
    var cfg = peekConfig();
    if (!cfg) return Promise.resolve(null);
    return request(cfg, "GET", appId + ".json").then(function (file) {
      if (!file || file.content == null) return null;
      var text = "";
      try {
        text = fromBase64(file.content).trim();
      } catch (e) {
        return null;
      }
      if (!text) return null;
      return JSON.parse(text);
    });
  }

  function hasToken() {
    return !!peekConfig();
  }

  function requestRaw(path, init) {
    var cfg = peekConfig();
    if (!cfg) return Promise.resolve(null);
    var clean = String(path || "").replace(/^\/+/, "");
    if (!clean || /(^|\/)\.\.(\/|$)/.test(clean)) {
      return Promise.reject(new Error("Invalid path"));
    }
    var encoded = clean.split("/").map(encodeURIComponent).join("/");
    return fetch(API + cfg.repo + "/contents/" + encoded, {
      method: "GET",
      cache: (init && init.cache) || "default",
      headers: {
        Authorization: "Bearer " + cfg.token,
        Accept: "application/vnd.github.raw",
      },
    }).then(function (res) {
      if (res.status === 401) {
        localStorage.removeItem(CONFIG_KEY);
        throw new Error("GitHub token rejected; you will be asked for a new one");
      }
      if (res.status === 404) return null;
      if (!res.ok) throw new Error("GitHub error " + res.status);
      return res;
    });
  }

  function readRaw(path) {
    return requestRaw(path, { cache: "no-store" }).then(function (res) {
      return res ? res.text() : null;
    });
  }

  function readBlob(path) {
    return requestRaw(path).then(function (res) {
      return res ? res.blob() : null;
    });
  }

  function save(appId, getPayload, applyPayload) {
    if (isAgentSideFile(appId)) {
      return Promise.reject(new Error("Agent side files are read-only"));
    }
    var cfg;
    if (
      !global.confirm("Save " + appId + " progress to GitHub?") ||
      !global.confirm("Are you sure? This updates the copy your other devices load.")
    ) {
      return Promise.reject(new Error("Save cancelled"));
    }
    try {
      cfg = getConfig();
    } catch (e) {
      return Promise.reject(e);
    }
    return fetchRemote(cfg, appId).then(function (remote) {
      if (remote) applyPayload(remote.data);
      var body = {
        message: "Save " + appId + " progress",
        content: toBase64(JSON.stringify(getPayload())),
      };
      if (remote) body.sha = remote.sha;
      return request(cfg, "PUT", appId + ".json", body).then(function () {
        return "Saved to GitHub";
      });
    });
  }

  function load(appId, applyPayload) {
    var cfg;
    try {
      cfg = getConfig();
    } catch (e) {
      return Promise.reject(e);
    }
    return fetchRemote(cfg, appId).then(function (remote) {
      if (!remote) return "Nothing saved on GitHub yet";
      applyPayload(remote.data);
      return "Imported from GitHub";
    });
  }

  global.GhSync = {
    save: save,
    load: load,
    read: read,
    hasToken: hasToken,
    readRaw: readRaw,
    readBlob: readBlob,
  };
})(typeof window !== "undefined" ? window : globalThis);
