---
id: sd-ddia2-ch05
track: system-design
module: DDIA (2nd ed.)
kind: ddia
order: 14
title: DDIA Ch 5: Encoding and Evolution
summary: JSON vs Protocol Buffers vs Avro, backward and forward compatibility, rolling upgrades, and how data flows through databases, APIs, workflows and message brokers.
---

## Chapter in one paragraph

Data in memory must be turned into bytes to be stored or sent, and the format you choose decides how easily the system can change. Because rolling upgrades mean old and new code run side by side, every piece of data must be readable by newer code (backward compatibility) and tolerated by older code (forward compatibility). The chapter compares language-specific serialisation (avoid it), textual formats such as JSON, XML and CSV (universal but vague about types), and binary schema-driven formats such as Protocol Buffers and Avro (compact, with clear evolution rules). It then looks at the places data flows: databases, REST and RPC calls, durable workflow engines, and event-driven systems built on message brokers or actors.

## Key ideas

**Rolling upgrades** replace the old version node by node, in small batches. They avoid downtime and make bad releases easier to catch and roll back. They also guarantee mixed versions in production, on servers and especially on mobile clients that update slowly.

**Two directions of compatibility.** Backward: new code reads data written by old code (usually easy, you know the old format). Forward: old code reads data written by new code (harder, old code must ignore what it does not understand). A classic bug: old code reads a record with a new field, updates it, and writes it back without the new field, silently dropping data.

**Language-specific formats** (Java Serializable, Python pickle) tie you to one language, are often slow and verbose, have weak versioning, and deserialising untrusted input can execute arbitrary code.

**JSON, XML, CSV.** Human-readable and everywhere, but: JSON does not distinguish integers from floats, and numbers above 2^53 lose precision in JavaScript (Twitter had to send IDs as strings for this reason). There is no binary type, so bytes are Base64-encoded (about 33% larger). CSV has no schema at all. JSON Schema adds validation, but its open/closed content model and conditional rules make compatibility hard to reason about.

**Protocol Buffers.** You define a schema; each field has a tag number and type. The encoding stores tags, not names, so it is compact. Rules: never reuse or change a tag number; you can add fields with new tags (old code skips unknown tags); you can remove only optional fields and must reserve their tags. Renaming a field is safe because names are not on the wire.

**Avro.** No tag numbers. The writer's schema and the reader's schema can differ; the library resolves them by field name, filling defaults for missing fields. You can add or remove a field only if it has a default. The reader must know the exact writer's schema, so you store it in the file header, or send a schema version ID that points into a schema registry. Avro is well suited to generating schemas from database tables and to large files of records.

**Why schemas are worth it:** compact encoding, documentation that cannot go stale, compile-time types through code generation, and automatic compatibility checks before deploy.

**Dataflow through databases.** A writer encodes and a later reader decodes, maybe years later. Data outlives code: a column added today sits alongside rows written five years ago. Migrations that rewrite every row are expensive, so most databases let old rows lack new columns and fill a default on read. Backups and warehouse exports are a good time to normalise to the latest schema (for example into Parquet).

**Dataflow through services.** REST over HTTP with JSON, described by OpenAPI, is the default for public APIs. RPC frameworks such as gRPC (Protocol Buffers over HTTP/2) are common internally. A network call is not a local function call: it can time out with unknown outcome, retries can duplicate effects (so you need idempotency), latency varies widely, and arguments must be encoded. Load balancers, service discovery and service meshes route calls. Version APIs explicitly (URL, header or field-level evolution), since you cannot force every client to upgrade.

**Durable execution and workflows.** Workflow engines such as Temporal run multi-step processes (charge card, reserve stock, send email) and record each step's result in a log. If a worker crashes, the workflow replays from the log and skips completed steps, giving effectively exactly-once execution of the workflow logic. This requires workflow code to be deterministic and makes changing that code a compatibility problem in its own right.

