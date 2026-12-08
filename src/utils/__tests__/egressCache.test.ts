import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  BG_SYNC_COOLDOWN_MS,
  canRunBackgroundSync,
  createDebouncedSync,
  hasFreshSessionSync,
  invalidateSessionSync,
  markSessionSynced,
} from '../egressCache';

describe('egressCache session TTL & Realtime debounce', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    invalidateSessionSync('test_table');
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('tracks fresh session syncs and enforces 10-minute background cooldown unless invalidated', () => {
    expect(hasFreshSessionSync('test_table', 120_000)).toBe(false);
    expect(canRunBackgroundSync('test_table')).toBe(true);

    markSessionSynced('test_table');
    expect(hasFreshSessionSync('test_table', 120_000)).toBe(true);
    expect(canRunBackgroundSync('test_table')).toBe(false);

    vi.advanceTimersByTime(120_001);
    expect(hasFreshSessionSync('test_table', 120_000)).toBe(false);
    expect(canRunBackgroundSync('test_table')).toBe(false);

    vi.advanceTimersByTime(BG_SYNC_COOLDOWN_MS);
    expect(canRunBackgroundSync('test_table')).toBe(true);

    markSessionSynced('test_table');
    invalidateSessionSync('test_table');
    expect(canRunBackgroundSync('test_table')).toBe(true);
  });

  it('coalesces burst Realtime triggers into a single callback invocation', () => {
    const fn = vi.fn();
    const debounced = createDebouncedSync(fn, 1500);

    debounced.trigger();
    vi.advanceTimersByTime(500);
    debounced.trigger();
    vi.advanceTimersByTime(500);
    debounced.trigger();
    expect(fn).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1500);
    expect(fn).toHaveBeenCalledTimes(1);
  });
});
