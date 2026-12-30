---
id: sd-c-course-intro
track: system-design
module: Start here
order: 101
kind: concept
title: How to Use This Course and the Interview Framework
summary: What system design really is, traced through one UPI payment, the map of all 12 modules, how to study each lesson on a commute, and a 45-minute interview framework built from scratch with a full worked example.
prereqs:
ddia: sd-ddia2-ch01, sd-ddia2-ch02
supersedes: sd-interview-framework
version: 1
---

## What you'll learn

By the end of this lesson you will be able to:

- Explain what "system design" means in terms of a real request, by tracing one UPI payment through the components this course teaches.
- Name the 12 course modules, what each one teaches, and why they come in that order.
- Use every part of a lesson in this app: the fixed sections, "Study with any AI", pasting notes back, checkpoints, and the paired DDIA chapter.
- Run a system design interview with a seven-step framework: requirements, estimates, API, data model, high-level design, deep dives, and trade-offs with operations.
- Work one full example end to end (a payment-link service) and say what a senior answer adds that a mid-level answer misses.
- Tell your own Node.js, MongoDB and Redis work as a design story.

**Prerequisites:** none. This is the first lesson. You already know how to build an API, write to MongoDB and use Redis as a cache. That is enough.

**DDIA pairing:** Chapter 1 (trade-offs in data systems architecture) and Chapter 2 (defining nonfunctional requirements) of the 2nd edition. Listen to them this week. Chapter 2 is where words like "p99 latency" and "availability" get precise meanings, and you will use them in step 1 of the framework below.

**Time:** about 25 minutes of reading, plus 30-45 minutes if you do the phone thought-lab and one AI study session.

## The problem in plain words

You are at a chai stall near the station. You scan the QR code on the counter, type 20, enter your UPI PIN, and two seconds later the shopkeeper's speaker says the money arrived. It feels like one action. It is actually dozens of machines, owned by at least four organisations, agreeing on one fact: twenty rupees moved from your account to his.

System design is the work of deciding what those machines are, what each one is responsible for, how they talk, and what happens when one of them is slow, wrong or dead. It is not drawing boxes. The boxes are the easy part. The hard part is the questions behind each arrow: what if this call times out, what if it runs twice, what if this database is in another city, what if a million people do this at 8 p.m. on Diwali.

Here is that payment, simplified, with the module of this course that teaches each piece:

```text
Your phone (payment app)
  | DNS lookup, TCP, TLS        -> M1 Networking
  v
Load balancer / API gateway     -> M2 Edge
  v
Stateless app servers (many)    -> M3 Compute
  | read your profile, VPA      -> M4 Caching
  v
Payments service + database     -> M5 Databases
  | one row per payment, with
  | a unique request id         -> M8 Correctness
  v
UPI switch -> your bank (debit)
           -> his bank (credit)
  | timeouts, retries, status
  | checks when a bank is slow  -> M9 Reliability
  v
Event: "payment succeeded"      -> M7 Messaging
  |-> push notification to you
  |-> speaker at the stall
  |-> rewards, fraud, ledger
  v
End of day: settlement and
reconciliation files            -> M6 Files, batch
```

Security (PIN handling, auth tokens, signing requests) runs through every arrow, which is M10. Whether the payments service, the notification sender and the rewards engine are one deployable or ten is M11.

Notice three things about this picture.

First, almost nothing here is exotic. A load balancer, some app servers, a cache, a database, a queue. You have used most of these. What changes at scale is the failure behaviour. Your bank's server taking 9 seconds instead of 200 milliseconds is the normal bad day this system is designed for.

Second, the most important design decisions are about correctness, not speed. If the debit succeeds and the response is lost, your app must not debit again when you tap "retry". That one requirement (idempotency) shapes the API, the data model and the database choice.

Third, the work is split between real-time and batch. The payment happens in seconds, but banks still settle and reconcile in bulk later. Senior engineers know where that line is in their own systems.

An interview asks you to do this same thinking for a system you have not built, in 45 minutes, out loud. This course teaches each component from the ground up so the thinking feels like memory, not guessing.

