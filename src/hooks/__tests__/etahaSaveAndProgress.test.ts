import { describe, it, expect, beforeEach, vi } from 'vitest';

const mockState = vi.hoisted(() => ({
  primaryHandler: null as null | ((table: string, op: string, args: any) => Promise<any>),
  secondaryHandler: null as null | ((table: string, op: string, args: any) => Promise<any>),
  removedDeletedCodes: [] as string[],
}));

function makeMockClient(getHandler: () => ((table: string, op: string, args: any) => Promise<any>) | null) {
  return {
    from(table: string) {
      let currentOp = 'select';
      let currentPayload: any = null;
      const filters: Record<string, any> = {};
      const chain: any = {
        select(cols?: string) {
          filters.selectCols = cols;
          return chain;
        },
        update(payload: any) {
          currentOp = 'update';
          currentPayload = payload;
          return chain;
        },
        insert(payload: any) {
          currentOp = 'insert';
          currentPayload = payload;
          return chain;
        },
        upsert(payload: any, opts?: any) {
          currentOp = 'upsert';
          currentPayload = payload;
          filters.upsertOpts = opts;
          return chain;
        },
        eq(col: string, val: any) {
          filters[`eq:${col}`] = val;
          return chain;
        },
        ilike(col: string, val: any) {
          filters[`ilike:${col}`] = val;
          return chain;
        },
        in(col: string, val: any) {
          filters[`in:${col}`] = val;
          return chain;
        },
        or() {
          return chain;
        },
        order() {
          return chain;
        },
        limit() {
          return chain;
        },
        then(resolve: any, reject: any) {
          const handler = getHandler();
          const p = handler
            ? handler(table, currentOp, { payload: currentPayload, filters })
            : Promise.resolve({ data: [], error: null });
          return p.then(resolve, reject);
        },
      };
      return chain;
    },
    storage: {
      listBuckets: async () => ({ data: [], error: null }),
      from: () => ({
        upload: async () => ({ data: null, error: new Error('Bucket not found') }),
        getPublicUrl: () => ({ data: { publicUrl: '' } }),
      }),
    },
  };
}

vi.mock('../../lib/supabase', () => {
  const primary = makeMockClient(() => mockState.primaryHandler);
  const secondary = makeMockClient(() => mockState.secondaryHandler);
  return {
    supabase: primary,
    supabaseFallback: secondary,
    supabaseClients: [primary, secondary],
    STORAGE_BUCKETS: { ATTACHMENTS: 'site-attachments', DATASETS: 'excel-uploads' },
    isUUID: (v: unknown) =>
      typeof v === 'string' &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v.trim()),
    isTableKnownMissing: () => false,
    markTableMissing: () => {},
    isQuotaError: (e: any) => String(e?.message || e || '').toLowerCase().includes('exceed_egress_quota'),
    markClientQuotaRestricted: () => {},
    getClientQuotaRestriction: () => null,
  };
});

vi.mock('../../utils/deletedSitesSync', () => ({
  fetchCloudDeletedCodes: async () => new Set<string>(),
  addCloudDeletedCodes: async () => {},
  removeCloudDeletedCode: async (code: string) => {
    mockState.removedDeletedCodes.push(code);
  },
  getLocalDeletedCodes: () => new Set<string>(),
  normalizeSiteCode: (c: string) => String(c || '').trim().toUpperCase(),
  SYNC_DELETED_CODES_ID: 'deleted-codes',
  SYNC_DELETED_CODES_SITE_CODE: '__DELETED_CODES__',
}));

vi.mock('../../utils/auditService', () => ({
  logActivity: () => {},
  buildRecordDiffSummary: () => 'summary',
  getActiveActor: () => ({ displayName: 'Tester', username: 'tester', role: 'admin' }),
}));

import {
  persistEtahaRecord,
  loadStoredEtahaRecords,
  saveStoredEtahaRecords,
  mapEtahaRecordToSiteRecord,
} from '../useEtahaAPI';
import type { EtahaRecord } from '../../data/etahaSites';
import { computeAvailabilityWeeklyStats } from '../../utils/availabilityTimeline';
import { resolveDriveConfig, uploadBufferToGoogleDrive } from '../../../api/_lib/googleDrive.js';

