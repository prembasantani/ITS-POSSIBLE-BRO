---
id: sd-ddia2-ch13
track: system-design
module: DDIA (2nd ed.)
kind: ddia
order: 22
title: DDIA Ch 13: A Philosophy of Streaming Systems
summary: Systems of record and derived data, unbundling the database, dataflow to the client, and keeping integrity with idempotency and async constraint checks instead of distributed transactions.
---

## Chapter in one paragraph

No single database serves every access pattern, so real applications combine several: an OLTP store, a cache, a search index, a warehouse, an ML feature store. This chapter proposes a way to combine them. Pick a **system of record** for each piece of data, and derive everything else from it through batch jobs and event streams. When derivations are asynchronous and loosely coupled, a failure in one consumer does not spread to the others. Changing an index or a model becomes "deploy new code and reprocess the log". Databases already do this internally with indexes and materialized views, so the chapter describes the architecture as *unbundling the database* into composable parts, with dataflow that can reach all the way to the user's device. For correctness, it argues that you can keep strong integrity without distributed transactions, using end-to-end request IDs for idempotence and constraints checked asynchronously. Clients either wait for the check or proceed and apologise later if it fails. Audits detect corruption, and the chapter notes the overlap between event logs and blockchain techniques.

## Key ideas

**Data integration is the real problem.** The hard part is keeping several specialised systems consistent with each other. Dual writes from application code fail in subtle ways. A single ordered log of changes, consumed by each derived system, gives one source of order.

**Systems of record vs derived data.**
- *System of record*: the authoritative copy. On disagreement, it wins.
- *Derived data*: caches, indexes, denormalised views, aggregates, ML models. They can be rebuilt from the source, so losing one is an outage, not data loss.

Naming which is which for every dataset is a design decision worth writing down.

**Asynchronous derivation isolates faults.** If the search indexer falls behind or crashes, orders still get taken. With synchronous coupling (a distributed transaction across the DB and search), an index outage stops checkout.

**Reprocessing to evolve.** Need a new index layout, a new feature or a fixed bug in a transformation? Run the new code over the full history (batch) or from offset 0 (stream) into a *new* output, check it, then switch readers over. Old and new views can run side by side, so a schema migration becomes gradual and reversible.

**Unbundling the database.** Inside a database, the storage engine, secondary indexes, materialized views and replication log all hang off one write path. Unbundling means building the same thing from separate parts, with the log as the shared write path and each derived store as an index. The part that is missing is a good glue language for these dataflows. Today that glue is Kafka plus Flink, Debezium or custom consumers.

**Observing derived state, end to end.** Derived state can itself be a stream that other consumers subscribe to. Carry this through to the client: the app subscribes to changes instead of polling, keeps a local copy, works offline, and syncs (the sync engines from Ch 6). Write paths and read paths become one dataflow, and caching becomes "keep a materialized view on the device".

**Integrity vs timeliness.** Usually lumped together as "consistency", they are separate:
- *Timeliness*: users see up-to-date state. Violations are temporary and fix themselves.
- *Integrity*: no corruption, no lost or duplicated effects. Violations are permanent until repaired.

Most systems can relax timeliness, but integrity is not negotiable. Event logs with idempotent consumers give integrity without needing everything synchronous.

**End-to-end idempotence.** Exactly-once inside Kafka or inside a database transaction does not protect against a client that retried after a timeout. The fix is a request ID generated at the very start (the client or the edge) and carried through every hop, with deduplication where the effect is applied.

**Constraints, checked asynchronously.** Uniqueness ("one username", "seat not double-sold") needs a single decision per key. Route all requests for a key to one log partition, and have a single consumer decide in order. The client can wait for the decision (synchronous) or continue optimistically and receive a correction. Many businesses already work this way: overbooked flights, out-of-stock refunds, payment reversals. An apology is often cheaper than coordination.

**Coordination avoidance.** Integrity through ordered logs, idempotence and compensation needs little cross-node coordination, so it works across regions and through faults where 2PC would block.

**Trust, but verify.** Hardware and software do corrupt data. Run audits: recompute derived data and compare, check checksums, reconcile totals. Event logs make audits easier because every derived state can be traced to events. Blockchains apply a similar idea (an append-only, verifiable log) under untrusted, decentralised conditions, at a high cost.

## What changed from the 1st edition

- In the 1st edition this material was the first half of Chapter 12, "The Future of Data Systems", together with the ethics section. The 2nd edition gives it its own chapter with a clearer name and moves ethics to Ch 14.
- It adds the idea of carrying dataflow all the way to the user's device for live updates and offline use, connected to the new edition's coverage of sync engines and local-first software in the replication chapter.
- The material on enforcing integrity asynchronously (end-to-end IDs, async constraint checks, apologise-or-wait) is treated as part of the streaming philosophy rather than speculation about the future.

