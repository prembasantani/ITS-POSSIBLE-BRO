---
id: sd-ddia-ch10
track: system-design
module: DDIA
order: 19
title: DDIA Ch 10: Batch Processing
summary: From Unix pipes to MapReduce and dataflow engines: processing large fixed datasets into derived data, with joins and fault tolerance.
---

## Chapter in one paragraph

Part III of the book is about *derived data*: data produced from other data, such as caches, indexes, materialised views and machine-learning models, which can always be rebuilt from the source. Batch processing takes a large, bounded input, runs a job over it, and produces output, with throughput as the main measure. The chapter starts from Unix tools, whose philosophy (small programs, a uniform interface of text streams, composition with pipes, immutable inputs) carries straight over to distributed batch systems. MapReduce on a distributed filesystem (HDFS) is like Unix tools spread over thousands of machines: mappers extract keys, the framework sorts and groups by key, and reducers process each group. The chapter covers how joins work in this model (sort-merge, broadcast hash, partitioned hash), why batch jobs are safe to re-run, and how dataflow engines like Spark and Flink improved on MapReduce by avoiding unnecessary writes to disk between stages.

## Key ideas

**Three kinds of systems.** *Services* (online: request in, response out, measured by response time). *Batch processing* (offline: big input, job runs minutes to days, measured by throughput). *Stream processing* (near-real-time: between the two, covered in Chapter 11).

**Unix philosophy.** Each program does one thing well; output of one becomes input to another; expect output to be fed into unknown programs. A uniform interface (files and line-separated text) lets any tool compose with any other. Inputs are immutable, so you can experiment freely and rerun. Separating logic from wiring (stdin/stdout) lets you combine tools without them knowing about each other. The classic example sorts and counts log lines with `sort | uniq -c | sort -rn | head`. Sorting works even when data does not fit in memory because it spills to disk and merges, which is the same idea as SSTables.

**MapReduce.** Input files on a distributed filesystem are split; a *mapper* runs per input split and emits key-value pairs; the framework *shuffles* (partitions by key hash, sorts, and copies to reducers); each *reducer* receives all values for a key and emits output. The scheduler tries to run mappers where the data already is (*putting computation near the data*). Jobs are chained into *workflows* where one job's output directory is the next job's input; schedulers like Airflow or Oozie manage the dependencies.

**Reduce-side joins.**
- *Sort-merge join*: mappers for both datasets emit records keyed by the join key (for example user ID). After the shuffle, the reducer gets the user profile and all their activity events together, and can use a *secondary sort* so the profile arrives first. All the network communication is handled by the framework, so application code does not deal with it.
- *Group by* works the same way: emit the grouping key from the mapper.
- *Skew*: a hot key (a celebrity with millions of events) makes one reducer the bottleneck. Fixes include sampling to find hot keys and spreading them across several reducers (Pig's skewed join, Hive's skewed join with explicit hot keys), with a two-stage aggregation.

**Map-side joins** avoid the shuffle when you can make assumptions about the input:
- *Broadcast hash join*: one side is small enough to load into memory in every mapper as a hash table.
- *Partitioned hash join*: both inputs are partitioned the same way (same key, same number of partitions), so each mapper only needs the matching partition of the small side.
- *Map-side merge join*: both inputs are partitioned and sorted the same way.

