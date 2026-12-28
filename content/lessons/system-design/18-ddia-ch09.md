---
id: sd-ddia-ch09
track: system-design
module: DDIA
order: 18
title: DDIA Ch 9: Consistency and Consensus
summary: Linearizability, causal ordering, total order broadcast, two-phase commit, and how consensus lets nodes agree despite faults.
---

## Chapter in one paragraph

Given everything that can go wrong (Chapter 8), the best way to build fault-tolerant systems is to find general abstractions with useful guarantees and build on them, the way transactions hide crashes and concurrency. This chapter covers the strongest such abstractions. Linearizability makes a replicated system behave as if there were one copy of the data, which is what you need for leader election, locks and uniqueness constraints, but it costs availability during network partitions and adds latency. Ordering and causality are a weaker but cheaper guarantee, and Lamport timestamps give a total order consistent with causality, though not enough to decide things like unique usernames on the spot. Total order broadcast (all nodes deliver the same messages in the same order) turns out to be equivalent to consensus. Two-phase commit gives atomic commit across nodes but blocks when the coordinator fails. Fault-tolerant consensus algorithms (Raft, Paxos, Zab) solve this with majority quorums, and in practice most systems use them through a coordination service like ZooKeeper or etcd.

## Key ideas

**Eventual consistency is weak.** It only promises replicas converge at some unspecified time. Stronger models are easier to program against but cost performance and availability.

**Linearizability.** Also called atomic or strong consistency. Once a write completes, every later read (by anyone) returns that value or a newer one; and once any read has seen a new value, no later read can see the old one. Operations appear to happen at one instant between their start and end. It is a *recency* guarantee on single objects, different from serializability (an isolation property of multi-object transactions). Doing both is "strict serializability".

**Where linearizability is needed.**
- Leader election and locks: all nodes must agree who holds the lock.
- Uniqueness constraints: two users cannot claim the same username; an account balance never goes negative; a seat is not sold twice.
- Cross-channel timing: a web server writes an image to storage and sends a message to a resizer via a queue; if the storage is not linearizable, the resizer may fetch an old or missing image.

**Which replication methods are linearizable?** Single-leader can be (reads from the leader, assuming you know who the leader really is). Consensus algorithms are. Multi-leader is not. Leaderless with quorums usually is not, especially with LWW, sloppy quorums, or clock-based conflict resolution; it can be made linearizable only with synchronous read repair, at a performance cost.

**CAP, properly stated.** When the network is partitioned, you choose between linearizability (some nodes must refuse requests) and availability (nodes answer but may be stale). Partitions are not optional, so it is really "consistent or available when partitioned". CAP is narrow (one consistency model, one kind of fault) and mostly of historical interest; the bigger everyday cost of linearizability is latency, since response time is proportional to network delay uncertainty. PACELC captures this: even without partitions you trade latency against consistency.

**Causality.** Causal order is a partial order: if A happened before B (B could have known about A), everyone must see A before B; concurrent events have no required order. *Causal consistency* is the strongest model that does not slow down because of network delays and stays available during partitions. Linearizability implies causality but is stronger than needed in many cases.

**Lamport timestamps.** Each node has a counter; each timestamp is `(counter, nodeId)`. Every node tracks the maximum counter it has seen in any message and moves its own counter past it. This gives a total order consistent with causality. The limitation is that the order is only known after the fact: when a node receives a username claim, it cannot know whether another node is about to issue a lower timestamp for the same name. You need to know when the order is final, which leads to total order broadcast.

**Total order broadcast.** A protocol for delivering messages to all nodes with two guarantees: *reliable delivery* (if one node gets a message, all do) and *totally ordered delivery* (all nodes see messages in the same order). The order is fixed when the message is delivered. Uses: database replication (state machine replication), serializable transactions as stored procedures, a lock service handing out fencing tokens (the log position is the token). You can build linearizable writes on it: append "I claim username X", and when you read the log back, the first claim wins. Linearizable reads need a sync step (read your position in the log, or read via the log). Total order broadcast and linearizable compare-and-set are equivalent to consensus.

**Two-phase commit (2PC).** An atomic commit protocol across nodes. The coordinator sends *prepare* to all participants; each participant makes sure it can commit under all circumstances (writes data to disk, checks constraints) and votes yes or no. If all vote yes, the coordinator writes its decision to its own log (the commit point) and sends *commit*; otherwise *abort*. A participant that voted yes has given up the right to abort and must wait for the decision. If the coordinator crashes after prepare, participants are *in doubt* and stuck holding locks until it recovers. That blocking makes 2PC a liability: an in-doubt transaction holds row locks that can stall the rest of the application, and orphaned transactions sometimes need manual resolution. XA is the standard for 2PC across heterogeneous systems (a database and a message broker), and is known for poor performance and operational pain.

