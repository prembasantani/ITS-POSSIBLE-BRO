---
id: sd-ddia2-ch10
track: system-design
module: DDIA (2nd ed.)
kind: ddia
order: 19
title: DDIA Ch 10: Consistency and Consensus
summary: Linearizability, ID generation and logical clocks, the problems that reduce to consensus, and how Raft, ZooKeeper and etcd solve them.
---

## Chapter in one paragraph

This chapter defines strong consistency and shows what it costs. Linearizability means a replicated system behaves as if there were one copy of the data and every operation took effect at a single instant. It is what you need for "read the latest value" and for settling races such as two clients claiming the same username, but it is slow, especially across regions, and many replication setups that look strong do not provide it. The chapter then looks at ID generation: a single counter is linearizable but a single point of failure, and most distributed ID schemes do not order IDs the way events really happened. Lamport clocks and hybrid logical clocks respect causality without being linearizable. That leads to consensus. Compare-and-set, locks and leases, uniqueness constraints, shared logs, atomic commit and fetch-and-add all reduce to it. Raft and Paxos are best understood as single-leader replication with safe automatic failover, and coordination services such as ZooKeeper and etcd package them for applications.

## Key ideas

**Linearizability.** Once any read returns a new value, every later read (by wall-clock order, across all clients) returns that value or a newer one. It is a *recency* guarantee on a single object. It is different from serializability, which is about isolating multi-object transactions. A system can have one, both or neither.

**Where you need it:**
- Leader election and locks: everyone must agree who holds it.
- Uniqueness: two signups for the same email, two bookings for the same seat.
- Cross-channel timing: you write an image to storage and send a message to a resizer. If storage is not linearizable, the resizer may read the old file.

**What breaks it.** Async replication with reads from followers. Multi-leader. Leaderless quorums with sloppy quorums or last-write-wins (even strict `w + r > n` quorums can be non-linearizable without read repair done synchronously). Single-leader with reads from the leader and synchronous replication can be linearizable, if the leader really is the leader, which is a consensus question.

**Cost (CAP, stated properly).** During a network partition, a replica that cannot reach the others must either stop serving (stay consistent) or serve possibly-stale data (stay available). CAP covers only that one fault, so it is a narrow theorem. The everyday cost is latency: linearizable operations need a quorum round trip, and across regions that is tens to hundreds of milliseconds.

**ID generators and ordering.**
- Auto-increment on one node: linearizable and ordered, but not fault-tolerant.
- Snowflake-style IDs (timestamp + worker id + sequence), UUIDv7, ULIDs: scalable, roughly time-sorted, but two IDs from different machines are not guaranteed to match real event order, because clocks skew.
- **Lamport clocks**: each node keeps a counter, sends it with every message, and on receipt sets `counter = max(local, received) + 1`. Ties are broken by node id. This gives a total order consistent with causality, but you cannot tell from it whether two events were concurrent, and it is not linearizable.
- **Hybrid logical clocks (HLC)**: physical time plus a logical counter. They stay close to wall-clock time and still respect causality. CockroachDB and MongoDB (cluster time) use variants.

**Consensus.** Nodes propose values and all agree on one, and the decision cannot be changed. The equivalent problems:

| Problem | What gets decided |
|---|---|
| Linearizable compare-and-set | whether the swap happens |
| Lock / lease | who holds it |
| Uniqueness constraint | which conflicting insert wins |
| Shared log / total order broadcast | the order of appends |
| Atomic commit | commit or abort, the same everywhere |
| Fetch-and-add | the order of increments (solves only 2-node consensus) |

Each is easy with a single leader. The hard part is what happens when the leader dies or gets cut off. Doing it manually means downtime until a human fails over. Doing it automatically without care means split brain.

**Raft/Paxos as automatic failover.** Leaders are elected for a numbered term (epoch). A new leader needs votes from a majority, and every write must be acknowledged by a majority. Any two majorities overlap, so a new leader always learns about committed writes and an old leader cannot commit after a newer term exists. Linearizable reads also need a quorum check (or a lease). The cost is a majority round trip per write, and the cluster stalls if a majority is unreachable. That is why clusters have 3 or 5 nodes.

**Coordination services.** ZooKeeper and etcd offer small, linearizable key-value storage with leases, ephemeral nodes (gone when the session dies), watches and monotonically increasing versions that work as fencing tokens. Use them for leader election, service membership, shard assignment and config. Do not put high-volume data in them.

**When not to use consensus.** If stale reads and merging conflicts are acceptable (shopping carts, likes, presence), leaderless or multi-leader replication with logical clocks gives better availability and latency.

## What changed from the 1st edition

