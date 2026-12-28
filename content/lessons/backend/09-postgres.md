---
id: backend-postgres
track: backend
module: Data Stores
order: 9
title: PostgreSQL in Depth
summary: Index types, EXPLAIN ANALYZE, MVCC and vacuum, isolation levels, locks, pgbouncer, partitioning and replication.
---

## Why it matters

Razorpay, Paytm, Flipkart and most fintechs run their money paths on PostgreSQL or MySQL. Coming from MongoDB, the gaps interviewers find are usually MVCC, isolation anomalies, lock behaviour during migrations, and connection limits. Being able to read an `EXPLAIN ANALYZE` plan and say why an index was not used is a strong senior signal.

## Core concepts

**Index types.**
- **B-tree** (default): equality and range, sorting, `LIKE 'abc%'` (with the right collation or `text_pattern_ops`). A multi-column B-tree on `(a, b)` helps `WHERE a = ?` and `WHERE a = ? AND b > ?`, not `WHERE b = ?` alone.
- **GIN**: inverted index for "contains" queries on `jsonb` (`@>`), arrays, and full-text search (`tsvector`). Writes are slower; `fastupdate` batches them.
- **GiST / BRIN**: GiST for geometric and range types (`tstzrange` exclusion constraints). BRIN stores min/max per block range and is tiny, ideal for append-only time columns.
- **Partial index**: `WHERE status = 'pending'` indexes only the rows you query, smaller and faster.
- **Covering index**: `INCLUDE (col)` stores extra columns in the leaf so the planner can do an **index-only scan**, if the visibility map says the pages are all-visible.
- **Expression index**: `ON users (lower(email))` for case-insensitive lookups.

**EXPLAIN ANALYZE.** Shows the plan tree with estimated vs actual rows, time per node, and with `BUFFERS` the shared hits/reads. Read it bottom-up. Red flags: `Seq Scan` on a big table with a selective filter, estimates off by 100x (stale statistics, run `ANALYZE`), `Nested Loop` with a large outer side, `Sort Method: external merge` (raise `work_mem` for that query), and `Rows Removed by Filter` in the millions.

**MVCC.** An `UPDATE` writes a new tuple version and marks the old one dead (`xmax`). Readers see the version valid for their snapshot, so readers never block writers and writers never block readers. The cost: dead tuples accumulate. **VACUUM** reclaims them for reuse and updates the visibility map; **autovacuum** runs it based on thresholds. Long-running transactions (including idle-in-transaction sessions) hold back the oldest snapshot, so vacuum cannot clean anything newer, and tables bloat. Transaction IDs are 32-bit, so vacuum must also "freeze" old rows to prevent **xid wraparound**, which in the worst case forces the database into read-only mode.

**Isolation levels.** Postgres implements three distinct levels:
- **Read Committed** (default): each statement sees a fresh snapshot. Two transactions can both read balance 100 and both write 100 - 30: a lost update unless you use `SELECT ... FOR UPDATE` or an atomic `UPDATE ... SET balance = balance - 30`.
- **Repeatable Read**: one snapshot for the whole transaction (snapshot isolation). Concurrent updates to the same row fail with a serialization error. Write skew is still possible.
- **Serializable** (SSI): detects dangerous read/write dependencies and aborts one transaction. You must retry on SQLSTATE `40001`.

**Locking.** Row locks: `FOR UPDATE`, `FOR NO KEY UPDATE`, `FOR SHARE`, plus `SKIP LOCKED` for job queues and `NOWAIT` to fail fast. Table locks matter for DDL: `ALTER TABLE ... ADD COLUMN` always takes an `ACCESS EXCLUSIVE` lock (brief for a nullable column or a constant default, but a volatile default such as `random()` also rewrites the whole table), and adding a foreign key takes `SHARE ROW EXCLUSIVE` on both tables (use `NOT VALID`, then `VALIDATE CONSTRAINT` separately). It queues behind running queries, and every new query queues behind it, which is how a "quick migration" takes production down. Always set `lock_timeout`. **Deadlocks**: two transactions lock rows in opposite order; Postgres detects it after `deadlock_timeout` and aborts one. Fix by locking in a consistent order.

**Connection pooling.** Each Postgres connection is a process using several MB of memory; a few hundred is a practical ceiling. Forty Node pods with a pool of 20 each is 800 connections. **pgbouncer** in transaction mode multiplexes many client connections onto a few server connections. In transaction mode, session state does not survive between transactions: session-level `SET`, advisory locks held across transactions, `LISTEN`, and (before pgbouncer 1.21) protocol-level prepared statements break.

**Partitioning.** Declarative partitioning by range (time), list, or hash. Benefits: partition pruning, cheap retention (`DROP` or `DETACH` an old partition instead of a giant `DELETE`), smaller indexes per partition. Costs: the partition key must be part of any primary key or unique constraint, and queries without the key scan all partitions.

**Replication.** Streaming replication ships WAL to standbys. Asynchronous by default, so a failover can lose the last few transactions; `synchronous_commit` with `synchronous_standby_names` trades latency for zero loss. Read replicas lag, so read-your-writes needs routing to the primary for that user's recent writes. Logical replication publishes row changes per table, used for upgrades, CDC and selective sync.

## Worked example

Scenario: a payouts table with 50 M rows. The dashboard query "pending payouts for a merchant, newest first" takes 3 s.