## Build it from scratch

Let us build the interview method the way you would build a system: start naive, see what breaks, fix it. The prompt is one you could get at Razorpay, Paytm or PhonePe: "Design a service that creates short payment links a merchant can send by SMS or WhatsApp, like pay.example/ab3X9kQ2."

**Version 0: draw boxes.** You hear the prompt and draw client, load balancer, servers, database. The interviewer asks, "How many links a day? Do links expire? Can someone guess another customer's link?" You have no answers, so the boxes mean nothing. What breaks: you designed before you knew the problem.

**Step 1: requirements (about 5 minutes).** Ask only the questions whose answers change the design, then write the answers down.

- Functional: merchant creates a link for an amount and an invoice; customer opens the link and lands on a payment page; links expire; the merchant sees status (created, paid, expired).
- Non-functional, as numbers: redirect p99 under 100 ms; 99.95% availability for redirects; a created link is never lost; links must not be guessable, because a link shows someone's name and amount.
- Out of scope, said aloud: the payment itself (that is the payment gateway), analytics dashboards.

What breaks without numbers: "highly available" and "fast" cannot be checked, so you cannot decide anything.

**Step 2: estimates (about 5 minutes).** Assume 20 million links a day. A day is about 100,000 seconds, so that is 200 writes a second on average. Say 3x at peak: 600 writes a second. Each link is opened about 5 times (customer, retries, link previews in WhatsApp, bots), so 100 million reads a day, 1,000 a second on average, and plan for 5,000-10,000 at a month-end peak. Each record is about 500 bytes, so 10 GB a day, under 4 TB a year before replication.

Now say what the numbers imply: "Writes are modest; one well-indexed primary handles 600 a second. Reads are 5-10x writes and very cacheable. Storage grows by terabytes, so we need expiry and archival. The interesting parts are unguessable codes and the redirect path." Estimates exist to make that sentence possible. The next lesson, Back-of-Envelope Estimation, drills this.

**Step 3: API (about 5 minutes).**

```text
POST /links
  Idempotency-Key: <merchant's key>
  {amount, invoiceId, expiresAt}
  -> 201 {code, shortUrl}
GET /:code -> 302 Location: payment page
GET /links/:code -> {status, paidAt}
```

The idempotency key matters because merchants retry on timeouts. Without it, one invoice gets two links and a customer may pay twice.

**Step 4: data model (about 3 minutes).** One collection or table: `links(code PK, merchantId, invoiceId, amount, status, expiresAt, createdAt)`, plus a unique index on `(merchantId, idempotencyKey)`. Saying the key and indexes now gives the interviewer something concrete to probe later.

**Step 5: high-level design (about 10 minutes).**

```text
merchant -> LB -> link API -> DB (primary)
                     |
customer -> LB -> redirect svc -> Redis
                     | miss
                     v
                 DB replica
payment done -> event -> update status,
                         evict cache key
```

Check every functional requirement against the drawing. Create: yes. Redirect: yes. Expiry: the redirect service checks `expiresAt`. Status: the payment event updates it.

**Step 6: deep dives (about 12 minutes).** Pick the parts most likely to break.

- *Code generation.* A counter in base62 is short but guessable, which fails the privacy requirement. Use 8 random base62 characters: 62^8 is about 218 trillion codes. After five years you hold about 36 billion, so a new code collides roughly 1 time in 6,000. Insert with a unique index and retry on duplicate key. Simple and safe.
- *Cache correctness.* Cache `code -> {url, status, expiresAt}` in Redis with a TTL. When a link is paid, delete the key so the next open shows "already paid". Use 302, not 301, because browsers cache 301 forever and the link's state changes.

**Step 7: trade-offs and operations (about 5 minutes).** Name what you would monitor (redirect p99, cache hit ratio, duplicate-key retries), how expired links get archived, and what you traded: random codes cost an index lookup and an occasional retry in exchange for privacy.

That is the whole framework. Each step exists because skipping it breaks something specific.

