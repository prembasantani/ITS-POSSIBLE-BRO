---
id: dsa-trees
track: dsa
module: Trees
order: 8
title: Trees, DFS and BFS
summary: Solve tree problems by deciding what each recursive call returns, and use level-by-level BFS when depth order matters.
---

## Why it matters

Binary tree questions are everywhere in screening rounds, and the hard ones
(Maximum Path Sum, Serialize and Deserialize, Lowest Common Ancestor) appear in
onsite loops at Google, Amazon and Uber. Almost all of them use one of two
moves: a **post-order DFS** where each call returns a value to its parent, or a
**level-order BFS** with a queue. If you can decide quickly which one, and
exactly what the recursive function returns, most tree problems become
10-line solutions.

## Core idea

**DFS: define the contract first.** Write one sentence: "`f(node)` returns ___
for the subtree rooted at `node`." Then:

- Base case: what `f(null)` returns.
- Combine: compute `f(node)` from `f(node.left)` and `f(node.right)`.
- If the answer is not the same thing as what you return to the parent, keep a
  separate `best` variable updated at every node.

```ts
class TreeNode {
  val: number;
  left: TreeNode | null;
  right: TreeNode | null;
  constructor(val = 0, left: TreeNode | null = null, right: TreeNode | null = null) {
    this.val = val;
    this.left = left;
    this.right = right;
  }
}

// Post-order template: return info up, record the global answer on the way.
function solve(root: TreeNode | null): number {
  let best = 0;
  const dfs = (node: TreeNode | null): number => {
    if (!node) return 0;                  // base case
    const l = dfs(node.left);
    const r = dfs(node.right);
    best = Math.max(best, combineForAnswer(node, l, r));
    return valueForParent(node, l, r);
  };
  dfs(root);
  return best;
}
```

Order choice:

- **Pre-order** (node, then children): pass information *down*, such as a
  running path sum or valid bounds.
- **In-order** (left, node, right): sorted order in a BST.
- **Post-order** (children, then node): compute information *up*, such as
  height, size, or subtree sums. Most medium/hard problems use this.

**BFS: process one level at a time.** Use it for "level order", "right side
view", "minimum depth", "zigzag", or anything about distance from the root.

## Worked example

**Diameter of Binary Tree.** The longest path between any two nodes, measured
in edges. The path may not pass through the root.

Contract: `height(node)` returns the number of nodes on the longest downward
path from `node` (0 for null). The longest path *through* `node` has
`height(left) + height(right)` edges. That is the answer candidate; the value
returned to the parent is `1 + max(l, r)`, because a parent can only extend one
branch.

Dry run on this tree:

```
      1
     / \
    2   3
   / \
  4   5
```

- `height(4)`: `l=0, r=0`, best = 0, return 1. Same for `height(5)`.
- `height(2)`: `l=1, r=1`, best = 2 (path 4-2-5), return 2.
- `height(3)`: `l=0, r=0`, return 1.
- `height(1)`: `l=2, r=1`, best = 3 (path 4-2-1-3), return 3.
- Answer: 3.

```ts
function diameterOfBinaryTree(root: TreeNode | null): number {
  let best = 0;
  const height = (node: TreeNode | null): number => {
    if (!node) return 0;
    const l = height(node.left);
    const r = height(node.right);
    best = Math.max(best, l + r);      // path that bends at this node
    return 1 + Math.max(l, r);         // path the parent can extend
  };
  height(root);
  return best;
}
```

**Same shape, harder: Binary Tree Maximum Path Sum.** Values can be negative,
so a child's gain is clamped at 0 (drop a branch that hurts).

```ts
function maxPathSum(root: TreeNode | null): number {
  let best = -Infinity;
  const gain = (node: TreeNode | null): number => {
    if (!node) return 0;
    const l = Math.max(0, gain(node.left));
    const r = Math.max(0, gain(node.right));
    best = Math.max(best, node.val + l + r);
    return node.val + Math.max(l, r);
  };
  gain(root);
  return best;
}
```

`best` starts at `-Infinity`, not 0, because a tree of all negative values has
a negative answer.

**Variant: BFS level order.**

```ts
function levelOrder(root: TreeNode | null): number[][] {
  if (!root) return [];
  const res: number[][] = [];
  let level: TreeNode[] = [root];
  while (level.length) {
    res.push(level.map(n => n.val));
    const next: TreeNode[] = [];
    for (const n of level) {
      if (n.left) next.push(n.left);
      if (n.right) next.push(n.right);
    }
    level = next;
  }
  return res;
}
```

Right Side View is the same loop, pushing `level[level.length - 1].val`.
Building a fresh `next` array per level avoids `Array.prototype.shift`, which is
O(n) in JavaScript and makes a naive queue O(n^2).

**Variant: Lowest Common Ancestor.** Contract: return `p` or `q` if found in
this subtree, the LCA if both are found, else null.

```ts
function lowestCommonAncestor(
  root: TreeNode | null, p: TreeNode, q: TreeNode,
): TreeNode | null {
  if (!root || root === p || root === q) return root;
  const l = lowestCommonAncestor(root.left, p, q);
  const r = lowestCommonAncestor(root.right, p, q);
  if (l && r) return root;   // p and q are on different sides
  return l ?? r;
}
```

## Complexity

- DFS and BFS: O(n) time, each node visited once.
- DFS space: O(h) for the recursion stack, where h is the height. O(log n) for
  a balanced tree, O(n) for a skewed one.
- BFS space: O(w), the widest level, up to about n/2 for a complete tree.
- Serialize/Deserialize: O(n) time and space.

## Common mistakes

- **No clear contract**, which leads to mixing "answer" and "return value".
  Diameter and Max Path Sum fail this way.
- **Recursion depth.** A skewed tree with 10^5 nodes can overflow the Node.js
  stack (roughly 10k frames by default). Mention an iterative DFS with an
  explicit stack as the fix.
- **Counting nodes vs edges** in depth and diameter. Pick one and say it.
- **Using `queue.shift()`** in a hot BFS loop in JS. Use level arrays or a head
  index.
- **Comparing values instead of node identity** in LCA when values can repeat.
- **Initializing `best` to 0** when the answer can be negative.

## Practice

1. **Recognition.** Invert Binary Tree and Maximum Depth: write the contract
   sentence for each. Which traversal order do they need?
2. **Recognition.** "Return the values seen from the right side." BFS or DFS?
   Give a DFS version that visits right children first and records the first
   node at each new depth.
3. **Edge case.** Maximum Path Sum on a single node with value -3. What does
   your code return, and why does `best` start at `-Infinity`?
4. **Explain out loud.** Lowest Common Ancestor of a Binary Tree: why is it
   correct to return `root` as soon as it equals `p`, even if `q` is below it?
5. **Explain out loud.** Serialize and Deserialize Binary Tree using pre-order
   with null markers. Why does pre-order with nulls uniquely define the tree?

## Interview talking points

- Start every tree answer with the contract: "`dfs(node)` returns the height of
  the subtree; I track the best diameter in a closure variable."
- State time O(n) and space O(h), and say what h is for balanced vs skewed.
- Offer the iterative version if the interviewer mentions very deep trees.
- Real-system link: DOM traversal, file system walks, org charts, and
  dependency trees use the same DFS/BFS. BFS by level is how you'd compute
  "friends within 2 hops" before generalizing to graphs.
