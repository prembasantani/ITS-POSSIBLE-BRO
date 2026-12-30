---
id: sd-interview-framework
track: system-design
module: Quick revision
order: 1
title: Running a System Design Interview
summary: A repeatable 45-minute framework plus the back-of-envelope numbers you need to size any system.
---

## Why it matters

Most senior candidates who fail system design rounds know the components. They fail on process: they jump into boxes before agreeing on scope, they never size the system, or they spend 30 minutes on the happy path and run out of time before the parts the interviewer cares about (failure modes, data model, the one hard bottleneck).

At SDE-2 / Senior level, the interviewer is scoring four things:

- **Problem navigation**: did you scope it, ask the questions that change the design, and prioritise?
- **Solution design**: is the architecture sound for the stated scale, without over-engineering?
- **Technical depth**: can you go deep on one or two components (data model, consistency, partitioning) when pushed?
- **Communication**: did you drive, state trade-offs, and adjust when given new constraints?

A fixed framework frees your attention for the actual problem.

## Core concepts

### The 45-minute timeline

| Minutes | Step | Output on the whiteboard |
|---|---|---|
| 0-5 | Requirements | 3-5 functional requirements, 3-4 non-functional ones, explicit out-of-scope list |
| 5-10 | Estimation | QPS (avg and peak), storage per year, bandwidth, read/write ratio |
| 10-15 | API and data model | 3-6 endpoints, core entities with keys |
| 15-25 | High-level design | Boxes and arrows covering every functional requirement |
| 25-40 | Deep dives | 2-3 components: the bottleneck, the consistency-critical path, failure handling |
| 40-45 | Wrap-up | Bottlenecks, monitoring, what you would do next |

Say the plan out loud at the start: "I'll spend a few minutes on requirements and scale, then API, a high-level design, and then go deep where you'd like." This tells the interviewer you will drive.

### Requirements questions that change the design

Ask questions whose answers change the architecture. Skip ones that don't.

- **Read/write ratio.** A 100:1 feed and a 1:1 chat system are different designs.
- **Consistency needs.** Can a user see stale data for 5 seconds? Money and inventory usually no; likes and view counts yes.
- **Latency target.** p99 under 200 ms for an API vs minutes for a report.
- **Scale.** DAU, peak multiplier, data retention.
- **Geography.** Single region or multi-region active-active?
- **Who are the clients?** Mobile clients on flaky networks need idempotent retries and pagination.

Write the non-functional requirements as numbers: "99.95% availability, p99 read < 150 ms, durability: no acknowledged payment lost."

### Numbers to memorise

Latency (rounded, order of magnitude is what matters):

| Operation | Time |
|---|---|
| L1 cache / main memory reference | 1 ns / 100 ns |
| Redis GET in same AZ (network RTT) | 0.2-0.5 ms |
| SSD random read | 100 us |
| Postgres/Mongo indexed point read | 1-5 ms |
| Cross-AZ round trip | 1-2 ms |
| Cross-region (Mumbai to Virginia) | 180-200 ms |

Throughput per node (rough, for capacity reasoning):

| Component | Ballpark |
|---|---|
| Node.js API instance (simple JSON, 1 vCPU) | 1-5k req/s |
| Redis single instance | 100k+ simple ops/s |
| Postgres primary, simple indexed writes | 5-10k writes/s; reads higher with replicas |
| Kafka partition | ~10 MB/s writes, many thousand msgs/s |

Time conversions: 1 day = 86,400 s, round to 10^5. 1 million requests/day is about 12 req/s. 1 billion/day is about 12k req/s. A peak multiplier of 2-3x average is a reasonable default; for flash sales or IPL-style events use 10x.

Storage: 1 KB x 1 M = 1 GB. 1 KB x 1 B = 1 TB. Multiply by replication factor (usually 3) and by retention.

### Estimation, done fast

Estimation is for decisions, not accuracy. After each number, say what it implies: "12k writes/s peak is beyond one Postgres primary comfortably, so we either shard or put a queue in front."

## Worked example

Prompt: "Design a URL shortener."

**Requirements (2 min).**
- Functional: create short URL (optionally custom alias), redirect, expiry.
- Non-functional: redirects p99 < 50 ms, 99.99% availability for redirects, links never collide.
- Out of scope: analytics dashboards (mention a click event stream as an extension).

