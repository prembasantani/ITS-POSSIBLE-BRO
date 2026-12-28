---
id: sd-ddia-ch07
track: system-design
module: DDIA
order: 16
title: DDIA Ch 7: Transactions
summary: What ACID really promises, the weak isolation levels and the race conditions they allow, and how 2PL and SSI give serializability.
---

## Chapter in one paragraph

A transaction groups several reads and writes into one logical unit that either fully succeeds (commits) or fully fails (aborts), so the application does not have to reason about partial failures and many kinds of concurrency bugs. The chapter takes apart the ACID acronym, showing that each letter means something narrower than people assume, and spends most of its time on isolation. Real databases mostly run with weak isolation levels (read committed, snapshot isolation) for performance, and these allow specific race conditions: lost updates, write skew and phantoms. The chapter explains each anomaly with examples, then covers the three ways to get full serializability: actually running transactions one at a time, two-phase locking, and serializable snapshot isolation. The practical point is that you need to know which anomalies your database's isolation level permits and guard against them explicitly.

## Key ideas

**ACID, precisely.**
- *Atomicity*: abortability. If a transaction fails midway, all its writes are discarded, so it is safe to retry. It is not about concurrency.
- *Consistency*: the application's invariants (debits equal credits) hold. This is really a property of the application; the database only helps through constraints.
- *Isolation*: concurrently running transactions do not interfere; the ideal is serializability, meaning the result is as if they ran one after another.
- *Durability*: committed data is not lost, through WAL and fsync on one node or replication across nodes. No durability is absolute (correlated failures, corrupted disks).

**Single-object vs multi-object.** Nearly all storage engines make writes to a single object atomic (via a log) and isolated (via a lock on the object), and many offer compare-and-set or atomic increments. These are useful but are not transactions in the full sense. Multi-object transactions are needed for foreign keys, denormalised data that must stay in sync, and secondary indexes.

**Retrying aborted transactions** is the point of abort, but it has traps: the commit may have succeeded and only the acknowledgement was lost (so retries need idempotency), retrying under overload makes it worse (use backoff and limits), and side effects outside the database (sending an email, charging a card) happen again.

**Read committed.** No *dirty reads* (you only see committed data) and no *dirty writes* (you only overwrite committed data). Implemented with row-level write locks, and by remembering the old committed value to serve reads while a write is in progress. It still allows *read skew*: a transaction reading two accounts at different moments can see a total that never existed (one account before a transfer, the other after).

**Snapshot isolation (repeatable read).** Each transaction reads from a consistent snapshot of the database as of when it started. Implemented by *MVCC*: the database keeps several committed versions of each row, tagged with the creating and deleting transaction IDs, and visibility rules decide which version a transaction sees. Readers never block writers and writers never block readers. Essential for backups and long analytic queries. Naming is a mess: Oracle calls it "serializable", Postgres and MySQL call it "repeatable read", and the SQL standard's definitions are ambiguous.

**Lost updates.** Two transactions read a value, modify it, and write it back (read-modify-write); one update overwrites the other. Fixes:
- atomic operations (`UPDATE ... SET count = count + 1`, MongoDB `$inc`);
- explicit locking (`SELECT ... FOR UPDATE`);
- automatic detection (Postgres repeatable read aborts the second transaction; MySQL InnoDB repeatable read does not);
- compare-and-set (`UPDATE ... WHERE value = old_value`, or a version field);
- in replicated systems with multi-leader or leaderless setups, locks and CAS do not apply, so you keep concurrent siblings and merge, or use commutative operations.

**Write skew.** Two transactions read the same data, each makes a decision based on it, and each writes a *different* object, so neither overwrites the other but together they break an invariant. The classic example: two on-call doctors each check that at least one other doctor is on call, and both go off call at once. Other examples: double-booking a meeting room, two users claiming the same username, spending more than a balance across two concurrent withdrawals. Snapshot isolation does not prevent it. Fixes: serializable isolation, or explicitly locking the rows the decision depends on (`FOR UPDATE`), or a unique constraint where applicable.

**Phantoms.** The write-skew pattern is: query for rows matching a condition, decide, then insert or update. If the check is for the *absence* of rows ("no booking overlaps this slot"), there is nothing to lock. A write in one transaction changing the result of a search in another is a phantom. A workaround is *materialising conflicts*: create rows for every room-and-time-slot so there is something to lock, which is ugly but sometimes necessary.

**Serializability, three ways.**
1. *Actual serial execution*: run transactions one at a time on a single thread (VoltDB, Redis, Datomic). Works when data fits in memory, transactions are short and submitted as stored procedures (no back-and-forth with the client), and write throughput fits one CPU core or partitions cleanly.
2. *Two-phase locking (2PL)*: readers take shared locks, writers take exclusive locks, and all locks are held until the transaction ends. Writers block readers and readers block writers. Phantoms are prevented with predicate locks or the cheaper *index-range (next-key) locks*. Downsides: much lower throughput, unpredictable latency, and deadlocks that the database must detect and resolve by aborting a transaction.
3. *Serializable snapshot isolation (SSI)*: optimistic. Transactions run on snapshots without blocking; the database tracks when a transaction read data that another transaction then changed (stale MVCC reads, or writes affecting prior reads) and aborts one of them at commit. Good performance when contention is low; high contention causes many aborts. Used in Postgres `SERIALIZABLE` and FoundationDB.

