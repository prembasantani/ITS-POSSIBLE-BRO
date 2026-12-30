# ITS POSSIBLE: Interview Prep App (Spec)

A single-user Android app for preparing for Senior Backend / SDE-2 interviews.
It is built for long train commutes with patchy network, so everything except
the AI chat works offline, and chat questions asked offline are queued.

## 1. Architecture

```
app/        Bare React Native CLI (TypeScript), Android only
server/     Node + TypeScript + Express + MongoDB + Redis (AI proxy, chat history, progress backup)
content/    Lesson markdown (source of truth) + DSA problem list + build script -> content/dist/catalog.json
docs/       This spec
.github/    CI: builds a debug APK on every push
```

- Lesson content is static. It is drafted once with AI (`server/scripts/draft-lesson.ts`),
  reviewed by hand, committed as markdown under `content/lessons/`, and compiled into
  `content/dist/catalog.json`. The app bundles that JSON, so lessons work with no network.
- The server reads the same catalog, so when the app sends `lessonId`, the server
  injects the lesson text into the AI prompt. The app never sends lesson text and never
  holds an AI key.
- Auth: one shared secret. The app sends `Authorization: Bearer <APP_TOKEN>`; the server
  compares it in constant time. No users, no login.

## 2. Screens (Phase 1)

| Screen | Purpose |
|---|---|
| **Tracks** (tab) | DSA and System Design cards with % complete. |
| **Track** | Lessons grouped by module, each with a status dot (not started / in progress / done). |
| **Lesson** | Rendered markdown. Buttons: *Mark done*, *Discuss with AI*. DSA lessons list the pattern's problems with a status chip and an *Explain my approach* button. |
| **Chat** | Per-lesson (or per-problem) AI discussion. Shows queued/failed state per message. Works offline: messages are queued and sent when the network returns. |
| **Problems** (tab) | All ~150 DSA problems, filter by pattern/status, tap the status to cycle it, tap the title to open LeetCode. |
| **Progress** (tab) | Lessons done per track, problems by status, chat messages waiting in the queue. |
| **Settings** (tab) | Server URL, app token, *Test connection*, *Sync now*, *Back up progress*. |

## 3. Data model

### App: SQLite (op-sqlite)

```sql
lesson_progress(lesson_id TEXT PRIMARY KEY, status TEXT, updated_at INTEGER, completed_at INTEGER)
  -- status: not_started | in_progress | done
problem_status(slug TEXT PRIMARY KEY, status TEXT, updated_at INTEGER)
  -- status: todo | attempted | solved | revisit
chat_messages(
  id TEXT PRIMARY KEY,          -- client-generated id, also the server idempotency key
  thread_id TEXT,               -- lessonId, or "problem:<slug>"
  lesson_id TEXT,
  problem_slug TEXT,
  mode TEXT,                    -- discuss | critique
  role TEXT,                    -- user | assistant
  content TEXT,
  status TEXT,                  -- queued | sending | sent | failed | received
  error TEXT,
  attempts INTEGER,             -- server errors (5xx) so far; failed after 5 so the queue moves on
  created_at INTEGER
)
```

### App: MMKV (key-value)

`settings.serverUrl`, `settings.token`, `ui.lastLessonId`.

### Server: MongoDB

```ts
ChatMessage {
  threadId: string; lessonId: string; problemSlug?: string; mode: 'discuss'|'critique';
  role: 'user'|'assistant'; content: string;
  clientMessageId: string;   // user message id from the app; unique with role
  replyTo?: string;          // assistant rows point at the user clientMessageId
  provider?: string; model?: string; inputTokens?: number; outputTokens?: number;
  createdAt: Date;
}
ProgressSnapshot { _id: 'singleton'; lessons: {...}; problems: {...}; updatedAt: Date }
```

### Server: Redis

- `chat:lock:<clientMessageId>`: short lock (`SET NX EX 120`) so a retried queued
  message can't trigger two AI calls at once.
- `rl:chat:<minute>`: fixed-window rate limit (default 30 requests/min) as a cost guard
  if the token ever leaks.

### Idempotency of queued chat

1. The app writes the user message to SQLite with a UUID and `status=queued`.
2. The sync worker sends `POST /api/chat { clientMessageId, threadId, lessonId, ... }`.
3. The server checks Mongo for an assistant reply with `replyTo = clientMessageId`. If one
   exists, it returns it without calling the AI. Otherwise it takes the Redis lock, calls the
   provider, and stores both messages.
