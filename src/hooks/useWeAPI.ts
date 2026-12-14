// src/hooks/useWeAPI.ts
// Supabase-powered API hooks for WE Central Dataset (Cloud & Vercel ready)

import { useState, useEffect, useCallback, useRef } from 'react';
import type { WeRecord } from '../config/fieldConfig';
import { isClassificationValue, normalizeWeObstacleReason } from '../config/fieldConfig';
import {
  supabase,
  supabaseFallback,
  supabaseClients,
  isTableKnownMissing,
  markTableMissing,
  isQuotaError,
  markClientQuotaRestricted,
  getClientQuotaRestriction,
} from '../lib/supabase';
import { normalizeSectorName } from '../utils/sectorPermissions';
import { isWeSpecialTarget } from '../utils/specialTarget';
import { WE_EXCEL_SITES } from '../data/preloadedProjects';
import { WE_MASTER_RECORDS } from '../data/weSites';
import {
  fetchCloudDeletedCodes,
  addCloudDeletedCodes,
  removeCloudDeletedCode,
  getLocalDeletedCodes,
  normalizeSiteCode,
  SYNC_DELETED_CODES_ID,
  SYNC_DELETED_CODES_SITE_CODE,
  SYNC_APP_USERS_ID,
  SYNC_APP_USERS_SITE_CODE,
  isSystemSyncRecord,
} from '../utils/deletedSitesSync';
import { logActivity, buildRecordDiffSummary, getActiveActor } from '../utils/auditService';
import { formatSupabaseSaveError, isAuthoritativeCloudError, invalidateDuplicateCheckCache } from '../utils/siteValidation';
import { BG_SYNC_COOLDOWN_MS, hasFreshSessionSync, markSessionSynced } from '../utils/egressCache';

export const API_BASE = typeof window !== 'undefined' && window.location.hostname !== 'localhost'
  ? '/api'
  : 'http://localhost:3001/api';

const LOCAL_API_BASE = API_BASE;

// Candidate table names in Supabase (prioritizes active we_records table)
export const WE_TABLE_CANDIDATES = ['we_records', 'we'] as const;

const WE_RECORD_SELECT_COLS =
  'id, site_code, "site code", "Exc Sectores", "Sectores", "Exc sector", "Sectore", "Exc Zone", "Zone", "Type", "Site Status", "NLongitude", "NLatitude", data, created_at, updated_at';

export interface APIResponse<T> {
  success: boolean;
  error?: string;
  message?: string;
  data?: T;
}

const MULTI_SECTOR_PRESIDENCIES = new Set([
  'المنطقة الشرقية والغربية',
  'القاهرة الكبرى والجيزة',
  'المنطقة الجنوبية',
]);

function isExplicitMultiSectorPresidency(val: string): boolean {
  const clean = String(val || '').replace(/\s+/g, ' ').trim();
  if (!clean) return false;
  if (MULTI_SECTOR_PRESIDENCIES.has(clean)) return true;
  const norm = clean.replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي');
  return norm.includes('الشرقيه والغربيه') || norm.includes('القاهره الكبري والجيزه');
}

// ── Convert Supabase row to WeRecord ──
export function normalizeRecord(row: Record<string, any>): WeRecord {
  const rawRow = row && typeof row === 'object' ? row : {};
  const rawNestedData = rawRow.data && typeof rawRow.data === 'object' ? rawRow.data : {};
  const { data: _stripDeepNested, ...base } = rawNestedData as Record<string, any>;
  const { data: _stripTopData, ...topWithoutData } = rawRow as Record<string, any>;

  const siteCode = base['site code'] || rawRow['site code'] || rawRow.site_code || rawRow['Site code'] || '';
  const docUrl = base.stalledProofUrl || rawRow.stalledProofUrl || base.documentUrl || rawRow.documentUrl || base.attachmentUrl || rawRow.attachmentUrl || '';
  const docName = base.stalledProofName || base['المستند'] || rawRow['المستند'] || (docUrl ? `Doc-${siteCode}.pdf` : '');
  const isSpecial = isWeSpecialTarget(rawRow);

  const preserveExactSector = Boolean(base._preserveExactSector || rawRow._preserveExactSector);
  const rawExcSector = String(
    base['قطاع التنفيذ'] ||
    base['Exc sector'] ||
    base['Sectores'] ||
    rawRow['Exc sector'] ||
    rawRow['Sectores'] ||
    rawRow['قطاع التنفيذ'] ||
    base['Sectore'] ||
    rawRow['Sectore'] ||
    ''
  ).trim();
  const rawPresidency = String(
    base['رئاسة قطاعات التنفيذ'] ||
    rawRow['رئاسة قطاعات التنفيذ'] ||
    base['Exc Sectores'] ||
    rawRow['Exc Sectores'] ||
    ''
  ).trim();

  const effectiveExecRaw = (rawExcSector && rawExcSector !== 'غير محدد') ? rawExcSector : rawPresidency;
  const normExcSector = preserveExactSector ? effectiveExecRaw : normalizeSectorName(effectiveExecRaw);
  const normPresidency = preserveExactSector
    ? (rawPresidency || normExcSector)
    : isExplicitMultiSectorPresidency(rawPresidency)
      ? rawPresidency
      : (normExcSector || normalizeSectorName(rawPresidency));

  const merged: Record<string, any> = {
    ...topWithoutData,
    ...base,
    ...(normExcSector
      ? {
        'Exc sector': normExcSector,
        'قطاع التنفيذ': normExcSector,
        Sectores: normExcSector,
        Sectore: normExcSector,
      }
      : {}),
    ...(normPresidency ? { 'رئاسة قطاعات التنفيذ': normPresidency, 'Exc Sectores': normPresidency } : {}),
    specialTarget: isSpecial,
    special_target: isSpecial,
    'سبيشال تارجت': isSpecial,
    'site code': siteCode,
    site_code: siteCode,
    _id: rawRow.id || rawRow._id || base._id || '',
    _createdAt: rawRow.created_at || rawRow._createdAt || base._createdAt || '',
    _updatedAt: rawRow.updated_at || rawRow._updatedAt || base._updatedAt || '',
    _createdBy: rawRow.created_by || rawRow._createdBy || base._createdBy || 'user',
    documentUrl: docUrl,
    attachmentUrl: docUrl,
    'المستند': docName,
  };
  delete merged.data;
  return merged as WeRecord;
}

