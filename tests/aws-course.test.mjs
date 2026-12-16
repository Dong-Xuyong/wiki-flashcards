/**
 * Course content, quiz scoring, and progress merge.
 * Run: node tests/aws-course.test.mjs
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { core } = require("../aws-study.js");
const {
  normalize,
  readiness,
  applySectionResult,
  sectionStates,
  domainQuizAccuracy,
  cardsFromCourse,
  confidenceFromScore,
  merge,
  lisbonTimestamp,
} = core;

const course = JSON.parse(fs.readFileSync(new URL("../data/aws-course.json", import.meta.url), "utf8"));
const chapters = [
  [67, "Introduction"],
  [530, "Cloud Concepts"],
  [2663, "Getting Started"],
  [4448, "Digital Transformation"],
  [5001, "The Benefits of Cloud"],
  [5214, "AWS Global Infrastructure"],
  [7930, "Cloud Architecture"],
  [9332, "Management and Development Tools"],
  [14492, "Shared Responsibility Model"],
  [15629, "Compute"],
  [18736, "Storage"],
  [21167, "Databases"],
  [23311, "Networking"],
  [24619, "EC2"],
  [27721, "EC2 Pricing Models"],
  [28860, "Identity"],
  [31562, "Application Integration"],
  [32583, "Containers"],
  [33232, "Governance"],
  [34990, "Provisioning"],
  [36245, "Serverless Services"],
  [36515, "Windows on AWS"],
  [37037, "Logging"],
  [37870, "ML and AI and Big Data"],
  [40360, "AWS Well Architected Framework"],
  [41662, "TCO and Migration"],
  [42476, "Billing Pricing and Support"],
  [45785, "Security"],
  [48687, "Variation Study"],
];

assert.equal(course.videoId, "7HKot-brXFE");
assert.equal(course.passPercent, 80);
assert.equal(course.chaptersFrom, "youtube-description");
assert.equal(course.sections.length, chapters.length);

const domains = new Set();
const topicIds = new Set();
course.sections.forEach((section, index) => {
  assert.equal(section.start, chapters[index][0], section.id);
  assert.equal(section.title, chapters[index][1]);
  assert.match(section.topicId, /^tp_[a-z0-9]{6}$/);
  assert.equal(topicIds.has(section.topicId), false);
  topicIds.add(section.topicId);
  assert.ok(["d1", "d2", "d3", "d4"].includes(section.domainId));
  domains.add(section.domainId);
  assert.ok(section.concepts.length >= 3 && section.concepts.length <= 6);
  assert.ok(section.questions.length >= 3 && section.questions.length <= 6);
  section.concepts.forEach((concept) => {
    assert.ok(concept.emoji);
    assert.match(concept.text, /\*\*[^*]+\*\*/);
  });
  section.questions.forEach((question) => {
    assert.equal(question.choices.length, 4);
    assert.equal(Number.isInteger(question.answer), true);
    assert.ok(question.answer >= 0 && question.answer < 4);
    assert.ok(question.why && question.why.length > 8);
  });
  const label = section.startLabel;
  const total = section.start;
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n) => (n < 10 ? "0" : "") + n;
  assert.equal(label, `${h}:${pad(m)}:${pad(s)}`);
});
assert.deepEqual([...domains].sort(), ["d1", "d2", "d3", "d4"]);
for (let i = 1; i < course.sections.length; i += 1) {
  assert.ok(course.sections[i].start > course.sections[i - 1].start);
}

assert.equal(confidenceFromScore(5, 5), 5);
assert.equal(confidenceFromScore(4, 5), 4);
assert.equal(confidenceFromScore(3, 5), 3);
assert.equal(confidenceFromScore(2, 5), 2);
assert.equal(confidenceFromScore(1, 5), 1);

const intro = course.sections[0];
const doc = normalize(null);
course.sections.forEach((section) => {
  doc.topics.push({
    id: section.topicId,
    domainId: section.domainId,
    title: section.title,
    confidence: null,
    lastReviewed: null,
    notes: "",
    links: [],
    updatedAt: "2026-12-01T00:00:00.000Z",
  });
});
assert.equal(readiness(doc), 0);
const before = readiness(doc);
const perfect = {};
intro.questions.forEach((question) => {
  perfect[question.id] = question.answer;
});
const passed = applySectionResult(doc, intro, perfect, "2026-12-16", course.passPercent);
assert.equal(passed.correct, intro.questions.length);
assert.equal(passed.passed, true);
assert.ok(readiness(doc) > before);
assert.equal(doc.topics.find((topic) => topic.id === intro.topicId).confidence, 5);
assert.equal(doc.topics.find((topic) => topic.id === intro.topicId).lastReviewed, "2026-12-16");
assert.equal(doc.course.streak.count, 1);
assert.equal(doc.course.streak.lastDate, "2026-12-16");
assert.equal(doc.course.sections.intro.passed, true);
assert.match(doc.course.updatedAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/);
assert.equal(doc.course.updatedAt.includes("Z"), false);
assert.equal(doc.course.sections.intro.updatedAt, doc.course.updatedAt);
assert.equal(doc.updatedAt, doc.course.updatedAt);
assert.equal(doc.topics.find((topic) => topic.id === intro.topicId).updatedAt, doc.course.updatedAt);
assert.ok(Math.abs(Date.parse(doc.course.updatedAt) - Date.now()) < 5000);

