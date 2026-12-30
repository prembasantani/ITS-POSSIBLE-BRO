---
id: sd-consistency
track: system-design
module: Quick revision
order: 5
title: Consistency, CAP and PACELC
summary: What consistency guarantees actually mean, how CAP and PACELC frame the trade-offs, and how to pick per feature.
---

## Why it matters

"Is this strongly or eventually consistent?" comes up in almost every design round. Weak answers recite CAP ("pick two of three"). Strong answers state the guarantee each piece of data needs, explain what happens during a partition and during normal operation, and point to the mechanism (quorum, leader reads, idempotent retries, sagas) that delivers it. For payments and ledgers you need precise language. For feeds and counters you need to show you will not pay for consistency you don't need.

## Core concepts

### Consistency models, strongest to weakest

- **Linearizability (strong consistency)**: every operation appears to take effect at a single instant between its start and end; once a write is acknowledged, every later read sees it. Needed for: uniqueness constraints (usernames), leader election, locks, account balances where overdraft must be impossible.
- **Serializability**: a transaction isolation property. Concurrent transactions produce a result equal to some serial order. Different from linearizability: it's about multi-object transactions, not recency. "Strict serializability" is both (Spanner).
- **Causal consistency**: if A happened before B (a reply after a post), everyone sees A before B. Concurrent writes can be seen in different orders.
- **Session guarantees**: read-your-writes, monotonic reads, monotonic writes, writes-follow-reads. Often enough for user-facing apps and cheap to provide.
- **Eventual consistency**: if writes stop, replicas converge. No guarantee about what you read meanwhile.

Isolation levels (often confused with the above):

| Level | Prevents | Still allows |
|---|---|---|
| Read committed (Postgres default) | Dirty reads | Non-repeatable reads, lost updates, write skew |
| Repeatable read / snapshot isolation | Non-repeatable reads, lost updates (Postgres) | Write skew |
| Serializable (Postgres SSI) | Everything above | Transactions may abort; you must retry |

Write skew example: two on-call doctors both check "at least one other doctor on call" and both go off call. Each transaction is valid alone. Fix: serializable isolation or `SELECT ... FOR UPDATE` on the rows that the check depends on.

### CAP, stated properly

CAP says: during a **network partition**, a system must choose between **consistency** (linearizability) and **availability** (every non-failed node answers). Partitions are not optional in distributed systems, so the real choice is CP or AP *when partitioned*.

- **CP**: the minority side refuses writes (or reads). Examples: ZooKeeper, etcd, Spanner, Mongo with majority writes and reads, a single-leader Postgres where the isolated old leader is fenced.
- **AP**: both sides keep accepting; they reconcile later. Examples: Cassandra/Dynamo at low consistency levels, DNS, shopping carts.

CAP says nothing about latency or about the system when there is no partition, which is most of the time. Hence PACELC.

### PACELC

**If Partition: choose A or C. Else: choose Latency or Consistency.**

Even without failures, strong consistency costs latency: a write must reach a quorum, possibly across zones or regions. Examples:

- DynamoDB default, Cassandra at `ONE`: PA/EL (available under partition, low latency otherwise).
- Spanner, CockroachDB: PC/EC (consistent; pays commit latency, Spanner waits out clock uncertainty with TrueTime).
- Mongo with `w:majority`, `readConcern: majority`: PC/EC-ish; with `w:1` and secondary reads, closer to EL.

Numbers to make it concrete: a majority write across 3 AZs in one region adds about 1-3 ms. Across Mumbai, Singapore and Frankfurt it adds 60-150 ms per write. That is the cost you are trading.

### Quorums

With N replicas, write quorum W and read quorum R: if W + R > N, every read set overlaps every write set, so reads see the latest acknowledged write in the absence of concurrent writes and sloppy quorums. Common choice N=3, W=2, R=2. Setting W=1, R=1 gives the fastest operations and eventual consistency.

Quorum alone doesn't give linearizability for concurrent writes; last-write-wins with wall clocks can silently drop a write. For counters and sets use CRDTs or a single leader per key.

### Consensus

Raft and Paxos give a replicated log that a majority agrees on. They tolerate f failures with 2f+1 nodes (3 nodes survive 1 failure; 5 survive 2). Used for metadata, leader election, config, and as the replication engine in etcd, CockroachDB, Kafka KRaft, Mongo's replica set protocol (Raft-like). You rarely implement it; you should know when you depend on it.

### Distributed transactions across services

- **Two-phase commit**: coordinator asks participants to prepare, then commit. Blocking if the coordinator dies after prepare. Avoid across microservices.
- **Saga**: sequence of local transactions, each with a compensating action (reserve inventory, charge card; on failure refund and release). Gives eventual consistency with explicit, visible intermediate states.
- **Outbox**: write the business row and the event in the same local transaction; a relay publishes the event. Avoids the dual-write problem (DB committed, Kafka publish failed).

## Worked example

Prompt: an e-wallet with balances, P2P transfers, and a transaction history screen. Pick consistency per feature.

