---
id: backend-observability
track: backend
module: Deployment and Cloud
order: 6
title: Observability
summary: Structured logs, RED and USE metrics, OpenTelemetry tracing, SLOs with error budgets, and debugging a latency spike end to end.
---

## Why it matters

When a payment API's p99 jumps from 200 ms to 3 s at 9 pm, you have minutes to answer three questions: is it real, where is it, and what changed? Without good telemetry you guess, restart things and hope. With it you go from an alert to a single slow span on a single dependency in a few clicks.

Senior interviews test this in two ways: directly ("how would you monitor this service?", "what is an SLO?") and in system design wrap-ups, where naming the right metrics and alerts signals that you have run systems in production, not just built them.

## Core concepts

**The three signals.**

- **Logs:** discrete events with context. Good for "what exactly happened to request X".
- **Metrics:** numbers aggregated over time (counters, gauges, histograms). Cheap to store, fast to query, good for alerting and trends.
- **Traces:** the path of one request through services, as a tree of timed **spans**. Good for "where did the time go".

They work best when linked: every log line carries the `trace_id`, and metrics dashboards link to example traces (exemplars).

**Structured logs.** Log JSON, not prose: `{"level":"error","msg":"charge failed","orderId":"o_123","provider":"razorpay","durationMs":2140,"trace_id":"..."}`. You can filter and aggregate on fields. Use a fast logger (pino), log to stdout and let the platform ship logs. Never log secrets, tokens, card numbers or full PII; redact at the logger.

**Metric types.**

- **Counter:** only goes up (requests, errors). Query as a rate.
- **Gauge:** goes up and down (queue depth, open connections, heap used).
- **Histogram:** counts observations in buckets (request duration). Lets you compute percentiles across instances. Averages hide tail latency, so alert on p95/p99, not mean.

Watch **cardinality**: every unique label combination is a separate time series. Labels like `route="/orders/:id"` are fine; `userId` or the raw URL will explode your metrics bill and can take the backend down.

**RED for services** (request-driven): **R**ate (requests/s), **E**rrors (failed requests/s or %), **D**uration (latency histogram). One RED dashboard per service and per key dependency.

**USE for resources** (CPU, memory, disk, connection pools, the event loop): **U**tilisation (% busy), **S**aturation (work queued: run queue, pool waiters, event-loop lag), **E**rrors. For Node, **event-loop lag** and **pool wait time** are the saturation signals that matter most.

**Tracing with OpenTelemetry (OTel).** OTel is the vendor-neutral standard: an SDK in your app, auto-instrumentation for http, express, pg, mongodb, ioredis, and an exporter that sends spans (OTLP) to a collector, which forwards to Jaeger, Tempo, Honeycomb, Datadog or X-Ray. Context propagates between services in the W3C `traceparent` header. Sample to control cost: head sampling (keep 10% at the start) is simple; tail sampling in the collector (keep all errors and slow traces) is smarter.

**SLIs, SLOs and error budgets.**

- **SLI:** a measured ratio of good events, e.g. "requests to `/charge` that return non-5xx in under 500 ms" divided by all requests.
- **SLO:** the target for that SLI over a window, e.g. 99.9% over 30 days.
- **Error budget:** 100% - SLO. At 99.9% over 30 days that is 43.2 minutes of total failure, or 0.1% of requests. While budget remains, ship features; when it is spent, prioritise reliability.

**Alerting.** Page on **symptoms users feel** (SLO burn), not on causes (CPU 80%). **Burn-rate alerts** fire when you consume budget too fast: a burn rate of 14.4 over 1 hour spends 2% of a 30-day budget, which is worth a page; a slow burn of 1 to 3 over 6 hours is worth a ticket. Every page must be actionable and link to a runbook. Cause-level signals (disk filling, cert expiring) become tickets or low-urgency alerts.

## Worked example

**Scenario:** at 21:05 a burn-rate alert fires for the `orders` service: p99 latency on `POST /orders` went from 250 ms to 2.8 s, errors are flat. Walk it end to end.

First, the instrumentation that makes this possible. Tracing is loaded before anything else:

```ts
// tracing.ts, compiled to CommonJS and loaded first: node --require ./dist/tracing.js dist/server.js
import {NodeSDK} from '@opentelemetry/sdk-node';
import {getNodeAutoInstrumentations} from '@opentelemetry/auto-instrumentations-node';
import {OTLPTraceExporter} from '@opentelemetry/exporter-trace-otlp-http';

const sdk = new NodeSDK({
  serviceName: 'orders',
  traceExporter: new OTLPTraceExporter({url: process.env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT}),
  instrumentations: [getNodeAutoInstrumentations()],
});
sdk.start();
process.on('SIGTERM', () => void sdk.shutdown());
```

RED metrics and event-loop lag with prom-client, plus pino logs that carry the trace id:

