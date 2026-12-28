---
id: backend-node-internals
track: backend
module: Messaging and Runtime
order: 8
title: Node.js Internals and the Event Loop
summary: V8, libuv, event loop phases, microtasks, the thread pool, backpressure, workers, cluster and memory leak hunting.
---

## Why it matters

You have written Node for six years, so interviewers will push past "Node is single-threaded and non-blocking". Expect questions like "why did p99 latency spike when one endpoint parsed a big JSON", "why does `fs.readFile` slow down DNS lookups", or "how did you find that memory leak". Answering with libuv phases, the thread pool size and a heap snapshot story marks you as senior.

## Core concepts

**V8.** V8 compiles JavaScript: the Ignition interpreter produces bytecode, and hot functions are optimized by TurboFan (with Sparkplug/Maglev tiers in between). Optimizations assume stable object shapes (hidden classes). Adding properties in different orders or changing a field's type causes deoptimization. V8 also owns the heap and the garbage collector: a young generation (scavenger, fast, frequent) and an old generation (mark-sweep-compact, mostly concurrent but with pauses).

**libuv.** libuv provides the event loop and asynchronous I/O. Network sockets use the OS readiness APIs (epoll on Linux, kqueue on macOS), so thousands of connections need no threads. Work the OS cannot do asynchronously goes to the **libuv thread pool**: file system calls, `dns.lookup` (uses `getaddrinfo`), `crypto.pbkdf2`, `crypto.scrypt`, `crypto.randomBytes` (async form), and zlib. The pool has **4 threads by default** (`UV_THREADPOOL_SIZE`, max 1024), shared by all of these.

**Event loop phases.** Each iteration of the loop runs:

1. **timers**: expired `setTimeout` / `setInterval` callbacks.
2. **pending callbacks**: some deferred system errors.
3. **idle, prepare**: internal.
4. **poll**: wait for I/O and run I/O callbacks. If nothing else is scheduled, the loop blocks here.
5. **check**: `setImmediate` callbacks.
6. **close callbacks**: `socket.on('close')` and similar.

**Microtasks.** After each callback (not each phase), Node drains the `process.nextTick` queue first, then the promise microtask queue. Both drain completely before the loop continues, so a recursive `nextTick` or an endless promise chain can starve I/O.

**Blocking the loop.** Any synchronous CPU work runs on the main thread and delays every other request: `JSON.parse` of a 50 MB body, a catastrophic regex, `bcrypt.hashSync`, sorting a million items, sync `fs` calls. Measure it with `perf_hooks.monitorEventLoopDelay()`.

**Streams and backpressure.** A readable stream piped to a writable stream respects `highWaterMark`: when `writable.write()` returns `false`, the producer should stop until `'drain'`. `stream.pipeline()` handles backpressure, errors and cleanup for you. Ignoring the return value of `write()` buffers everything in memory.

**worker_threads.** Real threads, each with its own V8 isolate and event loop. Use them for CPU-bound work (image resize, PDF generation, heavy parsing). Data is passed by structured clone, or zero-copy with transferable `ArrayBuffer`s or `SharedArrayBuffer`. Use a pool (for example Piscina) rather than one worker per request.

**cluster.** Forks multiple processes that share a listening port. The primary distributes connections (round-robin on Linux by default). In containers the usual choice is one process per container and letting Kubernetes or PM2 scale replicas.

**Memory leaks.** Typical causes: unbounded in-memory caches (a `Map` that only grows), event listeners added per request and never removed, closures holding large objects, timers never cleared, and global arrays for "debug". Symptoms: heap grows across GCs, then GC pauses lengthen and the process hits `--max-old-space-size` and crashes with "JavaScript heap out of memory". Diagnose with heap snapshots: take two or three under load, compare in Chrome DevTools, and look at retainers of the objects that grew.

## Worked example

Scenario: an Express API's p99 latency jumps from 40 ms to 2 s whenever a user exports a report. The export handler builds a CSV with a big synchronous loop and also hashes a password with `pbkdf2Sync`.

Order of output, to check your mental model:

```ts
import {readFile} from 'node:fs';

setTimeout(() => console.log('timeout'), 0);
setImmediate(() => console.log('immediate'));
Promise.resolve().then(() => console.log('promise'));
process.nextTick(() => console.log('nextTick'));
readFile('package.json', () => {
  setTimeout(() => console.log('timeout in io'), 0);
  setImmediate(() => console.log('immediate in io'));
});
console.log('sync');
// sync, nextTick, promise, then timeout/immediate (order not guaranteed in main module),
// then "immediate in io" always before "timeout in io" (check phase follows poll)
```

Step 1, measure loop delay in production:

