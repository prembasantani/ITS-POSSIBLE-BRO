---
id: sd-ddia2-ch03
track: system-design
module: DDIA (2nd ed.)
kind: ddia
order: 12
title: DDIA Ch 3: Data Models and Query Languages
summary: Relational, document and graph models, event sourcing with CQRS, dataframes, and when schema-on-read helps or hurts.
---

## Chapter in one paragraph

The data model you choose shapes how you think about the problem and which queries are easy. This chapter compares the relational model (still the default, and dominant in analytics with star and snowflake schemas), the document model (self-contained JSON with few cross-document links), and graph models (where anything can connect to anything and queries traverse many hops). It adds dataframes as the bridge to ML and scientific computing, and event sourcing as a way to store business activity as an immutable log that is turned into read-optimised views through CQRS. Models can imitate each other, but often awkwardly, and databases keep borrowing features across the lines: JSON in Postgres, joins in MongoDB, graph queries in SQL.

## Key ideas

**Object-relational mismatch.** Application objects are nested; relational tables are flat. ORMs hide the translation but bring their own problems, like the N+1 query pattern and inefficient generated SQL. Document databases reduce the mismatch for tree-shaped data such as a user profile with a list of addresses.

**Normalisation vs denormalisation.** Normalised data stores each fact once and uses IDs to refer to it (city_id instead of "Bengaluru" repeated everywhere). Writes are simple and consistent; reads need joins. Denormalised data copies values for faster reads but every copy must be updated. Rule of thumb: OLTP normalises, analytics and read-heavy caches denormalise.

**Relationships decide the model.** One-to-many trees fit documents well. Many-to-one and many-to-many relationships (users and the companies they work at, products and categories) need references and joins. If you find yourself doing many `$lookup` stages or manual joins in app code, the data is more relational than you thought.

**Star and snowflake schemas.** In a warehouse, a central fact table records events (each sale, each ride) with foreign keys to dimension tables (who, what, where, when). A snowflake schema further normalises the dimensions. Fact tables can have hundreds of columns and billions of rows.

**Schema-on-read vs schema-on-write.** Document databases do not enforce structure, but your code still assumes one. The schema is implicit and enforced when reading. This makes heterogeneous data and gradual changes easier: new code handles both old and new shapes. Relational databases enforce schema on write, which catches bad data early. Modern `ALTER TABLE ADD COLUMN` is fast in most engines, so migrations are less painful than their reputation.

**Data locality.** A document is stored as one contiguous blob, so loading the whole thing is one read. But updating a small field may rewrite the whole document, and documents should stay reasonably small. Relational systems get similar locality with interleaved tables or by storing JSON columns.

**Query languages.** SQL is declarative: you say what you want, and the optimiser picks indexes and join order. That lets the engine improve and parallelise without you rewriting queries. MongoDB's aggregation pipeline is also declarative, written as JSON stages.

**Graph models.** Property graphs (Neo4j, queried with Cypher) store vertices and edges with properties. Triple stores (queried with SPARQL) store subject-predicate-object facts. Datalog defines rules that build on each other. Graph queries make variable-length traversals easy ("all places within this country"), which SQL can do only with recursive CTEs that are long and hard to read. GraphQL, despite the name, is an API query language for fetching nested data from a client, not a graph database language.

**Event sourcing and CQRS.** Instead of updating rows in place, record every business event ("SeatReserved", "PaymentCaptured") in an append-only log. The current state is derived by replaying events into one or more materialised views, each shaped for a particular read (CQRS: separating the command/write model from the query/read model). Benefits: full audit trail, easy to add new views, events express intent. Costs: views are eventually consistent, event schemas must evolve carefully, and deleting personal data needs special handling.

**Dataframes, matrices and arrays.** Pandas, Spark and R work with tables that can have thousands of columns and are turned into numeric matrices for ML. This model sits between relational tables and multidimensional arrays.

