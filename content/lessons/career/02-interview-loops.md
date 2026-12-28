---
id: career-interview-loops
track: career
module: Plan
order: 2
title: How Senior Backend Interview Loops Work
summary: The rounds in an SDE-2 / Senior Backend loop, how each is scored, company patterns, STAR stories from your own work, and negotiation basics.
---

## Why it matters

Most experienced engineers who fail senior loops do not fail on knowledge. They fail on format: they code silently, design without asking requirements, or tell stories without a clear result. Knowing what each round measures lets you spend your limited prep time where the score is decided. It also stops you from over-preparing one round (usually DSA) and walking into system design or behavioural rounds cold.

## The typical loop

The exact shape varies, but most SDE-2 / Senior Backend loops at product companies include most of these:

1. **Recruiter or hiring manager screen (20-30 min).** Background, why this company, current compensation and notice period. Keep it short and positive.
2. **Online assessment (60-90 min).** Two or three timed DSA problems on a platform such as HackerRank. Some companies skip it for referred senior candidates. Passing usually needs all test cases on the first one or two problems.
3. **DSA rounds (1-2 rounds, 45-60 min each).** One or two medium problems, sometimes a hard. You talk through the approach, write working code, test it, and discuss complexity.
4. **LLD / machine coding (60-120 min).** Design classes and interfaces for a bounded problem (parking lot, splitwise, rate limiter, cache with eviction), and in machine coding rounds, write a working, runnable version. Scored on modelling, extensibility and code quality.
5. **System design / HLD (45-60 min).** An open problem ("design a payment system"). You drive: requirements, estimates, APIs, data model, high-level design, deep dives, trade-offs. At senior level this round often decides the level.
6. **Hiring manager round (45-60 min).** Past projects in depth, ownership, conflict, how you work with product and other teams. Expect "what would you do differently".
7. **Bar raiser / behavioural (45-60 min).** Structured questions about past behaviour, often by someone outside the team, whose job is to keep the hiring bar consistent.

## Company notes

These are commonly reported patterns from candidates and public prep material. Loops change over time and differ by team, so confirm the current format with your recruiter. Recruiters usually share it if asked.

- **Amazon.** Every round mixes technical questions with Leadership Principles (Customer Obsession, Ownership, Dive Deep, Bias for Action, Deliver Results, Have Backbone; Disagree and Commit, and others). Expect two LP questions per round. One interviewer is a **bar raiser** from another team who can block a hire. Prepare stories that show data, ownership and a hard trade-off. Interviewers tend to probe "what exactly did *you* do".
- **Google.** Strong emphasis on DSA and clean problem solving across several coding rounds, plus system design at senior levels and a "Googleyness and leadership" round. Feedback goes to a hiring committee, so every round's written notes matter. Thinking out loud and testing your own code count heavily.
- **Uber.** Commonly reported to include coding, a system design round with real-time and geo flavour (dispatch, surge, location updates), and often a depth round on your past architecture. Expect questions on scale, latency and failure handling.
- **Flipkart.** Known for a **machine coding** round: build a working, modular solution in about 90 minutes, then extend it live. Clean separation of models, services and storage, plus handling of edge cases, matters more than fancy patterns.
- **Razorpay / Paytm.** Payments focus: idempotency keys, double-spend prevention, ledgers and reconciliation, retries with external banks, webhooks, consistency vs availability. Your transaction pipeline experience is directly relevant. Expect follow-ups on failure in the middle of a payment.

## How each round is scored

Interviewers usually write notes against a rubric and give a verdict such as Strong hire / Hire / Lean no hire / No hire.

- **DSA:** problem understanding (clarifying questions, examples), approach (brute force first, then optimise), correctness of working code, testing (walk through an example, edge cases), complexity, and communication throughout. A correct solution delivered silently can still score *Lean no*.
- **LLD / machine coding:** entity modelling, clear interfaces, single responsibility, extensibility when the interviewer adds a requirement, runnable code, and naming.
- **System design:** requirement gathering, back-of-envelope estimates, a sensible simple design first, data model and APIs, deep dives on the hard part, trade-offs stated explicitly, and failure handling. At senior level, the interviewer watches whether **you** drive the conversation.
- **Hiring manager:** scope and impact of past work, ownership, collaboration, judgement under ambiguity, and whether your level matches the role.
- **Behavioural / bar raiser:** specific past examples (not hypotheticals), your personal contribution, measurable results, and reflection on what you learned.

## Preparing STAR stories from your own work

STAR means Situation, Task, Action, Result. Keep each story under two minutes. Spend most of the time on **Action** (what *you* did) and end with a **Result** that has a number. Add one sentence of reflection. Below are outlines to fill in with your real details.

