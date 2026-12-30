---
id: sd-ddia2-ch02
track: system-design
module: DDIA (2nd ed.)
kind: ddia
order: 11
title: DDIA Ch 2: Defining Nonfunctional Requirements
summary: How to measure performance with percentiles, what reliability and fault tolerance mean, how to think about scalability, and what makes a system maintainable.
---

## Chapter in one paragraph

Functional requirements say what a system does; nonfunctional requirements say how well it must do it. This chapter works through four of them. It starts with a social network home timeline to show how the same feature can be built by computing on read or precomputing on write, and how the right choice depends on load. It then defines performance properly (response time distributions and percentiles, throughput, SLOs and SLAs), reliability (faults vs failures, hardware vs software vs human faults, blameless postmortems), scalability (keeping performance steady as load grows, mainly by splitting work into independent pieces) and maintainability (operability, simplicity through good abstractions, and evolvability).

## Key ideas

**Home timeline case study.** Showing a user the recent posts of everyone they follow can be done two ways. *Pull*: on each timeline request, query the posts of all followees and merge them. Writes are cheap, reads are expensive. *Push (fan-out on write)*: when someone posts, insert the post into a cached timeline for each follower. Reads are cheap, but one post by an account with 50 million followers means 50 million writes. Real systems mix both: push for normal accounts, pull for celebrities at read time. The lesson: describe load with the right parameter (here, follower count distribution), then pick the design.

**Response time vs latency.** Response time is what the client sees end to end, including network and queueing. Latency, strictly, is the time a request spends waiting. Service time is the time actively processing it.

**Use percentiles, not averages.** The median (p50) shows the typical case. p95, p99 and p999 show the tail. Averages hide the tail and the tail matters: slow requests often belong to your heaviest, most valuable users, and when one page calls 20 backends, the chance that at least one is slow rises fast (tail latency amplification). Compute percentiles over a time window using histograms (HdrHistogram, t-digest); never average percentiles from several machines.

**Queueing and overload.** A server can only process so many requests in parallel, so a few slow requests block those behind them (head-of-line blocking). Near capacity, queueing delay grows sharply. Client retries during overload add more load and can keep the system stuck even after the original trigger is gone (a metastable failure). Defences: exponential backoff with jitter, retry budgets, circuit breakers, load shedding, backpressure.

**SLOs and SLAs.** An SLO is an internal target, for example "p99 under 300 ms and 99.9% success over 30 days". An SLA is a contract with penalties. Both should be stated in percentiles and error rates.

**Throughput** measures load: requests per second, writes per second, data volume per day.

**Faults vs failures.** A fault is one component misbehaving (disk, machine, network link, dependent service). A failure is the whole system not delivering its service to users. Fault tolerance means faults do not become failures. You can only tolerate the kinds and number of faults you planned for. Chaos testing deliberately injects faults to prove the tolerance works.

**Hardware faults** are mostly independent and handled with redundancy: RAID, replicas, multiple availability zones. In the cloud, whole VMs disappear without warning, so software-level fault tolerance is required.

**Software faults** are harder because they are correlated: the same bug hits every node at once (a leap second, a bad config push, a runaway process). Mitigations: careful testing, process isolation, crash and restart, staged rollouts, monitoring.

**Human error** causes a large share of outages. Reduce it with good interfaces and defaults, staging environments, quick rollback, gradual rollouts, and clear monitoring. After incidents, run blameless postmortems so people report what actually happened.

**Scalability** is not a yes/no label. Ask: if load grows in a specific way, how do we keep performance the same? Options are vertical scaling (bigger machine), shared-disk, and shared-nothing (many independent nodes). The general principle is to break work into pieces that can run independently. Design for roughly the next order of magnitude, not 1000x.

**Maintainability** has three parts. *Operability*: good monitoring, automation, documentation, predictable behaviour. *Simplicity*: remove accidental complexity by using well-understood abstractions. *Evolvability*: make change cheap.

