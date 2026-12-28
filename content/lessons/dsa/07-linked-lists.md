---
id: dsa-linked-lists
track: dsa
module: Linked Structures
order: 7
title: Linked Lists
summary: Pointer rewiring with dummy nodes, fast and slow pointers, and in-place reversal.
---

## Why it matters

Linked list questions test whether you can mutate pointers without losing nodes
or creating cycles, under time pressure, on a whiteboard. The set of techniques
is small: **dummy head, fast/slow pointers, in-place reversal, merge**. Most
problems combine two or three of them. LRU Cache (hash map plus doubly linked
list) is one of the most asked design-flavored coding questions at Amazon,
Flipkart and Uber.

## Core idea

The four building blocks:

```ts
class ListNode {
  val: number;
  next: ListNode | null;
  constructor(val = 0, next: ListNode | null = null) {
    this.val = val;
    this.next = next;
  }
}

// 1. Dummy head: removes "is this the head?" special cases.
const dummy = new ListNode(0, head);
// ... operate on dummy.next ...
// return dummy.next;

// 2. Fast/slow: middle of the list, cycle detection, k-th from end.
function middle(head: ListNode): ListNode {
  let slow = head, fast: ListNode | null = head;
  while (fast && fast.next) {
    slow = slow.next!;
    fast = fast.next.next;
  }
  return slow; // second middle for even length
}

// 3. In-place reversal: three pointers, save next before rewiring.
function reverse(head: ListNode | null): ListNode | null {
  let prev: ListNode | null = null, cur = head;
  while (cur) {
    const next = cur.next;
    cur.next = prev;
    prev = cur;
    cur = next;
  }
  return prev;
}

// 4. Merge two sorted lists with a tail pointer.
function mergeTwo(a: ListNode | null, b: ListNode | null): ListNode | null {
  const dummy = new ListNode();
  let tail = dummy;
  while (a && b) {
    if (a.val <= b.val) { tail.next = a; a = a.next; }
    else { tail.next = b; b = b.next; }
    tail = tail.next;
  }
  tail.next = a ?? b;
  return dummy.next;
}
```

Rule of thumb for rewiring: **save what you are about to lose, then rewire,
then advance.** Draw three boxes and arrows before coding.

## Worked example

**Reorder List.** Turn `L0 → L1 → ... → Ln` into `L0 → Ln → L1 → Ln-1 → ...` in
place.

Plan, using three blocks:

1. Find the end of the first half with fast/slow.
2. Cut the list and reverse the second half.
3. Interleave the two halves.

Dry run on `1 → 2 → 3 → 4 → 5`:

1. `slow` and `fast` start at 1. Step: `slow=2, fast=3`. Step: `slow=3, fast=5`.
   `fast.next` is null, stop. First half ends at 3.
2. Second half `4 → 5` reversed is `5 → 4`. Set `3.next = null`. Halves:
   `1 → 2 → 3` and `5 → 4`.
3. Interleave: `1 → 5`, `5 → 2`; then `2 → 4`, `4 → 3`; second is empty.
   Result `1 → 5 → 2 → 4 → 3`.

For even length `1 → 2 → 3 → 4`, `slow` stops at 2, halves are `1 → 2` and
`4 → 3`, and the result is `1 → 4 → 2 → 3`.

```ts
function reorderList(head: ListNode | null): void {
  if (!head || !head.next) return;

  // 1. slow ends at the last node of the first half
  let slow = head, fast = head;
  while (fast.next && fast.next.next) {
    slow = slow.next!;
    fast = fast.next.next;
  }

  // 2. cut and reverse the second half
  let second = reverse(slow.next);
  slow.next = null;

  // 3. interleave; the first half is equal or one longer
  let first: ListNode | null = head;
  while (second) {
    const n1: ListNode | null = first!.next;
    const n2: ListNode | null = second.next;
    first!.next = second;
    second.next = n1;
    first = n1;
    second = n2;
  }
}
```

Note the loop condition here is `fast.next && fast.next.next`, which stops at
the *first* middle. The `middle()` helper above uses `fast && fast.next` and
returns the *second* middle. Know which one your problem needs.

**Variant: Remove Nth Node From End.** Advance `fast` by `n + 1` from a dummy,
then move both until `fast` is null. `slow` is now just before the target.

```ts
function removeNthFromEnd(head: ListNode | null, n: number): ListNode | null {
  const dummy = new ListNode(0, head);
  let fast: ListNode | null = dummy, slow: ListNode = dummy;
  for (let i = 0; i <= n; i++) fast = fast!.next;   // gap of n + 1
  while (fast) {
    fast = fast.next;
    slow = slow.next!;
  }
  slow.next = slow.next!.next;
  return dummy.next;
}
```

The dummy handles removing the head (list `[1]`, `n = 1` returns `null`).

**Variant: cycle start (Floyd).** After `slow` and `fast` meet inside the
cycle, reset one pointer to `head` and move both one step at a time. They meet
at the cycle entry. Reason: if the distance from head to entry is `a`, and the
meeting point is `b` into the cycle of length `c`, then `2(a + b) = a + b + kc`,
so `a = kc - b`. Walking `a` steps from the meeting point lands on the entry.

**LRU Cache.** A `Map` from key to node plus a doubly linked list ordered by
recency, with dummy head and tail. `get` moves the node to the front, `put`
inserts at the front and evicts `tail.prev` when over capacity. All O(1). In
JavaScript, a `Map` alone works because it preserves insertion order
(`delete` then `set` to refresh; `map.keys().next().value` is the oldest), but
interviewers usually want the explicit list. Offer both.

## Complexity

- Reversal, middle, cycle detection, merge two: O(n) time, O(1) space.
- Reorder List: O(n) time, O(1) space.
- Recursive reversal: O(n) stack space. In Node, around 10k frames can overflow,
  so prefer iterative for long lists.
- Copy List with Random Pointer: O(n) with a `Map<old, new>`, or O(1) extra
  space by interleaving copies and then splitting.
- Reverse Nodes in k-Group: O(n) time, O(1) space.

## Common mistakes

- **Losing the rest of the list** by rewiring `cur.next` before saving it.
- **Not cutting** the first half (`slow.next = null`), leaving a cycle.
- **Null dereference on `fast.next.next`** when the loop condition does not
  guard both `fast` and `fast.next`.
- **Special-casing the head** instead of using a dummy node.
- **Returning `head` after reversal** instead of the new head (`prev`).
- **Comparing node values** when the question needs identity (intersection of
  two lists compares nodes, not values).

## Practice

1. **Recognition.** Linked List Cycle: why must `fast` move exactly twice as
   fast as `slow`, and can a hash set replace it? What does each cost?
2. **Recognition.** Merge Two Sorted Lists: iterative with a dummy vs recursive.
   Which do you pick for lists of length 10^5 in Node, and why?
3. **Edge case.** Remove Nth Node From End when `n` equals the list length.
   Trace the dummy-node version.
4. **Explain out loud.** Copy List with Random Pointer, both the hash-map
   version and the interleaving O(1)-space version.
5. **Explain out loud.** Reverse Nodes in k-Group: what pointers do you keep
   for the group before, the group's first node, and the next group?

## Interview talking points

- Say "I'll use a dummy head so removing or inserting at the head isn't a
  special case." It signals experience.
- Before coding, draw the before and after pointers for one step of the
  rewiring.
- Mention iterative vs recursive and the stack-depth limit in JS engines.
- LRU Cache: explain why a singly linked list is not enough (you need O(1)
  removal of an arbitrary node, so you need `prev`). Connect it to real caches:
  Redis uses an approximated LRU by sampling keys, not a full list, to save
  memory.
