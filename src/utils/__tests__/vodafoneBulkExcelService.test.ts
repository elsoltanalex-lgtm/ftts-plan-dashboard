import { describe, it, expect } from 'vitest';
import * as XLSX from 'xlsx';
import {
  generateVodafoneBulkImportTemplate,
  parseAndValidateVodafoneBulkExcel,
  VODAFONE_TEMPLATE_HEADERS,
} from '../vodafoneBulkExcelService';

describe('Vodafone Multi-Site Bulk Excel Template & Parser', () => {
  it('generates a formatted unlocked Excel template with all 24 Vodafone columns', async () => {
    const bytes = await generateVodafoneBulkImportTemplate([]);
    expect(bytes.byteLength).toBeGreaterThan(1000);

    const wb = XLSX.read(bytes, { type: 'array' });
    const ws = wb.Sheets[wb.SheetNames[0]];
    const matrix = XLSX.utils.sheet_to_json<any[]>(ws, { header: 1, defval: '' });

    // Row 2 (index 1) has all 24 column headers in exact order
    const headerRow = matrix[1];
    expect(headerRow.slice(0, VODAFONE_TEMPLATE_HEADERS.length)).toEqual(
      VODAFONE_TEMPLATE_HEADERS.map((h) => h.text)
    );
  });

  it('parses new sites, skips empty rows, and normalizes Vodafone statuses ("متعذرات" -> "متعذر")', () => {
    const aoa = [
      ['✏️ البيانات الأساسية لمواقع فودافون — مفتوحة للتعديل الكامل (FULLY EDITABLE)'],
      VODAFONE_TEMPLATE_HEADERS.map((h) => h.text),
      [
        'ALX9910',
        'إسكندرية و الساحل',
        'قطاع تنفيذ الاسكندرية والساحل',
        'مناطق الاسكندرية',
        'المنطقة الاولى اسكندرية',
        'الادارة العامة تنفيذ شبكات الاسكندريه',
        'ادارة تنفيذ اسكندرية الاولى',
        'التنفيذ',
        'سيدي جابر',
        'الاسكندرية',
        '2026',
        '31.21',
        '29.95',
        'متعذرات',
        'اعتراض اهالي',
        'ملاحظة تجريبية',
        '2026-12-31',
        '10000',
        '5000',
        '2000',
        'متعذر',
        'لم يتم التسليم',
        '',
        '',
      ],
      ['', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', ''],
    ];

    const ws = XLSX.utils.aoa_to_sheet(aoa);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'بيانات مواقع فودافون FTTS');
    const buf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;

    const report = parseAndValidateVodafoneBulkExcel(buf, [], true);
    expect(report.totalRows).toBe(1);
    expect(report.validRows).toBe(1);
    expect(report.newCount).toBe(1);
    expect(report.updateCount).toBe(0);
    expect(report.invalidRows).toBe(0);

    const rec = report.recordsToImport[0];
    expect(rec['Site code']).toBe('ALX9910');
    expect(rec['التصنيف']).toBe('متعذر');
    expect(rec['رئاسة قطاعات التنفيذ']).toBe('إسكندرية و الساحل');
    expect(rec['الادارة العامة لتنفيذ الشبكات']).toBe('الادارة العامة تنفيذ شبكات الاسكندريه');
    expect(rec['ادارة التنفيذ الفرعية']).toBe('ادارة تنفيذ اسكندرية الاولى');
  });
});
