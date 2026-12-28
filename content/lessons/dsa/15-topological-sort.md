---
id: dsa-topological-sort
track: dsa
module: Graphs
order: 15
title: Topological Sort
summary: Order the nodes of a DAG so every edge points forward, with Kahn's in-degree queue or DFS post-order, and detect cycles for free.
---

## Why it matters

Any time a problem says "prerequisites", "depends on", "must happen before", or "build order", it is asking for a topological sort. It is a favourite at Amazon and Google because it combines graph building, BFS, and cycle detection in one short problem, and has a clear real-world story: build systems, package managers, database migrations, workflow engines, and job schedulers.

## Core idea

A topological order of a directed graph lists every node so that for each edge `u -> v`, `u` comes before `v`. It exists only if the graph has no directed cycle (a DAG).

**Kahn's algorithm (BFS):**

1. Build `adj` and `indeg[v]` = number of edges into `v`.
2. Put every node with `indeg 0` in a queue. These have no unmet dependencies.
3. Pop `u`, append to the order, and for each `u -> v` decrement `indeg[v]`. When it hits 0, push `v`.
4. If the order contains all `n` nodes, it is valid. If not, the remaining nodes are in or behind a cycle.

**DFS post-order:**

Run DFS with three colours (see the Graphs lesson). When a node finishes (all its descendants are done), push it to a list. Reverse the list at the end. A gray-to-gray edge means a cycle.

Which to choose:

| | Kahn's | DFS |
|---|---|---|
| Cycle detection | `order.length < n` | back edge seen |
| Iterative | yes | recursive (or explicit stack) |
| Lexicographically smallest order | swap queue for a min-heap | awkward |
| Level / parallel rounds | process queue level by level | awkward |
| Longest path in DAG | DP in pop order | DP on post-order |

Default to Kahn's in interviews. It is iterative, avoids stack depth issues, and the "levels" view answers follow-ups like "minimum semesters" or "how many parallel rounds".

**Direction matters.** In Course Schedule, `[a, b]` means "to take `a` you must first take `b`", so the edge is `b -> a`. Say this out loud before coding.

## Worked example

**Course Schedule II.** `numCourses` courses and `prerequisites[i] = [a, b]` (take `b` before `a`). Return any valid order, or `[]` if impossible.

Dry run: `n = 4`, `prerequisites = [[1, 0], [2, 0], [3, 1], [3, 2]]`.

Edges: `0 -> 1`, `0 -> 2`, `1 -> 3`, `2 -> 3`. In-degrees: `[0, 1, 1, 2]`.

| Step | Pop | Order | In-degree changes | Queue after |
|---|---|---|---|---|
| init | | [] | | [0] |
| 1 | 0 | [0] | indeg[1] = 0, indeg[2] = 0 | [1, 2] |
| 2 | 1 | [0, 1] | indeg[3] = 1 | [2] |
| 3 | 2 | [0, 1, 2] | indeg[3] = 0 | [3] |
| 4 | 3 | [0, 1, 2, 3] | | [] |

All 4 nodes placed, so `[0, 1, 2, 3]` is valid. Add `[0, 3]` (edge `3 -> 0`) and node 0 never reaches in-degree 0, the queue starts empty, and we return `[]`.

```ts
function findOrder(numCourses: number, prerequisites: number[][]): number[] {
  const adj: number[][] = Array.from({ length: numCourses }, () => []);
  const indeg = new Array<number>(numCourses).fill(0);
  for (const [course, pre] of prerequisites) {
    adj[pre].push(course); // pre -> course
    indeg[course]++;
  }
  const order: number[] = [];
  for (let i = 0; i < numCourses; i++) if (indeg[i] === 0) order.push(i);
  // `order` doubles as the queue: head walks through it
  for (let head = 0; head < order.length; head++) {
    const u = order[head];
    for (const v of adj[u]) {
      if (--indeg[v] === 0) order.push(v);
    }
  }
  return order.length === numCourses ? order : [];
}
```

Course Schedule I is the same code returning `order.length === numCourses`.

