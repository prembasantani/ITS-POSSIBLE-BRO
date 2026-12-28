---
id: dsa-binary-search
track: dsa
module: Searching
order: 6
title: Binary Search (including on the answer)
summary: Find the boundary of a monotonic predicate in O(log n), over array indices or over the space of possible answers.
---

## Why it matters

Binary search is easy to describe and easy to get wrong. Off-by-one bugs and
infinite loops are what interviewers watch for. The senior-level version is
**binary search on the answer**: "find the minimum speed / capacity / time such
that a condition holds". Koko Eating Bananas, Capacity to Ship Packages and
Split Array Largest Sum all look like optimization or DP problems until you see
that the feasibility check is monotonic.

## Core idea

Stop thinking "find the target". Think **find the first index where a predicate
flips from false to true**:

```
index:  0  1  2  3  4  5
pred:   F  F  F  T  T  T
                 ^ answer
```

If the predicate is monotonic, one template covers almost every case:

```ts
// Returns the first i in [lo, hi) with pred(i) true, or hi if none.
function firstTrue(lo: number, hi: number, pred: (i: number) => boolean): number {
  while (lo < hi) {
    const mid = lo + Math.floor((hi - lo) / 2);
    if (pred(mid)) hi = mid;      // mid might be the answer; keep it
    else lo = mid + 1;            // mid is definitely not the answer
  }
  return lo;
}
```

Why it terminates: `mid < hi` always, so either `hi` shrinks to `mid` or `lo`
grows past `mid`. The range strictly shrinks every iteration.

Common predicates:

- Lower bound (first `>= x`): `pred = i => a[i] >= x`.
- Upper bound (first `> x`): `pred = i => a[i] > x`.
- Last `<= x`: `firstTrue(... a[i] > x) - 1`.
- Rotated array minimum: `pred = i => a[i] <= a[a.length - 1]`.
- On the answer: `pred = k => feasible(k)`, where `lo..hi` is the range of
  possible answers, not indices.

The classic "exact match" loop (`while (lo <= hi)`, return on equality) is also
fine. Pick one style and use it consistently.

## Worked example

**Search in Rotated Sorted Array.** Distinct values, rotated at an unknown
pivot. Return the index of `target` or -1, in O(log n).

Key fact: at any `mid`, at least one half (`lo..mid` or `mid..hi`) is sorted.
Check whether the target lies inside the sorted half's range. If yes, search
there. If not, search the other half.

Dry run on `[4, 5, 6, 7, 0, 1, 2]`, target 0:

1. `lo=0, hi=6, mid=3` (7). `nums[0]=4 <= 7`, so the left half is sorted. Is
   `4 <= 0 < 7`? No, so `lo = 4`.
2. `lo=4, hi=6, mid=5` (1). `nums[4]=0 <= 1`, the left half is sorted. Is
   `0 <= 0 < 1`? Yes, so `hi = 4`.
3. `lo=4, hi=4, mid=4` (0). Found, return 4.

```ts
function search(nums: number[], target: number): number {
  let lo = 0, hi = nums.length - 1;
  while (lo <= hi) {
    const mid = lo + Math.floor((hi - lo) / 2);
    if (nums[mid] === target) return mid;
    if (nums[lo] <= nums[mid]) {                    // left half sorted
      if (nums[lo] <= target && target < nums[mid]) hi = mid - 1;
      else lo = mid + 1;
    } else {                                        // right half sorted
      if (nums[mid] < target && target <= nums[hi]) lo = mid + 1;
      else hi = mid - 1;
    }
  }
  return -1;
}
```

The `<=` in `nums[lo] <= nums[mid]` matters when `lo === mid` (two elements
left). With `<` you would wrongly treat a one-element left half as unsorted.

**Variant: binary search on the answer (Koko Eating Bananas).** Koko eats at
speed `k` bananas per hour, one pile per hour at most. Find the minimum `k` that
finishes within `h` hours.

- Answer range: `1..max(piles)`. At speed `max(piles)` every pile takes one hour.
- Feasibility: `hours(k) = sum(ceil(p / k))`. It only decreases as `k` grows, so
  `hours(k) <= h` is false...false, true...true.

Dry run `piles = [3, 6, 7, 11], h = 8`, range `[1, 11]`:

| lo | hi | mid | hours(mid) | feasible |
|---|---|---|---|---|
| 1 | 11 | 6 | 1+1+2+2 = 6 | yes, hi = 6 |
| 1 | 6 | 3 | 1+2+3+4 = 10 | no, lo = 4 |
| 4 | 6 | 5 | 1+2+2+3 = 8 | yes, hi = 5 |
| 4 | 5 | 4 | 1+2+2+3 = 8 | yes, hi = 4 |

`lo = hi = 4`. Answer 4.

```ts
function minEatingSpeed(piles: number[], h: number): number {
  const hours = (k: number) => piles.reduce((s, p) => s + Math.ceil(p / k), 0);
  let lo = 1;
  let hi = piles.reduce((m, p) => Math.max(m, p), 0); // avoids spread on huge arrays
  while (lo < hi) {
    const mid = lo + Math.floor((hi - lo) / 2);
    if (hours(mid) <= h) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}
```

The recipe for any "minimize the max" or "minimum X such that" problem:

1. Define the answer range `[lo, hi]` where `hi` is surely feasible.
2. Write `feasible(x)` in O(n), usually greedy.
3. Prove monotonicity in one sentence ("a larger capacity never needs more days").
4. Run `firstTrue`.

Capacity to Ship Packages: range `[max(weights), sum(weights)]`, feasibility is a
greedy pass that starts a new day when the load would exceed capacity.

## Complexity

- Array search: O(log n) time, O(1) space.
- On the answer: O(n log R), where R is the size of the answer range. For Koko,
  O(n log max(piles)).
- Search a 2D Matrix (rows sorted, each row starts after the previous ends):
  treat it as one array of `m * n` and map `i -> [Math.floor(i / n), i % n]`,
  O(log(mn)).
- Median of Two Sorted Arrays: binary search on the partition of the smaller
  array, O(log(min(m, n))).

## Common mistakes

- **Infinite loop** from `lo = mid` with `mid` rounding down. With `lo < hi`
  and `mid = floor`, you must use `lo = mid + 1`. If you need `lo = mid`, round
  up: `mid = lo + Math.ceil((hi - lo) / 2)`.
- **`(lo + hi) >> 1` in JavaScript.** Bitwise ops truncate to 32-bit signed
  integers, so it breaks once `lo + hi >= 2^31`. Fine for array indices, wrong
  for answer ranges up to 10^9 * 10^4. Use `Math.floor`.
- **Wrong answer range** in "on the answer" problems, for example `lo = 0`
  causing division by zero in Koko, or `lo = 1` in Ship Packages where
  `max(weights)` is the true lower bound.
- **Non-monotonic predicate.** If you can't state why feasibility is monotonic,
  binary search is the wrong tool.
- **Rotated arrays with duplicates** (`[1, 0, 1, 1, 1]`) break the "one half is
  sorted" check. You must shrink `lo++`/`hi--` when `nums[lo] === nums[mid] === nums[hi]`,
  so the worst case becomes O(n).

## Practice

1. **Recognition.** Find Minimum in Rotated Sorted Array: write the predicate
   for `firstTrue` in one line. (Hint: compare with the last element.)
2. **Recognition.** Time Based Key-Value Store: `get(key, t)` returns the value
   with the largest timestamp `<= t`. Which bound do you search for, and why are
   timestamps already sorted?
3. **Edge case.** Koko with `h === piles.length`: what must the answer be, and
   does your range produce it?
4. **Explain out loud.** Capacity to Ship Packages Within D Days. Give the
   range, the greedy feasibility check, and the monotonicity argument.
5. **Explain out loud.** Median of Two Sorted Arrays: what are you binary
   searching on, and what condition says the partition is correct?

## Interview talking points

- Start with "this predicate is monotonic over ..." before writing code. It
  shows you know why binary search applies.
- Name your invariant: "the answer is always in `[lo, hi]`" or "`lo` is the
  first index that could still be true".
- For answer-space problems, give the overall cost as
  O(feasibility cost * log range) and state the range bounds.
- Real-system link: `git bisect`, finding the first bad deploy, and B-tree index
  lookups are all binary search. Capacity planning ("smallest fleet that meets
  SLA") is binary search on the answer with a simulation as the predicate.