**1. Client onboarding workflow (ownership, ambiguity)**

- *Situation:* Onboarding new clients took several manual steps across teams; drop-off and support tickets were high.
- *Task:* You owned redesigning the flow as a multi-step workflow with clear states.
- *Action:* Modelled onboarding as a state machine with explicit statuses, made each step retry-safe, added validation at the API boundary, and built an admin view to unblock stuck clients.
- *Result:* Onboarding time dropped from X days to Y, and tickets fell by Z%. Fits: Ownership, Customer Obsession, Deliver Results.

**2. Transaction pipeline (dive deep, correctness under failure)**

- *Situation:* Duplicate or missing transactions appeared after retries or partial failures.
- *Task:* Make processing correct without slowing it down.
- *Action:* Introduced idempotency keys, a unique index to reject duplicates, a reconciliation job comparing your records with the source, and alerts on mismatch.
- *Result:* Duplicates went to zero over N months; reconciliation caught M issues before customers did. Fits: Dive Deep, Insist on the Highest Standards.

**3. Admin panel (customer focus, trade-offs)**

- *Situation:* Operations staff used scripts and direct database queries to fix client issues, which was risky.
- *Task:* Give them safe self-service tools.
- *Action:* Talked to ops users to rank their top tasks, built role-based actions with audit logs, and pushed back on a "raw query" feature in favour of specific, safer actions.
- *Result:* Engineering escalations dropped by X per week; no data incidents from manual fixes. Fits: Customer Obsession, Have Backbone; Disagree and Commit.

**4. Report optimisation (performance, data-driven)**

- *Situation:* Key reports took minutes to load or timed out for large clients.
- *Task:* Make them fast without a rewrite.
- *Action:* Profiled queries, added compound indexes matching the filters and sort, rewrote an aggregation pipeline, precomputed heavy totals in a batch job, and cached results in Redis with clear invalidation.
- *Result:* p95 load time went from X s to Y s; database CPU dropped by Z%. Fits: Dive Deep, Frugality, Deliver Results.

Also prepare: a failure story (something broke because of you, and what you changed), a conflict story (disagreeing with a senior or a PM), and a mentoring story.

## Negotiation basics

- **Do not give a number first if you can avoid it.** Say you are interviewing with several companies and want to see the full offer. If pressed, give a researched range for the role, not your current salary plus a percentage.
- **Understand the whole package.** Fixed pay, variable bonus, joining bonus, stock (vesting schedule, cliff, refreshers), and benefits. Compare offers by first-year and four-year totals.
- **Level matters more than the number.** Being levelled as SDE-2 instead of SDE-1, or Senior instead of SDE-2, changes your band and future raises. Ask which level the offer is at.
- **Competing offers help, honestly used.** Share real offers when asked. Never invent them.
- **Notice period.** Many Indian product companies prefer short notice periods. If yours is long, say when you can join, and ask whether a joining bonus can cover a notice buyout.
- **Be polite and specific.** "I am excited about this role. With my other offer at X, could you get closer to Y?" works better than a vague "can you do better?".

## Common mistakes

- Jumping into code before restating the problem and agreeing on an approach.
- Staying silent while thinking. Narrate, even when stuck.
- In system design, drawing many boxes before agreeing on requirements and scale.
- Naming technologies (Kafka, Cassandra) without saying why, or what you give up.
- Stories that say "we" throughout, so the interviewer cannot tell what you did.
- No numbers in results.
- Treating the hiring manager round as small talk. It is often where the level is decided.
- Over-preparing DSA and skipping LLD/machine coding practice for Flipkart-style loops.

## Practice

1. Write the four STAR stories above with your real numbers. Time yourself telling each one aloud on the train (whisper is fine).
2. Map each story to two Amazon Leadership Principles. Find the principles you have no story for and write one.
3. Ask the AI in this lesson's chat: "Act as a bar raiser. Ask me a Leadership Principle question and then probe my answer with three follow-ups."
4. Do one 90-minute machine coding exercise on a weekend: build an in-memory rate limiter with two algorithms behind one interface.
5. Ask your recruiter, for each company: how many rounds, which types, and which language is allowed.

## Interview talking points

- "Before I code, let me restate the problem and check a couple of edge cases."
- "I will start with a simple design that meets the requirements, then go deep on the part that is hardest at this scale."
- "The trade-off here is consistency versus latency. For payments I would choose consistency, and here is what that costs."
- "In that project, my part was the design and the rollout. The result was a drop from X to Y."
- "What I would do differently: I would have added reconciliation from day one instead of after the first incident."
