// src/utils/egressCache.ts
// Shared in-memory session sync tracking & debounced Realtime helpers to prevent duplicate Supabase egress.

export const BG_SYNC_COOLDOWN_MS = 10 * 60_000; // 10 minutes between passive visibility refreshes

const lastSyncedAt = new Map<string, number>();

export function markSessionSynced(key: string): void {
  lastSyncedAt.set(key, Date.now());
}

export function invalidateSessionSync(key: string): void {
  lastSyncedAt.delete(key);
}

export function hasFreshSessionSync(key: string, ttlMs = BG_SYNC_COOLDOWN_MS): boolean {
  const ts = lastSyncedAt.get(key);
  return typeof ts === 'number' && Date.now() - ts < ttlMs;
}

export function canRunBackgroundSync(key: string, cooldownMs = BG_SYNC_COOLDOWN_MS): boolean {
  const ts = lastSyncedAt.get(key);
  if (typeof ts === 'number' && Date.now() - ts < cooldownMs) {
    return false;
  }
  return true;
}

/**
 * Debounces bursts of Realtime events into a single delayed callback invocation.
 */
export function createDebouncedSync(fn: () => void, delayMs = 1500): { trigger: () => void; cancel: () => void } {
  let timer: ReturnType<typeof setTimeout> | null = null;
  return {
    trigger: () => {
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        fn();
      }, delayMs);
    },
    cancel: () => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
    },
  };
}
