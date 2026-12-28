---
id: dsa-bst
track: dsa
module: Trees
order: 9
title: Binary Search Trees
summary: Use the ordering invariant to prune half the tree per step and get sorted order from an in-order walk.
---

## Why it matters

A BST is a binary tree with an ordering rule, and that rule turns O(n) tree
searches into O(h) walks. Interviewers test whether you use the invariant
(instead of treating the BST like any tree) and whether you know its real
definition, which is where most Validate BST bugs come from. BST thinking also
underlies database indexes (B-trees), Java's `TreeMap`, and ordered sets, so it
links to system design questions about range queries.

## Core idea

**Invariant:** for every node, *all* values in the left subtree are smaller and
*all* values in the right subtree are larger. Not only the direct children.

Two consequences carry most problems:

1. **Search by comparison.** At each node, go left or right. O(h) time.
2. **In-order traversal is sorted.** Kth smallest, validate, "two sum in BST",
   and BST iterator all come from this.

Search, iterative:

```ts
function searchBST(root: TreeNode | null, val: number): TreeNode | null {
  let cur = root;
  while (cur && cur.val !== val) cur = val < cur.val ? cur.left : cur.right;
  return cur;
}
```

Iterative in-order skeleton (reusable for kth smallest, iterator, validate):

```ts
const stack: TreeNode[] = [];
let cur = root;
while (cur || stack.length) {
  while (cur) { stack.push(cur); cur = cur.left; }  // go as far left as possible
  cur = stack.pop()!;
  visit(cur);                                        // visited in sorted order
  cur = cur.right;
}
```

`h` is O(log n) only if the tree is balanced. A BST built from sorted inserts is
a linked list with h = n. Self-balancing trees (AVL, red-black) keep h at
O(log n); you won't implement them in an interview, but you should name them.

`TreeNode` is the same class as in the Trees lesson.

## Worked example

**Validate Binary Search Tree.**

The tempting wrong solution checks `left.val < node.val < right.val` at each
node. This tree passes that local check but is not a BST:

```
      5
     / \
    4   6
       / \
      3   7
```

`3` is less than `6` (locally fine) but it sits in the right subtree of `5`, so
it must be greater than 5.

Fix: pass down the open interval `(lo, hi)` that each node must fall in. Going
left tightens `hi` to the parent's value; going right tightens `lo`.

Dry run:

- `5` in `(-Inf, Inf)`: ok. Left gets `(-Inf, 5)`, right gets `(5, Inf)`.
- `4` in `(-Inf, 5)`: ok. Its children are null.
- `6` in `(5, Inf)`: ok. Left gets `(5, 6)`, right gets `(6, Inf)`.
- `3` in `(5, 6)`: `3 <= 5`, fail. Return false.

```ts
function isValidBST(root: TreeNode | null): boolean {
  const check = (n: TreeNode | null, lo: number, hi: number): boolean => {
    if (!n) return true;
    if (n.val <= lo || n.val >= hi) return false;  // strict: no duplicates
    return check(n.left, lo, n.val) && check(n.right, n.val, hi);
  };
  return check(root, -Infinity, Infinity);
}
```

Alternative: in-order traversal must be strictly increasing, so track `prev` and
fail if `cur.val <= prev`. Same O(n), and it reuses the in-order skeleton.

Using `-Infinity`/`Infinity` as bounds is safe in JS. In Java, people use
`Long.MIN_VALUE` or nullable bounds because a node can hold
`Integer.MIN_VALUE`. Worth mentioning if asked about other languages.

**Variant: Kth Smallest Element in a BST.** Run the in-order skeleton and stop
at the k-th visit.

```ts
function kthSmallest(root: TreeNode | null, k: number): number {
  const stack: TreeNode[] = [];
  let cur = root;
  while (cur || stack.length) {
    while (cur) { stack.push(cur); cur = cur.left; }
    cur = stack.pop()!;
    if (--k === 0) return cur.val;
    cur = cur.right;
  }
  throw new Error('k is larger than the tree size');
}
```

Time O(h + k), not O(n), because it stops early. Follow-up: "the tree is
modified often and kth is called often". Store subtree sizes in each node and
walk down choosing left or right by size, O(h) per query.

**Variant: Lowest Common Ancestor in a BST.** No recursion needed. The LCA is
the first node where `p` and `q` split to different sides (or one of them equals
the node).

```ts
function lcaBST(root: TreeNode, p: TreeNode, q: TreeNode): TreeNode {
  let cur = root;
  while (true) {
    if (p.val < cur.val && q.val < cur.val) cur = cur.left!;
    else if (p.val > cur.val && q.val > cur.val) cur = cur.right!;
    else return cur;
  }
}
```

**Variant: Delete Node in a BST.** Three cases: leaf (remove), one child
(replace with child), two children (copy the in-order successor's value, then
delete the successor from the right subtree).

```ts
function deleteNode(root: TreeNode | null, key: number): TreeNode | null {
  if (!root) return null;
  if (key < root.val) root.left = deleteNode(root.left, key);
  else if (key > root.val) root.right = deleteNode(root.right, key);
  else {
    if (!root.left) return root.right;
    if (!root.right) return root.left;
    let succ = root.right;
    while (succ.left) succ = succ.left;     // smallest value in right subtree
    root.val = succ.val;
    root.right = deleteNode(root.right, succ.val);
  }
  return root;
}
```

## Complexity

- Search, insert, delete, LCA: O(h) time. O(1) space iterative, O(h) recursive.
- Validate: O(n) time, O(h) space.
- Kth smallest: O(h + k) time, O(h) space.
- BST iterator: `next()` is amortized O(1), O(h) space, using the in-order
  stack paused between calls.
- Sorted array to balanced BST: pick the middle as root recursively, O(n).

## Common mistakes

- **Checking only direct children** in Validate BST.
- **Ignoring duplicates.** Ask whether duplicates are allowed and which side
  they go on. LeetCode's Validate BST requires strict ordering.
- **Assuming O(log n)** without saying "if balanced".
- **Recursive in-order to collect all values** for Kth Smallest, which costs
  O(n) time and space when O(h + k) is possible.
- **Two-children delete** that forgets to delete the successor after copying its
  value, leaving a duplicate.

## Practice

1. **Recognition.** Convert Sorted Array to Binary Search Tree: why does
   choosing the middle element keep the tree height-balanced?
2. **Recognition.** LCA in a BST vs LCA in a binary tree: what does the BST
   property let you skip, and what is the complexity difference?
3. **Edge case.** Validate BST on a single node with value `-2^31`. Does your
   bound handling still work? What would break in Java with `int` bounds?
4. **Explain out loud.** Binary Search Tree Iterator with O(h) memory. Explain
   why `next()` is amortized O(1) even though one call can push h nodes.
5. **Explain out loud.** Delete Node in a BST: walk through deleting the root
   of `[5, 3, 6, 2, 4, null, 7]`.

## Interview talking points

- State the invariant precisely ("all of the left subtree"), not loosely.
- Always qualify complexities with "O(h), which is O(log n) if balanced".
- Mention that real systems use balanced trees: red-black trees in Java
  `TreeMap` and the Linux scheduler, B+ trees in MySQL InnoDB and PostgreSQL
  indexes, where high fan-out keeps h around 3-4 for millions of rows.
- JavaScript has no built-in sorted map. If a problem needs one (sliding window
  median, ordered intervals), say you would use a library or a sorted array with
  binary search and state the trade-off.
