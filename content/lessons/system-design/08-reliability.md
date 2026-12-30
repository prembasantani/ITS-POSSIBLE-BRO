---
id: sd-reliability
track: system-design
module: Quick revision
order: 8
title: Reliability Patterns
summary: Timeouts, retries with backoff and jitter, circuit breakers, bulkheads, rate limiting and graceful degradation.
---

## Why it matters

"What happens when this dependency is slow?" is the question that separates senior from mid-level answers. Most real outages are not a server dying; they are a dependency getting slow, threads or connections piling up, retries multiplying the load, and the failure spreading upstream. Interviewers at Amazon and Uber in particular probe this: timeouts, retry budgets, circuit breakers, load shedding, and what the user sees when things degrade. You have dealt with payment gateways and bank APIs timing out; this lesson gives you the vocabulary and numbers.

## Core concepts

### SLIs, SLOs and error budgets

- **SLI**: a measured indicator, e.g. fraction of requests completing in under 300 ms with a non-5xx status.
- **SLO**: target for the SLI, e.g. 99.9 % over 30 days.
- **Error budget**: 0.1 % of 30 days = 43 minutes of failure per month. When it's spent, slow down releases.

Availability math: 99.9 % = 8.8 h/year; 99.99 % = 53 min/year. Serial dependencies multiply: a request that needs five services at 99.9 % each is at most 99.5 % available. Redundancy (two independent replicas at 99 %) gives 1 - 0.01^2 = 99.99 %, if failures are truly independent.

### Timeouts

Every network call needs a timeout. Node's `fetch` and many clients have no timeout by default, so a hung TCP connection waits forever.

- Set timeouts from the dependency's latency distribution: about p99.9 plus margin, not "30 s to be safe".
- Use **deadlines** across hops: if the client gives 2 s total, and you've spent 1.5 s, the next call gets 0.5 s, not its usual 1 s.
- Separate connect timeout (short, ~1 s) from read timeout.

Little's Law explains why timeouts matter: concurrency = throughput x latency. At 1,000 req/s and 50 ms latency, 50 requests are in flight. If a dependency slows to 5 s, in-flight requests become 5,000. Connection pools, memory and sockets run out, and your healthy endpoints fail too.

### Retries

Retries fix transient failures and amplify overload. Rules:

1. Retry only **idempotent** operations, or ones with an idempotency key.
2. Retry only **transient** errors: timeouts, connection resets, 502/503/504, 429 (respect `Retry-After`). Never 400/401/403/404/409/422.
3. **Exponential backoff with jitter**: `sleep = random(0, min(cap, base * 2^attempt))` ("full jitter"). Without jitter, clients retry in synchronised waves.
4. **Cap attempts** (2-3) and use a **retry budget**: retries must stay under about 10 % of total requests per client. This stops retry storms.
5. Retry at **one layer**. If the mobile app, the API gateway, the service and the DB client each retry 3 times, one failure turns into 3^4 = 81 attempts.

### Circuit breakers

A breaker wraps a dependency and tracks failures:

- **Closed**: calls pass through. If failure rate over a rolling window (say 50 % over the last 20+ calls in 10 s) is exceeded, go Open.
- **Open**: fail immediately for a cool-down (e.g. 30 s), without calling the dependency. Return a fallback.
- **Half-open**: let a few trial calls through. Success closes; failure re-opens.

Benefits: fast failure frees resources, and the dependency gets breathing room to recover. Libraries: `opossum` for Node, Resilience4j for Java, Envoy outlier detection at the mesh level.

### Bulkheads

Isolate resources per dependency or per traffic class so one slow thing can't consume everything:

- Separate connection pools / concurrency limits per downstream (the slow KYC vendor gets at most 50 concurrent calls).
- Separate worker pools or queues for report generation vs real-time API traffic.
- Separate deployments for critical paths (checkout) vs non-critical (recommendations).

### Rate limiting and load shedding

- **Rate limiting** protects you from clients (per API key, per user, per IP). Algorithms and a Redis implementation are in the rate limiter case study.
- **Load shedding** protects you from total load. When in-flight requests or queue time exceed a threshold, reject low-priority work early with 503, keeping latency good for the rest. Shedding at the edge is cheaper than timing out deep inside.
- **Priority**: payments and login before analytics and recommendations.

### Graceful degradation

Decide the fallback per feature: cached or default recommendations, hide the "frequently bought together" widget, accept the order and confirm payment asynchronously, serve stale balances with a "last updated" note (only when correct to do so). Feature flags let you turn off expensive features during incidents.

### Other patterns

- **Health checks** and **outlier ejection** at the LB or mesh: stop sending to the instance with high error rates.
- **Hedged requests**: for idempotent reads with long tails, send a second request after p95 latency elapses and take the first response. Cuts p99 at a small extra cost (around 5 % more requests).
- **Idempotency** makes retries safe; see API design and payments.
- **Chaos testing**: inject latency and failures to check timeouts and fallbacks actually work.

## Worked example

An Express checkout endpoint calls a fraud-scoring service (p99 = 120 ms) and a recommendation service (non-critical). Requirements: total p99 under 800 ms, never block checkout on recommendations, and don't overload fraud scoring when it struggles.

