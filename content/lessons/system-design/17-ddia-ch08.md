---
id: sd-ddia-ch08
track: system-design
module: DDIA
order: 17
title: DDIA Ch 8: The Trouble with Distributed Systems
summary: Partial failures, unreliable networks and clocks, process pauses, and why a node cannot trust its own view of the world.
---

## Chapter in one paragraph

On a single computer, things either work or fail cleanly. In a distributed system, *partial failure* is normal: some parts are broken in unpredictable ways while others work, and you often cannot even tell which. This chapter is a tour of what can go wrong. Networks are asynchronous and can drop, delay, duplicate or reorder messages, so a missing response tells you nothing certain. Clocks drift and jump, so timestamps from different machines cannot be compared reliably. Processes can pause for long periods (garbage collection, VM suspension, swapping) and resume without knowing time has passed. The consequence is that a node cannot trust its own judgement; truth is decided by a quorum, and resources that rely on leases or locks must be protected with fencing tokens. The chapter ends with system models (timing and failure assumptions) and the difference between safety and liveness properties, which is the vocabulary needed for consensus in Chapter 9.

## Key ideas

**Partial failures and non-determinism.** Cloud systems are built from commodity machines and networks where something is always broken. Software must tolerate faults, and you should test that it does. This differs from high-performance computing, which typically checkpoints and restarts the whole job on failure.

**Unreliable networks.** In an asynchronous packet network, when you send a request and get no reply, you cannot tell if the request was lost, the remote node is down or slow, or the reply was lost. The only practical tool is a *timeout*, and after a timeout you still do not know whether the request was processed. Network partitions happen in real datacenters, from misconfigured switches to cables cut by construction work.

