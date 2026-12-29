/**
 * Wiki Stories delivery cues. Spec: Dong-Xuyong/progress-sync docs/story-cues-spec.md
 *
 *   parse(text)              -> tokens
 *   strip(text)              -> spoken plain text
 *   hasMarkup(text)          -> boolean
 *   cuesIn(text)             -> cue ids in legend order
 *   renderStoryHtml(text)    -> escaped paragraph HTML
 *   legendHtml(ids)          -> compact collapsible legend
 *   tooltipModel(cue, note)  -> { name, meaning, note, action, reason }
 *
 * Table-driven, dependency-free. HTML output is escaped; unknown cues become
 * plain inner text. Text without markup is unchanged by strip().
 */
(function (root) {
  "use strict";

  var CUES = {
    pause: {
      id: "pause",
      kind: "point",
      name: "Pause",
      symbol: "‖",
      color: "#64748B",
      meaning: "Short silence; gives listeners time to understand.",
    },
    "pause-long": {
      id: "pause-long",
      kind: "point",
      name: "Long pause",
      symbol: "‖ ‖",
      color: "#475569",
      meaning: "About three seconds; builds anticipation or gives time before an answer.",
    },
    breath: {
      id: "breath",
      kind: "point",
      name: "Breath",
      symbol: "~",
      color: "#0F766E",
      meaning: "Take a quiet breath and reset before continuing.",
    },
    slow: {
      id: "slow",
      kind: "span",
      name: "Slow down",
      symbol: "−",
      color: "#2563EB",
      meaning: "Slow down to highlight an important point.",
    },
    fast: {
      id: "fast",
      kind: "span",
      name: "Speed up",
      symbol: "+",
      color: "#EA580C",
      meaning: "Speak faster for excitement or a rush of action, staying clear.",
    },
    loud: {
      id: "loud",
      kind: "span",
      name: "Louder",
      symbol: "▲",
      color: "#DC2626",
      meaning: "Project with confidence; never shout.",
    },
    soft: {
      id: "soft",
      kind: "span",
      name: "Softer",
      symbol: "▼",
      color: "#4F46E5",
      meaning: "Lower the volume for intimacy, secrecy, or calm, while keeping the words clear.",
    },
    up: {
      id: "up",
      kind: "span",
      name: "Raise pitch",
      symbol: "↑",
      color: "#B45309",
      meaning: "Raise pitch for curiosity, surprise, or enthusiasm.",
    },
    down: {
      id: "down",
      kind: "span",
      name: "Drop pitch",
      symbol: "↓",
      color: "#7C3AED",
      meaning: "Lower pitch for seriousness or a confident ending.",
    },
    stress: {
      id: "stress",
      kind: "span",
      name: "Stress a word",
      symbol: "W",
      color: "#BE185D",
      meaning: "Emphasize the word that carries the meaning; usually one word.",
    },
    gesture: {
      id: "gesture",
      kind: "span",
      name: "Gesture",
      symbol: "↗",
      color: "#15803D",
      meaning: "Use a purposeful hand or body movement.",
      splitNote: true,
    },
    face: {
      id: "face",
      kind: "span",
      name: "Facial expression",
      symbol: "◉",
      color: "#0E7490",
      meaning: "Match the face to the emotion of the words.",
      splitNote: true,
    },
  };

  var CUE_ORDER = [
    "pause",
    "pause-long",
    "breath",
    "slow",
    "fast",
    "loud",
    "soft",
    "up",
    "down",
    "stress",
    "gesture",
    "face",
  ];

  function cueOf(id) {
    return Object.prototype.hasOwnProperty.call(CUES, id) ? CUES[id] : null;
  }

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, function (ch) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch];
    });
  }

  function splitNote(cueId, note) {
    var text = String(note || "").trim();
    var meta = cueOf(cueId);
    if (!meta || !meta.splitNote || !text) return { action: "", reason: text };
    var cut = text.indexOf(";");
    if (cut === -1) return { action: "", reason: text };
    return { action: text.slice(0, cut).trim(), reason: text.slice(cut + 1).trim() };
  }

  function parseInner(inner) {
    var raw = String(inner || "");
    var trimmed = raw.trim();
    var point = cueOf(trimmed);
    if (point && point.kind === "point") {
      return { type: "point", cue: point.id };
    }
    var colon = raw.indexOf(":");
    if (colon === -1) {
      return { type: "text", text: trimmed };
    }
    var head = raw.slice(0, colon);
    var spoken = raw.slice(colon + 1);
    var pipe = head.indexOf("|");
    var cueId = (pipe === -1 ? head : head.slice(0, pipe)).trim();
    var note = pipe === -1 ? "" : head.slice(pipe + 1).trim();
    var span = cueOf(cueId);
    if (span && span.kind === "span") {
      var parts = splitNote(cueId, note);
      return {
        type: "span",
        cue: cueId,
        spoken: spoken,
        note: note,
        action: parts.action,
        reason: parts.reason,
      };
    }
    return { type: "text", text: spoken };
  }

  function parse(text) {
    var source = String(text ?? "");
    var tokens = [];
    var i = 0;
    var wrapped = false;
    while (i < source.length) {
      var start = source.indexOf("[[", i);
      if (start === -1) {
        tokens.push({ type: "text", text: source.slice(i) });
        break;
      }
      if (start > i) tokens.push({ type: "text", text: source.slice(i, start) });
      var end = source.indexOf("]]", start + 2);
      if (end === -1) {
        tokens.push({ type: "text", text: source.slice(start) });
        break;
      }
      wrapped = true;
      tokens.push(parseInner(source.slice(start + 2, end)));
      i = end + 2;
    }
    var merged = mergeText(tokens);
    merged.wrapped = wrapped;
    return merged;
  }

  function mergeText(tokens) {
    var out = [];
    tokens.forEach(function (token) {
      if (token.type === "text") {
        if (!token.text) return;
        var prev = out[out.length - 1];
        if (prev && prev.type === "text") prev.text += token.text;
        else out.push({ type: "text", text: token.text });
        return;
      }
      out.push(token);
    });
    return out;
  }

  function hasMarkup(text) {
    var source = String(text ?? "");
    if (source.indexOf("[[") === -1) return false;
    return !!parse(source).wrapped;
  }

  function tidyRemovedMarkers(text) {
    return String(text)
      .replace(/[ \t]{2,}/g, " ")
      .replace(/ +\n/g, "\n")
      .replace(/\n +/g, "\n")
      .replace(/^ +/, "")
      .replace(/ +$/, "");
  }

  function strip(text) {
    var source = String(text ?? "");
    if (source.indexOf("[[") === -1) return source;
    var tokens = parse(source);
    if (!tokens.wrapped) return source;
    var removedPoint = false;
    var out = "";
    tokens.forEach(function (token) {
      if (token.type === "text") {
        out += token.text;
        return;
      }
      if (token.type === "span") out += token.spoken;
      else removedPoint = true;
    });
    return removedPoint ? tidyRemovedMarkers(out) : out;
  }

  function cuesIn(text) {
    var seen = {};
    parse(text).forEach(function (token) {
      if (token.type === "span" || token.type === "point") seen[token.cue] = true;
    });
    return CUE_ORDER.filter(function (id) {
      return seen[id];
    });
  }

  function collectCues(texts) {
    var seen = {};
    (Array.isArray(texts) ? texts : [texts]).forEach(function (text) {
      cuesIn(text).forEach(function (id) {
        seen[id] = true;
      });
    });
    return CUE_ORDER.filter(function (id) {
      return seen[id];
    });
  }

  function plainParagraphsHtml(text) {
    return String(text || "")
      .split(/\n\s*\n/)
      .map(function (p) {
        return p.trim();
      })
      .filter(Boolean)
      .map(function (p) {
        return "<p>" + escapeHtml(p).replace(/\n/g, "<br />") + "</p>";
      })
      .join("");
  }

  function renderTextHtml(text) {
    return escapeHtml(text).replace(/\n/g, "<br />");
  }

  function renderSpanHtml(token) {
    var meta = CUES[token.cue];
    var label = meta.name + (token.note ? ": " + token.note : "");
    return (
      '<button type="button" class="cue-span cue-' +
      escapeHtml(token.cue) +
      '" data-cue="' +
      escapeHtml(token.cue) +
      '" data-note="' +
      escapeHtml(token.note) +
      '" aria-expanded="false" aria-label="' +
      escapeHtml(label) +
      '">' +
      '<span class="cue-kicker"><span class="cue-symbol" aria-hidden="true">' +
      escapeHtml(meta.symbol) +
      "</span> " +
      escapeHtml(meta.name) +
      "</span>" +
      '<span class="cue-spoken">' +
      renderTextHtml(token.spoken) +
      "</span></button>"
    );
  }

  function renderPointHtml(token) {
    var meta = CUES[token.cue];
    return (
      '<button type="button" class="cue-point cue-' +
      escapeHtml(token.cue) +
      '" data-cue="' +
      escapeHtml(token.cue) +
      '" data-note="" aria-expanded="false" aria-label="' +
      escapeHtml(meta.name + ": " + meta.meaning) +
      '"><span class="cue-symbol" aria-hidden="true">' +
      escapeHtml(meta.symbol) +
      "</span></button>"
    );
  }

  function renderParagraphInner(paragraph, showCues) {
    if (!showCues) return renderTextHtml(paragraph);
    return parse(paragraph)
      .map(function (token) {
        if (token.type === "span") return renderSpanHtml(token);
        if (token.type === "point") return renderPointHtml(token);
        return renderTextHtml(token.text);
      })
      .join("");
  }

  function renderStoryHtml(text, options) {
    var source = String(text || "");
    var showCues = !options || options.showCues !== false;
    if (!hasMarkup(source)) return plainParagraphsHtml(source);
    if (!showCues) return plainParagraphsHtml(strip(source));
    return source
      .split(/\n\s*\n/)
      .map(function (p) {
        return p.trim();
      })
      .filter(Boolean)
      .map(function (p) {
        return "<p>" + renderParagraphInner(p, true) + "</p>";
      })
      .join("");
  }

  function tooltipModel(cueId, note) {
    var meta = cueOf(cueId);
    if (!meta) return null;
    var parts = splitNote(cueId, note);
    return {
      id: meta.id,
      name: meta.name,
      symbol: meta.symbol,
      meaning: meta.meaning,
      note: String(note || "").trim(),
      action: parts.action,
      reason: parts.reason,
      splitNote: !!meta.splitNote,
    };
  }

  function legendHtml(ids, options) {
    var list = Array.isArray(ids) ? ids.filter(cueOf) : [];
    if (!list.length) return "";
    var open = options && options.open ? " open" : "";
    var items = list
      .map(function (id) {
        var meta = CUES[id];
        return (
          '<li class="cue-legend-item cue-' +
          escapeHtml(id) +
          '"><span class="cue-legend-symbol" aria-hidden="true">' +
          escapeHtml(meta.symbol) +
          "</span><span><strong>" +
          escapeHtml(meta.name) +
          "</strong> " +
          escapeHtml(meta.meaning) +
          "</span></li>"
        );
      })
      .join("");
    return (
      '<details class="cue-legend"' +
      open +
      "><summary>Delivery cues</summary><ul>" +
      items +
      "</ul></details>"
    );
  }

  var api = {
    CUES: CUES,
    CUE_ORDER: CUE_ORDER,
    escapeHtml: escapeHtml,
    parse: parse,
    strip: strip,
    hasMarkup: hasMarkup,
    cuesIn: cuesIn,
    collectCues: collectCues,
    splitNote: splitNote,
    tooltipModel: tooltipModel,
    renderStoryHtml: renderStoryHtml,
    legendHtml: legendHtml,
    plainParagraphsHtml: plainParagraphsHtml,
  };

  root.DeliveryCues = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
