---
id: sd-ddia2-ch11
track: system-design
module: DDIA (2nd ed.)
kind: ddia
order: 20
title: DDIA Ch 11: Batch Processing
summary: From Unix pipes to Spark and Flink on object stores, how orchestrators and workflow schedulers run batch jobs, and how to make them safe to rerun.
---

## Chapter in one paragraph

Batch jobs take a bounded, immutable input, run a computation over all of it, and write a new output. Because the input is never modified, you can rerun a job after a bug fix or a crash without side effects, and that property drives most of the chapter. It starts with Unix tools (`awk | sort | uniq -c`) to show the basic operations, sorting and grouping, and then scales them out. A distributed batch system has three layers: **storage** (a distributed filesystem such as HDFS, or an object store such as S3), **computation** (MapReduce, then dataflow engines such as Spark and Flink), and **orchestration**. Orchestration covers job orchestrators that place tasks on machines and handle failures (YARN, Kubernetes) and workflow orchestrators that run graphs of dependent jobs (Airflow and similar). The shuffle is the operation underneath every join and group-by. Above it, SQL and DataFrame APIs with query optimizers made batch work accessible. The chapter ends with the main uses: ETL, analytics, ML training data, and producing derived data that production systems serve.

## Key ideas

**The Unix lesson.** `cat access.log | awk '{print $7}' | sort | uniq -c | sort -rn | head` is a complete batch job. Each tool does one thing and never edits its input, and `sort` spills to disk, so it handles files larger than RAM. Distributed systems keep these ideas and spread them over many machines.

**Storage layer.**
- *Distributed filesystems* (HDFS) split files into large blocks, replicate each block on several machines, and keep a metadata service (the NameNode) that maps file names to blocks.
- *Object stores* (S3, GCS, Azure Blob) are now the usual choice. They separate storage from compute, so clusters can be created and shut down without moving data. The catches: no cheap rename, listing is slow at scale, and an object is written whole. Table formats such as Apache Iceberg and Delta Lake add a metadata layer on top, giving atomic commits of many files, snapshots and schema evolution.
- Engines reach storage through pluggable APIs, so one Spark job reads HDFS, S3 or local disk.
- Columnar formats (Parquet, ORC) let a job read only the columns it needs.

**Computation layer.**
- *MapReduce*: a map function emits key-value pairs, the framework sorts and groups them by key, and a reduce function processes each group. Every stage writes its full output to the distributed filesystem, which is simple and fault-tolerant but slow for multi-stage pipelines.
- *Dataflow engines* (Spark, Flink, and Tez historically) treat the whole job as one graph of operators. They pipeline data between stages, keep intermediate data in memory or on local disk, and skip unnecessary sorts. When a task fails, Spark recomputes the lost partitions from their lineage, and Flink restarts from a checkpoint.
- *The shuffle*: every record is sent to the machine that owns its key (by hash). This is how group-by, aggregation and joins scale out. It is usually the most expensive step, because it moves data over the network. **Skew**, one hot key such as a celebrity user or a big merchant, sends far too much data to one task. Fixes include salting the key, or broadcasting the small side of a join.
- *Joins*: a sort-merge join shuffles both sides by the join key. A broadcast (map-side) join copies a small table to every task and needs no shuffle.

**Higher-level interfaces.** SQL (Spark SQL, Trino, BigQuery, Hive) and DataFrame APIs (Spark, pandas-style, Polars) describe *what* to compute. A query optimizer picks join order and join strategy, pushes filters down to storage, and prunes columns. Declarative jobs are shorter, easier to review and often faster than hand-written map and reduce code.

**Two kinds of orchestrator.**
- *Job orchestrators / resource managers* (YARN, Kubernetes, the Spark scheduler) decide where each task runs. They allocate CPU and memory, try to run tasks near their data, retry failed tasks, and launch speculative copies of slow tasks. Preemption (spot instances, higher-priority jobs) is normal, so tasks must tolerate being killed at any time.
- *Workflow orchestrators* (Airflow, Dagster, Prefect, Argo Workflows) manage *collections* of jobs as a dependency graph (DAG). They handle schedules, dependencies between jobs, retries, backfills, alerts and run history.

