---
id: sd-databases
track: system-design
module: Quick revision
order: 4
title: Databases, Indexing, Replication and Sharding
summary: Choosing SQL vs NoSQL, designing indexes, and scaling reads and writes with replicas and shards.
---

## Why it matters

The data layer is where most deep dives end up. Interviewers want to see that you pick a store for a reason (access pattern, consistency, scale), that you can design an index for a query, and that you know what replication and sharding cost. Saying "Mongo because it scales" is a red flag. Saying "Postgres, because we need multi-row transactions for ledger entries; at 3k writes/s one primary is fine, and we'd shard by merchant_id later" is what they want.

## Core concepts

### SQL vs NoSQL, by access pattern

| Need | Good fit |
|---|---|
| Multi-row/multi-table transactions, joins, constraints (payments, orders, inventory) | Postgres, MySQL |
| Flexible documents, per-entity reads, moderate transactions (profiles, onboarding forms, catalog) | MongoDB |
| Huge write volume, known query by partition key, tunable consistency (events, messages, IoT) | Cassandra, ScyllaDB, DynamoDB |
| Key-value, sub-ms, data fits in RAM | Redis |
| Full-text and faceted search | Elasticsearch/OpenSearch (as a secondary index, not the source of truth) |
| Analytics over billions of rows | ClickHouse, BigQuery, Redshift (columnar) |
| Globally distributed SQL with strong consistency | Spanner, CockroachDB |

MongoDB has had multi-document ACID transactions since 4.0, so "NoSQL means no transactions" is outdated. The real differences are schema enforcement, join support, and how sharding is built in.

### Indexing

B-tree indexes (Postgres, Mongo, MySQL InnoDB) give O(log n) lookups and ordered range scans.

- **Composite index order matters.** Index `(merchant_id, created_at)` serves `WHERE merchant_id = ? ORDER BY created_at DESC LIMIT 50` with no sort. It does not help `WHERE created_at > ?` alone. Rule of thumb (Mongo calls it ESR): Equality fields first, then Sort fields, then Range fields.
- **Covering index**: the index contains every column the query needs, so the DB never reads the table row (Postgres `INCLUDE`, Mongo covered queries).
- **Selectivity**: an index on `status` with 3 values is often useless alone; combine it with a selective field or use a partial index (`WHERE status = 'pending'`).
- **Cost**: each index slows writes and uses RAM. Five indexes means roughly five extra B-tree updates per insert.
- **LSM trees** (Cassandra, RocksDB): writes append to a memtable and flush to sorted files; fast writes, reads may check several files (Bloom filters help), background compaction costs I/O.

Use `EXPLAIN ANALYZE` (Postgres) or `.explain('executionStats')` (Mongo). Look for sequential scans / COLLSCAN, rows examined vs returned, and in-memory sorts.

### Replication

- **Leader-follower**: writes go to the leader, replicate to followers. Reads can go to followers for scale.
  - Synchronous: commit waits for a follower. No data loss on failover; higher write latency.
  - Asynchronous: commit returns immediately. Replica lag (usually ms, can be seconds under load). Failover can lose the last few writes.
  - Semi-sync / quorum: wait for 1 of N (Postgres `synchronous_standby_names = ANY 1 (...)`, Mongo `writeConcern: majority`).
- **Multi-leader**: writes in multiple regions; needs conflict resolution. Rarely the right interview answer unless the prompt is multi-region writes.
- **Leaderless** (Dynamo, Cassandra): write to W replicas, read from R; if W + R > N, reads see the latest acknowledged write (quorum, with caveats around sloppy quorums and concurrent writes).

Replica lag problems to name:

- **Read-your-writes**: a user updates their profile and the next read hits a lagging replica. Fix: read from the leader for that user for a few seconds after a write, or track the write's LSN/optime and only read replicas that have caught up.
- **Monotonic reads**: a user sees new data, then old data from another replica. Fix: pin the user to one replica.

### Partitioning (sharding)

Shard when one leader can't handle the write throughput or the dataset exceeds what one machine stores well (a few TB is fine on a single modern node).