// Helper: fetch all rows from Supabase trying candidate tables and active clients in sequence
async function fetchAllRowsFromCandidateTables(): Promise<{ rows: any[]; tableName: string; error?: any }> {
  let authoritativeErr: any = null;
  let lastErr: any = null;

  for (const client of supabaseClients) {
    if (getClientQuotaRestriction(client)) {
      authoritativeErr = authoritativeErr || new Error(getClientQuotaRestriction(client) || 'exceed_egress_quota');
      break;
    }
    for (const table of WE_TABLE_CANDIDATES) {
      if (isTableKnownMissing(client, table)) continue;
      try {
        const pageSize = 1000;
        let allRows: any[] = [];
        let from = 0;
        let tableErr: any = null;

        while (true) {
          let query = client
            .from(table)
            .select(WE_RECORD_SELECT_COLS)
            .range(from, from + pageSize - 1)
            .order('updated_at', { ascending: false })
            .order('created_at', { ascending: false });

          // Filter out non-WE modules (Availability, DT, Vodafone, Orange, System chunks) at DB layer
          if (table === 'we_records') {
            query = query.or('data->>company.is.null,data->>company.eq.,data->>company.eq.WE,data->>company.eq.we,data->>company.eq.Telecom Egypt');
          }

          const { data: pageData, error: pageErr } = await query;

          if (pageErr) {
            tableErr = pageErr;
            break;
          }
          if (!pageData || pageData.length === 0) break;
          allRows.push(...pageData);
          if (pageData.length < pageSize) break;
          from += pageSize;
        }

        if (tableErr) {
          lastErr = tableErr;
          const code = String(tableErr?.code || '').trim();
          const msg = String(tableErr?.message || '').toLowerCase();
          if (code === 'PGRST205' || code === '42P01' || msg.includes('could not find the table')) {
            markTableMissing(client, table);
          }
          if (isQuotaError(tableErr)) {
            markClientQuotaRestricted(client, tableErr);
            authoritativeErr = tableErr;
            break;
          }
          if (!authoritativeErr && isAuthoritativeCloudError(tableErr)) {
            authoritativeErr = tableErr;
          }
          continue;
        }

        if (allRows.length > 0) {
          // Deduplicate by normalized site_code keeping the most recently updated row
          const seenCodes = new Set<string>();
          const validRows = allRows.filter((r) => {
            const sc = String(r.site_code || r['site code'] || r.data?.['site code'] || '').trim().toUpperCase();
            const id = String(r.id || '').trim().toUpperCase();
            if (isSystemSyncRecord(sc, id)) return false;
            // Strictly exclude non-WE module records stored in shared `we_records` table
            const rowCompany = String(r.data?.company || r.company || '').trim().toLowerCase();
            if (rowCompany && rowCompany !== 'we' && rowCompany !== 'telecom egypt') return false;
            if (
              sc.startsWith('ETAH-') ||
              sc.startsWith('DT-') ||
              sc.startsWith('VDF-') ||
              sc.startsWith('ORG-') ||
              sc.startsWith('ORANGE-')
            ) {
              return false;
            }
            if (sc) {
              if (seenCodes.has(sc)) return false;
              seenCodes.add(sc);
            }
            return true;
          });
          if (validRows.length > 0) {
            return { rows: validRows, tableName: table };
          }
        }
      } catch (err: any) {
        lastErr = err;
        if (!authoritativeErr && isAuthoritativeCloudError(err)) {
          authoritativeErr = err;
        }
      }
    }
  }
  return { rows: [], tableName: 'we', error: authoritativeErr || lastErr };
}

const WE_STORAGE_KEY = 'we_records_live_v3';

export function loadStoredWeRecords(): WeRecord[] {
  try {
    const raw = localStorage.getItem(WE_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed
          .filter((r: any) => {
            if (!r || typeof r !== 'object') return false;
            const sc = String(r['site code'] || r.site_code || r['Site code'] || '').trim().toUpperCase();
            const id = String(r._id || r.id || '').trim().toUpperCase();
            if (isSystemSyncRecord(sc, id)) return false;
            const comp = String(r.company || r.data?.company || '').trim().toLowerCase();
            if (comp && comp !== 'we' && comp !== 'telecom egypt') return false;
            if (
              sc.startsWith('ETAH-') ||
              sc.startsWith('DT-') ||
              sc.startsWith('VDF-') ||
              sc.startsWith('ORG-') ||
              sc.startsWith('ORANGE-')
            ) {
              return false;
            }
            return true;
          })
          .map(normalizeRecord);
      }
    }
  } catch { }
  return [];
}

function stripLargeInlineDataUrls(rec: WeRecord): WeRecord {
  const docUrl = typeof rec.documentUrl === 'string' ? rec.documentUrl : '';
  const attUrl = typeof (rec as any).attachmentUrl === 'string' ? (rec as any).attachmentUrl : '';
  const hasLargeDoc = docUrl.startsWith('data:') && docUrl.length > 32 * 1024;
  const hasLargeAtt = attUrl.startsWith('data:') && attUrl.length > 32 * 1024;
  if (!hasLargeDoc && !hasLargeAtt) return rec;
  const copy: WeRecord = { ...rec };
  if (hasLargeDoc) copy.documentUrl = '';
  if (hasLargeAtt) (copy as any).attachmentUrl = '';
  return copy;
}

export function saveStoredWeRecords(records: WeRecord[]) {
  try {
    // Strip large inline Base64 Data URLs from localStorage cache to prevent QuotaExceededError
    // while preserving all record fields, document filename ('المستند'), and HTTP(S) storage URLs.
    const compact = records.map(stripLargeInlineDataUrls);
    localStorage.setItem(WE_STORAGE_KEY, JSON.stringify(compact));
  } catch {
    try {
      // Secondary fallback: strip all data: URLs if browser quota is tight
      const minimal = records.map((r) => {
        const copy: WeRecord = { ...r };
        if (typeof copy.documentUrl === 'string' && copy.documentUrl.startsWith('data:')) copy.documentUrl = '';
        if (typeof (copy as any).attachmentUrl === 'string' && (copy as any).attachmentUrl.startsWith('data:')) (copy as any).attachmentUrl = '';
        return copy;
      });
      localStorage.setItem(WE_STORAGE_KEY, JSON.stringify(minimal));
    } catch { }
  }
}

const MIN_BG_REFETCH_COOLDOWN_MS = BG_SYNC_COOLDOWN_MS;
const SITE_RECORD_CACHE_TTL_MS = 2 * 60_000;
const siteRecordCache = new Map<string, { fetchedAt: number; record: WeRecord }>();

export function invalidateWeSiteRecordCache(siteCode?: string): void {
  if (!siteCode) {
    siteRecordCache.clear();
    return;
  }
  siteRecordCache.delete(String(siteCode).trim().toUpperCase());
}

