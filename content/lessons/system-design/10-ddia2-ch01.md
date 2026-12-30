---
id: sd-ddia2-ch01
track: system-design
module: DDIA (2nd ed.)
kind: ddia
order: 10
title: DDIA Ch 1: Trade-offs in Data Systems Architecture
summary: Operational vs analytical systems, warehouses and lakes, cloud vs self-hosting, distributed vs single-node, and why privacy law shapes architecture.
---

## Chapter in one paragraph

The opening chapter sets the tone for the whole book: almost every architecture decision is a trade-off, and the job is to know which costs you are accepting. It separates the systems that run the business (operational, OLTP) from the systems that help people understand the business (analytical, OLAP), and explains how data moves from one to the other through ETL into a data warehouse or data lake. It then weighs managed cloud services against running software yourself, notes that cloud-native designs split storage from compute, argues that you should stay on one machine until you have a concrete reason not to, and closes by pointing out that privacy regulation is now a real architectural input, not a legal afterthought.

## Key ideas

**Operational vs analytical.** An operational database serves the app: many small reads and writes, each touching a few records by key, with low latency. Think "insert this payment", "fetch this ride". An analytical system serves analysts, finance and data scientists: few queries, each scanning millions of rows to compute aggregates ("revenue by city last quarter"). The access patterns differ so much that one storage layout rarely does both well. Chapter 4 shows the row vs column storage consequences.

**Warehouses, lakes and ETL.** Running heavy analytics on the production database hurts live traffic and the data is spread across many services. So companies copy it out. ETL (extract, transform, load) cleans and reshapes data before it lands in a warehouse; ELT loads raw data first and transforms it inside the warehouse. A data warehouse holds structured, relational data tuned for SQL analytics. A data lake is cheaper object storage (S3 and similar) holding files in any format, including raw logs and ML training data. "Lakehouse" setups put warehouse-style query engines on top of lake files (Parquet, Iceberg, Delta). Data can also flow back: "reverse ETL" pushes computed results such as fraud scores into operational systems.

**Systems of record vs derived data.** A system of record holds the authoritative version of a fact. Derived data (caches, search indexes, materialized views, warehouse tables, ML features) can be rebuilt from the source. Keeping this distinction clear tells you what you must back up and what you can regenerate.

**Cloud vs self-hosting.** Managed services remove operational work and let you scale capacity up and down quickly. Self-hosting can be cheaper for steady, predictable load and gives you control over versions, tuning and data location. Neither wins in general. The deciding factors are load shape, team skills, vendor lock-in tolerance and cost at your scale.

**Cloud-native means separated storage and compute.** Traditional databases keep data on the local disks of the machine that runs queries. Cloud-native systems (Snowflake, BigQuery, Aurora, Neon) store data in a shared durable layer such as object storage and run stateless compute nodes against it. You can add query capacity without copying data, and you pay for compute only when it runs. The cost is extra network hops and more reliance on caching.

**Distributed vs single-node.** Reasons to distribute: fault tolerance, scale beyond one machine, users spread around the world, elasticity, and legal rules on where data lives. Costs: network failures, partial failures, harder debugging, consistency problems and slower calls between services. A modern single server with large RAM and NVMe disks handles far more than most products need. Microservices and serverless are organisational and operational choices with distributed-systems costs attached.

**Law and society.** Regulations such as GDPR and India's DPDP Act 2023 give people rights over their data: access, correction, erasure. Erasure is hard when data has been copied into backups, logs, warehouses and immutable event streams. Collecting less data (data minimisation) is often the simplest technical answer.

## What changed from the 1st edition

This chapter is new. The 1st edition opened directly with reliability, scalability and maintainability (now Chapter 2). The new chapter adds explicit coverage of data warehouses and lakes up front, a full discussion of cloud services and storage/compute separation, a measured argument against distributing too early, and a section on privacy law and ethics. The 1st edition mostly assumed self-hosted databases on your own machines; the 2nd treats cloud services as the default context.

