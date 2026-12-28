---
id: sd-ddia-ch03
track: system-design
module: DDIA
order: 12
title: DDIA Ch 3: Storage and Retrieval
summary: How databases lay out data on disk: hash indexes, SSTables and LSM-trees, B-trees, and column storage for analytics.
---

## Chapter in one paragraph

This chapter opens up the storage engine. The simplest database is an append-only log file: writes are fast, but reads need an index. Every index speeds up reads and slows down writes, which is why databases only index what you ask for. Two big families of storage engines follow. Log-structured engines (Bitcask, LevelDB, RocksDB, Cassandra) only ever append and later merge files in the background; the LSM-tree built from sorted SSTables is the main design. Page-oriented engines (B-trees, used by almost every relational database and by MongoDB's WiredTiger) update fixed-size pages in place. The chapter then separates transaction processing (OLTP: many small reads and writes by key) from analytics (OLAP: scans over millions of rows to compute aggregates), explains why analytics moved to separate data warehouses with star schemas, and shows why column-oriented storage, compression and materialised aggregates make those scans fast.

## Key ideas

**Hash indexes.** Keep an in-memory hash map from key to byte offset in an append-only log (Bitcask). Reads are one disk seek. To stop the log growing forever, split it into segments and run *compaction* (keep only the latest value per key) and *merging* of segments in the background. Deletes write a *tombstone*. Limits: all keys must fit in memory, and range queries are not efficient.

**Why append-only is good.** Sequential writes are much faster than random writes on both spinning disks and SSDs. Crash recovery is simpler because you never half-overwrite a value. Merging avoids fragmentation.

**SSTables.** A Sorted String Table is a segment file where key-value pairs are sorted by key and each key appears once per segment. Benefits: merging segments is a simple merge-sort; you only need a sparse in-memory index (one key every few kilobytes) because you can scan forward from the nearest indexed key; and blocks can be compressed.

**LSM-tree.** Writes go into an in-memory balanced tree (the *memtable*). When it reaches a size threshold, it is flushed to disk as a new SSTable. Reads check the memtable, then the newest SSTable, then older ones. A *write-ahead log* protects the memtable against crashes. Background compaction merges SSTables. *Bloom filters* let reads skip segments that definitely do not contain a key, which helps a lot with lookups of missing keys. Compaction strategies: *size-tiered* (merge newer, smaller tables into larger ones; Cassandra default) and *leveled* (key range split into smaller tables arranged in levels; LevelDB, RocksDB).

**B-trees.** The data is split into fixed-size pages (often 4 KB or larger), arranged as a tree. Each page holds keys and references to child pages covering key ranges; leaf pages hold the values or references to them. With a branching factor of several hundred, a four-level tree can hold hundreds of terabytes. Updates overwrite a page in place. Inserting into a full page splits it in two and updates the parent. Because overwrites are dangerous on crash, B-trees use a *write-ahead log* (redo log) for recovery, and latches for concurrent access.

**LSM vs B-tree trade-offs.**
- LSM-trees usually have higher write throughput, because writes are sequential and compaction rewrites data in bulk. They also compress better and have less fragmentation.
- B-trees usually have faster, more predictable reads, since each key lives in exactly one place. That also makes it easier to attach range locks for transactions.
- *Write amplification* is one logical write turning into several physical writes. B-trees write each change at least twice (WAL plus page), and sometimes a whole page for a few bytes. LSM-trees rewrite data repeatedly during compaction. Which is worse depends on workload, but on SSDs this matters for both throughput and wear.
- LSM compaction can interfere with foreground requests and cause high tail latency; if compaction cannot keep up with writes, unmerged segments pile up and reads slow down.

**Other index types.** *Secondary indexes* map a non-unique value to many rows. A *clustered index* stores the full row inside the index (InnoDB primary key); a *heap file* stores rows separately and indexes point into it; a *covering index* includes some extra columns so certain queries are answered from the index alone. *Multi-column (concatenated) indexes* sort by several fields in order, which is why the leftmost-prefix rule applies. Spatial data uses R-trees or space-filling curves. Full-text search uses fuzzy indexes (Lucene's term dictionary is SSTable-like).

**In-memory databases.** Redis, VoltDB and MemSQL are fast mainly because they avoid the overhead of encoding data for disk, not only because they skip disk reads. They can also offer data structures, like Redis sorted sets, that are hard to implement on disk. Durability comes from logs, snapshots and replication.

**OLTP vs OLAP.** OLTP: small number of rows per query, fetched by key, low latency, many users. OLAP: scans huge numbers of rows, reads a few columns, computes aggregates, used by analysts. Running analytics on the OLTP database hurts production, so data is extracted into a *data warehouse* (ETL). Warehouses often use a *star schema*: a central fact table (one row per event, such as a sale) with foreign keys to dimension tables (who, what, where, when). A snowflake schema further normalises dimensions.

**Column-oriented storage.** Instead of storing all columns of a row together, store all values of each column together. A query reading 3 of 100 columns only touches those 3 files. Columns compress very well, especially with *bitmap encoding* and run-length encoding, because there are few distinct values. Compact columns also fit CPU caches and allow vectorised processing. Sorting rows by a chosen column improves compression and range filtering; different replicas can use different sort orders. Writes are harder, so column stores buffer writes in memory (an LSM-like approach) and merge them into column files in bulk.

**Materialised aggregates.** Data cubes precompute aggregates along dimensions. Queries become instant but lose flexibility.

## How it shows up in real systems

- **MongoDB WiredTiger** uses B-trees for collections and indexes by default, with a journal (WAL) and checkpoints. Compound indexes follow the leftmost-prefix rule; the ESR guideline (Equality, Sort, Range field order) comes straight from how a sorted multi-column index works. Covered queries are covering indexes.
- **Postgres** uses heap files with B-tree indexes, plus WAL. Updates create new row versions, and `VACUUM` reclaims the dead ones, a form of compaction. Index-only scans are covering index reads.
- **RocksDB / Cassandra / ScyllaDB** are LSM-based and suit write-heavy workloads like event logging, IoT data, or driver location pings in a ride-hailing system.
- **Kafka** is a pure append-only log split into segment files; compacted topics keep only the latest value per key, the same idea as Bitcask compaction.
- **Redis** keeps everything in memory, with RDB snapshots and an AOF (append-only file) that it rewrites in the background to stay small.
- **Analytics**: payment and ride-hailing companies export events to columnar warehouses (BigQuery, Redshift, Snowflake, ClickHouse) or Parquet files on S3, instead of running reports on MongoDB primaries.

## Interview angles

- *"Your writes are 50k per second, mostly inserts, rarely updated. Which storage engine?"* Mention LSM-based stores (Cassandra, RocksDB), why sequential writes help, and the cost: compaction load and read amplification, softened by Bloom filters.
- *"This query is slow. How would you index it?"* Show you know compound index order, selectivity, covering indexes, and that each index slows writes and uses memory.
- *"How does a database survive a crash in the middle of a write?"* Write-ahead log, fsync, replay on start, checkpoints.
- *"Where do analytics and reports run?"* A strong answer separates OLTP and OLAP: stream changes (CDC) or batch-export to a columnar warehouse, use a star schema, and do not let reports scan the production primary.
- *"Why is Redis fast, and what do you lose?"* In-memory structures, single-threaded execution, no disk encoding; you trade dataset size limits and weaker durability unless AOF with `fsync always` is used.

## Questions to check yourself

1. Why does every index slow down writes?
Answer: Each write must also update every index on that data, which costs extra I/O and CPU.

2. What makes an SSTable different from a plain log segment?
Answer: Keys are sorted and each appears once per file. That allows efficient merging, sparse in-memory indexes, range scans, and block compression.

3. Describe the write path of an LSM-tree.
Answer: Append to the write-ahead log, insert into the memtable, flush the memtable to a new SSTable when full, and merge SSTables in the background through compaction.

4. What problem do Bloom filters solve in an LSM-tree?
Answer: Reading a key that does not exist would otherwise check every segment. A Bloom filter says "definitely not here" for most segments cheaply.

5. Why do B-trees need a write-ahead log?
Answer: They overwrite pages in place, and some operations touch several pages (like a split). A crash midway could corrupt the tree; the WAL lets the engine redo changes to a consistent state.

6. What is write amplification and why does it matter on SSDs?
Answer: One logical write causing several physical writes (WAL, page rewrites, compaction). It limits write throughput and wears out SSDs faster.

7. Why are column stores good for analytics but awkward for OLTP?
Answer: Analytics reads a few columns over many rows, so reading only those columns and compressing them helps a lot. OLTP inserts and updates whole rows one at a time, which would touch every column file.

8. What does the ESR rule for MongoDB compound indexes reflect?
Answer: The index is sorted by fields in order. Equality fields first narrow to a contiguous range, the sort field next avoids an in-memory sort, and range fields last so they do not break the ordering for the sort.

9. Why is Redis fast even though disks are cheap and fast now?
Answer: The main gain is avoiding the cost of encoding data structures into a disk-friendly format and the related bookkeeping, plus offering in-memory data structures directly. Reads often come from the OS page cache in disk databases anyway.
