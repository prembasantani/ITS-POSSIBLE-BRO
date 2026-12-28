---
id: sd-ddia-ch11
track: system-design
module: DDIA
order: 20
title: DDIA Ch 11: Stream Processing
summary: Event streams, log-based brokers like Kafka, change data capture, event sourcing, stream joins, windows, and exactly-once semantics.
---

## Chapter in one paragraph

Batch processing assumes the input is bounded, but real data arrives continuously. Stream processing handles unbounded input by processing events shortly after they happen. The chapter first covers how events are transmitted: direct messaging, traditional message brokers (RabbitMQ, ActiveMQ) that delete messages once acknowledged, and log-based brokers (Kafka, Kinesis) that append messages to a partitioned, replicated log that consumers read at their own offsets. It then argues that a database's write stream is itself an event stream, which leads to change data capture (CDC) and event sourcing as ways to keep derived systems (caches, search indexes, warehouses) in sync with a source of truth. Finally it covers processing streams: complex event processing, analytics, materialised views, reasoning about time (event time vs processing time, windows, late events), the three kinds of stream joins, and how frameworks achieve fault tolerance with exactly-once effects through checkpointing, transactions and idempotence.

## Key ideas

**Events.** A small, immutable, timestamped record of something that happened. A producer writes it once; many consumers may process it. Related events are grouped into a topic or stream.

**Messaging trade-offs.** Two questions decide a messaging system's behaviour: what happens if producers are faster than consumers (drop messages, buffer in a queue, or apply backpressure), and what happens if nodes crash (are messages lost?).

**Traditional message brokers (AMQP/JMS style).** Messages are delivered to consumers and deleted after acknowledgement. With several consumers on a queue, messages are *load-balanced*; with topics, they can be *fanned out*. If a consumer crashes before acking, the message is redelivered, possibly to another consumer, which reorders messages. Good when each message is an independent task and order does not matter.

**Log-based brokers.** A topic is a set of partitions, each an append-only log on disk. Producers append; consumers read sequentially and track their *offset*. Order is guaranteed within a partition. Parallelism comes from partitions: each partition is consumed by one consumer in a group, so the number of partitions caps parallelism, and one slow message blocks its partition (head-of-line blocking). Messages are retained by time or size (often days), so a consumer can fall behind without affecting others, and you can *replay* old messages by resetting offsets, which makes experimentation and recovery easy, similar to batch processing.

**Databases and streams.** Replication logs are streams of database writes. The *dual write* problem: if application code writes to the database and then to a cache or search index separately, race conditions and partial failures leave them inconsistent (two writes arrive in different orders at the two systems, or one write fails).

**Change data capture (CDC).** Read the database's replication log (Postgres logical decoding, MySQL binlog, MongoDB change streams / oplog) and publish each change as an event. The database is the leader and the derived systems are followers that apply changes in the same order. Start from a consistent snapshot plus the log position at which it was taken. *Log compaction* (keep only the latest value per key) lets a new consumer rebuild full state from the topic alone.

**Event sourcing.** The application stores immutable domain events ("SeatReserved", "PaymentCaptured") as the source of truth, rather than current state. Current state is derived by replaying events. Events capture intent better than low-level row changes, and history is preserved for audits. Commands are validated first; once accepted, they become facts that cannot be rejected. Snapshots of state avoid replaying everything on startup.

**State, streams and immutability.** Current state is the integral of the event stream over time; the stream is the derivative of state. Immutable logs make it easy to derive several read-optimised views from the same events (*CQRS*: separate the write form from the read form), and make debugging easier. Limits: high update rates on small data create very long histories; and sometimes data must be truly deleted (GDPR, legal reasons), which is hard with immutable logs (crypto-shredding, excision).

**Uses of stream processing.** Writing to a database, cache or index; pushing notifications to users; producing new output streams. Examples: fraud detection, trading, monitoring. *Complex event processing* stores queries and looks for patterns of events. *Stream analytics* computes aggregates over windows (rates, rolling averages), sometimes with probabilistic structures (HyperLogLog, Bloom filters). *Maintaining materialised views* keeps derived state up to date. *Searching streams* matches documents against stored queries.

**Reasoning about time.** *Event time* (when it happened, set by the producer) vs *processing time* (when the processor saw it). Using processing time gives wrong results when consumers lag or restart. Events arrive out of order and late, for example from a phone that was offline. You can never be sure all events for a window have arrived; you either ignore stragglers (and track how many) or publish corrections. A device's clock may be wrong, so log the device time of the event, the device time of sending, and the server time of receipt, then estimate the offset.

**Window types.** *Tumbling* (fixed, non-overlapping, e.g. each minute), *hopping* (fixed length with overlap, e.g. 5-minute windows every minute), *sliding* (all events within some interval of each other), and *session* (grouped by user activity, closing after a period of inactivity).