- In the 1st edition this was Chapter 9 and it also held two-phase commit. 2PC has moved to the transactions chapter (Ch 8), so this chapter focuses on linearizability and consensus.
- ID generation is a new framing device: it uses the concrete question "how do I generate ordered unique IDs?" to motivate linearizability, logical clocks and consensus.
- Hybrid logical clocks are covered next to Lamport clocks.
- Consensus is presented through the list of equivalent problems and through the view that Raft and Paxos are single-leader replication with built-in failover. The 1st edition used total order broadcast as its main bridge to consensus.
- etcd sits beside ZooKeeper as a standard coordination service, which matches Kubernetes-era practice.

## How it shows up in real systems

**MongoDB.** Its replica set protocol is Raft-like, with terms and majority commit. `writeConcern: 'majority'` plus `readConcern: 'linearizable'` on the primary gives linearizable single-document reads, at a latency cost. `readConcern: 'majority'` is cheaper and never returns data that can be rolled back, but it may be slightly stale. Causally consistent sessions use cluster time, a hybrid logical clock, so a client reads its own writes even from secondaries.

**Postgres.** A single primary is linearizable for clients that talk to it. Reading from async replicas is not. Automatic failover tools (Patroni) use etcd or Consul for leader election so two primaries never both accept writes.

**Redis.** A single instance is linearizable. Redis Sentinel or Cluster failover is asynchronous, so acknowledged writes can be lost and a lock can exist on two masters. For locks that must be correct, use etcd/ZooKeeper or a database constraint.

**Kafka.** A partition is a shared log, which is consensus territory. Modern Kafka runs KRaft (a Raft implementation) for cluster metadata instead of ZooKeeper. Partition leaders are tracked with leader epochs.

**Uniqueness in a Node service:**

```ts
// Let the database's single leader decide. Do not "check then insert".
await db.collection('users').createIndex({ email: 1 }, { unique: true });

async function signup(email: string) {
  try {
    await db.collection('users').insertOne({ email, createdAt: new Date() });
    return { ok: true };
  } catch (e: any) {
    if (e.code === 11000) return { ok: false, reason: 'email taken' };
    throw e;
  }
}
```

**Payments and rides.** A payment's idempotency key is a uniqueness constraint: exactly one row per key wins. Uber-style dispatch shards by city or geo cell, and each shard has one owner chosen through a coordination service or a consistent-hashing ring with leases, so one authority assigns each driver.

## Interview angles

- **Linearizable vs serializable.** Interviewers like this one. Linearizable is a recency guarantee on single objects. Serializable is isolation for transactions. Strict serializability means both.
- **"Design a distributed lock / leader election."** Strong answer: use etcd or ZooKeeper (lease + session), not hand-rolled Redis. Use fencing tokens. Explain the quorum math (3 nodes tolerate 1 failure, 5 tolerate 2).
- **Global unique IDs.** Compare a DB sequence, Snowflake, UUIDv4 and UUIDv7 on ordering, index locality and coordination. Know that Snowflake order is approximate.
- **Multi-region.** Explain why strongly consistent writes across regions cost a cross-region round trip, and when you would accept per-region leaders with async replication.
- **CAP.** Show you know its narrow scope and that PACELC (latency vs consistency when there is no partition) is the more useful everyday question.

## Questions to check yourself

1. In one sentence, what does linearizability promise?
Answer: The system behaves as if there is one copy of the data and each operation takes effect atomically at some instant between its start and end, so no read returns a value older than one already seen.

2. Why is reading from an async Postgres replica not linearizable?
Answer: The replica may lag, so a client can read an old value after another client has already seen the new one on the primary.

3. What does a Lamport clock give you, and what does it not?
Answer: A total order consistent with causality. It does not tell you whether two events were concurrent and does not give linearizability.

4. Name four problems equivalent to consensus.
Answer: Linearizable compare-and-set, locks and leases, uniqueness constraints, shared logs (total order broadcast) and atomic commit. Any four.

5. Why does Raft need a majority for every write?
Answer: Any two majorities overlap, so any future leader is guaranteed to have seen every committed write. This prevents both lost writes and split brain.

6. Why run 5 etcd nodes rather than 4?
Answer: 4 nodes tolerate 1 failure (majority 3), the same as 3 nodes. 5 tolerate 2 failures.

7. Is a Snowflake ID ordering safe for deciding which of two payments came first?
Answer: No. IDs from different workers depend on their clocks, which can skew. Use a single ordered source, such as a per-account sequence or log offset.

8. When should you choose leaderless replication over consensus?
Answer: When the data tolerates stale reads and can merge conflicts, and availability and low latency matter more than one up-to-date copy. Examples: carts, counters, presence.
