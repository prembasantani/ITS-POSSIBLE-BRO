---
id: sd-ddia2-ch09
track: system-design
module: DDIA (2nd ed.)
kind: ddia
order: 18
title: DDIA Ch 9: The Trouble with Distributed Systems
summary: Lost packets, drifting clocks and paused processes, why timeouts are guesses, and why one node cannot safely decide alone.
---

## Chapter in one paragraph

This chapter is a catalogue of what goes wrong once your program spans more than one machine. Messages can vanish or arrive late, and a missing reply tells you nothing about whether the request ran. Clocks on different machines disagree and can jump backwards. A process can freeze for seconds (GC, VM migration, swapping), get declared dead, and then wake up and keep acting as if it still holds a lock. These partial failures are what make distributed systems hard. You detect faults with timeouts, which are guesses, and you make decisions by asking a quorum rather than trusting any single node's view. The chapter also asks whether this unreliability is unavoidable. It is not, but bounded-latency networks and real-time systems cost far more, so most systems choose cheap and unreliable. And if one machine is enough, staying on one machine avoids all of this.

## Key ideas

**Partial failure.** On one computer, an operation either works or the machine crashes. Across a network, some parts work and some do not, and the failures are non-deterministic. Your code must assume any remote call can succeed, fail, or hang, and that you may never find out which.

**Unreliable networks.** A request can be lost, queued in a switch, or delayed by a busy receiver. The reply can be lost too. From the caller's side all of these look the same: no response. That is why retries need idempotency.

**Timeouts are a trade-off.** Too short and you declare healthy-but-slow nodes dead, triggering failovers that add load and can cascade. Too long and users wait. Network delay varies because of queueing (in switches, in the OS, in the VM hypervisor, in TCP retransmits), so good systems measure the observed round-trip distribution and adjust (as Cassandra's and Akka's failure detectors do). A **limping node**, one that responds but very slowly, is harder to handle than a dead one.

**Two kinds of clocks.**
- *Time-of-day clocks* (`Date.now()`) are synced by NTP and can jump forward or back. Do not use them to measure durations or order events across machines.
- *Monotonic clocks* (`performance.now()`, `process.hrtime.bigint()`) only move forward and are right for timeouts and latency, but are meaningless across machines.
- NTP accuracy is often tens of milliseconds at best and much worse on a bad network. Few systems expose a confidence interval. Google Spanner's TrueTime is the famous exception: it waits out the uncertainty before committing.

**Last-write-wins with timestamps loses data.** If node A's clock is ahead, its older write can beat node B's newer one. Silent data loss, no error.

**Process pauses.** Stop-the-world GC, a VM being suspended, a laptop lid closing, page faults under memory pressure. The thread does not know it paused. Any code that checks "is my lease still valid?" and then acts has a gap in which the lease can expire.

**Fencing tokens.** The fix for a stale lock holder. The lock service hands out a number that increases with every grant. The storage layer rejects writes carrying a token lower than one it has already seen. Now a paused ex-leader cannot corrupt data, because the resource itself enforces ordering.

**Truth is decided by a majority.** A node cannot trust its own belief that it is the leader. Quorums (usually a majority) decide who holds a lock, who is alive and which writes committed.

**System models.** Algorithms are proven against assumptions: synchronous, partially synchronous (usually fine, sometimes slow; the realistic one), or asynchronous; and crash-stop, crash-recovery, or Byzantine faults. Correctness is split into *safety* (nothing bad happens, such as two leaders) and *liveness* (something good eventually happens, such as a reply).

**Byzantine faults** (nodes lying) are mostly out of scope for systems inside one organisation. You still validate inputs from clients, because users are untrusted.

## What changed from the 1st edition

- The chapter moved from 8 to 9. The core material (networks, clocks, pauses, fencing, system models) is the same in spirit.
- The 2nd edition is more explicit that a single node is a valid choice: modern machines are large, and embedded storage engines (SQLite, RocksDB) avoid the whole problem class. It also reminds you that scale is not the only reason to distribute. Fault tolerance and serving users from nearby regions are equal reasons.
- It ties the "is unreliability inevitable?" discussion to cost: guaranteed-latency networks exist but waste capacity, so ordinary systems accept variability.
- The new edition opens (Chapter 1) by comparing cloud and self-hosting, so read this chapter with cloud failure sources in mind: noisy neighbours, VM live migration, zone outages and network limits you do not control.