**Other models** exist for specialised needs: double-entry ledgers (TigerBeetle), genome sequence search, and full-text and vector search, covered in Chapter 4.

## What changed from the 1st edition

The 1st edition's Chapter 2 compared relational, document and graph models with history (hierarchical and network models, CODASYL) and included MapReduce querying. The 2nd edition drops most of that history and MapReduce, and adds: star and snowflake schemas earlier, normalisation trade-offs in more depth, Datalog in a modern form, GraphQL, event sourcing and CQRS as a data model, dataframes and arrays, and notes on ledgers and the convergence of models (JSON in SQL databases, joins in document databases).

## How it shows up in real systems

- **MongoDB:** embedding vs referencing is the core design decision. Embed what is read together and bounded in size (order line items). Reference what is shared or unbounded (customer on each order, comments on a viral post). Watch the 16 MB document limit and growing arrays. Schema validation with `$jsonSchema` gives you optional schema-on-write.
- **Postgres:** `jsonb` columns with GIN indexes cover semi-structured attributes inside a relational schema. Recursive CTEs handle hierarchies such as category trees or org charts.
- **Redis:** effectively a data-structure model (strings, hashes, sorted sets, streams). Redis Streams can act as a small event log.
- **Kafka:** the natural home for event sourcing. Topics hold the events; consumers build views in Postgres, Elasticsearch or Redis. Compacted topics keep the latest value per key.
- **Payments:** a ledger is double-entry: every movement debits one account and credits another, rows are immutable, and corrections are new entries. This is event sourcing in practice. Balances are views derived from entries.
- **Ride-hailing:** trips are documents with nested state transitions, but drivers, riders, cities and pricing rules are related entities. Most teams keep a relational core with document-style storage for trip events.

## Interview angles

- **"SQL or NoSQL for this?"** Do not answer by brand. Talk about relationships (tree vs many-to-many), query patterns, consistency needs and schema evolution. Mention that Postgres JSONB and MongoDB transactions blur the line.
- **MongoDB schema design.** Expect "embed or reference?" with a concrete case. Strong answers bring up read patterns, document growth, update frequency of shared data, and the cost of denormalised copies.
- **Event sourcing.** Interviewers probe whether you know the costs: rebuilding views, eventual consistency of reads, versioning events, GDPR erasure, snapshots for long streams. Explain where you would use it (ledger, order lifecycle) and where you would not (simple CRUD settings).
- **Graph questions** ("friends of friends", "fraud rings") test whether you know when a graph store or recursive query is needed versus precomputing in batch.
- **Declarative vs imperative.** Know why the optimiser matters: the same query can use a new index without code changes.

## Questions to check yourself

1. When is embedding in MongoDB a bad idea?
Answer: When the embedded data is unbounded (it can grow without limit), shared between many parents and updated often, or usually read without the parent.

2. What is the trade-off of denormalisation?
Answer: Faster reads with fewer joins, but more storage and every copy must be updated on change, risking inconsistency.

3. What does schema-on-read really mean?
Answer: The database does not enforce structure, but the application still assumes one and must handle old and new shapes when it reads.

4. In a star schema, what goes in the fact table and what goes in dimension tables?
Answer: The fact table holds one row per event with measures and foreign keys. Dimension tables hold descriptive attributes of who, what, where and when.

5. Why is a recursive query easier in Cypher than in SQL?
Answer: Cypher supports variable-length path patterns directly; SQL needs a recursive CTE that is verbose and harder to optimise.

6. What does CQRS separate, and why?
Answer: The write model (commands appended as events) from read models (views built for specific queries). Each can be optimised independently.

7. Name two costs of event sourcing.
Answer: Read views are eventually consistent and must be rebuilt or migrated; event schemas are permanent and need careful versioning. Deleting personal data is also hard.

8. Why is a payment ledger a natural fit for an append-only model?
Answer: Money movements must be auditable and never silently changed. Corrections become new compensating entries, and balances are derived.