**Consensus.** Several nodes agree on a value, with properties: *uniform agreement* (no two nodes decide differently), *integrity* (no node decides twice), *validity* (the decided value was proposed by some node), and *termination* (every non-crashed node eventually decides). The FLP result shows that consensus is impossible in a fully asynchronous model if a node can crash, but with timeouts (partial synchrony) it is solvable. Raft, Multi-Paxos, Zab and Viewstamped Replication decide a sequence of values, which is total order broadcast. They use *epoch* (term) numbers: a leader is unique within an epoch, and any decision needs a quorum (majority) vote, so two majorities always overlap and a newer leader always learns about decisions made in earlier epochs. They need a strict majority to make progress, and frequent leader elections under bad networks hurt performance.

**Coordination services.** ZooKeeper and etcd are small, in-memory, consensus-backed stores offering linearizable atomic operations, total ordering (zxid as fencing token), failure detection through sessions and ephemeral nodes, and change notifications (watches). They are used for leader election, partition assignment, service discovery and configuration, typically for slowly changing metadata, not for application data.

## How it shows up in real systems

- **MongoDB** replica set elections use a Raft-based protocol with terms. `readConcern: "linearizable"` on the primary gives linearizable single-document reads by confirming the primary is still primary with a majority; `"majority"` read concern plus `w:"majority"` writes give causally consistent sessions. Distributed transactions across shards use a two-phase commit coordinated by a shard, with the coordinator's state replicated through its replica set so a coordinator failure does not block forever.
- **etcd** (Kubernetes) and **ZooKeeper** (older Kafka, HBase, Hadoop) are the standard coordination services. Kafka now uses KRaft, its own Raft implementation, for metadata.
- **Kafka** partitions are a total order log per partition, which is why event sourcing and state machine replication are built on it. Ordering is only per partition, not across the topic.
- **Postgres**: `PREPARE TRANSACTION` is 2PC; leaving prepared transactions around is a known operational hazard because they hold locks.
- **Payments**: microservices avoid 2PC across services and use *sagas* (a sequence of local transactions with compensating actions) plus the transactional outbox pattern, accepting that intermediate states are visible. Uniqueness of a payment per idempotency key relies on a unique index in one linearizable store.
- **Ride-hailing**: assigning a driver uses a linearizable compare-and-set on the driver's state in one store, rather than consensus across services. Global ordering of all location updates is unnecessary; causal or per-driver ordering is enough.

## Interview angles

- *"Explain CAP. Is MongoDB CP or AP?"* A strong answer restates CAP as "during a partition, refuse or serve stale", notes that MongoDB with majority writes and primary reads behaves as CP (the minority side has no primary), but secondary reads with `w:1` are closer to AP. Then mention PACELC and latency.
- *"How do you guarantee unique usernames in a distributed system?"* Needs linearizability: a unique index in one leader-based store, or a consensus-backed store. Explain why eventually consistent replicas cannot do it safely.
- *"How would you do a transaction across two services?"* Explain 2PC and its blocking problem, then propose sagas with compensations, the outbox pattern, and idempotent consumers. Mention when a single database transaction is better (keep the invariant in one service).
- *"How does leader election work?"* Terms or epochs, majority votes, heartbeats, and fencing the old leader.
- *"Why do you need an odd number of nodes?"* A majority of 3 is 2 and of 4 is 3, so 4 nodes tolerate the same single failure as 3 while costing more.

## Questions to check yourself

1. How is linearizability different from serializability?
Answer: Linearizability is a recency guarantee for single objects: reads see the latest completed write. Serializability is an isolation guarantee for transactions over multiple objects: the outcome matches some serial order, which need not be real-time order.

2. Give two problems that require linearizability.
Answer: Leader election or distributed locks, and uniqueness constraints like unique usernames or not overselling the last seat.

3. Why are leaderless quorum systems usually not linearizable?
Answer: With variable network delays, a read quorum can see the new value on one replica while a later read quorum sees only old values. LWW and sloppy quorums make it worse.

4. What does CAP actually force you to choose, and when?
Answer: Only during a network partition: either refuse some requests to stay linearizable, or answer them and risk stale or conflicting data.

5. What is the limitation of Lamport timestamps for unique usernames?
Answer: They give a total order only after collecting all operations. A node cannot know at decision time whether some other node has a conflicting claim with a lower timestamp.

6. What two properties does total order broadcast guarantee?
Answer: Reliable delivery (a message delivered to one node is delivered to all) and the same delivery order on every node.

7. Why does 2PC block?
Answer: After voting yes, a participant cannot decide alone. If the coordinator crashes before sending the decision, the participant waits, holding locks, until the coordinator recovers.

8. How do consensus algorithms avoid two leaders making conflicting decisions?
Answer: Each leader has an epoch number, and every decision needs a majority vote. Any two majorities overlap, so a node in the overlap will reject proposals from an older epoch.

9. Why are coordination services not used to store application data?
Answer: Every write goes through consensus with a majority, so they have limited throughput and keep data in memory. They are meant for small, slowly changing metadata like leaders, locks and configuration.

10. What do microservices usually use instead of 2PC?
Answer: Sagas, a sequence of local transactions with compensating actions, combined with the outbox pattern and idempotent message handlers.
