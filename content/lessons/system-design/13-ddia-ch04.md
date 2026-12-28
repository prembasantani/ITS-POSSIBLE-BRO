---
id: sd-ddia-ch04
track: system-design
module: DDIA
order: 13
title: DDIA Ch 4: Encoding and Evolution
summary: How data is encoded for storage and the network, and how to change schemas without breaking old and new code running side by side.
---

## Chapter in one paragraph

Applications change, and during a rolling deploy or when mobile clients lag behind, old and new versions of code run at the same time and read each other's data. So every format needs *backward compatibility* (new code reads old data) and *forward compatibility* (old code reads new data). The chapter compares encodings: language-specific serialisation (Java Serializable, Python pickle), which you should avoid; textual formats (JSON, XML, CSV), which are popular but vague about numbers and binary data; and binary schema-based formats (Protocol Buffers, Thrift, Avro), which are compact and have clear rules for evolution. It then looks at the three ways data flows between processes: through databases, through service calls (REST and RPC), and through asynchronous message passing. Each one needs compatibility rules, and each has its own traps.

## Key ideas

**Encoding vs in-memory representation.** In memory, data lives in objects, arrays and pointers. To write it to a file or send it over the network you must encode (serialise, marshal) it into bytes, and decode it on the other side.

**Language-specific formats are a trap.** They tie you to one language, often allow arbitrary class instantiation on decode (a well-known security hole), and handle versioning and efficiency poorly.

**JSON, XML, CSV.** Human-readable and universal, but:
- Number ambiguity: JSON does not separate integers from floats, and integers above 2^53 lose precision in JavaScript. (Twitter returns tweet IDs as both numbers and strings for this reason.)
- No binary strings; people base64-encode, which inflates size by a third.
- Schemas (JSON Schema, XSD) are optional and not widely enforced.
- Still, they are fine for data exchange between organisations, where agreeing on any format is the hard part.

**Binary JSON variants** (MessagePack, BSON) save some space but still include field names in every record.

**Thrift and Protocol Buffers.** You define a schema with fields, each with a *tag number*. The encoded bytes contain the tag and type, not the field name, so it is compact. Evolution rules:
- You can rename fields (only the tag goes on the wire), but never change a tag number.
- New fields need new tag numbers. Old code skips tags it does not recognise (forward compatible).
- New fields must be optional or have defaults, so new code can read old data (backward compatible).
- You can remove only optional fields, and must never reuse their tag numbers.
- Changing types is risky: widening an int32 to int64 works for new readers, but old readers truncate.
- Protobuf `repeated` fields let you change an optional single field into a list.

**Avro.** No tag numbers in the data at all. The *writer's schema* and the *reader's schema* are resolved against each other at decode time by field name; fields in the writer but not in the reader are ignored, and fields in the reader but not the writer are filled with defaults. So you can only add or remove fields that have defaults. The reader must know the writer's schema, which is handled by putting it at the start of a large file, by storing a schema version number with each record and looking it up in a *schema registry*, or by negotiating it on connection. Because there are no tags, Avro suits schemas generated automatically from database tables (dump a table, generate a schema, and it evolves as columns change).

**Why schemas are good.** They are compact, they are documentation that cannot drift from reality, a registry can check compatibility before deploy, and they allow code generation for statically typed languages.

**Dataflow through databases.** The writer encodes, and a future reader decodes, possibly years later ("data outlives code"). A specific danger: old code reads a record written by new code, updates one field, and writes it back, silently dropping the new field it did not know about. Migrations rewriting the whole dataset are expensive, so most databases allow lazy changes (a new column is null for old rows).

**Dataflow through services (REST and RPC).** Clients and servers deploy independently, so servers must stay backward compatible with old clients and clients forward compatible with new servers. RPC tries to make a network call look like a local function call, which is misleading: network calls can time out with no idea whether they ran, retrying may run them twice (so you need idempotency), latency is unpredictable, and parameters must be encoded. Modern RPC frameworks (gRPC, Finagle) accept this and expose futures, streams and deadlines. For public APIs, versioning is usually in the URL or a header, and old versions must be kept for a long time.

