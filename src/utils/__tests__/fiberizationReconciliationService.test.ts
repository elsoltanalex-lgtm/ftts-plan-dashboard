import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import {
  parseAllocationSheetExcel,
  parseCompanyStockExcel,
  parseConsumptionRatesExcel,
  parseIssuedMaterialsExcel,
  parseSmartFiberizationWorkbook,
} from '../fiberizationExcelService';
import {
  buildReconciliationRollup,
  evaluateIssuanceEligibility,
} from '../fiberizationReconciliationService';
import { FIBERIZATION_SUPABASE_SQL } from '../../data/fiberizationSqlSchema';
import type {
  CompanyStockRecord,
  ConsumptionRateItem,
  FiberizationProjectRow,
  MaterialIssuanceRecord,
  ProjectAllocationRecord,
} from '../../types/fiberization';

function aoaToArrayBuffer(sheetName: string, aoa: unknown[][]): ArrayBuffer {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), sheetName);
  const out = XLSX.write(wb, { type: 'array', bookType: 'xlsx' });
  if (out instanceof ArrayBuffer) return out;
  if (ArrayBuffer.isView(out)) {
    return out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength) as ArrayBuffer;
  }
  return new Uint8Array(out as number[]).buffer;
}

describe('Governance Excel Parsers (Stock, Allocation, Issued Materials, Rates w/ Tatweel)', () => {
  it('parses Company Stock ("رصيد الشركة") and preserves write-off codes and dates', () => {
    const buf = aoaToArrayBuffer('العامريه تحالف الكابلات', [
      ['رقم الشطب', 'أسم _الصنف', 'الوحده', 'رصيد الشركة', 'اسم الشركه', 'تاريخ الجرد'],
      ['007/005/1451', 'كابل فيبر 4 فرعة ABF', '( متر )', 30000, 'تحالف الكابلات', '2026-07-01'],
      ['007/002/0113', 'Microduct 1 Way', '( متر )', 5000, '', '2026-07-01'],
    ]);

    const res = parseCompanyStockExcel(buf, { defaultCompany: 'تحالف الكابلات' });
    expect(res.records).toHaveLength(2);
    expect(res.records[0].normalizedWriteOffCode).toBe('007/005/1451');
    expect(res.records[0].stockQty).toBe(30000);
    expect(res.records[0].snapshotDate).toBe('2026-07-01');
    expect(res.records[1].company).toBe('تحالف الكابلات');
  });

  it('parses Allocation Sheet ("شيت التخصيص") including transfers and Fieldbook usage', () => {
    const buf = aoaToArrayBuffer('شيت التخصيص', [
      [
        'رقم الشطب', 'أسم _الصنف', 'الوحده', 'Regional Directors', 'Execution Sectors',
        'Project Code', 'Project Number', 'اسم الشركه', 'اجمالى التخطيط',
        'اجمالي ما تم صرفه ', 'مناقلات وارد من مشاريع اخري', 'مناقلات صادر الي مشاريع اخري',
        'منصرف على اعمال تم تنفيذها طبقا Fieldbook ', 'صافي البند',
        'المتبقي طرف الشركه علي نفس المشروع', 'المطلوب صرفه',
      ],
      [
        '007/005/1451', 'كابل فيبر 4 فرعة ABF', '( متر )', 'الإسكندرية ومطروح', 'الإسكندرية',
        'Alex-1', '4211', 'تحالف الكابلات', 60000,
        42000, 6000, 2000, 36000, '', '', 6000,
      ],
    ]);

    const res = parseAllocationSheetExcel(buf);
    expect(res.records).toHaveLength(1);
    const rec = res.records[0];
    expect(rec.plannedQty).toBe(60000);
    expect(rec.issuedQty).toBe(42000);
    expect(rec.transferInQty).toBe(6000);
    expect(rec.transferOutQty).toBe(2000);
    expect(rec.fieldbookUsedQty).toBe(36000);
    expect(rec.netBalance).toBe(46000); // 42000 + 6000 - 2000
    expect(rec.remainingWithCompany).toBe(10000); // 46000 - 36000
    expect(rec.requestedQty).toBe(6000);
  });

  it('imports zero-baseline Allocation Sheet items ("العامريه تحالف الكابلات") with diagnostic notice instead of returning 0 records', () => {
    const buf = aoaToArrayBuffer('العامريه تحالف الكابلات ', [
      ['بيان تخصيص المهمات'],
      [''],
      [
        'رقم الشطب', 'أسم _الصنف', 'الوحده', 'Regional Directors', 'Execution Sectors',
        'Project Code', 'Project Number', 'اسم الشركه', 'اجمالى التخطيط',
        'اجمالي ما تم صرفه ', 'مناقلات وارد من مشاريع اخري', 'مناقلات صادر الي مشاريع اخري',
        'منصرف على اعمال تم تنفيذها طبقا Fieldbook ', 'صافي البند',
        'المتبقي طرف الشركه علي نفس المشروع',
      ],
      ['007/002/0148', 'كابينة باسييف U15', '( وحدة )', '', '', '', '', '', '', '', '', '', '', 0, 0],
      ['007/005/1449', 'كابينة باسييف SMC 22U', '( وحدة )', '', '', '', '', '', '', '', '', '', '', 0, 0],
      ['الإجمالي', '', '', '', '', '', '', '', 0, 0, 0, 0, 0, 0, 0],
    ]);

    const res = parseAllocationSheetExcel(buf, { defaultCompany: 'تحالف الكابلات' });
    expect(res.records).toHaveLength(2);
    expect(res.usedZeroBaselineFallback).toBe(true);
    expect(res.records[0].company).toBe('تحالف الكابلات');
    expect(res.diagnosticMessage).toContain('كسجلات مبدئية');
  });

  it('prefers populated Allocation rows and reports skipped blank/missing-code rows in diagnosticMessage', () => {
    const buf = aoaToArrayBuffer('شيت التخصيص', [
      ['رقم الشطب', 'اسم الصنف', 'الوحدة', 'المشروع', 'اسم الشركة', 'اجمالى التخطيط', 'اجمالي ما تم صرفه', 'Fieldbook'],
      ['007/005/1451', 'كابل فيبر 4 فرعة', '( متر )', 'العامرية*1', 'تحالف الكابلات', 60000, 30000, 18000],
      ['007/002/0148', 'كابينة باسييف U15', '( وحدة )', '', '', 0, 0, 0],
      ['', 'صف بدون رقم شطب', '', '', '', 10, 0, 0],
    ]);

    const res = parseAllocationSheetExcel(buf);
    expect(res.records).toHaveLength(1);
    expect(res.usedZeroBaselineFallback).toBe(false);
    expect(res.skippedRows).toBe(2);
    expect(res.diagnosticMessage).toContain('وتخطي 1 صف بدون كميات/مشروع و1 صف بدون رقم شطب');
  });

  it('auto-detects Allocation Sheet & Company Stock via parseSmartFiberizationWorkbook', () => {
    const allocBuf = aoaToArrayBuffer('العامريه تحالف الكابلات ', [
      ['رقم الشطب', 'أسم _الصنف', 'الوحده', 'اسم الشركه', 'اجمالى التخطيط', 'اجمالي ما تم صرفه ', 'منصرف على اعمال تم تنفيذها طبقا Fieldbook '],
      ['007/005/1451', 'كابل فيبر 4 فرعة ABF', '( متر )', 'تحالف الكابلات', 60000, 30000, 18000],
    ]);
    const smartAlloc = parseSmartFiberizationWorkbook(allocBuf);
    expect(smartAlloc.allocationResult?.records).toHaveLength(1);
    expect(smartAlloc.materialsResult).toBeUndefined();

    const stockBuf = aoaToArrayBuffer('رصيد الشركة', [
      ['رقم الشطب', 'أسم _الصنف', 'الوحده', 'رصيد الشركة', 'اسم الشركه'],
      ['007/005/1451', 'كابل فيبر 4 فرعة ABF', '( متر )', 15000, 'تحالف الكابلات'],
    ]);
    const smartStock = parseSmartFiberizationWorkbook(stockBuf);
    expect(smartStock.stockResult?.records).toHaveLength(1);
    expect(smartStock.materialsResult).toBeUndefined();
  });

  it('parses Issued Materials ("يوميات 2026") stripping Tatweel and filtering Fiberization rows', () => {
    const buf = aoaToArrayBuffer('يوميات 2026', [
      ['الـــــــتـــــــــاريــخ', 'رئاسة قطاعات', 'القطاع', 'نوع الصرف', 'رقم الشطب', 'اســــم الصـــنــف', 'الـــكـــــمــــيـــة', 'رقم المشروع او القرية', 'New'],
      ['2026-01-10', 'القاهرة الكبرى', 'شرق القاهرة', 'صيانة', '007/005/1451', 'كابل فيبر 4 فرعة ABF', 12000, '4211', 'Jan-26'],
      ['2026-02-15', 'الإسكندرية', 'العامرية', 'Fiberization', '007/005/1451', 'كابل فيبر 4 فرعة ABF', 24000, 'Alex-1', 'Feb-26'],
    ]);

    const fiberOnly = parseIssuedMaterialsExcel(buf, { disbursementFilter: 'FIBERIZATION_ONLY' });
    expect(fiberOnly.totalScanned).toBe(2);
    expect(fiberOnly.issuances).toHaveLength(1);
    expect(fiberOnly.filteredOutCount).toBe(1);
    expect(fiberOnly.issuances[0].issuedQty).toBe(24000);
    expect(fiberOnly.issuances[0].monthKey).toBe('Feb-26');

    const allRows = parseIssuedMaterialsExcel(buf, { disbursementFilter: 'ALL' });
    expect(allRows.issuances).toHaveLength(2);
  });

  it('parses "المعدل vs الصرف" generic rate ("معدل كل كابينه") and stage ("مهمات تخص اى مرحله")', () => {
    const buf = aoaToArrayBuffer('المعدل vs الصرف', [
      ['تقرير المطابقة'],
      ['اســــم الصـــنــف', 'رقم الشطب', 'مهمات تخص اى مرحله', 'معدل كل كابينه'],
      ['كابل فيبر 4 فرعة ABF', '007/005/1451', 'Secondary Electrical', 6000],
      ['Microduct 1 Way', '007/002/0113', 'Secondary Civil', 526],
    ]);

    const res = parseConsumptionRatesExcel(buf);
    expect(res.rates).toHaveLength(2);
    expect(res.rates[0].ratePerPassiveNode).toBe(6000);
    expect(res.rates[0].stage).toBe('Secondary Electrical');
    expect(res.rates[1].ratePerPassiveNode).toBe(526);
    expect(res.rates[1].stage).toBe('Secondary Civil');
  });
});

