---
id: sd-ddia2-ch06
track: system-design
module: DDIA (2nd ed.)
kind: ddia
order: 15
title: DDIA Ch 6: Replication
summary: Single-leader, multi-leader and leaderless replication, sync vs async, failover risks, replication lag guarantees, and conflict resolution with version vectors and CRDTs.
---

## Chapter in one paragraph

Replication means storing identical copies of data on more than one node, for four reasons: staying available when nodes, zones or regions fail; working while disconnected; cutting latency by placing data near users; and scaling reads. The idea is simple but the details are hard because nodes go down and networks drop. The chapter covers three designs. Single-leader sends all writes through one node and streams changes to followers; it is easy to reason about but follower reads may be stale. Multi-leader lets several nodes accept writes and exchange changes. Leaderless sends writes and reads to several nodes and uses quorums to find fresh data. The last two tolerate faults and latency better but must resolve conflicts. It also explains how asynchronous replication can lose committed writes on failover, which guarantees help users under lag, and how version vectors and CRDTs make replicas converge.

## Key ideas

**Single-leader replication.** Clients write to the leader; it records changes in a replication log and followers apply them in the same order. Reads can go to any replica.

**Synchronous vs asynchronous.** A synchronous follower must confirm a write before the client gets success, so the write survives leader loss, but one slow follower stalls all writes. Asynchronous replication is fast, but if the leader dies, writes not yet copied are lost. A common middle ground waits for one follower (semi-synchronous) or a majority.

**Adding followers** uses a consistent snapshot plus the log position it corresponds to, then catches up from there.

**Failover** is where things go wrong. Detecting a dead leader relies on timeouts (too short: needless failovers; too long: long outages). The new leader may lack the latest writes, which are then discarded, which is dangerous if other systems (Redis, external APIs) already saw them. Two nodes may both believe they are leader (split brain); fencing stops the old one. Many teams prefer a well-tested automated failover backed by a consensus system, or a manual process.

**Replication log formats.** Statement-based (replay SQL; breaks on `NOW()` or random values), write-ahead log shipping (exact bytes; ties replicas to the same engine version), and logical/row-based logs (row-level changes; version independent and usable for change data capture).

**Replication lag problems and guarantees.**
- *Read-after-write (read-your-writes):* a user always sees their own updates. Techniques: read your own data from the leader, or for a short period after writing, or track the write's log position and only read from replicas that have caught up.
- *Monotonic reads:* a user never sees data go backwards in time. Technique: pin a user's reads to one replica.
- *Consistent prefix reads:* causally related writes appear in order (a question before its answer). Matters most when data is sharded.
If the application cannot tolerate lag, do not pretend replication is synchronous; use stronger guarantees or transactions.

**Multi-leader replication.** Useful across regions (each region writes locally), for offline clients (each device is a leader, as in sync engines and local-first apps), and for real-time collaborative editing. The cost is write conflicts: two leaders change the same record concurrently.

**Conflict handling.** Avoid conflicts by routing each record's writes to one home leader. Otherwise resolve: last-write-wins (simple, but silently loses data and depends on clocks), manual resolution (keep both versions and ask the user or app), or automatic merging with CRDTs (data types such as counters, sets and text sequences that merge deterministically) or operational transformation (used by Google Docs).

**Leaderless replication** (Dynamo-style: Cassandra, Riak, ScyllaDB). The client writes to all n replicas and waits for w acknowledgements, and reads from r replicas. If w + r > n, the read and write sets overlap, so at least one read reply should be current. Stale replicas are fixed by read repair or a background anti-entropy process. Quorums are not perfect: concurrent writes, failed partial writes and clock-based ordering can still produce anomalies. Leaderless systems handle slow or failed nodes without failover, which helps tail latency.

**Detecting concurrency.** Two writes are concurrent when neither knew about the other; it is about causality, not wall-clock time. Version vectors (one counter per replica) let the system tell "overwrites" from "concurrent", keep concurrent values as siblings, and merge them.