**Choosing timeouts.** Too short and you declare healthy-but-slow nodes dead, which causes duplicate work and cascades as their load moves to other nodes. Too long and users wait for a dead node. Network delays are unbounded mainly because of *queueing*: at switches, in the OS when the CPU is busy, in VMs, and from TCP flow control and retransmission. Good systems measure response time distributions and adjust timeouts (as Cassandra and Akka's phi accrual failure detector do).

**Why not bounded-delay networks?** Telephone circuits reserve fixed bandwidth, so latency is bounded. Datacenter networks use packet switching to handle bursty traffic efficiently, which trades bounded latency for utilisation. Variable delay is a cost-benefit choice, not a law of nature.

**Unreliable clocks.**
- *Time-of-day clocks* (`Date.now()`) return wall-clock time synced by NTP. They can jump backwards or forwards on sync, and leap seconds cause trouble. Do not use them to measure durations.
- *Monotonic clocks* (`process.hrtime`, `performance.now()`) only move forward and are suitable for measuring elapsed time on one machine; comparing them across machines is meaningless.
- Quartz clocks drift (Google assumes up to 200 ppm, about 6 ms per 30 s sync interval); NTP accuracy is limited by network delay and can be badly wrong if misconfigured.

**Relying on synchronised clocks is dangerous.** If a node's clock is wrong, things fail silently rather than crashing. A key example is *last write wins* in multi-leader and leaderless databases: a node with a fast clock can make its writes "win" over writes that happened later in reality, silently dropping data. *Logical clocks* (counters, version vectors) are safer for ordering events.

**Clock readings have confidence intervals.** A timestamp is really a range. Google Spanner's TrueTime API returns `[earliest, latest]`, and Spanner waits for the length of the uncertainty interval before committing, so transaction timestamps reflect causality. This needs GPS and atomic clocks to keep the interval small (about 7 ms).

**Process pauses.** A thread can be paused at any point for a long time: stop-the-world GC, VM live migration or suspension, laptop sleep, OS context switches, synchronous disk I/O, page faults when swapping, or `SIGSTOP`. A node holding a *lease* (for example "I am leader for 10 seconds") might check the lease, then pause for 15 seconds, then act as if still leader, while another node has taken over. Code cannot reliably check the time and then act, because time can pass between the two steps.

**Knowledge, truth and lies.** A node cannot know for sure that it is still the leader or still holds a lock. Decisions should be made by a *quorum* (a majority of nodes), so no single node's faulty view prevails. A node declared dead by a quorum must step down even if it feels fine.

**Fencing tokens.** When a lock service grants a lock or lease, it also returns a monotonically increasing number. Every write to the protected resource includes the token, and the resource rejects any write with a token lower than one it has already seen. This stops a paused former lock holder from corrupting data after its lease expired. ZooKeeper's `zxid` or znode version can be used as a token.

**Byzantine faults.** Nodes that lie (send corrupted or malicious messages). Byzantine fault tolerance is needed in aerospace and blockchains, but in a typical datacenter we assume nodes are honest though unreliable. Basic protections still help: checksums against corruption, input validation, and multiple NTP servers.

**System models.**
- Timing: *synchronous* (bounded delays, unrealistic), *partially synchronous* (usually bounded, sometimes not; the realistic model), *asynchronous* (no timing assumptions at all).
- Node failures: *crash-stop*, *crash-recovery* (nodes may come back, with durable storage surviving), *Byzantine*.
- Algorithms are usually designed for partial synchrony with crash-recovery.

**Safety and liveness.** *Safety*: nothing bad ever happens (uniqueness of fencing tokens); if violated, you can point to the moment it broke. *Liveness*: something good eventually happens (a request eventually gets a response). Distributed algorithms typically guarantee safety always, and liveness only under certain conditions such as a majority of nodes being up.

## How it shows up in real systems

- **MongoDB** uses heartbeats with an election timeout (default 10 seconds) to detect a dead primary. A primary that cannot see a majority steps down. Term numbers in elections act like fencing tokens: a stale primary's writes with `w:1` can be rolled back when it rejoins, which is why majority write concern matters.
- **Redis distributed locks**: `SET key value NX PX 30000` gives a lease, not a safe lock. If the holder pauses longer than 30 s, another client gets the lock. Redlock across several Redis nodes is widely criticised (including by Kleppmann) because it relies on timing and offers no fencing tokens. For correctness, use the lock as an optimisation only, and make the protected write conditional (a version number or token stored with the data).
- **Node.js**: a long synchronous task or GC pause blocks the event loop, so heartbeats stop and other nodes may declare the process dead. Use `performance.now()` for timeouts, not `Date.now()`.
- **Kafka**: a consumer that stops polling for longer than `max.poll.interval.ms` is kicked out of the group, and its partitions are reassigned. Generation IDs (epochs) fence stale consumers and zombie producers.
- **Payments**: a timeout from a payment provider does not mean the charge failed. The correct response is to retry with the same idempotency key or query the status, never to charge again blindly.
- **Ride-hailing**: driver apps on mobile networks disconnect constantly. The server marks a driver offline after missed heartbeats, but must handle the driver reappearing with stale state, and must not trust phone clocks for ordering location updates.

## Interview angles

- *"How do you detect that a service is down?"* Heartbeats and timeouts, the trade-off in choosing the timeout, adaptive detectors, and the admission that you can never be sure.
- *"Design a distributed lock."* A strong answer explains leases with expiry, why expiry alone is unsafe due to process pauses, and fencing tokens checked by the resource. It recommends ZooKeeper or etcd for coordination and warns against Redis locks for correctness.
- *"Can you order events across services by timestamp?"* No, because of clock skew. Use a single sequencer, logical clocks, or per-entity version numbers.
- *"A downstream call timed out. What do you do?"* Retry with backoff and jitter and an idempotency key, use circuit breakers, and set deadlines that propagate through the call chain.
- Interviewers like to ask what happens in a network partition between your app servers and the database primary, which tests whether you understand step-down and rollback of unreplicated writes.

## Questions to check yourself

1. If a request gets no response, what are the possible explanations?
Answer: The request was lost, the remote node is down, it is slow or paused, it processed the request but the response was lost or delayed. The sender cannot tell which.

2. Why are network delays unbounded in datacenters?
Answer: Packet switching with queueing at switches, OS and VM schedulers, and TCP retransmission. Bounded delay would need reserved capacity, which wastes bandwidth for bursty traffic.

3. Which clock should you use to measure a timeout, and why?
Answer: A monotonic clock, because it never jumps backwards when NTP adjusts the time-of-day clock.

4. Why is last write wins with wall-clock timestamps risky?
Answer: Clock skew between nodes can make an earlier write carry a later timestamp, so a genuinely newer write is silently discarded.

5. How can a process pause break a lease-based leader?
Answer: The leader checks that its lease is valid, then pauses (for example for GC) past the lease expiry. Another node becomes leader, and the paused node resumes and writes as if still leader.

6. What is a fencing token?
Answer: A number that increases every time a lock is granted. The storage service rejects writes carrying a token lower than one it has already accepted, blocking stale lock holders.

7. Why should decisions be made by a quorum rather than by one node?
Answer: Any single node may have an incorrect view because of pauses or partitions. A majority vote ensures there cannot be two conflicting decisions.

8. Define safety and liveness with one example each.
Answer: Safety means nothing bad happens, for example two nodes never both believing they are leader. Liveness means something good eventually happens, for example a leader is eventually elected.

9. Why does Spanner wait before committing?
Answer: TrueTime gives a time interval, not a point. Waiting out the uncertainty ensures that a transaction's timestamp is truly later than any transaction that committed before it started.
