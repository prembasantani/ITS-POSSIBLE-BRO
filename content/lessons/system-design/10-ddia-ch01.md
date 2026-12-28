---
id: sd-ddia-ch01
track: system-design
module: DDIA
order: 10
title: DDIA Ch 1: Reliable, Scalable, and Maintainable Applications
summary: The three goals every data system is judged by, and how to describe load and performance with numbers instead of adjectives.
---

## Chapter in one paragraph

Most backend applications today are data-intensive rather than compute-intensive: the hard problems are the amount of data, how complex it is, and how fast it changes. We build them by stitching together general-purpose parts (databases, caches, search indexes, queues, batch and stream processors), and once you glue these together behind an API, you have become the designer of a new data system. The chapter sets out three goals for that system. Reliability means it keeps working correctly when things go wrong. Scalability means it has a reasonable way to cope as load grows. Maintainability means many different people can keep working on it productively for years. The most useful practical lesson is about vocabulary: describe load with concrete load parameters, describe performance with percentiles, and treat "scalable" as a question about a specific kind of growth rather than a label.

## Key ideas

**Faults vs failures.** A fault is one component deviating from its spec (a disk dies, a process crashes, a dependency times out). A failure is the system as a whole stopping service to the user. Reliability engineering is about building fault-tolerant systems so that faults do not become failures. Deliberately injecting faults (chaos testing) is a way to prove that the tolerance mechanisms actually work.

**Three kinds of faults.**
- *Hardware faults*: disks, RAM, power, network cards. At scale they happen constantly, so you add redundancy, and increasingly design software that survives losing a whole machine rather than relying on one perfect box.
- *Software errors*: bugs that are correlated across nodes, such as a leap-second bug, a runaway process eating shared resources, or a cascading failure where one slow service drags down its callers. These are worse than hardware faults because every replica fails the same way at the same time.
- *Human errors*: configuration mistakes are a leading cause of outages. Mitigations include good APIs that make the right thing easy, sandboxes, fast rollback, gradual rollouts, and detailed monitoring (telemetry).

**Describing load.** Pick load parameters that matter for your architecture: requests per second, read/write ratio, active users, cache hit rate, fan-out. The Twitter home timeline example shows the key point: posting a tweet is cheap, but the expensive part is fan-out to followers. One approach computes the timeline on read by joining follows and tweets. The other pushes each new tweet into every follower's cached timeline on write. Push makes reads cheap but makes a celebrity with tens of millions of followers very expensive, so the real answer is a hybrid: push for most users, pull for celebrities at read time. The distribution of followers per user is the load parameter that drives the design.

**Describing performance.** For batch systems you care about throughput. For online systems you care about response time, which is a distribution, not a single number. Use percentiles: p50 (median) for the typical experience, p95/p99/p999 for the tail. Tail latency matters because the slowest requests often belong to the most valuable users (the ones with the most data), and because of *tail latency amplification*: if one user request fans out to many backend calls, the chance that at least one is slow grows quickly, so the user sees the tail of the backend far more often than you would expect. Measure latency from the client side, and beware of averaging percentiles across machines; you need to merge histograms instead.

**Latency vs response time.** Response time is what the client sees: service time plus network delays plus queueing. Latency is the time a request waits to be handled. Queueing explains a lot of tail latency, since a few slow requests block those behind them (head-of-line blocking). Load tests should keep sending requests at a fixed rate instead of waiting for responses, or they hide the queueing effect.

**Approaches to scaling.** Scaling up (bigger machine) vs scaling out (more machines, shared-nothing). Stateless services are easy to scale out; stateful data systems are hard. Elastic systems add capacity automatically; manual scaling is simpler and has fewer surprises. There is no generic scalable architecture: a system that handles 100,000 small requests per second is very different from one handling 3 requests per minute of 2 GB each. Design around your assumptions about which operations will be common and which rare.

**Maintainability.** Three design principles:
- *Operability*: make life easy for operations: good monitoring, predictable behaviour, good defaults with overrides, documentation, and avoiding dependency on single machines.
- *Simplicity*: fight accidental complexity (complexity from the implementation, not the problem). The main tool is good abstraction that hides detail behind a clean interface.
- *Evolvability*: make change easy. Requirements will change, and simple, well-abstracted systems are easier to modify.

