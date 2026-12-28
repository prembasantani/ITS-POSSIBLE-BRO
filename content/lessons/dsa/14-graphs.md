---
id: dsa-graphs
track: dsa
module: Graphs
order: 14
title: Graphs BFS, DFS, Islands and Cycles
summary: Build the adjacency list, pick BFS for shortest hops and DFS for reachability, and detect cycles with colours or parents.
---

## Why it matters

Graph questions are the most common Medium at Uber, Amazon and Google. Many of them do not say "graph". A grid, a dependency list, a word ladder, or "friends of friends" are all graphs. The interviewer is testing whether you can model the problem as nodes and edges, choose BFS or DFS for the right reason, and avoid revisiting nodes.

For a backend engineer this maps to service dependency graphs, crawling, permission inheritance, and "is there a cycle in these foreign keys / imports / workflow steps".

## Core idea

**Model first.** Decide what a node is (cell, word, user, course) and what an edge is (adjacent cell, one-letter change, friendship). Then build an adjacency list `number[][]` or `Map<string, string[]>`. For grids, the neighbours are computed on the fly with a direction array.

**BFS vs DFS:**

| Need | Use | Why |
|---|---|---|
| Shortest path in an unweighted graph (fewest moves) | BFS | Visits nodes in order of distance |
| Spread from many sources at once (rotting oranges, distance to nearest X) | Multi-source BFS | Seed the queue with all sources at distance 0 |
| Reachability, connected components, flood fill | DFS or BFS | Either works, DFS is shorter to write |
| Cycle detection, topological order | DFS | Needs the "on current path" state |

**Visited rule.** Mark a node visited when you push it onto the queue, not when you pop it. Otherwise the same node can be enqueued many times.

**Cycle detection:**

- **Directed graph:** three colours. 0 = unvisited, 1 = on the current DFS path, 2 = finished. An edge to a node with colour 1 is a back edge, so there is a cycle.
- **Undirected graph:** DFS with a parent. Visiting an already-visited neighbour that is not your parent means a cycle. Union-Find also works (next lessons).

**Reverse thinking.** "Which cells can reach the ocean?" is cheaper as "which cells can the ocean reach going uphill?" (Pacific Atlantic). "Which O's are captured?" becomes "which O's are connected to the border?" (Surrounded Regions).

BFS template on an adjacency list:

```ts
function bfs(adj: number[][], src: number): number[] {
  const dist = new Array<number>(adj.length).fill(-1);
  dist[src] = 0;
  const q: number[] = [src];
  let head = 0; // index pointer: Array.shift() is O(n)
  while (head < q.length) {
    const u = q[head++];
    for (const v of adj[u]) {
      if (dist[v] !== -1) continue;
      dist[v] = dist[u] + 1; // mark on push
      q.push(v);
    }
  }
  return dist; // -1 = unreachable
}
```

## Worked example

**Number of Islands.** Grid of `'1'` (land) and `'0'` (water). Count groups of land connected up/down/left/right.

Plan: scan every cell. When you hit unvisited land, that is a new island. Count it, then BFS (or DFS) from it and sink every connected land cell so it is not counted again.

Dry run:

```
1 1 0 0
1 0 0 1
0 0 1 1
```

- (0,0) is land: count = 1. BFS sinks (0,0), (0,1), (1,0). Nothing else touches them.
- (0,1), (1,0) are now 0, skipped.
- (1,3) is land: count = 2. BFS from (1,3) finds (2,3), then from (2,3) finds (2,2). All sunk.
- (2,2), (2,3) already 0.

Answer: 2.

```ts
function numIslands(grid: string[][]): number {
  const m = grid.length, n = grid[0].length;
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  let count = 0;
  for (let r = 0; r < m; r++) {
    for (let c = 0; c < n; c++) {
      if (grid[r][c] !== '1') continue;
      count++;
      grid[r][c] = '0'; // sink on push
      const q: [number, number][] = [[r, c]];
      let head = 0;
      while (head < q.length) {
        const [cr, cc] = q[head++];
        for (const [dr, dc] of dirs) {
          const nr = cr + dr, nc = cc + dc;
          if (nr < 0 || nc < 0 || nr >= m || nc >= n || grid[nr][nc] !== '1') continue;
          grid[nr][nc] = '0';
          q.push([nr, nc]);
        }
      }
    }
  }
  return count;
}
```