4. So the app can retry after any timeout or dropped connection without paying twice or
   duplicating history. This is the same pattern as the payment-idempotency case study.

## 4. API

| Method | Path | Body / result |
|---|---|---|
| GET | `/health` | `{ ok, mongo, redis }`, no auth |
| POST | `/api/chat` | `{ clientMessageId, threadId, lessonId, problemSlug?, mode, message }` -> `{ reply, replyId, cached }` |
| GET | `/api/chat/:threadId` | `{ messages }` (history restore) |
| GET | `/api/progress` | last snapshot |
| PUT | `/api/progress` | `{ lessons, problems }` -> saves snapshot |

## 5. AI prompt design

Provider interface (`server/src/ai/types.ts`):

```ts
interface AIProvider {
  readonly name: string;
  chat(req: { system: string; messages: { role: 'user'|'assistant'; content: string }[]; maxTokens: number }): Promise<{ text: string; model: string; inputTokens?: number; outputTokens?: number }>;
}
```

`AI_PROVIDER=gemini` (default, free tier, `GeminiProvider` over the Interactions API) or
`AI_PROVIDER=anthropic` (`AnthropicProvider`) selects the provider. OpenAI only needs a new class
and a case in `ai/index.ts`.

The system prompt is built from three blocks:

1. **Persona** (fixed): a senior interviewer and mentor coaching a Senior Software Engineer
   with 6-7 years of Node.js/TypeScript/Express/React/MongoDB/Redis experience, aiming for
   SDE-2 / Senior Backend at product companies. Use TypeScript for code unless asked;
   Java only when the question is Java-specific. Answers are short enough to read on a phone,
   use markdown, and end with one check-your-understanding question when it helps.
2. **Lesson context**: the full markdown of the lesson (`lessonId`), wrapped in
   `<lesson>` tags, with "answer in the context of this lesson; say so if the question
   goes beyond it".
3. **Mode**:
   - `discuss`: explain, give examples, connect to real systems and to interview follow-ups.
   - `critique` (DSA, with `problemSlug`): the user describes an approach in words. Evaluate
     correctness, find failing edge cases, state time/space complexity, compare with the
     optimal approach, and score the explanation as an interviewer would
     (Strong hire / Hire / Lean no / No) with the one change that would improve it most.
     Do not dump a full solution unless asked.

History: the last 20 messages of the thread from Mongo are sent as conversation turns.

## 6. Lesson format

Files live in `content/lessons/<track>/<NN>-<slug>.md`:

```markdown
---
id: dsa-two-pointers
track: dsa
module: Arrays and Strings
order: 1
title: Two Pointers
summary: One-sentence summary shown in lists.
---

## Why it matters
## Core idea
## Worked example      (TypeScript)
## Complexity
## Common mistakes
## Practice            (exercises to do on the phone or on LeetCode)
## Interview talking points
```

System design lessons use: *Why it matters, Core concepts, Worked example, Trade-offs,
Common mistakes, Practice, Interview talking points*. DDIA chapter lessons use:
*Chapter in one paragraph, Key ideas, How it shows up in real systems, Interview angles,
Questions to check yourself*.

DSA problems for a pattern live in `content/problems/<lesson-id>.json` as
`[{ "slug": "3sum", "title": "3Sum", "difficulty": "Medium" }]`, where `slug` is the
LeetCode URL slug. Add `"premium": true` for LeetCode Premium problems; the app labels them. The build script attaches them to the lesson.

## 7. Phase 1 lesson list

### DSA (pattern-based, ~150 problems in `content/problems/`)

1. Arrays and hashing
2. Two pointers
3. Sliding window
4. Prefix sums
5. Stack and monotonic stack
6. Binary search (including on the answer)
7. Linked lists
8. Trees: DFS and BFS
9. Binary search trees
10. Heaps and top-K
11. Intervals
12. Greedy
13. Backtracking
14. Graphs: BFS/DFS, islands, cycles
15. Topological sort
16. Union-Find
17. Shortest paths (Dijkstra, 0-1 BFS)
18. Tries
19. Dynamic programming 1: 1D
20. Dynamic programming 2: 2D, knapsack, strings
21. Bit manipulation and math

### System design

