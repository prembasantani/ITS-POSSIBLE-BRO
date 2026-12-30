---
id: sd-case-analytics-pipeline
track: system-design
module: Case Studies
kind: case
order: 35
title: Case Study - Report and Analytics Pipeline
summary: Design a pipeline that turns transaction events into merchant dashboards and large downloadable reports, with streaming aggregates, OLAP storage and async report jobs.
---

## Why it matters

"Merchants want a dashboard of their sales and a downloadable report of last quarter's transactions" sounds like CRUD, and most production pain comes from treating it that way: reports running on the OLTP primary, 10-minute queries timing out at the load balancer, and dashboards that disagree with settlement numbers. Razorpay, Paytm, Flipkart Seller Hub, Amazon Seller Central and Uber's driver earnings all have this problem. You have optimised reports in production, so this is a chance to lead with real experience: separating OLTP from OLAP, pre-aggregation, and async generation.

## Requirements

### Functional

- Ingest transaction/payment events from operational services.
- Merchant dashboard: today's and historical sales volume, success rate, refunds, by hour/day, filters by payment method and status. Near-real-time for today.
- Downloadable reports: all transactions for a date range (up to 1 year) as CSV/Excel, delivered asynchronously.
- Internal analytics: ad-hoc queries by analysts across all merchants.
- Figures in reports must match the ledger (finance-grade for settled data).
- Out of scope: BI tool internals, ML features.

### Non-functional

- Dashboard queries p95 under 1 s.
- Freshness: dashboard numbers within 1-2 minutes of the event; reports exact for closed days.
- Reports up to tens of millions of rows complete within minutes, without affecting live payments.
- Events processed effectively once (no double counting) despite at-least-once delivery.
- Multi-tenant isolation: one huge merchant's report must not starve others.

### Scale estimates

- 50 M transaction events/day (creates, status changes, refunds): 580/s average, 5k/s peak.
- Event size 1 KB raw; in a columnar store with compression about 100-150 bytes/row. 50 M x 150 B = 7.5 GB/day, about 2.7 TB/year compressed. Raw archive on S3: 50 GB/day uncompressed JSON, about 5-8 GB/day as Parquet.
- 2 M merchants; 200k active dashboard users at peak, each refresh hits about 6 widgets: say 2k queries/s at peak with caching taking half.
- Reports: 50k/day requested, most small; the largest merchants export 20-50 M rows (a 5 GB CSV).
- One OLAP cluster can scan billions of rows per second across nodes; the challenge is concurrency and isolation, not raw speed.

## High-level design

```
 Payment / order services
   | outbox / CDC (Debezium)
   v
 +-----------------------+
 | Kafka                 |  txn.events (keyed by payment_id)
 +-----+-----------+-----+
       |           |
       |           +-------------------------------+
       v                                           v
 +-----------------------+               +---------------------+
 | Stream processor      |               | Raw sink            |
 | (Flink / Kafka        |               | -> S3 Parquet,      |
 |  Streams / Node       |               |    partitioned by   |
 |  consumers)           |               |    date/hour        |
 | - dedupe by event_id  |               +----------+----------+
 | - latest state per    |                          |
 |   payment             |                          v
 | - 1-min aggregates    |               Nightly batch (Spark / SQL)
 +-----------+-----------+               - rebuild daily aggregates
             |                           - reconcile with ledger
             v                           - mark day "closed"
 +-----------------------------+                  |
 | ClickHouse (OLAP)           |<-----------------+
 | txn_facts (ReplacingMT)     |
 | agg_merchant_hourly (MV)    |
 +------+----------------+-----+
        |                |
        v                v
 +--------------+   +------------------+       +-----------------+
 | Dashboard API|   | Report Service   |------>| Report workers  |
 | cache 30-60s |   | POST /reports    |  SQS  | query by chunk, |
 +--------------+   | -> 202 + jobId   |       | stream to S3    |
                    +------------------+       | multipart, then |
                                               | email/notify    |
                                               +-----------------+
```

## Deep dives

### Separating OLTP from OLAP

Running `SELECT ... WHERE merchant_id = ? AND created_at BETWEEN ? AND ? ` over 30 M rows on the payments Postgres primary competes with live writes for CPU, I/O and buffer cache. A report that touches 30 GB evicts the hot working set and p99 for payment writes spikes. Options, in increasing order of effort:

1. **Read replica** dedicated to reports. Quick win; still row-oriented and slow for aggregates; replica lag grows under heavy scans.
2. **Columnar OLAP store** (ClickHouse, BigQuery, Redshift, Druid, Pinot) fed from CDC/Kafka. Reads only the needed columns, compresses 5-10x, vectorised execution. Aggregates over 100 M rows take hundreds of ms.
3. **Data lake** (S3 Parquet + Spark/Trino/Athena) for analysts and very long history; cheap storage, slower queries.

