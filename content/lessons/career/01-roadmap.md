---
id: career-roadmap
track: career
module: Plan
order: 1
title: Roadmap to a 25+ LPA Senior Backend Offer
summary: An honest gap analysis for a 6-year Node.js engineer and a 12-16 week plan that maps every week to this app's tracks.
---

## Where you are now

You have six years of hands-on Node.js, TypeScript, Express, React, MongoDB and Redis. You have shipped real systems: client onboarding workflows, transaction pipelines, admin panels, and report optimisation work. You also have about a year with AI tooling and system design. That is a solid base, and you should say it with confidence in interviews.

**Strengths you can lean on**

- **Shipping product features end to end.** Onboarding workflows mean multi-step state, validation, retries and partial failure. Those are system design topics in disguise.
- **Money-adjacent code.** Transaction pipelines teach idempotency, ordering, reconciliation and audit trails. Payments companies (Razorpay, Paytm) ask about exactly this.
- **Data access and performance.** Report optimisation means you have touched indexes, aggregation pipelines, query plans, caching and batch jobs. Many candidates only know these from books.
- **Full-stack context.** Admin panels mean you understand how internal users consume APIs, which helps with API design and pagination questions.

**Honest gaps**

- **Servers and infrastructure.** If someone asks what happens between `git push` and a request hitting your process (DNS, TLS, load balancer, container, process manager, health checks), you may not have a crisp answer yet. Senior backend loops expect one.
- **Distributed systems depth.** Replication lag, quorums, consensus, partitions, exactly-once claims and clock problems. You have probably hit these in production without naming them.
- **System design communication.** Knowing the parts is not enough. You must drive a 45-60 minute conversation: requirements, estimates, a simple design, then deep dives and trade-offs.
- **DSA speed.** Six years of product work rarely includes graph or DP problems. Interviewers expect a clean medium in about 20-25 minutes, explained out loud.
- **Behavioural stories.** You have the material, but most engineers have never written it down as structured stories with numbers.

## What 25+ LPA roles expect

At product companies, SDE-2 / Senior Backend is not "SDE-1 who writes code faster". The bar shifts in four ways:

- **Scope.** You own a service or a meaningful slice of one, not a ticket. You can take a vague problem ("onboarding drop-off is high") and turn it into a design, a plan and shipped work.
- **Ownership.** You are on call for what you build. You know its failure modes, its dashboards, and what to do at 2 a.m. when it breaks.
- **Design depth.** You can justify a datastore, a consistency model, a queue, or a cache, and you can say what would make you change your mind.
- **Operational maturity.** Timeouts, retries with backoff, idempotency, rate limits, migrations without downtime, safe rollouts and rollback. These show up in system design rounds and in hiring manager questions.

**Compensation, with caveats.** Pay varies a lot by company, city, year, level mapping and how much of the package is stock or bonus. As a rough and changing guide, SDE-2 / Senior Backend offers at well-funded Indian product companies and big tech offices in India are commonly reported in a broad band from the mid-20s to well above 50 LPA in total compensation, with top-tier companies at the upper end. Treat any number, including these, as a starting point for your own research on current offers, not as a promise. A 25 LPA target is realistic for your experience if you clear the loop at the right level.

## The skill gaps to close

1. **Servers and infra.** Linux processes and signals, networking (DNS, TCP, TLS, HTTP/2), Docker, deploying Node in production, core AWS services, observability (logs, metrics, traces). Use the *Backend and Infra Depth* track.
2. **Distributed systems depth.** Replication, sharding, transactions, consistency and consensus, streams. Use the DDIA 2nd edition chapter notes in the *System Design* track.
3. **System design communication.** Practise the framework lesson, then run each case study out loud in 35-45 minutes. Use the per-section AI chat to get pushed on trade-offs.
4. **DSA speed.** Work the patterns in order. Aim for about 150 problems with honest status tracking (`solved` only when you could redo it cold).
5. **AI engineering basics.** You will be asked how you would add an LLM feature safely: prompt design, cost control, caching, latency, evaluation, prompt injection. This app's own server is a good worked example.
6. **Behavioural and leadership stories.** Six to eight STAR stories with numbers, mapped to common themes (conflict, ownership, failure, ambiguity, mentoring). See the interview loops lesson.

## A 12-16 week plan

The table assumes about 14 weeks. Compress to 12 by merging weeks 13-14, or stretch to 16 by adding two more mock-interview weeks. "SD" means the System Design track, "Infra" the Backend and Infra Depth track.

| Week | DSA patterns | System design | Backend and infra | Mocks and output |
|---|---|---|---|---|
| 1 | Arrays and hashing, Two pointers | Interview framework | Linux and processes | Write your 6 STAR outlines |
| 2 | Sliding window, Prefix sums | Scaling basics; DDIA Ch 1-2 | Networking for backend engineers | 1 timed medium per day |
| 3 | Stack and monotonic stack, Binary search | Caching; DDIA Ch 3 | Redis in production | |
| 4 | Linked lists, Trees DFS/BFS | Databases; DDIA Ch 4 | PostgreSQL in depth | First DSA mock |
| 5 | BST, Heaps and top-K | Consistency, CAP, PACELC; DDIA Ch 5 | MongoDB indexing and transactions | |
| 6 | Intervals, Greedy | Message queues; DDIA Ch 6 | Kafka in practice | First system design mock |
| 7 | Backtracking | API design; DDIA Ch 7 | Docker | |
| 8 | Graphs, Topological sort | Reliability; DDIA Ch 8 | Deploying Node in production | Behavioural mock |
| 9 | Union-Find, Shortest paths | Case: Payments and idempotency; DDIA Ch 9 | Node.js internals and the event loop | DSA mock |
| 10 | Tries, DP 1D | Case: Rate limiter; DDIA Ch 10 | AWS core services | SD mock |
| 11 | DP 2D | Case: Notifications, News feed; DDIA Ch 11 | Observability | |
| 12 | Bit manipulation and math; revisit list | Case: Ride matching; DDIA Ch 12 | Kubernetes basics | Full mock loop |
| 13 | Revisit list only | Case: Analytics pipeline; DDIA Ch 13-14 | Review weakest infra lesson | Start applying |
| 14 | Mixed timed sets | Re-run two case studies cold | | Real interviews; debrief each one |