| Data / operation | Requirement | Mechanism |
|---|---|---|
| Debit wallet on transfer | No overdraft, no lost update; linearizable per wallet | Single-leader Postgres, one transaction: `UPDATE wallets SET balance = balance - $1 WHERE id = $2 AND balance >= $1` and check row count; ledger rows in the same transaction |
| Transfer between two wallets on different shards | Atomic in outcome, not necessarily in time | Saga: debit A (pending), credit B, mark complete; compensation reverses the debit. Idempotency key on every step |
| Transaction history list | Read-your-writes for the sender; others can lag | Replica reads, but route the user to the primary for 10 s after a write, or serve from the ledger write path |
| Notification "you received Rs 500" | At-least-once, eventual | Outbox to Kafka, consumer sends push, dedupe by transfer ID |
| Rewards points shown on home screen | Eventual, seconds ok | Async consumer, cached |
| Username / phone uniqueness | Linearizable | Unique index on the primary |

The conditional `UPDATE ... WHERE balance >= amount` is the key line. It makes the check and the write atomic, avoiding a read-then-write race without explicit locks. Under read committed it is still safe because the row lock taken by the update serialises concurrent debits on the same row and the condition is re-evaluated.

```ts
import { Pool } from 'pg';

const pool = new Pool();

export async function debit(walletId: string, amountMinor: bigint, txnId: string) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const res = await client.query(
      `UPDATE wallets SET balance_minor = balance_minor - $1
        WHERE id = $2 AND balance_minor >= $1`,
      [amountMinor.toString(), walletId],
    );
    if (res.rowCount !== 1) throw new Error('INSUFFICIENT_FUNDS');
    await client.query(
      `INSERT INTO ledger_entries (txn_id, wallet_id, amount_minor, direction)
       VALUES ($1, $2, $3, 'debit')`,
      [txnId, walletId, amountMinor.toString()],
    );
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}
```

A unique constraint on `(txn_id, wallet_id, direction)` makes retries safe: a replayed debit fails the insert and rolls back the balance change, which the caller treats as "already done".

During a partition: the wallet service is CP. If the primary is unreachable, transfers fail fast with a clear error rather than accepting writes on two sides. History and rewards stay available from replicas and cache (AP).

## Trade-offs

- **Strong consistency** simplifies reasoning and is mandatory for money and uniqueness, but costs latency (quorum round trips) and availability under partition.
- **Eventual consistency** gives low latency and partition tolerance, but you must design for anomalies: duplicates, out-of-order events, stale reads, and conflict resolution.
- **Session guarantees** are a cheap middle ground; most user complaints about "consistency" are read-your-writes violations.
- **Serializable isolation** removes write skew but brings aborts; you need retry logic and contention can collapse throughput on hot rows.
- **Sagas** avoid distributed locks but expose intermediate states ("pending") to users and need careful compensation design.

## Common mistakes

- "CAP: we choose CA." In a distributed system you cannot opt out of partitions.
- Using "consistency" in CAP (linearizability) and ACID (constraints/invariants) interchangeably.
- Read-check-write in application code (`SELECT balance` then `UPDATE`) without a lock or conditional update.
- Last-write-wins with wall-clock timestamps for data where a lost write matters.
- Proposing 2PC across microservices without discussing coordinator failure.
- Making everything strongly consistent "to be safe" and paying cross-region latency on like counts.
- Forgetting that retries plus eventual consistency need idempotency.

## Practice

1. For a ride-hailing app, classify each as strong, session, or eventual: driver location, trip state (requested/accepted/started), fare charged, rating average, surge multiplier. Justify each in one line.
2. **What breaks if** two requests transfer Rs 1,000 from a wallet with Rs 1,500 at the same time, and the code does `SELECT balance`, checks in Node, then `UPDATE balance = newValue`? Show the interleaving.
3. **Estimate.** A globally consistent write needs a majority of 5 regions. The leader is in one region; RTTs from it to the other four are 30, 70, 110 and 220 ms. What is the minimum commit latency? (Majority is 3: the leader plus the two fastest followers, so about 70 ms.)
4. Explain the dual-write problem when an order service writes to Mongo and publishes to Kafka, and how the outbox pattern fixes it.
5. **Out loud, 5 minutes.** Explain CAP and PACELC to an interviewer using one example of a CP choice and one AP choice from a system you have built.

## Interview talking points

- "Different data gets different guarantees: balances are linearizable per wallet, the feed is eventually consistent."
- "CAP only constrains behaviour during a partition. PACELC is more useful day to day: we're paying a few ms of quorum latency for consistency on the payment path."
- "The debit is a conditional update so check and write are atomic; the ledger insert in the same transaction has a unique key so retries are safe."
- "Across services we use a saga with compensations and an outbox, not 2PC."
- "Most user-visible consistency bugs are read-your-writes, so I'd route a user to the primary briefly after they write."
- "Eventual consistency means designing for duplicates and reordering, so consumers are idempotent and events carry versions."
