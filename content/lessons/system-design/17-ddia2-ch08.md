---
id: sd-ddia2-ch08
track: system-design
module: DDIA (2nd ed.)
kind: ddia
order: 17
title: DDIA Ch 8: Transactions
summary: Isolation levels, the race conditions each one allows, three ways to get serializability, and why 2PC across systems is painful.
---

## Chapter in one paragraph

A transaction lets your code act as if crashes, half-finished writes and concurrent clients were not a problem: either everything in the transaction happens, or it aborts and you retry. The chapter is mostly about concurrency control. It names the anomalies that weak isolation allows (dirty reads, read skew, lost updates, write skew, phantoms), maps them to read committed, snapshot isolation and serializable, and compares three ways to build serializability: run transactions one at a time, two-phase locking, and serializable snapshot isolation (SSI). It ends with atomic commit across nodes using two-phase commit (2PC), explains why 2PC across different technologies is fragile, and points to idempotence as the usual way out.

## Key ideas

**ACID, read carefully.** Atomicity means "abortable": a failed transaction leaves no partial writes. Consistency is mostly a property of your application invariants, not the database. Isolation is about concurrent transactions not seeing each other's half-done work. Durability means committed data survives a crash, which in practice means fsync to disk and/or replication to other nodes, and neither is a perfect guarantee.

**Single-object vs multi-object.** Almost every store makes one-record writes atomic. Multi-object transactions matter once you have denormalized data, secondary indexes or foreign keys that must change together. A document model shrinks the need but does not remove it: the moment a counter lives in one document and the items in another, you need both writes to land together.

**The anomalies, as one table to remember:**

| Level | Dirty read | Read skew | Lost update | Write skew | Phantom |
|---|---|---|---|---|---|
| Read committed | prevented | possible | possible | possible | possible |
| Snapshot isolation | prevented | prevented | depends on DB | possible | simple ones prevented |
| Serializable | prevented | prevented | prevented | prevented | prevented |

- **Read skew**: a backup or report sees account A before a transfer and account B after it. Snapshot isolation fixes this by reading from one point in time, built with MVCC (several versions of each row, each tagged with the transaction that wrote it).
- **Lost update**: two clients read a value, modify it in memory, and write it back. One change disappears. Fixes: atomic operations (`UPDATE ... SET n = n + 1`, Mongo `$inc`), explicit locks (`SELECT ... FOR UPDATE`), compare-and-set, or a database that detects it (Postgres repeatable read aborts the second writer).
- **Write skew**: each transaction reads a condition, decides, and writes a *different* row. Classic case: two on-call doctors both see "someone else is on call" and both go off call. No single row was written twice, so row locks do not help.
- **Phantoms**: the condition you checked was "no rows match", and there is no row to lock. Fixes are materializing the conflict (create a lockable row per slot), index-range locks, or serializable isolation.

**Three ways to get serializable:**

1. **Actual serial execution.** One thread runs transactions in order. Works when every transaction is short (stored procedures, no user round trips) and the data fits one core's throughput or shards cleanly. Redis and VoltDB use this idea.
2. **Two-phase locking (2PL).** Readers block writers and writers block readers until commit. Correct for decades, but latency is unpredictable and deadlocks are routine.
3. **SSI.** Optimistic. Transactions run on a snapshot without blocking; at commit, the database checks whether something it read has since changed in a way that breaks serializability, and aborts if so. Good when contention is low; under heavy contention, abort rates climb.

**Distributed atomic commit.** 2PC has a coordinator ask all participants to prepare, then tell them to commit. Once a participant votes yes, it must wait for the coordinator's decision, holding locks, even if the coordinator crashes. Inside one database product (for example a sharded database's internal transactions) this works acceptably. Across products using XA it is brittle: the coordinator is often a library inside your app server, so an app crash leaves rows locked. The practical alternative is idempotent operations plus asynchronous messaging, covered later in the book.

## What changed from the 1st edition

- The chapter number moved from 7 to 8, because the 2nd edition reorganised earlier chapters.
- Two-phase commit and distributed transactions now sit in the transactions chapter. In the 1st edition they lived in the consistency and consensus chapter. This keeps "atomicity across nodes" next to "atomicity on one node".
- Durability is treated as its own topic, including what fsync and replication actually guarantee.
- The closing message points more directly at idempotence as the way to get exactly-once effects without atomic commit across systems, which sets up chapters 12 and 13.
- The chapter stresses that transactions are valuable regardless of data model, which matters if you mainly use MongoDB.

## How it shows up in real systems

**Postgres.** `READ COMMITTED` is the default. `REPEATABLE READ` is snapshot isolation and aborts a transaction that tries to update a row changed by a concurrent committed transaction (error 40001). `SERIALIZABLE` is SSI and also catches write skew. Under both of the stronger levels your code must retry on serialization failure.

