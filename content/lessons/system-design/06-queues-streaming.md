---
id: sd-queues-streaming
track: system-design
module: Quick revision
order: 6
title: Message Queues and Event Streaming
summary: Queues vs logs, delivery semantics, Kafka partitioning and ordering, SQS, and the transactional outbox.
---

## Why it matters

Asynchronous messaging appears in nearly every senior design: decoupling services, absorbing spikes, fan-out, and building pipelines. Interviewers probe the details quickly: what happens when a consumer crashes mid-message, how you keep ordering per entity, how you avoid publishing an event for a transaction that rolled back, and how you handle a poison message. "Put Kafka in the middle" without these answers reads as surface-level.

## Core concepts

### Queue vs log

| | Queue (SQS, RabbitMQ, BullMQ) | Log (Kafka, Kinesis, Pulsar) |
|---|---|---|
| Model | Message delivered to one consumer, then deleted | Append-only, retained; consumers track offsets |
| Replay | No (once acked, gone) | Yes, rewind offsets within retention |
| Ordering | None (SQS standard) or per group (SQS FIFO, 300 msg/s per group without batching) | Per partition |
| Fan-out | Needs SNS/exchange to many queues | Many consumer groups read the same topic |
| Scaling consumers | Add consumers freely | Max parallelism per group = number of partitions |
| Best for | Task/job distribution, per-message retries, delays | Event streams, CDC, analytics, multiple independent consumers |

### Delivery semantics

- **At-most-once**: ack before processing. Crash means loss. Acceptable for metrics sampling.
- **At-least-once**: process, then ack. Crash before ack means redelivery. This is the practical default; consumers must be idempotent.
- **Exactly-once**: Kafka offers exactly-once *within Kafka* (idempotent producer + transactions + `read_committed` consumers) for read-process-write pipelines inside Kafka. Once you touch an external system (DB, email, payment API), you get exactly-once *effects* only by combining at-least-once delivery with idempotent processing.

Idempotent consumer: store processed message IDs (or a natural business key) in the same DB transaction as the side effect, with a unique constraint. A redelivered message hits the constraint and is skipped.

### Kafka essentials

- **Topic** split into **partitions**; each partition is an ordered log replicated to `replication.factor` brokers (usually 3).
- **Producer** picks the partition by key hash. Same key, same partition, so ordering per key (per order ID, per account).
- **Consumer group**: each partition is consumed by exactly one consumer in the group. 12 partitions and 20 consumers means 8 are idle.
- **Durability**: `acks=all` with `min.insync.replicas=2` and RF 3 means an acknowledged write survives one broker loss. Enable `enable.idempotence=true` so producer retries don't duplicate.
- **Offsets**: commit after processing (at-least-once). Auto-commit on a timer can commit messages you haven't processed yet.
- **Retention**: by time or size (7 days default). Compacted topics keep the latest value per key, useful for state snapshots.
- **Rebalances**: when consumers join or leave, partitions move. Processing pauses; long processing can exceed `max.poll.interval.ms` and trigger a rebalance loop. Keep per-message work short or use cooperative rebalancing.

Rough capacity: a partition handles about 10 MB/s of writes. 200k msgs/s at 1 KB = 200 MB/s, so at least 20 partitions; pick 2-3x headroom (48-64) because increasing partitions later changes key-to-partition mapping and breaks per-key ordering during the transition.

### SQS essentials

- Standard queues: near-unlimited throughput, at-least-once, best-effort ordering.
- FIFO queues: ordering per `MessageGroupId`, deduplication within 5 minutes by `MessageDeduplicationId`.
- **Visibility timeout**: a received message is hidden for N seconds; if not deleted in time, it reappears. Set it above your worst-case processing time, or extend it while working.
- **DLQ** via redrive policy after `maxReceiveCount` attempts.

### Retries, backoff and DLQs

A poison message (bad payload, bug) retried forever blocks a Kafka partition, since ordering means the consumer cannot skip ahead. Patterns:

- Retry in-process a few times with exponential backoff.
- Then publish to a retry topic (`orders.retry.1m`, `orders.retry.10m`) and commit the original offset.
- After N attempts, publish to a DLQ topic with the error, alert, and provide a replay tool.
- Distinguish **transient** errors (timeouts, 503) from **permanent** ones (validation). Send permanent ones straight to the DLQ.

If strict per-key ordering matters, moving one message to a retry topic lets later messages for the same key overtake it. Either accept that, or park the whole key until the failed message is resolved.

### Backpressure

Queues absorb spikes but hide overload. Monitor **consumer lag** (Kafka) or **queue depth and age of oldest message** (SQS) and autoscale consumers on it. Protect downstream systems with a concurrency limit per consumer, since a burst of 1 M messages will otherwise turn into 1 M DB writes as fast as you can scale.

### The dual-write problem and the outbox

Code that does `await db.save(order); await kafka.send(event);` can commit the DB and fail the publish (event lost) or publish and then fail to commit (phantom event). Fix with a **transactional outbox**:

1. In the same DB transaction, write the business row and an `outbox` row.
2. A relay reads unpublished outbox rows and publishes them, then marks them published.
3. Consumers are idempotent because the relay can publish twice (crash between publish and mark).

The relay can poll (simple, works with Mongo and Postgres) or tail the transaction log with CDC (Debezium), which gives lower latency and no polling load.

## Worked example

Outbox with Postgres and KafkaJS. Order creation and event are atomic; the relay publishes in order and is safe to run as multiple replicas thanks to `FOR UPDATE SKIP LOCKED`.

