/**
 * Study swipe mapping. Pointer handling lives in app.js; this file is the
 * decision the drag commits to, so tests can cover it without a browser.
 *
 * Before the answer: a tap, or a downward swipe that cannot scroll, reveals.
 * After the answer: left Again, right Good, up Easy, down Hard.
 * A vertical move that still has room to scroll is a scroll, not a grade.
 */
(function (global) {
  "use strict";

  var COMMIT_DISTANCE = 64;
  var FLICK_DISTANCE = 32;
  var FLICK_SPEED = 0.6;
  var SLOP = 12;
  var GRADES = { again: 0, hard: 1, good: 2, easy: 3 };
  var LABELS = {
    again: "Again",
    hard: "Hard",
    good: "Good",
    easy: "Easy",
    reveal: "Reveal",
  };

  function dominant(dx, dy) {
    if (Math.abs(dy) > Math.abs(dx)) return dy < 0 ? "up" : "down";
    if (dx < 0) return "left";
    if (dx > 0) return "right";
    return "none";
  }

  function canScroll(dir, scrollTop, scrollHeight, clientHeight) {
    var top = Number(scrollTop) || 0;
    var height = Number(scrollHeight) || 0;
    var client = Number(clientHeight) || 0;
    if (dir !== "up" && dir !== "down") return false;
    if (client <= 0 || height <= client + 1) return false;
    if (dir === "down") return top > 0;
    return top + client < height - 1;
  }

  function reached(dx, dy, dt) {
    var reach = Math.max(Math.abs(dx), Math.abs(dy));
    var speed = dt > 0 ? Math.hypot(dx, dy) / dt : 0;
    return reach >= COMMIT_DISTANCE || (reach >= FLICK_DISTANCE && speed >= FLICK_SPEED);
  }

  /**
   * phase "preview" is the live hint while the finger is down.
   * phase "commit" applies the distance and velocity threshold.
   * canScroll is true when a vertical move still has room in that direction.
   */
  function gestureAction(state) {
    state = state || {};
    var dx = Number(state.dx) || 0;
    var dy = Number(state.dy) || 0;
    var ax = Math.abs(dx);
    var ay = Math.abs(dy);
    var dir = dominant(dx, dy);
    var flipped = !!state.flipped;
    if (ax < SLOP && ay < SLOP) return flipped ? "none" : "tap";
    if ((dir === "up" || dir === "down") && state.canScroll) return "scroll";
    if (state.phase === "commit" && !reached(dx, dy, Number(state.dt) || 0)) return "snap";
    if (!flipped) return dir === "down" ? "reveal" : (state.phase === "commit" ? "snap" : "none");
    if (dir === "left") return "again";
    if (dir === "right") return "good";
    if (dir === "up") return "easy";
    if (dir === "down") return "hard";
    return state.phase === "commit" ? "snap" : "none";
  }

  function gradeFor(action) {
    return Object.prototype.hasOwnProperty.call(GRADES, action) ? GRADES[action] : null;
  }

  function labelFor(action) {
    return LABELS[action] || "";
  }

  function dragTransform(dx, dy, reduced) {
    if (reduced) return "";
    var x = Math.max(-140, Math.min(140, Number(dx) || 0));
    var y = Math.max(-140, Math.min(140, Number(dy) || 0));
    var rot = Math.max(-12, Math.min(12, x / 14));
    return "translate3d(" + x + "px," + y + "px,0) rotate(" + rot + "deg)";
  }

  function flyTransform(action, reduced) {
    if (reduced) return "";
    if (action === "again") return "translate3d(-130%,0,0) rotate(-16deg)";
    if (action === "good") return "translate3d(130%,0,0) rotate(16deg)";
    if (action === "easy") return "translate3d(0,-120%,0) rotate(-8deg)";
    if (action === "hard" || action === "reveal") return "translate3d(0,110%,0) rotate(8deg)";
    return "";
  }

  global.StudyGestures = {
    COMMIT_DISTANCE: COMMIT_DISTANCE,
    FLICK_DISTANCE: FLICK_DISTANCE,
    FLICK_SPEED: FLICK_SPEED,
    SLOP: SLOP,
    GRADES: GRADES,
    dominant: dominant,
    canScroll: canScroll,
    gestureAction: gestureAction,
    gradeFor: gradeFor,
    labelFor: labelFor,
    dragTransform: dragTransform,
    flyTransform: flyTransform,
  };
})(typeof window !== "undefined" ? window : globalThis);