**MongoDB.** Single-document writes are atomic. Multi-document transactions (replica sets and sharded clusters) give snapshot reads with `readConcern: 'snapshot'` and durable commits with `writeConcern: { w: 'majority' }`. Write conflicts abort with a `TransientTransactionError` label, and the driver's `withTransaction` helper retries for you. Mongo transactions are snapshot isolation, so write skew is still your problem.

```ts
import { MongoClient } from 'mongodb';

async function bookSeat(client: MongoClient, showId: string, seat: string, userId: string) {
  const session = client.startSession();
  try {
    await session.withTransaction(async () => {
      const db = client.db('cinema');
      // A unique index on (showId, seat) turns the phantom into a real conflict.
      await db.collection('bookings').insertOne({ showId, seat, userId }, { session });
      await db.collection('shows').updateOne(
        { _id: showId, seatsLeft: { $gt: 0 } },
        { $inc: { seatsLeft: -1 } },
        { session },
      );
    }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });
  } finally {
    await session.endSession();
  }
}
```

The unique index is the important line. It is "materializing the conflict": two concurrent bookings for the same seat now collide on a key instead of both passing a "seat is free" check.

**Redis.** `MULTI/EXEC` queues commands and runs them back to back on the single thread, so there is no interleaving, but there is no rollback if a command fails mid-way. `WATCH` adds optimistic compare-and-set. Lua scripts are the Redis version of stored procedures run serially.

**Payments.** A wallet debit is a read-modify-write. Use a conditional atomic update (`UPDATE wallets SET balance = balance - $1 WHERE id = $2 AND balance >= $1`) or `SELECT ... FOR UPDATE`, never "read balance in Node, check, then write". The ledger entry and the balance change go in one transaction. Calls to the bank or card network sit outside the transaction and are made safe with idempotency keys, not 2PC.

**Ride-hailing.** "Assign driver to trip only if the driver is still free" is write skew if you check one table and write another. Make it a single conditional update on the driver row (`status = 'free'` in the `WHERE`), and treat zero rows updated as "lost the race".

## Interview angles

- **"What isolation level does your database use by default, and what can go wrong?"** A strong answer names the level (Postgres read committed, MySQL InnoDB repeatable read, Mongo snapshot inside transactions), names one anomaly it allows, and gives a concrete example from your own system.
- **Double booking / overselling.** Interviewers want you to spot write skew and offer specific fixes: unique constraint, conditional update, `FOR UPDATE` on a materialized row, or serializable with retries. Mention the cost of each.
- **"Why not just use serializable everywhere?"** Talk about abort rates under contention, retry logic, and latency. SSI is cheap when conflicts are rare.
- **Distributed transactions across services.** Say why 2PC is avoided (blocking on coordinator failure, locks held, poor fit across vendors), then describe the outbox pattern plus idempotent consumers, or a saga with compensations.
- **Retries.** A strong candidate notes that retrying an aborted transaction is safe only if side effects outside the database (emails, payment calls) are idempotent or deferred until commit.

## Questions to check yourself

1. Two requests each run `findOne` then `updateOne({ $set: { likes: n + 1 } })`. What anomaly is this and what is the simplest fix?
Answer: A lost update. Use an atomic operator (`$inc`) so the database does the read-modify-write in one step.

2. Why does snapshot isolation not prevent write skew?
Answer: Each transaction reads a consistent snapshot and writes different rows, so no write-write conflict exists. The broken premise lives in rows that were only read.

3. What does MVCC store, and what does it buy you?
Answer: Multiple versions of each row tagged by the writing transaction. Readers see a consistent snapshot without blocking writers, and writers do not block readers.

4. When is literal serial execution a good choice?
Answer: When transactions are short and contain no network round trips to the client, and the throughput fits a single core or the data shards so most transactions touch one shard.

5. How does SSI differ from 2PL?
Answer: 2PL is pessimistic and blocks on conflicting locks. SSI lets transactions run freely and aborts at commit if a read premise was invalidated by a concurrent write.

6. In 2PC, what state is a participant in after voting yes, and why is that risky?
Answer: In doubt. It must hold its locks until the coordinator decides. If the coordinator is down, those rows stay locked.

7. How do you stop two riders being assigned the same driver?
Answer: A conditional atomic update on the driver row (`WHERE id = ? AND status = 'free'`), checking the affected row count, or a unique constraint on active assignment per driver.

8. Why is a Mongo transaction retry loop dangerous if it also calls a payment API?
Answer: The transaction may abort and rerun, calling the payment API twice. External calls need an idempotency key or must happen after commit, for example via an outbox.
