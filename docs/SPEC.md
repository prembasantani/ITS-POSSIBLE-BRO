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

`AI_PROVIDER=anthropic` selects `AnthropicProvider`. Gemini/OpenAI only need a new class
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

DDIA, chapter by chapter (companion notes, Ch. 1-12).

Case studies:
1. Payment system and idempotency
2. Ride matching (Uber-style)
3. Rate limiter
4. Notification system
5. News feed
6. Report / analytics pipeline

## 8. Phases

- **Phase 1 (this PR)**: scaffolds, DSA + system design content, per-lesson AI chat with
  offline queue, progress tracking, offline lessons, APK CI, README.
- **Phase 2**: spaced-repetition quizzes, commute audio mode (react-native-tts), DDIA
  companion (recap, quiz, linked case studies), mock interviews.
- **Phase 3**: backend depth, LLD, AI engineering and interview readiness tracks; voice mock
  interviews; weak-area analytics.