assert.equal(lisbonTimestamp(new Date("2026-01-15T12:00:00Z")), "2026-01-15T12:00:00+00:00");
assert.equal(lisbonTimestamp(new Date("2026-07-15T12:00:00Z")), "2026-07-15T13:00:00+01:00");

const states = sectionStates(course.sections, doc.course);
assert.equal(states[0].state, "done");
assert.equal(states[1].state, "current");
assert.equal(states[2].state, "next");
const quiz = domainQuizAccuracy(doc, course, "d1");
assert.equal(quiz.correct, intro.questions.length);
assert.equal(quiz.pct, 100);

const missed = { ...perfect };
missed[intro.questions[0].id] = (intro.questions[0].answer + 1) % 4;
missed[intro.questions[1].id] = (intro.questions[1].answer + 1) % 4;
const again = normalize(null);
again.topics = doc.topics.map((topic) => ({ ...topic, confidence: null }));
const failed = applySectionResult(again, intro, missed, "2026-12-16", 80);
assert.equal(failed.passed, false);
assert.equal(failed.correct, intro.questions.length - 2);
assert.equal(confidenceFromScore(failed.correct, failed.total), 3);

const nextDay = applySectionResult(doc, course.sections[1], perfectFor(course.sections[1]), "2026-12-17", 80);
assert.equal(nextDay.passed, true);
assert.equal(doc.course.streak.count, 2);

const gap = applySectionResult(doc, course.sections[2], perfectFor(course.sections[2]), "2026-12-20", 80);
assert.equal(gap.passed, true);
assert.equal(doc.course.streak.count, 1);

const remote = normalize(null);
remote.updatedAt = "2026-12-18T00:00:00.000Z";
remote.course = {
  videoId: "7HKot-brXFE",
  currentSectionId: "store",
  streak: { count: 4, lastDate: "2026-12-18" },
  sections: {
    store: { correct: 5, total: 5, passed: true, answers: { "store-1": 0 }, updatedAt: "2026-12-18T00:00:00.000Z", note: "keep" },
  },
  updatedAt: "2026-12-18T00:00:00.000Z",
  extra: true,
};
const local = normalize(JSON.parse(JSON.stringify(doc)));
local.course.updatedAt = "2026-12-17T00:00:00.000Z";
const merged = merge(local, remote);
assert.equal(merged.course.currentSectionId, "store");
assert.equal(merged.course.streak.count, 4);
assert.equal(merged.course.sections.intro.passed, true);
assert.equal(merged.course.sections.store.passed, true);
assert.equal(merged.course.sections.store.note, "keep");
assert.equal(merged.course.extra, true);

const offsetLocal = normalize(null);
offsetLocal.course = {
  videoId: "7HKot-brXFE",
  currentSectionId: "offset",
  streak: { count: 1, lastDate: "2026-07-15" },
  sections: {
    price: { correct: 1, total: 5, passed: false, answers: {}, updatedAt: "2026-07-15T12:30:00+01:00", note: "offset" },
  },
  updatedAt: "2026-07-15T12:30:00+01:00",
};
const zRemote = normalize(null);
zRemote.course = {
  videoId: "7HKot-brXFE",
  currentSectionId: "utc",
  streak: { count: 2, lastDate: "2026-07-15" },
  sections: {
    price: { correct: 5, total: 5, passed: true, answers: {}, updatedAt: "2026-07-15T12:00:00.000Z", note: "utc" },
  },
  updatedAt: "2026-07-15T12:00:00.000Z",
};
const byInstant = merge(offsetLocal, zRemote);
assert.equal(byInstant.course.currentSectionId, "utc");
assert.equal(byInstant.course.streak.count, 2);
assert.equal(byInstant.course.sections.price.note, "utc");
assert.equal(byInstant.course.sections.price.correct, 5);
const tied = merge(
  { course: { updatedAt: "2026-07-15T13:00:00+01:00", currentSectionId: "local", sections: {} } },
  { course: { updatedAt: "2026-07-15T12:00:00Z", currentSectionId: "remote", sections: {} } }
);
assert.equal(tied.course.currentSectionId, "local");

const cards = cardsFromCourse(course);
assert.equal(cards.cards.length, course.sections.reduce((sum, section) => sum + section.questions.length, 0));
const cardBySlug = Object.fromEntries(cards.cards.map((card) => [card.slug, card]));
assert.match(cardBySlug["aws-clf-start-start-4"].q, /Up to \$200 in credits/);
assert.match(cardBySlug["aws-clf-start-start-4"].a, /\$200 in Free Tier credits/);
assert.match(cardBySlug["aws-clf-bill-bill-4"].a, /Business Support\+/);
assert.match(cardBySlug["aws-clf-bill-bill-5"].q, /AWS Enterprise Support and AWS Unified Operations/);
assert.match(cardBySlug["aws-clf-bill-bill-5"].a, /AWS Unified Operations/);
assert.match(cardBySlug["aws-clf-mlai-mlai-3"].q, /Amazon Comprehend/);
assert.match(cardBySlug["aws-clf-mlai-mlai-3"].a, /no longer available to new customers/);
assert.equal(cards.section.id, "aws");
cards.cards.forEach((card) => {
  assert.ok(card.q && card.a);
  assert.match(card.q, /A\. /);
  assert.equal(card.section, "aws");
  assert.equal(card.videos[0], "aws-clf-c02-andrew-brown");
});

function perfectFor(section) {
  const answers = {};
  section.questions.forEach((question) => {
    answers[question.id] = question.answer;
  });
  return answers;
}

console.log("aws-course tests passed");
