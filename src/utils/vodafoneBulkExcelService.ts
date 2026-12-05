// src/utils/vodafoneBulkExcelService.ts
// Unlocked, formatted Excel template generator & parser for Vodafone FTTS multi-site bulk import

import * as XLSX from 'xlsx';
import ExcelJS from 'exceljs';
import type { SiteRecord } from '../types/dashboard';
import type { VodafoneRecord } from '../types/vodafone';
import { normalizeVodafoneStalledLabel } from './vodafoneNormalizer';

export interface VodafoneExcelRow {
  rowNumber: number;
  rowAction: 'INSERT' | 'UPDATE';
  siteCode: string;
  sector: string;
  executionSector: string;
  areasSector: string;
  generalAreaAdmin: string;
  generalAdmin: string;
  competentAdmin: string;
  responsibility: string;
  central: string;
  governorate: string;
  planYear: string;
  lat: string;
  lng: string;
  classification: string;
  obstacleReason?: string;
  notes?: string;
  expectedDate?: string;
  workCost?: string;
  materialCost?: string;
  permitCost?: string;
  civilClassification?: string;
  areaDelivery?: string;
  electricalClassification?: string;
  electricalStage?: string;
  tamperedFields: string[];
  validationErrors: string[];
  sanitizedRecord?: VodafoneRecord;
}

export interface VodafoneValidationReport {
  totalRows: number;
  validRows: number;
  newCount: number;
  updateCount: number;
  invalidRows: number;
  tamperedRows: number;
  recordsToImport: VodafoneRecord[];
  rows: VodafoneExcelRow[];
  errors: string[];
  warnings: string[];
}

export const VODAFONE_APPROVED_STATUSES = [
  'تم الانتهاء',
  'تم التشغيل فايبر',
  'تم مدني',
  'تم التسليم',
  'جاري تصاريح',
  'معوقات',
  'متعذر',
  'جاري العمل مدني',
  'جاري العمل كهربي',
  'جاري المعاينة',
];

export const VODAFONE_TEMPLATE_HEADERS = [
  { text: 'كود الموقع', key: 'siteCode', width: 16 },
  { text: 'رئاسة قطاعات التنفيذ', key: 'sector', width: 22 },
  { text: 'قطاع التنفيذ', key: 'executionSector', width: 22 },
  { text: 'قطاع المناطق', key: 'areasSector', width: 22 },
  { text: 'الادارة العامة للمنطقة', key: 'generalAreaAdmin', width: 26 },
  { text: 'الادارة العامة لتنفيذ الشبكات', key: 'generalAdmin', width: 30 },
  { text: 'ادارة التنفيذ الفرعية', key: 'competentAdmin', width: 24 },
  { text: 'مسئولية التنفيذ', key: 'responsibility', width: 16 },
  { text: 'سنترال الربط', key: 'central', width: 20 },
  { text: 'المحافظة', key: 'governorate', width: 16 },
  { text: 'سنة الخطة', key: 'planYear', width: 14 },
  { text: 'خط العرض', key: 'lat', width: 16 },
  { text: 'خط الطول', key: 'lng', width: 16 },
  { text: 'التصنيف', key: 'classification', width: 22 },
  { text: 'أسباب التعذر أو المعوقات', key: 'obstacleReason', width: 28 },
  { text: 'الملاحظات الميدانية', key: 'notes', width: 32 },
  { text: 'التاريخ المتوقع للانتهاء', key: 'expectedDate', width: 20 },
  { text: 'تكلفة أعمال', key: 'workCost', width: 16 },
  { text: 'تكلفة مهمات', key: 'materialCost', width: 16 },
  { text: 'تكلفة استخراج تصاريح', key: 'permitCost', width: 18 },
  { text: 'التصنيف (مدني)', key: 'civilClassification', width: 20 },
  { text: 'تأكيد التسليم للمنطقة', key: 'areaDelivery', width: 20 },
  { text: 'التصنيف (كهربي)', key: 'electricalClassification', width: 20 },
  { text: 'المرحلة الكهربية', key: 'electricalStage', width: 20 },
] as const;

