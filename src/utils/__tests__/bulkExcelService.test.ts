import { describe, it, expect } from 'vitest';
import * as XLSX from 'xlsx';
import { parseAndValidateBulkExcel } from '../bulkExcelService';

describe('WE Bulk Excel Parser — إدارة التنفيذ المختصة mapping', () => {
  it('parses "إدارة التنفيذ المختصة" and maps it to all canonical we_records keys', () => {
    const aoa = [
      ['✏️ البيانات الأساسية للموقع — مفتوحة للتعديل الكامل (FULLY EDITABLE)'],
      [
        'كود الموقع',
        'قطاع التنفيذ',
        'قطاع المناطق',
        'الإدارة العامة للتنفيذ',
        'مسؤول التنفيذ',
        'النوع',
        'الخطة',
        'السنترال',
        'إدارة التنفيذ المختصة',
        'المشغل',
        'حالة الموقع الميدانية',
        'التصنيف',
        'نسبة الإنجاز %',
        'أسباب التعذر أو المعوقات',
        'الجهة المطلوب الدعم منها',
        'التكلفة المتوقعة ج.م',
        'المسافة كم',
        'التاريخ المتوقع للانتهاء',
        'التاريخ الفعلي للانتهاء',
        'الملاحظات وتفاصيل التعذر',
        'مرجع محضر الاستلام أو المستند',
      ],
      [
        'LALXA99123',
        'إسكندرية و الساحل',
        'مناطق الاسكندرية',
        'الادارة العامة تنفيذ شبكات الاسكندريه',
        'المصرية للاتصالات',
        'New',
        '2026',
        'سيدي جابر',
        'ادارة تنفيذ اسكندرية الثانية',
        'WE',
        'ON AIR',
        'جاري العمل مدني',
        50,
        'لا يوجد تعذر',
        'لا يوجد',
        '',
        '',
        '2026-12-31',
        '',
        'ملاحظة تجريبية',
        '',
      ],
    ];

    const ws = XLSX.utils.aoa_to_sheet(aoa);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'بيانات المواقع الميدانية');
    const buf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;

    const summary = parseAndValidateBulkExcel(buf, [], 'ALL', false, true);
    expect(summary.totalRows).toBe(1);
    expect(summary.errorCount).toBe(0);
    expect(summary.newCount).toBe(1);

    const row = summary.results[0];
    expect(row.data.competentAdmin).toBe('ادارة تنفيذ اسكندرية الثانية');
    expect(row.sanitizedRecord?.['إدارة التنفيذ المختصة']).toBe('ادارة تنفيذ اسكندرية الثانية');
    expect(row.sanitizedRecord?.['اداره التنفيذ المختصه']).toBe('ادارة تنفيذ اسكندرية الثانية');
    expect(row.sanitizedRecord?.['ادارة التنفيذ الفرعية']).toBe('ادارة تنفيذ اسكندرية الثانية');
    expect(row.sanitizedRecord?.['Zone']).toBe('ادارة تنفيذ اسكندرية الثانية');
    expect(row.sanitizedRecord?.['الادارة العامة للتنفيذ']).toBe('الادارة العامة تنفيذ شبكات الاسكندريه');
  });
});
