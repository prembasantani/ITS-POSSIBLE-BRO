---
id: dsa-intervals
track: dsa
module: Heaps and Intervals
order: 11
title: Intervals
summary: Sort by start or end, then sweep once to merge, insert, count overlaps, or pick non-overlapping sets.
---

## Why it matters

Interval problems model real scheduling: meetings, bookings, ride windows,
maintenance windows, rate-limit buckets. Merge Intervals is among the most
asked medium problems overall, and Meeting Rooms II is a standard at Google,
Uber and Amazon. Almost every interval problem is **sort, then one linear
sweep**, and the only real decision is *what to sort by* and *what to compare*.

## Core idea

Two intervals `[a, b]` and `[c, d]` overlap iff `a <= d && c <= b`
(use `<` instead if touching endpoints don't count; ask). After sorting by
start, you only need to compare each interval with the last one you kept.

Choose the sort key by the question:

| Question | Sort by | Sweep rule |
|---|---|---|
| Merge overlapping | start | extend the last merged end, or start a new one |
| Insert into sorted list | already sorted | copy before, merge overlapping, copy after |
| Max overlap at once (rooms) | starts and ends separately | +1 on start, -1 on end |
| Max non-overlapping set / min removals | **end** | keep if start >= last kept end |
| Intersection of two sorted lists | already sorted | two pointers, advance the one that ends first |

Why sort by end for "keep the most non-overlapping": the interval that ends
first leaves the most room for everything after it. This is the classic
activity-selection greedy, and it is provably optimal by an exchange argument.

## Worked example

**Merge Intervals.**

Dry run on `[[1,3], [2,6], [8,10], [15,18]]` (already sorted by start):

1. Take `[1,3]`. Output `[[1,3]]`.
2. `[2,6]`: `2 <= 3`, overlaps. Extend end to `max(3, 6) = 6`. Output `[[1,6]]`.
3. `[8,10]`: `8 > 6`, new interval. Output `[[1,6], [8,10]]`.
4. `[15,18]`: `15 > 10`, new. Output `[[1,6], [8,10], [15,18]]`.

```ts
function merge(intervals: number[][]): number[][] {
  const sorted = [...intervals].sort((a, b) => a[0] - b[0]);
  const out: number[][] = [];
  for (const [s, e] of sorted) {
    const last = out[out.length - 1];
    if (last && s <= last[1]) last[1] = Math.max(last[1], e); // overlap: extend
    else out.push([s, e]);                                    // gap: start new
  }
  return out;
}
```

`Math.max` matters for containment: `[1,10]` followed by `[2,3]` must keep 10.

**Variant: Meeting Rooms II** (minimum rooms). Sort starts and ends
separately. Walk the starts in order. If the earliest ending meeting has ended
by this start, reuse its room (advance the end pointer). Otherwise, open a new
room.

```ts
function minMeetingRooms(intervals: number[][]): number {
  const starts = intervals.map(i => i[0]).sort((a, b) => a - b);
  const ends = intervals.map(i => i[1]).sort((a, b) => a - b);
  let rooms = 0, j = 0;
  for (let i = 0; i < starts.length; i++) {
    if (starts[i] < ends[j]) rooms++;  // nobody has left yet: need a new room
    else j++;                          // reuse the room freed at ends[j]
  }
  return rooms;
}
```

Dry run on `[[0,30], [5,10], [15,20]]`: starts `[0, 5, 15]`, ends
`[10, 20, 30]`.

- `0 < 10`: rooms = 1.
- `5 < 10`: rooms = 2.
- `15 < 10`? No: reuse, `j = 1`.
- Answer 2.

Equivalent heap version: sort by start, keep a min-heap of end times, pop when
`heap.peek() <= start`, push the current end; the answer is the max heap size.
The heap version is easier to extend ("which room does each meeting get?").

**Variant: Non-overlapping Intervals** (min removals). Sort by end, keep greedily.

```ts
function eraseOverlapIntervals(intervals: number[][]): number {
  const sorted = [...intervals].sort((a, b) => a[1] - b[1]);
  let removed = 0, end = -Infinity;
  for (const [s, e] of sorted) {
    if (s >= end) end = e;   // compatible: keep it
    else removed++;          // overlaps the kept one, which ends earlier: drop this
  }
  return removed;
}
```

Here touching intervals (`[1,2]` and `[2,3]`) do not overlap, hence `>=`.

**Variant: Insert Interval** in O(n) without re-sorting.

```ts
function insert(intervals: number[][], newInterval: number[]): number[][] {
  const out: number[][] = [];
  let [s, e] = newInterval;
  let i = 0;
  while (i < intervals.length && intervals[i][1] < s) out.push(intervals[i++]);  // before
  while (i < intervals.length && intervals[i][0] <= e) {                         // overlapping
    s = Math.min(s, intervals[i][0]);
    e = Math.max(e, intervals[i][1]);
    i++;
  }
  out.push([s, e]);
  while (i < intervals.length) out.push(intervals[i++]);                         // after
  return out;
}
```

## Complexity

- Merge, Non-overlapping, Meeting Rooms II: O(n log n) for sorting, O(n) sweep.
  Space O(n) for the output or the separate start/end arrays.
- Insert Interval: O(n), no sort needed.
- Interval List Intersections: O(m + n) with two pointers.
- Minimum Interval to Include Each Query: sort intervals and queries, sweep with
  a min-heap keyed by interval size, O((n + q) log n).

## Common mistakes

- **Not asking whether touching endpoints overlap.** `[1,2]` and `[2,3]` are
  merged in Merge Intervals but are compatible in Non-overlapping Intervals.
- **Sorting by start for activity selection.** Sorting by start fails on
  `[[1,100], [2,3], [4,5]]`: you keep the long one and lose two.
- **Forgetting `Math.max` when merging**, which breaks containment.
- **Mutating the input** with in-place sort or by editing interval arrays you
  pushed by reference. Copy if the caller might reuse it.
- **Default `sort()`** on numbers or comparing arrays without a comparator.
- **Meeting Rooms II with `<=`** instead of `<`: a meeting ending at 10 frees
  the room for one starting at 10 (usually; confirm).

## Practice

1. **Recognition.** Meeting Rooms (can one person attend all?): what is the
   one-line check after sorting by start?
2. **Recognition.** Interval List Intersections: why do you advance the pointer
   whose interval ends first? Write the intersection of `[a, b]` and `[c, d]`.
3. **Edge case.** Insert Interval when the new interval is before all others,
   after all others, or swallows every interval. Trace all three.
4. **Explain out loud.** Non-overlapping Intervals: give the exchange argument
   for why sorting by end is optimal.
5. **Explain out loud.** Minimum Interval to Include Each Query: why sort the
   queries, and what does the heap hold at each step?

## Interview talking points

- Start by asking: closed or half-open intervals, and do touching endpoints
  overlap?
- Name the sort key and why, before coding. "Sort by end because the earliest
  finisher leaves the most room" is the line interviewers want for greedy
  selection.
- Mention the sweep-line view: turn each interval into `(start, +1)` and
  `(end, -1)` events, sort, and scan. It generalizes to "max concurrent users",
  "peak drivers online" and calendar availability.
- Real-system link: booking systems (ride reservations, meeting rooms, hotel
  inventory) store intervals and check overlap with an index on start time,
  and Postgres has range types with exclusion constraints that enforce
  "no overlapping bookings" at the database level.
