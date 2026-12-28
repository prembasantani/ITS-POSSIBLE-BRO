# System design of this app

This document describes the design of ITS POSSIBLE as an interview case study, in the order you would present it when asked "tell me about a system you designed". Facts here match `docs/SPEC.md` and the code in `server/src` and `app/src`.

## Requirements

### Functional

- Read interview-prep lessons (DSA, system design, backend and infra, career) and track progress per lesson and per DSA problem.
- Ask an AI mentor questions about a lesson, a specific section of a lesson, or a DSA problem. In *critique* mode the AI grades a spoken-style approach like an interviewer would.
- Keep chat history and back up progress on the server.
- **AI sync:** on request, the server analyses goals and progress, writes a study plan, and generates new or refreshed lessons that the phone pulls down.

### Non-functional

- **Offline-first.** The user studies on a 2-2.5 hour train commute with patchy network. Lessons and progress must work with no network. Questions asked offline must be queued and sent later, without the user doing anything.
- **Single user.** One person, one phone, one server. No accounts.
- **No API key on the device.** An APK can be unpacked, so the AI provider key lives only on the server.
- **Cost control.** Retries must never pay for the same AI answer twice, and a leaked token must not run up an unlimited bill.
- **Cheap and simple to run.** One small VPS or free managed tiers.

## Scale and constraints

- Users: 1. Devices: 1.
- Chat: tens of messages per day at most. A reply takes seconds to over a minute; the provider call is allowed up to 150 s.
- Content: 63 reviewed lessons and 158 problems, plus AI-synced lessons. The catalog is under 1 MB of JSON, small enough to bundle in the APK and to hold in server memory.
- Network: frequent drops, slow links, requests that die mid-flight. This is the main design driver, not throughput.
- The interesting problems are therefore correctness under retries, offline behaviour, and cost, not horizontal scaling.

## Architecture

```
┌──────────────────── Android phone (React Native) ────────────────────┐
│                                                                       │
│  Screens: Tracks, Track, Lesson, Chat, Problems, Progress, Plan,      │
│           Settings                                                    │
│                                                                       │
│  Bundled catalog.json ──┐                                             │
│  (lessons + problems)   ├──> content layer (bundled + synced overlay) │
│  SQLite (op-sqlite) ────┘    lesson_progress, problem_status,         │
│                              chat_messages (queue), content_lessons   │
│  MMKV: server URL, token, profile, last lesson                        │
│                                                                       │
│  Sync worker: NetInfo + AppState + 30 s timer -> send queue in order  │
└───────────────────────────────┬───────────────────────────────────────┘
                                │ HTTPS, Authorization: Bearer APP_TOKEN
                                ▼
┌──────────────────────── Server (Node + Express) ──────────────────────┐
│  helmet, JSON limit 1 MB, zod validation, constant-time token check   │
│  /health  /api/chat  /api/chat/:threadId  /api/progress  /api/sync    │
│                                                                       │
│  Catalog (same catalog.json, in memory) + AI lessons from Mongo       │
│  Prompt builder: persona + <lesson> + mode (+ <focus_section>)        │
│                                                                       │
│     MongoDB                  Redis                   AI provider      │
│  ChatMessage             chat:lock:<id> (NX EX)    AIProvider interface│
│  ProgressSnapshot        rl:chat:<minute>          AnthropicProvider   │
│  ContentLesson, SyncState sync:job lock            (key on server only)│
└───────────────────────────────────────────────────────────────────────┘
```

Lesson content is authored as markdown, reviewed by hand, compiled by `content/build.mjs` into `content/dist/catalog.json`, and shipped in both the APK and the server image. CI fails if the compiled catalog is out of date, so the phone and server always agree on lesson ids.

## Storage choices on the phone

Two kinds of data need storing:

- **Relational, queryable data:** progress rows, and the chat queue, which needs "oldest queued message first", per-thread ordering, and status updates.
- **Small key-value settings** read on every screen: server URL, token, profile.

**op-sqlite** for the first. It is a JSI binding to SQLite, so calls are synchronous and fast, with no async bridge round trip. The queue query is plain SQL (`WHERE status = 'queued' ORDER BY created_at, rowid LIMIT 1`), and each status change is a single-row update, which SQLite does atomically. **MMKV** for the second: synchronous, memory-mapped key-value with React hooks, so settings render without a loading state.

Alternatives considered:

