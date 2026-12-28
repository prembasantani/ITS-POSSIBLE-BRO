---
id: sd-ddia-ch05
track: system-design
module: DDIA
order: 14
title: DDIA Ch 5: Replication
summary: Keeping copies of data on several machines: leader-follower, replication lag anomalies, multi-leader, and leaderless quorums.
---

## Chapter in one paragraph

Replication means keeping a copy of the same data on several machines, for three reasons: to keep working when some machines fail (availability), to serve reads from more machines (read throughput), and to put data near users (latency). Replicating data that never changes is easy; all the difficulty is in handling changes. The chapter covers three approaches. Single-leader replication sends all writes to one node, which streams changes to followers. Multi-leader replication lets several nodes accept writes, typically one per datacenter, and has to resolve conflicts. Leaderless replication (Dynamo style) sends writes and reads to several nodes and uses quorums. Along the way it covers synchronous vs asynchronous replication, failover and its dangers, and the consistency anomalies that appear when replicas lag behind, with the guarantees (read-your-writes, monotonic reads, consistent prefix reads) that fix them.

## Key ideas

**Leader-follower (single-leader).** One replica is the leader; clients send all writes there. The leader writes locally and sends a replication log to followers, which apply changes in the same order. Reads can go to the leader or followers. Used by Postgres, MySQL, MongoDB, Redis, and Kafka partitions.

**Synchronous vs asynchronous.** A synchronous follower must confirm a write before the leader reports success, so it is guaranteed to be up to date, but one slow or dead follower blocks all writes. Fully asynchronous replication is fast and never blocks, but writes confirmed to the client can be lost if the leader dies before followers receive them. The common middle ground is *semi-synchronous*: one follower synchronous, the rest asynchronous.

**Adding a follower.** Take a consistent snapshot of the leader, copy it, then have the follower request all changes since the snapshot's position in the log (Postgres LSN, MySQL binlog coordinates, MongoDB oplog timestamp).

**Failover.** If a follower dies, it reconnects and catches up from its last log position. If the leader dies, you must detect it (usually a timeout), choose a new leader (the most up-to-date replica, via election), and reconfigure clients and the old leader. Things that go wrong:
- With async replication, the new leader may lack writes the old one accepted. Those writes are usually discarded, which is dangerous if other systems already saw them (the GitHub incident where reused auto-increment IDs leaked data between users via Redis).
- *Split brain*: two nodes both believe they are the leader and both accept writes.
- Choosing the timeout: too short causes needless failovers under load spikes; too long means longer outages.

**Replication logs.** *Statement-based* (send the SQL) breaks with non-deterministic functions like `NOW()` or `RAND()`. *WAL shipping* sends low-level storage bytes, which couples replicas to the exact storage engine version. *Logical (row-based) logs* describe row-level changes independently of storage, which allows version differences and lets external systems consume the log (change data capture). *Trigger-based* replication runs custom code for flexibility.

**Replication lag anomalies.** With async followers, a read from a follower may return stale data. This is *eventual consistency*, but "eventually" can be seconds or minutes under load. Three specific guarantees help:
- *Read-your-writes (read-after-write) consistency*: a user always sees their own updates. Techniques: read data the user may have changed from the leader, read from the leader for a short time after a write, or track the user's last write timestamp and only read from replicas that have caught up to it.
- *Monotonic reads*: a user never sees time go backwards (sees a comment, refreshes, and it is gone because the second read hit a staler replica). Fix: route each user to the same replica.
- *Consistent prefix reads*: if writes happen in an order, readers see them in that order, so an answer never appears before its question. This mainly bites partitioned databases where partitions replicate independently.

**Multi-leader replication.** Each datacenter has its own leader; leaders replicate to each other asynchronously. Benefits: local write latency, tolerance of datacenter outages and network problems between sites. Offline-capable clients (a calendar app on a phone) and collaborative editing are multi-leader in effect. The big cost is *write conflicts*. Strategies: avoid conflicts by routing all writes for a record to one leader; *last write wins* (LWW) using timestamps, which silently loses data; merge values; record conflicts and let the application or user resolve them; CRDTs and operational transformation for automatic merging. Topologies (circular, star, all-to-all) have their own failure modes, such as writes arriving out of order in all-to-all.

**Leaderless replication.** The client (or a coordinator) sends each write to all *n* replicas and considers it successful when *w* acknowledge; reads query *r* replicas and take the newest value by version. If **w + r > n**, the set of nodes written and the set read must overlap, so at least one read sees the latest write. Common choice: n=3, w=2, r=2. Stale replicas are fixed by *read repair* (the client writes back the newest value it saw) and *anti-entropy* background processes.

