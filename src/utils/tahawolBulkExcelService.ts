// src/utils/tahawolBulkExcelService.ts
// Excel template generator and multi-site validation/parser for Digital Transformation (التحول الرقمي)

import * as XLSX from 'xlsx';
import type { SiteRecord } from '../types/dashboard';
import type { TahawolRecord } from '../data/tahawolSites';
import { isSpecialTargetRecord } from './specialTarget';
import { computeTahawolOverallStatus } from '../hooks/useTahawolAPI';
import { parseToDateInputValue } from './filterUtils';

export const TAHAWOL_TEMPLATE_HEADERS = [
  'الكود',
  'Target',
  'المرحلة النهائية',
  'قطاع التنفيذ',
  'مسئولية المسار الداخلي',
  'اسم الوزارة',
  'الجهة',
  'المبنى',
  'المحافظة',
  'الادارة العامة للتنفيذ',
  'اداره التنفيذ المختصة',
  'سنترال الربط',
  'المسار الخارجي',
  'المسار الداخلى',
  'موقف التسليم',
  'التصنيف النهائي',
  'تاريخ التكليف',
  'ملاحظات المسار الخارجي',
  'ملاحظات المسار الداخلي',
  'Special Target',
] as const;

export interface TahawolValidationIssue {
  rowNum: number;
  code: string;
  reason: string;
}

export interface TahawolBulkValidationReport {
  totalRows: number;
  validCount: number;
  duplicateCount: number;
  errorCount: number;
  validRecords: TahawolRecord[];
  duplicates: TahawolValidationIssue[];
  errors: TahawolValidationIssue[];
}

