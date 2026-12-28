---
id: sd-ddia-ch06
track: system-design
module: DDIA
order: 15
title: DDIA Ch 6: Partitioning
summary: Splitting data across machines by key range or hash, handling hot spots, secondary indexes, rebalancing and request routing.
---

## Chapter in one paragraph

When a dataset or its write load is too large for one machine, you split it into partitions (called shards in MongoDB and Elasticsearch, regions in HBase, vnodes in Cassandra), each holding a subset of the data. Partitioning is usually combined with replication, so each partition has copies on several nodes. The goal is to spread data and load evenly; an uneven split creates *skew* and *hot spots*. The chapter covers the two main ways to assign keys to partitions (by key range and by hash of key), what to do about hot keys, how secondary indexes work when data is partitioned (local "document-partitioned" indexes vs global "term-partitioned" indexes), how to rebalance partitions as nodes are added or removed, and how clients find the right node for a request.

## Key ideas

**Partitioning by key range.** Assign each partition a continuous range of keys, like volumes of an encyclopedia. Keys are sorted inside a partition, so range scans are efficient. Boundaries should follow the data distribution, not be evenly spaced. The danger is hot spots from access patterns: if the key is a timestamp, all of today's writes go to one partition. A fix is to prefix the key with something else (sensor ID, then timestamp), which spreads writes but means a time-range query has to hit every prefix.

**Partitioning by hash of key.** Hash each key and assign ranges of hash values to partitions. A good hash spreads keys evenly even if the keys are skewed. You lose efficient range queries, since adjacent keys end up on different partitions. Cassandra's compromise is a *compound primary key*: the first part is hashed to pick the partition, and the remaining columns are sorted within it, so `(user_id, timestamp)` gives efficient range queries for one user's events.

**Consistent hashing.** The term is often used loosely. The original idea assigns partitions to points on a hash ring to minimise movement when nodes change. In databases, "hash partitioning with fixed or dynamic hash ranges" is the more accurate description.