Fundamentals:
1. How to run a system design interview (framework and estimation)
2. Scaling basics: load balancers, stateless services, horizontal scaling
3. Caching (Redis patterns, invalidation, stampedes)
4. Databases: SQL vs NoSQL, indexing, replication, sharding
5. Consistency, CAP and PACELC
6. Message queues and event streaming (Kafka, SQS, outbox)
7. API design: REST, pagination, idempotency, versioning
8. Reliability: timeouts, retries, circuit breakers, rate limiting

DDIA 2nd edition, chapter by chapter (companion notes, Ch. 1-14). See section 8.5.

Case studies:
1. Payment system and idempotency
2. Ride matching (Uber-style)
3. Rate limiter
4. Notification system
5. News feed
6. Report / analytics pipeline

## 8. Phase 1b: goal-driven AI sync, per-section chat, new tracks

### 8.1 Goal profile (app, MMKV `profile`)

```ts
interface GoalProfile {
  experience: string;   // "6 years hands-on Node.js/TypeScript; ~1 year AI and system design; little server/infra"
  strengths: string;
  weaknesses: string;
  target: string;       // "Senior Backend / SDE-2, 25+ LPA, product companies (Uber, Amazon, Google, Flipkart, Razorpay, Paytm)"
  timeline: string;     // "Start interviewing for an April joining"
  notes: string;        // anything else
}
```

Defaults are pre-filled with the values above and edited on the **Plan** tab.

### 8.2 Lesson versions and protection

- Every catalog lesson has `version` (front matter, default 1) and `source: 'reviewed'`.
- The server can produce `source: 'ai'` lessons: **new** lessons (id prefix `ai-`) or **refreshed**
  versions of an existing lesson (same id, `version` = current + 1, `basedOnVersion`, `reason`).
- A lesson is **protected** when its status is `done` or the user marked it **settled**
  ("Keep this version"). Sync never replaces a protected lesson: the server skips them and the
  app double-checks before applying.
- The app keeps synced lessons in SQLite (`content_lessons`) on top of the bundled catalog. A
  refreshed lesson can be **reverted** to the bundled reviewed version (deletes the overlay row).

### 8.3 AI sync

`POST /api/sync`

```ts
// request
{
  profile: GoalProfile;
  progress: { lessons: Record<string, 'not_started'|'in_progress'|'done'>; problems: Record<string, 'todo'|'attempted'|'solved'|'revisit'> };
  protectedIds: string[];          // done or settled lesson ids
  have: Record<string, number>;    // lessonId -> version the phone has (bundled or synced)
  generate: boolean;               // true when the user taps "AI sync"; false for a status poll
}
// response
{
  lessons: SyncedLesson[];         // AI lessons with version > have[id], excluding protectedIds
  plan: StudyPlan | null;          // latest analysis
  job: { status: 'idle'|'running'|'failed'; startedAt?: number; finishedAt?: number; error?: string };
}

interface SyncedLesson {
  id: string; track: string; module: string; order: number; title: string; summary: string; body: string;
  problems: string[]; version: number; source: 'ai'; basedOnVersion?: number; reason: string; createdAt: number;
}

interface StudyPlan {
  createdAt: number;
  summary: string;                                  // 3-5 sentences: where you stand vs the goal
  achieved: string[];                               // what is covered well
  gaps: { area: string; why: string; priority: 'high'|'medium'|'low' }[];
  nextSteps: { lessonId: string; why: string }[];   // ordered, ids that exist in the catalog or new AI lessons
  newLessons: { id: string; title: string; why: string }[];
  refreshed: { id: string; title: string; why: string }[];
}
```

Server behaviour:

1. Saves `progress` as the progress backup (same as `PUT /api/progress`).
2. If `generate` and no job is running (Redis lock `sync:job`, TTL 20 min), starts a background job and
   returns `job.status = 'running'` at once. The app polls with `generate: false` every 15 s while the
   Plan tab is open.
3. The job: (a) **analysis** call with the profile, progress summary (per track/module counts, weak
   problems = attempted/revisit, done lessons) and a compact catalog index (id, track, module, title,
   summary, version, protected) -> JSON `StudyPlan` draft plus up to 3 new lesson specs and up to 2
   refresh specs (never protected ids), validated with zod; (b) one **lesson generation** call per
   spec, using the lesson format in section 6; (c) stores lessons and the plan in Mongo; (d) job state
   `idle` (or `failed` with the error).