describe('Reconciliation Engine, Variance (+ / -), Months Cover, Eligibility & Multi-Level Rollups', () => {
  const sampleProjects: FiberizationProjectRow[] = [
    {
      id: 'p1-civ',
      projectCode: 'Alex-1',
      projectLongCode: 'العامرية*1',
      regionalDirectors: 'الإسكندرية ومطروح',
      regionalSectors: 'الإسكندرية',
      executionSectors: 'الإسكندرية',
      executionGMs: 'غرب الدلتا',
      executionDepartments: 'إدارة العامرية',
      regionalGMs: 'الإسكندرية',
      projectName: 'مشروع العامرية 1',
      exchange: 'العامرية',
      plannedYear: '2026',
      msan: 2,
      customers: 1000,
      homePassed: 2000,
      passiveNodes: 10,
      technology: 'Traditional',
      poDate: '2026-01-10',
      company: 'تحالف الكابلات',
      activity: 'Secondary Civil',
      achievedPassiveNodes: 8,
      achievedMsan: 2,
    },
    {
      id: 'p1-elec',
      projectCode: 'Alex-1',
      projectLongCode: 'العامرية*1',
      regionalDirectors: 'الإسكندرية ومطروح',
      regionalSectors: 'الإسكندرية',
      executionSectors: 'الإسكندرية',
      executionGMs: 'غرب الدلتا',
      executionDepartments: 'إدارة العامرية',
      regionalGMs: 'الإسكندرية',
      projectName: 'مشروع العامرية 1',
      exchange: 'العامرية',
      plannedYear: '2026',
      msan: 2,
      customers: 1000,
      homePassed: 2000,
      passiveNodes: 10,
      technology: 'Traditional',
      poDate: '2026-01-10',
      company: 'تحالف الكابلات',
      activity: 'Secondary Electrical',
      achievedPassiveNodes: 5,
      achievedMsan: 1,
    },
  ];

  const sampleRates: ConsumptionRateItem[] = [
    {
      id: 'r1',
      writeOffCode: '007/005/1451',
      normalizedWriteOffCode: '007/005/1451',
      itemName: 'كابل فيبر 4 فرعة ABF',
      unit: '( متر )',
      technology: 'ALL',
      stage: 'Secondary Electrical',
      ratePerMsan: 0,
      ratePerPassiveNode: 6000,
    },
    {
      id: 'r2',
      writeOffCode: '007/002/0113',
      normalizedWriteOffCode: '007/002/0113',
      itemName: 'Microduct 1 Way',
      unit: '( متر )',
      technology: 'ALL',
      stage: 'Secondary Civil',
      ratePerMsan: 0,
      ratePerPassiveNode: 500,
    },
  ];

  const sampleAllocations: ProjectAllocationRecord[] = [
    {
      id: 'a1',
      projectCode: 'Alex-1',
      projectLongCode: 'العامرية*1',
      projectNumber: '4211',
      company: 'تحالف الكابلات',
      regionalDirectors: 'الإسكندرية ومطروح',
      executionSectors: 'الإسكندرية',
      executionDepartments: 'إدارة العامرية',
      executionYear: '2026',
      contract1: 'C1',
      contract2: '',
      contract3: '',
      writeOffCode: '007/005/1451',
      normalizedWriteOffCode: '007/005/1451',
      itemName: 'كابل فيبر 4 فرعة ABF',
      unit: '( متر )',
      plannedQty: 60000,
      issuedQty: 36000, // net = 36000; earned for 5 Secondary Electrical passive nodes = 5*6000 = 30000 => +6000 surplus
      transferInQty: 0,
      transferOutQty: 0,
      fieldbookUsedQty: 30000,
      netBalance: 36000,
      remainingWithCompany: 6000,
      requestedQty: 0,
    },
  ];

  const sampleIssuances: MaterialIssuanceRecord[] = [
    {
      id: 'i1',
      projectLongCode: 'العامرية*1',
      writeOffCode: '007/005/1451',
      normalizedWriteOffCode: '007/005/1451',
      itemName: 'كابل فيبر 4 فرعة ABF',
      unit: '( متر )',
      issuedQty: 6000,
      issueDate: '2026-01-15',
      monthKey: 'Jan-26',
    },
    {
      id: 'i2',
      projectLongCode: 'العامرية*1',
      writeOffCode: '007/005/1451',
      normalizedWriteOffCode: '007/005/1451',
      itemName: 'كابل فيبر 4 فرعة ABF',
      unit: '( متر )',
      issuedQty: 6000,
      issueDate: '2026-02-15',
      monthKey: 'Feb-26',
    },
    // Microduct: only 2000 issued vs 8 Secondary Civil passive nodes * 500 = 4000 executed => -2000 DEFICIT
    {
      id: 'i3',
      projectLongCode: 'العامرية*1',
      writeOffCode: '007/002/0113',
      normalizedWriteOffCode: '007/002/0113',
      itemName: 'Microduct 1 Way',
      unit: '( متر )',
      issuedQty: 2000,
      issueDate: '2026-02-20',
      monthKey: 'Feb-26',
    },
  ];

  const sampleStock: CompanyStockRecord[] = [
    {
      id: 's1',
      company: 'تحالف الكابلات',
      writeOffCode: '007/005/1451',
      normalizedWriteOffCode: '007/005/1451',
      itemName: 'كابل فيبر 4 فرعة ABF',
      unit: '( متر )',
      stockQty: 24000, // 24000 / 6000 monthly burn = 4.0 months => HOLD (>= 3M threshold)
      snapshotDate: '2026-03-01',
    },
    {
      id: 's2',
      company: 'تحالف الكابلات',
      writeOffCode: '007/002/0113',
      normalizedWriteOffCode: '007/002/0113',
      itemName: 'Microduct 1 Way',
      unit: '( متر )',
      stockQty: 500, // low stock + deficit (-2000) => ALLOWED
      snapshotDate: '2026-03-01',
    },
  ];

  const dataset = {
    projectRows: sampleProjects,
    stockRecords: sampleStock,
    allocations: sampleAllocations,
    rates: sampleRates,
    issuances: sampleIssuances,
    materials: [],
  };

  it('computes stage-aware Plus/Minus variance, equivalent cabinets, months of cover & HOLD/ALLOWED verdicts at item level', () => {
    const itemRows = buildReconciliationRollup(dataset, 'item', { stockHoldMonthsThreshold: 3 });
    expect(itemRows).toHaveLength(2);

    const fiber = itemRows.find((r) => r.normalizedWriteOffCode === '007/005/1451')!;
    expect(fiber.achievedPassive).toBe(5); // Matched Secondary Electrical, NOT Secondary Civil's 8
    expect(fiber.plannedMaterialQty).toBe(60000); // 10 * 6000
    expect(fiber.netIssuedQty).toBe(36000); // max(alloc=36000, ledger=12000) without double count
    expect(fiber.effectiveExecutedQty).toBe(30000); // 5 * 6000
    expect(fiber.plusMinusVarianceQty).toBe(6000); // +6000 surplus
    expect(fiber.equivalentCabinetsCovered).toBe(6); // 36000 / 6000 = 6 cabinets
    expect(fiber.monthlyBurnRateQty).toBe(6000); // (6000+6000) / 2 months
    expect(fiber.monthsOfCover).toBe(4); // 24000 stock / 6000 monthly burn
    expect(fiber.eligibilityStatus).toBe('HOLD'); // >= 3 months stock cover with non-negative variance

    const microduct = itemRows.find((r) => r.normalizedWriteOffCode === '007/002/0113')!;
    expect(microduct.achievedPassive).toBe(8); // Matched Secondary Civil
    expect(microduct.plannedMaterialQty).toBe(5000); // 10 * 500
    expect(microduct.netIssuedQty).toBe(2000);
    expect(microduct.effectiveExecutedQty).toBe(4000); // 8 * 500
    expect(microduct.plusMinusVarianceQty).toBe(-2000); // -2000 deficit
    expect(microduct.remainingAllowedQuotaQty).toBe(3000);
    expect(microduct.eligibilityStatus).toBe('ALLOWED');
  });

  it('rolls up cleanly across project, department, sector, and enterprise levels without duplicating company stock', () => {
    for (const lvl of ['project', 'department', 'sector', 'enterprise'] as const) {
      const rollup = buildReconciliationRollup(dataset, lvl);
      expect(rollup).toHaveLength(1);
      const row = rollup[0];
      expect(row.plannedMaterialQty).toBe(65000); // 60000 + 5000
      expect(row.netIssuedQty).toBe(38000); // 36000 + 2000
      expect(row.effectiveExecutedQty).toBe(34000); // 30000 + 4000
      expect(row.plusMinusVarianceQty).toBe(4000); // +6000 - 2000 = +4000
      expect(row.companyStockQty).toBe(24500); // 24000 + 500
    }
  });

  it('enforces HOLD on exhausted quota and completed 100% cabinets', () => {
    const exhausted = evaluateIssuanceEligibility({
      plannedMaterialQty: 1000,
      quotaAllowedQty: 1000,
      remainingAllowedQuotaQty: 0,
      plusMinusVarianceQty: -200,
      plannedPassive: 10,
      achievedPassive: 8,
      plannedMsan: 0,
      achievedMsan: 0,
      companyStockQty: 0,
      monthsOfCover: 0,
    });
    expect(exhausted.status).toBe('HOLD');

    const completed = evaluateIssuanceEligibility({
      plannedMaterialQty: 1000,
      quotaAllowedQty: 1000,
      remainingAllowedQuotaQty: 200,
      plusMinusVarianceQty: 100,
      plannedPassive: 10,
      achievedPassive: 10,
      plannedMsan: 0,
      achievedMsan: 0,
      companyStockQty: 0,
      monthsOfCover: 1,
    });
    expect(completed.status).toBe('HOLD');
  });

  it('provides complete, non-destructive idempotent Supabase SQL for all 6 Fiberization tables', () => {
    const requiredTables = [
      'fiberization_projects',
      'materials_catalog',
      'material_consumption_rates',
      'project_material_issuances',
      'company_stock_snapshots',
      'project_material_allocations',
    ];
    for (const tbl of requiredTables) {
      expect(FIBERIZATION_SUPABASE_SQL).toContain(`CREATE TABLE IF NOT EXISTS public.${tbl}`);
      expect(FIBERIZATION_SUPABASE_SQL).toContain(`ALTER TABLE public.${tbl} ENABLE ROW LEVEL SECURITY`);
    }
    expect(FIBERIZATION_SUPABASE_SQL).not.toContain('TRUNCATE TABLE');
    expect(FIBERIZATION_SUPABASE_SQL).not.toContain('DROP TABLE');
    expect(FIBERIZATION_SUPABASE_SQL).toContain('ALTER TABLE public.project_material_allocations ADD COLUMN IF NOT EXISTS fieldbook_used_qty');
    expect(FIBERIZATION_SUPABASE_SQL).toContain("NOTIFY pgrst, 'reload schema'");
  });

  it('uses Fieldbook executed qty as primary baseline, detects discrepancy vs cabinet rate, and flags unexecuted custody HOLD', () => {
    // Project has 5 achieved passive nodes * 6000 = 30000 theoretical rate equivalent,
    // Allocation has Issued=36000, TransferIn=4000, TransferOut=2000 => NetIssued=38000,
    // Fieldbook Executed = 14000 => Remaining Custody = 24000 (63.16% >= 25% -> HOLD)
    // and Fieldbook vs Rate Variance = 14000 - 30000 = -16000.
    const fbDataset = {
      ...dataset,
      stockRecords: [],
      allocations: [
        {
          ...sampleAllocations[0],
          issuedQty: 36000,
          transferInQty: 4000,
          transferOutQty: 2000,
          fieldbookUsedQty: 14000,
          netBalance: 38000,
          remainingWithCompany: 24000,
        },
      ],
    };

    const items = buildReconciliationRollup(fbDataset, 'item', { unexecutedCustodyHoldPct: 25 });
    const fiber = items.find((r) => r.normalizedWriteOffCode === '007/005/1451')!;
    expect(fiber.executionBaselineSource).toBe('fieldbook');
    expect(fiber.effectiveExecutedQty).toBe(14000);
    expect(fiber.cabinetExecutedEquivalentQty).toBe(30000);
    expect(fiber.remainingWithCompanyQty).toBe(24000);
    expect(fiber.fieldbookVsRateVarianceQty).toBe(-16000);
    expect(fiber.unexecutedCustodyPct).toBeCloseTo(63.16, 1);
    expect(fiber.eligibilityStatus).toBe('HOLD');
    expect(fiber.eligibilityLabelAr).toContain('Fieldbook');
    expect(fiber.eligibilityReasonAr).toContain('24,000');
  });
});