| Option | Why not here |
|---|---|
| **WatermelonDB** | Built for large datasets and its own sync protocol. Adds models, decorators and a sync contract this app does not need; the queue is one table. |
| **Realm** | Object database with its own query language and a large native dependency. Its managed sync service has been deprecated, so the main reason to adopt it is gone. |
| **AsyncStorage** | Async, string-only key-value. No queries, so the queue would mean reading and rewriting a whole JSON array on every status change, which is slow and easy to corrupt if the app is killed mid-write. |
| **react-native-sqlite-storage** | Same SQLite, but older, bridge-based and async-only. op-sqlite is faster and maintained. |
| **Plain JSON files** | No atomic partial updates, no indexes, no concurrency safety. Fine for the read-only catalog (which is exactly what the bundled `catalog.json` is), wrong for mutable state. |

## Data model

**Phone (SQLite):**

- `lesson_progress(lesson_id PK, status, updated_at, completed_at, settled)`, status `not_started | in_progress | done`; `settled = 1` means "keep this version", and done or settled lessons are never replaced by a sync.
- `problem_status(slug PK, status, updated_at)`, status `todo | attempted | solved | revisit`.
- `chat_messages(id PK, thread_id, lesson_id, problem_slug, section, mode, role, content, status, error, attempts, created_at)`. The `id` is a client-generated UUID and doubles as the server idempotency key. Status is `queued | sending | sent | failed | received`.
- `content_lessons`: AI lessons pulled by sync, layered over the bundled catalog. Deleting a row reverts to the bundled reviewed version.

**Server (MongoDB):**

- `ChatMessage { clientMessageId (unique), threadId, lessonId, problemSlug?, mode, role, content, replyTo? (unique, sparse), provider, model, inputTokens, outputTokens, createdAt }`, indexed on `{threadId, createdAt}` for history.
- `ProgressSnapshot { _id: 'singleton', lessons, problems, updatedAt }`.
- `ContentLesson` (unique `id` + `version`, latest served) and `SyncState` singleton (job status, timestamps, error, plan).

**Server (Redis):** only short-lived keys. `chat:lock:<clientMessageId>`, `rl:chat:<minute>`, and `sync:job`. Losing Redis loses nothing durable.

Thread ids: a lesson id, `problem:<slug>`, or `<lessonId>#<section-slug>` for per-section chat.

## Key flows

### Read a lesson offline

```
User        Lesson screen        Content layer            SQLite
 │ open ───────>│                     │                      │
 │              │ getLesson(id) ─────>│ synced overlay row? ─>│
 │              │                     │<── none / AI version ─│
 │              │<── bundled or synced lesson ──│            │
 │              │ status = in_progress ─────────────────────>│
 │<── rendered markdown (no network used) ──│                │
```

### Ask a question offline, then send with an idempotency key

```
User   Chat screen    SQLite         Sync worker            Server              Mongo / Redis / AI
 │ send ──>│ insert id=U, queued ──>│                         │                       │
 │<─ "queued" bubble │              │                         │                       │
 ...train in a tunnel; NetInfo reports online, or app resumes, or 30 s timer fires...
 │         │                        │ nextQueued() -> U       │                       │
 │         │        status=sending <│                         │                       │
 │         │                        │ POST /api/chat {clientMessageId: U, ...} ──────>│
 │         │                        │                         │ findReply(U)? ───────>│ none
 │         │                        │                         │ INCR rl:chat:<min> ──>│ ≤ 30
 │         │                        │                         │ SET chat:lock:U NX EX 180
 │         │                        │                         │ re-check findReply(U) │
 │         │                        │                         │ history(thread, 20)   │
 │         │                        │                         │ provider.chat() ─────>│ AI
 │         │                        │                         │ upsert user U + reply "U-reply"
 │         │                        │                         │ release lock (compare-and-delete)
 │         │                        │<── {reply, replyId, cached:false}               │
 │         │ insert reply, U=sent <─│                         │                       │
 │<─ reply │                        │                         │                       │
```

If the response is lost (tunnel, timeout, app killed), U goes back to `queued`. The retry hits `findReply(U)`, gets the stored reply with `cached: true`, and no second AI call is made.

### AI sync