**Event-driven dataflow.** Producers send messages to a broker (Kafka, RabbitMQ, SQS); consumers process them asynchronously. Benefits: buffering when consumers are slow, redelivery after crashes, decoupling producers from consumers, fan-out to many consumers. Messages are just bytes, so the same compatibility rules apply, often enforced by a schema registry. Distributed actor frameworks (Akka, Orleans) also pass encoded messages and face the same issues during rolling upgrades.

## What changed from the 1st edition

The 1st edition's Chapter 4 covered Thrift, Protocol Buffers and Avro in detail. The 2nd edition trims Thrift, updates the RPC discussion around gRPC and service meshes, adds more on JSON Schema's compatibility pitfalls, and adds a new section on durable execution and workflow engines. Event-driven architecture and message brokers are framed as a dataflow mode alongside databases and services.

## How it shows up in real systems

- **MongoDB:** schema-on-read means every document version you ever wrote may still exist. Use a `schemaVersion` field, make readers tolerate missing fields, and migrate lazily on write or with a background job. BSON has typed integers, decimals and dates, which avoids JSON's number problems; keep money as `Decimal128` or integer paise, never doubles.
- **Postgres:** adding a nullable column or one with a constant default is quick in modern versions. Use expand-and-contract migrations: add the new column, write to both, backfill, switch reads, then drop the old column in a later release.
- **Kafka:** Confluent Schema Registry stores Avro, Protobuf or JSON Schema definitions and rejects incompatible changes based on a configured mode (BACKWARD, FORWARD, FULL). Each message carries a schema ID.
- **Redis:** cached values are encoded JSON. During a deploy, old and new pods read each other's cache entries. Version your cache keys (`user:v2:123`) when the shape changes.
- **Cloud:** S3 data lakes usually store Parquet or Avro so schemas travel with the data.
- **Payments:** webhook payloads to merchants must stay backward compatible for years. Razorpay and Stripe add fields but rarely remove them, and use versioned APIs.
- **Mobile apps** (including ride-hailing driver apps) stay on old versions for months, so the server must keep accepting old request shapes.

## Interview angles

- **"How do you change an API without breaking clients?"** Add optional fields, never change the meaning of existing ones, version breaking changes, monitor old-version traffic before removing support.
- **"How do you roll out a database schema change with zero downtime?"** Describe expand-and-contract and why code and schema changes are deployed in separate steps.
- **JSON vs Protobuf.** Strong answers cover size and speed, type safety, schema evolution rules and debuggability, and conclude: JSON for public APIs, Protobuf or Avro for internal high-volume paths and event streams.
- **Retries and RPC.** Interviewers check that you know a timeout means "unknown outcome" and that retries need idempotency keys.
- **Workflows.** For multi-step processes such as booking or payout, mention a saga or a durable workflow engine and how it handles crash recovery and compensation.

## Questions to check yourself

1. Define backward and forward compatibility.
Answer: Backward: new code reads data written by old code. Forward: old code reads data written by new code.

2. Why do rolling upgrades require both kinds of compatibility?
Answer: Old and new versions run at the same time and read each other's data in both directions.

3. Why must you never reuse a Protocol Buffers tag number?
Answer: Old data or old code would interpret bytes for the new field as the old field, corrupting meaning.

4. How can Avro work without tag numbers?
Answer: The reader is given the writer's schema and matches fields by name, using defaults for fields missing on either side.

5. What problem do large integer IDs cause in JSON?
Answer: JavaScript parses numbers as doubles, so integers above 2^53 lose precision. Send them as strings.

6. What is the data-loss bug when old code updates a record written by new code?
Answer: Old code decodes into an object without the new field and writes it back, silently dropping the field.

7. Why is a remote call fundamentally different from a local function call?
Answer: It can fail or time out with unknown outcome, has variable latency, and needs encoded arguments, so retries can cause duplicate effects.

8. What does a durable execution engine record, and why?
Answer: The result of each step in a log, so after a crash the workflow can replay and skip already completed steps.

9. What does a schema registry add to Kafka?
Answer: A central store of schemas with compatibility checks, so producers cannot publish breaking changes, and each message references a schema ID.