// ── Fetch all records from Supabase ──
export function useWeRecords() {
  const [records, setRecords] = useState<WeRecord[]>(() => loadStoredWeRecords());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const fetchInFlightRef = useRef<Promise<void> | null>(null);
  const lastFetchedAtRef = useRef<number>(0);
  const mutationEpochRef = useRef<number>(0);
  const pendingForcedRefetchRef = useRef<boolean>(false);

  const fetchRecords = useCallback(async (isBackgroundRefresh = false, forceRefresh = false) => {
    const now = Date.now();
    if (isBackgroundRefresh && !forceRefresh && now - lastFetchedAtRef.current < MIN_BG_REFETCH_COOLDOWN_MS) {
      return;
    }
    if (!forceRefresh && hasFreshSessionSync('we_records', 2 * 60_000)) {
      const cachedLocal = loadStoredWeRecords();
      if (cachedLocal.length > 0) {
        setRecords((prev) => (prev.length > 0 ? prev : cachedLocal));
        setLoading(false);
        return;
      }
    }
    if (fetchInFlightRef.current) {
      if (!isBackgroundRefresh || forceRefresh) {
        pendingForcedRefetchRef.current = true;
      }
      return fetchInFlightRef.current;
    }

    const requestEpoch = mutationEpochRef.current;
    const run = (async () => {
      setLoading(true);
      setError(null);
      try {
        // 1. Fetch authoritative cloud deleted codes first to guarantee multi-device sync
        const deletedCodes = await fetchCloudDeletedCodes();

        // 2. Fetch all live rows from Supabase
        const { rows, error: cloudErr } = await fetchAllRowsFromCandidateTables();

        // If an optimistic add/edit/delete occurred while this fetch was in flight,
        // avoid clobbering newer local mutations with a pre-mutation cloud snapshot.
        if (requestEpoch !== mutationEpochRef.current) {
          pendingForcedRefetchRef.current = true;
          return;
        }

        if (rows.length > 0) {
          // Filter out deleted codes so deleted sites are never resurrected
          const cloudRecords = rows
            .map(normalizeRecord)
            .filter((r) => {
              const c = normalizeSiteCode(r['site code'] || (r as any).site_code);
              const id = normalizeSiteCode(r._id || (r as any).id);
              return !deletedCodes.has(c) && !deletedCodes.has(id);
            });

          saveStoredWeRecords(cloudRecords);
          setRecords(cloudRecords);
          lastFetchedAtRef.current = Date.now();
          markSessionSynced('we_records');
          return;
        }

        if (cloudErr) {
          setError(formatSupabaseSaveError(cloudErr));
          // 3. Fallback to localStorage only when cloud read errored (offline / quota / network error)
          const local = loadStoredWeRecords();
          if (local.length > 0) {
            const filteredLocal = local.filter((r) => {
              const c = normalizeSiteCode(r['site code'] || (r as any).site_code);
              const id = normalizeSiteCode(r._id || (r as any).id);
              return !deletedCodes.has(c) && !deletedCodes.has(id);
            });
            setRecords((prev) => (prev.length > 0 ? prev : filteredLocal));
            return;
          }
        }

        // Cloud cleanly returned 0 non-deleted rows: clear any stale local cache so baseline fallback / deletions stay exact
        saveStoredWeRecords([]);
        setRecords([]);
        lastFetchedAtRef.current = Date.now();
        markSessionSynced('we_records');
      } catch (err: any) {
        setError(err?.message || 'خطأ في تحميل البيانات المركزية');
      } finally {
        setLoading(false);
        fetchInFlightRef.current = null;
        if (pendingForcedRefetchRef.current) {
          pendingForcedRefetchRef.current = false;
          void fetchRecords(false, true);
        }
      }
    })();

    fetchInFlightRef.current = run;
    return run;
  }, []);

  // Instant local optimistic update for immediate dashboard/table reflection
  const updateOrAddRecordLocally = useCallback((newOrUpdated: WeRecord) => {
    mutationEpochRef.current += 1;
    setRecords((prev) => {
      const siteCode = String(newOrUpdated['site code'] || (newOrUpdated as any).site_code || '').trim().toUpperCase();
      const id = String(newOrUpdated._id || (newOrUpdated as any).id || '').trim().toUpperCase();

      const idx = prev.findIndex((r) => {
        const rId = String(r._id || (r as any).id || '').trim().toUpperCase();
        const rCode = String(r['site code'] || (r as any).site_code || '').trim().toUpperCase();
        return (id && rId === id) || (siteCode && rCode === siteCode);
      });

      let next: WeRecord[];
      if (idx >= 0) {
        next = [...prev];
        next[idx] = { ...next[idx], ...newOrUpdated };
      } else {
        next = [newOrUpdated, ...prev];
      }
      saveStoredWeRecords(next);
      return next;
    });
  }, []);

  const removeRecordLocally = useCallback((idOrCode: string) => {
    mutationEpochRef.current += 1;
    const clean = String(idOrCode || '').trim().toUpperCase();
    setRecords((prev) => {
      const next = prev.filter((r) => {
        const rId = String(r._id || (r as any).id || '').trim().toUpperCase();
        const rCode = String(r['site code'] || (r as any).site_code || '').trim().toUpperCase();
        return rId !== clean && rCode !== clean;
      });
      saveStoredWeRecords(next);
      return next;
    });
  }, []);

  const removeRecordsLocally = useCallback((idsOrCodes: string[]) => {
    mutationEpochRef.current += 1;
    const set = new Set(idsOrCodes.map((s) => String(s || '').trim().toUpperCase()));
    setRecords((prev) => {
      const next = prev.filter((r) => {
        const id = String(r._id || (r as any).id || '').trim().toUpperCase();
        const code = String(r['site code'] || (r as any).site_code || '').trim().toUpperCase();
        return !set.has(id) && !set.has(code);
      });
      saveStoredWeRecords(next);
      return next;
    });
  }, []);

  useEffect(() => {
    fetchRecords();

    // Supabase Realtime channel for instant cross-device and cross-user live updates
    const channel = supabaseFallback
      .channel('we_records_realtime_sync')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'we_records' },
        async (payload) => {
          const newRow = payload.new as any;
          const oldRow = payload.old as any;

          // 1. Deleted codes metadata row change
          if (
            (newRow && (newRow.id === SYNC_DELETED_CODES_ID || newRow.site_code === SYNC_DELETED_CODES_SITE_CODE)) ||
            (oldRow && (oldRow.id === SYNC_DELETED_CODES_ID || oldRow.site_code === SYNC_DELETED_CODES_SITE_CODE))
          ) {
            const updatedDeleted = await fetchCloudDeletedCodes();
            setRecords((prev) =>
              prev.filter((r) => {
                const c = normalizeSiteCode(r['site code'] || (r as any).site_code);
                const id = normalizeSiteCode(r._id || (r as any).id);
                return !updatedDeleted.has(c) && !updatedDeleted.has(id);
              })
            );
            return;
          }

          // 2. Row DELETE event
          if (payload.eventType === 'DELETE') {
            const delCode = oldRow?.site_code || oldRow?.['site code'] || oldRow?.id;
            if (delCode) {
              removeRecordLocally(delCode);
            }
            return;
          }

          // 3. Row INSERT or UPDATE event
          if (payload.eventType === 'INSERT' || payload.eventType === 'UPDATE') {
            if (!newRow) return;
            const rowCompany = String(newRow.data?.company || newRow.company || '').trim().toLowerCase();
            if (rowCompany === 'orange' || rowCompany === 'vodafone' || rowCompany === 'digital transformation' || rowCompany === 'availability') return;
            const code = normalizeSiteCode(newRow.site_code || newRow['site code']);
            const currentDeleted = getLocalDeletedCodes();
            if (currentDeleted.has(code)) return; // Never show deleted site

            const norm = normalizeRecord(newRow);
            updateOrAddRecordLocally(norm);
          }
        }
      )
      .subscribe();

    // Throttled refresh on tab return (10m cooldown); Realtime postgres_changes handles live cross-user edits
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        fetchRecords(true);
      }
    };

    window.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      supabaseFallback.removeChannel(channel);
      window.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [fetchRecords, removeRecordLocally, updateOrAddRecordLocally]);

  return {
    records,
    setRecords,
    loading,
    error,
    refetch: fetchRecords,
    updateOrAddRecordLocally,
    removeRecordLocally,
    removeRecordsLocally,
  };
}

