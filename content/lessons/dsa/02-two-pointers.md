---
id: dsa-two-pointers
track: dsa
module: Arrays and Strings
order: 2
title: Two Pointers
summary: Move two indices through a sorted or structured array so each step safely discards candidates.
---

## Why it matters

Two pointers turns many O(n^2) pair searches into O(n) scans with O(1) extra
space. It is the expected answer for 3Sum, Container With Most Water, Trapping
Rain Water and most in-place array edits. It also shows up as a follow-up: after
you solve Two Sum with a hash map, the interviewer asks "what if the array is
sorted and you can't use extra memory?"

The skill being tested is not the loop itself. It is the **proof that moving a
pointer never skips the answer**. Being able to state that argument is what
separates "memorized it" from "understands it".

## Core idea

There are two shapes.

**1. Opposite ends (converging).** Start `lo = 0`, `hi = n - 1`. At each step,
one of the two endpoints provably cannot be part of a better answer, so you
move it inward. This usually needs sorted input or a monotonic property.

```ts
let lo = 0, hi = a.length - 1;
while (lo < hi) {
  const cur = combine(a[lo], a[hi]);
  if (cur === goal) { record(); lo++; hi--; }
  else if (cur < goal) lo++;  // a[lo] is too small for ANY partner left
  else hi--;                  // a[hi] is too big for ANY partner left
}
```

**2. Same direction (read/write, fast/slow).** `read` scans every element;
`write` marks where the next kept element goes. Used for "remove in place",
"move zeroes", "dedupe sorted array", and partitioning.

```ts
let write = 0;
for (let read = 0; read < a.length; read++) {
  if (keep(a[read])) a[write++] = a[read];
}
// a[0..write) is the result
```

A third variant, **two arrays**, walks one pointer per input (merge step of
merge sort, Merge Sorted Array from the back, interval intersections).

## Worked example

**3Sum.** Return all unique triplets that sum to 0.

Plan: sort, fix the first element `a[i]`, then run converging two pointers on
the rest looking for `-a[i]`. Skip duplicates at both levels so the output has
no repeated triplets.

Dry run on `[-1, 0, 1, 2, -1, -4]`, sorted to `[-4, -1, -1, 0, 1, 2]`:

- `i=0 (-4)`: `lo=1, hi=5`. Sums: `-4-1+2=-3` (lo++), `-4-1+2=-3` (lo++),
  `-4+0+2=-2` (lo++), `-4+1+2=-1` (lo++), now `lo == hi`. Nothing found.
- `i=1 (-1)`: `lo=2, hi=5`. `-1-1+2=0`: record `[-1,-1,2]`, move both to
  `lo=3, hi=4`. `-1+0+1=0`: record `[-1,0,1]`, move both, `lo > hi`.
- `i=2 (-1)`: same value as `a[1]`, skip.
- `i=3 (0)`: `lo=4, hi=5`. `0+1+2=3 > 0`, hi--. Done.
- Result: `[[-1,-1,2], [-1,0,1]]`.

```ts
function threeSum(nums: number[]): number[][] {
  const a = [...nums].sort((x, y) => x - y);
  const res: number[][] = [];
  for (let i = 0; i < a.length - 2; i++) {
    if (a[i] > 0) break;                       // smallest is positive: no zero sum
    if (i > 0 && a[i] === a[i - 1]) continue;  // skip duplicate anchors
    let lo = i + 1, hi = a.length - 1;
    while (lo < hi) {
      const sum = a[i] + a[lo] + a[hi];
      if (sum < 0) lo++;
      else if (sum > 0) hi--;
      else {
        res.push([a[i], a[lo], a[hi]]);
        lo++;
        hi--;
        while (lo < hi && a[lo] === a[lo - 1]) lo++; // skip duplicate seconds
      }
    }
  }
  return res;
}
```

Skipping duplicates of `lo` is enough. Once `a[lo]` and `a[i]` are fixed, the
third value is determined, so `hi` duplicates are handled by the normal
`sum > 0` branch.

**Variant: Container With Most Water.** Area = `min(h[l], h[r]) * (r - l)`.
Why move the shorter side? Suppose `h[l] < h[r]`. Any container using `l` with
some `r' < r` has a smaller width and a height still capped by `h[l]`, so it
cannot beat the current one. Every pair with `l` is dominated, so drop `l`.

```ts
function maxArea(h: number[]): number {
  let l = 0, r = h.length - 1, best = 0;
  while (l < r) {
    best = Math.max(best, Math.min(h[l], h[r]) * (r - l));
    if (h[l] < h[r]) l++;
    else r--;
  }
  return best;
}
```

The same "the shorter side is the bottleneck" argument drives Trapping Rain
Water with two pointers: water at the lower side is decided by that side's
running max, because the other side is known to be at least as high.

## Complexity

- Converging pointers: O(n) time, because each step moves a pointer and they
  meet after at most n steps. O(1) extra space.
- 3Sum: O(n log n) sort plus O(n^2) for the outer loop times the scan, so
  O(n^2) total. Space O(1) besides output, or O(n) if you copy before sorting.
  (In-place sort mutates the caller's array; mention it.)
- kSum generalizes to O(n^(k-1)).
- Read/write: O(n) time, O(1) space.

## Common mistakes

- **Using converging pointers on unsorted input** where no monotonic property
  exists. Two Sum on an unsorted array needs a hash map or a sort that loses
  original indices.
- **Duplicate skipping in the wrong place.** Skipping `a[i] === a[i + 1]`
  instead of `a[i] === a[i - 1]` drops valid triplets like `[-1, -1, 2]`.
- **Forgetting to move both pointers after a match**, causing an infinite loop.
- **Default `sort()`** on numbers (lexicographic in JS).
- **`while (lo <= hi)`** when the pair must use two distinct indices.
- **Off-by-one in read/write**: returning `write - 1` instead of `write` as the
  new length.

## Practice

1. **Recognition.** "Given a sorted array, return the squares sorted." Which
   shape of two pointers, and which end do you fill from? (Opposite ends, fill
   the output from the back, because the largest square is at one of the ends.)
2. **Recognition.** Merge Sorted Array: why does merging from the back avoid
   overwriting `nums1` values you still need?
3. **Edge case.** 3Sum on `[0, 0, 0, 0]`. Trace your code and confirm it
   returns exactly one triplet.
4. **Explain out loud.** Sort Colors (Dutch national flag) with three pointers
   `low`, `mid`, `high`. Why do you not advance `mid` after swapping with `high`?
5. **Explain out loud.** Trapping Rain Water in O(1) space. State the invariant
   that lets you settle the water at the lower pointer.

## Interview talking points

- State the invariant before writing code: "everything left of `lo` and right of
  `hi` has been ruled out."
- For each pointer move, give the one-sentence domination argument. Interviewers
  at Google and Uber often ask "why is it safe to move that pointer?"
- If sorting is needed, call out the O(n log n) cost and that it destroys
  original indices. That is why Two Sum (indices) uses a map and Two Sum II
  (already sorted) uses pointers.
- Mention mutation: sorting the input in place has side effects in production
  code. Copy first unless the caller allows it.