**Hot keys.** Hashing does not help when one key gets enormous traffic (a celebrity's post, a flash-sale product). A common fix is to append a small random number to the hot key, splitting it across, say, 10 or 100 partitions; writes become cheap but reads must fetch from all of them and combine. Only do this for keys known to be hot, and track which ones those are.

**Secondary indexes with partitioning.**
- *Local (document-partitioned) index*: each partition indexes only its own documents. Writes touch only one partition. Reads by secondary attribute must query every partition and combine results (*scatter-gather*), which suffers from tail latency amplification. Used by MongoDB, Elasticsearch, Cassandra, Riak.
- *Global (term-partitioned) index*: the index itself is partitioned by the indexed value (for example colours a-r on one partition, s-z on another). Reads hit only the relevant index partition, but a single write may need to update index partitions on several nodes. Updates are usually asynchronous, so the index can lag (DynamoDB global secondary indexes).

**Rebalancing.** Moving load from one node to another as data grows or nodes join and leave. Requirements: load should be fair afterwards, the database should keep serving traffic during the move, and no more data should move than necessary.
- *Do not use hash mod N*: changing N moves almost every key.
- *Fixed number of partitions*: create many more partitions than nodes (for example 1,000 partitions for 10 nodes) and move whole partitions between nodes. Simple, but you must pick the number up front, and each partition's size grows with the data (Elasticsearch shards, Riak, Couchbase, Kafka partitions in practice).
- *Dynamic partitioning*: split a partition when it grows past a size threshold and merge small ones, like B-tree pages (HBase, MongoDB chunks with range sharding). Adapts to data volume; an empty database starts with one partition unless you pre-split.
- *Partitioning proportional to nodes*: a fixed number of partitions per node (Cassandra vnodes).

**Automatic vs manual rebalancing.** Fully automatic rebalancing is convenient but risky: combined with automatic failure detection, a node that is just slow can be declared dead, triggering a large data move that makes the overload worse. Having a human approve rebalancing is slower but safer.

**Request routing.** How does a client know which node holds a key? Options: any node accepts the request and forwards it (gossip-based, as in Cassandra); a routing tier sends requests to the right node (MongoDB `mongos`); or clients know the partition map directly. Keeping the map consistent is a coordination problem, often solved with ZooKeeper or a config service that tracks partition assignments and notifies routers.

**Parallel query execution.** Analytical (MPP) databases break complex queries into stages running in parallel across partitions; this is covered further in Chapter 10.

## How it shows up in real systems

- **MongoDB sharding**: you choose a shard key, and documents are grouped into chunks (ranges) distributed across shards by the balancer. Ranged sharding gives good range queries but hot spots with monotonically increasing keys like `ObjectId` or timestamps. Hashed sharding spreads inserts evenly but turns range queries into scatter-gather. `mongos` routes queries; config servers hold the chunk map. Queries without the shard key are broadcast to all shards. A shard key is hard to change later (resharding exists since 5.0 but is expensive), so it is a design decision.
- **Redis Cluster**: 16,384 fixed hash slots assigned to nodes, which is the fixed-partitions approach. Multi-key operations only work when keys share a slot, which is why hash tags like `{user123}:cart` exist.
- **Kafka**: a topic has a fixed number of partitions chosen at creation; the message key is hashed to pick a partition, which guarantees ordering per key. Adding partitions later changes the key mapping and breaks that ordering for existing keys.
- **Postgres**: native declarative partitioning splits a table on one node (by range, list, or hash). Citus and similar extensions distribute partitions across nodes.
- **Ride-hailing**: partition by geography (city or geohash/S2 cell) so matching stays local. Dense city centres become hot spots, so cells are split more finely there.
- **Payments**: partition by merchant ID or account ID so a single account's ledger lives on one partition and can be updated transactionally. Large merchants become hot keys and may need dedicated partitions.

## Interview angles

- *"How would you shard this table?"* A strong answer names the shard key and justifies it by the main access pattern, shows that most queries include it, checks for hot spots (monotonic keys, celebrity users), and explains what queries become scatter-gather.
- *"What happens when a celebrity posts and millions read or like it?"* Discuss hot keys, key splitting with random suffixes, caching, and counter aggregation.
- *"How do you query by an attribute that is not the shard key?"* Compare local indexes with scatter-gather against a global index that is updated asynchronously, or maintaining a separate lookup table or search index.
- *"How do you add capacity without downtime?"* Explain why mod N fails and describe fixed partitions or dynamic splitting, with throttled background moves.
- *"How does the client find the right shard?"* Routing tier, partition-aware clients, or forwarding nodes, plus a coordination service holding the map.

## Questions to check yourself

1. Why does key-range partitioning on a timestamp create a hot spot?
Answer: All new writes have nearly the same timestamp, so they all land in the partition covering the current time range while others sit idle.

2. What do you lose by partitioning by hash of key?
Answer: Efficient range queries, because adjacent keys are spread across partitions, so a range scan must query all of them.

3. How does a compound key like `(user_id, created_at)` help in Cassandra?
Answer: `user_id` is hashed to pick the partition, spreading users across nodes, while `created_at` is sorted within the partition, so one user's events can be range-scanned efficiently.

4. Why is `hash(key) mod N` a bad rebalancing strategy?
Answer: Changing N changes the target partition of almost every key, so adding one node moves nearly all the data.

5. Compare local and global secondary indexes.
Answer: Local indexes are cheap to write (one partition) but reads must scatter-gather across all partitions. Global indexes make reads target one index partition, but writes may touch several partitions and are usually updated asynchronously.

6. How would you handle a single very hot key?
Answer: Split it by appending a random suffix so writes spread across several partitions, and combine those partitions on read. Add caching for read-heavy hot keys.

7. Why can automatic rebalancing make an outage worse?
Answer: A node that is only slow might be marked dead, and the resulting data movement adds load to the already strained cluster and network.

8. Why should a MongoDB shard key not be a plain `ObjectId` with ranged sharding?
Answer: `ObjectId` values increase over time, so every insert goes to the chunk with the highest range, making one shard a write hot spot.

9. Why does adding partitions to a Kafka topic matter for ordering?
Answer: Keys are mapped to partitions by hash modulo the partition count. Changing the count sends some keys to new partitions, so ordering per key is no longer guaranteed across the change.