// ── Fetch all unique site codes (reuses cached WE records to avoid duplicate full-table scan) ──
export function useWeSiteCodes() {
  const [codes, setCodes] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);

  const refreshCodes = useCallback(async (forceCloud = false) => {
    try {
      const deletedCodes = await fetchCloudDeletedCodes();

      if (!forceCloud) {
        const storedLocal = loadStoredWeRecords();
        if (storedLocal.length > 0) {
          const uniqueLocal = [
            ...new Set(
              storedLocal
                .map((r) => r['site code'] || (r as any).site_code)
                .filter((c) => {
                  const norm = normalizeSiteCode(c);
                  return norm && !isSystemSyncRecord(norm, null) && !deletedCodes.has(norm);
                })
            ),
          ].sort();
          if (uniqueLocal.length > 0) {
            setCodes(uniqueLocal as string[]);
            setLoading(false);
            return;
          }
        }
      }

      // Try candidate tables in Supabase across active clients
      for (const client of supabaseClients) {
        if (getClientQuotaRestriction(client)) break;
        for (const table of WE_TABLE_CANDIDATES) {
          if (isTableKnownMissing(client, table)) continue;
          const pageSize = 1000;
          let allCodeRows: any[] = [];
          let from = 0;
          let sbErr: any = null;

          while (true) {
            let query = client
              .from(table)
              .select('id, site_code, "site code"')
              .range(from, from + pageSize - 1);
            if (table === 'we_records') {
              query = query.or('data->>company.is.null,data->>company.eq.,data->>company.eq.WE,data->>company.eq.we,data->>company.eq.Telecom Egypt');
            }
            const { data: pageData, error: pageErr } = await query;

            if (pageErr) {
              sbErr = pageErr;
              break;
            }
            if (!pageData || pageData.length === 0) break;
            allCodeRows.push(...pageData);
            if (pageData.length < pageSize) break;
            from += pageSize;
          }

          if (sbErr) {
            const code = String(sbErr?.code || '').trim();
            const msg = String(sbErr?.message || '').toLowerCase();
            if (code === 'PGRST205' || code === '42P01' || msg.includes('could not find the table')) {
              markTableMissing(client, table);
            }
            if (isQuotaError(sbErr)) {
              markClientQuotaRestricted(client, sbErr);
              break;
            }
          }

          if (!sbErr && allCodeRows.length > 0) {
            const unique = [
              ...new Set(
                allCodeRows
                  .map((r: any) => r.site_code || r['site code'])
                  .filter((c: any) => {
                    const norm = normalizeSiteCode(c);
                    return norm && !isSystemSyncRecord(norm, null) && !deletedCodes.has(norm);
                  })
              ),
            ].sort();
            if (unique.length > 0) {
              setCodes(unique as string[]);
              return;
            }
          }
        }
      }

      // Fallback to local API
      try {
        const res = await fetch(`${LOCAL_API_BASE}/site-codes`);
        const localData = await res.json();
        if (localData.success && localData.codes && localData.codes.length > 0) {
          const filtered = (localData.codes as string[]).filter(c => !deletedCodes.has(normalizeSiteCode(c)));
          setCodes(filtered);
          return;
        }
      } catch { }

      // Final fallback: use preloaded baseline site codes filtered by deletedCodes
      const fallback = [...new Set(WE_EXCEL_SITES.map((s) => s.siteCode))].filter(c => !deletedCodes.has(normalizeSiteCode(c))).sort();
      setCodes(fallback);
    } catch {
      const fallback = [...new Set(WE_EXCEL_SITES.map((s) => s.siteCode))].sort();
      setCodes(fallback);
    } finally {
      setLoading(false);
    }
  }, []);

  const addCodeLocally = useCallback((newCode: string) => {
    const clean = String(newCode ?? '').trim();
    if (!clean) return;
    setCodes((prev) => (prev.includes(clean) ? prev : [...prev, clean].sort()));
  }, []);

  useEffect(() => {
    refreshCodes();
  }, [refreshCodes]);

  return { codes, setCodes, loading, refetch: refreshCodes, addCodeLocally };
}

// ── Fetch single record by site code (short in-memory cached) ──
export async function fetchSiteRecord(siteCode: string, forceRefresh = false): Promise<WeRecord | null> {
  try {
    const cleanCode = String(siteCode ?? '').trim();
    const cacheKey = cleanCode.toUpperCase();
    if (!forceRefresh && cacheKey) {
      const cached = siteRecordCache.get(cacheKey);
      if (cached && Date.now() - cached.fetchedAt < SITE_RECORD_CACHE_TTL_MS) {
        return cached.record;
      }
    }

    // 1. Try Supabase tables across active clients (exact then case-insensitive, newest updated first)
    for (const client of supabaseClients) {
      for (const table of WE_TABLE_CANDIDATES) {
        try {
          const { data, error } = await client
            .from(table)
            .select(WE_RECORD_SELECT_COLS)
            .eq('site_code', cleanCode)
            .order('updated_at', { ascending: false })
            .limit(1);

          if (!error && data && data.length > 0) {
            const norm = normalizeRecord(data[0]);
            if (cacheKey) siteRecordCache.set(cacheKey, { fetchedAt: Date.now(), record: norm });
            return norm;
          }

          // Retry by 'site code' column
          const retry = await client
            .from(table)
            .select(WE_RECORD_SELECT_COLS)
            .eq('site code', cleanCode)
            .order('updated_at', { ascending: false })
            .limit(1);

          if (!retry.error && retry.data && retry.data.length > 0) {
            const norm = normalizeRecord(retry.data[0]);
            if (cacheKey) siteRecordCache.set(cacheKey, { fetchedAt: Date.now(), record: norm });
            return norm;
          }

          // Case-insensitive retry if exact casing differed
          const ilikeRetry = await client
            .from(table)
            .select(WE_RECORD_SELECT_COLS)
            .ilike('site_code', cleanCode)
            .order('updated_at', { ascending: false })
            .limit(1);

          if (!ilikeRetry.error && ilikeRetry.data && ilikeRetry.data.length > 0) {
            const norm = normalizeRecord(ilikeRetry.data[0]);
            if (cacheKey) siteRecordCache.set(cacheKey, { fetchedAt: Date.now(), record: norm });
            return norm;
          }
        } catch { }
      }
    }

    // 2. Fallback to local server
    try {
      const res = await fetch(`${LOCAL_API_BASE}/records/${encodeURIComponent(cleanCode)}`);
      const localData = await res.json();
      if (localData.success && localData.record) return localData.record;
    } catch { }

    // 3. Check preloaded sites as fallback
    const preloaded = WE_EXCEL_SITES.find(s => String(s?.siteCode || '').trim().toLowerCase() === cleanCode.toLowerCase());
    if (preloaded) {
      return {
        'site code': preloaded.siteCode,
        'Exc sector': preloaded.sector,
        'السنترال': preloaded.central,
        'Site Status': preloaded.status === 'تم التسليم' ? 'ON AIR' : preloaded.status,
        'التصنيف': preloaded.classification,
        'اداره التنفيذ المختصه': preloaded.competentAdmin,
        'Zone': preloaded.competentAdmin,
        'التاريخ المتوقع للانتهاء': preloaded.expectedDate,
        'اسباب التعذر': preloaded.obstacleReason,
        _id: preloaded.id,
      };
    }

    return null;
  } catch {
    return null;
  }
}