## What changed from the 1st edition

The 1st edition's Chapter 5 covered the same three approaches. The 2nd edition adds disconnected operation as a goal, gives much more space to sync engines, local-first software and CRDTs, clarifies the consistency guarantees under lag, and tightens the leaderless section around quorum limitations. It also discusses replication in cloud settings, such as databases that replicate at the storage layer.

## How it shows up in real systems

- **MongoDB replica sets** are single-leader: one primary, secondaries apply the oplog (a logical log). Elections use a Raft-like protocol. `writeConcern: {w: "majority"}` means a write is acknowledged only after most members have it, so it survives failover; `w: 1` writes can be rolled back after a primary change. `readConcern: "majority"` returns only majority-committed data. `readPreference: secondary` gives stale reads. Causally consistent sessions provide read-your-writes and monotonic reads across secondaries.
- **Postgres** streams WAL to physical replicas; `synchronous_commit` and `synchronous_standby_names` choose sync behaviour. Logical replication and Debezium use the logical decoding stream for CDC. Patroni handles failover using etcd.
- **Redis** replication is asynchronous; Sentinel or Redis Cluster promotes a replica on failure and recent writes can be lost. `WAIT` reduces but does not remove the risk.
- **Kafka** replicates each partition from a leader to followers. `acks=all` plus `min.insync.replicas=2` means a write is on at least two brokers; disabling unclean leader election avoids promoting a replica that is behind.
- **Cloud:** Aurora replicates storage six ways across three zones; managed DBs offer cross-region read replicas with seconds of lag. DynamoDB global tables are multi-leader with last-write-wins.
- **Payments:** ledger writes must use synchronous or majority replication; losing a captured payment on failover is unacceptable. Read replicas serve dashboards, never balance checks before a debit.
- **Ride-hailing:** the driver app is effectively an offline-capable leader for trip state, syncing when the network returns. A rider who just updated pickup must see it (read-after-write).

## Interview angles

- **"What happens when the primary dies?"** Walk through detection, election, lost async writes, split brain and fencing, client reconnection, and which write concern prevents data loss.
- **"A user updates their profile and the page shows the old value."** Name it read-after-write consistency and offer fixes: route that user's reads to the primary for a short window, or use causal sessions or log position tracking.
- **Multi-region writes.** Interviewers want conflict handling: home-region routing, LWW risk, CRDTs for counters or carts, and why money balances should not be multi-leader.
- **Quorums.** Explain n, w, r, the overlap condition, and why w + r > n is still not linearizable.
- **Trade-off framing.** Strong answers connect the choice to the business: a ledger needs durability over latency; a like counter can be eventually consistent.

## Questions to check yourself

1. Why can asynchronous replication lose acknowledged writes?
Answer: The leader confirms before followers have the write; if it fails, the promoted follower lacks those writes.

2. What does MongoDB `w: "majority"` protect against?
Answer: Losing an acknowledged write in a failover, because a majority already holds it and any newly elected primary will have it.

3. What is split brain and how is it prevented?
Answer: Two nodes both acting as leader and accepting writes. Prevent it with majority-based elections and fencing tokens or by shutting down the old leader.

4. How do you give read-after-write consistency with read replicas?
Answer: Read the user's own data from the leader, or for a short time after their write, or wait until the replica has reached the write's log position.

5. What anomaly does monotonic reads prevent?
Answer: Seeing newer data and then older data on a later read because the second read hit a more lagged replica.

6. Why is last-write-wins risky?
Answer: It silently discards concurrent writes and depends on clocks that can be skewed.

7. With n = 3, which w and r give overlapping quorums?
Answer: Any with w + r > 3, for example w = 2 and r = 2.

8. What does a version vector tell you that a timestamp cannot?
Answer: Whether one write causally followed another or the two were concurrent.

9. Give one use case where CRDTs fit well and one where they do not.
Answer: Good: collaborative editing, counters, shopping carts. Poor: account balances that must never go below zero, which need a single point of agreement.
