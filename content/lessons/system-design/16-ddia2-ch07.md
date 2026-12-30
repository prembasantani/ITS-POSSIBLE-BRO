---
id: sd-ddia2-ch07
track: system-design
module: DDIA (2nd ed.)
kind: ddia
order: 16
title: DDIA Ch 7: Sharding
summary: Key-range vs hash sharding, hot spots, rebalancing, routing, local vs global secondary indexes, and why cross-shard writes are hard.
---

## Chapter in one paragraph

When data or write load is too large for one machine, you split it into shards and spread them across nodes, usually combined with replication so each shard has copies. The aim is even load with no hot spots. The chapter compares key-range sharding (sorted keys, good range queries, risk of sequential hot spots, rebalanced by splitting ranges) with hash sharding (even spread, no efficient ranges, usually many fixed shards per node moved as whole units). It covers compound keys where the first part picks the shard and the rest sorts within it, how secondary indexes are sharded (local indexes that need scatter-gather reads versus global indexes that need multi-shard writes), how requests find the right shard through a coordination service, and why operations spanning several shards bring problems that later chapters solve.

## Key ideas

**Why shard.** Data volume, write throughput, or isolation of tenants. Sharding adds complexity, so first try a bigger machine, read replicas, caching and archiving. Shard when one node truly cannot cope.

**Multitenancy as sharding.** In B2B SaaS, each tenant (or a group of small tenants) can be a shard. This gives isolation, per-tenant backup and deletion, and data residency per tenant. Problems: one huge tenant outgrowing a shard, and cross-tenant queries.

**Key-range sharding.** Each shard owns a contiguous range of keys. Range scans are efficient. Ranges should follow the data distribution rather than be equal-width. Danger: monotonically increasing keys (timestamps, auto-increment IDs) send every new write to the last shard. Fix by prefixing with another value (sensor ID, user ID) at the cost of range queries across prefixes. Rebalancing splits a shard when it grows too large and moves halves to other nodes (HBase, MongoDB ranged sharding, CockroachDB, Spanner).