```ts
import {monitorEventLoopDelay} from 'node:perf_hooks';

const h = monitorEventLoopDelay({resolution: 20});
h.enable();
setInterval(() => {
  console.log({
    p50ms: h.percentile(50) / 1e6,
    p99ms: h.percentile(99) / 1e6,
    maxms: h.max / 1e6,
  });
  h.reset();
}, 10_000).unref();
```

Step 2, move CPU work to a worker and stream the response with backpressure:

```ts
// csv-worker.ts
import {parentPort, workerData} from 'node:worker_threads';

const rows: {id: string; amount: number}[] = workerData.rows;
const csv = ['id,amount', ...rows.map(r => `${r.id},${r.amount}`)].join('\n');
parentPort!.postMessage(csv);
```

```ts
// export route
import express from 'express';
import {Worker} from 'node:worker_threads';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {createGzip} from 'node:zlib';

function buildCsv(rows: {id: string; amount: number}[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const w = new Worker(new URL('./csv-worker.js', import.meta.url), {workerData: {rows}});
    w.once('message', resolve);
    w.once('error', reject);
  });
}

const app = express();
app.get('/export', async (_req, res, next) => {
  try {
    const rows = await loadRows(); // from the DB
    const csv = await buildCsv(rows);
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Encoding', 'gzip');
    await pipeline(Readable.from([csv]), createGzip(), res);
  } catch (e) {
    next(e);
  }
});

declare function loadRows(): Promise<{id: string; amount: number}[]>;
```

For very large exports, skip building one string: stream rows from a DB cursor through a `Transform` into `res`, which keeps memory flat. Replace `pbkdf2Sync` with async `crypto.pbkdf2` (thread pool) and, if many run in parallel, raise `UV_THREADPOOL_SIZE` so hashing does not starve `fs` and `dns.lookup`.

Step 3, capture a heap snapshot from a running process without restarting:

```bash
node --heapsnapshot-signal=SIGUSR2 --max-old-space-size=1024 dist/server.js &
kill -USR2 $!          # writes Heap.<date>.heapsnapshot in the cwd
# load two snapshots in Chrome DevTools > Memory, use the Comparison view
```

## Trade-offs

- **worker_threads vs child processes vs a separate service.** Workers are cheap and share memory via `SharedArrayBuffer`, but a crash in native code can take down the process. Child processes isolate better. A separate job service (queue plus workers) is best when CPU work is heavy or can be delayed.
- **cluster vs more containers.** cluster uses all cores in one VM. In Kubernetes, one process per pod gives cleaner metrics, restarts and resource limits.
- **Bigger thread pool.** More concurrent `fs`/crypto work, but more memory and context switching. Tune it from measurements, not guesses.
- **Raising `--max-old-space-size`.** Buys time for a real large working set, but hides leaks and lengthens GC pauses.
- **Streaming vs buffering.** Streaming keeps memory flat and starts responding sooner, but error handling after headers are sent is harder (you can only abort the connection).

## Common mistakes

- Saying "Node is single-threaded" without the nuance: your JavaScript is, libuv and V8 helpers are not.
- Using `async` on a CPU-heavy function and expecting it to stop blocking. `async` does not move work off the main thread.
- Calling `res.write()` in a loop without checking its return value.
- Forgetting `dns.lookup` uses the thread pool, so slow file I/O can delay outbound HTTP connections.
- Adding a listener per request to a long-lived emitter (the "MaxListenersExceededWarning" is the hint).
- Caching with a plain `Map` and no size limit or TTL; use an LRU.
- Ignoring `unhandledRejection`: since Node 15 it crashes the process by default.

## Practice

1. Predict, then run, the ordering snippet above. Change the top-level code to run inside an `fs.readFile` callback and explain the difference.
2. Write an Express route that runs a 2-second CPU loop. Load-test with `autocannon -c 50 -d 10` and record p99. Move the loop to a worker pool (Piscina) and compare.
3. Run four async `crypto.pbkdf2` calls with 100k iterations and time them, then run eight. Repeat with `UV_THREADPOOL_SIZE=8` and explain the numbers.
4. Create a leak by pushing request objects into a global array. Take two heap snapshots and find the retainer path in DevTools.
5. Pipe a 1 GB file to a slow HTTP client with and without `pipeline` and watch RSS with `process.memoryUsage()`.

## Interview talking points

- "JavaScript runs on one thread; libuv uses epoll for sockets and a 4-thread pool for fs, dns.lookup, crypto and zlib."
- "process.nextTick and promise microtasks drain after every callback, which is why they can starve I/O."
- "I monitor event loop delay as a first-class metric next to latency and CPU."
- "CPU-bound work goes to worker_threads or a separate job service; async alone does not help."
- "I rely on stream.pipeline for backpressure so memory stays flat for large responses."
- "For leaks I compare heap snapshots under load and follow retainers; the usual culprits are unbounded caches and listeners."