const dropdownCache = new Map<string, { fetchedAt: number; rows: WeRecord[] }>();
const DROPDOWN_CACHE_TTL_MS = 5 * 60_000;

// ── Fetch dropdown distinct values (reuses cached local/cloud records instead of repeated select(*) egress scans) ──
export async function fetchDropdownValues(
  column: string,
  filters?: Record<string, string>
): Promise<string[]> {
  try {
    const storedLocal = loadStoredWeRecords();
    let sourceRecords: WeRecord[] = storedLocal;

    if (sourceRecords.length === 0) {
      const cacheKey = 'default';
      const cached = dropdownCache.get(cacheKey);
      if (cached && Date.now() - cached.fetchedAt < DROPDOWN_CACHE_TTL_MS) {
        sourceRecords = cached.rows;
      } else {
        for (const client of supabaseClients) {
          for (const table of WE_TABLE_CANDIDATES) {
            const { data, error } = await client
              .from(table)
              .select('"Site Status", data->"التصنيف", data->"اسباب التعذر", data->"الجهة المطلوب الدعم منها", data->"خطة"')
              .limit(1500);
            if (!error && data && data.length > 0) {
              sourceRecords = data.map((r: any) => ({
                'Site Status': r['Site Status'] || '',
                'التصنيف': r['التصنيف'] || '',
                'اسباب التعذر': r['اسباب التعذر'] || '',
                'الجهة المطلوب الدعم منها': r['الجهة المطلوب الدعم منها'] || '',
                'خطة': r['خطة'] || '',
              })) as WeRecord[];
              dropdownCache.set(cacheKey, { fetchedAt: Date.now(), rows: sourceRecords });
              break;
            }
          }
          if (sourceRecords.length > 0) break;
        }
      }
    }

    if (sourceRecords.length > 0) {
      let filtered = sourceRecords;
      if (filters) {
        for (const [k, v] of Object.entries(filters)) {
          if (v && k !== column) {
            filtered = filtered.filter((r: any) => (r as any)[k] === v);
          }
        }
      }
      const rawVals = filtered
        .map((r: any) => (r as any)[column] || (column === 'Site Status' ? (r as any)['حالة الموقع'] : undefined))
        .filter(Boolean)
        .map((v: any) => String(v).replace(/\s+/g, ' ').trim())
        .filter((v: string) => {
          if (!v || v === '0' || v.toLowerCase() === column.toLowerCase()) return false;
          if (column === 'Site Status' || column === 'حالة الموقع') {
            if (isClassificationValue(v)) return false;
          }
          return true;
        });

      const uniqueVals = [...new Set(rawVals)].sort();
      if (uniqueVals.length > 0) return uniqueVals;
    }

    // Fallback to official WE Excel master records
    if (column === 'Site Status' || column === 'حالة الموقع') {
      const excelVals = [...new Set(
        WE_MASTER_RECORDS
          .map((r) => String(r['Site Status'] || r['حالة الموقع'] || '').replace(/\s+/g, ' ').trim())
          .filter((v) => v && v !== '0' && v.toLowerCase() !== 'site status' && !isClassificationValue(v))
      )].sort();
      if (excelVals.length > 0) return excelVals;
    }

    // Fallback to local server
    const params = new URLSearchParams(filters || {});
    const res = await fetch(`${LOCAL_API_BASE}/dropdown-values/${encodeURIComponent(column)}?${params}`);
    const localData = await res.json();
    if (localData.success && Array.isArray(localData.values)) return localData.values;
    return [];
  } catch {
    return [];
  }
}

