---
id: sd-ddia2-ch04
track: system-design
module: DDIA (2nd ed.)
kind: ddia
order: 13
title: DDIA Ch 4: Storage and Retrieval
summary: LSM-trees vs B-trees, secondary indexes, column storage for analytics, and multidimensional, full-text and vector indexes.
---

## Chapter in one paragraph

This chapter opens up the storage engine. OLTP engines serve many small key-based reads and writes and come in two families: log-structured engines (SSTables and LSM-trees, as in RocksDB, Cassandra and Lucene) that only append and merge files, giving high write throughput; and update-in-place engines built on B-trees (every major relational database, and MongoDB's WiredTiger) that overwrite fixed-size pages and tend to read faster. Analytical engines are built differently: column-oriented layout with heavy compression, plus vectorised or compiled query execution, so large scans touch as few bytes and CPU cycles as possible. The chapter finishes with indexes for harder lookups: R-trees for geospatial data, inverted indexes for full-text search, and vector indexes for semantic similarity.

## Key ideas

**The simplest database is an append-only log.** Writes are fast, but a read must scan everything. An index is extra structure that speeds up reads and costs extra work on every write. That trade-off is why databases do not index everything by default.

**Hash index.** Keep an in-memory hash map from key to byte offset in the log. Very fast point lookups, but all keys must fit in memory and range queries are impossible. Old log segments are compacted to drop overwritten values.

**SSTables and LSM-trees.** Buffer writes in a sorted in-memory structure (memtable), and when it fills, write it out as a sorted, immutable file (SSTable). Reads check the memtable, then the newest files first. Background compaction merges files and drops old values and deletion markers (tombstones). Bloom filters let reads skip files that cannot contain a key. A write-ahead log protects the memtable against crashes. Strengths: sequential writes, high write throughput, good compression. Weaknesses: reads may check several files, and compaction can compete with foreground traffic and cause latency spikes.

**B-trees.** Data lives in fixed-size pages (often 4-16 KB) arranged as a tree; each page holds keys and pointers to child pages, so a lookup takes a few page reads (depth 3-4 covers billions of keys). Updates overwrite pages in place, and a write-ahead log makes that crash-safe. Strengths: predictable read latency, each key in exactly one place (easier locking and transactions). Weaknesses: random writes and write amplification from rewriting whole pages, plus fragmentation.

**Write amplification** is how many bytes hit the disk per byte the application wrote. Both families have it; LSM pays in compaction, B-trees pay in page rewrites and WAL. On SSDs and in the cloud, where you pay for IOPS, this matters for cost.

**Secondary indexes, clustering and covering.** A secondary index maps a non-unique value to rows. The value can be the row itself (clustered index, as InnoDB does for the primary key), a pointer to a heap file (Postgres), or include extra columns so the query never touches the main table (covering index). Composite indexes on (a, b) serve queries on a, or a and b, but not b alone.

**In-memory databases** are fast mainly because they avoid encoding data structures for disk, not just because they skip disk reads. They can still be durable with logs and snapshots.

**Column-oriented storage.** Analytic queries read a few columns of billions of rows. Storing each column separately means reading only what the query needs. Values within a column repeat a lot, so compression (run-length encoding, bitmap encoding, dictionary encoding) shrinks it many times. Sorting rows by a common filter column (date) improves compression and lets the engine skip blocks. Writes are batched: new rows go to an in-memory or row-oriented buffer and are merged into column files later, similar to an LSM-tree.

**Query execution.** Once I/O is minimised, the CPU becomes the bottleneck. Engines either compile each query into machine code or process batches of column values in tight loops using SIMD (vectorisation).

**Cloud data warehouses** (BigQuery, Snowflake, Redshift) and open formats (Parquet files, Iceberg tables) apply these ideas on top of object storage with separate compute.

**Materialised views and data cubes** precompute aggregates so common queries are cheap, at the cost of flexibility and refresh work.

**Multidimensional indexes.** A normal index on latitude and another on longitude cannot efficiently answer "all points in this rectangle". R-trees or space-filling curves (geohash, S2, H3) can.

**Full-text search** uses an inverted index: each term maps to a postings list of document IDs. Lucene stores this in segments that are merged in the background, the same idea as an LSM-tree. Tokenisation, stemming and fuzzy matching handle language.

**Vector indexes.** Embedding models turn text or images into vectors of hundreds or thousands of dimensions; similar meaning means nearby vectors. Exact nearest-neighbour search is too slow at scale, so approximate indexes are used: IVF (cluster vectors, search only the nearest clusters) and HNSW (a layered proximity graph). You trade a little recall for big speed gains.

## What changed from the 1st edition

The 1st edition's Chapter 3 covered the same LSM vs B-tree core and a shorter column storage section. The 2nd edition adds cloud data warehouses and open table formats, query compilation and vectorisation, more detail on write amplification and SSD behaviour, a fuller full-text search section, and vector embeddings with IVF and HNSW indexes. Multidimensional indexes get a clearer treatment.

## How it shows up in real systems

- **MongoDB (WiredTiger)** uses B-trees for collections and indexes, with a journal (WAL) and compression. Compound index field order follows the ESR rule (equality, sort, range). `explain()` shows `IXSCAN` vs `COLLSCAN` and whether a query is covered. Atlas Search runs Lucene, and Atlas Vector Search provides HNSW-based vector search. `2dsphere` indexes handle geo queries.
- **Postgres** uses heap files with B-tree indexes by default, plus GIN for JSONB and full-text, GiST for geospatial (PostGIS), BRIN for large time-ordered tables, and the pgvector extension for HNSW or IVFFlat vector indexes. MVCC leaves dead tuples that `VACUUM` cleans up.
- **Redis** is an in-memory store; durability comes from AOF (an append-only log) and RDB snapshots. Sorted sets are skip lists, good for leaderboards and time-ordered queues.
- **Kafka** is a segmented append-only log on disk, which is why its write throughput is so high.
- **Cassandra, ScyllaDB and RocksDB** are LSM-based and suit write-heavy loads such as location pings, metrics and event logs.
- **Ride-hailing:** finding nearby drivers uses geospatial cells (Uber built H3) indexed in memory, not a lat/long B-tree.
- **Payments analytics** run on columnar warehouses; the ledger stays on a B-tree OLTP database.

## Interview angles

- **"LSM-tree or B-tree?"** Strong answers: LSM for write-heavy, append-like workloads, with compaction tuning and bloom filters; B-tree for read-heavy, transactional workloads with predictable latency. Mention write amplification and compaction stalls.
- **Index design.** Expect a query and a request to choose an index. Explain compound index ordering, selectivity, covering indexes, and the write cost of every index you add.
- **"Why is this query slow?"** Walk through explain plans, full scans, low-selectivity indexes, sorts done in memory, and fetches from the main table.
- **Analytics.** Know why column stores beat row stores for aggregates and why you should not run them on the OLTP primary.
- **Search and RAG.** With your AI background, be ready to explain embeddings, approximate nearest-neighbour indexes, recall vs latency, and hybrid search (keyword plus vector).
- **Geo.** For "find nearby drivers", propose geohash or H3 cells and explain how you handle cell boundaries by querying neighbouring cells.

## Questions to check yourself

1. Why do LSM-trees usually have higher write throughput than B-trees?
Answer: They turn random writes into sequential appends of sorted files, and merge them later in the background.

2. What problem do bloom filters solve in an LSM engine?
Answer: They quickly rule out SSTables that cannot contain a key, so reads for missing or old keys skip most files.

3. Why do B-trees give more predictable read latency?
Answer: Each key lives in exactly one page and a lookup reads a fixed few pages; there is no background compaction competing for I/O.

4. A compound index is on (userId, createdAt). Can it serve a query filtering only on createdAt?
Answer: Not efficiently. The index is ordered by userId first, so it would need a full index scan.

5. What is a covering index?
Answer: An index that contains every field the query needs, so the database answers from the index without reading the main records.

6. Why does column storage compress so well?
Answer: Values in one column have the same type and often repeat, so run-length, dictionary and bitmap encodings work well, especially when sorted.

7. What is vectorised execution?
Answer: Processing batches of column values in tight loops, often with SIMD instructions, instead of one row at a time.

8. Why is HNSW called approximate?
Answer: It traverses a proximity graph greedily and may miss some true nearest neighbours, trading a little recall for much lower latency.

9. Why are two separate indexes on latitude and longitude poor for a "drivers within 2 km" query?
Answer: Each index narrows only one dimension, leaving a large strip to filter. A geospatial index or cell scheme narrows both at once.
