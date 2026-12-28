---
id: dsa-union-find
track: dsa
module: Graphs
order: 16
title: Union-Find
summary: A disjoint set union with path compression and union by rank answers connectivity questions in near O(1) per operation.
---

## Why it matters

Union-Find (Disjoint Set Union, DSU) is the tool for "are these two things in the same group?" when edges arrive one at a time. It solves redundant edges, connected components, account merging, and Kruskal's minimum spanning tree in a few lines. Interviewers at Amazon and Flipkart often accept either BFS or DSU for component problems. Offering DSU, and explaining why it fits an edge-list input, is a strong signal.

Real-world uses: grouping duplicate customer records, network partition detection, image segmentation, and clustering in batch jobs.

## Core idea

Each element points to a parent. Following parents leads to the **root**, which identifies the set.

- `find(x)`: walk up to the root.
- `union(a, b)`: find both roots. If different, attach one root under the other. Return whether a merge happened.

Two optimisations make it fast:

1. **Path compression.** After `find(x)`, point every node on the path straight at the root. Later finds are one hop.
2. **Union by rank (or size).** Attach the shorter tree under the taller one, so trees stay shallow.

With both, a sequence of m operations costs O(m * α(n)), where α is the inverse Ackermann function. α(n) is at most 4 for any realistic n, so treat it as O(1) amortised.

When to pick DSU over BFS/DFS:

| Situation | Better choice |
|---|---|
| Edges arrive as a list, or one by one (online) | DSU |
| "First edge that creates a cycle" | DSU (`union` returns false) |
| Need shortest path or distances | BFS |
| Need the actual path | BFS/DFS |
| Edges get deleted | Neither directly (reverse the process, or offline tricks) |

Keep a `count` field that starts at `n` and decrements on each successful union. That gives the number of components for free.

## Worked example

**Redundant Connection.** A tree with `n` nodes (labelled 1..n) had one extra edge added. Given the edge list, return the edge that can be removed to restore a tree. If several, return the last one in the input.

Key insight: process edges in order. The first edge whose endpoints are already connected closes a cycle. Since there is exactly one extra edge, that edge is also the last cycle edge in input order.

Dry run: `edges = [[1, 2], [1, 3], [2, 3]]`.

| Edge | find(a) | find(b) | Action | parent (1..3) |
|---|---|---|---|---|
| start | | | | [1, 2, 3] |
| [1, 2] | 1 | 2 | union, 2 under 1 | [1, 1, 3] |
| [1, 3] | 1 | 3 | union, 3 under 1 | [1, 1, 1] |
| [2, 3] | 1 | 1 | same root, redundant | |

Answer: `[2, 3]`.

```ts
class DSU {
  private parent: number[];
  private rank: number[];
  count: number; // number of disjoint sets

  constructor(n: number) {
    this.parent = Array.from({ length: n }, (_, i) => i);
    this.rank = new Array<number>(n).fill(0);
    this.count = n;
  }

  find(x: number): number {
    let root = x;
    while (this.parent[root] !== root) root = this.parent[root];
    // path compression: point every node on the path at the root
    while (this.parent[x] !== root) {
      const next = this.parent[x];
      this.parent[x] = root;
      x = next;
    }
    return root;
  }

  union(a: number, b: number): boolean {
    let ra = this.find(a);
    let rb = this.find(b);
    if (ra === rb) return false; // already connected
    if (this.rank[ra] < this.rank[rb]) [ra, rb] = [rb, ra];
    this.parent[rb] = ra; // shorter tree under taller
    if (this.rank[ra] === this.rank[rb]) this.rank[ra]++;
    this.count--;
    return true;
  }

  connected(a: number, b: number): boolean {
    return this.find(a) === this.find(b);
  }
}

function findRedundantConnection(edges: number[][]): number[] {
  const dsu = new DSU(edges.length + 1); // labels are 1..n, n = edges.length
  for (const [a, b] of edges) {
    if (!dsu.union(a, b)) return [a, b];
  }
  return [];
}
```