**April fast path (if you want to join in April)**

The 14-week table is the full plan. An April joining is tighter: notice periods in India are
usually 30-90 days, so offers are needed by roughly January to February, and loops take 3-6 weeks
from first call to offer. Run preparation and interviewing in parallel instead of in sequence:

- **Weeks 1-2:** update your resume, write the STAR outlines, and start applying and asking for
  referrals now. Book first rounds 2-3 weeks out. Keep the DSA column of the table at the same pace.
- **Weeks 2-6:** take early interviews at companies that are not your top choice, for practice and
  for a backup offer. Do the system design column at double speed: fundamentals, the payments and
  rate limiter case studies, and DDIA Ch 6-8 first. These come up most in senior backend rounds.
- **Weeks 4-8:** top-choice loops. Use the interview debriefs to pick lessons, and run *AI sync*
  after each one so the plan focuses on what went wrong.
- **Infra:** read Linux, networking, Docker, deploying Node, Postgres and Redis first. Leave
  Kubernetes and AWS details for later, but know enough to discuss them.
- **Notice period:** check whether yours can be bought out or shortened. Companies often ask, and
  a shorter one widens your options.

**Daily commute routine (2-2.5 h each way)**

- **Morning train, first hour:** read one lesson section by section. Ask the AI about anything unclear while it is fresh.
- **Morning train, second hour:** pick 2-3 problems from the current pattern. Read the problem, think through the approach, and type it into *Explain my approach*. Mark them `attempted`.
- **Evening train, first hour:** DDIA chapter notes or a case study. Sketch the design on paper and ask the AI to challenge one trade-off.
- **Evening train, second hour:** light review. Use *Quiz me* on yesterday's lesson, or re-read your `revisit` problems.

**Weekend hands-on (3-5 h)**

Phone reading does not replace typing code. On weekends, code the week's problems on a laptop. Then do one small infra project:

- Week 2-3: deploy this app's server with Docker compose on a small VPS (see `docs/DEPLOY.md`).
- Week 5-6: add a Postgres-backed feature and a migration to a side project; inspect query plans.
- Week 7-8: put a Kafka or Redis Streams consumer behind a producer; break it and watch retries.
- Week 10-11: add metrics and structured logs to a service; build one dashboard and one alert.
- Week 12+: build a small LLD/machine-coding exercise in 90 minutes (parking lot, rate limiter, splitwise).

## How to use this app

- **Lessons.** Everything is bundled, so lessons work with no network on the train.
- **Per-section AI chat.** Each `## ` section has *Ask about this section*. The AI then answers with that section as the focus. Use the quick prompts: *Explain simpler*, *Real-world example*, *Go deeper*, *Quiz me*, *Interview angle*.
- **Explain my approach.** On DSA lessons, describe your approach in words as if talking to an interviewer. The critique covers correctness, edge cases, complexity and a hire / no-hire verdict.
- **Offline questions.** Ask anyway when the network drops. Messages queue and send when the connection returns.
- **AI sync.** On the Plan tab, keep your goal profile current and tap *AI sync* every week or two. It reviews your progress, updates the study plan, and can add new lessons or refresh existing ones for your gaps.
- **Settle what you have mastered.** Mark a lesson *done* or tap *Keep this version*. AI sync never replaces a protected lesson, and you can revert a refreshed lesson to the reviewed version.

## Checkpoints

Use these to decide whether you are ready, not the calendar.

- **DSA:** at least 120 of the ~150 problems `solved`, under 15 on `revisit`, and you can solve an unseen medium in 25 minutes while talking.
- **Critiques:** your last 10 *Explain my approach* verdicts are mostly *Hire* or *Strong hire*.
- **System design:** you can run each of the six case studies in 40 minutes without notes, including estimates, data model, APIs, and two deep dives.
- **Distributed systems:** you can explain replication lag, quorum reads/writes, leader election, the outbox pattern and idempotency keys with a real example for each.
- **Infra:** you have deployed a service with HTTPS, health checks, logs and a backup you have actually restored.
- **Behavioural:** six or more STAR stories, each under two minutes, each with a number in the result.
- **Mocks:** at least three full mock loops with written debriefs.

## Practice

1. Write a one-paragraph "where I am now" for yourself, using the strengths and gaps above. Paste it into the Plan tab profile.
2. Pick your start date and fill in the week table with real dates. Mark the weeks with travel or office crunch.
3. For each of your four main projects, write one sentence each for: the problem, your design choice, the result in numbers.
4. Ask the AI: "Given my profile, which three weeks of this plan would you reorder and why?"
5. Run AI sync once now, and once at the end of week 4 to compare the plans.

## Interview talking points

- "I have six years building product backends in Node and TypeScript, including transaction pipelines where idempotency and reconciliation mattered."
- "My recent focus has been distributed systems depth and infrastructure: deployment, observability, and how databases behave under replication and failure."
- "I like owning a service end to end, including on-call, dashboards and safe rollouts."
- "When I optimised reports, I measured first, fixed the query and index, and only then added caching. I can walk you through the numbers."
- "I am targeting a senior backend role where I own design decisions and mentor others, not only deliver tickets."