```ts
import express from 'express';
import pino from 'pino';
import client from 'prom-client';
import {trace} from '@opentelemetry/api';

client.collectDefaultMetrics(); // includes nodejs_eventloop_lag_p99_seconds, process_open_fds, heap
const httpDuration = new client.Histogram({
  name: 'http_request_duration_seconds',
  help: 'HTTP request duration',
  labelNames: ['method', 'route', 'status'],
  buckets: [0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
});

const log = pino({
  redact: ['req.headers.authorization', '*.cardNumber'],
  mixin() {
    const span = trace.getActiveSpan();
    return span ? {trace_id: span.spanContext().traceId} : {};
  },
});

const app = express();
app.use((req, res, next) => {
  const end = httpDuration.startTimer({method: req.method});
  res.on('finish', () => end({route: req.route?.path ?? 'unmatched', status: String(res.statusCode)}));
  next();
});
app.get('/metrics', async (_req, res) => {
  res.set('content-type', client.register.contentType);
  res.send(await client.register.metrics());
});
```

Note `route` uses the Express route pattern, not `req.url`, to keep cardinality bounded.

Now the investigation.

1. **Is it real and how big?** The p99 query confirms it, per route:

```text
# PromQL, run in Grafana or the Prometheus UI
histogram_quantile(0.99, sum by (le, route) (rate(http_request_duration_seconds_bucket{route="/orders"}[5m])))
```

Only `/orders` is slow; other routes are normal. So it is not the whole process (GC, event loop), and probably a dependency used by this route.

2. **What changed?** Check deploys and config changes around 21:00. No deploy. A marketing push went out at 21:00 (traffic up 3x).

3. **Where is the time?** Open slow traces for `POST /orders` (filter duration > 2 s). The span tree shows `pg.query INSERT orders` 20 ms, `redis GET` 1 ms, but a **2.5 s gap before the `pg.query` span starts**. Time spent waiting before a query starts is time waiting for a connection: pool saturation.

4. **Confirm with USE on the pool.** The `pg` pool is 10 per instance. Export its saturation:

```ts
import {Pool} from 'pg';
import client from 'prom-client';

export const pool = new Pool({max: 10, connectionTimeoutMillis: 3_000});
new client.Gauge({name: 'pg_pool_waiting', help: 'Clients waiting for a connection', collect() { this.set(pool.waitingCount); }});
new client.Gauge({name: 'pg_pool_total', help: 'Open connections', collect() { this.set(pool.totalCount); }});
```

`pg_pool_waiting` is at 40+ on every instance, and the logs (filtered by `trace_id` from a slow trace) show that the handler also calls a fraud-check API **while holding a transaction open**, keeping each connection busy for 300 ms instead of 20 ms.

5. **Mitigate, then fix.** Mitigate now: scale out instances (check the DB's `max_connections` first). Fix properly: call the fraud API before opening the transaction, so connections are held for milliseconds. Add an alert on `pg_pool_waiting > 0` for 5 minutes as a ticket-level cause signal.

6. **Afterwards:** a blameless postmortem with the timeline, how much error budget was spent, and the action items.

## Trade-offs

- **Logs vs metrics cost.** Logs are rich but expensive at volume; metrics are cheap but pre-aggregated. Keep high-volume signals as metrics, sample debug logs, and keep error logs in full.
- **Head vs tail sampling.** Head sampling is cheap and simple but may drop the one slow trace you need. Tail sampling keeps interesting traces but needs a collector tier that buffers spans.
- **Tight vs loose SLOs.** 99.99% sounds good but leaves 4.3 minutes a month and slows every release. Set SLOs from what users need and what dependencies can deliver.
- **Vendor vs self-hosted.** Datadog/New Relic are fast to adopt and get expensive with hosts and cardinality. Prometheus + Grafana + Tempo/Loki are cheap per GB but you run them. OTel keeps the choice reversible.

## Common mistakes

- Alerting on CPU or memory thresholds that wake people up for nothing, while a real user-facing error spike goes unnoticed.
- Using averages for latency.
- High-cardinality labels (user ids, raw URLs) on metrics.
- Logs without a request or trace id, so you cannot follow one request.
- Logging full request bodies with tokens or PII.
- Dashboards with 60 panels and no clear "is it healthy?" view at the top.

## Practice

1. Define two SLIs and SLOs for a checkout API, and compute the monthly error budget for each in minutes and in requests at 2,000 requests per minute.
2. Hands-on (laptop): add the prom-client middleware above to an Express app, run Prometheus and Grafana with Docker, and build a RED dashboard. Load it with `npx autocannon` and add a route that sleeps randomly to see p99 diverge from p50.
3. Hands-on: add OpenTelemetry auto-instrumentation and run Jaeger (`docker run -p 16686:16686 -p 4318:4318 jaegertracing/all-in-one`). Make one request that calls Mongo and Redis and find each span.
4. Explain why a pool-wait gap shows up as empty time in a trace, and which metric confirms it.
5. Write the alert rules (in words) for a 99.9% SLO: one page-level, one ticket-level.

## Interview talking points

- "RED for every service, USE for every resource; in Node the key saturation signals are event-loop lag and pool wait."
- Percentiles from histograms, never averages; keep metric labels low-cardinality.
- Traces show where time goes; correlate them with logs through the trace id.
- Page on SLO burn rate (user-facing symptoms), ticket on causes.
- Debug a spike in order: scope it (which route, which instances), check what changed, find the slow span, confirm with a resource metric, mitigate, then fix and write the postmortem.