**Quorum limits.** Even with w + r > n, you can read stale values: with sloppy quorums, with concurrent writes resolved by LWW and clock skew, when a write is concurrent with a read, when a write succeeded on fewer than w nodes and was not rolled back, or when a node holding a new value fails and is restored from a stale replica. Quorums give a probability of freshness, not linearizability.

**Sloppy quorums and hinted handoff.** During a network partition, if the "home" nodes for a key are unreachable, a write may be accepted by other reachable nodes and handed back later. This increases write availability but means even w + r > n does not guarantee you read the latest value.

**Concurrent writes and versions.** Two operations are concurrent if neither knows about the other, whatever the wall-clock times. Servers can detect this with version numbers per key; with multiple replicas you need *version vectors*. Concurrent values (siblings) are kept and merged by the application, and deletes need tombstones so they are not undone by a merge.

## How it shows up in real systems

- **MongoDB replica sets** are single-leader: one primary, secondaries tail the *oplog* (a logical, idempotent replication log). Elections use a Raft-like protocol; a primary that cannot reach a majority steps down to avoid split brain.
- **Write concern** controls durability: `w:1` acknowledges after the primary writes (fast, can be rolled back on failover), `w:"majority"` waits for a majority (survives failover). `j:true` waits for the journal.
- **Read concern and read preference**: `readPreference: secondary` gives stale reads. `readConcern: "majority"` returns only data that will not be rolled back. Causally consistent sessions give read-your-writes and monotonic reads across secondaries by tracking operation times, which is the timestamp technique from the chapter.
- **Postgres** streaming replication ships WAL; logical replication and Debezium CDC use logical decoding. `synchronous_commit` and `synchronous_standby_names` give semi-sync behaviour.
- **Redis** replication is asynchronous; Sentinel handles failover, and acknowledged writes can be lost. `WAIT` gives a weak form of synchronous acknowledgement.
- **Kafka** partitions have a leader and followers; `acks=all` with `min.insync.replicas=2` is the equivalent of majority write concern.
- **Cassandra and DynamoDB** are leaderless with tunable consistency (`QUORUM`, `ONE`, `LOCAL_QUORUM`).
- **Payments**: write with majority write concern and read balances from the primary or with majority read concern. **Ride-hailing**: driver location pings can be written with `w:1` or into a leaderless store, since losing one ping is harmless.

## Interview angles

- *"How do you make the database highly available?"* Strong answer: replica set across availability zones, automatic failover, majority writes for critical data, and an explicit statement of what can be lost in failover with async replication.
- *"A user updates their profile, refreshes, and sees the old value. Why, and how do you fix it?"* Replication lag on a follower read; offer read-your-writes techniques (read from leader after write, session tokens, causal consistency).
- *"Design a globally distributed service with writes in several regions."* Discuss multi-leader vs single global leader, conflict resolution, avoiding conflicts by routing each user's writes to a home region, and why LWW loses data.
- *"Explain quorums."* Give w + r > n, an example with n=3, and the edge cases where it still returns stale data. Mention sloppy quorums.
- Expect probing on split brain and fencing, which links to Chapter 8.

## Questions to check yourself

1. What is the main risk of fully asynchronous replication?
Answer: If the leader fails, writes it acknowledged but had not yet sent to followers are lost when a follower is promoted.

2. Why is statement-based replication fragile?
Answer: Statements with non-deterministic functions (`NOW()`, `RAND()`), auto-increment dependencies, or side effects can produce different results on each replica.

3. How can you provide read-your-writes consistency when reading from followers?
Answer: Read the user's own data from the leader, read from the leader for a short window after a write, or track the user's last write position and only read from replicas that have applied it.

4. What anomaly does monotonic reads prevent, and how?
Answer: Seeing newer data and then older data on a later read because the reads hit replicas with different lag. Routing each user to the same replica prevents it.

5. Why is last write wins dangerous?
Answer: It silently discards concurrent writes, and with clock skew it may even discard the write that actually happened later.

6. With n=5, which (w, r) values guarantee overlap?
Answer: Any where w + r > 5, for example w=3, r=3, or w=5, r=1, or w=1, r=5.

7. What is a sloppy quorum?
Answer: When the designated replicas for a key are unreachable, the write is accepted by other nodes and handed back later (hinted handoff). It improves availability but breaks the overlap guarantee.

8. What does MongoDB `w:"majority"` protect against?
Answer: Losing acknowledged writes on failover, since a majority-acknowledged write is on the node that will be elected next.

9. What is split brain and how do replica sets avoid it?
Answer: Two nodes both acting as leader and accepting writes. MongoDB requires a majority to elect a primary, and a primary that loses contact with a majority steps down.