**Estimation (3 min).**
- 100 M new links/month, which is about 40 writes/s average, 100/s peak.
- Read:write 100:1, so about 4k redirects/s average, 10-20k/s peak.
- Storage: 500 bytes per row x 100 M x 12 months x 5 years = 3 TB. Fits a sharded or even a single large instance with replicas, but key-value access suggests DynamoDB/Cassandra or sharded Mongo.
- Keyspace: base62 with 7 chars = 62^7 = 3.5 trillion. Enough.

Implication said aloud: "Reads dominate and are cacheable. Writes are trivial. The interesting parts are ID generation without collisions and a cache that absorbs the 20k/s."

**API.**

```
POST /urls        { longUrl, alias?, expiresAt? } -> { code }
GET  /:code       -> 301/302 Location: longUrl
```

Mention the 301 vs 302 choice: 301 is cached by browsers (less load, but you lose click counts); 302 keeps every hit on your servers.

**Data model.** `urls(code PK, long_url, created_at, expires_at, owner_id)`.

**High-level design.**

```
client -> LB -> redirect service -> Redis (code -> url) -> DB (on miss)
client -> LB -> write service -> ID generator -> DB
```

**Deep dive: ID generation.** Options: hash the long URL and truncate (collisions, needs check-and-retry), a counter encoded in base62 (predictable, needs a coordinated counter), or ranges pre-allocated per write node (each node grabs 1,000 IDs from a counter in Redis or a DB sequence, so no per-request coordination). Choose ranges; note the codes are guessable, which matters if links are private.

**Deep dive: cache.** 20 % of links take 80 % of traffic. Cache the hot set with LRU: caching 20 % of a month's links is 20 M x 500 bytes = 10 GB, which fits on one Redis node with room to spare.

**Wrap-up.** Bottleneck is the DB on cache miss storms; monitor cache hit ratio and p99. Next step: click analytics via Kafka.

That is the full shape in 45 minutes. Notice how every estimate fed a decision.

## Trade-offs

- **Breadth vs depth.** Covering every box shallowly reads as junior. Covering one box deeply while missing a functional requirement reads as poor navigation. Get a complete high-level design by minute 25, then go deep.
- **Driving vs following.** Drive by default, but when the interviewer steers ("what if Redis goes down?"), follow immediately. Interviewers often have a rubric item they need to probe.
- **Precision vs speed in estimation.** Round aggressively. 86,400 becomes 100k. Nobody scores you on the third significant digit.
- **Known tech vs generic boxes.** Naming Kafka, Redis, Postgres is fine and shows experience. Be ready to justify each choice in one sentence, and to say what you would use if it were unavailable.

## Common mistakes

- Starting to draw before asking a single question.
- Listing requirements without numbers ("highly available", "low latency").
- Estimating and then never using the numbers.
- Adding Kafka, microservices and sharding to a 50 req/s system. Over-engineering is marked down as much as under-engineering.
- Not stating the data model. Many deep-dive questions (indexes, partition keys, hot keys) need it.
- Ignoring failure: no answer for "the payment provider times out" or "a node dies mid-write".
- Silence. Think out loud, even while drawing.
- Arguing with the interviewer's constraint instead of adapting to it.

## Practice

1. **Estimation drill.** A messaging app has 50 M DAU, each sending 40 messages/day of 200 bytes. Compute average and peak writes/s, daily storage, and 1-year storage with 3x replication. (Answer: about 23k/s average, 70k/s at 3x peak, 400 GB/day raw, about 440 TB/year replicated.)
2. **Requirements drill.** For "design a food delivery order system", write five clarifying questions and, for each, how a different answer changes the design.
3. **Out loud, 5 minutes.** Walk through the URL shortener above from memory with a timer, including the estimate-to-decision sentences.
4. **What breaks if** traffic is 100x your estimate on a single day (a viral link)? Name the first component to fail and the mitigation.
5. **Self-review.** Record yourself doing any design for 20 minutes. Count how many times you stated a trade-off explicitly. Aim for at least five.

## Interview talking points

- "Before designing, let me confirm requirements and do a quick estimate so the design matches the scale."
- "This is read-heavy at 100:1, so I'll optimise the read path with caching and keep writes simple."
- "At 12k writes/s peak we're past what one primary handles comfortably, so this is where partitioning comes in."
- "I'll call out what I'm leaving out of scope so we can come back to it if there's time."
- "Here's the trade-off: X gives us lower latency at the cost of weaker consistency; for likes that's fine, for balances it isn't."
- "Let me spend the remaining time on the part most likely to break: the hot-key / the external dependency / the write path."
- From your own work: tie at least one decision to something you have built, such as a transaction pipeline or a slow report you optimised. Interviewers at senior level weight real experience heavily.
