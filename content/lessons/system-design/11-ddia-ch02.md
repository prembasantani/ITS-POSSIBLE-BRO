---
id: sd-ddia-ch02
track: system-design
module: DDIA
order: 11
title: DDIA Ch 2: Data Models and Query Languages
summary: Relational, document and graph models compared, when each fits, and why declarative queries win.
---

## Chapter in one paragraph

The data model you choose shapes how you think about the problem, not just how you store it. The chapter compares the three main general-purpose models. The relational model (tables, rows, joins) won decades ago because it hid storage details behind a clean, declarative interface. The document model (JSON documents, as in MongoDB) came back with NoSQL because it fits one-to-many, tree-shaped data well, avoids the mismatch between objects in code and rows in tables, and offers flexible schemas. Graph models (property graphs and triple stores) suit data where anything can relate to anything. The central tension is relationships: documents are great when data is a self-contained tree, but as soon as you have many-to-one and many-to-many relationships you need joins, and then relational or graph models start to win. The chapter also argues for declarative query languages (SQL, Cypher, Datalog) over imperative code, because they let the database optimise and parallelise without changing your query.

## Key ideas

**Impedance mismatch.** Application code works with objects; relational databases work with rows. ORMs reduce the boilerplate but do not remove the mismatch. A JSON document for something like a résumé (one person, many jobs, many schools) maps almost directly onto an object, with better locality: one read fetches everything.

