// src/components/FiberizationMaterialsView.tsx
// Full UI module for Fiberization & Materials:
// 1. Projects & Activities (Fiberization2 schema + Excel import + summary/detail views)
// 2. Materials & Write-Off Codes ("بيان المهمات بأرقام الشطب" schema + Excel import)
// 3. Editable Cabinet Consumption Rates (per MSAN & Passive Nodes, supporting Technology)
// 4. Project Material Quota & Issuance Tracking (Allowed vs Issued, Remaining, Excess Warning/Block)

import React, { useMemo, useRef, useState } from 'react';
import {
  Layers,
  Package,
  Sliders,
  ShieldAlert,
  Upload,
  Download,
  Search,
  CheckCircle2,
  AlertTriangle,
  Plus,
  Edit3,
  Save,
  X,
  Trash2,
  Lock,
  RefreshCw,
  Database,
  Table2,
  LayoutGrid,
  Ban,
  Building2,
  ChevronRight,
  GitCompareArrows,
  HardDriveUpload,
  Copy,
  Check,
  Code2,
} from 'lucide-react';
import { FIBERIZATION_SUPABASE_SQL, FIBERIZATION_PURGE_SQL } from '../data/fiberizationSqlSchema';
import { useAuth } from '../context/AuthContext';
import {
  getUserAllowedSectors,
  hasGlobalSectorAccess,
  isRecordInAllowedSectors,
} from '../utils/sectorPermissions';
import { useFiberizationAPI } from '../hooks/useFiberizationAPI';
import { FiberizationProjectDetailView } from './FiberizationProjectDetailView';
import { FiberizationMaterialAuditView } from './FiberizationMaterialAuditView';
import { FiberizationReconciliationView } from './FiberizationReconciliationView';
import { FiberizationDataSourcesView } from './FiberizationDataSourcesView';
import {
  aggregateFiberizationProjects,
  buildProjectQuotaReport,
  cleanWriteOffCodeDisplay,
  downloadFiberizationTemplate,
  evaluateIssuanceAgainstQuota,
  formatQtyClean,
  normalizeWriteOffCode,
  parseConsumptionRatesExcel,
  parseFiberizationProjectsExcel,
  parseMaterialsCatalogExcel,
  parseSmartFiberizationWorkbook,
} from '../utils/fiberizationExcelService';
import type {
  ConsumptionRateItem,
  FiberizationSubTab,
  FiberizationTechnology,
  MaterialIssuanceRecord,
} from '../types/fiberization';

interface FiberizationMaterialsViewProps {
  activeSubTab: FiberizationSubTab;
  onChangeSubTab: (tab: FiberizationSubTab) => void;
  onShowToast?: (message: string, subtitle?: string) => void;
  fiberizationApi: ReturnType<typeof useFiberizationAPI>;
}

const PAGE_SIZE = 50;