**Outputs of batch jobs.** Not reports alone: search indexes (Google's original use), key-value stores for machine-learning features or recommendations. Writing directly to a production database from inside a batch job is a bad idea (slow, overloads the database, partial results on failure). Better: build the database files inside the job and bulk-load them atomically (Voldemort, HBase bulk loading). Old output is kept, so you can switch back if a job produced bad data.

**Philosophy of batch outputs.** Inputs are immutable, outputs replace previous outputs, and jobs have no side effects. This gives *human fault tolerance*: if you deploy buggy code, roll back and rerun, and the bad output is gone. Compare this with an OLTP database, where a bug that writes bad data is very hard to undo.

**Hadoop vs MPP databases.** MPP databases (Teradata, Redshift) need data modelled up front and run SQL efficiently. Hadoop lets you dump raw data of any form into HDFS first and decide how to interpret it later (the *sushi principle*: raw data is better), and allows arbitrary code, not just SQL. MapReduce was also designed to tolerate frequent task kills (at Google, lower-priority batch tasks were preempted often), which explains its eager writes to disk.

**Beyond MapReduce.**
- Materialising every intermediate result to the distributed filesystem is wasteful: a job cannot start until the previous one finishes completely, mappers often just re-read what reducers wrote, and replication of temporary data costs I/O.
- *Dataflow engines* (Spark, Tez, Flink) model the whole workflow as one graph of operators. They sort only where needed, pipeline data between operators in memory or on local disk, reuse JVMs, and the scheduler can optimise placement.
- *Fault tolerance*: instead of materialised intermediate state, Spark tracks *lineage* (how each partition was computed) and recomputes lost partitions. This requires deterministic operators; non-determinism (random numbers, hash-map iteration order) breaks recomputation.
- *Graph processing*: iterative algorithms like PageRank use the *Pregel* (bulk synchronous parallel) model, where vertices send messages along edges in rounds.
- *High-level APIs*: Hive, Pig, Spark SQL and DataFrames are declarative, so the engine's query optimiser can choose join strategies, and columnar formats (Parquet) and vectorised execution bring MPP-like performance.

## How it shows up in real systems

- **MongoDB**: running heavy aggregations on the primary hurts OLTP latency. Teams use analytics nodes (hidden secondaries with tagged reads), export to S3 with `mongodump` or change streams, or use Atlas Data Federation / Spark connectors to run batch jobs over Parquet files.
- **Payments**: end-of-day *reconciliation* is a batch job joining internal ledger entries with settlement files from banks and card networks by transaction ID (a sort-merge or hash join). Mismatches go into an exception queue. Because inputs are immutable files, reruns are safe and auditable.
- **Ride-hailing**: nightly or hourly jobs compute driver earnings, surge-pricing models, ETA models and fraud features from trip logs. Features are bulk-loaded into a key-value store (Redis or Cassandra) that the online service reads.
- **Node.js** fits the Unix philosophy well with streams: `fs.createReadStream` piped through transform streams processes files larger than memory, with backpressure.
- **Data lakes**: raw events land in S3 as Parquet, partitioned by date; Spark, Athena/Presto or BigQuery query them. Airflow orchestrates workflow DAGs.
- **Kafka** often feeds batch systems too: connectors dump topics to S3 hourly.

## Interview angles

- *"Design a daily report / analytics pipeline."* A strong answer separates the OLTP store from analytics, extracts data via CDC or snapshots into object storage, uses a columnar format, runs Spark or warehouse SQL on a schedule, makes the job idempotent (write to a new dated partition, then swap), and handles late data and reruns.
- *"How would you join two huge datasets?"* Explain the shuffle-based sort-merge join, when a broadcast join works (one side fits in memory), and how to deal with skewed keys.
- *"How do you compute the top 10 most-viewed items of the day from 10 billion events?"* Map to (item, 1), combine locally, reduce by key, then a final top-K across partitions; mention approximate methods (Count-Min Sketch) if exactness is not required.
- *"A batch job wrote bad data. How do you recover?"* Immutable inputs plus rerun with fixed code; output to versioned locations so you can roll back the pointer.
- *"Why not just write job results into the production database?"* Load spikes, partial writes on failure, and no atomic switchover; prefer bulk loading into a new table and swapping.

## Questions to check yourself

1. What is derived data?
Answer: Data computed from a source of truth, such as caches, indexes, aggregates, or models. If lost, it can be recomputed from the source.

2. Which Unix ideas carry over to MapReduce?
Answer: Small single-purpose steps, a uniform interface (files of records), composition into pipelines, immutable inputs, and separating logic from how the steps are connected.

3. What does the shuffle do in MapReduce?
Answer: It partitions mapper output by key, sorts it, and copies each partition to the reducer responsible for it, so all values for a key arrive at the same reducer together.

4. When can you use a broadcast hash join?
Answer: When one of the inputs is small enough to fit in memory on every mapper, so each mapper can join its part of the large input against the full small input without a shuffle.

5. How do you handle a skewed join key?
Answer: Detect hot keys (by sampling), spread their records over several reducers while replicating the other side's matching records to each, then combine the partial results in a second stage.

6. Why is writing to a production database from a batch job discouraged?
Answer: Many parallel tasks overload the database, record-by-record writes are slow, and a failed or retried job leaves partial or duplicate results. Building files and bulk-loading them is safer.

7. What is human fault tolerance in batch processing?
Answer: Because inputs are immutable and outputs are replaced, you can fix buggy code and rerun to get correct output, undoing the damage of a mistake.

8. Why are dataflow engines faster than chained MapReduce jobs?
Answer: They avoid writing every intermediate result to a replicated filesystem, pipeline data between operators, sort only when necessary, and start downstream work before upstream work finishes completely.

9. Why must operators be deterministic for Spark's lineage-based recovery?
Answer: Lost partitions are recomputed from their inputs. If the computation gives different results each time, the recomputed data could disagree with data already consumed downstream.
