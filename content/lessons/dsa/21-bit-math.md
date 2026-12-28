---
id: dsa-bit-math
track: dsa
module: Math
order: 21
title: Bit Manipulation and Math
summary: XOR cancellation, n and n-1 tricks, fast power, gcd and modular arithmetic, plus the JavaScript 32-bit and 2^53 traps.
---

## Why it matters

Bit and math questions are short, so they often appear as a warm-up or a follow-up ("now do it in O(1) space"). They reward knowing a handful of identities cold. JavaScript adds its own traps: bitwise operators work on 32-bit signed integers, and plain numbers lose precision above 2^53. Interviewers at Google and Razorpay will notice if you handle these correctly.

Backend link: bitmasks for permission flags and feature toggles, Bloom filters, consistent hashing, ID generators like Snowflake (timestamp, machine, sequence packed into 64 bits), and modular arithmetic in hashing.

## Core idea

Identities to know:

| Expression | Meaning |
|---|---|
| `x ^ x = 0`, `x ^ 0 = x` | XOR cancels pairs, order does not matter |
| `x & (x - 1)` | clears the lowest set bit |
| `x & -x` | isolates the lowest set bit |
| `(x >> i) & 1` | bit i of x |
| `x > 0 && (x & (x - 1)) === 0` | x is a power of two |
| `a ^ b` and `(a & b) << 1` | sum without carry, and the carry |

Set, clear and toggle bit i: `x | (1 << i)`, `x & ~(1 << i)`, `x ^ (1 << i)`.

JavaScript specifics:

- `&`, `|`, `^`, `~`, `<<`, `>>` convert operands to **32-bit signed** integers. `1 << 31` is `-2147483648`.
- `>>>` is the unsigned right shift. `x >>> 0` reinterprets a value as unsigned 32-bit, which you need for Reverse Bits.
- Safe integers stop at `2^53 - 1`. `a * b % MOD` with `a, b` near `10^9` overflows precision. Use `BigInt` (`(BigInt(a) * BigInt(b)) % MODn`) or split the multiplication.
- `Math.trunc` rounds toward zero, `Math.floor` toward minus infinity. They differ for negatives (Reverse Integer, integer division).

Math tools:

- **GCD:** `gcd(a, b) = b === 0 ? a : gcd(b, a % b)`. LCM = `a / gcd(a, b) * b` (divide first to avoid overflow).
- **Fast power:** square the base and halve the exponent, O(log n).
- **Sieve of Eratosthenes:** primes up to n in O(n log log n).
- **Modular arithmetic:** reduce after every add and multiply. For subtraction use `((a - b) % M + M) % M`.

## Worked example

**Single Number.** Every element appears twice except one. Find it in O(n) time and O(1) space.

Idea: XOR all elements. Pairs cancel to 0, and `0 ^ x = x`, so the single one remains. XOR is commutative and associative, so order does not matter.

Dry run on `[4, 1, 2, 1, 2]`, in binary:

| Step | Value | Running XOR |
|---|---|---|
| start | | 000 (0) |
| 4 | 100 | 100 (4) |
| 1 | 001 | 101 (5) |
| 2 | 010 | 111 (7) |
| 1 | 001 | 110 (6) |
| 2 | 010 | 100 (4) |

Answer: 4.

```ts
function singleNumber(nums: number[]): number {
  let x = 0;
  for (const n of nums) x ^= n;
  return x;
}

// Missing Number: XOR every index 0..n with every value; the missing one survives
function missingNumber(nums: number[]): number {
  let x = nums.length;
  for (let i = 0; i < nums.length; i++) x ^= i ^ nums[i];
  return x;
}

// Number of 1 Bits (Brian Kernighan): one iteration per set bit
function hammingWeight(n: number): number {
  let count = 0;
  while (n !== 0) {
    n &= n - 1; // drop lowest set bit
    count++;
  }
  return count;
}

// Counting Bits: bits(i) = bits(i >> 1) + lowest bit
function countBits(n: number): number[] {
  const res = new Array<number>(n + 1).fill(0);
  for (let i = 1; i <= n; i++) res[i] = res[i >> 1] + (i & 1);
  return res;
}

// Reverse Bits: build the result bit by bit, return as unsigned
function reverseBits(n: number): number {
  let r = 0;
  for (let i = 0; i < 32; i++) {
    r = (r << 1) | (n & 1);
    n >>>= 1;
  }
  return r >>> 0; // r may be negative as int32
}

// Sum of Two Integers without + or -
function getSum(a: number, b: number): number {
  while (b !== 0) {
    const carry = (a & b) << 1; // bits that carry
    a = a ^ b; // sum without carry
    b = carry;
  }
  return a; // terminates: carry shifts left and drops off after at most 32 rounds
}

// Pow(x, n): fast exponentiation, O(log |n|)
function myPow(x: number, n: number): number {
  if (n < 0) {
    x = 1 / x;
    n = -n; // safe in JS: numbers are doubles, -(-2^31) is exact
  }
  let result = 1;
  while (n > 0) {
    if (n % 2 === 1) result *= x; // use % not &: n can be 2^31
    x *= x;
    n = Math.floor(n / 2);
  }
  return result;
}

// Modular fast power with BigInt, for "answer mod 1e9+7" problems
function modPow(base: bigint, exp: bigint, mod: bigint): bigint {
  let result = 1n;
  base %= mod;
  while (exp > 0n) {
    if (exp & 1n) result = (result * base) % mod;
    base = (base * base) % mod;
    exp >>= 1n;
  }
  return result;
}
```