function generateRecordId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export const FiberizationMaterialsView: React.FC<FiberizationMaterialsViewProps> = ({
  activeSubTab,
  onChangeSubTab,
  onShowToast,
  fiberizationApi,
}) => {
  const {
    user,
    isAdmin,
    isViewer,
    canAddSite,
    canEditAny,
    canDeleteAny,
    checkMutationPermission,
  } = useAuth();

  // Preserve established Editor vs Viewer permissions + Global vs Sector-Scoped distinction
  const hasAllSectorsAccess = useMemo(() => hasGlobalSectorAccess(user), [user]);
  const allowedSectorsList = useMemo(() => getUserAllowedSectors(user), [user]);
  const canMutate = Boolean(user) && !isViewer && (isAdmin || canAddSite || canEditAny);
  const canMutateGlobal = canMutate && hasAllSectorsAccess;
  const canDelete = Boolean(user) && !isViewer && (isAdmin || canDeleteAny);

  const {
    projects,
    materials,
    rates,
    issuances,
    companyStock,
    allocations,
    isLoading,
    cloudSynced,
    missingCloudTables,
    cloudError,
    dataSourceLabel,
    refresh,
    importProjects,
    importMaterials,
    saveRate,
    importRates,
    deleteRate,
    addIssuance,
    importIssuances,
    importCompanyStock,
    importAllocations,
    deleteIssuance,
    purgeAllFiberizationData,
  } = fiberizationApi;

  const visibleProjectRows = useMemo(() => {
    if (!user) return [];
    if (hasAllSectorsAccess) return projects;
    return projects.filter((r) => isRecordInAllowedSectors(allowedSectorsList, r));
  }, [projects, user, hasAllSectorsAccess, allowedSectorsList]);

  const projectSummaries = useMemo(
    () => aggregateFiberizationProjects(visibleProjectRows),
    [visibleProjectRows]
  );

  const visibleProjectLongCodes = useMemo(
    () => new Set(projectSummaries.map((p) => p.projectLongCode.trim())),
    [projectSummaries]
  );

  const visibleIssuances = useMemo(() => {
    if (!user) return [];
    if (hasAllSectorsAccess) return issuances;
    return issuances.filter((rec) => {
      const codeMatch = visibleProjectLongCodes.has(String(rec.projectLongCode || '').trim());
      if (!codeMatch) return false;
      if (rec.executionSectors) {
        return isRecordInAllowedSectors(allowedSectorsList, rec);
      }
      return true;
    });
  }, [issuances, user, hasAllSectorsAccess, visibleProjectLongCodes, allowedSectorsList]);

  const quotaReport = useMemo(
    () => buildProjectQuotaReport(projectSummaries, rates, visibleIssuances, materials),
    [projectSummaries, rates, visibleIssuances, materials]
  );

  // ── Executive KPIs ──
  const kpis = useMemo(() => {
    const totalMsan = projectSummaries.reduce((s, p) => s + p.msan, 0);
    const achievedMsan = projectSummaries.reduce((s, p) => s + p.achievedMsan, 0);
    const totalPassive = projectSummaries.reduce((s, p) => s + p.passiveNodes, 0);
    const achievedPassive = projectSummaries.reduce((s, p) => s + p.achievedPassiveNodes, 0);
    const exceededCount = quotaReport.filter((q) => q.exceedsQuota).length;
    const nearLimitCount = quotaReport.filter((q) => q.status === 'near_limit').length;
    return {
      uniqueProjects: projectSummaries.length,
      activityRows: visibleProjectRows.length,
      totalMsan,
      achievedMsan,
      totalPassive,
      achievedPassive,
      materialsCount: materials.length,
      ratesCount: rates.length,
      exceededCount,
      nearLimitCount,
    };
  }, [projectSummaries, visibleProjectRows.length, materials.length, rates.length, quotaReport]);

  // ── Shared File Upload Refs & States ──
  const smartFileInputRef = useRef<HTMLInputElement>(null);
  const projectFileInputRef = useRef<HTMLInputElement>(null);
  const materialFileInputRef = useRef<HTMLInputElement>(null);
  const rateFileInputRef = useRef<HTMLInputElement>(null);
  const [importMode, setImportMode] = useState<'replace' | 'merge'>('replace');
  const [statusAlert, setStatusAlert] = useState<{ type: 'success' | 'error' | 'warning'; text: string } | null>(null);
  const [showSqlModal, setShowSqlModal] = useState<boolean>(false);
  const [sqlCopied, setSqlCopied] = useState<boolean>(false);
  const [sqlTab, setSqlTab] = useState<'schema' | 'purge'>('schema');

  const showFeedback = (type: 'success' | 'error' | 'warning', text: string) => {
    setStatusAlert({ type, text });
    if (onShowToast) onShowToast('Fiberization & Materials', text);
  };

  const activeSqlScript = sqlTab === 'purge' ? FIBERIZATION_PURGE_SQL : FIBERIZATION_SUPABASE_SQL;

  const handleCopySql = async () => {
    try {
      await navigator.clipboard.writeText(activeSqlScript);
      setSqlCopied(true);
      showFeedback(
        'success',
        sqlTab === 'purge'
          ? '✅ تم نسخ سكربت تصفير بيانات Fiberization فقط — الصقه في Supabase SQL Editor لتنظيف الجداول والملفات دون المساس بـ FTTS أو Availability.'
          : '✅ تم نسخ سكربت Supabase SQL الكامل إلى الحافظة بنجاح — الصقه وشغّله في Supabase SQL Editor.'
      );
      window.setTimeout(() => setSqlCopied(false), 2500);
    } catch {
      setShowSqlModal(true);
    }
  };

  const handleDownloadSql = () => {
    const blob = new Blob([activeSqlScript], { type: 'text/sql;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = sqlTab === 'purge' ? 'fiberization_purge_only.sql' : 'fiberization_supabase_schema.sql';
    a.click();
    URL.revokeObjectURL(url);
  };

  // ── 1. Projects & Activities State ──
  const [projViewMode, setProjViewMode] = useState<'summary' | 'activities'>('summary');
  const [projSearch, setProjSearch] = useState('');
  const [projTechFilter, setProjTechFilter] = useState<'ALL' | FiberizationTechnology>('ALL');
  const [projSectorFilter, setProjSectorFilter] = useState('');
  const [projCompanyFilter, setProjCompanyFilter] = useState('');
  const [projActivityFilter, setProjActivityFilter] = useState('');
  const [projPage, setProjPage] = useState(1);
  const [selectedDetailProjectCode, setSelectedDetailProjectCode] = useState<string>('');

  const handleOpenProjectDetail = (projectLongCode: string) => {
    setSelectedDetailProjectCode(projectLongCode);
    onChangeSubTab('project-detail');
  };

  const activeDetailProject = useMemo(() => {
    if (selectedDetailProjectCode) {
      const exact = projectSummaries.find((p) => p.projectLongCode === selectedDetailProjectCode);
      if (exact) return exact;
    }
    return projectSummaries[0] || null;
  }, [projectSummaries, selectedDetailProjectCode]);

  const distinctProjSectors = useMemo(
    () => Array.from(new Set(visibleProjectRows.map((r) => r.executionSectors).filter(Boolean))).sort(),
    [visibleProjectRows]
  );
  const distinctProjCompanies = useMemo(
    () => Array.from(new Set(visibleProjectRows.map((r) => r.company).filter(Boolean))).sort(),
    [visibleProjectRows]
  );
  const distinctProjActivities = useMemo(
    () => Array.from(new Set(visibleProjectRows.map((r) => r.activity).filter(Boolean))).sort(),
    [visibleProjectRows]
  );

  // Map projectLongCode -> searchable write-off codes & material names (from active quota report & issuances)
  const searchableMaterialsByProject = useMemo(() => {
    const map = new Map<string, string>();
    for (const q of quotaReport) {
      const prev = map.get(q.projectLongCode) || '';
      map.set(q.projectLongCode, `${prev} ${q.writeOffCode} ${q.normalizedWriteOffCode} ${q.itemName}`);
    }
    for (const rec of visibleIssuances) {
      const prev = map.get(rec.projectLongCode) || '';
      map.set(rec.projectLongCode, `${prev} ${rec.writeOffCode} ${rec.normalizedWriteOffCode} ${rec.itemName}`);
    }
    return map;
  }, [quotaReport, visibleIssuances]);

  const filteredSummaries = useMemo(() => {
    const q = projSearch.trim().toLowerCase();
    return projectSummaries.filter((p) => {
      if (projTechFilter !== 'ALL' && p.technology !== projTechFilter) return false;
      if (projSectorFilter && p.executionSectors !== projSectorFilter) return false;
      const cos = p.companies && p.companies.length > 0 ? p.companies : [p.company];
      if (projCompanyFilter && !cos.includes(projCompanyFilter)) return false;
      if (q) {
        const matHay = searchableMaterialsByProject.get(p.projectLongCode) || '';
        const hay = `${p.projectLongCode} ${p.projectCodes.join(' ')} ${p.projectName} ${p.exchange} ${cos.join(' ')} ${p.executionSectors} ${matHay}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [projectSummaries, projSearch, projTechFilter, projSectorFilter, projCompanyFilter, searchableMaterialsByProject]);

  const filteredActivities = useMemo(() => {
    const q = projSearch.trim().toLowerCase();
    return visibleProjectRows.filter((r) => {
      if (projTechFilter !== 'ALL' && r.technology !== projTechFilter) return false;
      if (projSectorFilter && r.executionSectors !== projSectorFilter) return false;
      if (projCompanyFilter && r.company !== projCompanyFilter) return false;
      if (projActivityFilter && r.activity !== projActivityFilter) return false;
      if (q) {
        const hay = `${r.projectCode} ${r.projectLongCode} ${r.projectName} ${r.exchange} ${r.company} ${r.activity}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [visibleProjectRows, projSearch, projTechFilter, projSectorFilter, projCompanyFilter, projActivityFilter]);

  const activeProjectListCount = projViewMode === 'summary' ? filteredSummaries.length : filteredActivities.length;
  const projTotalPages = Math.max(1, Math.ceil(activeProjectListCount / PAGE_SIZE));
  const safeProjPage = Math.min(projPage, projTotalPages);

  // ── 2. Materials Catalog State ──
  const [matSearch, setMatSearch] = useState('');
  const [matUnitFilter, setMatUnitFilter] = useState('');
  const [matPage, setMatPage] = useState(1);

  const distinctUnits = useMemo(
    () => Array.from(new Set(materials.map((m) => m.unit).filter(Boolean))).sort(),
    [materials]
  );

  const rateLookupCodes = useMemo(
    () => new Set(rates.map((r) => normalizeWriteOffCode(r.writeOffCode))),
    [rates]
  );

  const filteredMaterials = useMemo(() => {
    const q = matSearch.trim().toLowerCase();
    const normQ = normalizeWriteOffCode(matSearch).toLowerCase();
    return materials.filter((m) => {
      if (matUnitFilter && m.unit !== matUnitFilter) return false;
      if (q) {
        const hay = `${m.writeOffCode} ${m.itemName} ${m.itemNameAlt || ''} ${m.unit}`.toLowerCase();
        if (!hay.includes(q) && !m.normalizedWriteOffCode.toLowerCase().includes(normQ)) return false;
      }
      return true;
    });
  }, [materials, matSearch, matUnitFilter]);

  const matTotalPages = Math.max(1, Math.ceil(filteredMaterials.length / PAGE_SIZE));
  const safeMatPage = Math.min(matPage, matTotalPages);

  // ── 3. Editable Consumption Rates State ──
  const [rateSearch, setRateSearch] = useState('');
  const [editingRateId, setEditingRateId] = useState<string | null>(null);
  const [editRateDraft, setEditRateDraft] = useState<ConsumptionRateItem | null>(null);
  const [newRateForm, setNewRateForm] = useState<{
    writeOffCode: string;
    itemName: string;
    unit: string;
    technology: FiberizationTechnology | 'ALL';
    ratePerMsan: string;
    ratePerPassiveNode: string;
    notes: string;
  }>({
    writeOffCode: '',
    itemName: '',
    unit: '( وحدة )',
    technology: 'ALL',
    ratePerMsan: '0',
    ratePerPassiveNode: '0',
    notes: '',
  });

  const filteredRates = useMemo(() => {
    const q = rateSearch.trim().toLowerCase();
    if (!q) return rates;
    return rates.filter((r) =>
      `${r.writeOffCode} ${r.itemName} ${r.technology} ${r.notes || ''}`.toLowerCase().includes(q)
    );
  }, [rates, rateSearch]);

  // ── 4. Quota & Issuance State ──
  const [quotaViewMode, setQuotaViewMode] = useState<'cascading' | 'all_ledger'>('cascading');
  const [selectedProjectLongCode, setSelectedProjectLongCode] = useState('');
  const [selectedWriteOffCode, setSelectedWriteOffCode] = useState('');
  const [issueQtyInput, setIssueQtyInput] = useState('');
  const [issueDateInput, setIssueDateInput] = useState(() => new Date().toISOString().slice(0, 10));
  const [issueNotesInput, setIssueNotesInput] = useState('');
  const [blockExcessQuota, setBlockExcessQuota] = useState(true);
  const [quotaSearch, setQuotaSearch] = useState('');
  const [quotaStatusFilter, setQuotaStatusFilter] = useState<'all' | 'exceeded' | 'near_limit' | 'within_quota'>('all');

  const selectedProjectObj = useMemo(
    () => projectSummaries.find((p) => p.projectLongCode === selectedProjectLongCode) || null,
    [projectSummaries, selectedProjectLongCode]
  );

  // Merge catalog + rates for material dropdown in Issuance form
  const selectableMaterialsForIssuance = useMemo(() => {
    const map = new Map<string, { writeOffCode: string; itemName: string; unit: string; hasRate: boolean }>();
    for (const r of rates) {
      const code = normalizeWriteOffCode(r.writeOffCode);
      if (!code) continue;
      map.set(code, {
        writeOffCode: r.writeOffCode,
        itemName: r.itemName,
        unit: r.unit,
        hasRate: true,
      });
    }
    for (const m of materials) {
      const code = normalizeWriteOffCode(m.writeOffCode);
      if (!code || map.has(code)) continue;
      map.set(code, {
        writeOffCode: m.writeOffCode,
        itemName: m.itemName,
        unit: m.unit,
        hasRate: false,
      });
    }
    return Array.from(map.values());
  }, [rates, materials]);

  const liveQuotaCheck = useMemo(() => {
    if (!selectedProjectObj || !selectedWriteOffCode) return null;
    const qty = Number(issueQtyInput) || 0;
    return evaluateIssuanceAgainstQuota({
      project: selectedProjectObj,
      writeOffCode: selectedWriteOffCode,
      rates,
      existingIssuances: visibleIssuances,
      projectLongCode: selectedProjectObj.projectLongCode,
      requestedQty: qty,
    });
  }, [selectedProjectObj, selectedWriteOffCode, issueQtyInput, rates, visibleIssuances]);

  const filteredQuotaReport = useMemo(() => {
    const q = quotaSearch.trim().toLowerCase();
    return quotaReport.filter((row) => {
      if (quotaStatusFilter !== 'all' && row.status !== quotaStatusFilter) return false;
      if (q) {
        const hay = `${row.projectLongCode} ${row.projectName} ${row.writeOffCode} ${row.itemName} ${row.company}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [quotaReport, quotaSearch, quotaStatusFilter]);

  // ── Handlers ──
  const handleSmartWorkbookUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !canMutate) return;
    try {
      const buf = await file.arrayBuffer();
      const smart = parseSmartFiberizationWorkbook(buf);
      const messages: string[] = [];
      const warnings: string[] = [];

      if (smart.projectsResult) {
        let rowsToImport = smart.projectsResult.rows;
        let blockedOutOfScope = 0;
        if (!hasAllSectorsAccess) {
          rowsToImport = rowsToImport.filter((r) => isRecordInAllowedSectors(allowedSectorsList, r));
          blockedOutOfScope = smart.projectsResult.rows.length - rowsToImport.length;
        }
        if (rowsToImport.length === 0) {
          warnings.push('جميع صفوف المشروعات في الملف خارج النطاق الجغرافي المسموح لحسابك.');
        } else {
          const effectiveMode = hasAllSectorsAccess ? importMode : 'merge';
          const res = await importProjects(rowsToImport, effectiveMode);
          messages.push(
            `المشروعات (${smart.projectsResult.sheetName}، صف العناوين #${smart.projectsResult.headerRowNumber}): استيراد ${rowsToImport.length.toLocaleString()} صف` +
              (smart.projectsResult.skippedRows > 0 ? ` (تخطي ${smart.projectsResult.skippedRows})` : '') +
              (blockedOutOfScope > 0 ? ` (تم تجاهل ${blockedOutOfScope} صف خارج نطاق قطاعك)` : '')
          );
          if (res.warning) warnings.push(res.warning);
          setProjPage(1);
        }
      }

      if (smart.materialsResult) {
        if (!hasAllSectorsAccess) {
          warnings.push('تعديل دليل المهمات العام متاح لحسابات الإدارة والقطاعات الشاملة فقط.');
        } else {
          const res = await importMaterials(smart.materialsResult.items, importMode);
          messages.push(
            `المهمات (${smart.materialsResult.sheetName}، صف العناوين #${smart.materialsResult.headerRowNumber}): استيراد ${smart.materialsResult.items.length.toLocaleString()} صنف` +
              (smart.materialsResult.skippedRows > 0 ? ` (تخطي ${smart.materialsResult.skippedRows})` : '')
          );
          if (res.warning) warnings.push(res.warning);
          setMatPage(1);
        }
      }

      if (smart.ratesResult) {
        if (!hasAllSectorsAccess) {
          warnings.push('تعديل معدلات الاستهلاك العامة متاح لحسابات الإدارة والقطاعات الشاملة فقط.');
        } else {
          const res = await importRates(smart.ratesResult.rates, importMode);
          messages.push(`معدلات الاستهلاك (${smart.ratesResult.sheetName}): ${smart.ratesResult.rates.length} معدل`);
          if (res.warning) warnings.push(res.warning);
        }
      }

      if (smart.allocationResult) {
        if (!hasAllSectorsAccess) {
          warnings.push('استيراد شيت التخصيص متاح لحسابات الإدارة والقطاعات الشاملة فقط.');
        } else {
          const res = await importAllocations(smart.allocationResult.records, importMode);
          messages.push(
            `شيت التخصيص (${smart.allocationResult.sheetName}): ${smart.allocationResult.records.length.toLocaleString()} سجل`
          );
          if (smart.allocationResult.diagnosticMessage) {
            warnings.push(smart.allocationResult.diagnosticMessage);
          }
          if (res.warning) warnings.push(res.warning);
        }
      }

      if (smart.stockResult) {
        if (!hasAllSectorsAccess) {
          warnings.push('استيراد رصيد الشركة متاح لحسابات الإدارة والقطاعات الشاملة فقط.');
        } else {
          const res = await importCompanyStock(smart.stockResult.records, importMode);
          messages.push(
            `رصيد الشركة (${smart.stockResult.sheetName}): ${smart.stockResult.records.length.toLocaleString()} سجل`
          );
          if (res.warning) warnings.push(res.warning);
        }
      }

      if (smart.issuancesResult) {
        if (!hasAllSectorsAccess) {
          warnings.push('استيراد بيان المنصرف متاح لحسابات الإدارة والقطاعات الشاملة فقط.');
        } else {
          const res = await importIssuances(smart.issuancesResult.issuances, importMode);
          messages.push(
            `بيان المهمات المنصرفة (${smart.issuancesResult.sheetName}): ${smart.issuancesResult.issuances.length.toLocaleString()} حركة`
          );
          if (res.warning) warnings.push(res.warning);
        }
      }

      if (warnings.length > 0 && messages.length === 0) {
        showFeedback('warning', warnings.join(' | '));
      } else if (warnings.length > 0) {
        showFeedback('warning', `${messages.join(' | ')} — ${warnings[0]}`);
      } else {
        showFeedback('success', `✅ ${messages.join(' | ')} — تم الاستيراد والحفظ بنجاح.`);
      }
    } catch (err: any) {
      showFeedback('error', err?.message || 'فشل قراءة ملف الإكسيل.');
    }
  };

  const handleProjectsExcelUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !canMutate) return;
    try {
      const buf = await file.arrayBuffer();
      const parsed = parseFiberizationProjectsExcel(buf);
      if (parsed.rows.length === 0) {
        showFeedback('error', 'لم يتم العثور على صفوف صالحة في ملف Fiberization.');
        return;
      }
      let rowsToImport = parsed.rows;
      let blockedOutOfScope = 0;
      if (!hasAllSectorsAccess) {
        rowsToImport = parsed.rows.filter((r) => isRecordInAllowedSectors(allowedSectorsList, r));
        blockedOutOfScope = parsed.rows.length - rowsToImport.length;
        if (rowsToImport.length === 0) {
          showFeedback('error', `⛔ جميع الصفوف في الملف (${parsed.rows.length}) تقع خارج نطاقك الجغرافي (${allowedSectorsList.join('، ')}).`);
          return;
        }
      }
      const effectiveMode = hasAllSectorsAccess ? importMode : 'merge';
      const res = await importProjects(rowsToImport, effectiveMode);
      const skipInfo = parsed.skippedRows > 0 ? `، تم تخطي ${parsed.skippedRows} صف فارغ/بدون كود` : '';
      const scopeInfo = blockedOutOfScope > 0 ? `، تم استبعاد ${blockedOutOfScope} صف خارج قطاعك` : '';
      const headerInfo = `(شيت "${parsed.sheetName}"، صف العناوين #${parsed.headerRowNumber})`;
      if (res.warning) {
        showFeedback(
          'warning',
          `تم استيراد ${rowsToImport.length.toLocaleString()} صف نشاط ${headerInfo}${skipInfo}${scopeInfo}: ${res.warning}`
        );
      } else {
        showFeedback(
          'success',
          `✅ تم استيراد ${rowsToImport.length.toLocaleString()} صف نشاط ${headerInfo}${skipInfo}${scopeInfo} وحفظها بنجاح.`
        );
      }
      setProjPage(1);
    } catch (err: any) {
      showFeedback('error', err?.message || 'فشل قراءة ملف Fiberization.');
    }
  };

  const handleMaterialsExcelUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !canMutateGlobal) return;
    try {
      const buf = await file.arrayBuffer();
      const parsed = parseMaterialsCatalogExcel(buf);
      const res = await importMaterials(parsed.items, importMode);
      const skipInfo = parsed.skippedRows > 0 ? `، تخطي ${parsed.skippedRows} صف` : '';
      const dupInfo = parsed.duplicatesMerged > 0 ? `، دمج ${parsed.duplicatesMerged} مكرر` : '';
      const headerInfo = `(شيت "${parsed.sheetName}"، صف العناوين #${parsed.headerRowNumber})`;
      if (res.warning) {
        showFeedback(
          'warning',
          `تم استيراد ${parsed.items.length.toLocaleString()} صنف مهمة ${headerInfo}${skipInfo}${dupInfo}: ${res.warning}`
        );
      } else {
        showFeedback(
          'success',
          `✅ تم استيراد ${parsed.items.length.toLocaleString()} صنف مهمة ${headerInfo}${skipInfo}${dupInfo} وحفظها بنجاح.`
        );
      }
      setMatPage(1);
    } catch (err: any) {
      showFeedback('error', err?.message || 'فشل قراءة ملف المهمات وأرقام الشطب.');
    }
  };

  const handleRatesExcelUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !canMutateGlobal) return;
    try {
      const buf = await file.arrayBuffer();
      const parsed = parseConsumptionRatesExcel(buf);
      const res = await importRates(parsed.rates, importMode);
      if (res.warning) {
        showFeedback(
          'warning',
          `تم استيراد ${parsed.rates.length} معدل استهلاك: ${res.warning}`
        );
      } else {
        showFeedback('success', `✅ تم استيراد ${parsed.rates.length} معدل استهلاك وحفظها بنجاح.`);
      }
    } catch (err: any) {
      showFeedback('error', err?.message || 'فشل قراءة ملف معدلات الاستهلاك.');
    }
  };

  const handleAddNewRate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canMutateGlobal) return;
    const code = cleanWriteOffCodeDisplay(newRateForm.writeOffCode);
    if (!code) {
      showFeedback('error', 'يرجى إدخال رقم الشطب.');
      return;
    }
    const matchedMat = materials.find(
      (m) => normalizeWriteOffCode(m.writeOffCode) === normalizeWriteOffCode(code)
    );
    const rateItem: ConsumptionRateItem = {
      id: generateRecordId('rate'),
      writeOffCode: code,
      normalizedWriteOffCode: normalizeWriteOffCode(code),
      itemName: newRateForm.itemName.trim() || matchedMat?.itemName || code,
      unit: newRateForm.unit.trim() || matchedMat?.unit || '( وحدة )',
      technology: newRateForm.technology,
      ratePerMsan: Math.max(0, Number(newRateForm.ratePerMsan) || 0),
      ratePerPassiveNode: Math.max(0, Number(newRateForm.ratePerPassiveNode) || 0),
      notes: newRateForm.notes.trim() || undefined,
    };
    await saveRate(rateItem);
    setNewRateForm({
      writeOffCode: '',
      itemName: '',
      unit: '( وحدة )',
      technology: 'ALL',
      ratePerMsan: '0',
      ratePerPassiveNode: '0',
      notes: '',
    });
    showFeedback('success', `تم إضافة معدل الاستهلاك للصنف (${rateItem.writeOffCode}).`);
  };

  const handleSaveEditedRate = async () => {
    if (!canMutateGlobal || !editRateDraft) return;
    await saveRate(editRateDraft);
    setEditingRateId(null);
    setEditRateDraft(null);
    showFeedback('success', `تم تحديث معدل الاستهلاك للصنف (${editRateDraft.writeOffCode}).`);
  };

  const handleSubmitIssuance = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canMutate) return;
    if (!selectedProjectObj) {
      showFeedback('error', 'يرجى اختيار المشروع أولاً.');
      return;
    }
    const perm = checkMutationPermission('add', {
      executionSectors: selectedProjectObj.executionSectors,
      regionalSectors: selectedProjectObj.regionalSectors,
      executionGMs: selectedProjectObj.executionGMs,
      regionalGMs: selectedProjectObj.regionalGMs,
      regionalDirectors: selectedProjectObj.regionalDirectors,
    });
    if (!perm.allowed) {
      showFeedback('error', `⛔ ${perm.reason}`);
      return;
    }
    if (!selectedWriteOffCode) {
      showFeedback('error', 'يرجى اختيار الصنف / رقم الشطب.');
      return;
    }
    const qty = Number(issueQtyInput);
    if (!Number.isFinite(qty) || qty <= 0) {
      showFeedback('error', 'يرجى إدخال كمية صرف أكبر من صفر.');
      return;
    }

    const check = evaluateIssuanceAgainstQuota({
      project: selectedProjectObj,
      writeOffCode: selectedWriteOffCode,
      rates,
      existingIssuances: visibleIssuances,
      projectLongCode: selectedProjectObj.projectLongCode,
      requestedQty: qty,
    });

    if (check.wouldExceed && blockExcessQuota) {
      showFeedback(
        'error',
        `تم حظر الصرف: الكمية المطلوبة (${qty}) تتجاوز الحصة المسموح بها بمقدار ${check.excessQty}. المتبقي المسموح: ${Math.max(0, check.remainingBefore)}.`
      );
      return;
    }

    const matMeta = selectableMaterialsForIssuance.find(
      (m) => normalizeWriteOffCode(m.writeOffCode) === normalizeWriteOffCode(selectedWriteOffCode)
    );

    const record: MaterialIssuanceRecord = {
      id: generateRecordId('iss'),
      projectLongCode: selectedProjectObj.projectLongCode,
      projectCode: selectedProjectObj.primaryProjectCode,
      projectName: selectedProjectObj.projectName,
      company: selectedProjectObj.company,
      executionSectors: selectedProjectObj.executionSectors,
      writeOffCode: matMeta?.writeOffCode || selectedWriteOffCode,
      normalizedWriteOffCode: normalizeWriteOffCode(selectedWriteOffCode),
      itemName: matMeta?.itemName || selectedWriteOffCode,
      unit: matMeta?.unit || '( وحدة )',
      issuedQty: qty,
      issueDate: issueDateInput || new Date().toISOString().slice(0, 10),
      notes: issueNotesInput.trim() || undefined,
    };

    await addIssuance(record);
    setIssueQtyInput('');
    setIssueNotesInput('');
    showFeedback(
      check.wouldExceed ? 'warning' : 'success',
      check.wouldExceed
        ? `تم تسجيل الصرف (${qty}) مع تحذير تجاوز الحصة المسموحة بمقدار ${check.excessQty}.`
        : `تم تسجيل صرف (${qty} ${record.unit}) بنجاح لمشروع ${record.projectLongCode}.`
    );
  };

  const handleFillRateFromMaterial = (writeOffCode: string, itemName: string, unit: string) => {
    setNewRateForm((prev) => ({
      ...prev,
      writeOffCode,
      itemName,
      unit,
    }));
    onChangeSubTab('rates');
  };

  return (
    <div className="space-y-5">
      {/* Hidden File Inputs */}
      <input
        ref={smartFileInputRef}
        type="file"
        accept=".xlsx,.xls,.csv"
        className="hidden"
        onChange={handleSmartWorkbookUpload}
      />
      <input
        ref={projectFileInputRef}
        type="file"
        accept=".xlsx,.xls,.csv"
        className="hidden"
        onChange={handleProjectsExcelUpload}
      />
      <input
        ref={materialFileInputRef}
        type="file"
        accept=".xlsx,.xls,.csv"
        className="hidden"
        onChange={handleMaterialsExcelUpload}
      />
      <input
        ref={rateFileInputRef}
        type="file"
        accept=".xlsx,.xls,.csv"
        className="hidden"
        onChange={handleRatesExcelUpload}
      />

      {/* 1. Module Header & Permissions / Cloud Sync Banner */}
      <div className="pbi-card p-4 bg-white/95 border border-slate-200/90 rounded-2xl shadow-xs">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-base sm:text-lg font-black text-slate-800 tracking-tight">
                Fiberization & Materials Management
              </h2>
              <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-violet-100 text-violet-800 border border-violet-200">
                Fiberization2 • Write-Off Codes • Consumption Quotas
              </span>
              {!canMutate ? (
                <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200">
                  <Lock className="w-3 h-3" />
                  Viewer (Read-Only)
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                  <CheckCircle2 className="w-3 h-3" />
                  {isAdmin ? 'Admin Full Access' : 'Editor Access'}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 mt-1" dir="rtl">
              متابعة مشروعات الفيبرزيشن والأنشطة، دليل المهمات بأرقام الشطب، معدلات استهلاك الكبائن القابلة للتعديل، ومراقبة حصص الصرف لكل مشروع.
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {canMutate && (
              <button
                type="button"
                onClick={() => smartFileInputRef.current?.click()}
                className="px-3.5 py-1.5 rounded-lg text-xs font-extrabold bg-gradient-to-r from-violet-700 to-indigo-700 hover:from-violet-800 hover:to-indigo-800 text-white flex items-center gap-1.5 shadow-sm cursor-pointer"
                title="Upload any Excel file (Fiberization2, بيان المهمات, or multi-sheet workbook)"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Smart Upload Excel</span>
              </button>
            )}
            <span
              className={`inline-flex items-center gap-1.5 text-[11px] font-bold px-2.5 py-1 rounded-lg border ${
                cloudSynced
                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                  : 'bg-indigo-50 text-indigo-700 border-indigo-200'
              }`}
            >
              <Database className="w-3.5 h-3.5" />
              {cloudSynced
                ? 'Supabase Cloud Synced'
                : dataSourceLabel === 'clean'
                  ? 'IndexedDB Ready'
                  : 'Local IndexedDB Saved'}
            </span>
            {!hasAllSectorsAccess && (
              <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-1 rounded-lg bg-blue-50 text-blue-700 border border-blue-200">
                Sector Scope: {visibleProjectRows.length}/{projects.length}
              </span>
            )}
            {canMutateGlobal && (
              <button
                type="button"
                onClick={() => setShowSqlModal(true)}
                className="px-3 py-1.5 rounded-lg text-xs font-bold bg-slate-800 hover:bg-slate-900 text-white flex items-center gap-1.5 cursor-pointer"
                title="View & copy Supabase SQL setup script"
              >
                <Code2 className="w-3.5 h-3.5" />
                <span>SQL Schema</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => void refresh()}
              disabled={isLoading}
              className="px-3 py-1.5 rounded-lg text-xs font-bold bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
              <span>تحديث</span>
            </button>
          </div>
        </div>

        {cloudError && (
          <div className="mt-3 p-3 rounded-xl bg-amber-50 border border-amber-300 text-amber-900 text-xs flex items-center justify-between gap-3" dir="rtl">
            <div className="flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <div>
                <strong>ملاحظة المزامنة:</strong> {cloudError}
              </div>
            </div>
          </div>
        )}

        {/* Complete Idempotent Supabase SQL Setup Modal */}
        {showSqlModal && (
          <div
            className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4"
            onClick={() => setShowSqlModal(false)}
          >
            <div
              className="bg-white rounded-2xl border border-slate-200 shadow-2xl max-w-4xl w-full max-h-[88vh] flex flex-col overflow-hidden"
              onClick={(e) => e.stopPropagation()}
              dir="rtl"
            >
              <div className="p-4 border-b border-slate-200 bg-slate-900 text-white flex items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm sm:text-base font-black flex items-center gap-2">
                    <Database className="w-4 h-4 text-emerald-400" />
                    <span>سكربت إنشاء جداول Fiberization & Materials في Supabase (Idempotent SQL)</span>
                  </h3>
                  <p className="text-[11px] text-slate-300 mt-0.5">
                    انسخ السكربت التالي وشغّله مرة واحدة داخل Supabase SQL Editor للمشروع <span className="font-mono text-emerald-300">srqkxzgaijcagseesvej</span>. آمن للإعادة ولا يمس FTTS Plan أو Availability.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowSqlModal(false)}
                  className="p-1.5 rounded-lg hover:bg-white/10 text-slate-300 hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  <span className="font-bold text-slate-600">الجداول المشمولة (6):</span>
                  {[
                    'fiberization_projects',
                    'materials_catalog',
                    'material_consumption_rates',
                    'project_material_issuances',
                    'company_stock_snapshots',
                    'project_material_allocations',
                  ].map((t) => {
                    const isMissing = missingCloudTables.includes(t);
                    return (
                      <span
                        key={t}
                        className={`px-2 py-0.5 rounded-md font-mono font-bold border ${
                          isMissing
                            ? 'bg-amber-100 text-amber-900 border-amber-300'
                            : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                        }`}
                      >
                        {t}
                      </span>
                    );
                  })}
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  <div className="inline-flex rounded-xl bg-slate-200 p-0.5 border border-slate-300">
                    <button
                      type="button"
                      onClick={() => {
                        setSqlTab('schema');
                        setSqlCopied(false);
                      }}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${
                        sqlTab === 'schema' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600'
                      }`}
                    >
                      إنشاء الجداول (Schema)
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSqlTab('purge');
                        setSqlCopied(false);
                      }}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${
                        sqlTab === 'purge' ? 'bg-rose-600 text-white shadow-2xs' : 'text-slate-600'
                      }`}
                    >
                      تصفير Fiberization فقط
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={handleDownloadSql}
                    className="px-3 py-1.5 rounded-xl text-xs font-bold bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>تحميل .sql</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCopySql()}
                    className="px-3.5 py-1.5 rounded-xl text-xs font-extrabold bg-emerald-600 hover:bg-emerald-700 text-white inline-flex items-center gap-1.5 cursor-pointer shadow-xs"
                  >
                    {sqlCopied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{sqlCopied ? 'تم نسخ SQL ✓' : 'نسخ السكربت بالكامل'}</span>
                  </button>
                </div>
              </div>

              <div className="p-4 overflow-y-auto bg-slate-950 text-emerald-100 flex-1" dir="ltr">
                <pre className="text-[11px] leading-relaxed font-mono whitespace-pre-wrap select-all">
                  {activeSqlScript}
                </pre>
              </div>

              <div className="px-4 py-3 bg-white border-t border-slate-200 flex items-center justify-between gap-2 text-xs">
                <span className="text-slate-500">
                  بعد تشغيل السكربت في Supabase SQL Editor، اضغط "تحقق وتحديث الاتصال" للتأكيد.
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      void refresh();
                      setShowSqlModal(false);
                    }}
                    className="px-3.5 py-1.5 rounded-xl font-extrabold bg-violet-700 hover:bg-violet-800 text-white inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>تحقق وتحديث الاتصال</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {statusAlert && (
          <div
            className={`mt-3 p-2.5 rounded-xl border text-xs font-semibold flex items-center justify-between gap-2 ${
              statusAlert.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : statusAlert.type === 'warning'
                  ? 'bg-amber-50 border-amber-200 text-amber-800'
                  : 'bg-rose-50 border-rose-200 text-rose-800'
            }`}
            dir="rtl"
          >
            <span>{statusAlert.text}</span>
            <button
              type="button"
              onClick={() => setStatusAlert(null)}
              className="p-0.5 rounded hover:bg-black/5 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* 2. Executive KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="pbi-card p-3.5 bg-white border border-slate-200/90 rounded-xl shadow-xs">
          <span className="text-[11px] font-bold text-slate-400 block">Projects / Activities</span>
          <div className="flex items-baseline justify-between mt-1">
            <span className="text-2xl font-black font-mono text-slate-800">
              {kpis.uniqueProjects.toLocaleString()}
            </span>
            <span className="text-[11px] font-bold text-violet-700 bg-violet-50 px-2 py-0.5 rounded-md border border-violet-200">
              {kpis.activityRows.toLocaleString()} Activity Rows
            </span>
          </div>
        </div>

        <div className="pbi-card p-3.5 bg-white border border-slate-200/90 rounded-xl shadow-xs">
          <span className="text-[11px] font-bold text-slate-400 block">MSAN & Passive Nodes</span>
          <div className="flex items-baseline justify-between mt-1 gap-2">
            <div>
              <span className="text-lg font-black font-mono text-indigo-700">
                {kpis.totalMsan.toLocaleString()}
              </span>
              <span className="text-[10px] text-slate-400 ml-1">MSAN ({kpis.achievedMsan} Ach.)</span>
            </div>
            <div className="text-right">
              <span className="text-lg font-black font-mono text-emerald-700">
                {kpis.totalPassive.toLocaleString()}
              </span>
              <span className="text-[10px] text-slate-400 ml-1">Passive ({kpis.achievedPassive})</span>
            </div>
          </div>
        </div>

        <div className="pbi-card p-3.5 bg-white border border-slate-200/90 rounded-xl shadow-xs">
          <span className="text-[11px] font-bold text-slate-400 block">Materials & Rates</span>
          <div className="flex items-baseline justify-between mt-1">
            <span className="text-2xl font-black font-mono text-slate-800">
              {kpis.materialsCount.toLocaleString()}
            </span>
            <span className="text-[11px] font-bold text-blue-700 bg-blue-50 px-2 py-0.5 rounded-md border border-blue-200">
              {kpis.ratesCount} Active Rates
            </span>
          </div>
        </div>

        <div className="pbi-card p-3.5 bg-white border border-slate-200/90 rounded-xl shadow-xs">
          <span className="text-[11px] font-bold text-slate-400 block">Quota Guardrail Alerts</span>
          <div className="flex items-baseline justify-between mt-1">
            <span
              className={`text-2xl font-black font-mono ${
                kpis.exceededCount > 0 ? 'text-rose-600' : 'text-emerald-600'
              }`}
            >
              {kpis.exceededCount}
            </span>
            <span className="text-[11px] font-bold text-amber-700 bg-amber-50 px-2 py-0.5 rounded-md border border-amber-200">
              {kpis.nearLimitCount} Near Limit
            </span>
          </div>
        </div>
      </div>

      {/* 3. Sub-Tab Navigation Bar */}
      <div className="flex flex-wrap items-center gap-2 bg-white p-2 rounded-2xl border border-slate-200 shadow-xs">
        {(
          [
            { id: 'reconciliation', label: '1. Reconciliation & Rollups (+ / -)', icon: GitCompareArrows, count: kpis.uniqueProjects },
            { id: 'sources', label: '2. 4 Data Sources & Purge', icon: HardDriveUpload, count: companyStock.length + allocations.length + issuances.length + projects.length },
            { id: 'quota', label: '3. Company & Project Audit', icon: ShieldAlert, count: quotaReport.length },
            { id: 'projects', label: '4. Projects & Activities', icon: Layers, count: kpis.uniqueProjects },
            { id: 'project-detail', label: '5. Project Companies & Quota', icon: Building2, count: activeDetailProject ? (activeDetailProject.companies?.length || 1) : 0 },
            { id: 'materials', label: '6. Materials & Write-Off Codes', icon: Package, count: kpis.materialsCount },
            { id: 'rates', label: '7. Consumption Rates', icon: Sliders, count: kpis.ratesCount },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = activeSubTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => onChangeSubTab(tab.id)}
              className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-extrabold transition-all cursor-pointer ${
                active
                  ? 'bg-gradient-to-r from-violet-700 to-indigo-800 text-white shadow-sm'
                  : 'bg-slate-50 hover:bg-slate-100 text-slate-700 border border-slate-200/80'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{tab.label}</span>
              <span
                className={`font-mono text-[10px] px-1.5 py-0.5 rounded-full ${
                  active ? 'bg-white/20 text-white' : 'bg-slate-200 text-slate-700'
                }`}
              >
                {tab.count.toLocaleString()}
              </span>
            </button>
          );
        })}
      </div>

      {/* ════════════════════════════════════════════════════════════════════ */}
      {/* SUB-TAB A: RECONCILIATION ENGINE & MULTI-LEVEL ROLLUPS (+ / -)      */}
      {/* ════════════════════════════════════════════════════════════════════ */}
      {activeSubTab === 'reconciliation' && (
        <FiberizationReconciliationView
          visibleProjectRows={visibleProjectRows}
          stockRecords={companyStock}
          allocations={hasAllSectorsAccess ? allocations : allocations.filter((a) => !a.executionSectors || isRecordInAllowedSectors(allowedSectorsList, a))}
          rates={rates}
          issuances={visibleIssuances}
          materials={materials}
          hasAllSectorsAccess={hasAllSectorsAccess}
          allowedSectorsList={allowedSectorsList}
        />
      )}

      {/* ════════════════════════════════════════════════════════════════════ */}
      {/* SUB-TAB B: 4 CORE DATA SOURCES, EXCEL IMPORTS & CLEAN PURGE         */}
      {/* ════════════════════════════════════════════════════════════════════ */}
      {activeSubTab === 'sources' && (
        <FiberizationDataSourcesView
          projects={visibleProjectRows}
          stockRecords={companyStock}
          allocations={hasAllSectorsAccess ? allocations : allocations.filter((a) => !a.executionSectors || isRecordInAllowedSectors(allowedSectorsList, a))}
          issuances={visibleIssuances}
          materials={materials}
          rates={rates}
          canMutateGlobal={canMutateGlobal}
          canDelete={canDelete}
          onImportProjects={importProjects}
          onImportStock={importCompanyStock}
          onImportAllocations={importAllocations}
          onImportIssuances={importIssuances}
          onImportMaterials={importMaterials}
          onImportRates={importRates}
          onPurgeAll={purgeAllFiberizationData}
          onShowFeedback={showFeedback}
          onNavigateSubTab={onChangeSubTab}
        />
      )}

      {/* ════════════════════════════════════════════════════════════════════ */}
      {/* SUB-TAB 1: PROJECTS & ACTIVITIES (Fiberization2 Schema)             */}
      {/* ════════════════════════════════════════════════════════════════════ */}
      {activeSubTab === 'projects' && (
        <div className="pbi-card p-4 bg-white border border-slate-200/90 rounded-2xl shadow-xs space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3 border-b border-slate-100">
            <div>
              <h3 className="text-sm font-black text-slate-800">
                Projects & Activities (Fiberization2 Schema)
              </h3>
              <p className="text-[11px] text-slate-500">
                Automatic Excel serial date conversion for PO Date & case-insensitive Technology normalization (Traditional / ODN).
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-xl bg-slate-100 p-0.5 border border-slate-200">
                <button
                  type="button"
                  onClick={() => {
                    setProjViewMode('summary');
                    setProjPage(1);
                  }}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1 cursor-pointer ${
                    projViewMode === 'summary' ? 'bg-white text-violet-700 shadow-2xs' : 'text-slate-600'
                  }`}
                >
                  <LayoutGrid className="w-3.5 h-3.5" />
                  <span>Projects ({filteredSummaries.length})</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setProjViewMode('activities');
                    setProjPage(1);
                  }}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1 cursor-pointer ${
                    projViewMode === 'activities' ? 'bg-white text-violet-700 shadow-2xs' : 'text-slate-600'
                  }`}
                >
                  <Table2 className="w-3.5 h-3.5" />
                  <span>All 21 Columns ({filteredActivities.length})</span>
                </button>
              </div>

              <button
                type="button"
                onClick={() => downloadFiberizationTemplate('projects')}
                className="px-3 py-1.5 rounded-xl text-xs font-bold bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Template</span>
              </button>

              {canMutate && (
                <>
                  {hasAllSectorsAccess && (
                    <select
                      value={importMode}
                      onChange={(e) => setImportMode(e.target.value as 'replace' | 'merge')}
                      className="px-2 py-1.5 rounded-xl text-xs font-bold bg-slate-50 border border-slate-200 text-slate-700"
                      title="Import Mode"
                    >
                      <option value="replace">Replace on Import</option>
                      <option value="merge">Merge on Import</option>
                    </select>
                  )}
                  <button
                    type="button"
                    onClick={() => projectFileInputRef.current?.click()}
                    className="px-3.5 py-1.5 rounded-xl text-xs font-extrabold bg-gradient-to-r from-violet-700 to-indigo-700 hover:from-violet-800 hover:to-indigo-800 text-white flex items-center gap-1.5 shadow-sm cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>Import Fiberization2 Excel</span>
                  </button>
                </>
              )}
            </div>
          </div>

          {/* Filters Row */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
            <div className="relative lg:col-span-2">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={projSearch}
                onChange={(e) => {
                  setProjSearch(e.target.value);
                  setProjPage(1);
                }}
                placeholder="Search Project Name, Code, Company, Exchange, or رقم الشطب..."
                className="w-full pl-9 pr-3 py-2 text-xs rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-violet-500/30"
              />
            </div>

            <select
              value={projTechFilter}
              onChange={(e) => {
                setProjTechFilter(e.target.value as 'ALL' | FiberizationTechnology);
                setProjPage(1);
              }}
              className="px-3 py-2 text-xs font-semibold rounded-xl border border-slate-200 bg-slate-50"
            >
              <option value="ALL">All Technologies (Traditional & ODN)</option>
              <option value="Traditional">Traditional</option>
              <option value="ODN">ODN</option>
            </select>

            <select
              value={projSectorFilter}
              onChange={(e) => {
                setProjSectorFilter(e.target.value);
                setProjPage(1);
              }}
              className="px-3 py-2 text-xs font-semibold rounded-xl border border-slate-200 bg-slate-50"
            >
              <option value="">All Execution Sectors</option>
              {distinctProjSectors.map((sec) => (
                <option key={sec} value={sec}>
                  {sec}
                </option>
              ))}
            </select>

            {projViewMode === 'activities' ? (
              <select
                value={projActivityFilter}
                onChange={(e) => {
                  setProjActivityFilter(e.target.value);
                  setProjPage(1);
                }}
                className="px-3 py-2 text-xs font-semibold rounded-xl border border-slate-200 bg-slate-50"
              >
                <option value="">All Activities (16 Stages)</option>
                {distinctProjActivities.map((act) => (
                  <option key={act} value={act}>
                    {act}
                  </option>
                ))}
              </select>
            ) : (
              <select
                value={projCompanyFilter}
                onChange={(e) => {
                  setProjCompanyFilter(e.target.value);
                  setProjPage(1);
                }}
                className="px-3 py-2 text-xs font-semibold rounded-xl border border-slate-200 bg-slate-50"
              >
                <option value="">All Companies</option>
                {distinctProjCompanies.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            )}
          </div>

          {/* Data Table */}
          {activeProjectListCount === 0 ? (
            <div className="py-12 text-center border border-dashed border-slate-200 rounded-2xl bg-slate-50/60">
              <Layers className="w-10 h-10 text-violet-400 mx-auto mb-2" />
              <p className="text-sm font-extrabold text-slate-700">
                لا توجد مشروعات Fiberization محملة بعد
              </p>
              <p className="text-xs text-slate-500 mt-1">
                {canMutate
                  ? 'اضغط على "Import Fiberization2 Excel" لاستيراد شيت المشروعات والأنشطة.'
                  : 'يرجى التواصل مع مسؤول البيانات لاستيراد ملف Fiberization2.'}
              </p>
            </div>
          ) : projViewMode === 'summary' ? (
            <div className="overflow-x-auto rounded-xl border border-slate-200">
              <table className="w-full text-xs text-left border-collapse">
                <thead className="bg-slate-800 text-white">
                  <tr>
                    <th className="p-2.5 font-bold">Project Long Code</th>
                    <th className="p-2.5 font-bold">Project Name</th>
                    <th className="p-2.5 font-bold">Exchange</th>
                    <th className="p-2.5 font-bold">Execution Sector</th>
                    <th className="p-2.5 font-bold">Company</th>
                    <th className="p-2.5 font-bold">Year</th>
                    <th className="p-2.5 font-bold">Technology</th>
                    <th className="p-2.5 font-bold">PO Date</th>
                    <th className="p-2.5 font-bold text-right">MSAN (Ach)</th>
                    <th className="p-2.5 font-bold text-right">Passive (Ach)</th>
                    <th className="p-2.5 font-bold text-right">Customers / HP</th>
                    <th className="p-2.5 font-bold text-center">Activities</th>
                    <th className="p-2.5 font-bold text-center">Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredSummaries
                    .slice((safeProjPage - 1) * PAGE_SIZE, safeProjPage * PAGE_SIZE)
                    .map((p) => {
                      const companiesLabel =
                        p.companies && p.companies.length > 0 ? p.companies.join(' / ') : p.company;
                      return (
                      <tr
                        key={p.projectLongCode}
                        onClick={() => handleOpenProjectDetail(p.projectLongCode)}
                        className="hover:bg-violet-50/60 transition-colors cursor-pointer"
                      >
                        <td className="p-2.5 font-mono font-bold text-violet-800 whitespace-nowrap">
                          {p.projectLongCode}
                        </td>
                        <td className="p-2.5 font-semibold text-slate-800 max-w-[240px] truncate" title={p.projectName}>
                          {p.projectName}
                        </td>
                        <td className="p-2.5 text-slate-600">{p.exchange}</td>
                        <td className="p-2.5 text-slate-600">{p.executionSectors}</td>
                        <td className="p-2.5 font-semibold text-slate-700" title={companiesLabel}>
                          {companiesLabel}
                        </td>
                        <td className="p-2.5 font-mono text-slate-600">{p.plannedYear}</td>
                        <td className="p-2.5">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                              p.technology === 'ODN'
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : 'bg-blue-50 text-blue-700 border-blue-200'
                            }`}
                          >
                            {p.technology}
                          </span>
                        </td>
                        <td className="p-2.5 font-mono text-slate-600 whitespace-nowrap">{p.poDate || '—'}</td>
                        <td className="p-2.5 text-right font-mono font-bold">
                          {formatQtyClean(p.msan)}{' '}
                          <span className="text-emerald-600 text-[10px]">({formatQtyClean(p.achievedMsan)})</span>
                        </td>
                        <td className="p-2.5 text-right font-mono font-bold">
                          {formatQtyClean(p.passiveNodes)}{' '}
                          <span className="text-emerald-600 text-[10px]">
                            ({formatQtyClean(p.achievedPassiveNodes)})
                          </span>
                        </td>
                        <td className="p-2.5 text-right font-mono text-slate-600">
                          {p.customers.toLocaleString()} / {p.homePassed.toLocaleString()}
                        </td>
                        <td className="p-2.5 text-center">
                          <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 font-mono text-[11px] font-bold">
                            {p.completedActivities}/{p.activityCount}
                          </span>
                        </td>
                        <td className="p-2.5 text-center">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleOpenProjectDetail(p.projectLongCode);
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-violet-50 hover:bg-violet-100 text-violet-800 border border-violet-200 cursor-pointer whitespace-nowrap"
                          >
                            <span>الشركات والحصص</span>
                            <ChevronRight className="w-3 h-3" />
                          </button>
                        </td>
                      </tr>
                    );})}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-slate-200">
              <table className="w-full text-[11px] text-left border-collapse whitespace-nowrap">
                <thead className="bg-slate-800 text-white">
                  <tr>
                    <th className="p-2">Project Code</th>
                    <th className="p-2">Project Long Code</th>
                    <th className="p-2">Regional Directors</th>
                    <th className="p-2">Regional Sectors</th>
                    <th className="p-2">Execution Sectors</th>
                    <th className="p-2">Execution GMs</th>
                    <th className="p-2">Execution Departments</th>
                    <th className="p-2">Regional GMs</th>
                    <th className="p-2">Project Name</th>
                    <th className="p-2">Exchange</th>
                    <th className="p-2">Planned Year</th>
                    <th className="p-2 text-right">MSAN</th>
                    <th className="p-2 text-right">Customers</th>
                    <th className="p-2 text-right">Home Passed</th>
                    <th className="p-2 text-right">Passive Nodes</th>
                    <th className="p-2">Technology</th>
                    <th className="p-2">PO Date</th>
                    <th className="p-2">Company</th>
                    <th className="p-2">Activity</th>
                    <th className="p-2 text-right">Achieved Passive</th>
                    <th className="p-2 text-right">Achieved MSAN</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredActivities
                    .slice((safeProjPage - 1) * PAGE_SIZE, safeProjPage * PAGE_SIZE)
                    .map((r) => (
                      <tr key={r.id} className="hover:bg-slate-50">
                        <td className="p-2 font-mono font-bold text-slate-700">{r.projectCode}</td>
                        <td className="p-2 font-mono font-bold text-violet-800">
                          <button
                            type="button"
                            onClick={() => handleOpenProjectDetail(r.projectLongCode)}
                            className="underline hover:text-violet-950 cursor-pointer"
                            title="Open Project Companies & Quota Breakdown"
                          >
                            {r.projectLongCode}
                          </button>
                        </td>
                        <td className="p-2">{r.regionalDirectors}</td>
                        <td className="p-2">{r.regionalSectors}</td>
                        <td className="p-2">{r.executionSectors}</td>
                        <td className="p-2">{r.executionGMs}</td>
                        <td className="p-2">{r.executionDepartments}</td>
                        <td className="p-2">{r.regionalGMs}</td>
                        <td className="p-2 font-semibold">{r.projectName}</td>
                        <td className="p-2">{r.exchange}</td>
                        <td className="p-2 font-mono">{r.plannedYear}</td>
                        <td className="p-2 text-right font-mono">{r.msan}</td>
                        <td className="p-2 text-right font-mono">{r.customers.toLocaleString()}</td>
                        <td className="p-2 text-right font-mono">{r.homePassed.toLocaleString()}</td>
                        <td className="p-2 text-right font-mono">{r.passiveNodes}</td>
                        <td className="p-2 font-bold">{r.technology}</td>
                        <td className="p-2 font-mono">{r.poDate}</td>
                        <td className="p-2">{r.company}</td>
                        <td className="p-2 font-semibold text-indigo-700">{r.activity}</td>
                        <td className="p-2 text-right font-mono">{r.achievedPassiveNodes}</td>
                        <td className="p-2 text-right font-mono">{r.achievedMsan}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          )}

          {/* Pagination */}
          {activeProjectListCount > PAGE_SIZE && (
            <div className="flex items-center justify-between pt-2 text-xs text-slate-600">
              <span>
                Page {safeProjPage} of {projTotalPages} ({activeProjectListCount.toLocaleString()} rows)
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={safeProjPage <= 1}
                  onClick={() => setProjPage((p) => Math.max(1, p - 1))}
                  className="px-3 py-1 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
                >
                  Prev
                </button>
                <button
                  type="button"
                  disabled={safeProjPage >= projTotalPages}
                  onClick={() => setProjPage((p) => Math.min(projTotalPages, p + 1))}
                  className="px-3 py-1 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ════════════════════════════════════════════════════════════════════ */}
      {/* SUB-TAB 2: PROJECT COMPANIES, ACTIVITIES & MATERIAL QUOTA            */}
      {/* ════════════════════════════════════════════════════════════════════ */}
      {activeSubTab === 'project-detail' && (
        activeDetailProject ? (
          <FiberizationProjectDetailView
            project={activeDetailProject}
            allProjects={projectSummaries}
            rates={rates}
            issuances={visibleIssuances}
            catalog={materials}
            canMutate={canMutate}
            onSelectProject={(code) => setSelectedDetailProjectCode(code)}
            onBackToProjects={() => onChangeSubTab('projects')}
            onNavigateToRates={() => onChangeSubTab('rates')}
            onRecordIssuance={async (rec) => {
              const perm = checkMutationPermission('add', {
                executionSectors: activeDetailProject.executionSectors,
                regionalSectors: activeDetailProject.regionalSectors,
                executionGMs: activeDetailProject.executionGMs,
                regionalGMs: activeDetailProject.regionalGMs,
                regionalDirectors: activeDetailProject.regionalDirectors,
              });
              if (!perm.allowed) {
                throw new Error(perm.reason || 'غير مصرح بالصرف خارج القطاع.');
              }
              const res = await addIssuance(rec);
              showFeedback(
                res.warning ? 'warning' : 'success',
                `تم تسجيل صرف (${rec.issuedQty} ${rec.unit}) لمشروع ${rec.projectLongCode}${res.warning ? ` — ${res.warning}` : ''}`
              );
            }}
          />
        ) : (
          <div className="pbi-card p-10 bg-white border border-dashed border-slate-200 rounded-2xl text-center text-xs text-slate-500">
            لا توجد مشروعات محملة لعرض تفاصيلها.
          </div>
        )
      )}

      {/* ════════════════════════════════════════════════════════════════════ */}
      {/* SUB-TAB 3: MATERIALS & WRITE-OFF CODES ("بيان المهمات بأرقام الشطب")  */}
      {/* ════════════════════════════════════════════════════════════════════ */}
      {activeSubTab === 'materials' && (
        <div className="pbi-card p-4 bg-white border border-slate-200/90 rounded-2xl shadow-xs space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3 border-b border-slate-100">
            <div>
              <h3 className="text-sm font-black text-slate-800">
                Materials & Write-Off Codes (بيان المهمات بأرقام الشطب)
              </h3>
              <p className="text-[11px] text-slate-500">
                Standardized write-off codes (رقم الشطب), item names (اسم الصنف / اسم الصنف4), and units (الوحدة).
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => downloadFiberizationTemplate('materials')}
                className="px-3 py-1.5 rounded-xl text-xs font-bold bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Template</span>
              </button>
              {canMutateGlobal && (
                <button
                  type="button"
                  onClick={() => materialFileInputRef.current?.click()}
                  className="px-3.5 py-1.5 rounded-xl text-xs font-extrabold bg-gradient-to-r from-blue-700 to-indigo-700 hover:from-blue-800 hover:to-indigo-800 text-white flex items-center gap-1.5 shadow-sm cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>Import Materials Excel</span>
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div className="relative sm:col-span-2">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={matSearch}
                onChange={(e) => {
                  setMatSearch(e.target.value);
                  setMatPage(1);
                }}
                placeholder="Search by رقم الشطب (e.g. 008/002/0005) or اسم الصنف..."
                className="w-full pl-9 pr-3 py-2 text-xs rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/30"
              />
            </div>
            <select
              value={matUnitFilter}
              onChange={(e) => {
                setMatUnitFilter(e.target.value);
                setMatPage(1);
              }}
              className="px-3 py-2 text-xs font-semibold rounded-xl border border-slate-200 bg-slate-50"
            >
              <option value="">All Units (كل الوحدات)</option>
              {distinctUnits.map((u) => (
                <option key={u} value={u}>
                  {u}
                </option>
              ))}
            </select>
          </div>

          {filteredMaterials.length === 0 ? (
            <div className="py-12 text-center border border-dashed border-slate-200 rounded-2xl bg-slate-50/60">
              <Package className="w-10 h-10 text-blue-400 mx-auto mb-2" />
              <p className="text-sm font-extrabold text-slate-700">
                دليل المهمات بأرقام الشطب فارغ حالياً
              </p>
              <p className="text-xs text-slate-500 mt-1">
                {canMutate
                  ? 'اضغط على "Import Materials Excel" لرفع شيت بيان المهمات بأرقام الشطب.'
                  : 'يرجى التواصل مع مسؤول البيانات لاستيراد دليل المهمات.'}
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-slate-200">
              <table className="w-full text-xs text-right border-collapse" dir="rtl">
                <thead className="bg-slate-800 text-white">
                  <tr>
                    <th className="p-2.5 w-14 text-center">#</th>
                    <th className="p-2.5">رقم الشطب (Write-Off Code)</th>
                    <th className="p-2.5">اسم الصنف</th>
                    <th className="p-2.5">اسم الصنف4</th>
                    <th className="p-2.5">الوحدة</th>
                    <th className="p-2.5 text-center">معدل الاستهلاك</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredMaterials
                    .slice((safeMatPage - 1) * PAGE_SIZE, safeMatPage * PAGE_SIZE)
                    .map((item, idx) => {
                      const hasRate = rateLookupCodes.has(normalizeWriteOffCode(item.writeOffCode));
                      return (
                        <tr key={item.id} className="hover:bg-blue-50/40">
                          <td className="p-2.5 text-center font-mono text-slate-400">
                            {(safeMatPage - 1) * PAGE_SIZE + idx + 1}
                          </td>
                          <td className="p-2.5 font-mono font-bold text-blue-800" dir="ltr">
                            {item.writeOffCode}
                          </td>
                          <td className="p-2.5 font-semibold text-slate-800">{item.itemName}</td>
                          <td className="p-2.5 text-slate-500">{item.itemNameAlt || item.itemName}</td>
                          <td className="p-2.5 font-semibold text-slate-700">{item.unit}</td>
                          <td className="p-2.5 text-center">
                            {hasRate ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                                <CheckCircle2 className="w-3 h-3" />
                                Configured
                              </span>
                            ) : canMutateGlobal ? (
                              <button
                                type="button"
                                onClick={() =>
                                  handleFillRateFromMaterial(item.writeOffCode, item.itemName, item.unit)
                                }
                                className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-violet-50 hover:bg-violet-100 text-violet-700 border border-violet-200 cursor-pointer"
                              >
                                + Set Rate
                              </button>
                            ) : (
                              <span className="text-[11px] text-slate-400">—</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>
          )}

          {filteredMaterials.length > PAGE_SIZE && (
            <div className="flex items-center justify-between pt-2 text-xs text-slate-600">
              <span>
                Page {safeMatPage} of {matTotalPages} ({filteredMaterials.length.toLocaleString()} items)
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={safeMatPage <= 1}
                  onClick={() => setMatPage((p) => Math.max(1, p - 1))}
                  className="px-3 py-1 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
                >
                  Prev
                </button>
                <button
                  type="button"
                  disabled={safeMatPage >= matTotalPages}
                  onClick={() => setMatPage((p) => Math.min(matTotalPages, p + 1))}
                  className="px-3 py-1 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ════════════════════════════════════════════════════════════════════ */}
      {/* SUB-TAB 3: EDITABLE CABINET CONSUMPTION RATES TABLE                 */}
      {/* ════════════════════════════════════════════════════════════════════ */}
      {activeSubTab === 'rates' && (
        <div className="space-y-4">
          {/* Add New Rate Card (Global Editors/Admins Only) */}
          {canMutateGlobal && (
            <form
              onSubmit={handleAddNewRate}
              className="pbi-card p-4 bg-white border border-slate-200/90 rounded-2xl shadow-xs space-y-3"
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-slate-100">
                <div>
                  <h3 className="text-sm font-black text-slate-800 flex items-center gap-1.5">
                    <Plus className="w-4 h-4 text-violet-700" />
                    Add / Configure Cabinet Consumption Rate
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Allowed Quota Formula: <code className="bg-slate-100 px-1.5 py-0.5 rounded font-mono">(MSAN × Rate/MSAN) + (Passive Nodes × Rate/Passive Node)</code>
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => downloadFiberizationTemplate('rates')}
                    className="px-3 py-1.5 rounded-xl text-xs font-bold bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 flex items-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Template</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => rateFileInputRef.current?.click()}
                    className="px-3 py-1.5 rounded-xl text-xs font-bold bg-violet-700 hover:bg-violet-800 text-white flex items-center gap-1.5 cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>Import Rates Excel</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-2.5 items-end">
                <div>
                  <label className="text-[11px] font-bold text-slate-600 block mb-1">
                    رقم الشطب *
                  </label>
                  <input
                    type="text"
                    required
                    list="catalog-writeoff-codes"
                    value={newRateForm.writeOffCode}
                    onChange={(e) => {
                      const val = e.target.value;
                      const match = materials.find(
                        (m) => normalizeWriteOffCode(m.writeOffCode) === normalizeWriteOffCode(val)
                      );
                      setNewRateForm((prev) => ({
                        ...prev,
                        writeOffCode: val,
                        itemName: match ? match.itemName : prev.itemName,
                        unit: match ? match.unit : prev.unit,
                      }));
                    }}
                    placeholder="008/002/0005"
                    className="w-full px-2.5 py-2 text-xs font-mono rounded-xl border border-slate-200 bg-slate-50"
                  />
                  <datalist id="catalog-writeoff-codes">
                    {materials.slice(0, 200).map((m) => (
                      <option key={m.id} value={m.writeOffCode}>
                        {m.itemName}
                      </option>
                    ))}
                  </datalist>
                </div>

                <div className="lg:col-span-2">
                  <label className="text-[11px] font-bold text-slate-600 block mb-1">
                    اسم الصنف
                  </label>
                  <input
                    type="text"
                    value={newRateForm.itemName}
                    onChange={(e) => setNewRateForm((p) => ({ ...p, itemName: e.target.value }))}
                    placeholder="كابينة توزيع / باسييف..."
                    className="w-full px-2.5 py-2 text-xs rounded-xl border border-slate-200 bg-slate-50"
                  />
                </div>

                <div>
                  <label className="text-[11px] font-bold text-slate-600 block mb-1">
                    Technology
                  </label>
                  <select
                    value={newRateForm.technology}
                    onChange={(e) =>
                      setNewRateForm((p) => ({
                        ...p,
                        technology: e.target.value as FiberizationTechnology | 'ALL',
                      }))
                    }
                    className="w-full px-2.5 py-2 text-xs font-bold rounded-xl border border-slate-200 bg-slate-50"
                  >
                    <option value="ALL">ALL (Both)</option>
                    <option value="Traditional">Traditional</option>
                    <option value="ODN">ODN</option>
                  </select>
                </div>

                <div>
                  <label className="text-[11px] font-bold text-slate-600 block mb-1">
                    Rate / MSAN
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={newRateForm.ratePerMsan}
                    onChange={(e) => setNewRateForm((p) => ({ ...p, ratePerMsan: e.target.value }))}
                    className="w-full px-2.5 py-2 text-xs font-mono rounded-xl border border-slate-200 bg-slate-50"
                  />
                </div>

                <div>
                  <label className="text-[11px] font-bold text-slate-600 block mb-1">
                    Rate / Passive Node
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={newRateForm.ratePerPassiveNode}
                    onChange={(e) =>
                      setNewRateForm((p) => ({ ...p, ratePerPassiveNode: e.target.value }))
                    }
                    className="w-full px-2.5 py-2 text-xs font-mono rounded-xl border border-slate-200 bg-slate-50"
                  />
                </div>

                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl text-xs font-extrabold bg-emerald-600 hover:bg-emerald-700 text-white flex items-center justify-center gap-1.5 shadow-sm cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>Add Rate</span>
                </button>
              </div>
            </form>
          )}

          {/* Rates Table */}
          <div className="pbi-card p-4 bg-white border border-slate-200/90 rounded-2xl shadow-xs space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <h3 className="text-sm font-black text-slate-800">
                Editable Cabinet Consumption Rates ({filteredRates.length})
              </h3>
              <div className="relative w-full sm:w-72">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={rateSearch}
                  onChange={(e) => setRateSearch(e.target.value)}
                  placeholder="Search write-off code or item name..."
                  className="w-full pl-9 pr-3 py-1.5 text-xs rounded-xl border border-slate-200 bg-slate-50"
                />
              </div>
            </div>

            <div className="overflow-x-auto rounded-xl border border-slate-200">
              <table className="w-full text-xs text-left border-collapse">
                <thead className="bg-slate-800 text-white">
                  <tr>
                    <th className="p-2.5">رقم الشطب</th>
                    <th className="p-2.5">اسم الصنف</th>
                    <th className="p-2.5">الوحدة</th>
                    <th className="p-2.5">Technology</th>
                    <th className="p-2.5 text-right">Rate / MSAN</th>
                    <th className="p-2.5 text-right">Rate / Passive Node</th>
                    <th className="p-2.5">Notes</th>
                    {canMutateGlobal && <th className="p-2.5 text-center">Actions</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredRates.map((rate) => {
                    const isEditing = editingRateId === rate.id && editRateDraft;
                    return (
                      <tr key={rate.id} className="hover:bg-slate-50">
                        <td className="p-2.5 font-mono font-bold text-blue-800 whitespace-nowrap">
                          {rate.writeOffCode}
                        </td>
                        <td className="p-2.5 font-semibold text-slate-800">
                          {isEditing ? (
                            <input
                              type="text"
                              value={editRateDraft.itemName}
                              onChange={(e) =>
                                setEditRateDraft((d) => (d ? { ...d, itemName: e.target.value } : d))
                              }
                              className="w-full px-2 py-1 rounded border border-violet-300 bg-white text-xs"
                            />
                          ) : (
                            <div>
                              <span>{rate.itemName}</span>
                              {rate.stage && rate.stage !== 'ALL' && (
                                <span className="ml-1.5 inline-block px-1.5 py-0.5 rounded bg-violet-50 text-violet-700 border border-violet-200 text-[10px] font-bold">
                                  {rate.stage}
                                </span>
                              )}
                            </div>
                          )}
                        </td>
                        <td className="p-2.5 text-slate-600">{rate.unit}</td>
                        <td className="p-2.5">
                          {isEditing ? (
                            <select
                              value={editRateDraft.technology}
                              onChange={(e) =>
                                setEditRateDraft((d) =>
                                  d
                                    ? {
                                        ...d,
                                        technology: e.target.value as FiberizationTechnology | 'ALL',
                                      }
                                    : d
                                )
                              }
                              className="px-2 py-1 rounded border border-violet-300 bg-white text-xs font-bold"
                            >
                              <option value="ALL">ALL</option>
                              <option value="Traditional">Traditional</option>
                              <option value="ODN">ODN</option>
                            </select>
                          ) : (
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                                rate.technology === 'ODN'
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                  : rate.technology === 'Traditional'
                                    ? 'bg-blue-50 text-blue-700 border-blue-200'
                                    : 'bg-slate-100 text-slate-700 border-slate-200'
                              }`}
                            >
                              {rate.technology}
                            </span>
                          )}
                        </td>
                        <td className="p-2.5 text-right font-mono font-bold">
                          {isEditing ? (
                            <input
                              type="number"
                              min="0"
                              step="any"
                              value={editRateDraft.ratePerMsan}
                              onChange={(e) =>
                                setEditRateDraft((d) =>
                                  d ? { ...d, ratePerMsan: Math.max(0, Number(e.target.value) || 0) } : d
                                )
                              }
                              className="w-24 px-2 py-1 rounded border border-violet-300 bg-white text-right font-mono"
                            />
                          ) : (
                            rate.ratePerMsan
                          )}
                        </td>
                        <td className="p-2.5 text-right font-mono font-bold">
                          {isEditing ? (
                            <input
                              type="number"
                              min="0"
                              step="any"
                              value={editRateDraft.ratePerPassiveNode}
                              onChange={(e) =>
                                setEditRateDraft((d) =>
                                  d
                                    ? {
                                        ...d,
                                        ratePerPassiveNode: Math.max(0, Number(e.target.value) || 0),
                                      }
                                    : d
                                )
                              }
                              className="w-24 px-2 py-1 rounded border border-violet-300 bg-white text-right font-mono"
                            />
                          ) : (
                            rate.ratePerPassiveNode
                          )}
                        </td>
                        <td className="p-2.5 text-slate-500">
                          {isEditing ? (
                            <input
                              type="text"
                              value={editRateDraft.notes || ''}
                              onChange={(e) =>
                                setEditRateDraft((d) => (d ? { ...d, notes: e.target.value } : d))
                              }
                              className="w-full px-2 py-1 rounded border border-violet-300 bg-white text-xs"
                            />
                          ) : (
                            rate.notes || '—'
                          )}
                        </td>
                        {canMutateGlobal && (
                          <td className="p-2.5 text-center whitespace-nowrap">
                            {isEditing ? (
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => void handleSaveEditedRate()}
                                  className="p-1.5 rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 cursor-pointer"
                                  title="Save"
                                >
                                  <Save className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingRateId(null);
                                    setEditRateDraft(null);
                                  }}
                                  className="p-1.5 rounded-lg bg-slate-200 text-slate-700 hover:bg-slate-300 cursor-pointer"
                                  title="Cancel"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            ) : (
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingRateId(rate.id);
                                    setEditRateDraft({ ...rate });
                                  }}
                                  className="p-1.5 rounded-lg bg-blue-50 text-blue-700 hover:bg-blue-100 border border-blue-200 cursor-pointer"
                                  title="Edit Rate"
                                >
                                  <Edit3 className="w-3.5 h-3.5" />
                                </button>
                                {canDelete && (
                                  <button
                                    type="button"
                                    onClick={() => void deleteRate(rate.id)}
                                    className="p-1.5 rounded-lg bg-rose-50 text-rose-700 hover:bg-rose-100 border border-rose-200 cursor-pointer"
                                    title="Delete Rate"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            )}
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ════════════════════════════════════════════════════════════════════ */}
      {/* SUB-TAB 4: PROJECT MATERIAL QUOTA & ISSUANCE TRACKING               */}
      {/* ════════════════════════════════════════════════════════════════════ */}
      {activeSubTab === 'quota' && (
        <div className="space-y-4">
          {/* Sub-view switcher: 3-Step Cascading Material Audit (Default) vs All-Projects Ledger */}
          <div className="flex flex-wrap items-center justify-between gap-2 bg-white p-2.5 rounded-2xl border border-slate-200 shadow-xs" dir="rtl">
            <div className="inline-flex rounded-xl bg-slate-100 p-0.5 border border-slate-200">
              <button
                type="button"
                onClick={() => setQuotaViewMode('cascading')}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-extrabold transition cursor-pointer ${
                  quotaViewMode === 'cascading'
                    ? 'bg-gradient-to-r from-violet-700 to-indigo-700 text-white shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                1. التتبع بالفلتر التتابعي (القطاع ← الشركة ← المشروع)
              </button>
              <button
                type="button"
                onClick={() => setQuotaViewMode('all_ledger')}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-extrabold transition cursor-pointer ${
                  quotaViewMode === 'all_ledger'
                    ? 'bg-gradient-to-r from-violet-700 to-indigo-700 text-white shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                2. الكشف العام لجميع المشروعات وسجل الصرف ({quotaReport.length})
              </button>
            </div>
            <span className="text-[11px] text-slate-500 font-medium px-2">
              {quotaViewMode === 'cascading'
                ? 'اختر القطاع ثم الشركة ثم المشروع لمراجعة المسموح والمصروف والمتاح طلبه'
                : 'عرض شامل لجميع الحصص وحركات الصرف المسجلة'}
            </span>
          </div>

          {quotaViewMode === 'cascading' ? (
            <FiberizationMaterialAuditView
              visibleProjectRows={visibleProjectRows}
              rates={rates}
              issuances={visibleIssuances}
              catalog={materials}
              canMutate={canMutate}
              canMutateGlobal={canMutateGlobal}
              canDelete={canDelete}
              hasAllSectorsAccess={hasAllSectorsAccess}
              onNavigateToRates={() => onChangeSubTab('rates')}
              onShowFeedback={showFeedback}
              onAddIssuance={async (rec) => {
                const perm = checkMutationPermission('add', {
                  executionSectors: rec.executionSectors,
                });
                if (!perm.allowed) {
                  return { success: false, warning: perm.reason };
                }
                return await addIssuance(rec);
              }}
              onDeleteIssuance={(issuanceId) => {
                const target = visibleIssuances.find((r) => r.id === issuanceId);
                const perm = checkMutationPermission('delete', target);
                if (!perm.allowed) {
                  showFeedback('error', `⛔ ${perm.reason}`);
                  return;
                }
                void deleteIssuance(issuanceId);
              }}
            />
          ) : (
            <>
          {/* Issuance Form with Live Quota Guardrail (Editors/Admins Only) */}
          {canMutate && (
            <form
              onSubmit={handleSubmitIssuance}
              className="pbi-card p-4 bg-white border border-slate-200/90 rounded-2xl shadow-xs space-y-3"
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-slate-100">
                <div>
                  <h3 className="text-sm font-black text-slate-800">
                    Record Material Issuance Against Project Quota
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Automatically computes Allowed Quota from project MSAN & Passive Nodes and warns/blocks excess issuance.
                  </p>
                </div>

                <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-700 bg-slate-50 px-3 py-1.5 rounded-xl border border-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={blockExcessQuota}
                    onChange={(e) => setBlockExcessQuota(e.target.checked)}
                    className="rounded text-rose-600"
                  />
                  <Ban className="w-3.5 h-3.5 text-rose-600" />
                  <span>Block Excess Issuance</span>
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 items-end">
                <div className="lg:col-span-2">
                  <label className="text-[11px] font-bold text-slate-600 block mb-1">
                    Project (Project Long Code) *
                  </label>
                  <select
                    value={selectedProjectLongCode}
                    onChange={(e) => setSelectedProjectLongCode(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-semibold rounded-xl border border-slate-200 bg-slate-50"
                  >
                    <option value="">-- Select Project ({projectSummaries.length}) --</option>
                    {projectSummaries.map((p) => (
                      <option key={p.projectLongCode} value={p.projectLongCode}>
                        {p.projectLongCode} — {p.projectName} ({p.technology} | MSAN:{p.msan} / Passive:{p.passiveNodes})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="lg:col-span-2">
                  <label className="text-[11px] font-bold text-slate-600 block mb-1">
                    Material / رقم الشطب *
                  </label>
                  <select
                    value={selectedWriteOffCode}
                    onChange={(e) => setSelectedWriteOffCode(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-semibold rounded-xl border border-slate-200 bg-slate-50"
                  >
                    <option value="">-- Select Write-Off Code --</option>
                    {selectableMaterialsForIssuance.map((m) => (
                      <option key={m.writeOffCode} value={m.writeOffCode}>
                        {m.writeOffCode} — {m.itemName} {m.hasRate ? '✓' : '(No Rate)'}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="text-[11px] font-bold text-slate-600 block mb-1">
                    Issued Qty *
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={issueQtyInput}
                    onChange={(e) => setIssueQtyInput(e.target.value)}
                    placeholder="0"
                    className="w-full px-3 py-2 text-xs font-mono font-bold rounded-xl border border-slate-200 bg-slate-50"
                  />
                </div>

                <div>
                  <label className="text-[11px] font-bold text-slate-600 block mb-1">
                    Issue Date
                  </label>
                  <input
                    type="date"
                    value={issueDateInput}
                    onChange={(e) => setIssueDateInput(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono rounded-xl border border-slate-200 bg-slate-50"
                  />
                </div>

                <div className="lg:col-span-3">
                  <label className="text-[11px] font-bold text-slate-600 block mb-1">
                    Notes / Reference
                  </label>
                  <input
                    type="text"
                    value={issueNotesInput}
                    onChange={(e) => setIssueNotesInput(e.target.value)}
                    placeholder="إذن صرف / رقم المقاول / ملاحظات..."
                    className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 bg-slate-50"
                  />
                </div>

                <button
                  type="submit"
                  disabled={
                    !selectedProjectObj ||
                    !selectedWriteOffCode ||
                    !(Number(issueQtyInput) > 0) ||
                    Boolean(blockExcessQuota && liveQuotaCheck?.wouldExceed)
                  }
                  className="px-4 py-2 rounded-xl text-xs font-extrabold bg-gradient-to-r from-emerald-600 to-teal-700 hover:from-emerald-700 hover:to-teal-800 text-white shadow-sm cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  Record Issuance
                </button>
              </div>

              {/* Live Quota Preview & Excess Warning Banner */}
              {selectedProjectObj && selectedWriteOffCode && liveQuotaCheck && (
                <div
                  className={`p-3 rounded-xl border text-xs ${
                    liveQuotaCheck.wouldExceed
                      ? 'bg-rose-50 border-rose-300 text-rose-900'
                      : 'bg-slate-50 border-slate-200 text-slate-700'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-4 font-mono">
                      <span>
                        Allowed Quota: <strong className="text-slate-900">{liveQuotaCheck.allowedQuota}</strong>
                      </span>
                      <span>
                        Issued Before: <strong className="text-blue-700">{liveQuotaCheck.alreadyIssuedQty}</strong>
                      </span>
                      <span>
                        Remaining Before:{' '}
                        <strong className={liveQuotaCheck.remainingBefore <= 0 ? 'text-rose-700' : 'text-emerald-700'}>
                          {liveQuotaCheck.remainingBefore}
                        </strong>
                      </span>
                      <span>
                        Projected Remaining:{' '}
                        <strong className={liveQuotaCheck.remainingAfter < 0 ? 'text-rose-700' : 'text-emerald-700'}>
                          {liveQuotaCheck.remainingAfter}
                        </strong>
                      </span>
                    </div>

                    {liveQuotaCheck.wouldExceed && (
                      <span className="inline-flex items-center gap-1.5 font-extrabold text-rose-700">
                        <AlertTriangle className="w-4 h-4" />
                        {!liveQuotaCheck.hasConfiguredRate
                          ? 'No Consumption Rate configured (Quota = 0)'
                          : blockExcessQuota
                            ? `BLOCKED: Exceeds Allowed Quota by ${liveQuotaCheck.excessQty}`
                            : `WARNING: Exceeds Allowed Quota by ${liveQuotaCheck.excessQty}`}
                      </span>
                    )}
                  </div>
                </div>
              )}
            </form>
          )}

          {/* Quota Comparison Table */}
          <div className="pbi-card p-4 bg-white border border-slate-200/90 rounded-2xl shadow-xs space-y-3">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2">
              <h3 className="text-sm font-black text-slate-800">
                Project Material Quota vs Issued Summary ({filteredQuotaReport.length})
              </h3>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative w-64">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={quotaSearch}
                    onChange={(e) => setQuotaSearch(e.target.value)}
                    placeholder="Filter project or write-off code..."
                    className="w-full pl-9 pr-3 py-1.5 text-xs rounded-xl border border-slate-200 bg-slate-50"
                  />
                </div>
                <select
                  value={quotaStatusFilter}
                  onChange={(e) =>
                    setQuotaStatusFilter(
                      e.target.value as 'all' | 'exceeded' | 'near_limit' | 'within_quota'
                    )
                  }
                  className="px-3 py-1.5 text-xs font-bold rounded-xl border border-slate-200 bg-slate-50"
                >
                  <option value="all">All Statuses</option>
                  <option value="within_quota">Within Quota</option>
                  <option value="near_limit">Near Limit (&ge;85%)</option>
                  <option value="exceeded">Exceeded Quota</option>
                </select>
              </div>
            </div>

            {filteredQuotaReport.length === 0 ? (
              <div className="py-10 text-center border border-dashed border-slate-200 rounded-2xl bg-slate-50/60 text-xs text-slate-500">
                Import Fiberization projects and configure Consumption Rates to view per-project Allowed Quotas and Remaining balances.
              </div>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-slate-200">
                <table className="w-full text-xs text-left border-collapse">
                  <thead className="bg-slate-800 text-white">
                    <tr>
                      <th className="p-2.5">Project Long Code</th>
                      <th className="p-2.5">Tech</th>
                      <th className="p-2.5 text-right">MSAN / Passive</th>
                      <th className="p-2.5">رقم الشطب</th>
                      <th className="p-2.5">Item Name</th>
                      <th className="p-2.5 text-right">Allowed Quota</th>
                      <th className="p-2.5 text-right">Issued</th>
                      <th className="p-2.5 text-right">Remaining Allowed</th>
                      <th className="p-2.5 text-center">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredQuotaReport.slice(0, 200).map((q) => (
                      <tr
                        key={`${q.projectLongCode}__${q.normalizedWriteOffCode}`}
                        className={q.exceedsQuota ? 'bg-rose-50/70' : 'hover:bg-slate-50'}
                      >
                        <td className="p-2.5 font-mono font-bold text-violet-800 whitespace-nowrap">
                          {q.projectLongCode}
                        </td>
                        <td className="p-2.5 font-bold">{q.technology}</td>
                        <td className="p-2.5 text-right font-mono text-slate-600">
                          {q.msan} / {q.passiveNodes}
                        </td>
                        <td className="p-2.5 font-mono font-bold text-blue-800 whitespace-nowrap">
                          {q.writeOffCode}
                        </td>
                        <td className="p-2.5 font-semibold text-slate-800">{q.itemName}</td>
                        <td className="p-2.5 text-right font-mono font-extrabold text-slate-800">
                          {q.allowedQuota.toLocaleString()}
                        </td>
                        <td className="p-2.5 text-right font-mono font-bold text-blue-700">
                          {q.issuedQty.toLocaleString()}
                        </td>
                        <td
                          className={`p-2.5 text-right font-mono font-extrabold ${
                            q.remainingAllowed < 0 ? 'text-rose-700' : 'text-emerald-700'
                          }`}
                        >
                          {q.remainingAllowed.toLocaleString()}
                        </td>
                        <td className="p-2.5 text-center whitespace-nowrap">
                          {q.status === 'exceeded' ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-rose-100 text-rose-800 border border-rose-300">
                              <AlertTriangle className="w-3 h-3" />
                              EXCEEDED (+{q.excessQty})
                            </span>
                          ) : q.status === 'near_limit' ? (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-300">
                              Near Limit ({q.utilizationPct}%)
                            </span>
                          ) : q.status === 'no_rate' ? (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-700 border border-slate-300">
                              No Rate
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                              Within Quota ({q.utilizationPct}%)
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Issuance Ledger */}
          <div className="pbi-card p-4 bg-white border border-slate-200/90 rounded-2xl shadow-xs space-y-3">
            <h3 className="text-sm font-black text-slate-800">
              Issuance Transactions Log ({visibleIssuances.length})
            </h3>
            {visibleIssuances.length === 0 ? (
              <p className="text-xs text-slate-500">لا توجد حركات صرف مسجلة حتى الآن.</p>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-slate-200">
                <table className="w-full text-xs text-left border-collapse">
                  <thead className="bg-slate-100 text-slate-700">
                    <tr>
                      <th className="p-2.5">Date</th>
                      <th className="p-2.5">Project Long Code</th>
                      <th className="p-2.5">رقم الشطب</th>
                      <th className="p-2.5">Item Name</th>
                      <th className="p-2.5 text-right">Issued Qty</th>
                      <th className="p-2.5">Unit</th>
                      <th className="p-2.5">Notes</th>
                      <th className="p-2.5">By</th>
                      {canDelete && <th className="p-2.5 text-center">Action</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {visibleIssuances.map((rec) => (
                      <tr key={rec.id} className="hover:bg-slate-50">
                        <td className="p-2.5 font-mono text-slate-600">{rec.issueDate}</td>
                        <td className="p-2.5 font-mono font-bold text-violet-800">{rec.projectLongCode}</td>
                        <td className="p-2.5 font-mono font-bold text-blue-800">{rec.writeOffCode}</td>
                        <td className="p-2.5 font-semibold text-slate-800">{rec.itemName}</td>
                        <td className="p-2.5 text-right font-mono font-extrabold text-slate-900">
                          {rec.issuedQty.toLocaleString()}
                        </td>
                        <td className="p-2.5 text-slate-600">{rec.unit}</td>
                        <td className="p-2.5 text-slate-500">{rec.notes || '—'}</td>
                        <td className="p-2.5 text-slate-500">{rec.createdBy || 'user'}</td>
                        {canDelete && (
                          <td className="p-2.5 text-center">
                            <button
                              type="button"
                              onClick={() => {
                                const perm = checkMutationPermission('delete', rec);
                                if (!perm.allowed) {
                                  showFeedback('error', `⛔ ${perm.reason}`);
                                  return;
                                }
                                void deleteIssuance(rec.id);
                              }}
                              className="p-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 cursor-pointer"
                              title="Delete Issuance"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
            </>
          )}
        </div>
      )}
    </div>
  );
};