// ── Save or update a record ──
export async function saveRecord(
  record: WeRecord,
  forceUpdate = false,
  isEditMode = false
): Promise<{ success: boolean; action?: string; error?: string; message?: string; existingRecord?: WeRecord; record?: WeRecord }> {
  try {
    const siteCode = String(record['site code'] || (record as any).site_code || (record as any)['Site code'] || (record as any).Site_code || '').trim();
    if (!siteCode) {
      return { success: false, error: 'كود الموقع مطلوب' };
    }

    const rawActivity = String(record['التصنيف'] || '').replace(/\s+/g, ' ').trim();
    const normActivity = rawActivity.replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي');
    const activity =
      normActivity === 'تم مدني' ||
        normActivity.includes('تم مدني') ||
        (normActivity.includes('مدن') && normActivity.startsWith('تم') && !normActivity.includes('انتهاء'))
        ? 'جاري كهربي'
        : rawActivity;
    const dateWeek = record['التاريخ المتوقع للانتهاء'] || '';
    const targetId = record._id || (record as any).id;
    const now = new Date().toISOString();

    const isSpecial = isWeSpecialTarget(record);

    const docUrl = String((record as any).stalledProofUrl || record.documentUrl || (record as any).attachmentUrl || '').trim();
    const isInlineDataUrl = docUrl.startsWith('data:');
    // Avoid duplicating large Base64 data URLs across two keys in the JSONB payload
    const safeAttachmentUrl = isInlineDataUrl ? '' : docUrl;
    const actor = getActiveActor();
    const isWeObstacleOrStalled =
      String(activity || '').includes('متعذر') ||
      String(activity || '').includes('تعذر') ||
      String(activity || '').includes('معوق');
    const unifiedWeReason = isWeObstacleOrStalled
      ? normalizeWeObstacleReason(
        String(
          record['اسباب التعذر'] ||
          (record as any)['اسباب التعّذر'] ||
          (record as any)['أسباب التعذر'] ||
          (record as any)['اسباب المعوق'] ||
          (record as any)['أسباب المعوق'] ||
          (record as any).obstacleReason ||
          ''
        ).trim()
      )
      : normalizeWeObstacleReason(String(record['اسباب التعذر'] || 'لا يوجد تعذر').trim()) || 'لا يوجد تعذر';
    const { data: _stripIncomingData, ...cleanRecord } = record as any;
    const rawIncomingExec = String(
      cleanRecord['قطاع التنفيذ'] ||
      cleanRecord['Exc sector'] ||
      cleanRecord['Sectores'] ||
      cleanRecord['Sectore'] ||
      cleanRecord.sector ||
      ''
    ).trim();
    const rawIncomingPres = String(
      cleanRecord['رئاسة قطاعات التنفيذ'] ||
      cleanRecord['Exc Sectores'] ||
      ''
    ).trim();
    const preserveExactSectorSave = Boolean(cleanRecord._preserveExactSector);
    const resolvedExecSector = rawIncomingExec
      ? (preserveExactSectorSave ? rawIncomingExec : normalizeSectorName(rawIncomingExec))
      : (preserveExactSectorSave ? rawIncomingPres : normalizeSectorName(rawIncomingPres));
    const resolvedPresidency = rawIncomingPres
      ? (preserveExactSectorSave
        ? rawIncomingPres
        : isExplicitMultiSectorPresidency(rawIncomingPres)
          ? rawIncomingPres
          : (resolvedExecSector || normalizeSectorName(rawIncomingPres)))
      : resolvedExecSector;

    const fullData: WeRecord = {
      ...cleanRecord,
      ...(resolvedExecSector
        ? {
          'قطاع التنفيذ': resolvedExecSector,
          'Exc sector': resolvedExecSector,
          Sectores: resolvedExecSector,
          Sectore: resolvedExecSector,
        }
        : {}),
      ...(resolvedPresidency
        ? {
          'رئاسة قطاعات التنفيذ': resolvedPresidency,
          'Exc Sectores': resolvedPresidency,
        }
        : {}),
      ...(activity ? { 'التصنيف': activity, classification: activity } : {}),
      'اسباب التعذر': unifiedWeReason,
      'اسباب التعّذر': unifiedWeReason,
      'أسباب التعذر': unifiedWeReason,
      'اسباب المعوق': isWeObstacleOrStalled ? unifiedWeReason : '',
      'أسباب المعوق': isWeObstacleOrStalled ? unifiedWeReason : '',
      'سبب المعوق او التعذر': isWeObstacleOrStalled ? unifiedWeReason : '',
      obstacleReason: unifiedWeReason,
      documentUrl: docUrl,
      attachmentUrl: safeAttachmentUrl || docUrl,
      'المستند': record['المستند'] || (docUrl ? `Doc-${siteCode}.pdf` : ''),
      specialTarget: isSpecial,
      special_target: isSpecial,
      'سبيشال تارجت': isSpecial,
      'site code': siteCode,
      site_code: siteCode,
      _id: targetId || (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `we-${Date.now()}`),
      _updatedAt: now,
      _createdAt: record._createdAt || now,
      _createdBy: record._createdBy || actor.displayName,
      _lastModifiedBy: actor.displayName,
      _lastModifiedAt: now,
    };

    // Instant local optimistic update to guarantee persistence in we_records_live_v3 immediately
    const currentStored = loadStoredWeRecords();
    const cleanCode = (siteCode || '').trim().toUpperCase();
    const sIdx = currentStored.findIndex((r) => {
      const c = String(r['site code'] || (r as any).site_code || '').trim().toUpperCase();
      return c === cleanCode;
    });
    const oldRec = sIdx >= 0 ? currentStored[sIdx] : null;
    let nextStored: WeRecord[];
    if (sIdx >= 0) {
      nextStored = [...currentStored];
      nextStored[sIdx] = { ...nextStored[sIdx], ...fullData };
    } else {
      nextStored = [fullData, ...currentStored];
    }
    saveStoredWeRecords(nextStored);

    logActivity({
      actionType: oldRec ? 'تعديل موقع' : 'إضافة موقع',
      module: 'WE',
      siteCode,
      details: buildRecordDiffSummary(oldRec, fullData, docUrl ? `مرفق: ${fullData['المستند']}` : undefined),
    });

    // Build payload for Supabase (avoid storing duplicate Base64 copy inside JSONB)
    const cloudData: WeRecord = isInlineDataUrl
      ? { ...fullData, attachmentUrl: '' }
      : fullData;

    const buildSafePayload = (dataObj: WeRecord): Record<string, any> => {
      const resolvedSector = String(
        resolvedExecSector ||
        resolvedPresidency ||
        ''
      ).trim();
      return {
        site_code: siteCode,
        'site code': siteCode,
        'Exc Sectores': resolvedPresidency || resolvedSector,
        'Sectores': resolvedSector,
        'Exc sector': resolvedSector,
        'Sectore': resolvedSector,
        'Exc Zone': dataObj['Exc Zone'] || dataObj['Zone'] || '',
        'Zone': dataObj['Zone'] || dataObj['Exc Zone'] || '',
        'Type': dataObj['Type'] || '',
        'Site Status': dataObj['Site Status'] || dataObj['التصنيف'] || '',
        'NLongitude': dataObj['NLongitude'] || '',
        'NLatitude': dataObj['NLatitude'] || '',
        data: dataObj,
        updated_at: now,
      };
    };

    const payloadVariants: Record<string, any>[] = [buildSafePayload(cloudData)];

    let cloudSaved = false;
    let savedRow: any = null;
    let actionType: 'updated' | 'created' = isEditMode || Boolean(targetId) ? 'updated' : 'created';
    let authoritativeCloudError: any = null;
    let lastCloudError: any = null;
    const recordCloudError = (err: any) => {
      if (!err) return;
      lastCloudError = err;
      if (!authoritativeCloudError && isAuthoritativeCloudError(err)) {
        authoritativeCloudError = err;
      }
    };

    // Attempt save in Supabase candidate tables across active clients (Client 1 = supabaseFallback hosting live dataset)
    clientLoop: for (const safePayload of payloadVariants) {
      for (const client of supabaseClients) {
        for (const table of WE_TABLE_CANDIDATES) {
          try {
            // 1. Direct UPDATE in Supabase by UUID first (when available), else exact/case-insensitive site_code
            if (targetId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(targetId))) {
              const { data: uuidUpdated, error: uuidErr } = await client
                .from(table)
                .update(safePayload)
                .eq('id', String(targetId))
                .select();
              if (!uuidErr && uuidUpdated && uuidUpdated.length > 0) {
                cloudSaved = true;
                savedRow = uuidUpdated[0];
                actionType = 'updated';
                console.log(`[WE Supabase] Successfully updated site ${siteCode} by UUID in ${table}`);
                break clientLoop;
              }
              if (uuidErr) {
                recordCloudError(uuidErr);
                if (isAuthoritativeCloudError(uuidErr)) break;
              }
            }

            // 1b. Direct UPDATE by site_code or 'site code'
            let updateQuery = client.from(table).update(safePayload).eq('site_code', siteCode);
            let { data: updated, error: updateErr } = await updateQuery.select();

            // Retry by 'site code' if primary site_code column didn't match
            if (updateErr || !updated || updated.length === 0) {
              const retryByQuoted = await client.from(table).update(safePayload).eq('site code', siteCode).select();
              if (!retryByQuoted.error && retryByQuoted.data && retryByQuoted.data.length > 0) {
                updated = retryByQuoted.data;
                updateErr = null;
              } else if (retryByQuoted.error) {
                recordCloudError(retryByQuoted.error);
              }
            }

            if (updateErr) {
              recordCloudError(updateErr);
              console.error(`[WE Supabase] Update error on table ${table}:`, updateErr);
              if (isAuthoritativeCloudError(updateErr)) break;
            }

            if (!updateErr && updated && updated.length > 0) {
              cloudSaved = true;
              savedRow = updated[0];
              actionType = 'updated';
              console.log(`[WE Supabase] Successfully updated site ${siteCode} in ${table}`);
              break clientLoop;
            }

            // 2. Case-insensitive lookup by site_code / 'site code' to catch whitespace/case variance or duplicate rows
            const [{ data: existingRows, error: searchErr }, { data: existingQuotedRows }] = await Promise.all([
              client.from(table).select('id, site_code, updated_at').ilike('site_code', siteCode).limit(10),
              client.from(table).select('id, "site code", updated_at').ilike('site code', siteCode).limit(10),
            ]);

            if (searchErr) {
              recordCloudError(searchErr);
              console.error(`[WE Supabase] Search error on table ${table}:`, searchErr);
              if (isAuthoritativeCloudError(searchErr)) break;
            }

            const matchedIds = Array.from(
              new Set(
                [...(existingRows || []), ...(existingQuotedRows || [])]
                  .map((r: any) => r?.id)
                  .filter(Boolean)
              )
            );

            if (matchedIds.length > 0) {
              // Duplicate check for adding new entry
              if (!forceUpdate && !isEditMode) {
                const { data: fullExisting } = await client
                  .from(table)
                  .select(WE_RECORD_SELECT_COLS)
                  .eq('id', matchedIds[0])
                  .limit(1);
                return {
                  success: false,
                  error: 'DUPLICATE_RECORD',
                  message: `سجل مكرر: الموقع ${siteCode} بالتصنيف "${activity}" موجود بالفعل`,
                  existingRecord: fullExisting?.[0] ? normalizeRecord(fullExisting[0]) : undefined,
                };
              }

              const { data: updatedExisting, error: existingErr } = await client
                .from(table)
                .update(safePayload)
                .in('id', matchedIds)
                .select();

              if (!existingErr && updatedExisting && updatedExisting.length > 0) {
                cloudSaved = true;
                savedRow = updatedExisting[0];
                actionType = 'updated';
                console.log(`[WE Supabase] Successfully updated ${updatedExisting.length} existing row(s) for ${siteCode} in ${table}`);
                break clientLoop;
              } else if (existingErr) {
                recordCloudError(existingErr);
                console.error(`[WE Supabase] Re-update error on table ${table}:`, existingErr);
                if (isAuthoritativeCloudError(existingErr)) break;
              }
            }

            // 3. Insert new record
            const insertPayload: Record<string, any> = {
              ...safePayload,
              created_at: fullData._createdAt || now,
            };
            if (targetId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(targetId))) {
              insertPayload.id = targetId;
            }

            const { data: inserted, error: insertErr } = await client
              .from(table)
              .insert([insertPayload])
              .select();

            if (insertErr) {
              recordCloudError(insertErr);
              console.error(`[WE Supabase] Insert error on table ${table}:`, insertErr);
            }

            if (!insertErr && inserted && inserted.length > 0) {
              cloudSaved = true;
              savedRow = inserted[0];
              actionType = 'created';
              console.log(`[WE Supabase] Successfully inserted site ${siteCode} in ${table}`);
              break clientLoop;
            }
          } catch (tableEx: any) {
            recordCloudError(tableEx);
            console.error(`[WE Supabase] Exception saving site ${siteCode} to table ${table}:`, tableEx);
            // Continue to next candidate table / client / payload variant
          }
        }
      }
    }

    if (cloudSaved && savedRow) {
      // If site was previously in cloud deleted list, unmark it
      await removeCloudDeletedCode(siteCode);

      // Save locally immediately to guarantee persistence on reload
      const currentStored = loadStoredWeRecords();
      const cleanCode = (siteCode || '').trim().toUpperCase();
      const sIdx = currentStored.findIndex((r) => {
        const c = String(r['site code'] || (r as any).site_code || '').trim().toUpperCase();
        return c === cleanCode;
      });
      let nextStored: WeRecord[];
      const normalizedRow = normalizeRecord(savedRow);
      invalidateWeSiteRecordCache(siteCode);
      invalidateDuplicateCheckCache('WE', siteCode);
      if (sIdx >= 0) {
        nextStored = [...currentStored];
        nextStored[sIdx] = { ...nextStored[sIdx], ...normalizedRow };
      } else {
        nextStored = [normalizedRow, ...currentStored];
      }
      saveStoredWeRecords(nextStored);

      return {
        success: true,
        action: actionType,
        record: normalizedRow,
        message: actionType === 'updated'
          ? 'تم تحديث بيانات الموقع والتصنيف والمرفق بنجاح في قاعدة بيانات Supabase السحابية ✅'
          : 'تم إضافة الموقع الجديد بنجاح في قاعدة بيانات Supabase السحابية ✅',
      };
    }

    // Roll back unpersisted optimistic cache on cloud save failure
    saveStoredWeRecords(currentStored);
    const effectiveErr = authoritativeCloudError || lastCloudError;
    console.error(`[WE Supabase] All clients failed to save site ${siteCode}:`, effectiveErr);
    return {
      success: false,
      error: formatSupabaseSaveError(effectiveErr, siteCode),
    };
  } catch (err: any) {
    return { success: false, error: err?.message || 'خطأ أثناء حفظ السجل' };
  }
}