4. New AI lessons get `order` 900+ so they appear after reviewed ones in their module/track.
5. Chat works with AI lessons too: the server catalog is the bundled catalog plus AI lessons from Mongo.

Mongo: `ContentLesson` (unique `id` + `version`; latest version served), `SyncState` singleton
(`status`, `startedAt`, `finishedAt`, `error`, `plan`).

### 8.4 Per-section chat

- The Lesson screen splits the body at `## ` headings. Each section has an **Ask about this section** link.
- Chat params gain `section?: string` (heading text). Thread id: `<lessonId>#<section-slug>`.
- `POST /api/chat` accepts optional `section` (max 200 chars). The server finds that section in the
  lesson body and adds it as `<focus_section>` with "the question is about this section".
- The chat screen shows quick prompts above the input: *Explain simpler*, *Real-world example*,
  *Go deeper*, *Quiz me*, *Interview angle*. Tapping one sends it as a message.

### 8.5 New content

- **DDIA 2nd edition** (Kleppmann & Riccomini, 2026), 14 chapters, ids `sd-ddia2-ch01`..`sd-ddia2-ch14`,
  orders 10-23, module `DDIA (2nd ed.)`. Replaces the 1st-edition notes.
- **career** track: `career-roadmap` (gap analysis and roadmap to a 25+ LPA backend offer, for the
  profile above), `career-interview-loops` (how SDE-2 / Senior Backend loops work at the target companies).
- **backend** track (moved up from Phase 3): Linux and processes, networking for backend engineers,
  Docker, deploying Node in production, AWS core services, observability, Kafka in practice, Node.js
  internals and the event loop, PostgreSQL in depth, MongoDB indexing and transactions, Redis in
  production, Kubernetes basics.

### 8.6 Docs

- `docs/DEPLOY.md`: how the AI part works and how to host the server (docker compose on a VPS with
  automatic HTTPS, or Render + MongoDB Atlas + Upstash), with cost notes.
- `docs/SYSTEM_DESIGN.md`: the system design of this app, written as an interview case study.

## 8.7 Learn with any AI (no server needed)

The server AI depends on an API key and hosting that can expire. This loop works with none of
it, using any AI app the user has (Gemini app, ChatGPT, an IDE agent):

1. **Study with any AI** on every lesson section, on the whole lesson, and on each DSA problem
   (*Copy prompt*). The prompt carries the section text, the goal profile and the user's earlier
   notes for that section. It asks the AI to explain, quiz the user one scenario question at a
   time on failure modes (e.g. a partially transferred SFTP file), grade the answers, and end
   with a `=== LEARNING NOTE ===` block. Copy uses the system clipboard; *Share to app* opens
   the Android share sheet.
2. **Bring it back:** paste the AI's reply (or type a note in your own words). Notes are stored
   in SQLite `section_notes(id, lesson_id, section, body, created_at)`, shown per section with a
   count, and included in later prompts.
3. **Update my course with any AI** (Plan tab): one prompt with goal, progress, the last 30
   notes and the lesson index (protected lessons marked). The AI replies with a plan and up to 3
   `=== LESSON ===` blocks (new, or `replaces: <id>`). Pasting imports them into the same overlay
   as AI sync. Done or settled lessons are never replaced; new ids get an `ai-` prefix.
4. When the server is available, `POST /api/sync` also receives the last 50 notes
   (`notes: [{lessonId, section, body}]`), and the analysis treats their gaps as the strongest
   signal.

## 8.8 System design course

The System Design track is a ground-up course: 12 course modules (`sd-m00`..`sd-m11`), then
DDIA (2nd ed.), Case Studies and Quick revision (the old 8 Fundamentals lessons, orders 1-8).

**Modules file.** `content/modules/system-design.json` lists the modules in order
(`{id, title, description, objectives[], planned[{id, title, kind: concept|checkpoint}]}`). Every
system-design lesson's `module` must equal a module title. Every course lesson id must be in its
module's `planned[]`. The build drops written ids from `planned[]` when it emits
`catalog.modules` (catalog version 2), so the app shows the rest as "Coming next". Writers do not
edit this file.

**Front matter** (in addition to section 6): `kind` (concept | case | ddia | checkpoint),
`prereqs`, `ddia`, `supersedes` (comma-separated ids), `minutes` (default ceil(prose words / 200);
every catalog lesson carries `minutes`), `version`. Course lessons live in
`content/lessons/system-design/course/mNN-NN-<slug>.md`; checkpoints are `sd-cp-mNN`, order
`(NN+1)*100+90`. Empty list fields are omitted from the catalog.