## Under the hood

This section opens up the course itself: what is in it, why in this order, and how the app supports you.

**The 12 modules, and why this order.** The order follows a request from the outside in, then adds time, failure and scale.

- **M0 Start here.** This lesson and Back-of-Envelope Estimation. You get the framework and the maths every later lesson uses.
- **M1 Networking.** The request lifecycle, DNS, TCP/UDP/HTTP, TLS and real-time connections such as WebSockets. Every design starts with a request crossing a network, and this is your most visible infra gap.
- **M2 Edge and traffic.** Load balancers, proxies and API gateways, CDNs, service discovery. How traffic is spread, filtered and routed before it reaches your code.
- **M3 Scaling compute.** Horizontal scaling and stateless services. Why "add more Node processes" works only after you move state out of them.
- **M4 Caching.** Caching fundamentals, then Redis in depth. The cheapest way to survive read-heavy load, and the easiest way to serve wrong data.
- **M5 Databases.** The longest module: storage engines, indexing, transactions, SQL vs NoSQL, replication, sharding, consistent hashing, consistency and CAP, search, analytics stores. Most interview deep dives land here.
- **M6 Files, storage and batch.** Object storage, file transfer and batch ingestion, batch vs stream. Bank files, report exports and bulk uploads live here.
- **M7 Async messaging.** Queues, Kafka, pub/sub fan-out, delivery guarantees. How work moves off the request path.
- **M8 APIs and correctness.** API design, idempotency, two-phase commit and sagas, distributed locks, clocks and IDs, consensus. How to stay correct when calls fail halfway.
- **M9 Reliability and operations.** Timeouts and retries, rate limiting, observability, deployments and disaster recovery. What keeps the system up at 2 a.m.
- **M10 Security.** Authentication, authorisation and the attacks you must design against.
- **M11 Architecture patterns.** Monolith vs microservices and the common patterns. This comes last because you can only judge a split once you know what each piece costs.

After the course modules come three supporting ones: the DDIA chapter notes, the case studies (payments, ride matching, rate limiter and more), and Quick revision, which holds the older one-page summaries for the night before an interview.

**How every lesson is built.** Each concept lesson has the same 13 sections, so you always know where you are. "The problem in plain words" gives intuition. "Build it from scratch" starts naive and fixes what breaks. "Under the hood" explains internals. "In your stack" shows Node, Mongo, Redis or Postgres code. "Hands-on lab" gives a phone exercise and an optional laptop one. "How real companies use it" cites real sources; anything without a source is marked "Generic pattern". "When it breaks" has failure scenarios with numbers and answers. Then trade-offs, the interview angle, self-check questions, verified resources, and ready-made AI prompts.

**How the app supports this.**

- Each section heading has **Study with any AI**. It copies a prompt with that section's text. Paste it into ChatGPT, Claude or Gemini, discuss, and ask for a summary block at the end. Paste that reply back and the app saves it as your note for that section.
- **Ask in app** opens the built-in chat on the same section.
- **Before this** at the top lists prerequisites; ones not yet written show "coming next".
- **Previous** and **Next** at the bottom follow course order, so you never need the menu on a train.
- Every module ends with a **checkpoint**: 8-12 interview-style questions, answers hidden behind "Show answers", and "Quiz me with any AI" for a spoken-style mock.
- The **DDIA pairing** in "What you'll learn" tells you which audiobook chapter to play while standing.

## In your stack

You have already built systems that use most of the arrows in the UPI picture. Interviewers at senior level weight that heavily, but only if you tell it as a design, not as a list of tickets. Here is how two of your systems map onto course modules.

**Transaction pipeline.** A typical shape for Node and MongoDB work like yours:

```text
client -> Express API -> Mongo (txn doc,
          status=PENDING, unique reqId)
       -> queue/job -> provider call
          (timeout, retry w/ backoff)
       -> webhook/callback -> update status
       -> nightly reconcile vs provider file
```

