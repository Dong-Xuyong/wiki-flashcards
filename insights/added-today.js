/* Count ingested videos whose timestamp falls on today's Europe/Lisbon date. */
(function (root) {
  "use strict";

  var LISBON = "Europe/Lisbon";

  function lisbonDateKey(value) {
    var date = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(date.getTime())) return "";
    var parts = new Intl.DateTimeFormat("en-US", {
      timeZone: LISBON,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(date);
    var year = "";
    var month = "";
    var day = "";
    for (var i = 0; i < parts.length; i++) {
      if (parts[i].type === "year") year = parts[i].value;
      else if (parts[i].type === "month") month = parts[i].value;
      else if (parts[i].type === "day") day = parts[i].value;
    }
    if (!year || !month || !day) return "";
    return year + "-" + month + "-" + day;
  }

  function countIngestedToday(entries, now) {
    if (!Array.isArray(entries)) return 0;
    var today = lisbonDateKey(now == null ? new Date() : now);
    if (!today) return 0;
    var count = 0;
    for (var i = 0; i < entries.length; i++) {
      var entry = entries[i];
      if (!entry || entry.kind !== "ingested") continue;
      if (lisbonDateKey(entry.at) === today) count += 1;
    }
    return count;
  }

  function addedTodayText(count) {
    var n = Number(count);
    if (!Number.isFinite(n) || n < 0) n = 0;
    n = Math.floor(n);
    return n + " " + (n === 1 ? "video" : "videos") + " added today";
  }

  var api = {
    lisbonDateKey: lisbonDateKey,
    countIngestedToday: countIngestedToday,
    addedTodayText: addedTodayText,
  };

  root.WikiInsightsAdded = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