```sql
CREATE TABLE payouts (
  id          bigserial PRIMARY KEY,
  merchant_id bigint      NOT NULL,
  status      text        NOT NULL,
  amount      bigint      NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);

EXPLAIN (ANALYZE, BUFFERS)
SELECT id, amount, created_at
FROM payouts
WHERE merchant_id = 42 AND status = 'pending'
ORDER BY created_at DESC
LIMIT 50;
-- Seq Scan on payouts ... Rows Removed by Filter: 49,998,700
```

Only about 1% of rows are pending, so a partial covering index fits:

```sql
SET lock_timeout = '5s';
CREATE INDEX CONCURRENTLY payouts_pending_merchant_idx
  ON payouts (merchant_id, created_at DESC)
  INCLUDE (amount, id)
  WHERE status = 'pending';
-- re-run EXPLAIN: Index Only Scan using payouts_pending_merchant_idx ... actual time=0.05..0.3
```

`CONCURRENTLY` avoids blocking writes during the build. It cannot run inside a transaction block, and if it fails it leaves an `INVALID` index you must drop.

A payout worker that claims jobs safely from many pods:

```sql
WITH next AS (
  SELECT id FROM payouts
  WHERE status = 'pending'
  ORDER BY created_at
  LIMIT 10
  FOR UPDATE SKIP LOCKED
)
UPDATE payouts p SET status = 'processing'
FROM next WHERE p.id = next.id
RETURNING p.id, p.merchant_id, p.amount;
```

Debiting a balance without lost updates, with Serializable retry in Node:

```ts
import {Pool} from 'pg';

const pool = new Pool({max: 10}); // per pod; pgbouncer sits in front

export async function debit(accountId: number, amount: number): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    const c = await pool.connect();
    try {
      await c.query('BEGIN ISOLATION LEVEL SERIALIZABLE');
      const {rows} = await c.query('SELECT balance FROM accounts WHERE id = $1', [accountId]);
      if (rows.length === 0) throw new Error('account not found');
      if (Number(rows[0].balance) < amount) throw new Error('insufficient funds');
      await c.query('UPDATE accounts SET balance = balance - $1 WHERE id = $2', [amount, accountId]);
      await c.query('COMMIT');
      return;
    } catch (e: any) {
      await c.query('ROLLBACK').catch(() => {});
      if (e.code === '40001' && attempt < 5) continue; // serialization failure: retry
      throw e;
    } finally {
      c.release();
    }
  }
}
```

Checking bloat and blockers:

```sql
SELECT relname, n_dead_tup, last_autovacuum
FROM pg_stat_user_tables ORDER BY n_dead_tup DESC LIMIT 5;

SELECT pid, state, now() - xact_start AS age, query
FROM pg_stat_activity
WHERE xact_start IS NOT NULL ORDER BY xact_start LIMIT 5;
```

## Trade-offs

- **More indexes** speed reads but slow every write, use disk, and reduce HOT updates (updates that avoid touching indexes when no indexed column changes).
- **Serializable vs explicit locks.** Serializable is simpler to reason about but needs retry logic and aborts under contention. `FOR UPDATE` is explicit and predictable but you must spot every race yourself.
- **pgbouncer transaction mode** gives huge connection savings but limits session features. Session mode is safe but saves little.
- **Partitioning** helps retention and pruning, and adds planning overhead and constraint limits. Below roughly 100 M rows, a good index is usually enough.
- **Sync replication** gives no data loss on failover, at the cost of write latency and availability if the standby is down.

## Common mistakes

- Creating indexes without `CONCURRENTLY` on a live table.
- Running migrations without `lock_timeout`, causing a lock queue pile-up.
- Leaving transactions open while calling an external API, which holds locks and blocks vacuum.
- Using `OFFSET 100000` for pagination instead of keyset pagination (`WHERE created_at < $last`).
- Expecting an index on `(a, b)` to serve `WHERE b = ?`.
- Wrapping an indexed column in a function (`WHERE date(created_at) = ...`) so the index is unusable.
- Sizing Node pools without counting total connections across all pods.

## Practice

1. Hands-on: run `postgres:16` in Docker, load 5 M rows with `generate_series`, and compare `EXPLAIN (ANALYZE, BUFFERS)` for a full index, a partial index and a covering index.
2. Open two `psql` sessions and reproduce a lost update at Read Committed, then fix it twice: with `FOR UPDATE` and with an atomic `UPDATE`.
3. Reproduce a deadlock with two sessions updating rows 1 and 2 in opposite order. Read the error in the log.
4. Start a transaction and leave it idle. Update a table 100k times in another session, then check `n_dead_tup` before and after committing the idle one and running `VACUUM`.
5. Design monthly range partitioning for a `ledger_entries` table, including the primary key and how you drop data older than 2 years.

## Interview talking points

- "MVCC means readers do not block writers; the cost is dead tuples, so I watch autovacuum and long transactions."
- "Read Committed allows lost updates; I use atomic updates, FOR UPDATE, or Serializable with retries on 40001."
- "I read EXPLAIN ANALYZE for estimate vs actual rows first; a large gap means stale stats or correlated columns."
- "Partial and covering indexes give index-only scans for hot queries like pending jobs."
- "Every migration sets lock_timeout and builds indexes concurrently."
- "Postgres connections are processes, so I put pgbouncer in transaction mode in front of many pods."
- "Replicas are async, so read-your-writes paths go to the primary."