**Stream joins.**
- *Stream-stream (window) join*: match events from two streams within a time window, such as search events and click events with the same session ID within an hour. The processor keeps state for both sides.
- *Stream-table join (enrichment)*: enrich each event with data from a table, such as adding user profile data to activity events. Keep a local copy of the table, updated via its CDC stream, instead of querying a remote database per event.
- *Table-table join (materialised view maintenance)*: both inputs are changelogs; the output is a continuously updated join, such as Twitter timelines built from tweets and follows.
- Joins depend on the relative order of events across streams. If ordering is not deterministic, results are not either (a *slowly changing dimension* problem, solved by versioning the joined record).

**Fault tolerance and exactly-once.** You cannot wait until a stream "finishes" to commit output. Techniques: *microbatching* (Spark Streaming, one-second batches) and *checkpointing* (Flink periodically snapshots operator state and input positions). Both give exactly-once inside the framework, but external side effects need more. *Atomic commit* across output, state and offsets (Kafka transactions, Google Dataflow) or *idempotent writes* (store the offset with the output, or use a deduplication key) give *effectively-once* results. After a failure, state is rebuilt from a local store replicated to a changelog, or from replaying input.

## How it shows up in real systems

- **Kafka** is the canonical log-based broker: partitions, consumer groups, offsets, retention, and compacted topics. Idempotent producers plus transactions give exactly-once read-process-write within Kafka. Kafka Streams and ksqlDB provide windows and stream-table joins.
- **MongoDB change streams** expose the oplog as an ordered event stream with resume tokens, which is CDC. Typical uses: sync to Elasticsearch, invalidate Redis cache entries, or feed Kafka through the MongoDB Kafka Connector. Debezium does the same for Postgres and MySQL.
- **Transactional outbox**: in the same MongoDB or Postgres transaction that updates business data, insert an event into an `outbox` collection; a relay (or CDC) publishes it to Kafka. This solves the dual-write problem without 2PC.
- **Redis Streams** offer a lighter log with consumer groups and acknowledgements; Redis pub/sub is fire-and-forget with no persistence.
- **Payments**: events like `PaymentAuthorized`, `PaymentCaptured`, `RefundIssued` form an event-sourced ledger. Consumers (notifications, accounting, fraud) must be idempotent, keyed by payment ID, because brokers deliver at least once. Real-time fraud detection uses windowed aggregates (number of cards used from one device in 10 minutes).
- **Ride-hailing**: driver location updates flow through Kafka partitioned by driver or city cell; a stream processor maintains the live supply map; surge pricing is a tumbling-window aggregate of requests vs available drivers per area, computed on event time.

## Interview angles

- *"Kafka or RabbitMQ (or SQS)?"* A strong answer compares log retention and replay, ordering per partition, consumer groups and throughput (Kafka) against per-message acknowledgement, routing flexibility, delayed and priority messages, and simpler task-queue semantics (RabbitMQ/SQS).
- *"How do you keep the search index and cache in sync with the database?"* Reject dual writes, propose CDC or the outbox pattern, and explain ordering and replay from a snapshot.
- *"How do you get exactly-once processing?"* Explain that delivery is at least once, and exactly-once effects come from idempotent consumers (dedupe by event ID, upserts, storing offsets atomically with results) or Kafka transactions within Kafka.
- *"Compute the number of rides requested per city per minute in real time."* Partition by city, tumbling windows on event time, watermarks for lateness, and a policy for late events.
- *"How would you order events for one entity?"* Partition by entity ID so they share a partition; note that adding partitions breaks the mapping.

## Questions to check yourself

1. How does a log-based broker differ from a traditional message queue?
Answer: It appends messages to a retained, partitioned log and consumers track offsets, so messages are not deleted on ack, ordering per partition is preserved, and consumers can replay. Traditional brokers delete messages after acknowledgement and load-balance individual messages.

2. What limits consumer parallelism in Kafka?
Answer: The number of partitions. Each partition is read by at most one consumer in a group.

3. What is the dual-write problem?
Answer: Writing separately to the database and to another system (cache, index, queue) can leave them inconsistent because of failures between writes or concurrent writes arriving in different orders.

4. How does change data capture solve it?
Answer: Only the database is written by the application; changes are read from its replication log in commit order and applied to derived systems, so they all see the same order.

5. What is the difference between CDC and event sourcing?
Answer: CDC extracts low-level row changes from a mutable database. Event sourcing stores high-level, immutable domain events designed by the application as the source of truth.

6. Why is processing time a bad basis for windowed aggregates?
Answer: Delays, consumer restarts and backlogs shift when events are processed, so counts per window would be wrong. Event time reflects when things actually happened.

7. Name the four window types.
Answer: Tumbling, hopping, sliding, and session windows.

8. How should a stream-table join get the table data?
Answer: Keep a local copy of the table inside the stream processor, kept up to date by consuming the table's changelog, instead of making a remote query per event.

9. How do you make a consumer effectively exactly-once when the broker delivers at least once?
Answer: Make processing idempotent, for example by recording processed event IDs or offsets in the same transaction as the output, or using upserts keyed by event ID.

10. What is the transactional outbox pattern?
Answer: Write the event to an outbox table in the same local transaction as the business change, then publish it from the outbox to the broker asynchronously, so the event is published if and only if the change committed.
