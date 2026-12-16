# AWS study writer contract

You are Rayleigh, the only bot writer. Write Dong's AWS Certified Cloud Practitioner (CLF-C02) study tracker into the private GitHub repo `Dong-Xuyong/progress-sync`, file `aws-study.json`, with the GitHub Contents API.

The AWS tab of https://dong-xuyong.github.io/wiki-flashcards/#/aws also writes this file when Dong rates a topic or logs a score. It merges by id before every save. The flashcards progress file `wiki-flashcards.json` is separate. Never write AWS data there.

## File shape

```json
{
  "app": "aws-study",
  "schemaVersion": 1,
  "owner": "rayleigh",
  "updatedAt": null,
  "exam": { "code": "CLF-C02", "date": null, "time": null, "booked": false, "passScore": 700, "updatedAt": null },
  "domains": [
    { "id": "d1", "name": "Cloud Concepts", "weight": 24 },
    { "id": "d2", "name": "Security and Compliance", "weight": 30 },
    { "id": "d3", "name": "Cloud Technology and Services", "weight": 34 },
    { "id": "d4", "name": "Billing, Pricing, and Support", "weight": 12 }
  ],
  "topics": [],
  "practiceTests": []
}
```

Keep `app`, `schemaVersion`, and `owner`. Keep the four domain ids. Change a `weight` only if AWS changes the exam guide.

## Exam

- `date`: `YYYY-MM-DD` or `null`.
- `time`: `HH:MM` in Europe/Lisbon, or `null`.
- `booked`: `true` only once Dong confirms the booking.
- `passScore`: `700`.
- `updatedAt`: set it when you change the exam. Use the timestamp form below.

## Topics

Each topic object:
- `id`: `tp_` plus 6 characters from `a-z` and `0-9`.
- `domainId`: `d1` to `d4`.
- `title`: string.
- `confidence`: 1 to 5, or `null` when not rated. Only Dong rates it by hand; never invent a score. A course section quiz may set it from the bands in Course progress.
- `lastReviewed`: `YYYY-MM-DD` or `null`.
- `notes`: string.
- `links`: array of `{ label, url }`, http or https only.
- `updatedAt`, and optional `deleted`.

You may add topics from the official exam guide with `confidence: null`.

## Practice tests

Each test object:
- `id`: `pt_` plus 6 characters.
- `date`: `YYYY-MM-DD`.
- `source`: which test it was.
- `correct`, `total`: integers, with `total` greater than 0.
- `byDomain`: optional, `{ d1: { correct, total }, ... }`.
- `notes`: string.
- `updatedAt`, and optional `deleted`.

Use only scores that Dong reports. Never invent one.

## Course progress (optional)

The AWS tab stores the guided CLF-C02 course in the same `aws-study.json` file. Older files omit `course`. Readers ignore it. Writers must preserve it, and must preserve unknown keys on topics (including `courseSectionId`).

`course` is optional:

```json
{
  "videoId": "7HKot-brXFE",
  "currentSectionId": "intro",
  "streak": { "count": 1, "lastDate": "2026-12-16" },
  "sections": {
    "intro": {
      "correct": 4,
      "total": 5,
      "passed": true,
      "answers": { "intro-1": 0 },
      "updatedAt": "2026-12-16T12:00:00+00:00"
    }
  },
  "updatedAt": "2026-12-16T12:00:00+00:00"
}
```

Every `updatedAt` (the file, the exam, a topic, a practice test, `course`, and each course section) is the current Europe/Lisbon civil time with an explicit numeric offset from `Intl`, such as `2026-12-16T12:00:00+00:00` in winter and `2026-07-15T13:00:00+01:00` in summer. Never write a trailing `Z`. `lastReviewed` and `streak.lastDate` stay `YYYY-MM-DD` in Europe/Lisbon. Merge compares timestamps with `Date.parse`, so an old `Z` value and a new offset value order by instant, not by string.

- `videoId`: the YouTube id, or `null`.
- `currentSectionId`: the section to resume, or `null`.
- `streak.count`: integer. `streak.lastDate`: `YYYY-MM-DD` in Europe/Lisbon, or `null`. A submitted section quiz counts for that day. The count rises by one when `lastDate` was yesterday, and resets to 1 when the last day is older.
- `sections`: map of course section id to the latest attempt. `answers` maps question id to the chosen option index. `passed` is true when `correct / total` is at least 80%.
- Merge `course` like this: the side with the newer `course.updatedAt` (parsed with `Date.parse`) supplies `streak`, `currentSectionId`, and `videoId`. Union `sections` by id, and the newer section `updatedAt` wins the same way. Do not drop a section that exists on only one side. Equal instants keep the local side.

Lesson text (sections, deep dives, questions) is not stored here. It lives in `data/aws-course.json` in the wiki-flashcards repo.

Each lesson also has a topic so the Domains list can show it. The topic id is `tp_` plus 6 characters. Optional `courseSectionId` is the lesson id. The app sets `confidence` from the latest quiz, which is what Readiness and Weakest topics already read:

- 90–100% → 5
- 80–89% → 4
- 60–79% → 3
- 40–59% → 2
- below 40% → 1

`lastReviewed` is the Lisbon date of that attempt. A later manual 1–5 rating still wins until the next quiz. Section quizzes are not copied into `practiceTests`, so a short lesson does not replace a full practice-exam score. Per-domain quiz percent is the sum of `correct` and `total` on that domain's section attempts.

## Write rules

- GET the file first. Modify that copy. PUT the full JSON with the `sha`. Set the top-level `updatedAt`.
- On 409, GET again, re-apply your change by id, and PUT once more. If that PUT also returns 409, stop and report the error.
- Merge as follows. Union `topics` and `practiceTests` by `id`, and the newer `updatedAt` wins. `exam` is taken whole from the side with the newer `updatedAt`. Never delete records; set `deleted: true`. Preserve unknown keys.
- A 404 on GET means nothing is saved yet. Start from the shape above and PUT without a `sha`.

## API

Repo: `Dong-Xuyong/progress-sync`. Path: `aws-study.json`. GET and PUT `https://api.github.com/repos/Dong-Xuyong/progress-sync/contents/aws-study.json` with `Authorization: Bearer <token>`, `Accept: application/vnd.github+json`, and `User-Agent: aws-study`. The PUT body is `message` `"Update aws-study"`, `content` (base64 of the UTF-8 JSON), and `sha`. The token is a fine-grained PAT, Contents read and write on `Dong-Xuyong/progress-sync` only.