```
Phone (Plan tab)              Server                               Redis / Mongo / AI
 │ POST /api/sync {profile, progress, protectedIds, have, generate:true}
 │ ───────────────────────────>│ save progress backup ─────────────>│ Mongo
 │                             │ SET sync:job NX (TTL 20 min) ──────>│ Redis
 │<── {job: running, plan, lessons} (returns at once)               │
 │                             │ background job:
 │                             │  1. analysis call (profile, progress summary,
 │                             │     compact catalog index) -> zod-validated
 │                             │     StudyPlan + ≤3 new specs + ≤2 refresh specs
 │                             │     (never protected ids) ───────────────────> AI
 │                             │  2. one lesson-generation call per spec ──────> AI
 │                             │  3. store ContentLesson + plan; job idle/failed > Mongo
 │ every 15 s: POST /api/sync {generate:false, have}
 │ ───────────────────────────>│
 │<── lessons with version > have[id], excluding protectedIds; plan; job
 │ double-check protected, write content_lessons
```

### Per-section chat

The Lesson screen splits the body at `## ` headings. *Ask about this section* opens chat with thread id `<lessonId>#<section-slug>` and sends `section` (max 200 characters). The server finds that heading in the lesson body and adds it to the prompt as `<focus_section>`, alongside the full `<lesson>`. Everything else, including queueing and idempotency, is the normal chat flow.

## Consistency and idempotency

- **Client message id as idempotency key.** The phone generates the id before anything is sent, so every retry carries the same key. The server checks for an assistant row with `replyTo = clientMessageId` before calling the AI.
- **Mongo unique indexes.** `clientMessageId` is unique, and `replyTo` is unique and sparse. Writes are upserts with `$setOnInsert`, so a repeated save is a no-op and there can never be two replies to one question.
- **Redis owner-token lock.** `SET chat:lock:<id> <uuid> NX EX 180` stops two concurrent retries of the same message from both calling the AI. The loser gets `409` and retries later. After taking the lock, the server re-checks for a reply in case a concurrent request just finished. Release is a Lua compare-and-delete (`if GET == token then DEL`), so a holder whose lock expired cannot delete someone else's lock.
- **Lock TTL vs provider timeout.** The provider call has a 150 s timeout and `maxRetries: 0`. The lock TTL is 180 s, longer than the worst-case call, so the lock cannot expire while the first call is still running and paid for. The phone waits up to 170 s for a chat response. SDK retries are disabled on purpose: the app's queue does the retrying, through the idempotency check.
- **Retry cap.** Only server errors (5xx) count as attempts. After 5, the message is marked `failed` (the user can tap Retry) so one poisoned message does not block the queue. Offline, timeouts, 401, 409 and 429 do not count; the message waits for the next trigger.
- **Ordering.** The worker sends one message at a time, oldest first, so history on the server matches what the user typed. Reply timestamps are forced to be after the question even if the phone clock is ahead.
- **Protected lessons.** A lesson that is `done` or settled ("Keep this version") is never replaced by sync. The server excludes protected ids from refresh specs and from the response, and the phone checks again before writing. Two independent checks mean neither side alone can overwrite mastered content.

## Failure modes

| Failure | Handling |
|---|---|
| **Offline / tunnel** | Lessons and progress are local. Chat messages stay `queued`. NetInfo, app resume and a 30 s timer (while work is waiting) trigger sending. |
| **Timeout or dropped response** | Message returns to `queued`; the retry returns the stored reply (`cached: true`) or waits on the lock (`409`). |
| **App killed mid-send** | On start, every `sending` row is reset to `queued`. Idempotency makes the resend safe. |
| **Provider error** (bad key, wrong model, outage, empty reply) | Mapped to `502` with a generic message. Provider details are logged on the server, not sent to the client. Empty replies throw, so nothing empty is cached. The app counts it toward the 5-attempt cap. |
| **Reply truncated at max tokens** | Saved with a note asking the user to say "continue". |
| **Redis down** | `/health` returns 503 "Redis unreachable". Chat requests fail with 502 and are retried by the app. No durable data is lost because Redis holds only locks and counters. |
| **Mongo down** | `/health` returns 503 "MongoDB unreachable". Chat fails with 502 before any AI call, because the idempotency check reads Mongo first. |
| **Lock release fails** | Logged; the reply is already saved, so the only effect is that a retry waits for the TTL. |
| **Bad deploy** | CI checks on every push that the catalog is current, typechecks and runs the server tests. Invalid config fails fast at startup with a clear message. The container health check uses `/health`. Rollback is `git checkout <previous>` and rebuild. |
| **Sync job crashes** | Job state is set to `failed` with the error. The Redis lock has a 20-minute TTL, so a dead job cannot block sync forever. |