## How it shows up in real systems

- **MongoDB replica sets** are a reliability mechanism: a three-member set tolerates the loss of one node because a new primary is elected. That is fault tolerance for hardware faults. It does not protect you from a bad migration script that deletes data on every member, which is a correlated software or human fault. That is why you still need backups and point-in-time restore.
- **Redis as a cache** changes your load parameters. A 95% hit rate means the database sees one twentieth of reads. But if Redis restarts cold, the database suddenly sees all of them. Designing for that (warm-up, request coalescing, rate limits) is reliability work.
- **Node.js event loop** is a direct example of queueing and head-of-line blocking. A single CPU-heavy JSON parse or a synchronous crypto call blocks every other request on that process, and p99 shoots up while p50 looks fine. Monitoring event-loop lag is a tail-latency tool.
- **Ride-hailing**: the important load parameters are location updates per second per city and the number of drivers in a geographic cell, not total users. Peak hour in one dense city is the design point.
- **Payments**: reliability dominates. A payment API usually targets p99 latency under a few hundred milliseconds, but correctness (no double charge, no lost charge) matters more than speed, which drives idempotency keys and careful retries.
- **SLOs** in real companies are written in percentiles: "p99 of checkout requests under 300 ms over 30 days, 99.9% success rate". Error budgets come from these numbers.

## Interview angles

Interviewers rarely ask "what is reliability"; they test whether you think in these terms while designing.

- *"How would you estimate the load for this system?"* A strong answer names the load parameters that drive the design (daily active users, peak QPS as a multiple of average, read/write ratio, fan-out, payload size) and does quick arithmetic. It points out which parameter is the bottleneck, as in the Twitter fan-out example.
- *"What latency target would you set, and how would you measure it?"* Talk about p50 and p99 separately, client-side measurement, and the fact that fan-out makes tail latency dominate. Mention hedged requests or timeouts plus retries to tame the tail.
- *"What happens when this component fails?"* Walk through each box in your diagram: what faults it can have, how it is detected (health checks, heartbeats), and how the system degrades. Mention correlated failures (same bug on all nodes, a whole availability zone going down) and human error (bad deploy, so use canaries and quick rollback).
- *"How does your design scale 10x?"* Identify what is stateless and can scale out, and what is stateful and needs partitioning or replication. Avoid saying "just add more servers" for the database.
- *"Design a news feed"* is almost always testing the push vs pull fan-out trade-off and the celebrity hybrid.

A strong candidate uses numbers, separates averages from tails, and is explicit about which failure modes the design handles and which it accepts.

## Questions to check yourself

1. What is the difference between a fault and a failure?
Answer: A fault is one component misbehaving; a failure is the whole system no longer providing service. Fault-tolerant design stops faults from turning into failures.

2. Why are software errors often more dangerous than hardware faults?
Answer: Hardware faults are mostly independent, so redundancy helps. Software bugs are correlated: every node running the same code hits the same bug at the same time, so replicas do not save you.

3. Why do teams report p99 instead of average response time?
Answer: The average hides the tail. p99 tells you what the slowest 1% of users experience, and those are often the heaviest, most valuable users. Averages are also pulled around by outliers in misleading ways.

4. What is tail latency amplification?
Answer: When one user request depends on several backend calls in parallel, the request is as slow as the slowest call. With enough fan-out, most user requests hit at least one backend's tail latency.

5. In the timeline example, why is a pure push (fan-out on write) model a problem?
Answer: A user with millions of followers would cause millions of timeline writes per post. The usual fix is a hybrid: push for normal users, and merge celebrity posts in at read time.

6. Why should a load-testing client not wait for each response before sending the next request?
Answer: Waiting slows the client down to match the server, so queues never build up and measured latency looks better than real-world latency under steady incoming traffic.

7. Name the three maintainability principles.
Answer: Operability (easy to run), simplicity (remove accidental complexity with good abstractions), and evolvability (easy to change).

8. Can you compute a fleet-wide p99 by averaging the p99 of each server?
Answer: No. Percentiles do not average. You need to merge the underlying histograms (or use a sketch like HDRHistogram or t-digest) and compute the percentile from the combined data.
