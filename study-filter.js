/**
 * Study category selection. Empty means All.
 * A remembered id that is not a current category falls back to All.
 */
(function (global) {
  "use strict";

  function resolveStudyCategories(saved, knownIds) {
    if (!Array.isArray(saved) || !saved.length) return [];
    var known = {};
    var i;
    var ids = Array.isArray(knownIds) ? knownIds : [];
    for (i = 0; i < ids.length; i++) known[ids[i]] = true;
    var out = [];
    var seen = {};
    for (i = 0; i < saved.length; i++) {
      if (typeof saved[i] !== "string" || !saved[i] || seen[saved[i]]) continue;
      if (!known[saved[i]]) return [];
      seen[saved[i]] = true;
      out.push(saved[i]);
    }
    if (!out.length) return [];
    if (out.length >= ids.length && ids.length) return [];
    return out;
  }

  function filterByCategories(concepts, ids) {
    var list = Array.isArray(concepts) ? concepts : [];
    if (!ids || !ids.length) return list.slice();
    var want = {};
    for (var i = 0; i < ids.length; i++) want[ids[i]] = true;
    return list.filter(function (concept) {
      return !!(concept && want[concept.section]);
    });
  }

  global.StudyFilter = {
    resolveStudyCategories: resolveStudyCategories,
    filterByCategories: filterByCategories,
  };
})(typeof window !== "undefined" ? window : globalThis);