Use 2 for merchant-facing dashboards and reports, 3 for internal analytics and backfills. CDC (Debezium) on the payments DB avoids asking every service to publish analytics events, though domain events from an outbox are cleaner when available.

### Data model, dedupe and late data

ClickHouse tables:

```sql
-- One row per payment, latest version wins on merge.
CREATE TABLE txn_facts (
  payment_id   UUID,
  merchant_id  UInt64,
  created_at   DateTime64(3),
  status       LowCardinality(String),
  method       LowCardinality(String),
  amount_minor Int64,
  fee_minor    Int64,
  version      UInt64            -- monotonically increasing per payment
) ENGINE = ReplacingMergeTree(version)
PARTITION BY toYYYYMM(created_at)
ORDER BY (merchant_id, created_at, payment_id);
```

- `ORDER BY (merchant_id, created_at, ...)` is the sort key, so every merchant-scoped range query reads a contiguous slice. This is the OLAP equivalent of the composite index.
- `ReplacingMergeTree(version)` keeps the latest version per sort key on background merges. Until merges finish, duplicates can exist, so exact queries use `FINAL` (slower) or `argMax(status, version)` grouped by `payment_id`. Redelivered events with the same version are harmless.
- Status changes (created, captured, refunded) arrive as new versions of the same payment, so counts reflect current state.

Aggregates: a dashboard over the raw facts table is fine for one merchant-day, but "last 12 months by day" for a large merchant scans hundreds of millions of rows. Pre-aggregate:

- Hourly aggregates per `(merchant_id, hour, method, status)` maintained by the stream processor (it knows when a payment moves from `created` to `captured` and can subtract from one bucket and add to another), or by a ClickHouse materialized view over an append-only events table.
- Nightly batch recomputes the previous day's aggregates from the raw archive and overwrites them. This repairs any drift from late or duplicate events. That's the Lambda-style safety net; a pure Kappa design instead replays the Kafka topic through the same streaming job.

Late data: events can arrive minutes or hours late (mobile clients, PSP webhooks delayed, replayed DLQ). With event-time windows and a watermark (e.g. 10 minutes) the stream processor finalises windows after the watermark; later events update the aggregate as a correction. Dashboards show "today" as provisional; a day becomes "closed" once the nightly job has reconciled it with the ledger.

### Async report generation

Large reports cannot be synchronous: a 20 M-row CSV takes minutes, and ALBs time out at 60 s by default.

API:

```
POST /v1/reports { type: "transactions", from, to, filters, format: "csv" }  -> 202 { reportId }
GET  /v1/reports/{id}  -> { status: queued|running|done|failed, progress, downloadUrl?, expiresAt? }
```

Worker design:

- Jobs go on a queue partitioned or weighted by merchant, with per-merchant concurrency limits (max 2 running reports per merchant) so one big merchant can't consume all workers.
- Dedupe identical requests: hash of (merchant, type, range, filters); if a completed report exists for a closed date range, return it.
- Split the range into chunks (one day each), query in order using the sort key, and **stream** rows to S3 multipart upload. Never build the whole file in memory.
- Upload as gzip; generate a pre-signed URL that expires in 24 h; notify via email/webhook.
- Checkpoint after each chunk so a crashed worker resumes rather than restarting a 40-minute job.

```ts
import { S3Client } from '@aws-sdk/client-s3';
import { Upload } from '@aws-sdk/lib-storage';
import { PassThrough } from 'node:stream';
import { createGzip } from 'node:zlib';
import { pipeline } from 'node:stream/promises';
import { createClient } from '@clickhouse/client';

const s3 = new S3Client({});
const ch = createClient({ url: process.env.CLICKHOUSE_URL });

function* days(from: Date, to: Date): Generator<[Date, Date]> {
  for (let d = new Date(from); d < to; d = new Date(d.getTime() + 86_400_000)) {
    const end = new Date(Math.min(d.getTime() + 86_400_000, to.getTime()));
    yield [d, end];
  }
}

export async function generateTransactionsReport(job: {
  reportId: string; merchantId: number; from: Date; to: Date;
}): Promise<string> {
  const key = `reports/${job.merchantId}/${job.reportId}.csv.gz`;
  const body = new PassThrough();
  const gzip = createGzip();
  const upload = new Upload({
    client: s3,
    params: { Bucket: process.env.REPORT_BUCKET!, Key: key, Body: body, ContentEncoding: 'gzip' },
  });
  const uploaded = upload.done();
  const piped = pipeline(gzip, body);

  gzip.write('payment_id,created_at,status,method,amount_minor,fee_minor\n');
  for (const [start, end] of days(job.from, job.to)) {
    const rs = await ch.query({
      query: `
        SELECT payment_id, created_at,
               argMax(status, version) AS status, any(method) AS method,
               any(amount_minor) AS amount_minor, any(fee_minor) AS fee_minor
          FROM txn_facts
         WHERE merchant_id = {m:UInt64}
           AND created_at >= {s:DateTime64(3)} AND created_at < {e:DateTime64(3)}
         GROUP BY payment_id, created_at
         ORDER BY created_at, payment_id`,
      query_params: { m: job.merchantId, s: start.getTime() / 1000, e: end.getTime() / 1000 },
      format: 'CSV',
    });
    for await (const rows of rs.stream()) {
      for (const row of rows) {
        if (!gzip.write(row.text + '\n')) await new Promise(r => gzip.once('drain', r)); // backpressure
      }
    }
    // checkpoint: await jobs.saveProgress(job.reportId, end)
  }
  gzip.end();
  await Promise.all([piped, uploaded]);
  return key;
}
```