**Dataflow through messages.** A message broker (RabbitMQ, Kafka, SQS) decouples sender and receiver: it buffers when the consumer is down, redelivers after crashes, allows fan-out to many consumers, and means the sender does not need the receiver's address. Messages are usually one-way. Compatibility rules still apply, and consumers that republish messages must preserve unknown fields. The *actor model* (Akka, Erlang) extends message passing within and across processes, with the same rolling-upgrade concerns.

## How it shows up in real systems

- **MongoDB** stores BSON. Documents with different shapes coexist in a collection, so application code must handle old shapes, typically with a `schemaVersion` field and upgrade-on-read. The "old code drops unknown fields" bug shows up when a service loads a document into a strict typed model (Mongoose with `strict: true`) and saves the whole document back; use `$set` on specific fields to avoid it.
- **Node.js and big integers**: payment amounts in minor units are usually fine, but 64-bit IDs (Snowflake IDs, Kafka offsets in some clients) exceed `Number.MAX_SAFE_INTEGER`. Send them as strings in JSON or use `BigInt`.
- **Kafka + Avro/Protobuf + Schema Registry** (Confluent) is the standard setup for event-driven systems. The registry enforces compatibility modes (BACKWARD, FORWARD, FULL) at publish time, so a producer cannot break consumers by accident.
- **gRPC with Protobuf** is common for internal microservices, for example between a ride-matching service and a pricing service. Reserved tag numbers protect deleted fields.
- **Mobile apps** are the extreme case of forward compatibility: old app versions stay installed for years, so APIs must keep accepting their requests and must not send them shapes they cannot parse.
- **Payments**: card networks and payment providers version their APIs by date (Stripe pins each account to an API version), and webhooks must be parsed tolerantly because new fields appear.

## Interview angles

- *"How do you change an API or event schema without downtime?"* A strong answer explains rolling deploys, separates backward and forward compatibility, and describes the expand-contract pattern: add the new optional field, deploy readers that understand both, deploy writers that write both, backfill, switch, then remove the old field later.
- *"JSON or Protobuf for service-to-service calls?"* Compare size, parsing speed, strict schemas and code generation against human readability, tooling and browser support. Mention that Protobuf's tag rules make evolution safer.
- *"How do you version a public REST API?"* URL or header versioning, additive changes inside a version, deprecation periods, and tolerant readers that ignore unknown fields.
- *"How do you evolve events in Kafka when consumers are owned by other teams?"* Schema registry with compatibility checks, never reusing field IDs, defaults for new fields, and a new topic for breaking changes.
- Expect follow-ups connecting RPC to idempotency: "the call timed out, did the charge happen?"

## Questions to check yourself

1. Define backward and forward compatibility.
Answer: Backward: new code can read data written by old code. Forward: old code can read data written by new code (by ignoring what it does not understand).

2. Why should you not use Java serialisation or Python pickle for data that crosses service boundaries?
Answer: They lock you into one language, can execute arbitrary code during decoding (a security risk), and handle versioning and size poorly.

3. In Protobuf, why can you rename a field but not change its tag number?
Answer: Only the tag number and type are written to the bytes. The name exists only in the schema, so renaming is invisible on the wire, while changing the tag breaks the mapping for every existing reader and writer.

4. Why must new Protobuf or Avro fields have defaults or be optional?
Answer: New code reading old data will not find the field, so it needs a value to fall back to. Required fields would make old data unreadable.

5. How does an Avro reader know the writer's schema?
Answer: It is included at the start of a file, referenced by a version ID looked up in a schema registry, or agreed when a connection is set up.

6. Describe the "data loss by old code" problem in databases.
Answer: Old code reads a record containing a new field it does not know, decodes it into a model without that field, and writes the record back, deleting the new field. Fix it by preserving unknown fields or updating only specific fields.

7. Why is RPC's "looks like a local call" idea misleading?
Answer: A network call can time out without telling you whether it ran, have unpredictable latency, and be retried and run twice. Local calls do none of these, so treating them alike hides failure modes.

8. What are the advantages of a message broker over direct RPC?
Answer: It buffers messages when consumers are down or slow, redelivers after crashes, decouples sender from receiver addresses, and supports fan-out to many consumers.

9. Why should a JavaScript client receive a 64-bit ID as a string?
Answer: JavaScript numbers are double-precision floats and lose integer precision above 2^53, so large IDs would be silently corrupted.