/**
 * Generates an unlocked, formatted Excel template for Vodafone Multi-Site Bulk Import.
 * Zero sheet protection & `locked: false` on all cells so authorized editors can freely
 * fill in new sites, edit any field (including Site Code), and add/remove rows.
 */
export async function generateVodafoneBulkImportTemplate(
  _sites: SiteRecord[] = []
): Promise<Uint8Array> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Fiber Tracking Port - Vodafone System';
  workbook.created = new Date();

  const ws = workbook.addWorksheet('بيانات مواقع فودافون FTTS', {
    views: [{ rightToLeft: true, state: 'frozen', ySplit: 2 }],
  });

  // 1. Group Headers (Row 1)
  ws.mergeCells('A1:M1');
  const group1 = ws.getCell('A1');
  group1.value = '✏️ البيانات الأساسية لمواقع فودافون — مفتوحة للتعديل الكامل (FULLY EDITABLE)';
  group1.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFBE123C' } };
  group1.font = { name: 'Segoe UI', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
  group1.alignment = { horizontal: 'center', vertical: 'middle' };

  ws.mergeCells('N1:Q1');
  const group2 = ws.getCell('N1');
  group2.value = '📋 الموقف الميداني وتفاصيل التعذر';
  group2.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFC2410C' } };
  group2.font = { name: 'Segoe UI', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
  group2.alignment = { horizontal: 'center', vertical: 'middle' };

  ws.mergeCells('R1:T1');
  const group3 = ws.getCell('R1');
  group3.value = '💰 التكاليف والمصروفات الميدانية (ج.م)';
  group3.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0D9488' } };
  group3.font = { name: 'Segoe UI', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
  group3.alignment = { horizontal: 'center', vertical: 'middle' };

  ws.mergeCells('U1:X1');
  const group4 = ws.getCell('U1');
  group4.value = '⚡ الموقف المدني والكهربي ومراحل التسليم';
  group4.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF047857' } };
  group4.font = { name: 'Segoe UI', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
  group4.alignment = { horizontal: 'center', vertical: 'middle' };

  ws.getRow(1).height = 28;

  // 2. Column Sub-headers (Row 2)
  const headerRow = ws.getRow(2);
  headerRow.height = 28;

  VODAFONE_TEMPLATE_HEADERS.forEach((h, idx) => {
    const colNumber = idx + 1;
    ws.getColumn(colNumber).width = h.width;
    const cell = headerRow.getCell(colNumber);
    cell.value = h.text;
    cell.protection = { locked: false };
    cell.font = { name: 'Segoe UI', size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: {
        argb: colNumber <= 13 ? 'FF9F1239' : colNumber <= 17 ? 'FFC2410C' : colNumber <= 20 ? 'FF0F766E' : 'FF065F46',
      },
    };
    cell.border = {
      top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      bottom: { style: 'medium', color: { argb: 'FF0F172A' } },
      left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    };
  });

  // 3. Row 3: Editable Example Guide Row + Rows 4..203: Ready-to-fill unlocked rows with dropdown validation
  const sampleRow = ws.getRow(3);
  sampleRow.values = [
    'ALX9901',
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
    '31.2156',
    '29.9553',
    'جاري العمل مدني',
    '',
    'مثال استرشادي — يمكنك تعديله أو حذفه وإضافة أي عدد من المواقع بالأسفل',
    '2026-12-31',
    0,
    0,
    0,
    'جاري مدني',
    'لم يتم التسليم',
    '',
    '',
  ];

  const statusFormula = `"${VODAFONE_APPROVED_STATUSES.join(',')}"`;

  for (let r = 3; r <= 203; r++) {
    const row = ws.getRow(r);
    row.height = 22;
    for (let colNum = 1; colNum <= VODAFONE_TEMPLATE_HEADERS.length; colNum++) {
      const cell = row.getCell(colNum);
      cell.protection = { locked: false };
      cell.font = { name: 'Segoe UI', size: 9.5, color: { argb: 'FF0F172A' } };
      cell.alignment = { horizontal: 'center', vertical: 'middle' };
      cell.border = {
        top: { style: 'hair', color: { argb: 'FFE2E8F0' } },
        bottom: { style: 'hair', color: { argb: 'FFE2E8F0' } },
        left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        right: { style: 'thin', color: { argb: 'FFE2E8F0' } },
      };
    }

    row.getCell(14).dataValidation = {
      type: 'list',
      allowBlank: true,
      formulae: [statusFormula],
      showErrorMessage: false,
    };
  }

  // Ensure Row 1 cells are also unlocked (zero locked cells anywhere in workbook)
  for (let colNum = 1; colNum <= VODAFONE_TEMPLATE_HEADERS.length; colNum++) {
    ws.getRow(1).getCell(colNum).protection = { locked: false };
  }

  const buffer = await workbook.xlsx.writeBuffer();
  return new Uint8Array(buffer);
}

/**
 * Smart Column Matcher
 */
function cleanKey(str: any): string {
  if (str === null || str === undefined) return '';
  return String(str)
    .trim()
    .toLowerCase()
    .replace(/[\s\-_.\\[\]()]/g, '');
}

function extractCell(row: Record<string, any>, candidateHeaders: string[]): string {
  const rowKeys = Object.keys(row);
  // Pass 1: exact normalized header match (skipping empty cells so subsequent aliases still resolve)
  for (const cand of candidateHeaders) {
    const cleanCand = cleanKey(cand);
    const matched = rowKeys.find((k) => cleanKey(k) === cleanCand);
    if (matched && row[matched] !== undefined && row[matched] !== null) {
      const val = String(row[matched]).trim();
      if (val !== '') return val;
    }
  }
  // Pass 2: substring match fallback
  for (const cand of candidateHeaders) {
    const cleanCand = cleanKey(cand);
    const matched = rowKeys.find((k) => cleanKey(k).includes(cleanCand));
    if (matched && row[matched] !== undefined && row[matched] !== null) {
      const val = String(row[matched]).trim();
      if (val !== '') return val;
    }
  }
  return '';
}

function normalizeVodafoneImportStatus(raw: string): string {
  const collapsed = String(raw || '').replace(/\s+/g, ' ').trim();
  if (!collapsed) return 'جاري المعاينة';
  return normalizeVodafoneStalledLabel(collapsed);
}

/**
 * Parse and validate uploaded Vodafone bulk Excel file (supports both new sites & updates)
 */
export function parseAndValidateVodafoneBulkExcel(
  fileBuffer: ArrayBuffer,
  baselineSites: SiteRecord[],
  allowFullEdit: boolean = true
): VodafoneValidationReport {
  const wb = XLSX.read(fileBuffer, { type: 'array' });
  const sheetName = wb.SheetNames[0];
  const ws = wb.Sheets[sheetName];

  const rawMatrix = XLSX.utils.sheet_to_json<any[]>(ws, { header: 1, defval: '' });
  if (rawMatrix.length < 2) {
    throw new Error('الملف فارغ أو لا يحتوي على صفوف بيانات.');
  }

  // Detect true column header row (skipping Row 0 merged group banner)
  let headerRowIndex = 0;
  for (let i = 0; i < Math.min(rawMatrix.length, 6); i++) {
    const row = rawMatrix[i] || [];
    const nonEmptyCount = row.filter((c) => String(c ?? '').trim() !== '').length;
    const text = row.map(cleanKey).join(' ');
    if (
      nonEmptyCount >= 3 &&
      (text.includes('كود') || text.includes('sitecode')) &&
      (text.includes('قطاع') || text.includes('تصنيف') || text.includes('سنترال') || text.includes('رئاسة'))
    ) {
      headerRowIndex = i;
      break;
    }
  }

  const rawRows = XLSX.utils.sheet_to_json<Record<string, any>>(ws, {
    range: headerRowIndex,
    defval: '',
  });

  if (rawRows.length === 0) {
    throw new Error('لم يتم العثور على سجلات صالحة في ملف الإكسيل.');
  }

  // Build baseline map
  const baselineMap = new Map<string, SiteRecord>();
  baselineSites.forEach((s) => {
    if (s.siteCode) baselineMap.set(s.siteCode.trim().toUpperCase(), s);
  });

  const parsedRows: VodafoneExcelRow[] = [];
  const recordsToImport: VodafoneRecord[] = [];
  const errors: string[] = [];
  const warnings: string[] = [];
  let tamperedCount = 0;
  let validCount = 0;
  let newCount = 0;
  let updateCount = 0;

  rawRows.forEach((row, idx) => {
    // Skip completely empty rows cleanly
    const hasAnyValue = Object.values(row).some((v) => String(v ?? '').trim() !== '');
    if (!hasAnyValue) return;

    const rowNum = headerRowIndex + idx + 2;

    const siteCode = extractCell(row, ['site code', 'sitecode', 'كود الموقع', 'كود', 'code', 'site']);
    const sector = extractCell(row, ['رئاسة قطاعات التنفيذ', 'رئاسة القطاعات', 'القطاع', 'قطاع التنفيذ', 'sector']);
    const executionSector = extractCell(row, ['قطاع التنفيذ', 'القطاع', 'رئاسة قطاعات التنفيذ', 'executionsector', 'sector']);
    const areasSector = extractCell(row, ['قطاع المناطق', 'areasector']);
    const generalAreaAdmin = extractCell(row, ['الادارة العامة للمنطقة', 'الإدارة العامة للمنطقة']);
    const generalAdmin = extractCell(row, ['الادارة العامة لتنفيذ الشبكات', 'الإدارة العامة لتنفيذ الشبكات', 'الادارة العامة للتنفيذ', 'الإدارة العامة للتنفيذ', 'الادارة العامة']);
    const competentAdmin = extractCell(row, ['ادارة التنفيذ الفرعية', 'إدارة التنفيذ الفرعية', 'إدارة التنفيذ المختصة', 'ادارة التنفيذ المختصة', 'ادارة التنفيذ']);
    const responsibility = extractCell(row, ['مسئولية التنفيذ', 'مسؤولية التنفيذ']) || 'التنفيذ';
    const central = extractCell(row, ['سنترال الربط', 'السنترال', 'central']);
    const governorate = extractCell(row, ['المحافظه', 'المحافظة', 'governorate']);
    const planYear = extractCell(row, ['سنة الخطة', 'خطة', 'planyear']) || '2026';
    const lat = extractCell(row, ['احدثيات خط العرض', 'خط العرض', 'latitude', 'lat']);
    const lng = extractCell(row, ['احدثيات خط الطول', 'خط الطول', 'longitude', 'lng']);

    // Editable operational fields (normalized status preserving Vodafone conventions e.g. "متعذر")
    const rawClassification = extractCell(row, ['التصنيف', 'classification']);
    const classification = normalizeVodafoneImportStatus(rawClassification);
    const obstacleReason = extractCell(row, ['أسباب التعذر أو المعوقات', 'اسباب التعّذر', 'اسباب التعذر', 'سبب التعذر']);
    const notes = extractCell(row, ['الملاحظات الميدانية', 'الملاحظات', 'ملاحظات', 'notes']);
    const expectedDate = extractCell(row, ['التاريخ المتوقع للانتهاء', 'التاريخ المتوقع', 'expecteddate']);
    const deliveryDate = extractCell(row, [
      'تاريخ التسليم',
      'تاريخ التسليم ',
      'تاريخ التسليم الفعلي',
      'التاريخ الفعلي للانتهاء',
      'التاريخ الفعلى للانتهاء',
      'deliverydate',
      'delivery_date',
    ]);
    const workCost = extractCell(row, ['تكلفة اعمال', 'تكلفة أعمال']);
    const materialCost = extractCell(row, ['تكلفة مهمات']);
    const permitCost = extractCell(row, ['تكلفة استخراج تصاريح']);
    const civilClassification = extractCell(row, ['التصنيف (مدني)', 'مدني']);
    const areaDelivery = extractCell(row, ['تاكيد التسليم للمنطقه', 'تأكيد التسليم للمنطقة']);
    const electricalClassification = extractCell(row, ['التصنيف (كهربي)', 'كهربي']);
    const electricalStage = extractCell(row, ['المرحله الكهربيه', 'المرحلة الكهربية']);

    const tamperedFields: string[] = [];
    const validationErrors: string[] = [];

    if (!siteCode) {
      validationErrors.push('كود الموقع غير موجود في هذا الصف');
    }

    const baseline = baselineMap.get((siteCode || '').toUpperCase());
    const rowAction: 'INSERT' | 'UPDATE' = baseline ? 'UPDATE' : 'INSERT';

    if (baseline && !allowFullEdit) {
      if (sector && baseline.sector && cleanKey(sector) !== cleanKey(baseline.sector)) {
        tamperedFields.push(`رئاسة قطاعات التنفيذ (${sector})`);
      }
      if (generalAdmin && baseline.generalAdmin && cleanKey(generalAdmin) !== cleanKey(baseline.generalAdmin)) {
        tamperedFields.push(`الإدارة العامة (${generalAdmin})`);
      }
      if (competentAdmin && baseline.competentAdmin && cleanKey(competentAdmin) !== cleanKey(baseline.competentAdmin)) {
        tamperedFields.push(`إدارة التنفيذ الفرعية (${competentAdmin})`);
      }
    }

    if (tamperedFields.length > 0) {
      tamperedCount++;
      warnings.push(`صف ${rowNum} (${siteCode}): تم رصد تعديل على ثوابت محمية.`);
    }

    const now = new Date().toISOString();
    const resolvedSector = allowFullEdit ? (sector || executionSector || baseline?.sector || '') : (baseline?.sector || sector || executionSector);
    const resolvedExecSector = allowFullEdit ? (executionSector || resolvedSector || baseline?.executionSector || '') : (baseline?.executionSector || executionSector);
    const resolvedAreasSector = allowFullEdit ? (areasSector || baseline?.subSector || '') : (baseline?.subSector || areasSector);
    const resolvedGeneralArea = allowFullEdit ? (generalAreaAdmin || baseline?.rawRecord?.['الادارة العامة للمنطقة'] || '') : (baseline?.rawRecord?.['الادارة العامة للمنطقة'] || generalAreaAdmin);
    const resolvedGeneralAdmin = allowFullEdit ? (generalAdmin || baseline?.generalAdmin || '') : (baseline?.generalAdmin || generalAdmin);
    const resolvedCompetentAdmin = allowFullEdit ? (competentAdmin || baseline?.competentAdmin || '') : (baseline?.competentAdmin || competentAdmin);
    const resolvedResponsibility = allowFullEdit ? (responsibility || baseline?.responsibility || 'التنفيذ') : (baseline?.responsibility || responsibility);
    const resolvedCentral = allowFullEdit ? (central || baseline?.central || '') : (baseline?.central || central);
    const resolvedGov = allowFullEdit ? (governorate || baseline?.governorate || '') : (baseline?.governorate || governorate);
    const resolvedPlanYear = allowFullEdit ? (planYear || baseline?.rawRecord?.['خطة'] || '2026') : (baseline?.rawRecord?.['خطة'] || planYear);
    const resolvedLat = allowFullEdit ? (lat || baseline?.lat || '') : (baseline?.lat || lat);
    const resolvedLng = allowFullEdit ? (lng || baseline?.lng || '') : (baseline?.lng || lng);

    const sanitizedRecord: VodafoneRecord = {
      ...(baseline?.rawRecord || {}),
      ' Site code': siteCode,
      'Site code': siteCode,
      'site code': siteCode,
      site_code: siteCode,
      'رئاسة قطاعات التنفيذ': resolvedSector,
      'قطاع التنفيذ': resolvedExecSector,
      'قطاع المناطق': resolvedAreasSector,
      'الادارة العامة للمنطقة': resolvedGeneralArea,
      'الادارة العامة لتنفيذ الشبكات': resolvedGeneralAdmin,
      'ادارة التنفيذ الفرعية': resolvedCompetentAdmin,
      'مسئولية التنفيذ': resolvedResponsibility,
      'سنترال الربط': resolvedCentral,
      'المحافظه': resolvedGov,
      'خطة': resolvedPlanYear,
      'احدثيات خط العرض': resolvedLat,
      'احدثيات خط الطول': resolvedLng,
      'التصنيف': classification,
      'اسباب التعّذر': obstacleReason,
      'اسباب التعذر': obstacleReason,
      'الملاحظات': notes,
      'التاريخ المتوقع للانتهاء': expectedDate || (baseline?.expectedDate || '2026-12-31'),
      'تاريخ التسليم': deliveryDate || baseline?.deliveryDate || '',
      'التاريخ الفعلى للانتهاء': deliveryDate || baseline?.deliveryDate || '',
      deliveryDate: deliveryDate || baseline?.deliveryDate || '',
      'تكلفة اعمال': workCost,
      'تكلفة مهمات': materialCost,
      'تكلفة استخراج تصاريح': permitCost,
      'التصنيف (مدني)': civilClassification,
      'تاكيد التسليم للمنطقه': areaDelivery,
      'التصنيف (كهربي)': electricalClassification,
      'المرحله الكهربيه': electricalStage,
      ...(sector || executionSector ? { _preserveExactSector: true } : {}),
      _id: baseline?.rawRecord?._id || `VODAFONE-${siteCode}`,
      _updatedAt: now,
    };

    if (validationErrors.length === 0) {
      validCount++;
      if (rowAction === 'INSERT') newCount++;
      else updateCount++;
      recordsToImport.push(sanitizedRecord);
    } else {
      errors.push(`صف ${rowNum}: ${validationErrors.join(', ')}`);
    }

    parsedRows.push({
      rowNumber: rowNum,
      rowAction,
      siteCode,
      sector: resolvedSector,
      executionSector: resolvedExecSector,
      areasSector: resolvedAreasSector,
      generalAreaAdmin: resolvedGeneralArea,
      generalAdmin: resolvedGeneralAdmin,
      competentAdmin: resolvedCompetentAdmin,
      responsibility: resolvedResponsibility,
      central: resolvedCentral,
      governorate: resolvedGov,
      planYear: String(resolvedPlanYear),
      lat: String(resolvedLat),
      lng: String(resolvedLng),
      classification,
      obstacleReason,
      notes,
      expectedDate,
      workCost,
      materialCost,
      permitCost,
      civilClassification,
      areaDelivery,
      electricalClassification,
      electricalStage,
      tamperedFields,
      validationErrors,
      sanitizedRecord,
    });
  });

  if (parsedRows.length === 0) {
    throw new Error('لم يتم العثور على أي صفوف تحتوي على بيانات في ملف الإكسيل.');
  }

  return {
    totalRows: parsedRows.length,
    validRows: validCount,
    newCount,
    updateCount,
    invalidRows: errors.length,
    tamperedRows: tamperedCount,
    recordsToImport,
    rows: parsedRows,
    errors,
    warnings,
  };
}
