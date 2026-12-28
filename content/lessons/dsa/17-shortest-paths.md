---
id: dsa-shortest-paths
track: dsa
module: Graphs
order: 17
title: Shortest Paths with Dijkstra and 0-1 BFS
summary: Pick BFS, 0-1 BFS, Dijkstra or Bellman-Ford by edge weights and constraints, and write a binary heap since JS has none.
---

## Why it matters

Shortest path is the core of Uber-style questions (ETA, cheapest route, network latency), and Dijkstra is one of the few classic algorithms interviewers expect you to write from memory. In JavaScript there is no built-in priority queue, so you must also write a small binary heap quickly and correctly. Java interviewers will expect `PriorityQueue` with a comparator.

The real test is choosing the right algorithm for the edge weights and constraints, then justifying it.

## Core idea

Pick by edge weights:

| Edge weights | Algorithm | Time |
|---|---|---|
| All equal (unweighted) | BFS | O(V + E) |
| Only 0 or 1 | 0-1 BFS (deque, or two-level queue) | O(V + E) |
| Non-negative | Dijkstra with a binary heap | O((V + E) log V) |
| Negative edges, or "at most k edges" | Bellman-Ford (k rounds) | O(k * E) |
| All pairs, small V (<= 400) | Floyd-Warshall | O(V^3) |

**Dijkstra (lazy version):**

1. `dist[src] = 0`, all others Infinity. Push `[0, src]` into a min-heap.
2. Pop the smallest `[d, u]`. If `d > dist[u]`, it is a stale entry, skip it.
3. For each edge `u -> v` with weight `w`: if `d + w < dist[v]`, update `dist[v]` and push `[dist[v], v]`.

Why it works: when a node is popped with `d === dist[u]`, no shorter path can exist, because every other path goes through a node with distance `>= d` and edges are non-negative. That is also why negative edges break it.

**Variants by changing the "distance" combine rule:**

- **Path With Minimum Effort:** the cost of a path is the max edge on it. Relax with `max(d, w)` instead of `d + w`.
- **Swim in Rising Water:** cost is the max cell height on the path. Same `max` relaxation.
- **Path with Maximum Probability:** maximise a product of probabilities in [0, 1]. Use a max-heap and relax with `d * p`. Works because multiplying by `p <= 1` never increases the value, the mirror of non-negative weights.

**0-1 BFS:** when weights are 0 or 1, a deque replaces the heap. Push 0-weight neighbours to the front and 1-weight neighbours to the back. JS has no deque, so the simplest correct version processes cost levels: a list for the current cost `d`, where 0-edges append to the same list and 1-edges append to the next list.

**Bellman-Ford with k stops (Cheapest Flights Within K Stops):** run `k + 1` rounds. In each round, relax every edge using a copy of the previous round's distances, so a single round cannot chain multiple edges. Plain Dijkstra on cost alone is wrong here because a cheaper path may use too many stops.

## Worked example

**Network Delay Time.** `times[i] = [u, v, w]` is a directed edge with travel time `w`. A signal starts at node `k` (nodes are 1..n). Return the time for all nodes to receive it, or -1.

The answer is the max over all shortest distances from `k`.

Dry run: `times = [[2,1,1], [2,3,1], [3,4,1]]`, `n = 4`, `k = 2`.

| Pop | dist[1..4] | Pushes |
|---|---|---|
| init | [Inf, 0, Inf, Inf] | [0, 2] |
| [0, 2] | [1, 0, 1, Inf] | [1, 1], [1, 3] |
| [1, 1] | no outgoing edges | |
| [1, 3] | [1, 0, 1, 2] | [2, 4] |
| [2, 4] | no outgoing edges | |

Max distance = 2.

```ts
// Minimal binary heap. `less(a, b)` = a should come out before b.
class Heap<T> {
  private a: T[] = [];
  constructor(private less: (x: T, y: T) => boolean) {}
  get size(): number {
    return this.a.length;
  }
  push(v: T): void {
    const a = this.a;
    a.push(v);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (!this.less(a[i], a[p])) break;
      [a[i], a[p]] = [a[p], a[i]];
      i = p;
    }
  }
  pop(): T | undefined {
    const a = this.a;
    if (a.length === 0) return undefined;
    const top = a[0];
    const last = a.pop()!;
    if (a.length > 0) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < a.length && this.less(a[l], a[m])) m = l;
        if (r < a.length && this.less(a[r], a[m])) m = r;
        if (m === i) break;
        [a[i], a[m]] = [a[m], a[i]];
        i = m;
      }
    }
    return top;
  }
}

function networkDelayTime(times: number[][], n: number, k: number): number {
  const adj: [number, number][][] = Array.from({ length: n + 1 }, () => []);
  for (const [u, v, w] of times) adj[u].push([v, w]);
  const dist = new Array<number>(n + 1).fill(Infinity);
  dist[k] = 0;
  const heap = new Heap<[number, number]>((x, y) => x[0] < y[0]); // [dist, node]
  heap.push([0, k]);
  while (heap.size > 0) {
    const [d, u] = heap.pop()!;
    if (d > dist[u]) continue; // stale entry
    for (const [v, w] of adj[u]) {
      const nd = d + w;
      if (nd < dist[v]) {
        dist[v] = nd;
        heap.push([nd, v]);
      }
    }
  }
  let ans = 0;
  for (let i = 1; i <= n; i++) ans = Math.max(ans, dist[i]);
  return ans === Infinity ? -1 : ans;
}
```