That is M8 (idempotency via the unique request id), M7 (moving the provider call off the request path), M9 (timeouts and retries) and M6 (reconciliation files) in one system you already know.

The core of it in TypeScript, the pattern you should be able to write from memory:

```ts
// Unique index: {merchantId: 1, requestId: 1}
async function createTxn(req: CreateTxn) {
  try {
    const doc = await txns.insertOne({
      merchantId: req.merchantId,
      requestId: req.requestId,
      amount: req.amount,
      status: 'PENDING',
      createdAt: new Date(),
    });
    await queue.add('charge', {id: doc.insertedId});
    return {id: doc.insertedId, status: 'PENDING'};
  } catch (e: any) {
    if (e.code === 11000) {
      // Duplicate key: a retry of the same request.
      return txns.findOne({
        merchantId: req.merchantId,
        requestId: req.requestId,
      });
    }
    throw e;
  }
}
```

Be honest about the gap in this code: if the process dies between `insertOne` and `queue.add`, the transaction sits in PENDING forever. The fix is either a sweeper job that re-enqueues old PENDING rows, or an outbox pattern. Naming your own system's gap and its fix is a strong senior signal. M7 and M8 cover both.

**Admin panel and reports.** An internal panel that lists clients, filters by status and exports reports maps onto M5 (indexes for the filters, read replicas so reports do not slow the primary), M4 (caching expensive counts) and M6 (exporting large reports as files to object storage instead of streaming them through the API).

**Design-story template.** Use this shape for any of your systems in a hiring-manager round or as the opening of a design answer:

```text
1. Context: users, volume, why it mattered
2. Requirements: the 2-3 hard ones
3. Design: the boxes, one sentence each
4. The hard decision and its alternatives
5. What broke in production, how you knew
6. What you changed, with before/after
7. What you would do differently now
```

Fill it with your real numbers: requests a day, report time before and after, failure rate. If you do not remember exact numbers, give honest ranges and say so.

## Hands-on lab

### Phone thought-lab

Do this on the train with the notes app, no laptop needed. About 15 minutes.

1. Pick one app you used today: Rapido, Swiggy, Zomato or your UPI app.
2. Write the one user action you took ("booked a bike ride", "ordered biryani").
3. List every component you think it touched, in order, like the UPI diagram above. Aim for at least eight.
4. Next to each, write the module number from this lesson's course map.
5. Pick the two arrows most likely to fail at peak. For each, write what the user would see and one fix.
6. Write one requirement as a number, for example "rider sees a driver match within 30 seconds for 95% of bookings".

Now tap **Study with any AI** on this section, paste your list, and ask the AI to find components you missed. Paste its summary back as your note.

### Laptop lab

Turn your own transaction pipeline or admin panel into a one-page design doc. About 45 minutes.

```bash
mkdir -p ~/sd-course && cd ~/sd-course
cat > my-system-design.md <<'EOF'
# <System name>
## Context and scope
## Goals and non-goals
## Requirements (with numbers)
## Estimates
## API
## Data model (keys, indexes)
## High-level design (diagram)
## Deep dive: the hardest part
## Alternatives considered
## Failure modes and monitoring
EOF
```

Then check one estimate with a quick script, so you practise turning a daily number into per-second rates:

```bash
node -e 'const perDay=20e6, peak=3;
const avg=perDay/86400;
console.log({avg:Math.round(avg),
 peak:Math.round(avg*peak),
 gbPerDay:(perDay*500/1e9).toFixed(1)})'
```

Replace 20e6 with your own system's daily volume. Keep the doc; you will extend it in later modules.

## How real companies use it

Interviews copy how companies review real designs. Knowing the real process tells you what the interviewer is listening for.