**Use cases.**
- *ETL/ELT*: extract from operational databases or event logs, clean and join, then load into a warehouse or lake on a schedule.
- *Analytics*: pre-aggregated tables for dashboards, plus ad hoc SQL over the raw data.
- *Machine learning*: building feature tables and training sets, deduplicating and filtering large corpora, and running batch inference.
- *Serving derived data*: build a search index, recommendations or a key-value table offline, then bulk-load it or publish it as a stream into the production store. Do not write row by row from a batch job into your live database, because it overloads the database and leaves half-written state if the job fails.

### Running batch jobs in practice

This is where most real incidents happen, and where interviewers probe.

**1. Partition everything by time.** Write each run's output to its own location, such as `s3://lake/orders_daily/dt=2026-03-14/`. A run processes exactly one logical interval. It does not process "everything since the last time I ran".

**2. Make outputs idempotent.** Running the same job twice for the same interval must give the same result. Write to a temporary path, then publish atomically (an Iceberg/Delta commit, swapping a pointer, or `INSERT OVERWRITE PARTITION`). Never append blindly, because a retry would double-count. The whole design depends on immutable inputs plus deterministic, overwriting outputs.

**3. Use logical dates, not wall-clock dates.** Airflow passes each run its data interval (`data_interval_start`, `data_interval_end`). The job must use those values and never `new Date()`. Otherwise a retry at 00:05 the next day processes the wrong day.

**4. Retries at two levels.** The engine retries failed tasks. The workflow orchestrator retries failed jobs with backoff. Both are safe only because of point 2. Cap the attempts and alert a human after that.

**5. Dependencies on data, not time.** "Run at 02:00" breaks when the upstream job is late. Wait for the upstream partition to exist (sensors, dataset-triggered scheduling) or depend on the upstream task directly.

**6. Backfills.** When logic changes or a bug is found, rerun the job for a range of past intervals. With partitioned, idempotent outputs this is just "clear and rerun dt=2026-01-01..2026-03-01", with limited parallelism so the cluster and any downstream loaders are not swamped. Keep the raw input long enough to make this possible.

**7. Data quality gates.** Check the output before publishing it: row counts compared with the previous run, null rates, uniqueness of keys, referential checks, and totals reconciled against the source (for example, the sum of payments equals the ledger). Fail the run instead of publishing bad data. Tools: Great Expectations, dbt tests, Soda, or plain SQL assertions.

**8. Observability.** Track run duration, data sizes and freshness ("newest partition is 26 h old" is an alert). Lineage shows what sits downstream of a broken table.

**9. Late and corrected data.** Events for a day can keep arriving after midnight. Either wait a grace period, or rerun recent partitions (for example, the last 3 days every night). That scheduled reprocessing is how batch handles what streaming handles with watermarks (Ch 12).

A minimal Airflow-style job contract, sketched in TypeScript:

```ts
interface RunContext { intervalStart: string; intervalEnd: string; runId: string }

async function buildDailyRevenue(ctx: RunContext) {
  const dt = ctx.intervalStart.slice(0, 10);
  const tmp = `s3://lake/_tmp/daily_revenue/${ctx.runId}/`;
  const final = `s3://lake/daily_revenue/dt=${dt}/`;

  await spark.sql(`
    INSERT OVERWRITE DIRECTORY '${tmp}' USING parquet
    SELECT merchant_id, currency, SUM(amount_minor) AS revenue_minor, COUNT(*) AS txns
    FROM payments
    WHERE status = 'captured' AND captured_at >= '${ctx.intervalStart}' AND captured_at < '${ctx.intervalEnd}'
    GROUP BY merchant_id, currency`);

  const out = await readSummary(tmp);
  const src = await ledgerTotal(ctx.intervalStart, ctx.intervalEnd);
  if (out.totalMinor !== src.totalMinor) throw new Error(`revenue mismatch for ${dt}`);

  await atomicPublish(tmp, final);   // table-format commit or pointer swap; replaces any previous output
}
```

One interval, a private write, a check against the source, one atomic replace: retries and backfills are safe.

## What changed from the 1st edition

- **MapReduce is no longer the centre.** The 1st edition (Ch 10) built the chapter around MapReduce and Hadoop, with dataflow engines as the follow-up. The 2nd edition covers MapReduce briefly as history and treats Spark and Flink as the main model.
- **Object stores sit beside distributed filesystems.** HDFS is no longer the default assumption. Separating storage and compute in the cloud, and reaching storage through pluggable APIs, is the modern pattern.
- **Orchestration is a first-class layer.** The new edition splits it into job orchestration (scheduling, resource allocation, fault handling in large clusters) and workflow orchestration (DAGs of jobs). The 1st edition barely mentioned workflow schedulers.
- **SQL and DataFrames.** High-level declarative APIs and query optimizers get real coverage. DataFrames also appear in the 2nd edition's data models chapter.
- **The shuffle is explained as the core primitive**, replacing the 1st edition's catalogue of MapReduce join algorithms.
- **Use cases are updated.** The 1st edition's examples leaned on building search indexes and graph processing (Pregel). The new use-case section centres on ETL, analytics, ML training data and serving derived data through streams or bulk loads, which is the bridge to Ch 12 and 13.

## How it shows up in real systems

- **S3 + Spark + Airflow** is the default stack at many Indian product companies. Raw events go from Kafka to S3 (via Kafka Connect or Flink), nightly Spark jobs build Parquet/Iceberg tables, Airflow runs the DAG, and Trino/Athena/BigQuery serve the SQL. Flink runs the same operators in batch mode when a team wants one engine for both.
- **MongoDB** as a source: exports or change streams land in S3, so heavy analytics never runs on the production primary.
- **Postgres**: `COPY` for bulk loads, and building into a staging table then swapping it in one transaction (`ALTER TABLE ... RENAME`) for atomic publish.
- **Redis**: load batch-computed recommendations or feature values into a new key namespace (`recs:v42:*`), then flip a pointer key, so readers never see half a load.
- **Payments (Razorpay/Paytm-style)**: daily settlement and reconciliation are batch jobs. They match the internal ledger against bank and card-network settlement files, flag mismatches, and produce payout files. Idempotent outputs and reconciliation gates matter here, because a double-counted day means paying merchants twice.
- **Ride-hailing**: nightly jobs compute driver earnings statements, surge model training sets, ETA model features and fraud features. Uber's Michelangelo ML platform is built on Spark for this.

## Interview angles

- **"Design the daily settlement / analytics pipeline."** A strong answer covers sources and how you extract them without hurting production (replicas, CDC), partitioned storage on S3 in a columnar format, a Spark/SQL transform, an Airflow DAG with data-aware dependencies, idempotent overwrite-by-partition, quality gates with reconciliation, backfill strategy, and freshness SLAs with alerts.
- **"The job failed halfway. What now?"** Explain that partial output is never visible thanks to temp-then-publish, that retries are safe, and that the fix is to rerun the partition.
- **Skew and shuffle.** Expect "one merchant has 40% of transactions and the job is stuck on one task". Talk about salting, broadcast joins, pre-aggregation and adaptive query execution in Spark.
- **Batch vs stream.** Batch for completeness, correctness and cheap reprocessing. Stream for freshness. Many systems do both: streaming for the live view, a nightly batch job as the correct version.

## Questions to check yourself

1. Why is it safe to rerun a batch job but often unsafe to rerun an online request handler?
Answer: The batch job reads immutable input and overwrites its own output, so a rerun gives the same result. A request handler often has side effects such as payments or emails.

2. What are the three layers of a distributed batch system?
Answer: Storage (HDFS or object store), computation (MapReduce, Spark, Flink) and orchestration (resource and job scheduling plus workflow DAGs).

3. Job orchestrator vs workflow orchestrator?
Answer: A job orchestrator such as YARN or Kubernetes places a job's tasks on machines and handles their failures. A workflow orchestrator such as Airflow runs many jobs in dependency order on a schedule and handles retries and backfills.

4. What does a shuffle do and why is it expensive?
Answer: It repartitions records across machines by key so all records with the same key meet in one task. It moves most of the data over the network and often to disk.

5. How do you join a 2 TB table with a 50 MB table cheaply?
Answer: A broadcast join. Send the small table to every task and join locally, so there is no shuffle of the big table.

6. Why should a daily job use the run's logical date instead of the current time?
Answer: Retries and backfills run at a different time from the interval they cover. Using the logical date makes each run deterministic for its partition.

7. Give two ways to publish batch output atomically.
Answer: A table-format commit (Iceberg/Delta) or `INSERT OVERWRITE PARTITION`, or write to a new location and swap a pointer (table rename, alias or Redis pointer key).

8. What data quality checks would you put on a settlement job?
Answer: Totals reconciled against the ledger, row count within the expected range of previous days, unique key per merchant per day, no null amounts or currencies, and a freshness check on inputs.