**One-to-many vs many-to-one vs many-to-many.**
- One-to-many (a user's list of addresses) is a tree and fits naturally inside one document.
- Many-to-one (many users live in the same city, many orders reference the same product) is where normalisation matters. Storing an ID instead of a copied string lets you change the name in one place, keeps spelling consistent, and supports localisation and search. But referencing by ID requires a join, either in the database or in application code.
- Many-to-many (users and groups, students and courses) needs joins in every model; documents handle it poorly.

**Normalisation vs denormalisation.** Normalised data avoids duplication and update anomalies; denormalised data avoids joins and makes reads fast. The decision depends on access patterns: what you read together, and what changes how often.

**History repeats.** IMS (the hierarchical model in the 1970s) looked a lot like the document model and had the same trouble with many-to-many relationships. The network model (CODASYL) allowed multiple parents but forced programmers to navigate access paths by hand. The relational model won by letting the query optimiser choose access paths, so adding an index does not require rewriting queries.

**Schema-on-read vs schema-on-write.** "Schemaless" is misleading: the code that reads data always assumes some structure. Document databases are schema-on-read (structure is interpreted when read, like dynamic typing); relational databases are schema-on-write (structure is enforced on insert, like static typing). Schema-on-read helps when items are heterogeneous or the structure is set by external systems. Schema changes in relational databases are often fast for adding nullable columns, but rewriting a large table is slow.

**Data locality.** A document is usually stored as one contiguous blob, so reading the whole thing is fast. The downside is that the database often rewrites the whole document on update, so keep documents small and avoid ever-growing arrays. Relational databases have some locality features too (Spanner's interleaved tables, Oracle multi-table clusters, column families in Bigtable).

**Convergence.** Postgres and MySQL support JSON columns; MongoDB has `$lookup` for joins. The models are converging, and hybrid use is normal.

**Declarative vs imperative queries.** A declarative query says *what* you want (a pattern and conditions), not *how* to get it. That leaves the engine free to choose indexes, join orders and parallel execution. CSS selectors vs DOM-walking JavaScript is the analogy. MapReduce sits in between: you write map and reduce functions, but the framework handles distribution. MongoDB's aggregation pipeline is a declarative, JSON-shaped alternative to its older map-reduce.

**Graph models.**
- *Property graphs* (Neo4j): vertices and edges, each with an ID, a label, and properties; edges have a head and tail vertex. Any vertex can connect to any other, and you can traverse both directions efficiently. Cypher queries express patterns like "people born in the US who now live in Europe".
- *Triple stores* (RDF, SPARQL): everything is `(subject, predicate, object)`.
- *Datalog*: rules built up from facts, the foundation behind many graph query ideas.
- Graph queries need variable-length traversals ("follow `within` edges any number of times"). SQL can do this with recursive common table expressions, but it is clumsy.

## How it shows up in real systems

- **MongoDB schema design** is this chapter in practice. Embed when data is read together and owned by the parent (order line items inside an order). Reference when the child is shared, large, or unbounded (a product referenced by many orders, comments on a viral post). The 16 MB document limit and the cost of rewriting large documents push you away from unbounded arrays. JSON Schema validators in MongoDB let you move part of the way to schema-on-write.
- **Payments** almost always use a relational store (or a strongly modelled document store) for the ledger: many-to-one relationships (transactions to accounts, accounts to customers), strict constraints, and multi-row transactions. Denormalised copies (a customer's balance in a cache) are derived views, not the source of truth.
- **Ride-hailing**: a trip document (rider, driver snapshot, route, fare breakdown) fits the document model well because it is read as a unit and mostly immutable once complete. The driver and rider profiles are referenced by ID, but a snapshot of the driver's name and car is copied into the trip on purpose, because the trip record must show what was true at the time.
- **Postgres JSONB** is common for semi-structured attributes (product specs, webhook payloads) inside an otherwise relational schema, with GIN indexes for querying.
- **Redis** is a key-value model with rich value types (hashes, sorted sets, lists). You model data around access paths, for example a sorted set per city for driver locations or a leaderboard.
- **Graph use cases**: fraud detection (shared devices, cards, addresses across accounts), social graphs, and recommendations. Many teams start with Postgres recursive CTEs before adopting Neo4j.

## Interview angles

- *"SQL or NoSQL for this system, and why?"* A weak answer says "NoSQL because it scales". A strong answer starts from the data's relationships and access patterns: is it a self-contained tree read as a unit, or is it heavily interconnected? Does it need multi-entity transactions and constraints? Then it mentions that both families now overlap (JSONB, `$lookup`, multi-document transactions), so operational experience and consistency needs often decide.
- *"Design the schema for X in MongoDB."* Expect follow-ups on embed vs reference, unbounded growth, how you update denormalised copies, and which indexes support each query. Show the queries first, then the schema.
- *"How would you model friends-of-friends or fraud rings?"* Mention graph traversal, recursive CTEs, and when a graph database is worth the extra operational cost.
- *"How do you handle schema changes with no downtime?"* For schema-on-read, code handles both old and new shapes and you backfill lazily or in a batch job. For relational, add nullable columns, dual-write, backfill, then switch reads, then drop the old column.

## Questions to check yourself

1. Why does the document model struggle with many-to-many relationships?
Answer: Documents are trees with one parent. Many-to-many data either gets duplicated across documents (risking inconsistency) or referenced by ID, which needs joins that document databases historically handled weakly or pushed to application code.

2. What does "schemaless" really mean?
Answer: Schema-on-read. There is still an implicit schema, but it is enforced by the code reading the data rather than by the database at write time.

3. When is embedding in MongoDB a bad idea?
Answer: When the embedded list can grow without bound, when the child is shared by many parents, when the child is updated independently and often, or when you usually read the child without the parent.

4. Why store a city ID rather than the city name string in each user record?
Answer: One source of truth for the name, consistent spelling, easy renames and localisation, and better search. The cost is a join or lookup when reading.

5. What advantage did the relational model have over the network (CODASYL) model?
Answer: The query optimiser chooses access paths automatically. In CODASYL, programmers navigated pointer chains by hand, so changing access patterns meant rewriting code.

6. Why are declarative query languages easier to parallelise?
Answer: They describe the result, not the order of operations, so the engine is free to split work across cores or machines and to reorder steps.

7. What is the downside of document locality on writes?
Answer: Updating a small field may require rewriting the whole document, and growing documents may need to be moved on disk. Large documents make writes expensive.

8. Give a case where copying data into a record (denormalising) is correct, not just a performance trick.
Answer: Historical records such as an invoice or a completed ride: the price, address, or driver details must reflect what was true at the time, even if the source record later changes.