Java version with `PriorityQueue`:

```java
int networkDelayTime(int[][] times, int n, int k) {
    List<List<int[]>> adj = new ArrayList<>();
    for (int i = 0; i <= n; i++) adj.add(new ArrayList<>());
    for (int[] t : times) adj.get(t[0]).add(new int[]{t[1], t[2]});
    int[] dist = new int[n + 1];
    Arrays.fill(dist, Integer.MAX_VALUE);
    dist[k] = 0;
    PriorityQueue<int[]> pq = new PriorityQueue<>((a, b) -> Integer.compare(a[0], b[0]));
    pq.offer(new int[]{0, k});
    while (!pq.isEmpty()) {
        int[] cur = pq.poll();
        int d = cur[0], u = cur[1];
        if (d > dist[u]) continue;
        for (int[] e : adj.get(u)) {
            int v = e[0], nd = d + e[1];
            if (nd < dist[v]) {
                dist[v] = nd;
                pq.offer(new int[]{nd, v});
            }
        }
    }
    int ans = 0;
    for (int i = 1; i <= n; i++) ans = Math.max(ans, dist[i]);
    return ans == Integer.MAX_VALUE ? -1 : ans;
}
```

Use `Integer.compare` rather than `a[0] - b[0]`: subtraction overflows for large values and gives a wrong order.

0-1 BFS template (Minimum Obstacle Removal: moving into a cell costs its value, 0 or 1):

```ts
function minimumObstacles(grid: number[][]): number {
  const m = grid.length, n = grid[0].length;
  const dist = new Array<number>(m * n).fill(Infinity);
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  dist[0] = 0;
  let cur: number[] = [0];
  for (let d = 0; cur.length > 0; d++) {
    const next: number[] = [];
    for (let h = 0; h < cur.length; h++) { // cur may grow while we scan it
      const id = cur[h];
      if (dist[id] !== d) continue; // stale: improved after it was queued
      const r = Math.floor(id / n), c = id % n;
      for (const [dr, dc] of dirs) {
        const nr = r + dr, nc = c + dc;
        if (nr < 0 || nc < 0 || nr >= m || nc >= n) continue;
        const nid = nr * n + nc, w = grid[nr][nc];
        if (d + w < dist[nid]) {
          dist[nid] = d + w;
          (w === 0 ? cur : next).push(nid); // 0-edge: same level, 1-edge: next level
        }
      }
    }
    cur = next;
  }
  return dist[m * n - 1];
}
```

## Complexity

- Dijkstra with a binary heap (lazy deletion): O((V + E) log V) time. The heap can hold up to E entries, so O(V + E) space.
- 0-1 BFS: O(V + E). Each node is finalised once, and each edge is relaxed a constant number of times.
- Bellman-Ford with k rounds: O(k * E) time, O(V) space.
- Grid versions: V = m * n, E is about 4 * m * n.

## Common mistakes

- **Dijkstra with negative edges.** It finalises nodes too early. Use Bellman-Ford.
- **Skipping the stale check.** Without `if (d > dist[u]) continue`, you re-relax from outdated entries. Still correct, but it can degrade badly.
- **Using `visited` on push.** In Dijkstra, a node's distance can still improve after it was pushed. Mark it final on pop (or use the stale check), not on push.
- **Cheapest Flights with Dijkstra on cost only.** A cheap path with too many stops can block a valid one. Use Bellman-Ford rounds, or put `(cost, node, stops)` in the heap and track best stops per node.
- **Bellman-Ford rounds without copying.** Relaxing in place lets one round use several edges, breaking the k-stops limit.
- **Using an array sorted on every insert** as a priority queue. That is O(V) per push. Write the heap.

## Practice

1. **Recognition.** For each, name the algorithm: Shortest Path in Binary Matrix (unweighted, 8 directions), Network Delay Time, Minimum Cost to Make at Least One Valid Path in a Grid, Cheapest Flights Within K Stops. (BFS, Dijkstra, 0-1 BFS, Bellman-Ford.)
2. **Explain out loud: Path With Minimum Effort.** Explain why replacing `d + w` with `max(d, w)` keeps Dijkstra correct. Mention the alternative: binary search on effort plus BFS.
3. **Explain out loud: Minimum Cost to Make at Least One Valid Path.** Each cell has an arrow. Following it costs 0, any other direction costs 1. Why is this a 0-1 BFS?
4. **Edge case: Shortest Path in Binary Matrix.** `grid[0][0] === 1`, and a 1x1 grid `[[0]]`. Expected answers: -1 and 1.
5. **Edge case: Swim in Rising Water.** What is `dist` of the start cell? (Its own height, not 0.)

## Interview talking points

- "Edges are non-negative and weighted, so Dijkstra. JS has no priority queue, so I'll write a small binary heap: push sifts up, pop moves the last element to the root and sifts down."
- "I use lazy deletion: push duplicates and skip stale entries on pop. That avoids a decrease-key operation and keeps the code short."
- "If weights were only 0 or 1, I'd use 0-1 BFS for O(V + E). If there were negative edges or a stop limit, Bellman-Ford."
- Real-world link: routing engines (OSRM, Google Maps) start from Dijkstra and add A* heuristics and precomputed contraction hierarchies, since plain Dijkstra on a country-sized road graph is too slow per request.