**Hash sharding.** Hash the key and assign hash ranges to shards. Load spreads well, but adjacent keys scatter, so range queries hit every shard. Do not use `hash(key) % N` nodes: changing N moves almost every key. Instead:
- *Fixed number of shards* (say 1024), many per node; adding a node moves whole shards to it (Redis Cluster's 16384 hash slots, Elasticsearch, Riak). Shard count must be chosen up front.
- *Hash range splitting*, which combines hashing with dynamic splits (MongoDB hashed sharding, YugabyteDB).
- *Consistent hashing* places nodes and keys on a ring, so adding a node moves only a fair share of keys (Cassandra, DynamoDB internals, many caches).

**Compound keys.** Hash the first part to pick the shard, sort by the rest within the shard. For example partition by `user_id`, sort by `created_at`: one user's timeline is a single-shard range scan.

**Skew and hot spots.** Even with hashing, one key can be extremely popular (a celebrity, a flash-sale product, a big merchant). Options: split the hot key by appending a random suffix (writes spread, reads must gather), cache it, or give it a dedicated shard. Some systems detect and split hot shards automatically.

**Rebalancing operations.** Moving data costs network and disk I/O and can overload nodes already under pressure. Fully automatic rebalancing combined with automatic failure detection can cause cascading moves; many operators prefer the system to propose moves and a human to approve them.

**Request routing.** Three options: any node accepts the request and forwards it (gossip-based, Cassandra), a routing tier forwards it (MongoDB `mongos`), or the client knows the shard map (Redis Cluster clients, Kafka clients). Somebody must keep the shard-to-node mapping authoritative; usually a coordination service such as ZooKeeper or etcd, or a built-in Raft group (Kafka KRaft, MongoDB config servers).

**Secondary indexes.**
- *Local (document-partitioned):* each shard indexes only its own data. Writes touch one shard; a query by the indexed field must ask every shard and merge (scatter-gather), so tail latency grows with shard count. Used by MongoDB, Elasticsearch, Cassandra.
- *Global (term-partitioned):* the index is sharded by the indexed value. A lookup hits one index shard, but writes may update several index shards, usually asynchronously, so the index can lag. Fetching the records afterwards may still hit several data shards. DynamoDB global secondary indexes work this way.

**Cross-shard operations** such as transferring money between users on different shards are not atomic by default; atomic commit and distributed transactions come later in the book.

## What changed from the 1st edition

The 1st edition called this partitioning (Chapter 6). The 2nd edition uses the term sharding, adds multitenancy as a sharding strategy, explains consistent hashing more precisely and separates it from fixed-shard schemes, expands the treatment of hot keys and skew, and describes how coordination services track shard assignment with more current examples.

## How it shows up in real systems

- **MongoDB sharded clusters:** each shard is a replica set; `mongos` routes queries using metadata from the config servers; data is split into chunks by ranged or hashed shard keys, and the balancer moves chunks. Queries that include the shard key are targeted; others are broadcast. A monotonically increasing `_id` as a ranged shard key creates a hot last chunk. Shard keys can be refined or changed with `reshardCollection` in recent versions, but the operation is expensive. Cross-shard multi-document transactions work but cost more latency.
- **Postgres:** no built-in sharding; Citus distributes tables by a distribution column and co-locates related tables on the same key. Many teams shard at the application level by tenant or user ID.
- **Redis Cluster:** 16384 hash slots; hash tags like `{user:42}:cart` force related keys into the same slot so multi-key commands work.
- **Kafka:** a topic's partitions are its shards; the message key picks the partition, which gives per-key ordering. Adding partitions later changes the key mapping and breaks ordering for existing keys, so size partitions up front.
- **Cloud:** DynamoDB splits partitions automatically as throughput grows, but a single hot partition key is still throttled; design keys with high cardinality.
- **Payments:** shard by merchant ID or account ID so one account's ledger entries stay on one shard; handle huge merchants as special cases; transfers between shards need a saga or two-phase commit.
- **Ride-hailing:** shard driver location by geo cell (city or H3 cell); dense city centres become hot spots and need finer cells. Trips are often sharded by trip or city ID.

## Interview angles

- **"How would you choose the shard key?"** Interviewers want cardinality, even write distribution, alignment with the most common query (so it targets one shard), and avoiding monotonic keys. Mention what queries become scatter-gather.
- **Hot keys.** Bring a concrete fix: key salting with read-side merging, caching, a dedicated shard, or rate limiting the source.
- **Resharding.** Explain why `hash % N` is bad, how fixed shard counts or consistent hashing limit data movement, and how you would migrate live (double writes, backfill, cutover).
- **Secondary indexes.** Know local vs global and the trade-off: write cost vs read fan-out and index freshness.
- **Cross-shard writes.** Show you see the problem and name solutions: co-locating related data, sagas, or a database with distributed transactions.

## Questions to check yourself

1. Why is a timestamp a poor key for key-range sharding?
Answer: All new writes have the latest timestamp, so they land on one shard and make it a hot spot.

2. Why is `hash(key) % numberOfNodes` a bad assignment rule?
Answer: Changing the node count remaps almost every key, forcing a huge data move.

3. How does a fixed number of shards make rebalancing cheaper?
Answer: Keys never change shard; only whole shards move between nodes when nodes are added or removed.

4. What does a compound key such as (user_id, created_at) give you in a hash-sharded store?
Answer: All of one user's records sit on one shard, sorted by time, so per-user range queries hit a single shard.

5. How do you handle a hot key that receives most writes?
Answer: Split it with a random suffix across shards and merge on read, or cache and batch writes, or move it to its own shard.

6. What is the read cost of local secondary indexes?
Answer: A query on the indexed field must go to every shard and merge results, so latency follows the slowest shard.

7. Why are global secondary indexes often eventually consistent?
Answer: Updating index shards on other nodes synchronously would need a distributed transaction, so updates are applied asynchronously.

8. In MongoDB, what happens to a query that does not include the shard key?
Answer: `mongos` broadcasts it to all shards and merges the results.

9. Why should you size Kafka partitions up front?
Answer: Adding partitions changes which partition a key maps to, breaking per-key ordering for existing keys.