Points to explain: parameterised query (never interpolate merchant input into SQL); each day is a bounded query using the sort key; `drain` handling keeps memory flat; the upload streams parts to S3 as they fill. In production, use a CSV library for escaping fields if any value can contain commas or quotes. (ClickHouse's CSV output already escapes, which is why the row text is written as is.)

### Correctness against the ledger

Dashboards may be approximate for today; finance reports must not be. Rules:

- Amounts as integers in minor units end to end.
- Daily close: the batch job compares per-merchant totals in the OLAP store with ledger totals from the payments DB. Mismatches above zero block the day from being marked closed and alert the data team.
- Reports for closed days are immutable and cacheable; reports for open days carry a "provisional" flag.
- Timezones: store UTC, aggregate in the merchant's timezone (IST for most Indian merchants). An "hourly" bucket in UTC doesn't line up with an IST business day starting at 00:00 IST (18:30 UTC), so pre-aggregate at hour granularity and roll up per timezone, or store a local-date column.

## Trade-offs

| Decision | Choice | Trade-off |
|---|---|---|
| Analytics store | ClickHouse | Fast aggregates, cheap storage; eventual dedupe semantics, operational learning curve |
| | BigQuery/Redshift | Managed; per-query cost and higher latency for interactive dashboards |
| Ingestion | CDC from payments DB | No changes to services; schema coupling to internal tables |
| | Domain events via outbox | Clean contracts; every service must publish |
| Aggregation | Streaming + nightly batch rebuild | Fresh numbers and a correctness backstop; two code paths (Lambda) |
| | Streaming only with replay (Kappa) | One code path; replays of large history are slow and expensive |
| Reports | Async jobs to S3 | Scales, survives timeouts; users wait and need notifications |
| Dashboard caching | 30-60 s | Removes repeated queries; numbers lag slightly |

## Common mistakes

- Running reports or dashboards on the OLTP primary.
- Synchronous report endpoints that time out at 60 s, followed by users clicking "download" five more times.
- Building the whole CSV in memory in Node (a 5 GB file crashes the process).
- Double counting because the pipeline assumes exactly-once delivery.
- Aggregating in UTC for merchants who think in IST.
- No per-tenant limits, so one merchant's 1-year export blocks everyone.
- No reconciliation, so dashboard totals quietly diverge from settlements.
- `OFFSET`-based chunking of large exports, which gets slower with every page.

## Practice

1. **Estimate.** A merchant exports 1 year at 150k transactions/day. Rows, CSV size at 120 bytes/row, gzip at 8x, and time if the worker writes at 50k rows/s. (55 M rows, 6.6 GB raw, about 820 MB gzipped, about 18 minutes.)
2. **What breaks if** the stream processor crashes after writing an aggregate update to ClickHouse but before committing the Kafka offset? How do you make the aggregate correct?
3. Design the "success rate by hour for the last 30 days" widget for a merchant with 2 M transactions/day so it returns in under 500 ms.
4. A payment is created at 23:58 IST and captured at 00:03 IST the next day. Which day does it count in for the dashboard and for the settlement report? Defend your choice.
5. **Out loud, 5 minutes.** Explain to an interviewer how you would migrate an existing slow report (running on the Mongo/Postgres primary) to this architecture without downtime, using a report you've actually optimised as the example.

## Interview talking points

- "Reports never touch the OLTP primary; CDC feeds a columnar store sorted by merchant and time."
- "Events are at-least-once, so the facts table is versioned per payment and queries resolve the latest version; aggregates are idempotent upserts."
- "Streaming aggregates give minute-level freshness; a nightly batch rebuilds the day and reconciles with the ledger before marking it closed."
- "Big exports are async: 202 with a job ID, chunked by day, streamed to S3 with backpressure, and resumable from checkpoints."
- "Per-merchant concurrency limits stop one large export from starving everyone."
- "Store UTC, aggregate hourly, roll up in the merchant's timezone."
- "In a previous role I moved a slow report off the primary..." (have one concrete story with before/after numbers).