## Security

- **Bearer token.** One shared secret (`APP_TOKEN`, at least 16 characters), sent on every `/api` request.
- **Constant-time compare.** The server hashes both the received and the expected token with SHA-256 and compares the digests with `timingSafeEqual`. Hashing gives equal-length buffers, so neither length nor content leaks through timing.
- **HTTPS** via Caddy (automatic certificates) or the managed platform. Database ports are never published.
- **Rate limit as cost guard.** A fixed-window counter in Redis (Lua `INCR` + `EXPIRE` on first hit, Redis 6 compatible) caps chat at 30 requests per minute by default. With the provider spend limit, this bounds the damage of a leaked token.
- **Input validation.** zod schemas on every body, a 1 MB JSON limit, an 8000-character message cap, and a strict pattern for message ids. `helmet` sets safe headers.
- **Prompt injection.** The prompt contains the user's own messages, reviewed lessons, and AI lessons generated from the user's own profile. No third-party content (web pages, other users' text) reaches the model, and the model has no tools, so it cannot act. The worst case is a bad answer shown to the person who asked. That is low risk for a single user. It would change with multiple users or tool use.

## Cost model

- **Hosting:** a 1-2 GB VPS (a few dollars a month) or free tiers (Render, Atlas M0, Upstash).
- **AI per chat:** input tokens = system prompt with the full lesson + up to 20 history messages + the question; output capped by `AI_MAX_TOKENS`. Tokens are recorded per reply (`inputTokens`, `outputTokens`), so real cost can be measured from Mongo.
- **Never pay twice:** idempotency plus the lock means retries are free.
- **AI sync:** one analysis call plus up to five lesson calls per run, at most one job at a time.
- **Levers:** shorter history window, prompt caching of the lesson block, a cheaper model for quizzes, and the per-minute limit.

## Trade-offs and what I would change at 1M users

Choices that fit one user:

- **Shared token instead of accounts.** Simplest secure option for one person. At scale: real auth (OAuth/OIDC, short-lived JWTs, refresh tokens), per-user data and per-user rate limits.
- **Synchronous chat request held up to 170 s.** Simple, and fine for one phone. At scale: accept the message (`202`), process it on a queue (SQS or Kafka) with workers, and push the reply (FCM or server-sent events). Long-held HTTP connections waste server capacity.
- **Global fixed-window rate limit.** At scale: per-user token bucket or sliding window, plus per-user monthly token budgets.
- **Single Mongo and Redis.** At scale: Mongo replica set, chat sharded by `userId` (history is always read per user and thread), Redis cluster for locks and limits, and the outbox pattern for any events.
- **Catalog bundled in the APK.** Great offline, but new reviewed content needs a new APK. At scale: versioned content packs on a CDN, downloaded in the background, with the bundled pack as a fallback.
- **Sync job inside the API process.** At scale: a separate worker fleet with a job queue, per-user scheduling and backpressure.
- **One AI provider behind an interface.** Already swappable through `AIProvider`. At scale: a routing layer with fallback providers, response caching for common questions, and evaluation of answer quality.
- **Observability.** Today: logs and `/health`. At scale: metrics (latency, error rate, tokens per user), tracing across API, queue and provider, and alerts on cost.

## How to present this in 5 minutes

1. **Problem (30 s).** "I study on a 2-hour train commute with patchy network. I wanted lessons offline and an AI mentor that still works when I ask questions in a tunnel, without putting an API key on my phone."
2. **Requirements (30 s).** Offline-first, single user, key only on the server, never pay twice for one answer.
3. **Architecture (1 min).** Draw the phone (bundled catalog, SQLite queue, MMKV) and the server (Express, Mongo, Redis, provider). Explain why the server proxies AI and why the lesson text is injected by id.
4. **The interesting part (1.5 min).** Walk the offline-question sequence: client UUID as idempotency key, check-then-lock-then-recheck, Redis owner-token lock with compare-and-delete, lock TTL longer than the provider timeout, unique indexes with upserts, retry cap only for 5xx. Tie it to payment idempotency.
5. **Failure modes (1 min).** App killed mid-send, provider down, Redis down, Mongo down, and what the user sees in each case.
6. **Scale (30 s).** Async queue and push instead of long requests, real auth, per-user limits, sharding chat by user, content on a CDN.

Close with a trade-off you chose on purpose: "I kept it synchronous because there is one user. The idempotency design is the part that would carry over unchanged to a million users."