// ── Export all data as CSV (Instant client-side download) ──
export async function exportToCSV() {
  try {
    let records: WeRecord[] = [];
    const { rows } = await fetchAllRowsFromCandidateTables();

    if (rows.length > 0) {
      records = rows.map(normalizeRecord);
    } else {
      const res = await fetch(`${LOCAL_API_BASE}/records`);
      const localData = await res.json();
      if (localData.success && localData.records) {
        records = localData.records;
      }
    }

    if (records.length === 0) {
      alert('لا توجد سجلات لتصديرها');
      return;
    }

    const excludeKeys = ['id', '_id', 'created_at', '_createdAt', 'updated_at', '_updatedAt', 'created_by', '_createdBy', 'data', 'site_code'];
    const columns = Object.keys(records[0]).filter((k) => !excludeKeys.includes(k));

    const csvRows = [
      columns.join(','),
      ...records.map((r) =>
        columns
          .map((col) => {
            const val = (r as any)[col] !== undefined && (r as any)[col] !== null ? String((r as any)[col]) : '';
            return `"${val.replace(/"/g, '""')}"`;
          })
          .join(',')
      ),
    ];

    const csvContent = '\uFEFF' + csvRows.join('\r\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `WE_Master_Database_${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  } catch (err) {
    console.error('Export failed:', err);
    window.open(`${LOCAL_API_BASE}/export/csv`, '_blank');
  }
}

// ── Export Clean / Filtered CSV with selected columns ──
export function exportCleanCSV(
  records: WeRecord[],
  selectedColumns: string[],
  filename = 'WE_Clean_Export'
) {
  if (records.length === 0) {
    alert('لا توجد سجلات لتصديرها');
    return;
  }

  const columns = selectedColumns.length > 0
    ? selectedColumns
    : Object.keys(records[0]).filter(k => !['id', '_id', 'created_at', '_createdAt', 'updated_at', '_updatedAt', 'created_by', '_createdBy', 'data', 'site_code'].includes(k));

  const csvRows = [
    columns.join(','),
    ...records.map(r =>
      columns.map(col => {
        const val = (r as any)[col] !== undefined && (r as any)[col] !== null ? String((r as any)[col]) : '';
        return `"${val.replace(/"/g, '""')}"`;
      }).join(',')
    )
  ];

  const csvContent = '\uFEFF' + csvRows.join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${filename}_${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

// ── Delete a single record (by UUID id or siteCode) ──
export async function deleteRecord(idOrCode: string): Promise<{ success: boolean; error?: string }> {
  try {
    const clean = String(idOrCode ?? '').trim();
    if (!clean) return { success: false, error: 'معرف أو كود الموقع مطلوب' };

    const cleanNorm = clean.toUpperCase();
    invalidateWeSiteRecordCache(cleanNorm);
    invalidateDuplicateCheckCache('WE', cleanNorm);

    // 1. Delete from local persistent storage immediately
    const stored = loadStoredWeRecords();
    const remaining = stored.filter((r) => {
      const c = String(r['site code'] || (r as any).site_code || '').trim().toUpperCase();
      const id = String(r._id || (r as any).id || '').trim().toUpperCase();
      return c !== cleanNorm && id !== cleanNorm && c !== clean && id !== clean;
    });
    saveStoredWeRecords(remaining);

    // 2. Persist to authoritative Cloud Deleted Codes in Supabase for cross-device sync
    await addCloudDeletedCodes([cleanNorm, clean]);

    // 3. Delete from all active Supabase clients and candidate tables
    let anySuccess = false;
    for (const client of supabaseClients) {
      for (const table of WE_TABLE_CANDIDATES) {
        try {
          const { error: err1 } = await client.from(table).delete().eq('site_code', cleanNorm);
          const { error: err2 } = await client.from(table).delete().eq('site code', cleanNorm);
          const { error: err3 } = await client.from(table).delete().eq('id', clean);
          if (!err1 || !err2 || !err3) {
            anySuccess = true;
          } else {
            console.error(`[WE Supabase] Delete error on ${table}:`, err1 || err2 || err3);
          }
        } catch (delEx) {
          console.error(`[WE Supabase] Delete exception on ${table}:`, delEx);
        }
      }
    }

    // 3. Update memory/browser deleted cache
    if (typeof window !== 'undefined') {
      try {
        const key = 'we_deleted_codes_cache';
        const raw = localStorage.getItem(key);
        const set = new Set(raw ? JSON.parse(raw) : []);
        set.add(cleanNorm);
        set.add(clean);
        const arr = Array.from(set);
        localStorage.setItem(key, JSON.stringify(arr));
        localStorage.setItem('ftts_deleted_site_codes_v3', JSON.stringify(arr));
      } catch { }
    }

    // 4. Also attempt cleanup on local server fallback
    try {
      await fetch(`${LOCAL_API_BASE}/records/${encodeURIComponent(clean)}`, { method: 'DELETE' });
    } catch { }

    logActivity({
      actionType: 'حذف موقع',
      module: 'WE',
      siteCode: cleanNorm,
      details: `حذف موقع WE (${cleanNorm})`,
    });

    return { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message || 'فشل في حذف السجل' };
  }
}

// ── Bulk delete multiple records from Supabase (by ID or Site Code) ──
export async function deleteRecordsBulk(idsOrCodes: string[]): Promise<{ success: boolean; count?: number; error?: string }> {
  try {
    if (!idsOrCodes || idsOrCodes.length === 0) return { success: true, count: 0 };
    const cleanList = idsOrCodes.map((s) => String(s || '').trim()).filter(Boolean);
    if (cleanList.length === 0) return { success: true, count: 0 };

    const cleanNormList = cleanList.map((c) => c.toUpperCase());
    const cleanNormSet = new Set(cleanNormList);
    cleanList.forEach((c) => cleanNormSet.add(c));

    // 1. Delete from local persistent storage immediately
    const stored = loadStoredWeRecords();
    const remaining = stored.filter((r) => {
      const c = String(r['site code'] || (r as any).site_code || '').trim().toUpperCase();
      const id = String(r._id || (r as any).id || '').trim().toUpperCase();
      return !cleanNormSet.has(c) && !cleanNormSet.has(id);
    });
    saveStoredWeRecords(remaining);

    const combinedList = Array.from(new Set([...cleanList, ...cleanNormList]));

    // 2. Persist to authoritative Cloud Deleted Codes in Supabase for cross-device sync
    await addCloudDeletedCodes(combinedList);

    logActivity({
      actionType: 'حذف جماعي',
      module: 'WE',
      siteCode: `${cleanList.length} مواقع`,
      details: `حذف جماعي لمواقع WE (${cleanList.slice(0, 10).join(', ')}${cleanList.length > 10 ? '...' : ''})`,
    });

    // 3. Delete across all active Supabase clients in batches
    const batchSize = 50;

    for (let i = 0; i < combinedList.length; i += batchSize) {
      const batch = combinedList.slice(i, i + batchSize);

      for (const client of supabaseClients) {
        for (const table of WE_TABLE_CANDIDATES) {
          try {
            await client.from(table).delete().in('site_code', batch);
            await client.from(table).delete().in('site code', batch);
            await client.from(table).delete().in('Site code', batch);
            await client.from(table).delete().in('id', batch);
          } catch { }
        }
      }

      // Also call local server if running
      try {
        await fetch(`${LOCAL_API_BASE}/records/bulk-delete`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ids: batch }),
        });
      } catch { }
    }

    // 3. Update memory/browser deleted cache
    if (typeof window !== 'undefined') {
      try {
        const key = 'we_deleted_codes_cache';
        const raw = localStorage.getItem(key);
        const set = new Set(raw ? JSON.parse(raw) : []);
        combinedList.forEach((c) => set.add(c));
        const arr = Array.from(set);
        localStorage.setItem(key, JSON.stringify(arr));
        localStorage.setItem('ftts_deleted_site_codes_v3', JSON.stringify(arr));
      } catch { }
    }

    return { success: true, count: cleanList.length };
  } catch (err: any) {
    return { success: false, error: err?.message || 'فشل في حذف السجلات من قاعدة بيانات Supabase' };
  }
}

