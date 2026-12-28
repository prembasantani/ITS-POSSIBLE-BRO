import {describe, expect, it} from 'vitest';
import {MemoryCoordinator} from '../src/store/memory';

describe('lock ownership', () => {
  it('only the owner can release a lock', async () => {
    const c = new MemoryCoordinator();
    const first = await c.acquire('k');
    expect(first).toBeTruthy();
    expect(await c.acquire('k')).toBeNull();
    // Simulate expiry and a new holder: the old holder's release must not remove the new lock.
    c.locks.delete('k');
    const second = await c.acquire('k');
    await c.release('k', first!);
    expect(c.locks.get('k')).toBe(second);
    await c.release('k', second!);
    expect(c.locks.has('k')).toBe(false);
  });
});