**Concept lesson sections**, exactly, in order, nothing before the first: What you'll learn, The
problem in plain words, Build it from scratch, Under the hood, In your stack, Hands-on lab, How real
companies use it, When it breaks, Trade-offs and decision guide, Interview angle, Check yourself,
Resources, Go deeper with AI. Checkpoints: How to use this checkpoint, Questions, Answers.

**Lints** (build errors; prose words = whitespace tokens outside fenced blocks):

| Rule | Check |
|---|---|
| L1 | sections exactly as above |
| L2 | 3,500-5,500 prose words |
| L3 | each `##` section <= 1,000 prose words |
| L4 | lines in untagged or ` ```text ` fences <= 60 chars (phone width); diagrams use ` ```text ` |
| L5 | When it breaks: >= 3 `###` scenarios, each with a number and a line starting `**Answer:**` |
| L6 | Check yourself: >= 5 numbered questions and a `### Answers` subsection |
| L7 | Resources: every bullet `- [Title](https://...) (<type>, needs network): <note, 10+ chars>`, type equals the lock type, at least one doc, blog and video |
| L8 | How real companies use it: each top-level bullet starts with `Generic pattern:` or links a source; every number in a linked bullet (commas stripped) appears in the `evidence` of one of its linked lock entries (videos carry no evidence) |
| L9 | Go deeper with AI: 2-3 ` ```text ` prompts |
| L10 | every URL in the body (fenced and inline code excepted) is in the lock fragment with status ok; no unused entries; `lessonId` equals the file name |
| L11 | Hands-on lab has `### Phone thought-lab` |
| C1-C3 | checkpoints: the 3 sections; 8-12 sequential `### Q1..` in Questions and the same count in Answers; L4 and L10 apply |
| Meta | id planned in its module; prereqs exist or are planned; ddia ids are existing `sd-ddia2-chNN`; supersedes ids exist and each is superseded once |

Other kinds and tracks keep only the base checks (required keys, track, numeric order, body >= 500
chars, problems files).

**Link lock fragments.** `content/links/<lesson-id>.json` =
`{lessonId, links: [{url, type: doc|blog|video|paper|book, title, publisher, status: ok|failed|unverified,
checkedAt, via: get|rss|oembed|manual, evidence: [exact phrases], note?}]}`. The build checks them
offline. `node content/check-links.mjs [--lesson <id>] [--write] [--stale-days N]` checks them
online: GET with a desktop Chrome User-Agent (20 s timeout, 2 tries, 4 at a time); on 403 from a
Medium-hosted blog it reads the publication RSS feed and matches the post by path (not in the
feed -> unverified, which cannot ship); YouTube via oEmbed with a title match; every evidence
phrase must appear in the HTML-stripped text. `via: manual` entries are not re-checked. Exit 1 if
any URL used by a lesson is not ok. `.github/workflows/links.yml` runs it weekly, report only.

**Build.** `node content/build.mjs` validates and writes `content/dist/catalog.json`; `--dry`
validates only; `--check` also fails if the catalog is out of date (CI). Tests:
`node --test content/test/*.test.mjs` (also in CI), including a check that the AI prompts in
`server/src/sync.ts` and `app/src/promptKit.ts` name every course section.

**Supersede rule.** When a course lesson lists `supersedes: <old id>`, the old lesson stays in
the catalog (in Quick revision); the app links the two lessons, carries "done" over to the new
lesson, and leaves the old one out of progress counts so it is not counted twice. Map: course-intro -> sd-interview-framework,
horizontal-scaling -> sd-scaling-basics, redis-caching -> sd-caching, sql-nosql -> sd-databases,
consistency-cap -> sd-consistency, delivery-guarantees -> sd-queues-streaming, api-design ->
sd-api-design, timeouts-retries -> sd-reliability.

## 9. Phases

- **Phase 1 (this PR)**: scaffolds, DSA + system design content, per-lesson AI chat with
  offline queue, progress tracking, offline lessons, APK CI, README.
- **Phase 2**: spaced-repetition quizzes, commute audio mode (react-native-tts), DDIA
  companion (recap, quiz, linked case studies), mock interviews.
- **Phase 3**: backend depth, LLD, AI engineering and interview readiness tracks; voice mock
  interviews; weak-area analytics.
