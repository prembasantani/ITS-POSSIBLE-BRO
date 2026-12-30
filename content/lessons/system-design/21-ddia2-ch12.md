---
id: sd-ddia2-ch12
track: system-design
module: DDIA (2nd ed.)
kind: ddia
order: 21
title: DDIA Ch 12: Stream Processing
summary: Queue-style vs log-based brokers, change data capture and event sourcing, event time and windows, stream joins, and exactly-once in practice.
---

## Chapter in one paragraph

Stream processing is batch processing with input that never ends. A job runs forever, consuming events as they arrive, and message brokers play the role the filesystem played for batch. The chapter compares two broker designs. Queue-style brokers (AMQP/JMS) hand each message to one consumer and delete it once acknowledged. Log-based brokers (Kafka) keep an ordered, durable log per shard, and consumers track an offset and can re-read history. It then treats database writes as a stream, through change data capture (CDC) or event sourcing, so search indexes, caches and analytics stay in sync and new views can be built by replaying from the start. It covers what stream processors do (pattern detection, windowed analytics, materialized views), why time is hard (event time vs processing time, late events), three kinds of stream joins, and how fault tolerance and exactly-once effects are achieved through microbatching, checkpoints, transactions or idempotent writes.

## Key ideas

**Two broker styles.**

| | Queue (RabbitMQ, SQS, JMS) | Log (Kafka, Kinesis, Pulsar) |
|---|---|---|
| Delivery | each message to one of many consumers | each shard to one consumer in a group |
| Ack | per message, then deleted | consumer commits an offset |
| Order | not guaranteed across consumers | strict within a shard |
| Replay | no | yes, within retention |
| Good for | task queues, async RPC, uneven job lengths | derived data, event pipelines, many independent readers |

With a log, parallelism equals the number of shards, and one slow message blocks its shard (head-of-line blocking). With a queue, you can add consumers freely but lose ordering and history.

**Logs are everywhere.** A partitioned log is the same structure as a database replication log or an LSM-tree's write-ahead log. Appending to a shared log in an agreed order is consensus (Ch 10).

**Where streams come from.** User activity, sensors, market data feeds, and database changes.

**Change data capture.** Read the database's replication log (Postgres WAL via logical decoding, MySQL binlog, MongoDB change streams) and publish each change as an event. Debezium is the usual tool. Consumers keep derived systems (Elasticsearch, Redis, a warehouse) in sync without dual writes from the app. Dual writes race and partially fail, and CDC avoids both problems because the database's own commit order is the source.

**Event sourcing.** The app stores immutable domain events (`RideRequested`, `DriverAssigned`) as the source of truth and derives current state from them. CDC is low-level and implicit. Event sourcing is explicit and is part of the app's design.

**Log compaction.** Keep only the latest value per key, so a topic can hold a full copy of a table indefinitely and a new consumer can rebuild state by reading it from offset 0.

**What stream processors do:**
- *Complex event processing*: detect patterns, such as three failed payments from one card in 5 minutes.
- *Stream analytics*: windowed aggregates such as rides per city per minute, or p99 latency.
- *Materialized views*: keep a cache, search index or counter table up to date.

**Time.** *Event time* is when it happened on the device. *Processing time* is when your job saw it. They diverge because of network delays, offline phones, consumer lag and redeploys. Windows (tumbling, hopping, sliding, session) should use event time. **Late (straggler) events** arrive after a window seemed done. A **watermark** is the processor's estimate that no earlier events remain. After it passes you either drop late events, or emit a correction for the window. Mobile clocks are also unreliable, so record the device time, the device send time and the server receive time, and use them to estimate the clock offset.

**Three joins:**
- *Stream-stream*: match related events within a time window (search followed by click within 30 min). Both sides are buffered in state.
- *Stream-table*: enrich each event with the current row from a table, kept as a local copy fed by the table's changelog rather than by a remote query per event.
- *Table-table*: two changelogs joined into a continuously updated materialized view of the join.

**Fault tolerance.** You cannot discard all output and rerun as batch does, because the job never ends. Options:
- *Microbatching* (Spark Structured Streaming): treat small time slices as tiny batch jobs.
- *Checkpointing* (Flink): periodic consistent snapshots of operator state and input offsets. On failure, roll back to the snapshot and replay.
- *Transactions* (Kafka transactions): atomically write output records and commit input offsets.
- *Idempotent writes*: make reprocessing harmless, for example by upserting keyed by event id.

"Exactly-once" really means each event's *effect* is applied once, even though processing may happen more than once. Any side effect outside the framework (an HTTP call, an email) needs its own idempotency.

## What changed from the 1st edition