## How it shows up in real systems

- **MongoDB** is an operational store. Running large `$group` aggregations over the full collection on the primary competes with live traffic. Teams either point analytics at a hidden or analytics-tagged secondary, or stream changes via change streams or Atlas Data Federation into a warehouse.
- **Postgres** often starts as both OLTP and analytics store. When reporting queries start causing lock contention or cache churn, the usual step is a read replica for reports, then a CDC pipeline (Debezium into Kafka) into BigQuery, Redshift or ClickHouse.
- **Kafka** is the common pipe between operational and analytical worlds: services publish events, and sinks load them into S3 or the warehouse.
- **S3** is the base of most data lakes: cheap, very durable, and readable by Spark, Athena, Trino and warehouse engines.
- **Redis** is derived data. If it is your only copy of something important (sessions, idempotency keys, ledgers), you have quietly turned a cache into a system of record and need to treat its durability accordingly.
- **Payments (Razorpay, Paytm):** the ledger in Postgres or MySQL is the system of record; settlement reports and fraud models run on a warehouse fed by CDC. Regulations such as RBI's data localisation rule require payment data to be stored in India, which directly limits cloud region choice.
- **Ride-hailing (Uber):** trip writes and driver location updates are operational; surge pricing models and city dashboards run on analytical systems over the same events.

## Interview angles

- **"Our dashboard queries are slowing down checkout."** A strong answer names the OLTP vs OLAP mismatch, offers a staged fix (read replica first, then CDC into a column store), and mentions freshness: the dashboard becomes minutes behind, and you confirm the business accepts that.
- **"Would you use a managed database or run your own?"** Interviewers want trade-offs, not loyalty. Cover operational load, failover quality, cost at steady vs spiky load, lock-in, compliance and region availability, and the team's ability to run it at 3 a.m.
- **"Do we need microservices or a distributed database?"** Senior candidates push back on premature distribution. Give numbers: one Postgres instance can often handle thousands of writes per second and terabytes of data. Then state the trigger that would make you distribute (write volume, data size, isolation, regional latency).
- **"How do you handle a user deletion request?"** Strong answers list every copy: primary, replicas, backups, caches, search indexes, warehouse, Kafka topics. Then mention techniques: deletion events consumed by every derived store, TTLs, and crypto-shredding (encrypt per-user data and delete the key).
- **System of record.** In any design, saying clearly which store is authoritative and which are derived shows maturity and simplifies failure discussions.

## Questions to check yourself

1. What separates an operational query from an analytical one, in terms of rows touched and who issues it?
Answer: Operational queries touch a few records by key, need low latency and come from the application. Analytical queries scan many rows to aggregate and come from analysts or reports.

2. What is the difference between ETL and ELT?
Answer: ETL transforms data before loading it into the warehouse; ELT loads raw data first and does the transformation inside the warehouse using its compute.

3. How does a data lake differ from a data warehouse?
Answer: A lake stores files of any format cheaply in object storage, often raw; a warehouse stores structured tables optimised for SQL analytics.

4. What does separating storage from compute buy you, and what does it cost?
Answer: You can scale or pause query capacity independently of data and share one copy of the data among many engines. The cost is network latency to storage, which needs caching to hide.

5. Name three good reasons to make a system distributed.
Answer: Fault tolerance, load or data beyond one machine, low latency for users in several regions. Elasticity and data residency laws also count.

6. Why is Redis holding idempotency keys with no persistence a risk?
Answer: It has become a system of record for that data. A restart loses the keys and retried payments may be charged twice.

7. Why is the right to erasure hard to implement in a system built on immutable logs?
Answer: The personal data has been copied into append-only logs, backups and derived stores that are not designed for deletion. You need per-user encryption keys, compaction, or deletion events consumed by every store.

8. When is self-hosting cheaper than a managed cloud service?
Answer: Usually when load is steady and predictable, the scale is large, and the team already has the skills to operate it, so you are not paying for elasticity you do not use.