```ts
import CircuitBreaker from 'opossum';

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

async function fetchJson<T>(url: string, body: unknown, timeoutMs: number): Promise<T> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    const err = new Error(`HTTP ${res.status}`) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }
  return (await res.json()) as T;
}

function isTransient(err: unknown): boolean {
  const e = err as { name?: string; status?: number };
  if (e.name === 'TimeoutError' || e.name === 'AbortError') return true;
  if (e.status === undefined) return true; // network error
  return e.status === 429 || e.status === 502 || e.status === 503 || e.status === 504;
}

async function withRetry<T>(fn: () => Promise<T>, attempts = 2, baseMs = 50, capMs = 400): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await fn();
    } catch (err) {
      if (i + 1 >= attempts || !isTransient(err)) throw err;
      await sleep(Math.random() * Math.min(capMs, baseMs * 2 ** i)); // full jitter
    }
  }
}

type FraudResult = { score: number };

// Scoring is a pure read, so retrying is safe.
const fraudBreaker = new CircuitBreaker(
  (order: unknown) =>
    withRetry(() => fetchJson<FraudResult>(process.env.FRAUD_URL!, order, 250)),
  {
    timeout: 700,                 // overall cap including the retry
    errorThresholdPercentage: 50,
    volumeThreshold: 20,          // need 20 calls in the window before tripping
    resetTimeout: 30_000,         // try half-open after 30 s
  },
);
// Degrade: when scoring is unavailable, allow low-value orders and queue
// high-value ones for manual review instead of failing checkout.
fraudBreaker.fallback(() => ({ score: -1 }));

export async function scoreOrder(order: { totalMinor: number }) {
  const { score } = (await fraudBreaker.fire(order)) as FraudResult;
  if (score === -1) {
    return order.totalMinor < 500_000 ? 'allow' : 'manual_review';
  }
  return score > 0.9 ? 'block' : 'allow';
}

export async function recommendations(userId: string): Promise<string[]> {
  try {
    return await fetchJson<string[]>(process.env.RECS_URL!, { userId }, 150); // no retry
  } catch {
    return []; // non-critical: hide the widget
  }
}
```

Why these numbers: fraud p99 is 120 ms, so a 250 ms per-attempt timeout leaves margin; two attempts plus backoff stay under 700 ms, which fits the 800 ms budget. Recommendations get 150 ms and no retry because they are optional. The breaker's fallback is a business decision (allow small orders, review big ones), which is exactly the kind of answer interviewers want to hear.

Also run calls in parallel where possible (`Promise.all` for fraud and recommendations) so latency is the max, not the sum.

## Trade-offs

| Pattern | Gain | Cost |
|---|---|---|
| Short timeouts | Fast failure, resources freed | False failures on legit slow requests |
| Retries | Hide transient blips | Amplify load; need idempotency |
| Circuit breaker | Stops cascades, lets dependency recover | Rejects some requests that would have succeeded; tuning |
| Bulkheads | Failure isolation | Lower peak utilisation, more pools to tune |
| Load shedding | Protects latency for admitted traffic | Some users get errors by design |
| Hedged requests | Lower tail latency | Extra load; only for idempotent reads |
| Fail open | Availability | Risk (e.g. letting fraud through) |
| Fail closed | Safety | Lost revenue during the outage |

## Common mistakes

- No timeouts on outbound HTTP, DB or Redis calls.
- Retrying at every layer, multiplying load during an outage.
- Retrying non-idempotent POSTs (duplicate charges, duplicate SMS).
- Exponential backoff without jitter.
- Circuit breaker with no fallback, so it just converts slow errors into fast errors with no product decision behind it.
- Health checks that include dependencies, so one bad dependency drains the fleet.
- Treating a queue as a reliability fix without monitoring lag.
- Claiming 99.99 % for a system with five serial 99.9 % dependencies.

## Practice

1. **Estimate.** A service handles 2,000 req/s with 40 ms average latency and has a pool of 200 connections to a vendor. The vendor slows to 2 s. How many concurrent calls do you need, and what happens? (80 normally; 4,000 when slow, far over the 200 pool, so requests queue and time out.)
2. **What breaks if** the mobile app retries 3 times, the gateway retries 2 times, and the service retries 3 times against a database that is failing? Count the attempts per user action.
3. Define SLOs and an error budget for a payments API and a reporting API. Explain why they differ.
4. A KYC vendor has a 10-minute outage during peak onboarding. Design the degradation: what the user sees, what is queued, and how you catch up without overloading the vendor afterwards.
5. **Out loud, 5 minutes.** Explain the circuit breaker states, how you choose thresholds, and what the fallback is for a payment gateway.

## Interview talking points

- "Every outbound call has a timeout derived from the dependency's p99, and we propagate a deadline through hops."
- "Retries happen at one layer, at most two attempts, with full jitter, and only for idempotent or keyed requests."
- "A breaker per dependency fails fast when the error rate crosses 50 %, and the fallback is a business decision: here, manual review for high-value orders."
- "Bulkheads keep the slow vendor from exhausting the pool that checkout needs."
- "Under overload we shed low-priority traffic at the edge so checkout latency stays within SLO."
- "With Little's Law: 1,000 req/s at 5 s latency means 5,000 in flight, which is why timeouts matter more than capacity."