describe('Availability (الإتاحة) save, pending-Drive PDF resilience & Sunday-Saturday progress sync', () => {
  beforeEach(() => {
    mockState.primaryHandler = null;
    mockState.secondaryHandler = null;
    mockState.removedDeletedCodes = [];
    saveStoredEtahaRecords([]);
  });

  it('saves a new Availability project with delivery_date and pending_drive attachment metadata to Supabase and reflects in progress', async () => {
    const capturedOps: Array<{ op: string; payload: any }> = [];
    mockState.primaryHandler = async (table, op, args) => {
      if (table === 'etaha_records' && op === 'update') {
        return { data: [], error: null };
      }
      if (table === 'etaha_records' && op === 'upsert') {
        capturedOps.push({ op, payload: args.payload[0] });
        return { data: [{ id: args.payload[0].id }], error: null };
      }
      return { data: [], error: null };
    };

    const newRecord: EtahaRecord = {
      Code: 'ET-NEW-901',
      'اسم العميل': 'بنك القاهرة',
      'اسم الفرع': 'فرع طنطا',
      القطاعات: 'قطاعات المنطقة الغربية',
      'المسار الداخلي': 'تم الانتهاء',
      'المسار الداخلى': 'تم الانتهاء',
      internalPath: 'تم الانتهاء',
      'المسار الخارجي': 'تم الانتهاء',
      externalPath: 'تم الانتهاء',
      'التصنيف': 'تم الانتهاء والتسليم',
      classification: 'تم الانتهاء والتسليم',
      'موقف التسليم': 'تم التسليم',
      deliveryStatus: 'تم التسليم',
      'تاريخ السداد والبدء في التنفيذ': '2026-10-10',
      'تاريخ التسليم': '2026-12-15',
      deliveryDate: '2026-12-15',
      المستند: 'handover-proof.pdf (240.0 KB)',
      'مستند الإثبات': 'handover-proof.pdf (240.0 KB)',
      documentUrl: 'data:application/pdf;base64,JVBERi0xLjQK',
      documentPendingDrive: true,
      documentUploadStatus: 'pending_drive',
    };

    const syncedStates: EtahaRecord[][] = [];
    const res = await persistEtahaRecord(newRecord, (next) => syncedStates.push(next));

    expect(res.success).toBe(true);
    expect(res.cloudSaved).toBe(true);
    expect(capturedOps).toHaveLength(1);
    expect(capturedOps[0].payload.delivery_date).toBe('2026-12-15');
    expect(capturedOps[0].payload.delivery_status).toBe('تم التسليم');
    expect(capturedOps[0].payload.data['تاريخ التسليم']).toBe('2026-12-15');
    expect(capturedOps[0].payload.data.documentPendingDrive).toBe(true);
    expect(capturedOps[0].payload.data.documentUploadStatus).toBe('pending_drive');

    // Reflects immediately in Sunday->Saturday Weekly Progress (Tue Dec 15 -> W50 Dec 13-19)
    const mappedSite = mapEtahaRecordToSiteRecord(res.record!, 0);
    expect(mappedSite.deliveryDate).toBe('2026-12-15');
    const stats = computeAvailabilityWeeklyStats([mappedSite], new Date(2026, 11, 19, 15, 0, 0));
    expect(stats.totalSites).toBe(1);
    expect(stats.totalAchieved).toBe(1);
    const w50 = stats.weeklyPoints.find((w) => w.week === 50);
    expect(w50?.dateRange).toBe('Dec 13 - 19, 2026');
    expect(w50?.achievedThisWeek).toBe(1);
  });

  it('updates existing Availability deliveryDate even when remote etaha_records lacks delivery_date column (PGRST204 retry) and moves site across Sunday-Saturday weeks', async () => {
    const existingUuid = '11111111-2222-4333-8444-555555555555';
    saveStoredEtahaRecords([
      {
        _id: existingUuid,
        Code: 'ET-EDIT-202',
        'اسم العميل': 'مدرسة المستقبل',
        القطاعات: 'قطاعات المنطقة الغربية',
        'المسار الداخلي': 'تم الانتهاء',
        'المسار الخارجي': 'تم الانتهاء',
        'التصنيف': 'تم الانتهاء والتسليم',
        'موقف التسليم': 'تم التسليم',
        'تاريخ السداد والبدء في التنفيذ': '2026-10-05',
        'تاريخ التسليم': '2026-12-08',
        deliveryDate: '2026-12-08',
      },
    ]);

    const seenPayloads: any[] = [];
    mockState.primaryHandler = async (table, op, args) => {
      if (table === 'etaha_records' && op === 'update') {
        seenPayloads.push({ ...args.payload });
        if ('delivery_date' in args.payload) {
          return {
            data: null,
            error: {
              code: 'PGRST204',
              message: "Could not find the 'delivery_date' column of 'etaha_records' in the schema cache",
            },
          };
        }
        return { data: [{ id: existingUuid }], error: null };
      }
      return { data: [], error: null };
    };

    const editedRecord: EtahaRecord = {
      _id: existingUuid,
      Code: 'ET-EDIT-202',
      'اسم العميل': 'مدرسة المستقبل',
      القطاعات: 'قطاعات المنطقة الغربية',
      'المسار الداخلي': 'تم الانتهاء',
      'المسار الخارجي': 'تم الانتهاء',
      'التصنيف': 'تم الانتهاء والتسليم',
      'موقف التسليم': 'تم التسليم',
      'تاريخ السداد والبدء في التنفيذ': '2026-10-05',
      'تاريخ التسليم': '2026-12-16',
      deliveryDate: '2026-12-16',
    };

    const res = await persistEtahaRecord(editedRecord);
    expect(res.success).toBe(true);
    expect(res.cloudSaved).toBe(true);
    expect(seenPayloads[0].delivery_date).toBe('2026-12-16');
    expect(seenPayloads[1].delivery_date).toBeUndefined();
    expect(seenPayloads[1].data.deliveryDate).toBe('2026-12-16');

    const stored = loadStoredEtahaRecords();
    const mapped = mapEtahaRecordToSiteRecord(stored[0], 0);
    const stats = computeAvailabilityWeeklyStats([mapped], new Date(2026, 11, 19, 15, 0, 0));
    const w49 = stats.weeklyPoints.find((w) => w.week === 49);
    const w50 = stats.weeklyPoints.find((w) => w.week === 50);
    expect(w49?.achievedThisWeek).toBe(0);
    expect(w50?.achievedThisWeek).toBe(1);
    expect(stats.totalAchieved).toBe(1);
  });

  it('reads VITE_GOOGLE_* and GOOGLE_* Drive env vars cleanly and returns structured 503 diagnostics when Drive is unconfigured', async () => {
    const cfg = resolveDriveConfig({
      VITE_GOOGLE_DRIVE_APPS_SCRIPT_URL: 'https://script.google.com/macros/s/test/exec',
      VITE_GOOGLE_DRIVE_FOLDER_ID: 'folder_123',
    });
    expect(cfg?.mode).toBe('apps_script');
    expect(cfg?.folderId).toBe('folder_123');

    const unconfigured = await uploadBufferToGoogleDrive(
      { buffer: Buffer.from('%PDF-1.4'), fileName: 'proof.pdf', mimeType: 'application/pdf' },
      { env: {} }
    );
    expect(unconfigured.success).toBe(false);
    expect(unconfigured.status).toBe(503);
    expect(unconfigured.code).toBe('drive_not_configured');
  });

  it('sends empty strings instead of null for optional Availability columns and surfaces real RLS/DB errors without silent fallback', async () => {
    const upsertPayloads: any[] = [];
    mockState.primaryHandler = async (table, op, args) => {
      if (table === 'etaha_records' && op === 'upsert') {
        upsertPayloads.push(args.payload[0]);
        return { data: [{ id: args.payload[0].id }], error: null };
      }
      return { data: [], error: null };
    };

    const okRes = await persistEtahaRecord({
      Code: 'ET-NULLSAFE-1',
      'اسم العميل': 'بنك الإسكندرية',
      القطاعات: 'قطاعات الإسكندرية والساحل',
    } as EtahaRecord);

    expect(okRes.success).toBe(true);
    expect(upsertPayloads[0].branch_name).toBe('');
    expect(upsertPayloads[0].address).toBe('');
    expect(upsertPayloads[0].delivery_date).toBe('');

    // Real RLS failure must reject save and surface explicit message
    mockState.primaryHandler = async () => ({
      data: null,
      error: { code: '42501', message: 'new row violates row-level security policy' },
    });
    const rlsRes = await persistEtahaRecord({
      Code: 'ET-RLS-FAIL',
      'اسم العميل': 'مستشفى',
      القطاعات: 'قطاعات المنطقة الغربية',
    } as EtahaRecord);
    expect(rlsRes.success).toBe(false);
    expect(rlsRes.cloudSaved).toBe(false);
    expect(rlsRes.error).toContain('RLS');
  });
});