## How it shows up in real systems

- **MongoDB**: single-document writes are atomic, which is why embedding related data reduces the need for transactions. Multi-document transactions (since 4.0 on replica sets, 4.2 sharded) use snapshot isolation; for durable, consistent results use `readConcern: "snapshot"` with `writeConcern: "majority"`. Two transactions writing the same document cause a write conflict and one aborts with a `TransientTransactionError` label, which the driver's `withTransaction` helper retries. Write skew is still possible, so for invariants across documents, write to a shared guard document (a counter or lock document) to force a conflict.
- **MongoDB atomic operators** (`$inc`, `findOneAndUpdate` with a version condition) prevent lost updates without a transaction.
- **Postgres**: default is read committed. `REPEATABLE READ` is snapshot isolation with lost-update detection; `SERIALIZABLE` is SSI. Exclusion constraints (`EXCLUDE USING gist`) prevent overlapping bookings without phantoms.
- **Redis**: single-threaded command execution is actual serial execution. Lua scripts and `MULTI/EXEC` give atomic multi-key operations; `WATCH` gives optimistic compare-and-set.
- **Payments**: transfers update two account balances and append ledger entries in one transaction. Balance checks before debits are a classic write-skew risk, so use a conditional update (`UPDATE accounts SET balance = balance - 100 WHERE id = ? AND balance >= 100`) or row locks. Idempotency keys handle retries after a lost commit acknowledgement.
- **Ride-hailing**: assigning a driver to a trip must not double-assign. Use a conditional update on the driver record (`status: available` to `status: assigned`), which is compare-and-set, or a Redis lock with fencing.

## Interview angles

- *"Two requests try to book the last seat at the same time. How do you prevent overselling?"* A strong answer identifies the race (lost update or write skew), then offers a conditional atomic update, a unique constraint, `SELECT FOR UPDATE`, or serializable isolation, and discusses the cost of each under contention.
- *"What isolation level does your database use by default, and what can go wrong?"* Know that Postgres defaults to read committed, MySQL InnoDB to repeatable read, and MongoDB transactions to snapshot. Name the anomalies each permits.
- *"Explain optimistic vs pessimistic concurrency control."* 2PL vs SSI or version-field CAS; optimistic wins when conflicts are rare, pessimistic when they are frequent.
- *"How do you implement a money transfer?"* Single database transaction, conditional debit, double-entry ledger rows, idempotency key, and retry logic for aborted transactions.
- *"Why not just use transactions everywhere?"* Throughput, latency, lock contention, and the difficulty of transactions across partitions and services (leading into Chapter 9 and sagas).

## Questions to check yourself

1. What does atomicity mean in ACID, and what does it not mean?
Answer: All writes in a transaction are applied or none are; on failure everything is rolled back. It does not describe concurrent access, which is isolation.

2. What is read skew, and which isolation level prevents it?
Answer: Seeing different parts of the database at different points in time, so the data looks inconsistent (for example a transfer half-applied). Snapshot isolation prevents it.

3. Give three ways to prevent a lost update on a counter.
Answer: An atomic increment (`$inc`, `SET x = x + 1`), an explicit row lock before reading, or a compare-and-set with a version field. Automatic lost-update detection in some databases is a fourth.

4. Why does snapshot isolation not prevent write skew?
Answer: The two transactions write different rows, so there is no write-write conflict to detect. Each made its decision on a snapshot that the other then changed.

5. What is a phantom?
Answer: When a write in one transaction changes the result of a search query in another, typically by inserting a row that matches the condition being checked. There was no existing row to lock.

6. How does 2PL prevent phantoms?
Answer: Through predicate locks or index-range locks that cover the search condition, so another transaction cannot insert a matching row until the lock is released.

7. Why does SSI perform better than 2PL at low contention?
Answer: It does not block; transactions run on snapshots and are only aborted at commit if a real conflict was detected, so most transactions proceed without waiting.

8. When is actual serial execution practical?
Answer: When data fits in memory, transactions are short and run as stored procedures without network round-trips to the client, and throughput fits one core per partition.

9. A MongoDB transaction fails with TransientTransactionError. What should the app do?
Answer: Retry the whole transaction, ideally with the driver's `withTransaction` helper, which handles transient errors and unknown commit results.

10. Why must retries of a transaction be idempotent?
Answer: The original may have committed and only the acknowledgement was lost. Without an idempotency check, the retry applies the effect twice.