## How it shows up in real systems

**Node.js services.** Every outbound call needs a timeout. `fetch` has none by default:

```ts
async function callWithTimeout(url: string, body: unknown, ms = 2000) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'idempotency-key': crypto.randomUUID() },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(ms),
  });
  // A timeout here does NOT mean the server did nothing.
  return res.json();
}
```

In real code generate the idempotency key once per logical operation and reuse it on retries. A timeout means "unknown", so the retry must carry the same key.

**Redis locks.** `SET lock:job NX PX 30000` is a lease. If your Node process pauses for 35 seconds in GC, another worker takes the lock and both do the work. Redis alone cannot fence. Either make the protected work idempotent, or store a fencing token with the data. For example, keep a `version` field in Mongo and update with `{ _id, version: { $lt: token } }`. Redlock does not fix process pauses. Kleppmann has criticised it publicly for exactly this reason.

**MongoDB and Kafka elections.** A Mongo replica set elects a new primary when heartbeats time out (default `electionTimeoutMillis` 10 s). An old primary that was partitioned away steps down when it cannot reach a majority, and writes it accepted with `w: 1` may be rolled back. Use `w: 'majority'` for data you cannot lose. Kafka uses leader epochs, which are fencing tokens, to reject a stale partition leader.

**Clocks in payments.** Do not order ledger entries by `Date.now()` from different app servers. Use a database sequence, a log offset, or a single-writer per account.

**Ride-hailing.** Driver location pings arrive late and out of order over mobile networks. Use the device's event timestamp for ordering a driver's own pings (and drop older ones per driver), but do not compare timestamps across devices as if they were synchronized. Matching decisions such as "this driver is assigned" go through one authority per region or per driver key, not through each server's local view.

## Interview angles

- **"The downstream call timed out. What do you do?"** Strong answer: the outcome is unknown. Retry with the same idempotency key and exponential backoff with jitter, cap attempts, and have a reconciliation path (query status) for operations like payments.
- **Distributed locks.** Expect to be asked how a Redis lock can fail. Cover lease expiry during a pause, clock jumps affecting TTL, failover losing the key, and the fencing token fix. Say when you would use ZooKeeper/etcd instead.
- **Choosing timeouts.** Base them on measured p99/p999 latency, not round numbers. Know that per-try timeouts plus a total deadline stop retry storms.
- **Failure detection and split brain.** Explain why a node must not decide alone that it is the leader, and how quorums and epochs prevent two leaders from both accepting writes.
- **Clock usage.** Use monotonic clocks for durations and logical ordering (sequence numbers, versions) for correctness. Wall-clock time is fine for display.

## Questions to check yourself

1. You sent a request and got no reply. List the possible causes.
Answer: Request lost, request delayed, remote node crashed before or after processing, remote node paused, reply lost, or reply delayed. You cannot tell them apart.

2. Why is `Date.now()` wrong for measuring a request's latency?
Answer: It is a time-of-day clock and can jump when NTP adjusts it. Use a monotonic clock such as `performance.now()`.

3. What is a fencing token and who checks it?
Answer: A number that increases with every lock grant. The storage service checks it and rejects writes with a token lower than the highest it has seen.

4. Why can last-write-wins lose data even when every write succeeded?
Answer: Ordering uses wall-clock timestamps from different machines. A node with a fast clock can make its older write win over a newer one.

5. What is a limping node and why is it worse than a crashed one?
Answer: A node that responds but extremely slowly. Health checks may pass, so traffic keeps going to it and dragging latency down, while a crashed node is detected and removed.

6. Define safety and liveness with one example each.
Answer: Safety: something bad never happens, such as two nodes both believing they hold a lock. Liveness: something good eventually happens, such as a request eventually getting a response.

7. A Mongo primary acknowledged a `w: 1` write and then was partitioned away. What can happen?
Answer: A new primary is elected without that write. When the old primary rejoins, the write is rolled back. `w: 'majority'` prevents this.

8. Give two reasons to build a distributed system other than scale.
Answer: Fault tolerance (surviving node or zone loss) and low latency by placing data near users in different regions.