```ts
import { Pool, PoolClient } from 'pg';
import { Kafka } from 'kafkajs';

const pool = new Pool();
const producer = new Kafka({ brokers: process.env.KAFKA_BROKERS!.split(',') })
  .producer({ idempotent: true, maxInFlightRequests: 1 });

// 1. Business write + outbox row in one transaction.
export async function createOrder(order: { id: string; userId: string; totalMinor: number }) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      'INSERT INTO orders (id, user_id, total_minor, status) VALUES ($1, $2, $3, $4)',
      [order.id, order.userId, order.totalMinor, 'created'],
    );
    await client.query(
      `INSERT INTO outbox (aggregate_id, topic, payload) VALUES ($1, $2, $3)`,
      [order.id, 'orders.created', JSON.stringify(order)],
    );
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}

// 2. Relay: claim a batch, publish, mark published, all while holding row locks.
async function relayOnce(client: PoolClient): Promise<number> {
  await client.query('BEGIN');
  try {
    const { rows } = await client.query(
      `SELECT id, aggregate_id, topic, payload FROM outbox
        WHERE published_at IS NULL
        ORDER BY id
        LIMIT 100
        FOR UPDATE SKIP LOCKED`,
    );
    for (const r of rows) {
      await producer.send({
        topic: r.topic,
        messages: [{ key: r.aggregate_id, value: r.payload, headers: { eventId: String(r.id) } }],
      });
    }
    if (rows.length) {
      await client.query('UPDATE outbox SET published_at = now() WHERE id = ANY($1)', [
        rows.map(r => r.id),
      ]);
    }
    await client.query('COMMIT');
    return rows.length;
  } catch (e) {
    await client.query('ROLLBACK'); // rows unlock and will be retried; consumers dedupe by eventId
    throw e;
  }
}

export async function runRelay(): Promise<never> {
  await producer.connect();
  const client = await pool.connect();
  for (;;) {
    try {
      const n = await relayOnce(client);
      if (n === 0) await new Promise(r => setTimeout(r, 200));
    } catch {
      await new Promise(r => setTimeout(r, 1000));
    }
  }
}
```

Points to explain:

- Keying by `aggregate_id` keeps all events for one order on one partition, in order.
- `SKIP LOCKED` lets several relay instances share work without double-claiming rows. Note that with multiple relays, global ordering across rows is lost; per-aggregate ordering holds only if one relay handles a given aggregate at a time. With one active relay (simplest) ordering is preserved.
- A crash after `send` but before `COMMIT` republishes those rows. The `eventId` header lets consumers dedupe.
- Clean up published rows with a periodic delete or partition drop, or the table grows forever.

Idempotent consumer side (sketch): in one transaction, `INSERT INTO processed_events(event_id) VALUES ($1) ON CONFLICT DO NOTHING`; if zero rows inserted, skip; else apply the side effect and commit; then commit the Kafka offset.

## Trade-offs

| Decision | Gain | Cost |
|---|---|---|
| Kafka | Replay, multiple consumers, high throughput, ordering per key | Operational weight, partition planning, rebalances |
| SQS | Zero ops, per-message retry and DLQ, elastic | No replay, limited ordering (FIFO throughput limits) |
| Redis/BullMQ | Simple, great for jobs in a Node stack, delays and priorities | Durability depends on Redis persistence; not for event history |
| Outbox via polling | Simple, works on any DB | Polling load, latency of the poll interval |
| Outbox via CDC | Low latency, no polling | Debezium/Kafka Connect to operate |
| More partitions | Parallelism | More files/leaders, longer rebalances, harder to change later |

## Common mistakes

- Claiming exactly-once delivery end to end. Say at-least-once plus idempotency.
- Dual writes to DB and broker without an outbox.
- Auto-committing offsets before processing finishes.
- No DLQ, so a poison message blocks a partition forever.
- More consumers than partitions, expecting more throughput.
- Using a random key (or no key) where per-entity ordering matters.
- Visibility timeout shorter than processing time on SQS, causing duplicate processing in a loop.
- Treating the queue as infinite. Lag grows silently until data ages out of retention.

## Practice

1. **Estimate.** An event stream peaks at 150k events/s, 800 bytes each, retained 7 days, RF 3. Partitions needed at 10 MB/s each, and total disk. (120 MB/s, so 12 partitions minimum, choose about 36; 120 MB/s x 604,800 s = 72.6 TB, x3 = about 218 TB.)
2. **What breaks if** the consumer processes a payment event, calls the bank API, and crashes before committing the offset?
3. You need ordering per account but one account produces 50 % of traffic. What happens to that partition and what are your options?
4. Design retries for a notification consumer where the SMS provider returns 429 for 10 minutes during a sale.
5. **Out loud, 5 minutes.** Explain the outbox pattern to an interviewer, including how consumers stay idempotent and how you clean up the outbox table.

## Interview talking points

- "Delivery is at-least-once; every consumer is idempotent via a processed-events table with a unique key in the same transaction as the side effect."
- "Events are keyed by order ID so per-order ordering holds within a partition."
- "To avoid dual writes, the service writes an outbox row in the same transaction and a relay or Debezium publishes it."
- "I'd size partitions from throughput with 2-3x headroom, because repartitioning later breaks key ordering."
- "Transient failures go to delayed retry topics, permanent ones to a DLQ with alerting and a replay tool."
- "Consumer lag is the autoscaling signal and the key alert."
- "Kafka when we need replay and multiple consumers; SQS or BullMQ when it's just a job queue."