- **Hash partitioning**: `hash(key) mod N` or consistent hashing / fixed virtual buckets. Even distribution; range queries across keys hit all shards.
- **Range partitioning**: by key ranges (e.g. `user_id` ranges, time). Efficient range scans; risk of hot shards (all of today's writes go to one shard if the key is a timestamp).
- **Directory-based**: a lookup service maps key to shard. Flexible rebalancing; an extra component.

Choosing the shard key is the most important decision:

- High cardinality and even load.
- Queries include it, so they hit one shard. For a payments system, `merchant_id` keeps a merchant's dashboards on one shard; a huge merchant becomes a hot shard, so you may need `(merchant_id, bucket)` for the largest ones.
- Cross-shard transactions are expensive (2PC or sagas). Shard so the transactional boundary stays within a shard.

Rebalancing: use many more logical partitions than nodes (e.g. 1,024 buckets on 8 nodes) so you move whole buckets rather than rehashing every key. This is what Cassandra vnodes, Kafka partitions and Mongo chunks do.

Secondary indexes on sharded data are either **local** (each shard indexes its own data; query by the indexed field scatters to all shards) or **global** (index partitioned by the indexed field; writes update a remote index, often asynchronously).

## Worked example

Prompt: a transactions table for a fintech platform. 20 M transactions/day, merchants query "my last 50 transactions" and "transactions between dates, filter by status". Finance runs daily reconciliation reports.

**Volume.** 20 M/day = 230 writes/s average, about 1,000/s peak. 1 KB/row: 20 GB/day, 7 TB/year. Writes fit one Postgres primary. Storage grows past comfortable single-node size in about a year.

**Schema and index.**

```sql
CREATE TABLE transactions (
  id           uuid PRIMARY KEY,
  merchant_id  bigint NOT NULL,
  created_at   timestamptz NOT NULL,
  status       text NOT NULL,
  amount_minor bigint NOT NULL,   -- integers in paise, never floats
  currency     char(3) NOT NULL
) PARTITION BY RANGE (created_at);

CREATE INDEX ON transactions (merchant_id, created_at DESC) INCLUDE (status, amount_minor);
```

- The composite index serves both merchant queries; the status filter is applied on the index entries thanks to `INCLUDE`.
- Monthly range partitions let you detach and archive old months to S3/Parquet cheaply, and keep the working set in memory.

**Reads.** Merchant dashboards read from a replica with lag monitoring. The "payment just succeeded" screen reads from the primary.

**Reports.** Reconciliation and analytics should not run on the OLTP primary. Stream changes via CDC into a columnar store (ClickHouse/BigQuery), or at minimum use a dedicated replica. A 30-minute report scanning 7 TB on the primary would wreck p99 for live traffic.

**When to shard.** At 10x growth (10k writes/s), shard by `merchant_id` hash into 256 logical buckets on 4-8 nodes (Citus, or application-level routing), with the largest merchants split further.

Mongo equivalent for a team already on Mongo: same compound index `{merchantId: 1, createdAt: -1}`, hashed or ranged shard key on `merchantId`, `writeConcern: 'majority'` for money, and avoid unbounded arrays inside documents.

## Trade-offs

| Decision | Gain | Cost |
|---|---|---|
| Postgres | Transactions, constraints, joins, mature tooling | Manual sharding (or Citus); vertical limits on writes |
| Mongo | Flexible schema, built-in sharding, good per-document performance | Weaker cross-document modelling; schema drift without validation |
| Cassandra/Dynamo | Linear write scaling, multi-DC | Query-first modelling, no joins, limited transactions |
| Sync replication | No data loss on failover | Write latency, availability depends on replica |
| Async replication | Fast writes | Possible loss of recent writes, stale reads |
| Hash sharding | Even load | Scatter-gather for range queries |
| Range sharding | Fast range scans | Hot partitions |
| More indexes | Faster reads | Slower writes, more RAM |

## Common mistakes

- Choosing a database by brand rather than access pattern.
- Composite index with the range field first, so the equality filter can't use it.
- Storing money as floats. Use integer minor units (paise, cents) or `numeric`.
- Running heavy reports on the OLTP primary.
- Sharding by timestamp or an auto-increment ID and creating a hot shard.
- Proposing sharding at 500 writes/s. Show you know when it is needed.
- Ignoring replica lag in user-facing flows (read-your-writes).
- Unbounded growth inside a Mongo document (arrays of all transactions on a merchant doc hit the 16 MB limit and slow every update).

## Practice

1. Design the index for: `WHERE tenant_id = ? AND status IN ('pending','review') AND created_at > now() - interval '7 days' ORDER BY created_at DESC LIMIT 20`. Justify the column order.
2. **Estimate.** A chat app stores 2 B messages/day at 300 bytes. How many Cassandra nodes at 2 TB usable each for 1 year with replication factor 3? (About 220 TB raw per year, 660 TB with RF 3, so roughly 330 nodes before compression; say how compression and TTLs change this.)
3. **What breaks if** you shard orders by `customer_id` and the business adds a "seller dashboard" that lists all orders per seller?
4. A user changes their KYC status in the admin panel and the onboarding screen still shows the old status for 3 seconds. Explain the cause and two fixes.
5. **Out loud, 5 minutes.** Explain when you would move from a single Postgres primary to sharding, what shard key you would pick for a multi-tenant SaaS, and how you would migrate without downtime.

## Interview talking points

- "I pick the store from the access pattern: we need multi-row transactions for this, so Postgres."
- "The index is (merchant_id, created_at DESC) because the query is equality on merchant and sorted by time; equality, sort, range."
- "Writes are about 1k/s peak, so one primary is fine. Storage drives partitioning first: monthly partitions with archival."
- "Merchant reads go to replicas; the post-payment screen reads the primary to avoid read-your-writes issues."
- "Reports run on a columnar copy fed by CDC, not the primary." (Tie this to a real report optimisation you've done.)
- "If we shard, the key is merchant_id with logical buckets, so we can rebalance by moving buckets and keep each merchant's transactions on one shard."
