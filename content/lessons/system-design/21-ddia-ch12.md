---
id: sd-ddia-ch12
track: system-design
module: DDIA
order: 21
title: DDIA Ch 12: The Future of Data Systems
summary: Combining specialised tools through derived data and logs, unbundling the database, end-to-end correctness, and the ethics of data.
---

## Chapter in one paragraph

The final chapter steps back and asks how data systems should be built, given that no single tool does everything well. Kleppmann's answer is *data integration through derived data*: pick one system of record, capture its changes as an ordered log, and derive everything else (search indexes, caches, analytics, recommendations) from that log with batch and stream processors. He describes this as *unbundling the database*: the jobs a single database does internally (secondary indexes, materialised views, replication) are spread across specialised systems connected by logs. He then argues that correctness in such systems needs end-to-end thinking. Transactions inside one database are not enough; you need idempotent operations with request IDs carried from the client all the way through, constraints enforced through ordered logs, and auditing to check integrity. He separates *timeliness* (seeing up-to-date data) from *integrity* (no data lost or corrupted), arguing that integrity matters far more and can be kept without expensive coordination. The chapter closes with ethics: predictive analytics, bias, surveillance, privacy and consent.

## Key ideas

**Combining specialised tools.** Every non-trivial application uses several data systems, because each is designed for particular access patterns. The hard part is keeping them consistent. Decide where data is first written (the *system of record*) and which representations are derived from it.

**Logs over distributed transactions.** Two ways to keep systems in sync: distributed transactions (2PC/XA) or derived data via a log (CDC, event sourcing). Distributed transactions give linearizability-style guarantees but are fragile, slow, and poorly supported across heterogeneous systems. Log-based derivation is asynchronous, more loosely coupled, and a fault in one consumer stays contained. The cost is that derived views lag the source, so you get eventual consistency there, but with deterministic, replayable updates.

**Limits of total ordering.** A single totally ordered log needs a single leader for throughput, breaks across geographic regions, and does not fit microservices that each own state. Most systems end up with ordering per partition, plus causality tracking where it matters (for example making sure a "user unfriended X" event is processed before "user posted message" visibility checks).

**Batch and stream together.** Batch reprocesses history; streams handle new events with low latency. Reprocessing makes *schema evolution* easy: build a new view from the whole history alongside the old one, shift reads gradually, and remove the old one later, which is like a railway gauge change done gradually. The *lambda architecture* runs batch and streaming paths side by side; the *kappa architecture* or unified engines (Flink, Beam) use one model for both.

**Unbundling the database.** A database internally maintains indexes and views in sync with base tables. Across a whole organisation, logs and stream processors play the same role: `CREATE INDEX` becomes "start a consumer that reads the log from the beginning and builds a search index". The total system becomes a *federated* set of storage engines connected by dataflow. Federation of reads (one query interface over many stores, like Presto) and unbundling of writes (keeping stores in sync) are two sides of it.

**Designing around dataflow.** Treat application code as functions that transform input streams into derived state (*stream processors*). Instead of a service querying another service's database on every request, subscribe to its change stream and keep a local copy. A currency-conversion service, for example, can consume exchange-rate updates instead of being called per purchase. This trades request latency for local state, and makes the system more resilient to the other service being down.

**Observing derived state.** Derived state can be pushed all the way to clients: the app subscribes to changes instead of polling (like a spreadsheet that recalculates). The write path computes derived data ahead of time; the read path computes on demand. Caches, indexes and materialised views shift the boundary between them.

**End-to-end correctness.** Database transactions do not protect you from application bugs or duplicate submissions. If a user's request times out and they retry, a transaction alone does not prevent a double transfer. The fix is the *end-to-end argument*: the client generates a unique request ID, and it is passed through every layer down to the database, where a uniqueness constraint ensures it is processed once. TCP deduplication or transactions in the middle do not solve this; only the endpoints can.

**Enforcing constraints with logs.** A uniqueness constraint (usernames, seats, balances) needs consensus in general, but you can get it from a log: route all requests for a given key to the same partition, and a single-threaded processor decides in log order. Multi-partition operations (a transfer between two accounts) can be split into stages: log the request with its ID, then derive debit and credit instructions to each account's partition, and each step is idempotent by request ID. This gives atomicity without a distributed transaction.

**Timeliness vs integrity.** *Timeliness* means users see up-to-date state; violations are temporary (stale reads). *Integrity* means no corruption, no loss, no contradictions; violations are permanent and need manual repair. In many businesses, integrity is essential while timeliness can be relaxed: a bank statement can lag, but the money must add up. Event-based, idempotent pipelines preserve integrity without synchronous coordination. Some constraints can even be *checked after the fact* and fixed with *compensating transactions* (overbooked flights, oversold stock, apologies), when the cost of an occasional violation is lower than the cost of strict coordination.