- Google engineers write design docs before building, with sections for context and scope, goals and non-goals, the design, and alternatives considered. Malte Ubl describes the sweet spot for a larger project as around 10-20 pages, and notes a 1-3 page mini design doc is fine for smaller work ([Design Docs at Google](https://www.industrialempathy.com/posts/design-docs-at-google/)). The "alternatives considered" section is the interview's trade-off step in written form.
- Amazon's "Working Backwards" process starts from the customer: write the press release, then the FAQ, then the customer experience and the user manual, before the technology ([Working Backwards, Werner Vogels](https://www.allthingsdistributed.com/2006/11/working_backwards.html)). This is why Amazon interviewers push hard on requirements before boxes.
- Uber ran an RFC process for service changes, used up to around 2019, whose service template asked for SLAs, dependencies, load testing, multi data-center concerns, security, rollout and monitoring ([Pragmatic Engineer: companies using RFCs](https://blog.pragmaticengineer.com/rfcs-and-design-docs/)). That list is close to what a senior answer covers in its final minutes.
- Razorpay publishes an RFC template for its Blade design system with summary, motivation, detailed design, drawbacks and constraints, alternatives, adoption strategy and open questions ([Razorpay Blade RFC template](https://github.com/razorpay/blade/blob/master/rfcs/yyyy-mm-dd-template.md)). Even a frontend team at an Indian fintech writes drawbacks and alternatives down.
- Google SRE writes requirements as measurable objectives, for example "99% of Get RPC calls will complete in less than 100 ms", and prefers percentiles over averages ([SRE book: Service Level Objectives](https://sre.google/sre-book/service-level-objectives/)). This is the source of the "requirements as numbers" habit in the first step of the framework.
- Google SRE runs blameless postmortems that look for contributing causes without blaming people ([SRE book: Postmortem Culture](https://sre.google/sre-book/postmortem-culture/)). Hiring managers ask for your incident story in this same shape.
- Amazon describes timeouts, retries and backoff with jitter as its basic tools against partial failure, and warns that retries can overload a struggling service unless APIs are idempotent ([Amazon Builders' Library: Timeouts, retries and backoff with jitter](https://aws.amazon.com/builders-library/timeouts-retries-and-backoff-with-jitter/)). Expect this exact follow-up after any design with an external call.
- Generic pattern: Indian product companies hiring at the senior backend level usually run one or two design rounds of about an hour, often one high-level design and one low-level or machine-coding round, with a hiring-manager round that asks you to walk through a system you built. Check the current loop with your recruiter; formats change.

## When it breaks

These are failures of the interview itself. Each has cost strong engineers an offer.

### Spending 20 of 45 minutes on requirements

You ask fifteen questions, list every edge case and discuss GDPR. At minute 20 there is still no design. The interviewer marks "poor time management" and you never reach a deep dive, which is where senior signal comes from.

**Answer:** Cap requirements at about 5 minutes. Ask 4-6 questions that change the design (scale, read/write ratio, consistency, latency, who the clients are). Write explicit out-of-scope items and move on. Say "I'll assume X; tell me if that's wrong" instead of waiting for every answer.

### Estimates off by 1,000x

You say 20 million requests a day is "about 20,000 a second" because you divided by 1,000 instead of 86,400. Then you shard a database that a single primary would handle easily, and the interviewer watches the whole design rest on a wrong number.

**Answer:** Use 1 day is about 100,000 seconds, so 1 million a day is about 10 a second. Sanity-check each result against something you know: "600 writes a second is what one indexed Mongo primary can take." Round freely, but check the order of magnitude out loud.

### Designing for 1 billion users when asked for 10,000 QPS

The prompt says 10,000 requests a second at peak. You add Kafka, ten microservices, multi-region active-active and a custom sharding layer. The interviewer asks why. You have no answer tied to the requirements.

**Answer:** Design for the stated scale plus a margin (say 10x), and name the next step instead of building it: "At 10k QPS, stateless servers behind a load balancer plus Redis and a replicated database are enough. If we grow 100x, the database write path is the first thing I'd partition." Over-engineering scores as badly as under-engineering.

### Going silent for 3 minutes while drawing

You think hard and draw without speaking. The interviewer cannot score what they cannot hear, and may assume you are stuck.

**Answer:** Narrate as you draw: what the box is, why it is there, which requirement it serves. If you need to think, say "Give me 30 seconds to think about the write path" and then summarise what you decided.

## Trade-offs and decision guide

The interview forces four trade-offs on you. Decide them on purpose.

- **Breadth vs depth.** Covering every box shallowly reads as junior. Going very deep on one box while missing a requirement reads as poor navigation. Rule: a complete high-level design that covers every functional requirement by minute 25, then go deep.
- **Driving vs following.** Drive by default: state your plan at the start ("requirements, quick estimates, API, a simple design, then deep dives where you'd like"). When the interviewer steers ("what if Redis goes down?"), follow at once. They usually have a rubric item to check.
- **Named technology vs generic boxes.** Saying "Redis", "Kafka", "Postgres" is fine and shows experience. Be ready to justify each in one sentence and to name a replacement if it were not allowed.
- **Simple now vs ready for 100x.** Build for the stated scale, and say what you would change at 10x and 100x. This shows judgment without wasting time.

**Decision guide for your study time.** You have about 2-2.5 hours on the train each day. Use it like this:

| Situation | Do this |
|---|---|
| Seated, fresh (first half) | Read one lesson, one section per station gap |
| After reading a hard section | Tap "Study with any AI" for 10 minutes |
| Crowded, standing | Play the paired DDIA chapter |
| Last 20 minutes of a trip | "Check yourself" without peeking |
| Return trip | "When it breaks", then paste notes back |
| Weekend | Module checkpoint, one laptop lab, one mock |

A reasonable weekly pace is three to four course lessons, one checkpoint and one timed mock. That covers the 12 modules in roughly 10-12 weeks, with case studies and revision in the final weeks before an April joining.

If a section does not stick, do not reread it three times. Open "Study with any AI" and ask the AI to explain it with an example from your own pipeline. Then write two lines in your own words.

## Interview angle

**How it is asked.** "Design X" with one sentence of context: a payment-link service, a ride-matching system, a notification service, a rate limiter. Sometimes it is "walk me through a system you built" and then "how would it change at 10x?"

**Follow-up ladder.** Interviewers escalate in a typical order. Prepare an answer at each rung:

1. "What are the requirements and scale?" (Can you scope?)
2. "Walk me through the main flow." (Is the design complete?)
3. "What is your data model and key?" (Can you be concrete?)
4. "What happens if this component dies, or this call times out?" (Do you think about failure?)
5. "How do you make sure a payment is not processed twice?" (Correctness under retries.)
6. "Traffic grows 100x. What breaks first?" (Do you know your bottleneck?)
7. "How would you deploy, monitor and roll this back?" (Operational maturity.)

**What a senior (SDE-2) answer adds that a mid-level answer misses:**

- Requirements written as numbers, including a durability or correctness requirement, not just speed.
- Every estimate followed by the decision it drives.
- A data model with keys and indexes, because hot keys and partitioning depend on it.
- Failure handling on every external call: timeout, retry with backoff, idempotency, and what the user sees.
- Explicit trade-offs with the alternative named: "I chose random codes over a counter; the cost is a retry on collision."
- Operations: metrics and alerts, how to deploy safely, how to migrate data.
- At least one decision tied to real experience: "In my transaction pipeline we hit exactly this, and we fixed it with a unique request id."

**Talking points you can reuse.**

- "Before designing, let me confirm requirements and get a rough scale, so the design matches the problem."
- "This is read-heavy, about 5 to 1, so I'll keep writes simple and put a cache on the read path."
- "Let me spend the remaining time on the part most likely to break: the external call and its retries."

**Red flags interviewers write down.** Drawing before asking anything. Requirements with no numbers. Estimates never used. Kafka and microservices for 50 requests a second. No data model. No answer to "the provider times out". Arguing with a constraint instead of adapting.

## Check yourself

1. In the UPI payment trace, which module covers the end-of-day settlement with banks, and why is it batch rather than real-time?
2. List the seven steps of the framework and a rough time budget for each in a 45-minute round.
3. A system gets 50 million requests a day with a 3x peak. What are the average and peak requests per second?
4. In the payment-link example, why are random 8-character codes better than a base62 counter, and what does that choice cost?
5. Why does the payment-link redirect use 302 instead of 301?
6. In your transaction pipeline code, what goes wrong if the process crashes after `insertOne` but before `queue.add`, and what are two fixes?
7. Name three things a senior answer includes that a mid-level answer usually skips.

### Answers

1. M6, Files, storage and batch. Banks settle and reconcile in bulk because it is cheaper and easier to check totals over a whole day than per payment; the real-time path only needs to agree that the payment succeeded.
2. Requirements (5), estimates (5), API (5), data model (3), high-level design (10), deep dives (12), trade-offs and operations (5). Adjust if the interviewer steers.
3. 50 million divided by about 100,000 seconds is about 500 a second on average, and about 1,500 a second at a 3x peak.
4. A counter is guessable, so anyone could open other customers' links and see names and amounts. Random codes cost a unique-index insert and a rare retry on collision.
5. Browsers cache a 301 permanently, so they would skip your server after the link is paid or expired. A 302 keeps every open on your redirect service, which can check status.
6. The transaction stays PENDING forever with no job to process it. Fix it with a sweeper that re-enqueues old PENDING rows, or with an outbox written in the same database transaction.
7. Any three of: requirements as numbers, estimates tied to decisions, a data model with keys, failure handling on external calls, named trade-offs, operations and rollout, and real experience.

## Resources

- [Delivery Framework (Hello Interview)](https://www.hellointerview.com/learn/system-design/in-a-hurry/delivery) (doc, needs network): A step-by-step interview structure with time budgets, close to the framework in this lesson.
- [Service Level Objectives, Google SRE book](https://sre.google/sre-book/service-level-objectives/) (doc, needs network): How to write latency and availability requirements as percentiles and targets.
- [Design Docs at Google](https://www.industrialempathy.com/posts/design-docs-at-google/) (blog, needs network): What goes into a real design doc and why the alternatives section matters most.
- [Companies Using RFCs or Design Docs](https://blog.pragmaticengineer.com/rfcs-and-design-docs/) (blog, needs network): Templates from Google, Uber, Razorpay and others, useful for your laptop lab doc.
- [System Design Interview: A Step-By-Step Guide](https://www.youtube.com/watch?v=i7twT3x5yv8) (video, needs network): ByteByteGo's short walk through the interview steps; good for a standing commute.
- [Beginner System Design Interview: Design Bitly w/ a Ex-Meta Staff Engineer](https://www.youtube.com/watch?v=iUU4O1sWtJA) (video, needs network): A full mock of a URL shortener, close to this lesson's payment-link example.

## Go deeper with AI

Copy one prompt into any AI app. Paste the summary it gives back into this lesson's notes.

```text
Act as a senior backend interviewer at an
Indian fintech (think Razorpay or PhonePe).
Run a 45-minute system design mock with me:
"Design a payment-link service merchants
send by SMS." Ask one question at a time.
Let me drive. Push back on vague
requirements, check my estimates, and ask
the follow-up ladder: data model, failure
of external calls, double processing, 100x
growth, deploy and rollback. At the end,
score me on scoping, design, depth and
communication, and list 3 things a senior
(SDE-2) answer would have added.
```

```text
I am a backend engineer with 6 years of
Node.js, TypeScript, MongoDB and Redis.
I built a transaction pipeline and an admin
panel with reports. Interview me about one
of them for 20 minutes like a hiring
manager. Make me state requirements as
numbers, draw the design, name the hardest
decision and its alternatives, and describe
one production failure. Then rewrite my
answers as a design story in 7 parts:
context, requirements, design, hard
decision, what broke, what changed, what I
would do differently.
```

```text
Give me 5 back-of-envelope estimation
drills for Indian-scale products (UPI,
food delivery, ride hailing). For each,
give daily volume and record size, let me
answer, then show average and peak per
second, storage per year with 3x
replication, and the design decision each
number implies. Use 1 day = 100,000 s.
```