DFS version, useful when the interviewer asks for it:

```ts
function topoDfs(n: number, adj: number[][]): number[] | null {
  const state = new Uint8Array(n); // 0 new, 1 on path, 2 done
  const post: number[] = [];
  const dfs = (u: number): boolean => {
    state[u] = 1;
    for (const v of adj[u]) {
      if (state[v] === 1) return false; // cycle
      if (state[v] === 0 && !dfs(v)) return false;
    }
    state[u] = 2;
    post.push(u); // all descendants already placed
    return true;
  };
  for (let u = 0; u < n; u++) if (state[u] === 0 && !dfs(u)) return null;
  return post.reverse();
}
```

**Longest path follow-up (Parallel Courses III).** Each course takes `time[i]` months; courses can run in parallel. The answer is the longest weighted path in the DAG. In Kahn's loop, keep `finish[v] = max(finish[v], finish[u] + time[v])` when relaxing `u -> v`, with `finish[i] = time[i]` initially. The answer is `max(finish)`.

**Alien Dictionary.** Compare each adjacent pair of words, find the first differing character `a != b`, and add edge `a -> b`. Only the first difference counts. If no difference exists and the first word is longer (`"abc"` before `"ab"`), the input is invalid. Then run Kahn's on the letters that appear.

## Complexity

- Kahn's and DFS: O(V + E) time, O(V + E) space for the adjacency list.
- Lexicographically smallest order with a min-heap: O((V + E) log V).
- Alien Dictionary: O(C) where C is the total number of characters across words, since building edges scans each adjacent pair once.

## Common mistakes

- **Reversed edges.** `[a, b]` in Course Schedule means `b -> a`. Getting it backwards still produces a "valid" order for the reversed graph, which is wrong and hard to spot in a dry run.
- **Forgetting isolated nodes.** Nodes with no edges have in-degree 0 and must be in the initial queue. If you build nodes only from edges (common in Alien Dictionary), add every letter that appears in any word.
- **Duplicate edges.** In Alien Dictionary two word pairs can produce the same `a -> b`. Either dedupe with a Set or make sure in-degree counts match the adjacency list exactly (both counted twice is fine).
- **Using `Array.shift()`** for the queue. Use a head index.
- **Claiming the order is unique.** Many orders can be valid. It is unique only if the queue never holds more than one node at a time.
- **DFS without three states.** A two-state visited array cannot tell "on the current path" from "finished earlier", so it reports false cycles on diamonds like the example above.

## Practice

1. **Recognition.** Which of these need a topological sort: Course Schedule, Number of Islands, Alien Dictionary, Find Eventual Safe States? (1, 3, 4. Number of Islands is plain BFS/DFS.)
2. **Explain out loud: Find Eventual Safe States.** Reverse every edge and run Kahn's starting from terminal nodes (out-degree 0 in the original). Explain why nodes that never get processed are exactly those that can reach a cycle.
3. **Explain out loud: Minimum Height Trees.** Peel leaves (degree 1) layer by layer, like Kahn's on an undirected tree. Why do at most 2 nodes remain, and why are they the answer?
4. **Edge case: Alien Dictionary.** Input `["abc", "ab"]`. What do you return and why?
5. **Edge case: Course Schedule IV.** You need `isPrereq[u][v]` for many queries. Explain propagating ancestor sets along the topological order (each node's set is the union of its parents' sets plus the parents, O(n * E) with a boolean matrix) so each query is O(1), instead of a BFS per query.

## Interview talking points

- "This is a dependency graph. A valid order exists only if it is a DAG, so the same pass gives me cycle detection: if Kahn's places fewer than n nodes, there is a cycle."
- "Edge direction: `[a, b]` means b must come first, so I add `b -> a`."
- "O(V + E) time and space. I use Kahn's because it is iterative and also tells me the number of parallel rounds if I process it level by level."
- Real-world link: npm/yarn install order, Bazel/Gradle build graphs, Airflow DAGs, and running DB migrations in dependency order all rely on topological sort. Cycle detection there is the "circular dependency" error.
