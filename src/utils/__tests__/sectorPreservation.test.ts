import { describe, it, expect } from 'vitest';
import * as XLSX from 'xlsx';
import { parseAndValidateBulkExcel } from '../bulkExcelService';
import { parseAndValidateVodafoneBulkExcel } from '../vodafoneBulkExcelService';
import { parseAndValidateOrangeBulkExcel } from '../orangeBulkExcelService';
import { parseAndValidateEtahaBulkExcel } from '../etahaBulkExcelService';
import { parseAndValidateTahawolBulkExcel } from '../tahawolBulkExcelService';
import { getCanonicalSiteSector } from '../sectorPermissions';

function makeWorkbookBuffer(rows: any[][], sheetName = 'Sheet1'): ArrayBuffer {
  const ws = XLSX.utils.aoa_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, sheetName);
  return XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
}

describe('Bulk Excel Import — Preserve Exact Sector Names ("اسم القطاع") Across All Modules', () => {
  it('WE: preserves exact sector name from Excel without defaulting to "قطاع عام" or mutating text', () => {
    const buf = makeWorkbookBuffer([
      ['كود الموقع', 'رئاسة قطاعات التنفيذ', 'قطاع التنفيذ', 'قطاع المناطق', 'التصنيف'],
      ['WE-EX-001', '', 'قطاع تنفيذ شرق الدلتا المخصص', 'مناطق شرق الدلتا', 'جاري العمل مدني'],
      ['WE-EX-002', 'قطاع جنوب الصعيد الحر', '', 'مناطق جنوب الصعيد', 'ON AIR'],
      ['WE-EX-003', '', '', 'مناطق القاهرة', 'لم يبدأ العمل'],
    ]);

    const summary = parseAndValidateBulkExcel(buf, [], 'ALL', true, true);
    expect(summary.errorCount).toBe(0);
    expect(summary.newCount).toBe(3);

    const r1 = summary.results[0].sanitizedRecord!;
    expect(r1['Exc Sectores']).toBe('قطاع تنفيذ شرق الدلتا المخصص');
    expect(r1['قطاع التنفيذ']).toBe('قطاع تنفيذ شرق الدلتا المخصص');
    expect(r1._preserveExactSector).toBe(true);
    expect(getCanonicalSiteSector(r1)).toBe('قطاع تنفيذ شرق الدلتا المخصص');

    const r2 = summary.results[1].sanitizedRecord!;
    expect(r2['Exc Sectores']).toBe('قطاع جنوب الصعيد الحر');
    expect(r2._preserveExactSector).toBe(true);
    expect(getCanonicalSiteSector(r2)).toBe('قطاع جنوب الصعيد الحر');

    const r3 = summary.results[2].sanitizedRecord!;
    expect(r3['Exc Sectores']).toBe('');
    expect(r3['Exc Sectores']).not.toBe('قطاع عام');
  });

  it('Vodafone: preserves exact sector name when رئاسة/قطاع التنفيذ is provided and avoids "قطاع عام"', () => {
    const buf = makeWorkbookBuffer([
      ['كود الموقع', 'رئاسة قطاعات التنفيذ', 'قطاع التنفيذ', 'القطاع', 'التصنيف'],
      ['VF-EX-001', '', 'قطاع تنفيذ الدلتا التجريبي', '', 'متعذر'],
      ['VF-EX-002', 'قطاع الجيزة المستقل', '', '', 'جاري العمل'],
      ['VF-EX-003', '', '', '', 'جاري العمل'],
    ]);

    const report = parseAndValidateVodafoneBulkExcel(buf, [], true);
    expect(report.invalidRows).toBe(0);
    expect(report.validRows).toBe(3);

    const r1 = report.recordsToImport[0];
    expect(r1['رئاسة قطاعات التنفيذ']).toBe('قطاع تنفيذ الدلتا التجريبي');
    expect(r1._preserveExactSector).toBe(true);
    expect(getCanonicalSiteSector(r1)).toBe('قطاع تنفيذ الدلتا التجريبي');

    const r2 = report.recordsToImport[1];
    expect(r2['رئاسة قطاعات التنفيذ']).toBe('قطاع الجيزة المستقل');
    expect(getCanonicalSiteSector(r2)).toBe('قطاع الجيزة المستقل');

    const r3 = report.recordsToImport[2];
    expect(r3['رئاسة قطاعات التنفيذ']).not.toBe('قطاع عام');
  });

  it('Orange: preserves exact sector name from Excel without normalizing or defaulting to الشرقية/قطاع عام', async () => {
    const buf = makeWorkbookBuffer([
      ['كود الموقع', 'رئاسة قطاعات التنفيذ', 'قطاع التنفيذ', 'القطاع', 'التصنيف'],
      ['OR-EX-001', '', 'قطاع تنفيذ غرب القاهرة المخصص', '', 'جاري العمل'],
      ['OR-EX-002', 'قطاع الصعيد الأعلى الخاص', '', '', 'ON AIR'],
    ]);

    const report = await parseAndValidateOrangeBulkExcel(buf, [], true);
    expect(report.invalidRows).toBe(0);
    expect(report.recordsToImport.length).toBe(2);

    const r1 = report.recordsToImport[0];
    expect(r1['رئاسة قطاعات التنفيذ']).toBe('قطاع تنفيذ غرب القاهرة المخصص');
    expect(r1['قطاع التنفيذ']).toBe('قطاع تنفيذ غرب القاهرة المخصص');
    expect(r1._preserveExactSector).toBe(true);
    expect(getCanonicalSiteSector(r1)).toBe('قطاع تنفيذ غرب القاهرة المخصص');

    const r2 = report.recordsToImport[1];
    expect(r2['رئاسة قطاعات التنفيذ']).toBe('قطاع الصعيد الأعلى الخاص');
    expect(getCanonicalSiteSector(r2)).toBe('قطاع الصعيد الأعلى الخاص');
  });

  it('Availability (Etaha): preserves exact sector name from Excel across القطاعات / قطاع التنفيذ', () => {
    const buf = makeWorkbookBuffer([
      ['كود الموقع', 'اسم المشروع', 'القطاعات', 'قطاع التنفيذ', 'السنترال', 'التصنيف'],
      ['ET-EX-001', 'مشروع إتاحة 1', '', 'قطاع تنفيذ القناة المخصص', 'بورسعيد', 'جاري العمل'],
      ['ET-EX-002', 'مشروع إتاحة 2', 'قطاع بحري المتكامل', '', 'طنطا', 'منتهي'],
    ]);

    const report = parseAndValidateEtahaBulkExcel(buf, [], true);
    expect(report.invalidRows).toBe(0);
    expect(report.recordsToImport.length).toBe(2);

    const r1 = report.recordsToImport[0];
    expect(r1['القطاعات']).toBe('قطاع تنفيذ القناة المخصص');
    expect(r1['قطاع التنفيذ']).toBe('قطاع تنفيذ القناة المخصص');
    expect(r1._preserveExactSector).toBe(true);
    expect(getCanonicalSiteSector(r1, true)).toBe('قطاع تنفيذ القناة المخصص');

    const r2 = report.recordsToImport[1];
    expect(r2['القطاعات']).toBe('قطاع بحري المتكامل');
    expect(getCanonicalSiteSector(r2, true)).toBe('قطاع بحري المتكامل');
  });

  it('Digital Transformation (Tahawol): preserves exact sector name and never defaults blank sectors to "قطاع عام"', () => {
    const buf = makeWorkbookBuffer([
      ['كود الموقع', 'الجهة', 'قطاع التنفيذ', 'رئاسة القطاعات', 'القطاع', 'الموقف التنفيذى'],
      ['TH-EX-001', 'جهة أ', 'قطاع تنفيذ سوهاج المستقل', '', '', 'جاري التنفيذ'],
      ['TH-EX-002', 'جهة ب', '', 'قطاع وسط الدلتا الحر', '', 'منتهي'],
      ['TH-EX-003', 'جهة ج', '', '', '', 'لم يبدأ'],
    ]);

    const report = parseAndValidateTahawolBulkExcel(buf, []);
    const records = (report as any).recordsToImport || (report as any).validRecords || (report as any).rows?.map((r: any) => r.record || r.data) || [];
    expect(records.length).toBe(3);

    const r1 = records[0];
    expect(r1['قطاع التنفيذ']).toBe('قطاع تنفيذ سوهاج المستقل');
    expect(getCanonicalSiteSector(r1, true)).toBe('قطاع تنفيذ سوهاج المستقل');

    const r2 = records[1];
    expect(r2['رئاسة القطاعات']).toBe('قطاع وسط الدلتا الحر');

    const r3 = records[2];
    expect(r3['قطاع التنفيذ']).not.toBe('قطاع عام');
    expect(r3['رئاسة القطاعات']).not.toBe('قطاع عام');
  });

  it('getCanonicalSiteSector honors _preserveExactSector without normalizing away custom Excel names', () => {
    const customRec = {
      'Exc Sectores': 'قطاع الإسكندرية غرب 3',
      _preserveExactSector: true,
    };
    expect(getCanonicalSiteSector(customRec)).toBe('قطاع الإسكندرية غرب 3');

    const legacyRec = {
      'Exc Sectores': 'قطاع الإسكندرية والساحل',
    };
    expect(getCanonicalSiteSector(legacyRec)).toBe('إسكندرية و الساحل');
  });
});