function cleanCell(v: unknown): string {
  if (v === null || v === undefined) return '';
  const s = String(v)
    .replace(/\u00A0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (s === '0') return '';
  return s;
}

function inferSectorHead(execSector: string): string {
  const s = String(execSector || '');
  if (s.includes('الشرقي')) return 'الشرقيه';
  if (
    s.includes('الغربي') ||
    s.includes('الاسكندري') ||
    s.includes('الإسكندري') ||
    s.includes('الساحل')
  ) {
    return 'الغربيه';
  }
  return '';
}

function extractByAliases(row: Record<string, any>, aliases: string[]): string {
  for (const key of aliases) {
    if (key in row && row[key] !== undefined && row[key] !== null && String(row[key]).trim() !== '') {
      return cleanCell(row[key]);
    }
  }
  const normalizedKeys = new Map<string, string>();
  Object.keys(row).forEach((k) => {
    normalizedKeys.set(k.replace(/\s+/g, ' ').trim().toLowerCase(), k);
  });
  for (const alias of aliases) {
    const matched = normalizedKeys.get(alias.replace(/\s+/g, ' ').trim().toLowerCase());
    if (matched && row[matched] !== undefined && row[matched] !== null && String(row[matched]).trim() !== '') {
      return cleanCell(row[matched]);
    }
  }
  return '';
}

/**
 * Generates an Excel (.xlsx) template ready for filling multiple Digital Transformation sites.
 */
export function generateTahawolBulkImportTemplate(): ArrayBuffer {
  const wb = XLSX.utils.book_new();

  // Sheet 1: Main Data Sheet with clean headers + 1 sample row
  const sampleRow: Record<string, string> = {
    'الكود': 'EXAMPLE-03-20-9999-32',
    'Target': 'Target 2026',
    'المرحلة النهائية': 'الرابعة',
    'قطاع التنفيذ': 'قطاع تنفيذ شبكات الاسكندريه والساحل الشمالي',
    'مسئولية المسار الداخلي': 'مسئولية العميل',
    'اسم الوزارة': 'الداخلية',
    'الجهة': 'TE - MCIT - Digital Egypt',
    'المبنى': 'مثال مبنى حكومي (احذف هذا الصف قبل الرفع)',
    'المحافظة': 'الإسكندرية',
    'الادارة العامة للتنفيذ': 'تنفيذ اسكندريه',
    'اداره التنفيذ المختصة': 'اسكندرية الأولى',
    'سنترال الربط': 'المنشية',
    'المسار الخارجي': 'جاري اعمال مدني',
    'المسار الداخلى': 'لم يتم الانتهاء من المسار الخارجي',
    'موقف التسليم': 'لم يتم التسليم',
    'التصنيف النهائي': 'جاري مسار خارجي',
    'تاريخ التكليف': '2026-12-31',
    'ملاحظات المسار الخارجي': '',
    'ملاحظات المسار الداخلي': '',
    'Special Target': 'لا',
  };

  const wsData = XLSX.utils.json_to_sheet([sampleRow], {
    header: [...TAHAWOL_TEMPLATE_HEADERS],
  });
  wsData['!cols'] = TAHAWOL_TEMPLATE_HEADERS.map((h) => ({
    wch: Math.max(18, h.length + 6),
  }));
  XLSX.utils.book_append_sheet(wb, wsData, 'Digital_Transformation');

  // Sheet 2: Instructions & Approved Values
  const instructions = [
    { 'البند': 'الكود (مطلوب)', 'التوضيح / القيم المعتمدة': 'كود فريد لكل موقع تحول رقمي (مثال: 46-20-718-32). سيتم تجاهل أي صف يبدأ بـ EXAMPLE- أو كود مكرر.' },
    { 'البند': 'قطاع التنفيذ', 'التوضيح / القيم المعتمدة': 'قطاع تنفيذ شبكات الاسكندريه والساحل الشمالي | قطاع تنفيذ الشبكات الشرقيه | قطاع تنفيذ شبكات الغربيه' },
    { 'البند': 'المسار الخارجي', 'التوضيح / القيم المعتمدة': 'تم التنفيذ | جاري اعمال مدني | جاري معاينة | جارى تصاريح | معوقات | متعذرات | غير مطلوب اعمال' },
    { 'البند': 'المسار الداخلى', 'التوضيح / القيم المعتمدة': 'تم التنفيذ | غير مطلوب اعمال | مسئولية العميل | لم يتم الانتهاء من المسار الخارجي | جاري التنفيذ | معوقات | متعذرات' },
    { 'البند': 'موقف التسليم', 'التوضيح / القيم المعتمدة': 'تم التسليم | لم يتم التسليم' },
    { 'البند': 'التصنيف النهائي', 'التوضيح / القيم المعتمدة': 'تم الانتهاء خارجي و داخلي | تم الانتهاء خارجي وغير مطلوب اعمال داخلي | تم الانتهاء خارجي ومتوقف عميل | جاري مسار خارجي | جاري تصاريح | جاري معاينة | معوقات مسار خارجي | متعذرات' },
    { 'البند': 'تاريخ التكليف', 'التوضيح / القيم المعتمدة': 'بصيغة YYYY-MM-DD (مثال: 2026-12-31)' },
    { 'البند': 'Special Target', 'التوضيح / القيم المعتمدة': 'نعم / لا (أو true / false)' },
  ];
  const wsGuide = XLSX.utils.json_to_sheet(instructions);
  wsGuide['!cols'] = [{ wch: 24 }, { wch: 95 }];
  XLSX.utils.book_append_sheet(wb, wsGuide, 'التعليمات_والقيم_المعتمدة');

  const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  return out as ArrayBuffer;
}

/**
 * Parses and validates an uploaded Excel file containing multiple Digital Transformation sites.
 * Strictly checks duplicates against existing sites and inside the uploaded file.
 */
export function parseAndValidateTahawolBulkExcel(
  arrayBuffer: ArrayBuffer,
  existingSites: SiteRecord[]
): TahawolBulkValidationReport {
  const wb = XLSX.read(arrayBuffer, { type: 'array' });
  const preferredSheetName =
    wb.SheetNames.find((n) => n === 'Digital_Transformation') ||
    wb.SheetNames.find((n) => n.includes('التحول') || n.toLowerCase().includes('tahawol') || n.toLowerCase().includes('digital')) ||
    wb.SheetNames[0];

  const ws = wb.Sheets[preferredSheetName];
  if (!ws) {
    return {
      totalRows: 0,
      validCount: 0,
      duplicateCount: 0,
      errorCount: 1,
      validRecords: [],
      duplicates: [],
      errors: [{ rowNum: 0, code: '—', reason: 'لم يتم العثور على ورقة بيانات صالحة داخل ملف الإكسيل.' }],
    };
  }

  const rawRows = XLSX.utils.sheet_to_json<Record<string, any>>(ws, { defval: '' });
  const existingCodeSet = new Set<string>();
  (existingSites || []).forEach((s) => {
    const c = cleanCell(s?.siteCode || s?.rawRecord?.['الكود'] || '').toUpperCase();
    if (c) existingCodeSet.add(c);
  });

  const validRecords: TahawolRecord[] = [];
  const duplicates: TahawolValidationIssue[] = [];
  const errors: TahawolValidationIssue[] = [];
  const seenUploadCodes = new Set<string>();
  let totalNonEmptyRows = 0;
  const now = new Date().toISOString();

  rawRows.forEach((row, index) => {
    const rowNum = index + 2; // Excel 1-indexed + header row
    const hasAnyContent = Object.values(row).some((v) => cleanCell(v) !== '');
    if (!hasAnyContent) return;

    const code = extractByAliases(row, ['الكود', 'كود الموقع', 'Site Code', 'site_code', 'code', 'Code']);
    if (code.toUpperCase().startsWith('EXAMPLE-')) {
      return; // Ignore template example row automatically
    }

    totalNonEmptyRows++;
    if (!code) {
      errors.push({
        rowNum,
        code: '—',
        reason: 'عمود "الكود" فارغ (حقل إلزامي)',
      });
      return;
    }

    const codeUpper = code.toUpperCase();
    if (seenUploadCodes.has(codeUpper)) {
      duplicates.push({
        rowNum,
        code,
        reason: 'كود مكرر داخل نفس ملف الإكسيل (تم تخطيه)',
      });
      return;
    }
    if (existingCodeSet.has(codeUpper)) {
      duplicates.push({
        rowNum,
        code,
        reason: 'كود موجود بالفعل في مواقع التحول الرقمي (لن يتم الكتابة فوقه)',
      });
      return;
    }

    seenUploadCodes.add(codeUpper);

    const execSector = extractByAliases(row, ['قطاع التنفيذ', 'القطاع', 'القطاعات', 'رئاسة قطاعات التنفيذ', 'رئاسة القطاعات', 'Sector', 'sector']);
    const sectorHead = extractByAliases(row, ['رئاسة القطاعات', 'رئاسة قطاعات التنفيذ']) || inferSectorHead(execSector);
    const ministry = extractByAliases(row, ['اسم الوزارة', 'الوزارة', 'Ministry']);
    const entity = extractByAliases(row, ['الجهة', 'الجهات', 'Entity']);
    const building = extractByAliases(row, ['المبنى', 'اسم الموقع', 'Site Name', 'site_name']);
    const governorate = extractByAliases(row, ['المحافظة', 'المحافظه', 'Governorate']);
    const generalAdmin = extractByAliases(row, ['الادارة العامة للتنفيذ', 'الإدارة العامة للتنفيذ', 'الإدارة العامة']);
    const competentAdmin = extractByAliases(row, ['اداره التنفيذ المختصة', 'إدارة التنفيذ المختصة', 'المنطقة']);
    const central = extractByAliases(row, ['سنترال الربط', 'السنترال', 'Central']);
    const externalPath = extractByAliases(row, ['المسار الخارجي', 'الموقف الخارجي', 'external_status']) || 'جاري معاينة';
    const internalPath = extractByAliases(row, ['المسار الداخلى', 'المسار الداخلي', 'الموقف الداخلي', 'internal_status']) || 'لم يتم الانتهاء من المسار الخارجي';
    const deliveryStatus = extractByAliases(row, ['موقف التسليم', 'delivery_status']);
    const finalClass = extractByAliases(row, ['التصنيف النهائي', 'التصنيف', 'الموقف العام', 'status']) || 'جاري معاينة';
    const expectedDateRaw = extractByAliases(row, ['تاريخ التكليف', 'التاريخ المتوقع', 'التاريخ المتوقع للانتهاء', 'expected_date']);
    const expectedDate = expectedDateRaw ? parseToDateInputValue(expectedDateRaw) || expectedDateRaw : '';
    const deliveryDateRaw = extractByAliases(row, ['تاريخ التسليم', 'تاريخ التسليم ', 'deliveryDate', 'delivery_date']);
    const deliveryDate = deliveryDateRaw ? parseToDateInputValue(deliveryDateRaw) || deliveryDateRaw : '';
    const extNotes = extractByAliases(row, ['ملاحظات المسار الخارجي', 'الملاحظات', 'notes']);
    const intNotes = extractByAliases(row, ['ملاحظات المسار الداخلي']);
    const specialRaw = extractByAliases(row, ['Special Target', 'special_target', 'specialTarget', 'سبيشال تارجت', 'سبيشال_تارجت']);
    const isSpecial = isSpecialTargetRecord({ specialTarget: specialRaw });

    const rec: TahawolRecord = {
      'الكود': code,
      'Target': extractByAliases(row, ['Target', 'المستهدف']) || 'Target 2026',
      'المرحلة النهائية': extractByAliases(row, ['المرحلة النهائية', 'المرحلة']) || 'الرابعة',
      'قطاع التنفيذ': execSector,
      'مسئولية المسار الداخلي': extractByAliases(row, ['مسئولية المسار الداخلي', 'مسؤولية المسار الداخلي']) || 'مسئولية العميل',
      'اسم الوزارة': ministry,
      'الجهات': entity,
      'الجهة': entity,
      'المحافظة': governorate,
      'رئاسة القطاعات': sectorHead,
      'الادارة العامة للتنفيذ': generalAdmin,
      'اداره التنفيذ المختصة': competentAdmin,
      'المبنى': building || `موقع تحول رقمي ${code}`,
      'تاريخ التكليف': expectedDate,
      'سنترال الربط': central,
      'قطاع المناطق': '',
      'الإدارة العامة للمنطقه': '',
      'المسار الخارجي': externalPath,
      '( المعوقات / المتعذرات ) المسار الخارجي': extractByAliases(row, ['( المعوقات / المتعذرات ) المسار الخارجي', 'معوقات المسار الخارجي']),
      'ملاحظات المسار الخارجي': extNotes,
      'تاريخ تنفيذ المسار الخارجي': '',
      'المسار الداخلى': internalPath,
      '( المعوقات / المتعذرات ) المسار الداخلي': extractByAliases(row, ['( المعوقات / المتعذرات ) المسار الداخلي', 'معوقات المسار الداخلي']),
      'ملاحظات المسار الداخلي': intNotes,
      'تاريخ تنفيذ المسار الداخلي': '',
      'موقف التسليم': deliveryStatus,
      'تاريخ التسليم': deliveryDate,
      'تاريخ التسليم ': deliveryDate,
      deliveryDate,
      'موقف شهاده الفايبر': '',
      'الكابل المنفذ ( جديد / موجود سابقا )': '',
      'موقف المرفقات': '',
      'فيبر/تفعيل': '',
      'تكلفة اعمال': '',
      'تكلفة مهمات': '',
      'تكلفة استخراج تصاريح': '',
      'التصنيف النهائي': finalClass,
      'الموقف العام': computeTahawolOverallStatus(externalPath, internalPath),
      specialTarget: isSpecial,
      special_target: isSpecial,
      'سبيشال تارجت': isSpecial,
      _createdAt: now,
      _updatedAt: now,
      _createdBy: 'Excel Bulk Import',
    };

    validRecords.push(rec);
  });

  return {
    totalRows: totalNonEmptyRows,
    validCount: validRecords.length,
    duplicateCount: duplicates.length,
    errorCount: errors.length,
    validRecords,
    duplicates,
    errors,
  };
}