**Coordination-avoiding systems.** Combining dataflow with idempotence and after-the-fact checks lets systems keep integrity across regions without synchronous cross-region coordination, giving better performance and availability.

**Trust, but verify.** Hardware and software do have bugs (corrupted disks, database bugs, broken isolation). Systems should *audit* themselves: periodically check that derived data matches the source and that invariants hold, the way financial auditing works. Event logs and deterministic derivation make audits possible. Cryptographic tools (Merkle trees, signed logs) can make tampering detectable.

**Doing the right thing.** Data is about people. Predictive systems (credit scoring, hiring) can encode and amplify bias, and people affected by algorithmic decisions often have no way to appeal. Tracking for advertising is effectively surveillance. Consent is rarely informed or freely given. Data you hold is a liability as well as an asset: it can be breached or misused by future owners or governments. Engineers should collect only what is needed, delete it when no longer needed, and treat users with respect.

## How it shows up in real systems

- **System of record plus derived views**: a MongoDB or Postgres primary is the source of truth; change streams or Debezium publish to Kafka; consumers update Elasticsearch for search, Redis for hot reads, and a warehouse for analytics. Rebuilding a view means replaying from a snapshot plus the log.
- **Payments**: the client sends an idempotency key (as Stripe's API requires for retries), stored with a unique index next to the payment record. Ledgers are append-only, double-entry and audited: daily reconciliation checks that internal balances match bank settlements. This is the integrity-over-timeliness trade: a dashboard balance may lag, the ledger may not be wrong.
- **Ride-hailing**: trip state changes are events; pricing, driver payouts, receipts and analytics are derived from them. Occasional double assignment or overcharge is caught by after-the-fact checks and fixed with refunds, a compensating action.
- **This app's chat queue** follows the end-to-end argument: the client generates a message ID, the server checks for an existing reply with that ID before calling the AI provider, and a Redis lock prevents concurrent duplicates.
- **Privacy**: GDPR deletion requests are harder in immutable logs and derived stores; teams use crypto-shredding (encrypt per user and delete the key) and track where personal data flows.

## Interview angles

- *"How do you keep many data stores consistent?"* A strong answer names one system of record, rejects dual writes, uses CDC or an outbox to a log, makes consumers idempotent, and explains how to rebuild a derived store by replay.
- *"How do you prevent double charges when the client retries?"* End-to-end idempotency key from the client, a unique constraint in the database, returning the stored result on repeat, and handling concurrent duplicates with a lock or insert-first approach.
- *"Can this constraint be relaxed?"* Interviewers like candidates who ask whether a violation can be detected and compensated (overselling by one item, refunding) instead of always using strict coordination. Distinguish integrity (must never break) from timeliness (can lag).
- *"How do you migrate to a new data model with no downtime?"* Build the new view from history alongside the old one, dual-read and compare, switch traffic gradually, then retire the old view.
- *"What data would you avoid collecting?"* Senior candidates mention data minimisation, retention limits, and access controls, especially for location data in ride-hailing and card data in payments (PCI scope).

## Questions to check yourself

1. What is the difference between a system of record and derived data?
Answer: The system of record holds the authoritative version, where data is first written. Derived data is computed from it (caches, indexes, views) and can be rebuilt if lost.

2. Why does Kleppmann prefer log-based derivation over distributed transactions for integrating systems?
Answer: Logs are loosely coupled, work across heterogeneous systems, contain failures to one consumer, and allow replay. Distributed transactions are fragile, slow, block on coordinator failure, and are poorly supported across different technologies.

3. What does "unbundling the database" mean?
Answer: The features a database provides internally, such as indexes, materialised views and replication, are rebuilt across separate specialised systems connected by logs and stream processors.

4. Why do database transactions alone not prevent a duplicate transfer when a user retries?
Answer: The retry is a new request and a new transaction. Only a request ID generated by the client and checked at the database (unique constraint) recognises it as a duplicate.

5. What is the difference between timeliness and integrity?
Answer: Timeliness is about seeing up-to-date data; violations are temporary. Integrity is about data being correct and complete; violations are permanent. Integrity usually matters more.

6. How can a log enforce a uniqueness constraint without consensus across all nodes?
Answer: Partition requests by the constrained key so all requests for one key go to one log partition, and have a single processor decide each in log order.

7. How can a transfer between accounts on different partitions be atomic without 2PC?
Answer: Log the transfer request once with a unique ID, then derive separate debit and credit events for each account's partition, each applied idempotently by that ID. The request either is in the log or is not.

8. Why should systems audit themselves?
Answer: Hardware and software bugs can silently corrupt data. Regular checks that derived data matches the source and invariants hold catch problems before they spread.

9. Give one ethical concern the chapter raises about data systems.
Answer: Algorithmic decisions can encode bias and leave people with no way to appeal; large-scale tracking amounts to surveillance; and stored data can be breached or misused later.