If the interviewer does not want the input mutated, use a `Uint8Array(m * n)` visited array indexed by `r * n + c`.

Cycle detection templates:

```ts
// Directed: three colours
function hasCycleDirected(n: number, adj: number[][]): boolean {
  const state = new Uint8Array(n); // 0 new, 1 on path, 2 done
  const dfs = (u: number): boolean => {
    state[u] = 1;
    for (const v of adj[u]) {
      if (state[v] === 1) return true; // back edge
      if (state[v] === 0 && dfs(v)) return true;
    }
    state[u] = 2;
    return false;
  };
  for (let u = 0; u < n; u++) if (state[u] === 0 && dfs(u)) return true;
  return false;
}

// Undirected: parent tracking (assumes no duplicate edges)
function hasCycleUndirected(n: number, adj: number[][]): boolean {
  const seen = new Uint8Array(n);
  const dfs = (u: number, parent: number): boolean => {
    seen[u] = 1;
    for (const v of adj[u]) {
      if (v === parent) continue;
      if (seen[v] || dfs(v, u)) return true;
    }
    return false;
  };
  for (let u = 0; u < n; u++) if (!seen[u] && dfs(u, -1)) return true;
  return false;
}
```

Multi-source BFS (Rotting Oranges) in one paragraph: push every rotten orange into the queue first, count fresh ones, then process the queue level by level. Each level is one minute. When the queue empties, return the minutes if `fresh === 0`, else -1.

## Complexity

- BFS / DFS on an adjacency list: O(V + E) time, O(V) space.
- Grid: O(m * n) time and space (queue or recursion stack). Each cell is pushed at most once.
- Word Ladder: O(N * L * 26) neighbour generation with N words of length L, plus O(N * L) to build the word set. Mention that strings cost O(L) to hash.
- Recursive DFS on a 300x300 grid can reach 90,000 frames. Node's default stack overflows around 10,000-ish frames for non-trivial functions, so prefer BFS or an explicit stack for big grids.

## Common mistakes

- **Marking visited on pop.** Causes duplicate queue entries and, on dense grids, time-limit failures.
- **`Array.shift()` as the queue.** It is O(n) in V8 for large arrays. Use a head index.
- **Undirected cycle check with directed colours.** Every undirected edge looks like a back edge to the parent. Use parent tracking or Union-Find.
- **Forgetting disconnected components.** Always loop over all nodes as starting points for cycle detection and component counts.
- **Clone Graph without a map.** You need `Map<old, new>` created before recursing into neighbours, otherwise cycles recurse forever.
- **Rotting Oranges with zero fresh oranges.** The answer is 0, not -1, even if there are no rotten ones.

## Practice

1. **Recognition.** "Minimum number of steps / moves / transformations" in an unweighted space means BFS. Which problem in this list is that? (Word Ladder, Rotting Oranges, Shortest Path in Binary Matrix in the next lesson.)
2. **Explain out loud: Pacific Atlantic Water Flow.** Explain why you run two BFS/DFS passes from the ocean borders uphill (`heights[next] >= heights[cur]`) and return the intersection, instead of one search per cell.
3. **Explain out loud: Surrounded Regions.** Mark every `'O'` connected to the border as safe, then flip the rest. Why is this O(m * n) while checking each region separately can be worse?
4. **Edge case: Clone Graph.** What do you return for `null` input, and for a single node with no neighbours?
5. **Edge case: Word Ladder.** `endWord` not in `wordList`. Return 0 before doing any BFS.

## Interview talking points

- "I'll model each cell as a node with edges to its 4 neighbours. Since the question asks for fewest steps and edges are unweighted, BFS gives the shortest path."
- "I mark nodes visited when I enqueue them, so each node enters the queue once and the total is O(V + E)."
- "For directed cycle detection I keep three states. A gray-to-gray edge means a back edge. For undirected I track the parent, or use Union-Find if edges come as a list."
- "I'd use iterative BFS here because the grid can be 10^5 cells and recursive DFS risks a stack overflow in Node."
- Real-world link: detecting circular service dependencies or circular imports is the directed-cycle check.
