---
id: dsa-stack
track: dsa
module: Arrays and Strings
order: 5
title: Stack and Monotonic Stack
summary: Use a stack for nested structure, and a monotonic stack to find the next greater or smaller element in O(n).
---

## Why it matters

Stacks show up in two very different ways. The plain stack handles nesting and
"most recent unmatched thing": brackets, expression evaluation, undo, path
simplification. The **monotonic stack** answers "for every element, where is the
next (or previous) greater or smaller element?" in O(n) instead of O(n^2).
Daily Temperatures, Next Greater Element, Car Fleet and Largest Rectangle in
Histogram are all monotonic-stack problems, and the last one is a favorite
"hard" at Google and Amazon.

## Core idea

**Plain stack.** Push an opener; when a closer arrives, it must match the top.
Valid Parentheses in short:

```ts
function isValid(s: string): boolean {
  const pairs: Record<string, string> = {')': '(', ']': '[', '}': '{'};
  const stack: string[] = [];
  for (const c of s) {
    if (c in pairs) {
      if (stack.pop() !== pairs[c]) return false;
    } else stack.push(c);
  }
  return stack.length === 0;
}
```

**Monotonic stack.** Keep indices whose values are in sorted order (decreasing
or increasing). When a new element breaks the order, pop. Each popped element
has just found its answer: the current element is its "next greater" (or
smaller). Elements still on the stack at the end have no answer.

Which order to keep:

| Want, for each element | Keep the stack | Pop while |
|---|---|---|
| Next greater to the right | decreasing | `a[top] < a[i]` |
| Next smaller to the right | increasing | `a[top] > a[i]` |
| Previous greater | decreasing | `a[top] <= a[i]`, then top is the answer |
| Previous smaller | increasing | `a[top] >= a[i]`, then top is the answer |

Template:

```ts
const ans = new Array<number>(a.length).fill(-1);
const stack: number[] = [];              // indices
for (let i = 0; i < a.length; i++) {
  while (stack.length && a[stack[stack.length - 1]] < a[i]) {
    ans[stack.pop()!] = i;               // i is the next greater for the popped index
  }
  stack.push(i);
}
```

Store **indices**, not values. You usually need distances or widths, and with
duplicates the value alone is ambiguous.

## Worked example

**Daily Temperatures.** For each day, how many days until a warmer one?

Input `[73, 74, 75, 71, 69, 72, 76, 73]`. Stack holds indices with strictly
decreasing temperatures.

- `i=0 (73)`: push. Stack `[0]`.
- `i=1 (74)`: 73 < 74, pop 0, `ans[0] = 1`. Push. `[1]`.
- `i=2 (75)`: pop 1, `ans[1] = 1`. Push. `[2]`.
- `i=3 (71)`: push. `[2, 3]`.
- `i=4 (69)`: push. `[2, 3, 4]`.
- `i=5 (72)`: pop 4 (`ans[4] = 1`), pop 3 (`ans[3] = 2`), 75 > 72 stop. Push.
  `[2, 5]`.
- `i=6 (76)`: pop 5 (`ans[5] = 1`), pop 2 (`ans[2] = 4`). Push. `[6]`.
- `i=7 (73)`: push. `[6, 7]`. Remaining indices get 0.
- Result `[1, 1, 4, 2, 1, 1, 0, 0]`.

```ts
function dailyTemperatures(t: number[]): number[] {
  const ans = new Array<number>(t.length).fill(0);
  const stack: number[] = []; // indices; temperatures strictly decreasing
  for (let i = 0; i < t.length; i++) {
    while (stack.length && t[stack[stack.length - 1]] < t[i]) {
      const j = stack.pop()!;
      ans[j] = i - j;
    }
    stack.push(i);
  }
  return ans;
}
```

**Variant: Largest Rectangle in Histogram.** For each bar, the widest rectangle
using that bar's full height spans from its previous smaller bar to its next
smaller bar. An increasing stack gives both at the moment a bar is popped:
the current index `i` is its next smaller, and the new top of the stack is its
previous smaller. A sentinel height 0 at the end flushes the stack.

```ts
function largestRectangleArea(h: number[]): number {
  const stack: number[] = []; // indices; heights increasing
  let best = 0;
  for (let i = 0; i <= h.length; i++) {
    const cur = i === h.length ? 0 : h[i];     // sentinel flushes everything
    while (stack.length && h[stack[stack.length - 1]] >= cur) {
      const height = h[stack.pop()!];
      const left = stack.length ? stack[stack.length - 1] : -1;
      best = Math.max(best, height * (i - left - 1));
    }
    stack.push(i);
  }
  return best;
}
```

Quick trace on `[2, 1, 5, 6, 2, 3]`: when `2` arrives at `i=4`, it pops `6`
(width 1, area 6) and then `5` (left boundary is index 1, width `4 - 1 - 1 = 2`,
area 10). Final answer 10.

Other variants:

- **Circular array** (Next Greater Element II): loop `i` from 0 to `2n - 1`
  and use `i % n`.
- **Car Fleet**: sort by position descending, compute arrival times, and keep a
  stack of fleet arrival times. A car that arrives no later than the fleet ahead
  merges into it.
- **Min Stack**: store `[value, minSoFar]` pairs so `getMin` is O(1).

## Complexity

- Monotonic stack: O(n) time, because each index is pushed once and popped at
  most once. The `while` inside the `for` is amortized. O(n) space worst case
  (already sorted input never pops).
- Valid Parentheses, RPN evaluation: O(n) time, O(n) space.

## Common mistakes

- **Storing values instead of indices**, then being unable to compute widths or
  distances.
- **Strict vs non-strict comparison with duplicates.** In Largest Rectangle,
  `>=` and `>` both give the right max, but for counting problems (Sum of Subarray
  Minimums) you must use strict on one side and non-strict on the other to avoid
  double counting.
- **Forgetting to flush** the stack at the end. A sentinel avoids a second loop.
- **Checking `stack.pop() !== x` on an empty stack** is fine in JS (`undefined`)
  but crashes in Java; say what your language does.
- **Using `shift`/`unshift`** as a stack in JS. Use `push`/`pop`, which are O(1).

## Practice

1. **Recognition.** Next Greater Element I gives you `nums1` as a subset of
   `nums2`. Which array gets the monotonic stack, and what do you store in the
   map?
2. **Recognition.** Evaluate Reverse Polish Notation: plain stack or monotonic?
   What happens with integer division toward zero (`Math.trunc`)?
3. **Edge case.** Daily Temperatures on a strictly decreasing input. How big
   does the stack get, and what is the output?
4. **Explain out loud.** Car Fleet: why sort by position, and why does a stack
   of arrival times count fleets?
5. **Explain out loud.** Largest Rectangle in Histogram in two minutes: what
   the stack holds, what you learn when you pop, and why the sentinel exists.

## Interview talking points

- Say the trigger phrase: "for each element I need the nearest greater/smaller
  on one side, so a monotonic stack gives O(n)."
- Explain what popping means: "when I pop index j, the current i is the first
  element to the right that is greater than a[j]."
- Give the amortized argument: n pushes and at most n pops.
- Min Stack is a common warm-up at Amazon. The pair-storing version is cleaner
  than a second stack and easy to reason about.
- Real-system link: call stacks, undo stacks, and the monotonic deque used in
  sliding-window max for streaming metrics.
