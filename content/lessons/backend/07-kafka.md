---
id: backend-kafka
track: backend
module: Messaging and Runtime
order: 7
title: Kafka in Practice
summary: Partitions, consumer groups, ordering, delivery semantics, retries and the outbox pattern, with KafkaJS code.
---

## Why it matters

Kafka sits behind most event-driven backends at Uber, Flipkart, Razorpay and Paytm: order events, payment state changes, ride location streams, audit logs. Interviewers rarely ask "what is Kafka". They ask "how do you guarantee a payment event is processed exactly once", "what happens to ordering when you add partitions", or "your consumer lag is growing, what do you check". You need to know the log model well enough to reason about those failure modes out loud.

## Core concepts

**Topic, partition, offset.** A topic is split into partitions. Each partition is an append-only log stored on disk; every record gets a monotonically increasing offset within that partition. Kafka does not delete a record when it is read. Retention is by time (`retention.ms`) or size, or by key with **log compaction** (keeps only the latest value per key, useful for changelog topics).

**Keys and ordering.** The producer picks the partition by hashing the key (murmur2 in the Java client and KafkaJS default partitioner). Same key, same partition, so **ordering is guaranteed only within a partition**. If you need all events for `orderId=42` in order, use `orderId` as the key. Adding partitions later changes `hash % numPartitions`, so existing keys move and ordering across the change breaks. Pick a partition count up front with headroom.

**Replication.** Each partition has one leader and followers. The in-sync replica set (ISR) is the followers that are caught up. With `acks=all` the leader waits until every ISR member has the record. Pair it with `min.insync.replicas=2` and replication factor 3 so a write fails loudly rather than being stored on one broker only. `unclean.leader.election.enable=false` stops an out-of-date replica from becoming leader and silently dropping data.

**Consumer groups.** Consumers with the same `groupId` share the partitions of a topic. Each partition is owned by exactly one consumer in the group, so parallelism is capped at the partition count. Six partitions and ten consumers means four idle consumers. Different groups each get the full stream (fan-out).

**Offsets and commits.** A consumer's position is stored in the internal `__consumer_offsets` topic. Committing offset N means "I have processed everything before N". When you commit decides your delivery semantics:

- Commit before processing: **at-most-once**. A crash after commit loses the message.
- Commit after processing: **at-least-once**. A crash before commit means reprocessing. This is the normal default, so handlers must be idempotent.
- **Exactly-once** inside Kafka (read from topic A, write to topic B) uses transactions: the output records and the consumer offsets commit atomically. Side effects outside Kafka (a DB write, an HTTP call) are not covered; there you still need idempotency keys.

**Rebalancing.** When a consumer joins, leaves, or misses heartbeats (`sessionTimeout`), or takes too long between polls (`max.poll.interval.ms` in the Java client), the group coordinator reassigns partitions. With the classic eager protocol every consumer stops during the rebalance. Cooperative sticky assignment (Java client) and the newer KIP-848 consumer protocol move only the partitions that need to move. A slow handler that exceeds the poll interval triggers a rebalance, the partition moves, and another consumer reprocesses the same batch: a classic duplicate storm.

**Idempotent producer.** With `enable.idempotence=true` (default in modern Java clients; `idempotent: true` in KafkaJS) the broker de-duplicates retries using a producer id and per-partition sequence number. This removes duplicates caused by producer retries, not duplicates caused by your application sending twice.

**Retries and DLQ.** Kafka has no per-message ack or redelivery delay like SQS. If one message fails and you do not commit, the whole partition is stuck behind it (head-of-line blocking). The usual design: retry a few times in process, then publish to a retry topic (`orders.retry.1m`) or a dead-letter topic (`orders.dlq`) with the error in headers, commit, and move on.

**Outbox.** Writing to the DB and publishing to Kafka are two systems, so "save order then publish" can lose the event if the process dies in between. The outbox pattern writes the event into an `outbox` table in the same DB transaction as the business change. A relay (polling or CDC with Debezium) publishes outbox rows to Kafka. You get at-least-once publishing with no dual-write gap.

## Worked example

Scenario: a payments service emits `payment.captured` events. The ledger service consumes them and must not double-credit a merchant.

Producer with idempotence and `acks=all` (KafkaJS):

```ts
import {Kafka, CompressionTypes} from 'kafkajs';

const kafka = new Kafka({clientId: 'payments', brokers: ['kafka-1:9092', 'kafka-2:9092']});
const producer = kafka.producer({idempotent: true, maxInFlightRequests: 1});

export async function publishCaptured(paymentId: string, merchantId: string, amountPaise: number) {
  await producer.send({
    topic: 'payment.captured',
    acks: -1, // all in-sync replicas
    compression: CompressionTypes.GZIP,
    messages: [
      {
        key: merchantId, // all events for a merchant stay ordered
        value: JSON.stringify({paymentId, merchantId, amountPaise}),
        headers: {eventId: paymentId},
      },
    ],
  });
}

// call once at startup: await producer.connect();
```

Consumer: at-least-once, idempotent handler, manual commits, DLQ after three attempts.