The same class in Java, which Amazon and Flipkart interviewers often expect:

```java
class DSU {
    private final int[] parent, rank;
    int count;

    DSU(int n) {
        parent = new int[n];
        rank = new int[n];
        count = n;
        for (int i = 0; i < n; i++) parent[i] = i;
    }

    int find(int x) {
        if (parent[x] != x) parent[x] = find(parent[x]); // recursive path compression
        return parent[x];
    }

    boolean union(int a, int b) {
        int ra = find(a), rb = find(b);
        if (ra == rb) return false;
        if (rank[ra] < rank[rb]) { int t = ra; ra = rb; rb = t; }
        parent[rb] = ra;
        if (rank[ra] == rank[rb]) rank[ra]++;
        count--;
        return true;
    }
}
```

Recursion depth in the Java `find` is fine because union by rank keeps trees at O(log n) height.

**Variants you should know:**

- **Graph Valid Tree:** a graph on `n` nodes is a tree iff it has exactly `n - 1` edges and no `union` returns false.
- **Number of Connected Components:** union every edge, return `dsu.count`.
- **Accounts Merge:** map each email to an integer id with a `Map<string, number>`. Union all emails within one account. Group emails by root, sort each group, and attach the name.
- **Most Stones Removed:** union a stone's row with its column (offset columns, e.g. `col + 10001`, so they do not collide with rows). Answer = stones - number of components among used nodes.
- **Kruskal's MST:** sort edges by weight, add each edge whose `union` succeeds.

## Complexity

- `find` / `union`: O(α(n)) amortised with both optimisations, effectively O(1).
- Only path compression or only union by rank: O(log n) amortised per operation.
- Neither: O(n) worst case per operation (a linked-list-shaped tree).
- Space: O(n) for `parent` and `rank`.
- Redundant Connection: O(n α(n)) time, O(n) space.
- Accounts Merge: O(E log E) where E is the total number of emails, dominated by sorting each group.

## Common mistakes

- **Comparing nodes instead of roots.** `union` must compare `find(a)` and `find(b)`, and must set `parent[root]`, never `parent[a]`.
- **Off-by-one on labels.** LeetCode graph problems often label nodes 1..n. Allocate `n + 1`.
- **Forgetting the `n - 1` edge check** in Graph Valid Tree. A forest with no cycles but fewer edges is not a tree.
- **Using rank as size.** Rank is an upper bound on height and is not updated by compression. If you need set sizes (largest component), keep a separate `size` array.
- **Recursive `find` in JS without union by rank.** A long chain can blow the stack. The iterative two-pass version above avoids that.
- **String keys without mapping.** Using a `Map<string, string>` parent works but is slower and messier. Map strings to integers once.

## Practice

1. **Recognition.** For Number of Provinces, would you pick BFS, DFS, or DSU? All three are O(n^2) on an adjacency matrix. Explain why DSU is the nicer fit if the "friendships" arrived as a stream of events.
2. **Explain out loud: Graph Valid Tree.** State both conditions and why each is needed. Give a counterexample for each condition alone.
3. **Explain out loud: Accounts Merge.** Walk through how you map emails to ids, which unions you perform, and how you produce the sorted output.
4. **Edge case: Find if Path Exists in Graph.** `source === destination` with no edges. What does your code return?
5. **Edge case: Most Stones Removed.** Why must columns be offset from rows, and why is the answer stones minus components rather than nodes minus components?

## Interview talking points

- "The input is an edge list and I only need connectivity, so I'll use Union-Find. With path compression and union by rank each operation is effectively O(1), O(α(n)) amortised."
- "The first edge where both endpoints already share a root closes a cycle. That's the redundant edge."
- "I keep a component counter that drops on every successful union, so the number of components is free."
- "If I needed the path between two nodes, or distances, I'd switch to BFS. Union-Find only answers same-set questions."
- Real-world link: deduplicating customer profiles that share an email or phone number is Accounts Merge at scale. In Spark this becomes connected components on a graph.