## How it shows up in real systems

**Payments.** The ledger in Postgres is the system of record. An outbox table written in the same transaction feeds Kafka. Consumers build merchant dashboards, send notifications, update risk features and load the warehouse. Each consumer dedupes on `eventId`. The idempotency key from the merchant's API request is the end-to-end request ID:

```ts
// Edge: the merchant sends Idempotency-Key. It flows everywhere as requestId.
async function createPayment(req: { idempotencyKey: string; amountMinor: number; merchantId: string }) {
  return pg.tx(async t => {
    const existing = await t.oneOrNone('SELECT * FROM payments WHERE request_id = $1', [req.idempotencyKey]);
    if (existing) return existing;                              // retry: same answer, no new effect
    const p = await t.one(
      'INSERT INTO payments(request_id, merchant_id, amount_minor, status) VALUES ($1,$2,$3,$4) RETURNING *',
      [req.idempotencyKey, req.merchantId, req.amountMinor, 'created']);
    await t.none('INSERT INTO outbox(event_id, type, payload) VALUES ($1,$2,$3)',
      [req.idempotencyKey, 'PaymentCreated', p]);              // same tx: no dual write
    return p;
  });
}
```

A unique index on `request_id` covers the race where two retries arrive at the same moment.

**Ride-hailing.** Trip events are the record. ETA caches, driver earnings, surge maps and the rider app's live trip screen are all derived. The rider app subscribes to trip state over a WebSocket, and that is dataflow reaching the device. "Driver assigned to one trip" is enforced by routing all commands for a driver to one partition or actor.

**MongoDB.** Change streams turn a collection into a source for derived views (Atlas Search, Redis caches, analytics). Rebuilding a view means a snapshot plus change-stream replay from a stored resume point.

**S3 + Spark.** Batch reprocessing over the raw event archive rebuilds or backfills any derived table, the batch half of the same idea.

**Redis.** Treat it as a derived store: always rebuildable, never the only copy of business data.

**This app.** Lessons in git are the system of record. `catalog.json` is derived, and the phone's SQLite overlay is derived state on the device that works offline.

## Interview angles

- **"How do you keep the cache, search and warehouse consistent with the DB?"** Strong answer: one system of record, outbox or CDC into a log, idempotent consumers, monitoring of lag, and rebuild by replay. Explicitly reject dual writes and 2PC.
- **"Make this flow exactly-once end to end."** Generate the request ID at the client, persist it with a unique constraint at the point of effect, propagate it through events, and dedupe in consumers.
- **Uniqueness at scale.** Partition by the constrained key so one consumer decides in order. Discuss the latency of waiting vs optimistic acceptance with compensation.
- **Migrations.** Explain building a new derived view alongside the old one by reprocessing, comparing, then switching reads. Gradual and reversible.
- **Integrity vs timeliness.** Using these terms precisely, and saying which one your design relaxes, shows senior judgement.

## Questions to check yourself

1. What is the difference between a system of record and derived data?
Answer: The system of record is the authoritative copy. Derived data is computed from it and can be rebuilt, so on disagreement the system of record wins.

2. Why does asynchronous derivation make the whole system more fault-tolerant?
Answer: A slow or failed consumer only delays its own view. It does not block writes to the source or affect other consumers.

3. What does "unbundling the database" mean?
Answer: Building the database's internal features (log, indexes, materialized views) from separate systems connected by an event log, so each can be chosen and scaled independently.

4. Distinguish integrity from timeliness with an example of each being violated.
Answer: Timeliness: a dashboard shows a payment a few seconds late, which fixes itself. Integrity: a payment is charged twice, which stays wrong until someone repairs it.

5. Why is exactly-once inside Kafka not enough for a payment API?
Answer: The client may retry after a timeout, creating a new request that Kafka sees as different. Only an ID from the client, carried end to end and deduped at the effect, prevents a double charge.

6. How can a uniqueness constraint be enforced without a distributed transaction?
Answer: Route all requests for the key to one log partition, and let a single consumer process them in order and accept the first.

7. How would you change the structure of a search index with zero downtime?
Answer: Build a new index by replaying the source (snapshot plus log) with the new code, let it catch up, verify it, switch reads, then retire the old index.

8. Why run audits if you already use transactions and idempotency?
Answer: Bugs, hardware faults and operator errors still corrupt data. Recomputing and reconciling catches what the guarantees assumed would not happen.