// ── Fetch all records for dashboard compatibility ──
export async function fetchAllRecordsForDashboard(): Promise<WeRecord[]> {
  try {
    const { rows } = await fetchAllRowsFromCandidateTables();
    if (rows.length > 0) {
      return rows.map(normalizeRecord);
    }
    const res = await fetch(`${LOCAL_API_BASE}/records`);
    const localData = await res.json();
    if (localData.success && localData.records) return localData.records;
    return [];
  } catch {
    return [];
  }
}

// ── Helper: Seed Supabase from baseline ──
export async function seedSupabaseFromBaseline(): Promise<{ success: boolean; count: number; error?: string }> {
  try {
    const batchSize = 100;
    let saved = 0;
    const now = new Date().toISOString();

    for (let i = 0; i < WE_EXCEL_SITES.length; i += batchSize) {
      const slice = WE_EXCEL_SITES.slice(i, i + batchSize);
      const rows = slice.map((s) => ({
        site_code: s.siteCode,
        'site code': s.siteCode,
        'Exc sector': s.sector,
        'Sectores': s.sector,
        'Zone': s.competentAdmin,
        'Site Status': s.status === 'تم التسليم' ? 'ON AIR' : s.status,
        created_at: now,
        updated_at: now,
        data: {
          'site code': s.siteCode,
          'Exc sector': s.sector,
          'السنترال': s.central,
          'Site Status': s.status,
          'التصنيف': s.classification,
          'اداره التنفيذ المختصه': s.competentAdmin,
          'التاريخ المتوقع للانتهاء': s.expectedDate,
          'اسباب التعذر': s.obstacleReason,
        },
      }));

      for (const table of WE_TABLE_CANDIDATES) {
        const { error } = await supabase.from(table).upsert(rows, { onConflict: 'site_code' });
        if (!error) {
          saved += rows.length;
          break;
        }
      }
    }

    return { success: saved > 0, count: saved };
  } catch (err: any) {
    return { success: false, count: 0, error: err?.message };
  }
}