## What changed from the 1st edition

The 1st edition covered reliability, scalability and maintainability in Chapter 1. The 2nd edition moves them here, adds performance as its own requirement, and frames all four as nonfunctional requirements. The Twitter timeline example becomes a generic social network case study with more numbers. There is more on queueing, retry storms and metastable failures, on how to aggregate percentiles correctly, on cloud-era fault tolerance, and on blameless postmortems. Shared-nothing vs shared-memory vs shared-disk scaling is discussed earlier.

## How it shows up in real systems

- **MongoDB:** the profiler and `slowms` show slow operations, but you should export latency histograms (via the driver's command monitoring or APM) and alert on p99. A replica set tolerates one failed node out of three.
- **Postgres:** `pg_stat_statements` gives mean and stddev per query, which hides the tail. Pair it with application-side histograms.
- **Redis:** a single slow command (`KEYS *`, a huge `SMEMBERS`) blocks every other client because Redis runs commands on one thread. That is head-of-line blocking in its simplest form.
- **Kafka:** consumer lag is the throughput metric to watch. If lag keeps growing, consumers are below the produce rate.
- **Cloud:** S3 and managed DBs publish SLAs (often 99.9% to 99.99% availability). Your end-to-end SLO cannot exceed the product of its dependencies' availabilities.
- **Payments:** a payment API calls the bank, fraud checks and the ledger. Tail latency in any one shows up in checkout p99. Retries are dangerous without idempotency keys.
- **Ride-hailing:** driver location updates are a write-heavy load (millions per minute); matching is latency-sensitive. Each is scaled separately.

## Interview angles

- **Design a news feed / timeline.** Interviewers expect you to compare fan-out on write vs read, call out the celebrity problem, and propose the hybrid. Strong answers quantify: average followers, posts per second, and resulting timeline writes per second.
- **"What does your service's latency look like?"** Talk percentiles, not averages. Mention tail amplification across fan-out calls and fixes such as hedged requests, timeouts and caching.
- **"How do you set SLOs?"** Pick user-facing indicators (success rate, p99 latency), set a target, and track an error budget that governs release speed.
- **Reliability.** Distinguish faults from failures. Mention correlated software faults and how staged rollouts and feature flags limit blast radius. Bring a real postmortem story: what broke, how you found it, what changed.
- **Retry storms.** A strong answer explains why naive retries amplify overload and offers backoff with jitter, a retry budget, and circuit breakers.
- **Scalability.** Say what load parameter grows and which component saturates first. Avoid "just add more servers" without naming the state that makes this hard.

## Questions to check yourself

1. Why is fan-out on write a bad fit for an account with millions of followers?
Answer: One post becomes millions of timeline writes, which is slow and costly. Those posts are better merged in at read time.

2. Why are p99 and p999 more useful than the mean?
Answer: The mean hides slow outliers. High percentiles show what the worst-served users experience, and these are often the heaviest users.

3. A page calls 10 backends in parallel, each with a 1% chance of being slow. Roughly what fraction of page loads is slow?
Answer: About 1 - 0.99^10, roughly 9.6%. That is tail latency amplification.

4. Can you average p99 values from four servers to get the fleet p99?
Answer: No. Merge the histograms and compute the percentile from the combined distribution.

5. What is the difference between a fault and a failure?
Answer: A fault is one component deviating from its spec; a failure is the system as a whole not providing the required service to the user.

6. Why are software faults harder to tolerate than hardware faults?
Answer: They are correlated. The same bug or bad input can take down every node at the same time, so redundancy alone does not help.

7. What is a metastable failure?
Answer: A state where the system stays overloaded after the trigger is gone, often because retries and timeouts keep load above capacity.

8. What is the difference between an SLO and an SLA?
Answer: An SLO is an internal reliability target. An SLA is a contract with customers that includes penalties when the target is missed.

9. What are the three parts of maintainability?
Answer: Operability, simplicity and evolvability.
