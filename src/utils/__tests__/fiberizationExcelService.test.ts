import { describe, it, expect } from 'vitest';
import * as XLSX from 'xlsx';
import {
  aggregateFiberizationProjects,
  buildCompanyProjectMaterialAudit,
  buildProjectCompanyBreakdown,
  buildProjectQuotaReport,
  checkMaterialIssuanceRequest,
  convertExcelDateToISO,
  evaluateIssuanceAgainstQuota,
  getCascadingCompanyOptions,
  getCascadingProjectOptions,
  getCascadingSectorOptions,
  normalizeTechnology,
  normalizeWriteOffCode,
  parseConsumptionRatesExcel,
  parseFiberizationProjectsExcel,
  parseMaterialsCatalogExcel,
  parseSmartFiberizationWorkbook,
} from '../fiberizationExcelService';
import type { ConsumptionRateItem, MaterialIssuanceRecord } from '../../types/fiberization';

describe('fiberizationExcelService', () => {
  it('converts Excel serial dates, date strings, and preserves Arabic placeholders', () => {
    expect(convertExcelDateToISO(46120)).toBe('2026-04-08');
    expect(convertExcelDateToISO('46120')).toBe('2026-04-08');
    expect(convertExcelDateToISO('08/04/2026')).toBe('2026-04-08');
    expect(convertExcelDateToISO('2026/4/8')).toBe('2026-04-08');
    expect(convertExcelDateToISO('لم يتم التكليف')).toBe('لم يتم التكليف');
    expect(convertExcelDateToISO('')).toBe('');
  });

  it('normalizes Technology and Write-Off Codes cleanly', () => {
    expect(normalizeTechnology('traditional')).toBe('Traditional');
    expect(normalizeTechnology('Traditional')).toBe('Traditional');
    expect(normalizeTechnology('ODN')).toBe('ODN');
    expect(normalizeTechnology('odn')).toBe('ODN');

    expect(normalizeWriteOffCode('008/002/0005')).toBe('008/002/0005');
    expect(normalizeWriteOffCode(' 7/5/ 1658 ')).toBe('7/5/1658');
    expect(normalizeWriteOffCode('3213- 01-020')).toBe('3213-01-020');
  });

  it('parses Fiberization2 Excel rows and aggregates project MSAN & Passive Nodes without activity overcounting', () => {
    const aoa = [
      [
        'Project Code', 'Project Long Code', 'Regional Directors', 'Regional Sectors',
        'Execution Sectors', 'Execution GMs', 'Execution Departments', 'Regional GMs',
        'Project Name', 'Exchange', 'Planned Year', 'MSAN', 'Customers', 'Home Passed',
        'Passive Nodes', 'Technology', 'PO Date', 'Company', 'Activity',
        'Achieved Passive Nodes', 'Achieved MSAN',
      ],
      [
        'East-150-1', 'الإسماعيلية*1', 'الشرقية', 'الإسماعيلية',
        'الشرقية', 'البحر الأحمر', 'الإسماعيلية', 'الإسماعيلية',
        'مشروع ش المستشفى', 'الإسماعيلية', 2027, 3, 1797, 13500,
        9, 'traditional', 46120, 'المعادي', 'Issue P.O',
        9, 3,
      ],
      [
        'East-150-2', 'الإسماعيلية*1', 'الشرقية', 'الإسماعيلية',
        'الشرقية', 'البحر الأحمر', 'الإسماعيلية', 'الإسماعيلية',
        'مشروع ش المستشفى', 'الإسماعيلية', 2027, 3, 1797, 13500,
        9, 'Traditional', 46120, 'المعادي', 'Planning',
        0, 0,
      ],
    ];

    const ws = XLSX.utils.aoa_to_sheet(aoa);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Fiberization2');
    const buf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;

    const parsed = parseFiberizationProjectsExcel(buf);
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.rows[0].technology).toBe('Traditional');
    expect(parsed.rows[0].poDate).toBe('2026-04-08');

    const summaries = aggregateFiberizationProjects(parsed.rows);
    expect(summaries).toHaveLength(1);
    expect(summaries[0].msan).toBe(3);
    expect(summaries[0].passiveNodes).toBe(9);
    expect(summaries[0].achievedMsan).toBe(3);
    expect(summaries[0].achievedPassiveNodes).toBe(9);
    expect(summaries[0].activityCount).toBe(2);
    expect(summaries[0].completedActivities).toBe(1);
  });

  it('parses "بيان المهمات بأرقام الشطب" even with duplicate column headers', () => {
    const aoa = [
      ['اسم الصنف4', 'الوحدة', 'اسم الصنف1', 'رقم الشطب', 'اسم الصنف', 'الوحدة ', 'رقم الشطب', 'اسم الصنف'],
      ['كابينة توزيع 800 خط بالمشتملات ', '( وحدة )', 'كابينة توزيع 800 خط', '008/002/0005', 'كابينة توزيع 800 خط بالمشتملات', '( وحدة )', '008/002/0005', 'كابينة توزيع 800 خط بالمشتملات'],
      ['كابينة باسييف U15', '( وحدة )', 'كابينة باسييف U15', '7/5/ 1658', 'كابينة باسييف U15', '( وحدة )', '7/5/ 1658', 'كابينة باسييف U15'],
    ];
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'بيان المهمات بأرقام الشطب');
    const buf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;

    const parsed = parseMaterialsCatalogExcel(buf);
    expect(parsed.items).toHaveLength(2);
    expect(parsed.items[0].writeOffCode).toBe('008/002/0005');
    expect(parsed.items[1].normalizedWriteOffCode).toBe('7/5/1658');
  });

  it('parses consumption rates Excel, calculates allowed quota, and detects excess issuance', () => {
    const rateAoa = [
      ['رقم الشطب', 'اسم الصنف', 'الوحدة', 'Technology', 'Rate per MSAN', 'Rate per Passive Node', 'Notes'],
      ['008/002/0005', 'كابينة 800', '( وحدة )', 'Traditional', 1, 0, ''],
      ['007/002/0148', 'كابينة U15', '( وحدة )', 'ALL', 0, 1, ''],
    ];
    const ws = XLSX.utils.aoa_to_sheet(rateAoa);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Rates');
    const buf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;

    const { rates } = parseConsumptionRatesExcel(buf);
    expect(rates).toHaveLength(2);

    const project = {
      projectLongCode: 'الإسماعيلية*1',
      projectCodes: ['East-150-1'],
      primaryProjectCode: 'East-150-1',
      projectName: 'مشروع ش المستشفى',
      exchange: 'الإسماعيلية',
      plannedYear: '2027',
      regionalDirectors: '',
      regionalSectors: '',
      executionSectors: 'الشرقية',
      executionGMs: '',
      executionDepartments: '',
      regionalGMs: '',
      company: 'المعادي',
      technology: 'Traditional' as const,
      poDate: '2026-04-08',
      msan: 3,
      customers: 1797,
      homePassed: 13500,
      passiveNodes: 9,
      achievedMsan: 3,
      achievedPassiveNodes: 9,
      activityCount: 16,
      completedActivities: 1,
      activities: [],
    };

    const existingIssuances: MaterialIssuanceRecord[] = [
      {
        id: 'iss-1',
        projectLongCode: 'الإسماعيلية*1',
        writeOffCode: '008/002/0005',
        normalizedWriteOffCode: '008/002/0005',
        itemName: 'كابينة 800',
        unit: '( وحدة )',
        issuedQty: 2,
        issueDate: '2026-04-10',
      },
    ];

    // Adding 1 more = 3 <= Allowed Quota (3 * 1 = 3) -> OK
    const within = evaluateIssuanceAgainstQuota({
      project,
      writeOffCode: '008/002/0005',
      rates: rates as ConsumptionRateItem[],
      existingIssuances,
      projectLongCode: 'الإسماعيلية*1',
      requestedQty: 1,
    });
    expect(within.allowedQuota).toBe(3);
    expect(within.alreadyIssuedQty).toBe(2);
    expect(within.remainingBefore).toBe(1);
    expect(within.remainingAfter).toBe(0);
    expect(within.wouldExceed).toBe(false);

    // Adding 2 more = 4 > Allowed Quota (3) -> Exceeds by 1
    const exceeded = evaluateIssuanceAgainstQuota({
      project,
      writeOffCode: '008/002/0005',
      rates: rates as ConsumptionRateItem[],
      existingIssuances,
      projectLongCode: 'الإسماعيلية*1',
      requestedQty: 2,
    });
    expect(exceeded.wouldExceed).toBe(true);
    expect(exceeded.excessQty).toBe(1);

    const report = buildProjectQuotaReport([project], rates as ConsumptionRateItem[], existingIssuances);
    const msanRow = report.find((r) => r.normalizedWriteOffCode === '008/002/0005');
    const passiveRow = report.find((r) => r.normalizedWriteOffCode === '007/002/0148');
    expect(msanRow?.allowedQuota).toBe(3);
    expect(msanRow?.remainingAllowed).toBe(1);
    expect(passiveRow?.allowedQuota).toBe(9);
    expect(passiveRow?.remainingAllowed).toBe(9);
  });

  it('detects headers after leading blank/banner rows, supports multi-row headers, and auto-detects multi-sheet workbooks', () => {
    const wb = XLSX.utils.book_new();

    // Cover / unrelated summary sheet placed first
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Summary Cover Sheet'], ['Total', 100]]), 'Summary');

    // Sheet with 6 leading blank/banner rows + 2-row merged header
    const fibAoa = [
      [],
      ['تقرير مشروعات الفيبرزيشن — 2026'],
      [],
      [],
      [],
      [],
      ['Project Code', 'Project Long Code', 'Project', '', 'Technical Specs', '', '', 'Company', 'Activity'],
      ['', '', 'Name', 'Exchange', 'MSAN', 'Passive Nodes', 'Technology', '', ''],
      ['West-10-1', 'غرب*10', 'مشروع برج العرب', 'برج العرب', 2, 6, 'odn', 'شركة المقاولات', 'Planning'],
      ['', '', '', '', 0, 0, '', 'بدون كود', 'Planning'], // skipped row without code/name
    ];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(fibAoa), 'DataExport');

    // Materials sheet with leading blank rows and Arabic column variants
    const matAoa = [
      [],
      ['بيان المهمات بأرقام الشطب المحدث'],
      [],
      ['رقم الشطب', 'أسم _الصنف', 'الوحدة '],
      ['007/005/1449', 'كابينة باسييف SMC 22U', '( وحدة )'],
    ];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(matAoa), 'Catalog');

    const buf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
    const smart = parseSmartFiberizationWorkbook(buf);

    expect(smart.projectsResult).toBeDefined();
    expect(smart.projectsResult?.sheetName).toBe('DataExport');
    expect(smart.projectsResult?.headerRowNumber).toBe(8);
    expect(smart.projectsResult?.rows).toHaveLength(1);
    expect(smart.projectsResult?.skippedRows).toBe(1);
    expect(smart.projectsResult?.rows[0].projectCode).toBe('West-10-1');
    expect(smart.projectsResult?.rows[0].projectName).toBe('مشروع برج العرب');
    expect(smart.projectsResult?.rows[0].msan).toBe(2);
    expect(smart.projectsResult?.rows[0].passiveNodes).toBe(6);
    expect(smart.projectsResult?.rows[0].technology).toBe('ODN');

    expect(smart.materialsResult).toBeDefined();
    expect(smart.materialsResult?.sheetName).toBe('Catalog');
    expect(smart.materialsResult?.headerRowNumber).toBe(4);
    expect(smart.materialsResult?.items).toHaveLength(1);
    expect(smart.materialsResult?.items[0].writeOffCode).toBe('007/005/1449');
    expect(smart.materialsResult?.items[0].itemName).toBe('كابينة باسييف SMC 22U');
  });

  it('groups project activities by Company, computes MSAN/Passive Remaining, and validates per-company issuance requests', () => {
    const project = aggregateFiberizationProjects([
      {
        id: 'r1',
        projectCode: 'East-485-6',
        projectLongCode: 'الإسماعيلية*5',
        regionalDirectors: 'الشرقية',
        regionalSectors: 'الإسماعيلية',
        executionSectors: 'الشرقية',
        executionGMs: 'مدن القناة',
        executionDepartments: 'الإسماعيلية',
        regionalGMs: 'الإسماعيلية',
        projectName: 'مشروع متعدد الشركات',
        exchange: 'الإسماعيلية',
        plannedYear: '2027',
        msan: 6,
        customers: 1000,
        homePassed: 5000,
        passiveNodes: 32,
        technology: 'Traditional',
        poDate: '2026-04-08',
        company: 'المصرية للمقاولات',
        activity: 'Cabinet Installation',
        achievedPassiveNodes: 20,
        achievedMsan: 4,
      },
      {
        id: 'r2',
        projectCode: 'East-488-6',
        projectLongCode: 'الإسماعيلية*5',
        regionalDirectors: 'الشرقية',
        regionalSectors: 'الإسماعيلية',
        executionSectors: 'الشرقية',
        executionGMs: 'مدن القناة',
        executionDepartments: 'الإسماعيلية',
        regionalGMs: 'الإسماعيلية',
        projectName: 'مشروع متعدد الشركات',
        exchange: 'الإسماعيلية',
        plannedYear: '2027',
        msan: 5,
        customers: 800,
        homePassed: 4000,
        passiveNodes: 11,
        technology: 'Traditional',
        poDate: '2026-04-08',
        company: 'الفاروق',
        activity: 'Cabinet Installation',
        achievedPassiveNodes: 2,
        achievedMsan: 1,
      },
    ])[0];

    const rates: ConsumptionRateItem[] = [
      {
        id: 'rate1',
        writeOffCode: '008/002/0005',
        normalizedWriteOffCode: '008/002/0005',
        itemName: 'كابينة توزيع 800',
        unit: '( وحدة )',
        technology: 'Traditional',
        ratePerMsan: 1,
        ratePerPassiveNode: 0,
      },
    ];

    const issuances: MaterialIssuanceRecord[] = [
      {
        id: 'iss1',
        projectLongCode: 'الإسماعيلية*5',
        company: 'الفاروق',
        writeOffCode: '008/002/0005',
        normalizedWriteOffCode: '008/002/0005',
        itemName: 'كابينة توزيع 800',
        unit: '( وحدة )',
        issuedQty: 3,
        issueDate: '2026-05-01',
      },
    ];

    const breakdown = buildProjectCompanyBreakdown(project, rates, issuances);
    expect(breakdown).toHaveLength(2);

    const farouk = breakdown.find((b) => b.company === 'الفاروق')!;
    expect(farouk.msanTarget).toBe(5);
    expect(farouk.msanAchievedPhysical).toBe(1);
    expect(farouk.msanRemainingPhysical).toBe(4);
    expect(farouk.passiveRemainingPhysical).toBe(9);
    expect(farouk.materialQuotas[0].allowedQuota).toBe(5);
    expect(farouk.materialQuotas[0].issuedQty).toBe(3);
    expect(farouk.materialQuotas[0].remainingAllowed).toBe(2);

    const okCheck = checkMaterialIssuanceRequest({
      project,
      companyFilter: 'الفاروق',
      writeOffCode: '008/002/0005',
      rates,
      existingIssuances: issuances,
      requestedQty: 2,
    });
    expect(okCheck.verdict).toBe('ALLOWED');
    expect(okCheck.remainingAfter).toBe(0);

    const exceedCheck = checkMaterialIssuanceRequest({
      project,
      companyFilter: 'الفاروق',
      writeOffCode: '008/002/0005',
      rates,
      existingIssuances: issuances,
      requestedQty: 3,
    });
    expect(exceedCheck.verdict).toBe('EXCEEDS_QUOTA');
    expect(exceedCheck.excessQty).toBe(1);
  });

  it('supports 3-step cascading filters (Sector -> Company -> Project) and computes available material allowance', () => {
    const sampleRows = [
      {
        id: 'c1',
        projectCode: 'Alex-10-6',
        projectLongCode: 'إسكندرية*10',
        regionalDirectors: 'الإسكندرية',
        regionalSectors: 'الإسكندرية',
        executionSectors: 'الاسكندريه و الساحل ',
        executionGMs: '',
        executionDepartments: '',
        regionalGMs: '',
        projectName: 'مشروع العجمي',
        exchange: 'العجمي',
        plannedYear: '2027',
        msan: 4,
        customers: 500,
        homePassed: 2000,
        passiveNodes: 10,
        technology: 'Traditional' as const,
        poDate: '2026-04-08',
        company: 'شركة الدلتا',
        activity: 'Cabinet Installation',
        achievedPassiveNodes: 6,
        achievedMsan: 2,
      },
      {
        id: 'c2',
        projectCode: 'East-20-6',
        projectLongCode: 'الزقازيق*20',
        regionalDirectors: 'الشرقية',
        regionalSectors: 'شرق الدلتا 1',
        executionSectors: 'الشرقية',
        executionGMs: '',
        executionDepartments: '',
        regionalGMs: '',
        projectName: 'مشروع الزقازيق',
        exchange: 'الزقازيق',
        plannedYear: '2027',
        msan: 2,
        customers: 300,
        homePassed: 1000,
        passiveNodes: 5,
        technology: 'Traditional' as const,
        poDate: '2026-04-08',
        company: 'شركة أخرى',
        activity: 'Cabinet Installation',
        achievedPassiveNodes: 1,
        achievedMsan: 0,
      },
    ];

    const sectors = getCascadingSectorOptions(sampleRows);
    expect(sectors).toContain('إسكندرية و الساحل');
    expect(sectors).toContain('قطاع الشرقية');

    const alexCompanies = getCascadingCompanyOptions(sampleRows, 'إسكندرية و الساحل');
    expect(alexCompanies).toEqual(['شركة الدلتا']);

    const deltaProjects = getCascadingProjectOptions(sampleRows, 'إسكندرية و الساحل', 'شركة الدلتا');
    expect(deltaProjects).toHaveLength(1);
    expect(deltaProjects[0].projectLongCode).toBe('إسكندرية*10');

    const rates: ConsumptionRateItem[] = [
      {
        id: 'r1',
        writeOffCode: '007/002/0148',
        normalizedWriteOffCode: '007/002/0148',
        itemName: 'كابينة باسييف U15',
        unit: '( وحدة )',
        technology: 'Traditional',
        ratePerMsan: 0,
        ratePerPassiveNode: 1,
      },
    ];

    const issuances: MaterialIssuanceRecord[] = [
      {
        id: 'i1',
        projectLongCode: 'إسكندرية*10',
        company: 'شركة الدلتا',
        writeOffCode: '007/002/0148',
        normalizedWriteOffCode: '007/002/0148',
        itemName: 'كابينة باسييف U15',
        unit: '( وحدة )',
        issuedQty: 7,
        issueDate: '2026-05-10',
      },
    ];

    const audit = buildCompanyProjectMaterialAudit({
      rows: sampleRows,
      selectedSector: 'إسكندرية و الساحل',
      selectedCompany: 'شركة الدلتا',
      selectedProjectLongCode: 'إسكندرية*10',
      rates,
      issuances,
      catalog: [],
    });

    expect(audit).not.toBeNull();
    expect(audit?.msanTarget).toBe(4);
    expect(audit?.msanAchieved).toBe(2);
    expect(audit?.msanRemaining).toBe(2);
    expect(audit?.passiveTarget).toBe(10);
    expect(audit?.passiveAchieved).toBe(6);
    expect(audit?.passiveRemaining).toBe(4);
    expect(audit?.materialRows[0].totalAllowed).toBe(10);
    expect(audit?.materialRows[0].usedIssued).toBe(7);
    expect(audit?.materialRows[0].availableToRequest).toBe(3);
  });
});