```ts
import {Kafka} from 'kafkajs';
import {Pool} from 'pg';

const kafka = new Kafka({clientId: 'ledger', brokers: ['kafka-1:9092']});
const consumer = kafka.consumer({groupId: 'ledger', sessionTimeout: 30000});
const dlq = kafka.producer({idempotent: true, maxInFlightRequests: 1});
const db = new Pool();

async function credit(evt: {paymentId: string; merchantId: string; amountPaise: number}) {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    // processed_events has PRIMARY KEY (event_id): a replay inserts nothing
    const r = await client.query(
      'INSERT INTO processed_events(event_id) VALUES ($1) ON CONFLICT DO NOTHING',
      [evt.paymentId],
    );
    if (r.rowCount === 1) {
      await client.query(
        'UPDATE merchant_balance SET paise = paise + $1 WHERE merchant_id = $2',
        [evt.amountPaise, evt.merchantId],
      );
    }
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}

export async function run() {
  await Promise.all([consumer.connect(), dlq.connect()]);
  await consumer.subscribe({topic: 'payment.captured', fromBeginning: false});
  await consumer.run({
    autoCommit: false,
    eachMessage: async ({topic, partition, message, heartbeat}) => {
      const evt = JSON.parse(message.value!.toString());
      let attempt = 0;
      for (;;) {
        try {
          await credit(evt);
          break;
        } catch (err) {
          attempt++;
          if (attempt >= 3) {
            await dlq.send({
              topic: 'payment.captured.dlq',
              messages: [{key: message.key, value: message.value, headers: {error: String(err)}}],
            });
            break;
          }
          await new Promise(r => setTimeout(r, 200 * 2 ** attempt));
          await heartbeat(); // keep group membership during backoff
        }
      }
      const next = (BigInt(message.offset) + 1n).toString();
      await consumer.commitOffsets([{topic, partition, offset: next}]);
    },
  });
}
```

Points to say out loud: the commit is offset + 1 (the next record to read); the dedupe row and the balance update share one DB transaction, so a crash between processing and commit only causes a harmless replay; the key is `merchantId`, so credits for one merchant are serialized.

Inspecting lag from the shell:

```bash
kafka-consumer-groups.sh --bootstrap-server kafka-1:9092 --describe --group ledger
# columns: TOPIC PARTITION CURRENT-OFFSET LOG-END-OFFSET LAG CONSUMER-ID
```

## Trade-offs

- **Kafka vs SQS/RabbitMQ.** Kafka gives replay, ordering per key, high throughput and many independent consumers. It costs operational effort, no per-message delays, and head-of-line blocking per partition. SQS is simpler for task queues where each job is independent.
- **More partitions** mean more parallelism, but also more open files, longer leader elections, and more rebalance work. Tens to low hundreds per topic is normal; thousands needs a reason.
- **Kafka transactions vs idempotent consumers.** Transactions give exactly-once for Kafka-to-Kafka pipelines (stream processing). For Kafka-to-database, a dedupe table or upsert is simpler and also covers the DB side.
- **Outbox polling vs CDC.** Polling is easy to build but adds DB load and latency. Debezium tails the WAL/binlog with low latency but adds Kafka Connect to operate.
- **Large messages.** Kafka's default max is around 1 MB. Store big payloads in S3 and send a pointer (claim-check pattern).

## Common mistakes

- Assuming global ordering across a topic. It exists only per partition.
- Using a random key or no key for events that must be ordered per entity.
- Auto-commit with async work: KafkaJS auto-commits after `eachMessage` resolves, but if you fire-and-forget work inside it, the offset is committed before the work finishes.
- Slow handlers that exceed session or poll timeouts, causing rebalance loops and duplicates.
- Retrying a poison message forever and blocking the partition.
- Treating `idempotent: true` as end-to-end exactly-once.
- Increasing partitions on a keyed topic without planning for the reshuffle of keys.

## Practice

1. Run a single-broker Kafka with Docker (`apache/kafka` image), create a topic with 3 partitions, and run two KafkaJS consumers in one group. Kill one and watch the partition reassignment in the logs.
2. Produce 1,000 messages with keys `user-1`..`user-10`. Verify per-key ordering in the consumer, then show that order across keys is not preserved.
3. Make your handler throw for one specific message and implement a retry topic with a 1-minute delay plus a DLQ. How do you replay the DLQ after a fix?
4. Design the outbox table and relay for an order service. What columns do you need, and how do you avoid publishing the same row twice from two relay instances?
5. Explain on paper why "exactly-once" breaks when the handler sends an email.

## Interview talking points

- "Ordering is per partition, so I key by the entity whose events must be ordered, like orderId or merchantId."
- "Default to at-least-once with idempotent consumers: a dedupe table or natural upsert keyed by event id."
- "Exactly-once in Kafka means transactional read-process-write between topics. External side effects still need idempotency."
- "To avoid the dual-write problem I use the outbox pattern, with CDC if latency matters."
- "Consumer parallelism is capped by partition count; I size partitions for peak throughput per consumer with headroom."
- "For lag I check per-partition lag, a hot partition from a skewed key, slow downstream calls, and rebalance churn."
- "acks=all with min.insync.replicas=2 and RF=3 survives one broker loss without losing acknowledged writes."
