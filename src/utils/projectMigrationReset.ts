// src/utils/projectMigrationReset.ts
// Automatically clears any old browser IndexedDB and localStorage caches tied to
// prior Supabase projects (e.g. fzdmdvgmorzifysygkhp / ljwflhbaiszapocyqbqt)
// on first startup against the new Supabase project.

export const ACTIVE_SUPABASE_PROJECT_REF = 'srqkxzgaijcagseesvej';
export const ACTIVE_PROJECT_MIGRATION_KEY = 'ftts_active_supabase_project_ref';

const LEGACY_CACHE_PREFIXES = [
  'we_records_live',
  'ftts_vodafone_records',
  'ftts_orange_records',
  'availability_etaha_records',
  'digital_transformation_records',
  'ftts_deleted_site_codes',
  'ftts_activity_logs',
  'ftts_user_sessions',
  'ftts_managed_users',
  'ftts_fiberization_',
  'ftts_material',
  'ftts_company_stock',
  'ftts_project_allocations',
] as const;

const LEGACY_INDEXED_DBS = [
  'ftts_fiberization_idb_v1',
  'ftts_fiberization_idb_v2',
] as const;

let pendingProjectResetPromise: Promise<void> | null = null;

function deleteIdbDatabase(dbName: string): Promise<void> {
  if (typeof indexedDB === 'undefined') return Promise.resolve();
  return new Promise<void>((resolve) => {
    try {
      const req = indexedDB.deleteDatabase(dbName);
      req.onsuccess = () => resolve();
      req.onerror = () => resolve();
      req.onblocked = () => resolve();
    } catch {
      resolve();
    }
  });
}

export function clearOldSupabaseProjectLocalCaches(): void {
  if (typeof localStorage === 'undefined') return;
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key || key === ACTIVE_PROJECT_MIGRATION_KEY) continue;
      if (LEGACY_CACHE_PREFIXES.some((prefix) => key.startsWith(prefix))) {
        keysToRemove.push(key);
      }
    }
    for (const key of keysToRemove) {
      try {
        localStorage.removeItem(key);
      } catch {
        // ignore storage errors
      }
    }
  } catch {
    // ignore storage access errors
  }
}

export function ensureCleanProjectCacheReset(): void {
  if (typeof localStorage === 'undefined') return;
  try {
    const currentRef = localStorage.getItem(ACTIVE_PROJECT_MIGRATION_KEY);
    if (currentRef === ACTIVE_SUPABASE_PROJECT_REF) return;

    clearOldSupabaseProjectLocalCaches();
    if (typeof sessionStorage !== 'undefined') {
      try {
        sessionStorage.clear();
      } catch {
        // ignore sessionStorage errors
      }
    }
    pendingProjectResetPromise = Promise.all(
      LEGACY_INDEXED_DBS.map((dbName) => deleteIdbDatabase(dbName))
    ).then(() => {
      try {
        localStorage.setItem(ACTIVE_PROJECT_MIGRATION_KEY, ACTIVE_SUPABASE_PROJECT_REF);
      } catch {
        // ignore
      }
    });

    if (typeof indexedDB === 'undefined') {
      localStorage.setItem(ACTIVE_PROJECT_MIGRATION_KEY, ACTIVE_SUPABASE_PROJECT_REF);
    }
  } catch {
    // ignore storage access issues
  }
}

export async function waitForProjectCacheReset(): Promise<void> {
  if (pendingProjectResetPromise) {
    try {
      await pendingProjectResetPromise;
    } finally {
      pendingProjectResetPromise = null;
    }
  }
}
