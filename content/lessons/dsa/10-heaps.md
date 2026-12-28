---
id: dsa-heaps
track: dsa
module: Heaps and Intervals
order: 10
title: Heaps and Top-K
summary: Keep the best k items, merge sorted streams, and track a running median with a priority queue.
---

## Why it matters

A heap gives O(log n) insert and O(log n) remove-min with O(1) peek. That is the
right tool whenever you repeatedly need "the smallest (or largest) item so far"
while items keep arriving: top-K, k-way merge, schedulers, Dijkstra, running
median. These come up constantly at Amazon and Uber ("top K drivers", "K
closest restaurants", "merge sorted logs from N servers").

JavaScript has no built-in priority queue. In an interview you either write a
compact heap (about 40 lines) or ask whether you can assume one. Know how to
write it.

## Core idea

A binary heap is an array where `a[i] <= a[2i + 1]` and `a[i] <= a[2i + 2]`
(min-heap). The root is the minimum. Push appends and sifts up; pop moves the
last element to the root and sifts down.

```ts
class Heap<T> {
  private a: T[] = [];
  constructor(private less: (x: T, y: T) => boolean) {}

  get size(): number { return this.a.length; }
  peek(): T | undefined { return this.a[0]; }

  push(x: T): void {
    const a = this.a;
    a.push(x);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (!this.less(a[i], a[p])) break;
      [a[i], a[p]] = [a[p], a[i]];
      i = p;
    }
  }

  pop(): T | undefined {
    const a = this.a;
    if (a.length === 0) return undefined;
    const top = a[0];
    const last = a.pop()!;
    if (a.length > 0) {
      a[0] = last;
      let i = 0;
      while (true) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < a.length && this.less(a[l], a[m])) m = l;
        if (r < a.length && this.less(a[r], a[m])) m = r;
        if (m === i) break;
        [a[i], a[m]] = [a[m], a[i]];
        i = m;
      }
    }
    return top;
  }
}

// min-heap: new Heap<number>((a, b) => a < b)
// max-heap: new Heap<number>((a, b) => a > b)
```

The three patterns:

1. **Top K largest: keep a min-heap of size k.** The root is the k-th largest
   so far. A new item bigger than the root replaces it. Smaller items are
   ignored. This uses O(k) memory, which matters for streams.
2. **K-way merge: heap of the current head of each sorted source.** Pop the
   smallest, push its successor. Merge k Sorted Lists, Kth Smallest in a Sorted
   Matrix.
3. **Two heaps: a max-heap for the lower half and a min-heap for the upper
   half.** Running median, sliding-window median.

The counter-intuitive part of pattern 1: for the k **largest**, use a
**min**-heap, because you need fast access to the weakest member to evict it.

## Worked example

**Kth Largest Element in an Array.**

Dry run on `[3, 2, 1, 5, 6, 4]`, `k = 2`, min-heap capped at size 2:

| push | heap after push | size > k? | heap after |
|---|---|---|---|
| 3 | {3} | no | {3} |
| 2 | {2, 3} | no | {2, 3} |
| 1 | {1, 2, 3} | pop 1 | {2, 3} |
| 5 | {2, 3, 5} | pop 2 | {3, 5} |
| 6 | {3, 5, 6} | pop 3 | {5, 6} |
| 4 | {4, 5, 6} | pop 4 | {5, 6} |

Root is 5, the 2nd largest.

```ts
function findKthLargest(nums: number[], k: number): number {
  const heap = new Heap<number>((a, b) => a < b); // min-heap of the k largest
  for (const x of nums) {
    heap.push(x);
    if (heap.size > k) heap.pop();
  }
  return heap.peek()!;
}
```

The same code solves K Closest Points to Origin with a **max**-heap on distance
(keep the k smallest distances, evict the farthest). Compare squared distances
to avoid `Math.sqrt`.

Alternative: **Quickselect** partitions like quicksort but recurses into one
side, O(n) average, O(n^2) worst case (randomize the pivot). Mention it as the
faster offline option; the heap wins for streams and for guaranteed
O(n log k).

**Variant: Find Median from Data Stream (two heaps).** Invariant: every value
in `low` is <= every value in `high`, and `low.size` is equal to or one more
than `high.size`.

```ts
class MedianFinder {
  private low = new Heap<number>((a, b) => a > b);   // max-heap, smaller half
  private high = new Heap<number>((a, b) => a < b);  // min-heap, larger half

  addNum(x: number): void {
    this.low.push(x);
    this.high.push(this.low.pop()!);                 // keeps the ordering invariant
    if (this.high.size > this.low.size) {
      this.low.push(this.high.pop()!);               // keeps the size invariant
    }
  }

  findMedian(): number {
    return this.low.size > this.high.size
      ? this.low.peek()!
      : (this.low.peek()! + this.high.peek()!) / 2;
  }
}
```

Trace adding `1, 2, 3`: after 1, `low={1}`. After 2, push to low, move max (2)
to high, sizes 1/1, median 1.5. After 3, push 3 to low, move 3 to high
(`high={2,3}`), high is bigger so move 2 back, `low={1,2}`, `high={3}`,
median 2.

**Variant: Merge k Sorted Lists.** Push each non-null list head. Pop the
smallest node, append it to the result, push its `next` if present.
O(N log k) for N total nodes.

**Variant: Task Scheduler.** Greedy with a max-heap on remaining counts and a
cooldown queue, or the counting formula
`max(tasks.length, (maxCount - 1) * (n + 1) + numberOfTasksWithMaxCount)`.

## Complexity

- Push / pop: O(log n). Peek: O(1). Building from an array by heapify: O(n).
- Top K with a size-k heap: O(n log k) time, O(k) space. Sorting: O(n log n).
- K-way merge: O(N log k).
- Running median: O(log n) per add, O(1) per median.
- Quickselect: O(n) average, O(1) extra space.

## Common mistakes

- **Max-heap for k largest**, which needs O(n) memory and O(n log n) time
  (you push everything and pop k times). It works, but it misses the
  O(n log k) bound the interviewer is looking for.
- **Comparator direction.** Write it as `less(a, b)` meaning "a should come out
  first" and test with two elements mentally.
- **Using `array.sort()` inside the loop** as a fake priority queue, making each
  insert O(n log n).
- **Forgetting stability/ties.** For Top K Frequent Words, ties break by
  lexicographic order, so the comparator must include it.
- **Not checking for an empty heap** before `peek` or `pop`.

## Practice

1. **Recognition.** Kth Largest Element in a Stream: why is a size-k min-heap
   the natural fit, and what does `add` cost?
2. **Recognition.** Last Stone Weight: which heap direction, and why is sorting
   once not enough?
3. **Edge case.** Merge k Sorted Lists with some empty lists and `k = 0`. What
   do you push initially, and what do you return?
4. **Explain out loud.** K Closest Points to Origin: size-k max-heap vs
   quickselect. Give complexities and when you'd pick each.
5. **Explain out loud.** Find Median from Data Stream: state both invariants
   and walk through adding `5, 15, 1, 3`.

## Interview talking points

- Say up front: "JS has no built-in heap; I'll write a small one with a
  comparator," then write it quickly. Or ask whether `MinPriorityQueue` from
  `@datastructures-js/priority-queue` is available (LeetCode provides it).
- Always give the O(n log k) vs O(n log n) comparison for top-K, and offer
  quickselect for O(n) average.
- Streaming framing works well at Uber and Amazon: "top K over a stream needs
  O(k) memory with a heap; at scale across machines, compute local top-K per
  shard and merge, or use Count-Min Sketch plus a heap for heavy hitters."
- Real-system link: timers in Node's event loop, job schedulers with priorities,
  and Dijkstra in routing all use priority queues.