Why `getSum` works for negatives in JS: `&`, `^` and `<<` all operate on 32-bit two's complement, the same representation the hardware uses. The carry moves one bit left each round and falls off bit 31, so the loop ends.

## Complexity

- Single Number, Missing Number: O(n) time, O(1) space.
- Number of 1 Bits: O(k) where k is the number of set bits, at most 32.
- Counting Bits: O(n) time, O(n) output.
- Reverse Bits: O(32) = O(1).
- Sum of Two Integers: O(32) iterations at most.
- Pow(x, n): O(log n) multiplications.
- GCD: O(log min(a, b)).
- Sieve: O(n log log n) time, O(n) space.

## Common mistakes

- **Signed results in JS.** `reverseBits` without `>>> 0` returns a negative number for inputs whose lowest bit is set.
- **Using `>>` on unsigned input.** It copies the sign bit, so a loop like `while (n) n >>= 1` never ends for negative values. Use `>>>`.
- **Precision loss in modular multiply.** `(a * b) % 1_000_000_007` is wrong when `a * b > 2^53`. Use BigInt or reduce operands.
- **Reverse Integer overflow check.** The problem asks to return 0 if the result leaves the 32-bit range. In JS, compute with `Math.trunc` and compare against `2 ** 31 - 1` and `-(2 ** 31)` at the end; numbers do not overflow, but the check is still required.
- **Pow with `n & 1` for n = 2^31.** `2147483648 & 1` works by luck, but `n >> 1` turns it negative and the loop exits early. Use `% 2` and `Math.floor(n / 2)`.
- **Missing Number with the sum formula in fixed-width languages.** `n * (n + 1) / 2` can overflow in Java int. XOR avoids that. In JS it is fine for LeetCode sizes.
- **Operator precedence.** `x & 1 === 0` parses as `x & (1 === 0)`. Always parenthesise `(x & 1) === 0`.

## Practice

1. **Recognition.** "Every element appears twice except one", "O(1) extra space", "without using + or -", "count set bits" are bit-manipulation signals. Which identity solves each?
2. **Explain out loud: Counting Bits.** Explain `res[i] = res[i >> 1] + (i & 1)` and an alternative `res[i] = res[i & (i - 1)] + 1`.
3. **Edge case: Reverse Bits.** Input `1` (binary `0...01`). Expected `2147483648`. What does your code return without `>>> 0`?
4. **Explain out loud: Sum of Two Integers.** Dry run `a = 2, b = 3` (`010 + 011`): XOR gives `001`, carry `100`; then XOR `101`, carry `000`. Result 5.
5. **Edge case: Pow(x, n).** `x = 2, n = -2` gives 0.25. `x = 1, n = -2147483648` gives 1. `x = 0, n = 0` gives 1 by convention.

## Interview talking points

- "XOR is its own inverse and order-independent, so pairs cancel and only the unpaired value remains. O(n) time, O(1) space."
- "`n & (n - 1)` clears the lowest set bit, so the loop runs once per set bit."
- "In JavaScript, bitwise ops are 32-bit signed, so I return `r >>> 0` to get the unsigned value. For products under a modulus near 10^9, I'd use BigInt because doubles lose precision above 2^53."
- "Fast power halves the exponent each step: O(log n). The same loop with a modulus is how RSA and Diffie-Hellman compute powers."
- Real-world link: permission bitmasks (`READ = 1, WRITE = 2, ADMIN = 4`), Bloom filters (k bit positions per key), and Snowflake IDs (41-bit timestamp, 10-bit machine, 12-bit sequence) all rely on the same shifts and masks.