- The chapter moved from 11 to 12. The structure (brokers, databases as streams, processing, time, joins, fault tolerance) is broadly the same.
- It is now linked explicitly to event-driven architectures, which the new Ch 5 covers as a dataflow style. Queue-style brokers are described as asynchronous RPC.
- The batch chapter it builds on is now based on dataflow engines, so "streaming is batch on unbounded input" maps directly onto Flink and Spark running in both modes.
- The book notes that a log-based broker is a form of consensus, tying back to the reworked Ch 10.

## How it shows up in real systems

**MongoDB change streams** expose the oplog as a resumable stream. Store the resume token with your progress, so a restart continues where it left off:

```ts
const tokenDoc = await db.collection('cursors').findOne({ _id: 'orders-to-search' });
const stream = db.collection('orders').watch([], {
  fullDocument: 'updateLookup',
  ...(tokenDoc ? { resumeAfter: tokenDoc.token } : {}),
});

for await (const change of stream) {
  if (change.operationType === 'delete') {
    await search.delete(String(change.documentKey._id));      // idempotent
  } else if ('fullDocument' in change && change.fullDocument) {
    await search.upsert(String(change.documentKey._id), change.fullDocument); // idempotent
  }
  await db.collection('cursors').updateOne(
    { _id: 'orders-to-search' }, { $set: { token: change._id } }, { upsert: true },
  );
}
```

Writes are applied before the token is saved, so a crash causes replays and never gaps. The upserts make those replays harmless.

**Kafka.** Key by entity (`paymentId`, `driverId`) so all events for one entity stay ordered in one partition. Consumer groups give parallelism up to the partition count. Use `enable.idempotence` on producers and transactions for read-process-write. Compacted topics serve as table changelogs.

**Postgres.** Logical replication slots feed Debezium. A stuck consumer makes the slot hold WAL and can fill the disk, so monitor slot lag.

**Redis Streams** offer a small log with consumer groups and per-message acks, a hybrid of both broker styles. They work well for modest volume, but they live in memory, so cap the length.

**Flink/Spark.** Flink for event-time windows, large keyed state and low latency. Spark Structured Streaming when the team already runs Spark batch.

**Payments.** Outbox table → CDC → Kafka → ledger, notification and analytics consumers, each idempotent on `eventId`. Fraud rules are CEP over card and device streams.

**Ride-hailing.** Driver location pings flow into a stream keyed by geo cell. A stream-table join enriches ride requests with driver state. Surge pricing is a windowed aggregate of demand vs supply per cell, by event time with a short allowed lateness.

## Interview angles

- **Kafka vs SQS/RabbitMQ.** Answer with ordering, replay, number of independent consumers, and per-message vs per-shard acknowledgement, not brand preference.
- **"How do you keep Elasticsearch in sync with Mongo/Postgres?"** Strong answer: CDC or outbox, not dual writes. Idempotent upserts, a resume token or offsets, and a full reindex path from a snapshot plus replay.
- **Exactly-once.** Say plainly that delivery is at-least-once and effects are made exactly-once through idempotency keys, transactional offset commits or dedupe tables. Name where the boundary of the guarantee ends.
- **Late data.** Explain event time, watermarks and allowed lateness, and what the business wants: a correct but late answer, or a fast one that is corrected later.
- **Ordering.** Ordering exists only within a partition. Choose keys accordingly, and plan for hot partitions.

## Questions to check yourself

1. When would you choose a queue-style broker over Kafka?
Answer: For task queues where each job goes to one worker, order does not matter, jobs vary in length, and nobody needs to replay old messages.

2. Why is CDC safer than having the app write to both the DB and the search index?
Answer: Dual writes can race (different orders on each system) and partially fail. CDC follows the database's commit order and retries from the log.

3. What does log compaction give you?
Answer: The latest value for every key kept indefinitely, so the topic is a full copy of a table that a new consumer can rebuild from.

4. Event time vs processing time: which should a "rides per minute" dashboard use, and why?
Answer: Event time, so delayed or replayed events count toward the minute they actually happened rather than when the job saw them.

5. What is a watermark?
Answer: The processor's estimate that all events up to a certain event time have arrived, used to decide when to close a window.

6. Describe a stream-table join and how the table side is kept local.
Answer: Each event is enriched with the current row for its key. The table is a local state store fed by the table's changelog stream, so no remote lookup is needed per event.

7. Kafka transactions give exactly-once for read-process-write within Kafka. What do they not cover?
Answer: Side effects outside Kafka, such as HTTP calls, emails or writes to another database. Those need idempotency keys.

8. In the change stream code, why is the resume token saved after applying the change?
Answer: A crash then causes a replay of the last change rather than a skipped one, and the idempotent upsert makes the replay harmless.
