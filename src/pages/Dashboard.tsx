import { useState, useMemo, useCallback, useEffect, useRef } from 'react';
import { toPng } from 'html-to-image';
import { Header } from '../components/Header';
import { KpiCards } from '../components/KpiCards';
import { EtahaKpiCards } from '../components/EtahaKpiCards';
import { DonutChart } from '../components/DonutChart';
import { SummaryTable } from '../components/SummaryTable';
import { ReasonBreakdownModal } from '../components/ReasonBreakdownModal';
import { SupportEntitiesModal } from '../components/SupportEntitiesModal';
import {
  SectorAreaBreakdownModal,
  extractWeSectorLabel,
  extractWeAreaLabel,
} from '../components/SectorAreaBreakdownModal';
import type { CustomPieBreakdownMode } from '../components/DonutChart';
import { buildReasonBreakdown } from '../utils/reasonBreakdown';
import { Filters } from '../components/Filters';
import { SiteDetailsModal } from '../components/SiteDetailsModal';
import { BulkDeleteModal } from '../components/BulkDeleteModal';
import { ExcelUploaderModal } from '../components/ExcelUploaderModal';
import { TopNavBar } from '../components/TopNavBar';
import type { ActiveProjectScope } from '../components/TopNavBar';
import { WeAddDataModal } from '../components/WeAddDataModal';
import { WeDataAnalysisModal } from '../components/WeDataAnalysisModal';
import { WeDataManagerModal } from '../components/WeDataManagerModal';
import { WeeklyPerformanceLineChart } from '../components/WeeklyPerformanceLineChart';
import { WeBulkImportModal } from '../components/WeBulkImportModal';
import { LoginModal } from '../components/LoginModal';
import { UserManagementModal } from '../components/UserManagementModal';
import { ActivitySessionsModal } from '../components/ActivitySessionsModal';
import { logActivity } from '../utils/auditService';
import { useAuth } from '../context/AuthContext';
import { ShieldCheck, Building2, Eye, LogIn, Lock, LogOut, Globe, Trash2, PlusCircle, Edit3, X, Search, AlertTriangle, Landmark, Mail, PieChart, ChevronRight, Download, Loader2, Database, Tag, FileSpreadsheet } from 'lucide-react';
import {
  isRecordInSector,
  isRecordInAllowedSectors,
  hasGlobalSectorAccess,
  getUserAllowedSectors,
  toCanonicalSector,
  normalizeSectorName,
  doesSiteMatchFilterSector,
} from '../utils/sectorPermissions';
import { isWeSpecialTarget } from '../utils/specialTarget';
import { toFilterArray, resolveExpectedDateIso } from '../utils/filterUtils';
import { matchesSiteSearchQuery } from '../utils/vodafoneNormalizer';
import {
  doesSiteMatchClassificationFilter,
  getClassificationGroupingKey,
  normalizeArabicClassificationText,
} from '../utils/classificationFilter';
import { getSiteCompetentAdmin } from '../data/siteAdminMapping';
import { useWeRecords, useWeSiteCodes, exportToCSV, deleteRecord, deleteRecordsBulk } from '../hooks/useWeAPI';
import { mergeWeBaselineAndCloudSites, isElectricalInProgressSite } from '../utils/weSiteMerge';
import { exportFullDatabaseBackup } from '../utils/backupExportService';
import {
  getLocalDeletedCodes,
  persistLocalDeletedCodes,
  fetchCloudDeletedCodes,
  addCloudDeletedCodes,
  removeCloudDeletedCode,
  subscribeToDeletedCodes,
  SYNC_DELETED_CODES_ID,
  SYNC_DELETED_CODES_SITE_CODE,
  isSystemSyncRecord,
} from '../utils/deletedSitesSync';
import type { WeRecord } from '../config/fieldConfig';
import { normalizeClassification, isClassificationValue, normalizeWeObstacleReason } from '../config/fieldConfig';
import { useOrangeAPI } from '../hooks/useOrangeAPI';
import type { OrangeRecord } from '../types/orange';
import { OrangeAddDataModal } from '../components/OrangeAddDataModal';
import { OrangeBulkImportModal } from '../components/OrangeBulkImportModal';
import { OrangeDataAnalysisModal } from '../components/OrangeDataAnalysisModal';

import { useVodafoneAPI } from '../hooks/useVodafoneAPI';
import type { VodafoneRecord } from '../types/vodafone';
import { VodafoneAddDataModal } from '../components/VodafoneAddDataModal';
import { VodafoneBulkImportModal } from '../components/VodafoneBulkImportModal';
import { VodafoneDataAnalysisModal } from '../components/VodafoneDataAnalysisModal';
import { useEtahaAPI } from '../hooks/useEtahaAPI';
import type { EtahaRecord } from '../data/etahaSites';
import { EtahaBulkImportModal } from '../components/EtahaBulkImportModal';
import { EtahaAddDataModal } from '../components/EtahaAddDataModal';
import {
  useTahawolAPI,
  computeTahawolKpis,
  isTahawolExternalDone,
  isTahawolInternalDone,
  isDigitalTransformationOverallDone,
} from '../hooks/useTahawolAPI';
import { normalizeTahawolAdminKey } from '../utils/tahawolMetrics';
import type { TahawolRecord } from '../data/tahawolSites';
import { TahawolKpiCards } from '../components/TahawolKpiCards';
import { TahawolAddDataModal } from '../components/TahawolAddDataModal';
import { TahawolBulkImportModal } from '../components/TahawolBulkImportModal';
import {
  isEtahaInternalDone,
  isEtahaExternalDone,
  isEtahaDelivered,
  isEtahaBothPathsDone,
  computeEtahaKpis,
  normalizeArabicText,
  normalizeEtahaInternalPath,
  normalizeEtahaDeliveryStatus,
} from '../utils/etahaMetrics';
import { WeExecutiveReportView } from '../components/WeExecutiveReportView';
import { SiteActionDropdown } from '../components/SiteActionDropdown';
import { BackupEmailConfigModal } from '../components/BackupEmailConfigModal';
import { ModalErrorBoundary } from '../components/ModalErrorBoundary';
import { FiberizationMaterialsView } from '../components/FiberizationMaterialsView';
import { useFiberizationAPI } from '../hooks/useFiberizationAPI';
import { aggregateFiberizationProjects, buildProjectQuotaReport } from '../utils/fiberizationExcelService';
import type { FiberizationSubTab } from '../types/fiberization';


import {
  calculateStatusSummaries,
  getDynamicStatusConfig,
  getStatusDisplayPriority,
  getWeExactCategory,
  getSiteClassification,
  isClassificationCompleted,
  isClassificationInProgress,
  isClassificationBlocked,
  isClassificationPermits,
  isClassificationPlanned,
} from '../data/dashboardData';
import { isSiteCompleted } from '../utils/weSectorMetrics';
import {
  FTTS_EXCEL_SITES,
  WE_EXCEL_SITES,
  ETAHA_EXCEL_SITES,
} from '../data/preloadedProjects';
import type {
  FilterState,
  KpiData,
  SiteRecord,
  StatusType,
  ExecutionCategory,
  UploadedFileMetadata
} from '../types/dashboard';

const initialFilters: FilterState = {
  company: 'All',
  sector: '',
  generalAdmin: '',
  competentAdmin: '',
  central: '',
  classification: '',
  obstacleReason: '',
  status: '',
  expectedDate: '',
  searchQuery: '',
  subSector: '',
  externalPath: [],
  internalPath: [],
  excelStatus: [],
  deliveryStatus: [],
  executionResponsibility: [],
};

// Helper: Map a dynamic WeRecord from Supabase to SiteRecord format for dashboard strictly based on Excel
function mapWeRecordToSiteRecord(r: WeRecord, index = 0): SiteRecord {
  const siteCode = String(r[' Site code'] || r['site code'] || r['Site code'] || (r as any).Site_code || (r as any).site_code || `SITE-${index + 1}`).trim();
  const statusCandidate = String(r['Site Status'] || (r as any)['حالة الموقع'] || '').trim();
  const rawTasneefInput = String(
    r['التصنيف'] ||
    (r as any).classification ||
    (isClassificationValue(statusCandidate) ? statusCandidate : '') ||
    ''
  ).replace(/\s+/g, ' ').trim();
  const normTasneef = rawTasneefInput.replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي');
  const isRetiredCivilDone =
    normTasneef === 'تم مدني' ||
    normTasneef.includes('تم مدني') ||
    (normTasneef.includes('مدن') && normTasneef.startsWith('تم') && !normTasneef.includes('انتهاء'));
  const rawTasneef = isRetiredCivilDone ? 'جاري كهربي' : rawTasneefInput;

  const tasneef = rawTasneef || 'غير محدد';
  let status: StatusType = (tasneef as StatusType) || 'غير محدد';
  if (tasneef.includes('تشغيل') || tasneef.includes('فيبر') || tasneef.includes('فايبر') || tasneef === 'مشغل') {
    status = 'تم التشغيل فايبر';
  } else if (isRetiredCivilDone) {
    status = 'جاري كهربي';
  } else if (tasneef.includes('انتهاء') || tasneef.includes('تسليم') || tasneef.includes('مكتمل')) {
    status = 'تم الانتهاء';
  }

  let executionCategory: ExecutionCategory = 'In Progress';
  if (isClassificationCompleted(tasneef)) {
    executionCategory = 'Completed';
  } else if (isClassificationPlanned(tasneef)) {
    executionCategory = 'Planned';
  } else if (isClassificationBlocked(tasneef)) {
    executionCategory = 'Blocked / On Hold';
  } else {
    executionCategory = 'In Progress';
  }

  const type = String(r['Type'] || '');
  const company: 'WE' | 'Vodafone' | 'Orange' = 'WE';

  const central = String(r['سنترال الربط'] || r['السنترال'] || r['قطاع المناطق'] || 'سنترال رئيسي').trim();
  const rawExecSectorVal = String(
    r['قطاع التنفيذ'] ||
    r['Exc sector'] ||
    r['Sectores'] ||
    r['Sectore'] ||
    (r as any)['القطاع'] ||
    ''
  ).trim();
  const rawPresidencyFallback = String(
    r['رئاسة قطاعات التنفيذ'] ||
    r['Exc Sectores'] ||
    r['Zone'] ||
    ''
  ).trim();
  const rawSectore = (rawExecSectorVal && rawExecSectorVal !== 'غير محدد')
    ? rawExecSectorVal
    : rawPresidencyFallback;
  const preserveExactSector = Boolean((r as any)._preserveExactSector);
  const sector = (preserveExactSector ? rawSectore : normalizeSectorName(rawSectore)) || 'غير محدد';

  const generalAdmin = String(r['الادارة العامة لتنفيذ الشبكات'] || r['الادارة العامة للمنطقة'] || r['اداره التنفيذ المختصه'] || r['Exc Zone'] || 'الإدارة العامة لتنفيذ الشبكات').trim();
  const competentAdmin = String(r['ادارة التنفيذ الفرعية'] || r['إدارة التنفيذ المختصة'] || r['اداره التنفيذ المختصه'] || r['Area'] || 'إدارة التنفيذ والمسارات').trim();
  const classification = tasneef;
  const obstacleReason = normalizeWeObstacleReason(
    String(r['اسباب التعّذر'] || r['اسباب التعذر'] || r['الملاحظات'] || 'لا يوجد تعذر').trim()
  ) || 'لا يوجد تعذر';
  const expectedDate = r['خطة'] ? `${r['خطة']}-12-31` : (r['التاريخ المتوقع للانتهاء'] || '2026-12-31');

  let progressPercent = 25;
  if (isClassificationCompleted(status)) progressPercent = 100;
  else if (status.includes('كهرب')) progressPercent = 75;
  else if (status.includes('مدني') || status.includes('عمل')) progressPercent = 60;
  else if (status.includes('تصاريح')) progressPercent = 40;
  else if (status.includes('معوق')) progressPercent = 30;
  else if (status.includes('متعذر') || status.includes('تعذر')) progressPercent = 15;
  else if (status.includes('معاين')) progressPercent = 20;

  return {
    id: r._id || `WE-${index + 1}`,
    siteCode,
    siteName: `موقع ${siteCode} - ${central}`,
    company,
    status,
    executionCategory,
    linksCount: 1,
    sector,
    generalAdmin,
    competentAdmin,
    central,
    classification,
    obstacleReason,
    expectedDate,
    deliveryDate: String(
      r['تاريخ التسليم'] ||
      (r as any)['تاريخ التسليم '] ||
      r['التاريخ الفعلى للانتهاء'] ||
      (r as any)['التاريخ الفعلي للانتهاء'] ||
      (r as any)['تاريخ الانتهاء الفعلي'] ||
      (r as any).deliveryDate ||
      ''
    ).trim(),
    createdAt: String(r._createdAt || (r as any).created_at || '').trim() || undefined,
    updatedAt: String(r._lastModifiedAt || r._updatedAt || (r as any).updated_at || '').trim() || undefined,
    progressPercent,
    civilContractor: String(r['مسئولية التنفيذ'] || r['المسئولية'] || 'WE').trim(),
    notes: String(r['الملاحظات'] || r['اسباب التعّذر'] || r['اسباب التعذر'] || r['الجهة المطلوب الدعم منها'] || '').trim(),
    subSector: String(r['قطاع المناطق'] || '').trim(),
    executionSector: preserveExactSector
      ? String(rawExecSectorVal || sector).trim()
      : normalizeSectorName(String(rawExecSectorVal || sector).trim()),
    address: String(r['Address'] || '').trim(),
    responsibility: String(r['مسئولية التنفيذ'] || 'WE').trim(),
    lat: r['NLatitude'] || '',
    lng: r['NLongitude'] || '',
    documentUrl: (r as any).stalledProofUrl || r.documentUrl || (r as any).attachmentUrl || '',
    attachmentUrl: (r as any).attachmentUrl || r.documentUrl || (r as any).stalledProofUrl || '',
    documentName: (r as any).stalledProofName || r['المستند'] || '',
    specialTarget: isWeSpecialTarget(r),
    special_target: isWeSpecialTarget(r),
    rawRecord: (() => {
      const { data: _stripRawNestedData, ...cleanRawRecord } = r as any;
      const syncedRaw = {
        ...cleanRawRecord,
        ...(sector && sector !== 'غير محدد'
          ? {
              'قطاع التنفيذ': sector,
              'Exc sector': sector,
              Sectores: sector,
              Sectore: sector,
              ...(!cleanRawRecord['رئاسة قطاعات التنفيذ'] ||
              (!String(cleanRawRecord['رئاسة قطاعات التنفيذ']).includes('الشرقية والغربية') &&
                !String(cleanRawRecord['رئاسة قطاعات التنفيذ']).includes('القاهرة الكبرى والجيزة'))
                ? { 'رئاسة قطاعات التنفيذ': sector, 'Exc Sectores': sector }
                : {}),
            }
          : {}),
      };
      if (isRetiredCivilDone) {
        return { ...syncedRaw, 'التصنيف': 'جاري كهربي', classification: 'جاري كهربي' };
      }
      if (rawTasneef) {
        return { ...syncedRaw, 'التصنيف': rawTasneef, classification: rawTasneef };
      }
      return syncedRaw;
    })(),
  };
}

// Persistent Storage Key for Deleted Site Codes (guarantees survival across page refreshes)
const FTTS_DELETED_CODES_KEY = 'ftts_deleted_site_codes_v3';

function loadDeletedSiteCodes(): Set<string> {
  return getLocalDeletedCodes();
}

function persistDeletedSiteCodes(set: Set<string>) {
  persistLocalDeletedCodes(set);
}

export const Dashboard: React.FC = () => {
  const {
    user,
    isViewer,
    canAddSite,
    canEditAny,
    canDeleteAny,
    checkMutationPermission,
    isLoginModalOpen,
    closeLoginModal,
    openLoginModal,
    logout,
    managedUsers,
  } = useAuth();

  // Current active project scope: FTTS, ETAHA, TAHAWOL, FIBERIZATION, or UPLOADED
  const [activeScope, setActiveScope] = useState<ActiveProjectScope>('FTTS');
  const [fiberizationSubTab, setFiberizationSubTab] = useState<FiberizationSubTab>('reconciliation');
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const fiberizationApi = useFiberizationAPI(activeScope === 'FIBERIZATION');

  // Active filters for all scopes and operators (declared upfront to prevent TDZ)
  const [filters, setFilters] = useState<FilterState>(initialFilters);

  // Cross-device authoritative deleted site codes sync
  useEffect(() => {
    fetchCloudDeletedCodes().then((cloudSet) => {
      setDeletedSiteCodes(cloudSet);
    });
    const unsubscribe = subscribeToDeletedCodes((updatedSet) => {
      setDeletedSiteCodes(updatedSet);
    });
    return () => unsubscribe();
  }, []);

  useEffect(() => {
    if (toastMessage) {
      const timer = setTimeout(() => setToastMessage(null), 3500);
      return () => clearTimeout(timer);
    }
  }, [toastMessage]);

  // Custom uploaded file states
  const [uploadedSites, setUploadedSites] = useState<SiteRecord[]>([]);
  const [uploadedMetadata, setUploadedMetadata] = useState<UploadedFileMetadata | null>(null);
  const [isUploadModalOpen, setIsUploadModalOpen] = useState(false);

  // WE specific UI states
  const [isWeAnalysisOpen, setIsWeAnalysisOpen] = useState(false);
  const [isWeAddDataOpen, setIsWeAddDataOpen] = useState(false);
  const [isWeManagerOpen, setIsWeManagerOpen] = useState(false);
  const [isBulkImportOpen, setIsBulkImportOpen] = useState(false);
  const [editingSiteCode, setEditingSiteCode] = useState<string | undefined>(undefined);
  const [editingRecord, setEditingRecord] = useState<WeRecord | null>(null);
  const [weModalMode, setWeModalMode] = useState<'add' | 'edit'>('edit');

  // Orange specific UI states
  const [isOrangeAnalysisOpen, setIsOrangeAnalysisOpen] = useState(false);
  const [isOrangeAddDataOpen, setIsOrangeAddDataOpen] = useState(false);
  const [isOrangeBulkImportOpen, setIsOrangeBulkImportOpen] = useState(false);
  const [orangeEditingSiteCode, setOrangeEditingSiteCode] = useState<string | undefined>(undefined);
  const [orangeEditingRecord, setOrangeEditingRecord] = useState<OrangeRecord | null>(null);
  const [orangeModalMode, setOrangeModalMode] = useState<'add' | 'edit'>('edit');
  const [orangeFocusAttachment, setOrangeFocusAttachment] = useState(false);

  // Vodafone specific UI states & live dataset
  const {
    vodafoneRecords,
    vodafoneSites,
    saveVodafoneRecord,
    deleteVodafoneRecord,
    deleteVodafoneRecordsBulk,
    bulkImportVodafoneRecords,
    refetchVodafoneRecords,
  } = useVodafoneAPI();
  const [isVodafoneBulkImportOpen, setIsVodafoneBulkImportOpen] = useState(false);
  const [isVodafoneAddDataOpen, setIsVodafoneAddDataOpen] = useState(false);
  const [isVodafoneAnalysisOpen, setIsVodafoneAnalysisOpen] = useState(false);
  const [vodafoneEditingSiteCode, setVodafoneEditingSiteCode] = useState<string | undefined>(undefined);
  const [vodafoneEditingRecord, setVodafoneEditingRecord] = useState<VodafoneRecord | null>(null);
  const [vodafoneModalMode, setVodafoneModalMode] = useState<'add' | 'edit'>('edit');
  const [reasonBreakdownStatus, setReasonBreakdownStatus] = useState<string | null>(null);
  const [customDetailsModal, setCustomDetailsModal] = useState<{ title: string; sites: SiteRecord[] } | null>(null);
  const [wePieDrill, setWePieDrill] = useState<{
    status: string;
    selectedReason?: string;
    selectedSector?: string;
  } | null>(null);
  const [weSupportEntitiesCategory, setWeSupportEntitiesCategory] = useState<'unfeasible' | 'obstacles' | null>(null);
  const [weSectorAreaCategory, setWeSectorAreaCategory] = useState<'unfeasible' | 'obstacles' | null>(null);

  // Availability / Etaha specific UI states & live dataset
  const {
    etahaRecords,
    etahaSites,
    saveEtahaRecord,
    deleteEtahaRecord,
    deleteEtahaRecordsBulk,
    bulkImportEtahaRecords,
    refetchEtahaRecords,
  } = useEtahaAPI();
  const [isEtahaBulkImportOpen, setIsEtahaBulkImportOpen] = useState(false);
  const [isEtahaAddDataOpen, setIsEtahaAddDataOpen] = useState(false);
  const [etahaEditingSiteCode, setEtahaEditingSiteCode] = useState<string | undefined>(undefined);
  const [etahaEditingRecord, setEtahaEditingRecord] = useState<EtahaRecord | null>(null);
  const [etahaModalMode, setEtahaModalMode] = useState<'add' | 'edit'>('edit');

  // Digital Transformation (التحول الرقمي) specific UI states & live dataset
  const {
    tahawolRecords,
    tahawolSites,
    allTahawolTags,
    saveTahawolRecord,
    saveTahawolRecordsBulk,
    bulkUpdateTahawolTags,
    deleteTahawolRecordsBulk,
    refetchTahawolRecords,
  } = useTahawolAPI();
  const [isTahawolAddDataOpen, setIsTahawolAddDataOpen] = useState(false);
  const [isTahawolBulkImportOpen, setIsTahawolBulkImportOpen] = useState(false);
  const [tahawolEditingSiteCode, setTahawolEditingSiteCode] = useState<string | undefined>(undefined);
  const [tahawolEditingRecord, setTahawolEditingRecord] = useState<TahawolRecord | null>(null);
  const [tahawolModalMode, setTahawolModalMode] = useState<'add' | 'edit'>('edit');

  // Quick delete site states from control panel
  const [isQuickDeleteModalOpen, setIsQuickDeleteModalOpen] = useState(false);
  const [quickDeleteSearch, setQuickDeleteSearch] = useState('');
  const [quickDeleteSelectedCode, setQuickDeleteSelectedCode] = useState<string>('');
  const [quickDeleteTargetCompany, setQuickDeleteTargetCompany] = useState<'WE' | 'Vodafone' | 'Orange' | undefined>(undefined);
  const [isDeletingQuick, setIsDeletingQuick] = useState(false);

  // Set of deleted site codes / IDs for instant optimistic UI reflection across fallback & database
  const [deletedSiteCodes, setDeletedSiteCodes] = useState<Set<string>>(() => loadDeletedSiteCodes());

  // Live WE records and site codes from Supabase cloud database
  const {
    records: weCentralRecords,
    loading: weRecordsLoading,
    refetch: refetchWeRecords,
    updateOrAddRecordLocally,
    removeRecordLocally: _removeRecordLocally,
    removeRecordsLocally,
  } = useWeRecords();
  const {
    codes: weCentralCodes,
    loading: weCodesLoading,
    refetch: refetchWeCodes,
    addCodeLocally
  } = useWeSiteCodes();

  // Live Orange records from Orange API
  const {
    orangeRecords,
    orangeSites,
    saveOrangeRecord,
    deleteOrangeRecord,
    deleteOrangeRecordsBulk,
    bulkImportOrangeRecords,
    refetchOrangeRecords,
  } = useOrangeAPI();

  const hasGlobalAccess = useMemo(() => hasGlobalSectorAccess(user), [user]);
  const allowedSectorsList = useMemo(() => getUserAllowedSectors(user), [user]);

  const filterByUserScope = useCallback(
    <T,>(items: T[]): T[] => {
      if (!user) return [];
      if (hasGlobalAccess) return items;
      return items.filter((item) => isRecordInAllowedSectors(allowedSectorsList, item));
    },
    [user, hasGlobalAccess, allowedSectorsList]
  );

  // Instant handler for adding/editing records with immediate local state reflection
  const handleWeRecordSaved = useCallback(async (savedRecord: WeRecord) => {
    const recordToSave = { ...savedRecord };
    if (user && !hasGlobalAccess && user.sector && user.sector !== 'ALL') {
      const check = checkMutationPermission('edit', recordToSave);
      if (!check.allowed) {
        setToastMessage(`⛔ ${check.reason}`);
        return;
      }
      recordToSave['Exc sector'] = user.sector;
      recordToSave['Sectores'] = user.sector;
      recordToSave['Exc Sectores'] = user.sector;
    }
    updateOrAddRecordLocally(recordToSave);
    const code = recordToSave['site code'] || (recordToSave as any).site_code;
    if (code) {
      addCodeLocally(code);
      setDeletedSiteCodes((prev) => {
        const next = new Set(prev);
        next.delete(String(code).trim().toUpperCase());
        persistDeletedSiteCodes(next);
        return next;
      });
      await removeCloudDeletedCode(code);
    }
    setToastMessage(`تم حفظ بيانات الموقع (${code || ''}) بنجاح في قاعدة البيانات وتحديث الموقف العام ✅`);
  }, [user, hasGlobalAccess, checkMutationPermission, updateOrAddRecordLocally, addCodeLocally]);

  // Robust deletion handler with immediate optimistic removal & Supabase delete
  const handleDeleteSite = useCallback(
    async (siteOrCode: SiteRecord | string) => {
      const siteCode = typeof siteOrCode === 'string' ? siteOrCode : siteOrCode.siteCode;
      const siteId = typeof siteOrCode === 'string' ? siteOrCode : (siteOrCode.id || siteOrCode.siteCode);
      const siteName = typeof siteOrCode === 'string' ? siteOrCode : (siteOrCode.siteName || siteCode);

      if (!hasGlobalAccess) {
        const targetObj =
          typeof siteOrCode === 'object'
            ? siteOrCode
            : liveWeSites.find((s) => String(s?.siteCode || '').trim().toUpperCase() === String(siteCode || '').trim().toUpperCase()) ||
            weCentralRecords.find((r) => String(r?.['site code'] || r?.['Site code'] || '').trim().toUpperCase() === String(siteCode || '').trim().toUpperCase());
        const perm = checkMutationPermission('delete', targetObj);
        if (!perm.allowed) {
          setToastMessage(`⛔ ${perm.reason}`);
          return false;
        }
      }

      try {
        // 1. Optimistic instant local removal & cloud deleted codes persistence
        setDeletedSiteCodes((prev) => {
          const next = new Set(prev);
          if (siteCode) next.add(String(siteCode).trim().toUpperCase());
          if (siteId) next.add(String(siteId).trim().toUpperCase());
          persistDeletedSiteCodes(next);
          return next;
        });
        _removeRecordLocally(siteCode);
        if (siteId && siteId !== siteCode) {
          _removeRecordLocally(siteId);
        }

        await addCloudDeletedCodes([siteCode, siteId].filter(Boolean) as string[]);

        // 2. Database cloud deletion
        const res = await deleteRecord(siteId || siteCode);
        if (res.success) {
          setToastMessage(`تم حذف وإلغاء الموقع (${siteCode} - ${siteName}) بنجاح من قاعدة البيانات ✅`);
          return true;
        } else {
          setToastMessage(`فشل حذف الموقع من السحابة: ${res.error || 'خطأ غير معروف'}`);
          return false;
        }
      } catch (err: any) {
        setToastMessage(`خطأ أثناء حذف الموقع: ${err?.message || 'فشل الاتصال'}`);
        return false;
      }
    },
    [_removeRecordLocally]
  );

  // Submenu handlers for Add / Edit / Delete by Operator when 'All Operators' is selected
  const handleAddByOperator = useCallback((operator: 'WE' | 'Vodafone' | 'Orange') => {
    if (operator === 'Orange') {
      setOrangeEditingSiteCode(undefined);
      setOrangeEditingRecord(null);
      setOrangeModalMode('add');
      setIsOrangeAddDataOpen(true);
    } else if (operator === 'Vodafone') {
      setVodafoneEditingSiteCode(undefined);
      setVodafoneEditingRecord(null);
      setVodafoneModalMode('add');
      setIsVodafoneAddDataOpen(true);
    } else {
      setEditingSiteCode(undefined);
      setEditingRecord(null);
      setWeModalMode('add');
      setIsWeAddDataOpen(true);
    }
  }, []);

  const handleEditByOperator = useCallback((operator: 'WE' | 'Vodafone' | 'Orange') => {
    if (operator === 'Orange') {
      setOrangeEditingSiteCode(undefined);
      setOrangeEditingRecord(null);
      setOrangeModalMode('edit');
      setIsOrangeAddDataOpen(true);
    } else if (operator === 'Vodafone') {
      setVodafoneEditingSiteCode(undefined);
      setVodafoneEditingRecord(null);
      setVodafoneModalMode('edit');
      setIsVodafoneAddDataOpen(true);
    } else {
      setEditingSiteCode(undefined);
      setEditingRecord(null);
      setWeModalMode('edit');
      setIsWeAddDataOpen(true);
    }
  }, []);

  const handleDeleteByOperator = useCallback((operator: 'WE' | 'Vodafone' | 'Orange') => {
    setQuickDeleteTargetCompany(operator);
    setIsQuickDeleteModalOpen(true);
  }, []);

  // Unified bulk deletion across all operators (WE, Vodafone, Orange, Etaha)
  const handleBulkDeleteSites = useCallback(async (rawSiteCodes: string[], forcedCompany?: string) => {
    if (!rawSiteCodes || rawSiteCodes.length === 0) return;

    // Clean codes
    const siteCodes = rawSiteCodes.map((c) => String(c).trim()).filter(Boolean);
    if (siteCodes.length === 0) return;

    if (!hasGlobalAccess) {
      const permCheck = checkMutationPermission('delete', allowedSectorsList[0] || '');
      if (!permCheck.allowed) {
        setToastMessage(`⛔ ${permCheck.reason}`);
        return;
      }
      const allLookup = [
        ...liveWeSites,
        ...vodafoneSites,
        ...orangeSites,
        ...etahaSites,
        ...tahawolSites,
      ];
      const outOfScope = siteCodes.find((code) => {
        const upper = code.toUpperCase();
        const bare = code.replace(/^(VDF-|ORG-|ORANGE-|ETAH-|DT-)/i, '').trim().toUpperCase();
        const foundRec = allLookup.find((s) => {
          const sc = String(s?.siteCode || '').trim().toUpperCase();
          return sc === upper || sc === bare;
        });
        return !foundRec || !isRecordInAllowedSectors(allowedSectorsList, foundRec);
      });
      if (outOfScope) {
        setToastMessage(`⛔ غير مصرح بحذف الموقع (${outOfScope}) لأنه خارج النطاق الجغرافي المسموح به لحسابك.`);
        return;
      }
    }

    // 1. Optimistic instant UI update & authoritative cloud deleted codes sync
    setDeletedSiteCodes((prev) => {
      const next = new Set(prev);
      siteCodes.forEach((c) => {
        next.add(c.toUpperCase());
        const bare = c.replace(/^(VDF-|ORG-|ORANGE-|ETAH-)/i, '').trim().toUpperCase();
        if (bare) next.add(bare);
      });
      persistDeletedSiteCodes(next);
      return next;
    });

    await addCloudDeletedCodes(siteCodes);

    try {
      const isAvailability = activeScope === 'ETAHA' || activeScope === 'AVAILABILITY';
      const isTahawol = activeScope === 'TAHAWOL';
      const targetCompany = forcedCompany || quickDeleteTargetCompany || (filters.company !== 'All' ? filters.company : undefined);

      const weCodes: string[] = [];
      const vdfCodes: string[] = [];
      const orgCodes: string[] = [];
      const etahaCodes: string[] = [];
      const tahawolCodes: string[] = [];

      // Build quick lookup maps
      const vdfLookup = new Set<string>();
      vodafoneSites.forEach((s) => {
        if (s.siteCode) vdfLookup.add(String(s.siteCode).trim().toUpperCase());
        if (s.id) vdfLookup.add(String(s.id).trim().toUpperCase());
      });

      const orgLookup = new Set<string>();
      orangeSites.forEach((s) => {
        if (s.siteCode) orgLookup.add(String(s.siteCode).trim().toUpperCase());
        if (s.id) orgLookup.add(String(s.id).trim().toUpperCase());
      });

      const etahaLookup = new Set<string>();
      etahaSites.forEach((s) => {
        if (s.siteCode) etahaLookup.add(String(s.siteCode).trim().toUpperCase());
        if (s.id) etahaLookup.add(String(s.id).trim().toUpperCase());
      });

      const tahawolLookup = new Set<string>();
      tahawolSites.forEach((s) => {
        if (s.siteCode) tahawolLookup.add(String(s.siteCode).trim().toUpperCase());
        if (s.id) tahawolLookup.add(String(s.id).trim().toUpperCase());
      });

      siteCodes.forEach((code) => {
        const upper = code.toUpperCase();
        const bare = code.replace(/^(VDF-|ORG-|ORANGE-|ETAH-|DT-)/i, '').trim().toUpperCase();

        if (isTahawol || upper.startsWith('DT-') || tahawolLookup.has(upper) || tahawolLookup.has(bare)) {
          tahawolCodes.push(code);
        } else if (isAvailability || targetCompany === 'Availability' || targetCompany === 'الإتاحة' || upper.startsWith('ETAH-') || etahaLookup.has(upper) || etahaLookup.has(bare)) {
          etahaCodes.push(code);
        } else if (targetCompany === 'Vodafone' || upper.startsWith('VDF-') || vdfLookup.has(upper) || vdfLookup.has(bare)) {
          vdfCodes.push(code);
        } else if (targetCompany === 'Orange' || upper.startsWith('ORG-') || upper.startsWith('ORANGE-') || orgLookup.has(upper) || orgLookup.has(bare)) {
          orgCodes.push(code);
        } else {
          weCodes.push(code);
        }
      });

      // Execute in parallel across respective operators
      const tasks: Promise<any>[] = [];

      if (tahawolCodes.length > 0) {
        tasks.push(
          deleteTahawolRecordsBulk(tahawolCodes)
            .then(() => refetchTahawolRecords(true))
            .catch((e) => console.error('Tahawol bulk delete error:', e))
        );
      }
      if (etahaCodes.length > 0) {
        tasks.push(
          deleteEtahaRecordsBulk(etahaCodes)
            .then(() => refetchEtahaRecords(true))
            .catch((e) => console.error('Etaha bulk delete error:', e))
        );
      }
      if (vdfCodes.length > 0) {
        tasks.push(
          deleteVodafoneRecordsBulk(vdfCodes)
            .then(() => refetchVodafoneRecords(true))
            .catch((e) => console.error('Vodafone bulk delete error:', e))
        );
      }
      if (orgCodes.length > 0) {
        tasks.push(
          deleteOrangeRecordsBulk(orgCodes)
            .then(() => refetchOrangeRecords(true))
            .catch((e) => console.error('Orange bulk delete error:', e))
        );
      }
      if (weCodes.length > 0) {
        removeRecordsLocally(weCodes);
        tasks.push(
          deleteRecordsBulk(weCodes)
            .then(() => Promise.all([refetchWeRecords(false, true), refetchWeCodes(true)]))
            .catch((e) => console.error('WE bulk delete error:', e))
        );
      }

      await Promise.allSettled(tasks);
      setToastMessage(`تم حذف ${siteCodes.length} موقع/مشروع بنجاح من قاعدة البيانات وتحديث النظام فورياً ✅`);
    } catch (err: any) {
      console.error('Error during bulk deletion:', err);
      setToastMessage(`حدث خطأ أثناء حذف بعض المواقع: ${err?.message || ''}`);
    }
  }, [
    activeScope,
    quickDeleteTargetCompany,
    filters.company,
    vodafoneSites,
    orangeSites,
    etahaSites,
    tahawolSites,
    deleteTahawolRecordsBulk,
    refetchTahawolRecords,
    deleteEtahaRecordsBulk,
    refetchEtahaRecords,
    deleteVodafoneRecordsBulk,
    refetchVodafoneRecords,
    deleteOrangeRecordsBulk,
    refetchOrangeRecords,
    deleteRecordsBulk,
    removeRecordsLocally,
    refetchWeRecords,
    refetchWeCodes,
  ]);

  // Convert live Supabase WE records merged on top of WE_EXCEL_SITES baseline so adding/updating
  // single cloud records increments live counts without dropping remaining baseline WE sites.
  const liveWeSites = useMemo<SiteRecord[]>(() => {
    return mergeWeBaselineAndCloudSites(
      WE_EXCEL_SITES,
      weCentralRecords || [],
      deletedSiteCodes,
      mapWeRecordToSiteRecord
    );
  }, [weCentralRecords, deletedSiteCodes]);

  // Combined FTTS dataset: WE (1029 sites) + Vodafone (699 sites) + Orange (480 sites) = Total FTTS Plan (2208 sites)
  const combinedFttsSites = useMemo<SiteRecord[]>(() => {
    // 1. All WE sites (from master plan)
    const weSites = liveWeSites.map((s) => ({ ...s, company: 'WE' as const }));

    // 2. Official Vodafone Sites (699 sites from official FTTS master plan)
    const vdfSites = (deletedSiteCodes.size === 0
      ? vodafoneSites
      : vodafoneSites.filter((s) => {
        const c = String(s?.siteCode || '').trim().toUpperCase();
        const id = String(s?.id || '').trim().toUpperCase();
        return !deletedSiteCodes.has(c) && !deletedSiteCodes.has(id);
      })
    ).map((s) => ({
      ...s,
      company: 'Vodafone' as const,
    }));

    // 3. Official Orange Sites (480 sites from official Orange network report)
    const orgSites = (deletedSiteCodes.size === 0
      ? orangeSites
      : orangeSites.filter((s) => {
        const c = String(s?.siteCode || '').trim().toUpperCase();
        const id = String(s?.id || '').trim().toUpperCase();
        return !deletedSiteCodes.has(c) && !deletedSiteCodes.has(id);
      })
    ).map((s) => ({
      ...s,
      company: 'Orange' as const,
    }));

    // Total FTTS Plan = WE (1029) + Vodafone (699) + Orange (480) = 2208 sites
    return [...weSites, ...vdfSites, ...orgSites];
  }, [liveWeSites, vodafoneSites, orangeSites, deletedSiteCodes]);

  const [donutResetKey, setDonutResetKey] = useState(0);
  const [isDetailsModalOpen, setIsDetailsModalOpen] = useState(false);
  const [modalFilterStatus, setModalFilterStatus] = useState<string | undefined>(undefined);
  // View mode toggle for Overall Sites Execution Status: 'graphical' (Donut + Summary Table) vs 'executive' (Detailed Rollout Report)
  const [executionViewMode, setExecutionViewMode] = useState<'graphical' | 'executive'>('graphical');
  const [isExportingImage, setIsExportingImage] = useState(false);
  const executionSectionRef = useRef<HTMLDivElement>(null);

  const handleExportChartImage = useCallback(async () => {
    if (!executionSectionRef.current) return;
    setIsExportingImage(true);
    try {
      const dataUrl = await toPng(executionSectionRef.current, {
        quality: 0.98,
        pixelRatio: 2,
        backgroundColor: '#ffffff',
        filter: (node: HTMLElement) => {
          if (node?.id === 'btn-export-chart-image') return false;
          return true;
        },
      });

      const link = document.createElement('a');
      const filename = executionViewMode === 'executive'
        ? `Executive_Rollout_Report_${new Date().toISOString().slice(0, 10)}.png`
        : `Execution_Status_Chart_${new Date().toISOString().slice(0, 10)}.png`;
      link.download = filename;
      link.href = dataUrl;
      link.click();
      setToastMessage('تم تحميل الرسم البياني بنجاح كصورة عالية الدقة 📸');
    } catch (err) {
      console.error('Failed to export chart image:', err);
      setToastMessage('حدث خطأ أثناء تصدير الصورة، يرجى المحاولة مرة أخرى');
    } finally {
      setIsExportingImage(false);
    }
  }, [executionViewMode]);

  // Active base dataset according to selected project scope
  const currentScopeData = useMemo(() => {
    const liveEtaha = deletedSiteCodes.size === 0
      ? etahaSites
      : etahaSites.filter((s) => {
        const c = String(s?.siteCode || '').trim().toUpperCase();
        const id = String(s?.id || '').trim().toUpperCase();
        return !deletedSiteCodes.has(c) && !deletedSiteCodes.has(id);
      });

    const liveTahawol = deletedSiteCodes.size === 0
      ? tahawolSites
      : tahawolSites.filter((s) => {
        const c = String(s?.siteCode || '').trim().toUpperCase();
        const id = String(s?.id || '').trim().toUpperCase();
        return !deletedSiteCodes.has(c) && !deletedSiteCodes.has(id);
      });

    switch (activeScope) {
      case 'FTTS':
        return combinedFttsSites;
      case 'AVAILABILITY':
      case 'ETAHA':
        return liveEtaha;
      case 'TAHAWOL':
        return liveTahawol;
      case 'UPLOADED':
        return uploadedSites.length > 0 ? uploadedSites : combinedFttsSites;
      default:
        return combinedFttsSites;
    }
  }, [activeScope, uploadedSites, combinedFttsSites, etahaSites, tahawolSites, deletedSiteCodes]);

  // Apply Strict Role-Based Access Control (RBAC):
  // - Admin: All sectors appear in the dashboard
  // - Specific Sector (e.g. Planning, Operations, or geographical sector):
  //   ONLY data belonging to that sector appears; all other sectors are strictly hidden and blocked!
  const authorizedScopeData = useMemo(() => {
    if (!user) return [];
    let base = currentScopeData;
    if (deletedSiteCodes.size > 0) {
      base = base.filter((s) => {
        const c = String(s?.siteCode || '').trim().toUpperCase();
        const id = String(s?.id || '').trim().toUpperCase();
        return !deletedSiteCodes.has(c) && !deletedSiteCodes.has(id);
      });
    }
    if (user.role === 'admin' || user.sector === 'ALL' || (Array.isArray(user.allowedSectors) && user.allowedSectors.includes('ALL'))) {
      return base;
    }
    const allowedList = Array.isArray(user.allowedSectors) && user.allowedSectors.length > 0
      ? user.allowedSectors
      : [user.sector];
    return base.filter((site) => isRecordInAllowedSectors(allowedList, site));
  }, [currentScopeData, user, deletedSiteCodes]);

  // Keep customDetailsModal rows live-synced with authorizedScopeData so edits made from
  // "جدول حصر الموقف والمسارات" -> "متعذرات" -> Edit immediately update the open SiteDetailsModal.
  const resolvedCustomDetailsSites = useMemo<SiteRecord[] | null>(() => {
    if (!customDetailsModal) return null;
    const liveByKey = new Map<string, SiteRecord>();
    const liveByCode = new Map<string, SiteRecord>();
    for (const s of authorizedScopeData) {
      const code = String(s?.siteCode || '').trim().toUpperCase();
      if (!code) continue;
      const comp = String(s?.company || '').trim().toUpperCase();
      liveByKey.set(`${comp}::${code}`, s);
      if (!liveByCode.has(code)) liveByCode.set(code, s);
    }
    return customDetailsModal.sites.map((snap) => {
      const code = String(snap?.siteCode || '').trim().toUpperCase();
      const comp = String(snap?.company || '').trim().toUpperCase();
      return liveByKey.get(`${comp}::${code}`) || liveByCode.get(code) || snap;
    });
  }, [customDetailsModal, authorizedScopeData]);

  // Matching sites for Quick Delete Modal
  const matchingDeleteSites = useMemo(() => {
    const q = (quickDeleteSearch || '').toLowerCase().trim();
    if (!q) return authorizedScopeData.slice(0, 30);
    return authorizedScopeData.filter((s) => {
      const code = String(s?.siteCode || '').toLowerCase();
      const name = String(s?.siteName || '').toLowerCase();
      const central = String(s?.central || '').toLowerCase();
      const sector = String(s?.sector || '').toLowerCase();
      return code.includes(q) || name.includes(q) || central.includes(q) || sector.includes(q);
    }).slice(0, 30);
  }, [authorizedScopeData, quickDeleteSearch]);

  const selectedDeleteSite = useMemo(() => {
    if (!quickDeleteSelectedCode) return null;
    const targetNorm = String(quickDeleteSelectedCode).trim().toUpperCase();
    return authorizedScopeData.find((s) => String(s?.siteCode || '').trim().toUpperCase() === targetNorm) || null;
  }, [authorizedScopeData, quickDeleteSelectedCode]);

  // Base dataset for interactive filtering (strictly scoped to selected operator/ministry)
  const baseFilterSites = useMemo(() => {
    if (filters.company && filters.company !== 'All') {
      if (activeScope === 'TAHAWOL') {
        return authorizedScopeData.filter((site) => {
          const sName = String(site?.siteName || '');
          const sCls = String(site?.classification || '');
          if (filters.company === 'الداخلية') return sName.includes('الداخلية') || sCls.includes('الداخلية');
          if (filters.company === 'العدل') return sName.includes('العدل') || sCls.includes('العدل');
          if (filters.company === 'الصحة') return sName.includes('الصحة') || sCls.includes('الصحة');
          return site?.company === filters.company;
        });
      }
      if (activeScope === 'ETAHA' || activeScope === 'AVAILABILITY') {
        return authorizedScopeData.filter((site) => {
          const sName = String(site?.siteName || '');
          const sCls = String(site?.classification || '');
          if (filters.company === 'التعليم') return sName.includes('التربية والتعليم') || sCls.includes('تعليم');
          if (filters.company === 'البنوك') return sName.includes('بنك') || sName.includes('مصرف') || sName.includes('الأهلي') || sName.includes('مصر');
          if (filters.company === 'الجمارك والضرائب') return sName.includes('جمارك') || sName.includes('ضرائب');
          return site?.company === filters.company;
        });
      }
      return authorizedScopeData.filter((s) => s?.company === filters.company);
    }
    return authorizedScopeData;
  }, [authorizedScopeData, filters.company, activeScope]);

  // WE Central Records scoped to user's sector(s)
  const authorizedWeCentralRecords = useMemo(() => {
    return filterByUserScope(weCentralRecords);
  }, [weCentralRecords, filterByUserScope]);

  const authorizedWeSites = useMemo(() => filterByUserScope(liveWeSites), [liveWeSites, filterByUserScope]);
  const authorizedOrangeSites = useMemo(() => filterByUserScope(orangeSites), [orangeSites, filterByUserScope]);
  const authorizedVodafoneSites = useMemo(() => filterByUserScope(vodafoneSites), [vodafoneSites, filterByUserScope]);
  const authorizedEtahaSites = useMemo(() => filterByUserScope(etahaSites), [etahaSites, filterByUserScope]);
  const authorizedTahawolSites = useMemo(() => filterByUserScope(tahawolSites), [tahawolSites, filterByUserScope]);

  // WE Site Codes scoped to user's sector(s)
  const authorizedWeCodes = useMemo(() => {
    if (!user) return [];
    if (hasGlobalAccess) {
      const merged = new Set<string>(liveWeSites.map((s) => s.siteCode).filter(Boolean));
      (weCentralCodes || []).forEach((c) => {
        if (c) merged.add(c);
      });
      return Array.from(merged).sort();
    }
    return [...new Set(authorizedWeSites.map((s) => s.siteCode).filter(Boolean))].sort();
  }, [weCentralCodes, liveWeSites, authorizedWeSites, user, hasGlobalAccess]);

  // Dynamic filter application across authorized scope (Supports Multi-Select & Search)
  const filteredSites = useMemo(() => {
    const activeStatuses = toFilterArray(filters.status);
    const activeSectors = toFilterArray(filters.sector);
    const activeGeneralAdmins = toFilterArray(filters.generalAdmin);
    const activeSubSectors = toFilterArray(filters.subSector);
    const activeCompetentAdmins = toFilterArray(filters.competentAdmin);
    const activeClassifications = toFilterArray(filters.classification);
    const activeObstacles = toFilterArray(filters.obstacleReason);
    const searchQuery = (filters.searchQuery || '').toLowerCase().trim();

    return authorizedScopeData.filter((site) => {
      if (!site) return false;
      // 1. Company / Category Filter
      if (filters.company !== 'All') {
        if (activeScope === 'FTTS') {
          if (site.company !== filters.company) return false;
        } else if (activeScope === 'ETAHA' || activeScope === 'AVAILABILITY') {
          // Filter by client category or classification
          const sName = String(site.siteName || '');
          const sCls = String(site.classification || '');
          if (filters.company === 'التعليم' && !sName.includes('التربية والتعليم') && !sCls.includes('تعليم')) return false;
          if (filters.company === 'البنوك' && !sName.includes('بنك') && !sName.includes('مصرف') && !sName.includes('الأهلي') && !sName.includes('مصر')) return false;
          if (filters.company === 'الجمارك والضرائب' && !sName.includes('جمارك') && !sName.includes('ضرائب')) return false;
        } else if (activeScope === 'TAHAWOL') {
          // Filter by ministry
          const sName = String(site.siteName || '');
          const sCls = String(site.classification || '');
          if (filters.company === 'الداخلية' && !sName.includes('الداخلية') && !sCls.includes('الداخلية')) return false;
          if (filters.company === 'العدل' && !sName.includes('العدل') && !sCls.includes('العدل')) return false;
          if (filters.company === 'الصحة' && !sName.includes('الصحة') && !sCls.includes('الصحة')) return false;
        } else if (site.company !== filters.company) {
          return false;
        }
      }

      // 2. Status / Exact Excel Classification Filter (Multi-Select)
      if (activeStatuses.length > 0) {
        const siteCat = getSiteClassification(site);
        const siteStatus = String(site.status || '').trim();
        const siteCls = String(site.classification || '').trim();

        const match = activeStatuses.some((fs) => {
          if (activeScope === 'ETAHA' || activeScope === 'AVAILABILITY') {
            if (fs === 'تم الانتهاء داخلي') {
              return isEtahaInternalDone(site);
            }
            if (fs === 'تم الانتهاء خارجي') {
              return isEtahaExternalDone(site);
            }
            if (fs === 'الموقف العام') {
              return isEtahaBothPathsDone(site);
            }
            if (fs === 'تم التسليم') {
              return isEtahaDelivered(site);
            }
          }
          if (activeScope === 'TAHAWOL') {
            if (fs === 'تم التنفيذ خارجي') {
              return isTahawolExternalDone(site);
            }
            if (fs === 'تم التنفيذ داخلي') {
              return isTahawolInternalDone(site);
            }
            if (
              fs === 'تم الانتهاء (خارجي + داخلي)' ||
              fs === 'الموقف العام' ||
              fs === 'تم التسليم تحول' ||
              fs === 'تم التسليم'
            ) {
              return isDigitalTransformationOverallDone(site);
            }
          }
          if (fs === 'جاري كهربي') {
            return siteCat === 'جاري العمل' && isElectricalInProgressSite(site);
          }
          if (fs === 'جاري مدني') {
            return siteCat === 'جاري العمل' && !isElectricalInProgressSite(site);
          }
          if (fs === 'متعذرات' || fs === 'متعذر') {
            return siteCat === 'متعذر' || siteStatus === 'متعذرات' || siteStatus === 'متعذر' || siteCls === 'متعذرات' || siteCls === 'متعذر';
          }
          if (siteCat === fs || siteStatus === fs || siteCls === fs) return true;
          const fsKey = getClassificationGroupingKey(fs);
          if (fsKey && (getClassificationGroupingKey(siteCat) === fsKey || getClassificationGroupingKey(siteStatus) === fsKey || getClassificationGroupingKey(siteCls) === fsKey)) {
            return true;
          }
          if (fs === 'المكتمل' || fs === 'Completed') return isClassificationCompleted(siteCat);
          if (fs === 'متعذر / معوقات' || fs === 'Blocked / On Hold') return isClassificationBlocked(siteCat);
          return false;
        });
        if (!match) return false;
      }

      // 3. Expected Date Filter
      if (filters.expectedDate) {
        const expIso = resolveExpectedDateIso(site);
        if (!expIso || expIso > filters.expectedDate) return false;
      }

      // 4. Sector Multi-Select Filter
      if (activeSectors.length > 0) {
        const matchSector = activeSectors.some((sec) =>
          doesSiteMatchFilterSector(site, sec, activeScope)
        );
        if (!matchSector) return false;
      }

      // 5. General Admin Multi-Select Filter
      if (activeGeneralAdmins.length > 0) {
        const ga = String(site.generalAdmin || site.rawRecord?.['الادارة العامة المنفذة'] || site.rawRecord?.['الادارة العامة لتنفيذ الشبكات'] || site.rawRecord?.['الادارة العامة للتنفيذ'] || site.rawRecord?.['الادارة العامة للمنطقة'] || site.rawRecord?.['الإدارة العامة'] || site.rawRecord?.['الإدارة العامة للتنفيذ'] || '').replace(/\s+/g, ' ').trim();
        const normGa = normalizeTahawolAdminKey(ga);
        if (!activeGeneralAdmins.some((aga) => normalizeTahawolAdminKey(aga) === normGa || aga === ga)) return false;
      }

      // 5.5 SubSector / الإدارة المختصة Filter (Orange Multi-Select)
      if (activeSubSectors.length > 0) {
        const sub = String(site.subSector || site.rawRecord?.['الإدارة المختصة'] || '').trim();
        if (!activeSubSectors.includes(sub)) return false;
      }

      // 6. Competent Admin Multi-Select Filter
      if (activeCompetentAdmins.length > 0) {
        const ca = String(site.competentAdmin || site.rawRecord?.['ادارة التنفيذ'] || site.rawRecord?.['ادارة التنفيذ الفرعية'] || site.rawRecord?.['اداره التنفيذ المختصة'] || site.rawRecord?.['ادارة التنفيذ المختصة'] || site.rawRecord?.['إدارة التنفيذ المختصة'] || site.rawRecord?.['المنطقة'] || site.rawRecord?.['إدارة المنطقة'] || '').replace(/\s+/g, ' ').trim();
        const normCa = normalizeTahawolAdminKey(ca);
        if (!activeCompetentAdmins.some((aca) => normalizeTahawolAdminKey(aca) === normCa || aca === ca)) return false;
      }

      // 7. Central / Exchange Filter
      if (filters.central && String(site.central || '').trim() !== String(filters.central).trim()) {
        return false;
      }

      // 8. Classification Multi-Select Filter
      if (activeClassifications.length > 0) {
        const siteCat = getSiteClassification(site);
        const matchCls = activeClassifications.some((fc) =>
          doesSiteMatchClassificationFilter(site, fc, siteCat)
        );
        if (!matchCls) return false;
      }

      // 9. Obstacle Reason Multi-Select Filter
      if (activeObstacles.length > 0) {
        const rawObs = String(site.obstacleReason || site.rawRecord?.['اسباب التعّذر'] || site.rawRecord?.['اسباب التعذر'] || site.rawRecord?.['نوع المعوق المدني'] || site.rawRecord?.['الملاحظات'] || '').replace(/\s+/g, ' ').trim();
        const obs = site.company === 'WE' ? normalizeWeObstacleReason(rawObs) : rawObs;
        const normObs = normalizeArabicClassificationText(obs);
        if (!activeObstacles.some((ao) => {
          const targetObs = site.company === 'WE' ? normalizeWeObstacleReason(ao) : ao;
          return targetObs === obs || normalizeArabicClassificationText(targetObs) === normObs;
        })) return false;
      }

      // 10. Quick Site Search Query (Normalized Site Code/Key, Site Name, Central, Sector, Notes)
      if (searchQuery) {
        if (!matchesSiteSearchQuery(site, searchQuery)) return false;
      }

      // 11. Etaha & Tahawol: 3 Classification Axes & Execution Responsibility
      if (activeScope === 'ETAHA' || activeScope === 'AVAILABILITY' || activeScope === 'TAHAWOL') {
        const activeResponsibilities = toFilterArray(filters.executionResponsibility);
        if (activeResponsibilities.length > 0) {
          const resp = String(site.executionResponsibility || site.responsibility || site.rawRecord?.['مسئوليه التنفيذ'] || site.rawRecord?.['مسؤولية التنفيذ'] || '').replace(/\s+/g, ' ').trim();
          const normResp = normalizeArabicText(resp);
          if (!activeResponsibilities.some((ar) => normalizeArabicText(ar) === normResp || ar === resp)) return false;
        }

        const activeExts = toFilterArray(filters.externalPath);
        if (activeExts.length > 0) {
          const rawExt = String(site.externalPath || site.rawRecord?.['المسار الخارجي'] || '').trim();
          const normExt = (rawExt === 'تعذر' || rawExt === 'متعذرات' || rawExt === 'متعذر') ? 'متعذر' : rawExt;
          const matches = activeExts.some((ae) => {
            const normAe = (ae === 'تعذر' || ae === 'متعذرات' || ae === 'متعذر') ? 'متعذر' : ae;
            return normAe === normExt;
          });
          if (!matches) return false;
        }

        const activeInts = toFilterArray(filters.internalPath);
        if (activeInts.length > 0) {
          const siteInt = normalizeEtahaInternalPath(String(site.internalPath || site.rawRecord?.['المسار الداخلى'] || site.rawRecord?.['المسار الداخلي'] || site.rawRecord?.['موقف اللحامات'] || '').trim());
          if (!activeInts.some((ai) => normalizeEtahaInternalPath(ai) === siteInt)) return false;
        }

        const activeExcels = toFilterArray(filters.excelStatus);
        if (activeExcels.length > 0) {
          const rawExcel = String(site.excelStatus || site.classification || site.rawRecord?.['التصنيف'] || '').trim();
          const normExcel = (rawExcel === 'تعذر' || rawExcel === 'متعذرات' || rawExcel === 'متعذر') ? 'متعذر' : rawExcel;
          const matches = activeExcels.some((ae) => {
            const normAe = (ae === 'تعذر' || ae === 'متعذرات' || ae === 'متعذر') ? 'متعذر' : ae;
            return normAe === normExcel;
          });
          if (!matches) return false;
        }

        const activeDels = toFilterArray(filters.deliveryStatus);
        if (activeDels.length > 0) {
          const siteDel = normalizeEtahaDeliveryStatus(String(site.deliveryStatus || site.deliveryArea || site.rawRecord?.['موقف التسليم'] || '').trim());
          if (!activeDels.some((ad) => normalizeEtahaDeliveryStatus(ad) === siteDel)) return false;
        }
      }

      // Universal: Special Target Filter (Works across FTTS WE, Vodafone, Orange, All and Availability)
      if (filters.specialTarget === true || filters.specialTarget === 'true' || filters.specialTarget === 'special') {
        if (!isWeSpecialTarget(site)) return false;
      }

      // Digital Transformation ONLY: Follow-Up Group / Multi-Tag Filter
      if (activeScope === 'TAHAWOL') {
        const activeTags = toFilterArray(filters.tags);
        if (activeTags.length > 0) {
          const siteTags = (site.tags || []).map((t) => String(t || '').trim().toLowerCase());
          const hasMatch = activeTags.some((at) => siteTags.includes(String(at || '').trim().toLowerCase()));
          if (!hasMatch) return false;
        }
      }

      return true;
    });
  }, [authorizedScopeData, filters, activeScope]);

  // Compute status breakdown table and donut chart data (strictly based on the exact classifications present in the uploaded Excel data)
  const statusSummaries = useMemo(() => {
    if (filters.company === 'WE' || filters.company === 'Orange') {
      const isOrangeView = filters.company === 'Orange';
      const totalSites = filteredSites.length || 1;
      const countMap = new Map<string, { count: number; links: number }>();
      filteredSites.forEach((site) => {
        let category = getSiteClassification(site);
        if (!category || category === 'غير محدد') return;
        if (isOrangeView && category === 'تم التشغيل فايبر') {
          category = 'تم الانتهاء';
        } else if (category === 'تم مدني') {
          category = 'جاري كهربي';
        } else if (category === 'جاري العمل') {
          category = isElectricalInProgressSite(site) ? 'جاري كهربي' : 'جاري مدني';
        } else if (isOrangeView && category === 'متعذر') {
          category = 'متعذرات';
        }
        const entry = countMap.get(category) || { count: 0, links: 0 };
        entry.count += 1;
        entry.links += (site.linksCount || 1);
        countMap.set(category, entry);
      });
      const sorted = Array.from(countMap.entries()).sort((a, b) => {
        const pDiff = getStatusDisplayPriority(a[0]) - getStatusDisplayPriority(b[0]);
        if (pDiff !== 0) return pDiff;
        return b[1].count - a[1].count;
      });
      return sorted.map(([category, data], index) => {
        const percentage = Number(((data.count / totalSites) * 100).toFixed(1));
        const config = getDynamicStatusConfig(category, index);
        return {
          status: category,
          statusEn: config.en,
          sitesCount: data.count,
          linksCount: data.links,
          percentage,
          color: config.color,
          badgeBg: config.bgLight,
          borderColor: config.border,
        };
      });
    }
    return calculateStatusSummaries(filteredSites);
  }, [filteredSites, filters.company]);

  // Scope dataset for KPI cards & Status Tabs (scoped to sector/admin/search, without status filter so tabs reflect active distribution)
  const kpiScopeSites = useMemo(() => {
    const activeSectors = toFilterArray(filters.sector);
    const activeGeneralAdmins = toFilterArray(filters.generalAdmin);
    const activeSubSectors = toFilterArray(filters.subSector);
    const activeCompetentAdmins = toFilterArray(filters.competentAdmin);
    const activeClassifications = toFilterArray(filters.classification);
    const activeObstacles = toFilterArray(filters.obstacleReason);
    const searchQuery = (filters.searchQuery || '').toLowerCase().trim();

    return authorizedScopeData.filter((site) => {
      if (!site) return false;
      // 1. Company Filter
      if (filters.company !== 'All') {
        if (activeScope === 'FTTS') {
          if (site.company !== filters.company) return false;
        } else if (activeScope === 'ETAHA' || activeScope === 'AVAILABILITY') {
          const sName = String(site.siteName || '');
          const sCls = String(site.classification || '');
          if (filters.company === 'التعليم' && !sName.includes('التربية والتعليم') && !sCls.includes('تعليم')) return false;
          if (filters.company === 'البنوك' && !sName.includes('بنك') && !sName.includes('مصرف') && !sName.includes('الأهلي') && !sName.includes('مصر')) return false;
          if (filters.company === 'الجمارك والضرائب' && !sName.includes('جمارك') && !sName.includes('ضرائب')) return false;
        } else if (activeScope === 'TAHAWOL') {
          const sName = String(site.siteName || '');
          const sCls = String(site.classification || '');
          if (filters.company === 'الداخلية' && !sName.includes('الداخلية') && !sCls.includes('الداخلية')) return false;
          if (filters.company === 'العدل' && !sName.includes('العدل') && !sCls.includes('العدل')) return false;
          if (filters.company === 'الصحة' && !sName.includes('الصحة') && !sCls.includes('الصحة')) return false;
        } else if (site.company !== filters.company) {
          return false;
        }
      }
      // 2. Expected Date Filter
      if (filters.expectedDate) {
        const expIso = resolveExpectedDateIso(site);
        if (!expIso || expIso > filters.expectedDate) return false;
      }
      // 3. Sector Multi-Select Filter
      if (activeSectors.length > 0) {
        const matchSector = activeSectors.some((sec) =>
          doesSiteMatchFilterSector(site, sec, activeScope)
        );
        if (!matchSector) return false;
      }
      // 4. General Admin Multi-Select Filter
      if (activeGeneralAdmins.length > 0) {
        const ga = String(site.generalAdmin || site.rawRecord?.['الادارة العامة المنفذة'] || site.rawRecord?.['الادارة العامة لتنفيذ الشبكات'] || site.rawRecord?.['الادارة العامة للتنفيذ'] || site.rawRecord?.['الادارة العامة للمنطقة'] || site.rawRecord?.['الإدارة العامة'] || site.rawRecord?.['الإدارة العامة للتنفيذ'] || '').replace(/\s+/g, ' ').trim();
        const normGa = normalizeTahawolAdminKey(ga);
        if (!activeGeneralAdmins.some((aga) => normalizeTahawolAdminKey(aga) === normGa || aga === ga)) return false;
      }
      // 5. SubSector Multi-Select Filter
      if (activeSubSectors.length > 0) {
        const sub = String(site.subSector || site.rawRecord?.['الإدارة المختصة'] || '').trim();
        if (!activeSubSectors.includes(sub)) return false;
      }
      // 6. Competent Admin Multi-Select Filter
      if (activeCompetentAdmins.length > 0) {
        const ca = String(site.competentAdmin || site.rawRecord?.['ادارة التنفيذ'] || site.rawRecord?.['ادارة التنفيذ الفرعية'] || site.rawRecord?.['اداره التنفيذ المختصة'] || site.rawRecord?.['ادارة التنفيذ المختصة'] || site.rawRecord?.['إدارة التنفيذ المختصة'] || site.rawRecord?.['المنطقة'] || site.rawRecord?.['إدارة المنطقة'] || '').replace(/\s+/g, ' ').trim();
        const normCa = normalizeTahawolAdminKey(ca);
        if (!activeCompetentAdmins.some((aca) => normalizeTahawolAdminKey(aca) === normCa || aca === ca)) return false;
      }
      // 7. Central Filter
      if (filters.central && String(site.central || '').trim() !== String(filters.central).trim()) {
        return false;
      }
      // 7.5 Classification Multi-Select Filter
      if (activeClassifications.length > 0) {
        const siteCat = getSiteClassification(site);
        const matchCls = activeClassifications.some((fc) =>
          doesSiteMatchClassificationFilter(site, fc, siteCat)
        );
        if (!matchCls) return false;
      }
      // 8. Obstacle Reason Filter
      if (activeObstacles.length > 0) {
        const rawObs = String(site.obstacleReason || site.rawRecord?.['اسباب التعّذر'] || site.rawRecord?.['اسباب التعذر'] || site.rawRecord?.['نوع المعوق المدني'] || site.rawRecord?.['الملاحظات'] || '').replace(/\s+/g, ' ').trim();
        const obs = site.company === 'WE' ? normalizeWeObstacleReason(rawObs) : rawObs;
        const normObs = normalizeArabicClassificationText(obs);
        if (!activeObstacles.some((ao) => {
          const targetObs = site.company === 'WE' ? normalizeWeObstacleReason(ao) : ao;
          return targetObs === obs || normalizeArabicClassificationText(targetObs) === normObs;
        })) return false;
      }
      // 9. Quick Search Query
      if (searchQuery) {
        if (!matchesSiteSearchQuery(site, searchQuery)) return false;
      }

      // 10. Etaha & Tahawol: 3 Classification Axes & Execution Responsibility
      if (activeScope === 'ETAHA' || activeScope === 'AVAILABILITY' || activeScope === 'TAHAWOL') {
        const activeResponsibilities = toFilterArray(filters.executionResponsibility);
        if (activeResponsibilities.length > 0) {
          const resp = String(site.executionResponsibility || site.responsibility || site.rawRecord?.['مسئوليه التنفيذ'] || site.rawRecord?.['مسؤولية التنفيذ'] || '').replace(/\s+/g, ' ').trim();
          const normResp = normalizeArabicText(resp);
          if (!activeResponsibilities.some((ar) => normalizeArabicText(ar) === normResp || ar === resp)) return false;
        }

        const activeExts = toFilterArray(filters.externalPath);
        if (activeExts.length > 0) {
          const rawExt = String(site.externalPath || site.rawRecord?.['المسار الخارجي'] || '').trim();
          const normExt = (rawExt === 'تعذر' || rawExt === 'متعذرات' || rawExt === 'متعذر') ? 'متعذر' : rawExt;
          const matches = activeExts.some((ae) => {
            const normAe = (ae === 'تعذر' || ae === 'متعذرات' || ae === 'متعذر') ? 'متعذر' : ae;
            return normAe === normExt;
          });
          if (!matches) return false;
        }

        const activeInts = toFilterArray(filters.internalPath);
        if (activeInts.length > 0) {
          const siteInt = normalizeEtahaInternalPath(String(site.internalPath || site.rawRecord?.['المسار الداخلى'] || site.rawRecord?.['المسار الداخلي'] || site.rawRecord?.['موقف اللحامات'] || '').trim());
          if (!activeInts.some((ai) => normalizeEtahaInternalPath(ai) === siteInt)) return false;
        }

        const activeExcels = toFilterArray(filters.excelStatus);
        if (activeExcels.length > 0) {
          const rawExcel = String(site.excelStatus || site.classification || site.rawRecord?.['التصنيف'] || '').trim();
          const normExcel = (rawExcel === 'تعذر' || rawExcel === 'متعذرات' || rawExcel === 'متعذر') ? 'متعذر' : rawExcel;
          const matches = activeExcels.some((ae) => {
            const normAe = (ae === 'تعذر' || ae === 'متعذرات' || ae === 'متعذر') ? 'متعذر' : ae;
            return normAe === normExcel;
          });
          if (!matches) return false;
        }

        const activeDels = toFilterArray(filters.deliveryStatus);
        if (activeDels.length > 0) {
          const siteDel = normalizeEtahaDeliveryStatus(String(site.deliveryStatus || site.deliveryArea || site.rawRecord?.['موقف التسليم'] || '').trim());
          if (!activeDels.some((ad) => normalizeEtahaDeliveryStatus(ad) === siteDel)) return false;
        }
      }

      // Universal: Special Target Filter (Works across FTTS WE, Vodafone, Orange, All and Availability)
      if (filters.specialTarget === true || filters.specialTarget === 'true' || filters.specialTarget === 'special') {
        if (!isWeSpecialTarget(site)) return false;
      }

      // Digital Transformation ONLY: Follow-Up Group / Multi-Tag Filter (keeps KPI cards, Pie Chart, and Summary Table synced)
      if (activeScope === 'TAHAWOL') {
        const activeTags = toFilterArray(filters.tags);
        if (activeTags.length > 0) {
          const siteTags = (site.tags || []).map((t) => String(t || '').trim().toLowerCase());
          const hasMatch = activeTags.some((at) => siteTags.includes(String(at || '').trim().toLowerCase()));
          if (!hasMatch) return false;
        }
      }

      return true;
    });
  }, [authorizedScopeData, filters.company, filters.expectedDate, filters.sector, filters.generalAdmin, filters.subSector, filters.competentAdmin, filters.central, filters.classification, filters.obstacleReason, filters.searchQuery, filters.externalPath, filters.internalPath, filters.excelStatus, filters.deliveryStatus, filters.executionResponsibility, filters.specialTarget, filters.tags, activeScope]);

  // Unified Special Target count matching the EXACT active operator & filter scope
  // Guarantees the Special Target badge count ALWAYS equals the exact row count when opened/filtered
  const specialTargetBadgeCount = useMemo(() => {
    return kpiScopeSites.filter((s) => isWeSpecialTarget(s)).length;
  }, [kpiScopeSites]);

  // Active module label for dynamic modal & Pie Chart drill-down titles across all modules
  const activeModuleLabel = useMemo(() => {
    if (activeScope === 'ETAHA' || activeScope === 'AVAILABILITY') return 'الإتاحة المعتمدة';
    if (activeScope === 'TAHAWOL') return 'التحول الرقمي';
    if (filters.company === 'WE') return 'WE';
    if (filters.company === 'Vodafone') return 'Vodafone';
    if (filters.company === 'Orange') return 'Orange';
    return 'كافة المشغلين';
  }, [activeScope, filters.company]);

  // Reset active Pie Chart drill-down & breakdown modals when switching module/operator
  useEffect(() => {
    setWePieDrill(null);
    setWeSupportEntitiesCategory(null);
    setWeSectorAreaCategory(null);
  }, [activeScope, filters.company]);

  const weStalledReasonsBreakdown = useMemo(() => {
    const label = activeScope === 'FTTS' && filters.company === 'Orange' ? 'متعذرات' : 'متعذر';
    return buildReasonBreakdown(kpiScopeSites, label);
  }, [activeScope, filters.company, kpiScopeSites]);

  const weObstaclesReasonsBreakdown = useMemo(() => {
    return buildReasonBreakdown(kpiScopeSites, 'معوقات');
  }, [kpiScopeSites]);

  const weStalledSitesList = useMemo(() => {
    return kpiScopeSites.filter((s) => getSiteClassification(s) === 'متعذر');
  }, [kpiScopeSites]);

  const weObstaclesSitesList = useMemo(() => {
    return kpiScopeSites.filter((s) => getSiteClassification(s) === 'معوقات');
  }, [kpiScopeSites]);

  // Keep ALL classification rows visible in "جدول حصر الموقف والمسارات" & overall Pie Chart
  // across WE, Vodafone, Orange, All Operators, Availability (الإتاحة المعتمدة), and Digital Transformation
  // when clicking a status row (scoped to active Sector/Admin/Search filters via kpiScopeSites, without hiding sibling rows)
  const weFullStatusSummaries = useMemo(() => {
    const isWeView = activeScope === 'FTTS' && filters.company === 'WE';
    const isOrangeView = activeScope === 'FTTS' && filters.company === 'Orange';
    const isVodafoneView = activeScope === 'FTTS' && filters.company === 'Vodafone';

    if (isWeView || isOrangeView || isVodafoneView) {
      const totalSites = kpiScopeSites.length || 1;
      const countMap = new Map<string, { count: number; links: number }>();
      kpiScopeSites.forEach((site) => {
        let category = getSiteClassification(site);
        if (!category || category === 'غير محدد') return;
        if ((isOrangeView || isVodafoneView) && category === 'تم التشغيل فايبر') {
          category = 'تم الانتهاء';
        } else if (category === 'تم مدني') {
          category = 'جاري كهربي';
        } else if (category === 'جاري العمل') {
          category = isElectricalInProgressSite(site) ? 'جاري كهربي' : 'جاري مدني';
        } else if (isOrangeView && category === 'متعذر') {
          category = 'متعذرات';
        }
        const entry = countMap.get(category) || { count: 0, links: 0 };
        entry.count += 1;
        entry.links += (site.linksCount || 1);
        countMap.set(category, entry);
      });
      const sorted = Array.from(countMap.entries()).sort((a, b) => {
        const pDiff = getStatusDisplayPriority(a[0]) - getStatusDisplayPriority(b[0]);
        if (pDiff !== 0) return pDiff;
        return b[1].count - a[1].count;
      });
      return sorted.map(([category, data], index) => {
        const percentage = Number(((data.count / totalSites) * 100).toFixed(1));
        const config = getDynamicStatusConfig(category, index);
        return {
          status: category,
          statusEn: config.en,
          sitesCount: data.count,
          linksCount: data.links,
          percentage,
          color: config.color,
          badgeBg: config.bgLight,
          borderColor: config.border,
        };
      });
    }

    return calculateStatusSummaries(kpiScopeSites);
  }, [activeScope, filters.company, kpiScopeSites]);

  // Interactive Pie Chart Drill-Down for EVERY Status across WE, Vodafone, Orange, Availability & Digital Transformation:
  // - "متعذر"/"متعذرات" & "معوقات": Reason/Category -> Sector -> Area/Region
  // - All other statuses: Sector -> Area/Region
  const weCustomPieBreakdownMode = useMemo<CustomPieBreakdownMode | null>(() => {
    if (!wePieDrill) return null;

    const targetStatus = wePieDrill.status;
    const isUnfeasible = targetStatus === 'متعذر' || targetStatus === 'متعذرات';
    const isObs = targetStatus === 'معوقات' || targetStatus.includes('معوق');

    const activeSectorsList = toFilterArray(filters.sector);
    const scopeCenterLabel =
      activeSectorsList.length > 0
        ? `إجمالي: ${activeSectorsList.join(' • ')}`
        : user && user.role !== 'admin' && user.sector && user.sector !== 'ALL'
          ? `إجمالي: ${user.sector}`
          : 'إجمالي كافة القطاعات';

    const resetToOverall = () => {
      setWePieDrill(null);
      setFilters((prev) => ({ ...prev, status: '' }));
    };

    const palette = isObs
      ? ['#d97706', '#ea580c', '#6366f1', '#0284c7', '#10b981', '#8b5cf6', '#e11d48', '#64748b']
      : isUnfeasible
        ? ['#e11d48', '#f59e0b', '#6366f1', '#0ea5e9', '#10b981', '#8b5cf6', '#f97316', '#64748b']
        : ['#10b981', '#0284c7', '#6366f1', '#f59e0b', '#8b5cf6', '#14b8a6', '#e11d48', '#64748b'];

    // ── Branch A: "متعذر"/"متعذرات" & "معوقات" (3-Level: Reason/Category -> Sector -> Area) ──
    if (isUnfeasible || isObs) {
      const breakdown = isObs ? weObstaclesReasonsBreakdown : weStalledReasonsBreakdown;
      const kindTitle = isObs ? `معوقات ${activeModuleLabel}` : `متعذرات ${activeModuleLabel}`;
      const goToCategories = () => setWePieDrill({ status: targetStatus });

      // Level 1: Category / Reason Distribution
      if (!wePieDrill.selectedReason) {
        return {
          title: isObs ? `توزيع أسباب المعوقات (${kindTitle})` : `توزيع أسباب التعذر (${kindTitle})`,
          subtitle: isObs
            ? 'انقر على أي سبب معوق للتدرج إلى القطاعات ثم المناطق'
            : 'انقر على أي سبب تعذر للتدرج إلى القطاعات ثم المناطق',
          totalCount: breakdown.totalCount,
          centerSubtitle: scopeCenterLabel,
          centerHint: 'انقر على تصنيف للتدرج للقطاعات 🔍',
          slices: breakdown.items.map((item, idx) => ({
            id: item.reason,
            label: item.reason,
            count: item.count,
            percentage: item.percentage,
            color: palette[idx % palette.length],
            sites: item.sites,
          })),
          onReset: resetToOverall,
          breadcrumbs: [
            { label: 'الموقف العام', onClick: resetToOverall },
            { label: `${kindTitle} (التصنيفات)` },
          ],
          onSelectSlice: (slice) => {
            setWePieDrill({ status: targetStatus, selectedReason: slice.label });
          },
        };
      }

      const matchedReasonItem = breakdown.items.find((it) => it.reason === wePieDrill.selectedReason);
      const reasonSites = matchedReasonItem ? matchedReasonItem.sites : [];

      const sectorGroups = new Map<string, SiteRecord[]>();
      reasonSites.forEach((s) => {
        const sec = extractWeSectorLabel(s);
        const arr = sectorGroups.get(sec) || [];
        arr.push(s);
        sectorGroups.set(sec, arr);
      });
      const sortedSectors = Array.from(sectorGroups.entries()).sort((a, b) => b[1].length - a[1].length);

      // Level 2: Sectors Distribution for selected Reason/Category
      if (!wePieDrill.selectedSector) {
        const totalReasonSites = reasonSites.length;
        return {
          title: `توزيع القطاعات — ${wePieDrill.selectedReason}`,
          subtitle: `${kindTitle} • انقر على أي قطاع للتدرج إلى المناطق`,
          totalCount: totalReasonSites,
          centerSubtitle: wePieDrill.selectedReason,
          centerHint: 'انقر على قطاع للتدرج للمناطق 🔍',
          slices: sortedSectors.map(([secName, secSites], idx) => ({
            id: secName,
            label: secName,
            count: secSites.length,
            percentage: totalReasonSites > 0 ? Number(((secSites.length / totalReasonSites) * 100).toFixed(1)) : 0,
            color: palette[idx % palette.length],
            sites: secSites,
          })),
          onReset: resetToOverall,
          backActions: [{ label: '◀ رجوع للتصنيفات', onClick: goToCategories }],
          breadcrumbs: [
            { label: 'الموقف العام', onClick: resetToOverall },
            { label: kindTitle, onClick: goToCategories },
            { label: `${wePieDrill.selectedReason} (القطاعات)` },
          ],
          onSelectSlice: (slice) => {
            setWePieDrill({
              status: targetStatus,
              selectedReason: wePieDrill.selectedReason,
              selectedSector: slice.label,
            });
          },
        };
      }

      // Level 3: Areas / Regions Distribution for selected Reason + Sector
      const sectorSites = sectorGroups.get(wePieDrill.selectedSector) || [];
      const areaGroups = new Map<string, SiteRecord[]>();
      sectorSites.forEach((s) => {
        const area = extractWeAreaLabel(s);
        const arr = areaGroups.get(area) || [];
        arr.push(s);
        areaGroups.set(area, arr);
      });
      const sortedAreas = Array.from(areaGroups.entries()).sort((a, b) => b[1].length - a[1].length);
      const totalSectorSites = sectorSites.length;
      const goToSectors = () =>
        setWePieDrill({ status: targetStatus, selectedReason: wePieDrill.selectedReason });

      return {
        title: `توزيع المناطق — ${wePieDrill.selectedSector}`,
        subtitle: `${kindTitle} • ${wePieDrill.selectedReason} • انقر على أي منطقة لعرض المواقع`,
        totalCount: totalSectorSites,
        centerSubtitle: wePieDrill.selectedSector,
        centerHint: 'انقر على منطقة لعرض المواقع 🔍',
        slices: sortedAreas.map(([areaName, areaSites], idx) => ({
          id: areaName,
          label: areaName,
          count: areaSites.length,
          percentage: totalSectorSites > 0 ? Number(((areaSites.length / totalSectorSites) * 100).toFixed(1)) : 0,
          color: palette[idx % palette.length],
          sites: areaSites,
        })),
        onReset: resetToOverall,
        backActions: [
          { label: '◀ رجوع للقطاعات', onClick: goToSectors },
          { label: 'رجوع للتصنيفات', onClick: goToCategories },
        ],
        breadcrumbs: [
          { label: 'الموقف العام', onClick: resetToOverall },
          { label: kindTitle, onClick: goToCategories },
          { label: wePieDrill.selectedReason, onClick: goToSectors },
          { label: `${wePieDrill.selectedSector} (المناطق)` },
        ],
        onSelectSlice: (slice) => {
          setCustomDetailsModal({
            title: `${kindTitle} — ${wePieDrill.selectedReason} — ${wePieDrill.selectedSector} — ${slice.label}`,
            sites: slice.sites,
          });
          setIsDetailsModalOpen(true);
        },
      };
    }

    // ── Branch B: All Other WE Statuses (2-Level: Sectors -> Areas/Regions) ──
    const statusSites = kpiScopeSites.filter((s) => {
      const cat = getSiteClassification(s);
      if (targetStatus === 'جاري كهربي') {
        if (cat === 'تم مدني') return true;
        return cat === 'جاري العمل' && isElectricalInProgressSite(s);
      }
      if (targetStatus === 'جاري مدني') {
        return cat === 'جاري العمل' && !isElectricalInProgressSite(s);
      }
      return cat === targetStatus;
    });

    const sectorGroups = new Map<string, SiteRecord[]>();
    statusSites.forEach((s) => {
      const sec = extractWeSectorLabel(s);
      const arr = sectorGroups.get(sec) || [];
      arr.push(s);
      sectorGroups.set(sec, arr);
    });
    const sortedSectors = Array.from(sectorGroups.entries()).sort((a, b) => b[1].length - a[1].length);

    // Level 1: Sectors Distribution for selected Status
    if (!wePieDrill.selectedSector) {
      const totalStatusSites = statusSites.length;
      return {
        title: `توزيع القطاعات — ${targetStatus}`,
        subtitle: `مواقع (${targetStatus}) حسب القطاعات • انقر على أي قطاع للتدرج إلى المناطق`,
        totalCount: totalStatusSites,
        centerSubtitle: `${targetStatus} • ${scopeCenterLabel}`,
        centerHint: 'انقر على قطاع للتدرج للمناطق 🔍',
        slices: sortedSectors.map(([secName, secSites], idx) => ({
          id: secName,
          label: secName,
          count: secSites.length,
          percentage: totalStatusSites > 0 ? Number(((secSites.length / totalStatusSites) * 100).toFixed(1)) : 0,
          color: palette[idx % palette.length],
          sites: secSites,
        })),
        onReset: resetToOverall,
        breadcrumbs: [
          { label: 'الموقف العام', onClick: resetToOverall },
          { label: `${targetStatus} (القطاعات)` },
        ],
        onSelectSlice: (slice) => {
          setWePieDrill({ status: targetStatus, selectedSector: slice.label });
        },
      };
    }

    // Level 2: Areas / Regions Distribution for selected Status + Sector
    const sectorSites = sectorGroups.get(wePieDrill.selectedSector) || [];
    const areaGroups = new Map<string, SiteRecord[]>();
    sectorSites.forEach((s) => {
      const area = extractWeAreaLabel(s);
      const arr = areaGroups.get(area) || [];
      arr.push(s);
      areaGroups.set(area, arr);
    });
    const sortedAreas = Array.from(areaGroups.entries()).sort((a, b) => b[1].length - a[1].length);
    const totalSectorSites = sectorSites.length;
    const goToStatusSectors = () => setWePieDrill({ status: targetStatus });

    return {
      title: `توزيع المناطق — ${wePieDrill.selectedSector}`,
      subtitle: `${targetStatus} • انقر على أي منطقة لعرض المواقع`,
      totalCount: totalSectorSites,
      centerSubtitle: `${wePieDrill.selectedSector}`,
      centerHint: 'انقر على منطقة لعرض المواقع 🔍',
      slices: sortedAreas.map(([areaName, areaSites], idx) => ({
        id: areaName,
        label: areaName,
        count: areaSites.length,
        percentage: totalSectorSites > 0 ? Number(((areaSites.length / totalSectorSites) * 100).toFixed(1)) : 0,
        color: palette[idx % palette.length],
        sites: areaSites,
      })),
      onReset: resetToOverall,
      backActions: [{ label: '◀ رجوع للقطاعات', onClick: goToStatusSectors }],
      breadcrumbs: [
        { label: 'الموقف العام', onClick: resetToOverall },
        { label: targetStatus, onClick: goToStatusSectors },
        { label: `${wePieDrill.selectedSector} (المناطق)` },
      ],
      onSelectSlice: (slice) => {
        setCustomDetailsModal({
          title: `${targetStatus} — ${wePieDrill.selectedSector} — ${slice.label}`,
          sites: slice.sites,
        });
        setIsDetailsModalOpen(true);
      },
    };
  }, [activeModuleLabel, activeScope, filters.company, filters.sector, user, wePieDrill, weObstaclesReasonsBreakdown, weStalledReasonsBreakdown, kpiScopeSites]);

  const kpis: KpiData = useMemo(() => {
    const totalSites = kpiScopeSites.length;
    const totalLinks = kpiScopeSites.reduce((sum, s) => sum + (s.linksCount || 1), 0);

    const completedSites = kpiScopeSites.filter((s) => getSiteClassification(s) === 'تم الانتهاء').length;
    const fiberActiveSites = kpiScopeSites.filter((s) => getSiteClassification(s) === 'تم التشغيل فايبر').length;
    const civilDoneSites = kpiScopeSites.filter((s) => getSiteClassification(s) === 'تم مدني').length;
    const inProgressList = kpiScopeSites.filter((s) => getSiteClassification(s) === 'جاري العمل');
    const inProgressSites = inProgressList.length;
    const inProgressElectricalSites = inProgressList.filter(isElectricalInProgressSite).length;
    const inProgressCivilSites = inProgressSites - inProgressElectricalSites;
    const surveySites = kpiScopeSites.filter((s) => getSiteClassification(s) === 'جاري المعاينة').length;
    const permitsSites = kpiScopeSites.filter((s) => getSiteClassification(s) === 'جاري تصريح').length;
    const stalledSites = kpiScopeSites.filter((s) => getSiteClassification(s) === 'متعذر').length;
    const obstaclesSites = kpiScopeSites.filter((s) => getSiteClassification(s) === 'معوقات').length;

    const achieved = completedSites + fiberActiveSites + civilDoneSites;
    const completionRate = totalSites > 0
      ? Number(((achieved / totalSites) * 100).toFixed(1))
      : 0;

    return {
      totalSites,
      totalLinks,
      completedSites,
      fiberActiveSites,
      civilDoneSites,
      inProgressSites,
      inProgressCivilSites,
      inProgressElectricalSites,
      surveySites,
      permitsSites,
      stalledSites,
      obstaclesSites,
      plannedSites: surveySites,
      blockedSites: stalledSites + obstaclesSites,
      permitsCount: permitsSites,
      obstaclesCount: obstaclesSites,
      stalledCount: stalledSites,
      completionRate,
    };
  }, [kpiScopeSites]);

  // Compute Etaha KPI statistics (Total Sites, Internal Done, External Done, Delivered)
  const etahaKpis = useMemo(() => {
    return computeEtahaKpis(kpiScopeSites);
  }, [kpiScopeSites]);

  // Compute Digital Transformation (التحول الرقمي) KPI statistics
  const tahawolKpis = useMemo(() => {
    return computeTahawolKpis(kpiScopeSites);
  }, [kpiScopeSites]);

  // Digital Transformation ONLY: Live site count per tag within current authorized scope
  const tahawolTagCounts = useMemo(() => {
    const counts = new Map<string, number>();
    if (activeScope !== 'TAHAWOL') return counts;
    for (const s of authorizedScopeData) {
      const sTags = s.tags || [];
      for (const t of sTags) {
        const key = String(t || '').trim();
        if (!key) continue;
        counts.set(key, (counts.get(key) || 0) + 1);
      }
    }
    return counts;
  }, [activeScope, authorizedScopeData]);

  // FTTS Operator, Availability & Fiberization cards stats strictly scoped to user's allowed sector(s)
  const companyStats = useMemo(() => {
    const fttsScoped = filterByUserScope(combinedFttsSites);
    const weSitesScoped = fttsScoped.filter((s) => s.company === 'WE');
    const vodafoneSitesScoped = fttsScoped.filter((s) => s.company === 'Vodafone');
    const orangeSitesScoped = fttsScoped.filter((s) => s.company === 'Orange');

    const etahaScoped = authorizedEtahaSites.filter((s) =>
      deletedSiteCodes.size === 0
        ? true
        : !deletedSiteCodes.has(String(s?.siteCode || '').trim().toUpperCase()) &&
        !deletedSiteCodes.has(String(s?.id || '').trim().toUpperCase())
    );
    const tahawolScoped = authorizedTahawolSites.filter((s) =>
      deletedSiteCodes.size === 0
        ? true
        : !deletedSiteCodes.has(String(s?.siteCode || '').trim().toUpperCase()) &&
        !deletedSiteCodes.has(String(s?.id || '').trim().toUpperCase())
    );

    const fiberRowsScoped = filterByUserScope(fiberizationApi.projects);
    const fiberProjectSummariesScoped = aggregateFiberizationProjects(fiberRowsScoped);
    const visibleFiberLongCodes = new Set(fiberProjectSummariesScoped.map((p) => p.projectLongCode.trim()));
    const fiberIssuancesScoped = hasGlobalAccess
      ? fiberizationApi.issuances
      : fiberizationApi.issuances.filter((rec) =>
        visibleFiberLongCodes.has(String(rec.projectLongCode || '').trim())
      );

    return {
      allCount: fttsScoped.length,
      allLinks: fttsScoped.reduce((sum, s) => sum + s.linksCount, 0),
      weCount: weSitesScoped.length,
      weLinks: weSitesScoped.reduce((sum, s) => sum + s.linksCount, 0),
      vodafoneCount: vodafoneSitesScoped.length,
      vodafoneLinks: vodafoneSitesScoped.reduce((sum, s) => sum + s.linksCount, 0),
      orangeCount: orangeSitesScoped.length,
      orangeLinks: orangeSitesScoped.reduce((sum, s) => sum + s.linksCount, 0),
      etahaCount: etahaScoped.length,
      tahawolCount: tahawolScoped.length,
      fiberizationProjectsCount: fiberProjectSummariesScoped.length,
      fiberizationMaterialsCount: fiberizationApi.materials.length,
      fiberizationRatesCount: fiberizationApi.rates.length,
      fiberizationExceededCount: buildProjectQuotaReport(
        fiberProjectSummariesScoped,
        fiberizationApi.rates,
        fiberIssuancesScoped,
        fiberizationApi.materials
      ).filter((q) => q.exceedsQuota).length,
    };
  }, [
    combinedFttsSites,
    authorizedEtahaSites,
    authorizedTahawolSites,
    filterByUserScope,
    hasGlobalAccess,
    deletedSiteCodes,
    fiberizationApi.projects,
    fiberizationApi.materials,
    fiberizationApi.rates,
    fiberizationApi.issuances,
  ]);

  // Active filters count
  const activeFiltersCount = useMemo(() => {
    let count = 0;
    if (filters.company !== 'All') count++;
    if (toFilterArray(filters.status).length > 0) count++;
    if (filters.expectedDate) count++;
    if (toFilterArray(filters.sector).length > 0) count++;
    if (toFilterArray(filters.generalAdmin).length > 0) count++;
    if (toFilterArray(filters.subSector).length > 0) count++;
    if (toFilterArray(filters.competentAdmin).length > 0) count++;
    if (toFilterArray(filters.classification).length > 0) count++;
    if (toFilterArray(filters.obstacleReason).length > 0) count++;
    if (activeScope === 'TAHAWOL' && toFilterArray(filters.tags).length > 0) count++;
    if (filters.searchQuery) count++;
    return count;
  }, [filters, activeScope]);

  const handleFilterChange = <K extends keyof FilterState>(key: K, value: FilterState[K]) => {
    setFilters((prev) => ({
      ...prev,
      [key]: value,
    }));
  };

  const handleResetFilters = () => {
    setFilters((prev) => ({
      ...initialFilters,
      company: prev.company, // Preserves the current mobile operator (WE, Vodafone, Orange, or All)
    }));
    setModalFilterStatus(undefined);
    setDonutResetKey((k) => k + 1);
  };

  const handleScopeChange = (scope: ActiveProjectScope) => {
    setActiveScope(scope);
    setFilters(initialFilters);
    setModalFilterStatus(undefined);
    setDonutResetKey((k) => k + 1);
  };

  const handleStatusSelect = (status: string) => {
    setFilters((prev) => {
      if (status === 'All' || !status) {
        return { ...prev, status: '' };
      }
      const currentList = toFilterArray(prev.status);
      const nextList = currentList.includes(status)
        ? currentList.filter((s) => s !== status)
        : [...currentList, status];
      return { ...prev, status: nextList.length === 0 ? '' : nextList };
    });
  };

  const handleClearStatusFilters = () => {
    setFilters((prev) => ({ ...prev, status: '' }));
  };

  const handleOpenDetails = (status?: string) => {
    setCustomDetailsModal(null);
    setModalFilterStatus(status);
    setIsDetailsModalOpen(true);
  };

  // Switch to uploaded Excel data
  const handleApplyUploadedData = (newSites: SiteRecord[], metadata: UploadedFileMetadata) => {
    setUploadedSites(newSites);
    setUploadedMetadata(metadata);
    setActiveScope('UPLOADED');
    setFilters(initialFilters);
    setModalFilterStatus(undefined);
    setDonutResetKey((k) => k + 1);
  };

  // Reset to original baseline data
  const handleResetToDefault = () => {
    setActiveScope('FTTS');
    setUploadedMetadata(null);
    setFilters(initialFilters);
    setModalFilterStatus(undefined);
    setDonutResetKey((k) => k + 1);
  };

  // CSV Export
  const handleExportFullCsv = () => {
    const headers = [
      'Site ID',
      'Site Code',
      'Site Name',
      'Company / Entity',
      'Status',
      'Links Count',
      'Sector',
      'Central / Governorate',
      'General Admin',
      'Competent Admin',
      'Classification',
      'Expected Date',
      'Progress %',
      'Contractor',
      'Obstacle Reason',
      'Notes',
    ];

    const rows = filteredSites.map((s) => [
      s.id,
      s.siteCode,
      `"${s.siteName}"`,
      `"${s.company}"`,
      `"${s.status}"`,
      s.linksCount,
      `"${s.sector}"`,
      `"${s.central}"`,
      `"${s.generalAdmin}"`,
      `"${s.competentAdmin}"`,
      `"${s.classification}"`,
      s.expectedDate,
      `${s.progressPercent}%`,
      `"${s.civilContractor || ''}"`,
      `"${s.obstacleReason || ''}"`,
      `"${s.notes || ''}"`,
    ]);

    const csvContent =
      '\uFEFF' +
      [headers.join(','), ...rows.map((r) => r.join(','))].join('\r\n');

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute(
      'download',
      `Project_${activeScope}_Export_${new Date().toISOString().slice(0, 10)}.csv`
    );
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handlePrint = () => {
    window.print();
  };

  // State & Handler for Full Database / Supabase Backup Export to Excel (.xlsx)
  const [isExportingBackup, setIsExportingBackup] = useState(false);
  const [isEmailingBackup, setIsEmailingBackup] = useState(false);
  const [isBackupSettingsOpen, setIsBackupSettingsOpen] = useState(false);

  const handleExportBackup = useCallback(async () => {
    setIsExportingBackup(true);
    setToastMessage('جارِ تجميع كافة البيانات والمستندات المرفوعة من Supabase وتجهيز حزمة النسخة الاحتياطية...');
    try {
      const res = await exportFullDatabaseBackup({
        liveWeSites: authorizedWeSites,
        vodafoneSites: authorizedVodafoneSites,
        orangeSites: authorizedOrangeSites,
        etahaSites: authorizedEtahaSites,
        tahawolSites: authorizedTahawolSites,
        managedUsers,
        deletedSiteCodes,
        userName: user?.displayName || 'مدير النظام',
        userSector: user?.sector || (hasGlobalAccess ? 'كافة القطاعات' : 'قطاع مقيد'),
      });
      const docNote = res.documentsCount > 0 ? ` + ${res.documentsCount} مستند ومرفق PDF` : '';
      const usersNote = res.counts?.users ? ` + ${res.counts.users} مستخدم` : '';
      logActivity({
        actionType: 'تصدير بيانات',
        module: 'النظام',
        siteCode: `${res.totalSites} موقع`,
        details: `تصدير النسخة الاحتياطية الكاملة (${res.totalSites} موقع${usersNote}${docNote})`,
      });
      setToastMessage(`✅ تم تحميل حزمة النسخة الاحتياطية بنجاح (${(Number(res.totalSites) || 0).toLocaleString()} موقعاً${usersNote}${docNote}) 📦`);
    } catch (err: any) {
      console.error('Failed to export backup:', err);
      setToastMessage(`❌ حدث خطأ أثناء تصدير النسخة الاحتياطية: ${err?.message || 'فشل التصدير'}`);
    } finally {
      setIsExportingBackup(false);
    }
  }, [liveWeSites, vodafoneSites, orangeSites, etahaSites, tahawolSites, deletedSiteCodes, user]);

  // Handler to trigger the on-demand email backup to Elsoltanalex@gmail.com
  const handleEmailBackup = useCallback(async (customCreds?: { gmailAppPassword?: string; resendApiKey?: string }) => {
    setIsEmailingBackup(true);
    setToastMessage('جارِ تجميع البيانات من Supabase وتوليد ملف الإكسيل للإرسال إلى Elsoltanalex@gmail.com...');
    try {
      const storedGmailPass = customCreds?.gmailAppPassword || localStorage.getItem('ftts_backup_gmail_pass') || undefined;
      const storedResendKey = customCreds?.resendApiKey || localStorage.getItem('ftts_backup_resend_key') || undefined;

      const res = await fetch('/api/backup/send-now', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'Elsoltanalex@gmail.com',
          gmailAppPassword: storedGmailPass,
          resendApiKey: storedResendKey,
        }),
      });

      const data = await res.json();
      if (res.ok && data.success) {
        setIsBackupSettingsOpen(false);
        setToastMessage(`✅ تم إرسال النسخة الاحتياطية بنجاح إلى Elsoltanalex@gmail.com عبر ${data.provider || 'البريد'} (${data.totalRecords} موقعاً) 📦`);
      } else if (data.requiresConfig) {
        setIsBackupSettingsOpen(true);
        setToastMessage('⚙️ يرجى إدخال كلمة مرور تطبيقات Gmail أو مفتاح Resend لإتمام الإرسال الفوري');
      } else {
        setToastMessage(`❌ ${data.error || data.message || 'فشل إرسال الإيميل'}`);
      }
    } catch (err: any) {
      console.error('Email backup error:', err);
      setToastMessage('❌ حدث خطأ في الاتصال بالخادم، يرجى المحاولة مرة أخرى');
    } finally {
      setIsEmailingBackup(false);
    }
  }, []);

  return (
    <div className="min-h-screen bg-slate-100/70 p-3 sm:p-5 lg:p-7 text-slate-800 font-sans">
      <div className="max-w-[1600px] mx-auto">
        {/* 1. Header with Upload Action & Backup Export */}
        <Header
          onResetFilters={handleResetFilters}
          activeFiltersCount={activeFiltersCount}
          totalFilteredSites={filteredSites.length}
          totalBaselineSites={authorizedScopeData.length}
          onExportCsv={handleExportFullCsv}
          onExportBackup={handleExportBackup}
          isExportingBackup={isExportingBackup}
          onEmailBackup={handleEmailBackup}
          isEmailingBackup={isEmailingBackup}
          onPrint={handlePrint}
          onOpenUploadModal={() => setIsUploadModalOpen(true)}
          activeUploadedMetadata={uploadedMetadata}
          onResetToDefault={handleResetToDefault}
        />

        {/* Floating Toast Notification Popup */}
        {toastMessage && (
          <div className="fixed top-6 left-1/2 -translate-x-1/2 z-50 bg-slate-900/95 text-white px-6 py-3.5 rounded-2xl shadow-2xl border border-amber-500/40 flex items-center gap-3.5 animate-in fade-in slide-in-from-top-4 duration-300 backdrop-blur-md ring-2 ring-amber-500/20 max-w-md">
            <div className="w-9 h-9 rounded-xl bg-amber-500/20 border border-amber-500/30 flex items-center justify-center text-amber-300 flex-shrink-0">
              <span className="text-lg">⏳</span>
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2">
                <span className="font-black text-xs text-amber-300 uppercase tracking-wider">
                  Coming Soon
                </span>
                <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-400/20 text-amber-200 border border-amber-400/30 font-bold">
                  قريباً في التحديثات القادمة
                </span>
              </div>
              <span className="text-xs text-slate-100 font-medium block mt-0.5">
                {toastMessage}
              </span>
            </div>
            <button
              onClick={() => setToastMessage(null)}
              className="text-slate-400 hover:text-white p-1 rounded-lg hover:bg-white/10 cursor-pointer text-sm transition-colors"
            >
              ✕
            </button>
          </div>
        )}

        {/* 2. Top Navigation Bar (English: FTTS Plan, Availability & Fiberization & Materials) */}
        <TopNavBar
          activeScope={activeScope}
          onChangeScope={handleScopeChange}
          selectedCompany={filters.company}
          onChangeCompany={(c) => handleFilterChange('company', c)}
          fiberizationSubTab={fiberizationSubTab}
          onChangeFiberizationSubTab={setFiberizationSubTab}
          onShowToast={(title, sub) =>
            setToastMessage(`${title}: ${sub || 'قريباً في التحديثات القادمة'}`)
          }
          stats={companyStats}
          hasUploadedFile={Boolean(uploadedMetadata)}
          uploadedFileName={uploadedMetadata?.fileName}
          onSelectUploaded={() => handleScopeChange('UPLOADED')}
        />

        {activeScope === 'FIBERIZATION' ? (
          <FiberizationMaterialsView
            activeSubTab={fiberizationSubTab}
            onChangeSubTab={setFiberizationSubTab}
            onShowToast={(title, sub) => setToastMessage(`${title}: ${sub || ''}`)}
            fiberizationApi={fiberizationApi}
          />
        ) : activeScope === 'POST' ? (
          <div className="pbi-card p-8 my-6 text-center bg-white/95 border border-dashed border-indigo-300 rounded-2xl shadow-xs">
            <div className="w-16 h-16 mx-auto mb-3 rounded-2xl bg-indigo-50 text-indigo-600 flex items-center justify-center border border-indigo-200 shadow-sm">
              <Mail className="w-8 h-8" />
            </div>
            <h3 className="text-lg font-black text-slate-800 tracking-tight">
              مشروعات البريد المصري (Egypt Post)
            </h3>
            <p className="text-xs sm:text-sm text-slate-500 mt-1 max-w-lg mx-auto">
              هذا التبويب الفرعي مخصص لمشروعات مكاتب وفروع البريد المصري ومراكز الخدمات اللوجستية. النظام مهيأ بالكامل لاستقبال وربط شيت الإكسيل الخاص به فور توفره.
            </p>
            <div className="flex items-center justify-center gap-2 mt-4">
              <span className="text-xs font-semibold text-indigo-800 bg-indigo-50 border border-indigo-200 px-3 py-1 rounded-full">
                ⏳ مهيأ للربط واستقبال البيانات
              </span>
            </div>
            <div className="mt-5 flex items-center justify-center gap-3">
              <button
                onClick={() => handleScopeChange('ETAHA')}
                className="px-5 py-2.5 bg-gradient-to-r from-teal-700 to-emerald-800 hover:from-teal-800 hover:to-emerald-900 text-white rounded-xl text-xs font-bold transition shadow-sm cursor-pointer"
              >
                الانتقال إلى تبويب Availability المعتمد
              </button>
            </div>
          </div>
        ) : (
          <>
            {/* 3. Sticky Interactive Filtering Row (شريط الفلاتر التفاعلي الموحد والمثبت كـ Frozen Pane) */}
            <div className="sticky top-0 z-40 mb-4 bg-white/95 backdrop-blur-md rounded-2xl shadow-md border border-slate-200/90 p-3 transition-all">
              <Filters
                filters={filters}
                onChangeFilter={handleFilterChange}
                onResetFilters={handleResetFilters}
                sitesData={baseFilterSites}
                selectedCompany={filters.company}
                activeScope={activeScope}
              />
            </div>

            {/* 4. Summary KPI Cards ("Total Sites", "Completed", "In Progress", "Planned / Inspection") */}
            <div className="mb-4">
              {activeScope === 'ETAHA' || activeScope === 'AVAILABILITY' ? (
                <EtahaKpiCards
                  totalSites={etahaKpis.totalSites}
                  internalDone={etahaKpis.internalDone}
                  externalDone={etahaKpis.externalDone}
                  delivered={etahaKpis.delivered}
                  bothPathsDone={etahaKpis.bothPathsDone}
                  pausedOnClient={etahaKpis.pausedOnClient}
                  activeStatusFilter={filters.status}
                  onSelectStatusFilter={handleStatusSelect}
                  onClearStatusFilters={() => handleFilterChange('status', 'All')}
                />
              ) : activeScope === 'TAHAWOL' ? (
                <TahawolKpiCards
                  totalSites={tahawolKpis.totalSites}
                  externalDone={tahawolKpis.externalDone}
                  internalDone={tahawolKpis.internalDone}
                  internalExecuted={tahawolKpis.internalExecuted}
                  internalNotRequired={tahawolKpis.internalNotRequired}
                  overallDone={tahawolKpis.overallDone}
                  completedCount={tahawolKpis.completedCount}
                  delivered={tahawolKpis.overallDone}
                  pausedOnClient={tahawolKpis.pausedOnClient}
                  blockedCount={tahawolKpis.blockedCount}
                  activeStatusFilter={filters.status}
                  onSelectStatusFilter={(status) => {
                    if (!status || status === 'All') {
                      setWePieDrill(null);
                      setFilters((prev) => ({ ...prev, status: '' }));
                      return;
                    }
                    const currentList = toFilterArray(filters.status);
                    const isAlreadySelected = currentList.length === 1 && currentList[0] === status;
                    if (isAlreadySelected) {
                      setWePieDrill(null);
                      setFilters((prev) => ({ ...prev, status: '' }));
                    } else {
                      setFilters((prev) => ({ ...prev, status }));
                      if (status === 'تم الانتهاء') {
                        setWePieDrill({ status: 'تم الانتهاء' });
                      } else {
                        setWePieDrill(null);
                      }
                    }
                  }}
                  onClearStatusFilters={() => {
                    setWePieDrill(null);
                    handleFilterChange('status', 'All');
                  }}
                />
              ) : (
                <KpiCards
                  kpis={kpis}
                  activeStatusFilter={filters.status}
                  onSelectStatusFilter={handleStatusSelect}
                  companyVariant={filters.company}
                />
              )}
            </div>

            {/* Quick Site Search Bar (شريط البحث السريع المباشر بكود أو اسم الموقع) */}
            <div className="mb-4 bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 border border-indigo-900/70 rounded-2xl p-3.5 shadow-md text-white">
              <div className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3">
                <div className="flex-1 relative">
                  <div className="absolute inset-y-0 right-3.5 flex items-center pointer-events-none text-sky-400">
                    <Search className="w-4 h-4" />
                  </div>
                  <input
                    type="text"
                    id="quick-site-search-input"
                    value={filters.searchQuery || ''}
                    onChange={(e) => handleFilterChange('searchQuery', e.target.value)}
                    placeholder="🔍 بحث سريع ومباشر بكود الموقع أو اسمه (Site ID / Site Code / Site Name / Central)..."
                    className="w-full pr-10 pl-9 py-2 text-xs sm:text-sm bg-white/10 hover:bg-white/15 focus:bg-white/20 border border-white/20 focus:border-sky-400 rounded-xl text-white placeholder:text-slate-300 focus:outline-none focus:ring-2 focus:ring-sky-400/40 transition-all font-sans"
                  />
                  {filters.searchQuery && (
                    <button
                      type="button"
                      onClick={() => handleFilterChange('searchQuery', '')}
                      className="absolute inset-y-0 left-2.5 flex items-center text-slate-300 hover:text-white cursor-pointer"
                      title="مسح البحث"
                    >
                      <X className="w-4 h-4 bg-white/20 hover:bg-white/30 rounded-full p-0.5" />
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-2 flex-wrap flex-shrink-0">
                  {filters.searchQuery ? (
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className={`text-xs font-bold px-3 py-1.5 rounded-xl flex items-center gap-1.5 ${filteredSites.length > 0
                        ? 'bg-sky-500/20 text-sky-200 border border-sky-400/30'
                        : 'bg-rose-500/20 text-rose-200 border border-rose-400/30'
                        }`}>
                        <span>النتائج:</span>
                        <strong className="text-white font-mono text-sm">{filteredSites.length}</strong>
                        <span>موقع</span>
                      </span>
                      {filteredSites.length > 0 && (
                        <button
                          type="button"
                          onClick={() => handleOpenDetails()}
                          className="px-3.5 py-1.5 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white rounded-xl text-xs font-black flex items-center gap-1.5 shadow-sm cursor-pointer transition hover:scale-105"
                          title="عرض تفاصيل وداتا المواقع المطابقة في نافذة تفصيلية"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>عرض داتا المواقع المطابقة ({filteredSites.length})</span>
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="hidden sm:flex items-center gap-1.5 text-xs text-slate-300 font-medium">
                      <span className="bg-sky-500/20 text-sky-300 px-2 py-0.5 rounded text-[10px] font-mono border border-sky-400/30 font-bold">
                        ⚡ بحث فوري
                      </span>
                      <span>اكتب كود أو اسم أي موقع لتصفيته وعرض داتا الموقع فوراً</span>
                    </div>
                  )}
                </div>
              </div>

              {/* Instant Site Card Preview when 1 site matches */}
              {filters.searchQuery && filteredSites.length === 1 && (
                <div className="mt-2.5 pt-2.5 border-t border-white/10 flex flex-wrap items-center justify-between gap-2 text-xs bg-white/5 p-2.5 rounded-xl">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-mono font-black text-sky-300 text-sm tracking-wide bg-sky-950/80 px-2 py-0.5 rounded border border-sky-500/30">
                      {filteredSites[0].siteCode}
                    </span>
                    <span className="text-slate-100 font-bold">{filteredSites[0].siteName}</span>
                    <span className="bg-white/15 px-2 py-0.5 rounded text-[11px] text-slate-200">{filteredSites[0].company}</span>
                    <span className="bg-white/10 px-2 py-0.5 rounded text-[11px] text-slate-300">{filteredSites[0].sector}</span>
                    <span className="bg-white/10 px-2 py-0.5 rounded text-[11px] text-slate-300">{filteredSites[0].central}</span>
                    <span className="bg-emerald-500/25 text-emerald-300 border border-emerald-400/40 px-2 py-0.5 rounded text-[11px] font-bold">
                      {getSiteClassification(filteredSites[0])}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleOpenDetails()}
                    className="text-xs text-sky-300 hover:text-white font-bold underline flex items-center gap-1 cursor-pointer"
                  >
                    <span>فتح الشيت والبيانات الكاملة للموقع ←</span>
                  </button>
                </div>
              )}
            </div>

            {/* 6. Main Action Buttons Row (مجموعة أزرار التحكم - تحليل وعمليات المواقع فقط) */}
            {activeScope === 'FTTS' && (
              <div className="mb-6 p-3 bg-white border border-slate-200/90 rounded-2xl shadow-xs">
                <div className="flex flex-wrap items-center gap-2.5">
                  {/* Primary Core Control Buttons Group (تحليل وعمليات المواقع فقط) */}
                  {filters.company === 'Orange' ? (
                    /* Orange Buttons Group */
                    <>
                      <button
                        className="px-4 py-2 bg-gradient-to-r from-orange-600 via-orange-500 to-amber-600 hover:from-orange-700 hover:to-amber-700 text-white rounded-xl font-bold text-xs flex items-center gap-1.5 shadow-sm transition cursor-pointer"
                        onClick={() => setIsOrangeAnalysisOpen(true)}
                        title="عرض التحليل الإحصائي المتقدم لمواقع Orange"
                      >
                        <span>📊</span>
                        <span>تحليل Orange (Orange Analysis)</span>
                      </button>

                      {!isViewer && (
                        <SiteActionDropdown
                          variant="orange"
                          label="إدارة وعمليات المواقع"
                          hasOperatorSubmenus={false}
                          onAdd={() => {
                            setOrangeEditingSiteCode(undefined);
                            setOrangeEditingRecord(null);
                            setOrangeModalMode('add');
                            setIsOrangeAddDataOpen(true);
                          }}
                          onEdit={() => {
                            setOrangeEditingSiteCode(undefined);
                            setOrangeEditingRecord(null);
                            setOrangeModalMode('edit');
                            setIsOrangeAddDataOpen(true);
                          }}
                          onDelete={() => {
                            setQuickDeleteTargetCompany('Orange');
                            setIsQuickDeleteModalOpen(true);
                          }}
                        />
                      )}
                    </>
                  ) : filters.company === 'Vodafone' ? (
                    /* Vodafone Buttons Group */
                    <>
                      <button
                        className="px-4 py-2 bg-gradient-to-r from-red-600 via-rose-600 to-red-700 hover:from-red-700 hover:to-rose-700 text-white rounded-xl font-bold text-xs flex items-center gap-1.5 shadow-sm transition cursor-pointer"
                        onClick={() => setIsVodafoneAnalysisOpen(true)}
                        title="عرض التحليل الإحصائي المتقدم لمواقع Vodafone"
                      >
                        <span>📊</span>
                        <span>تحليل Vodafone (Vodafone Analysis)</span>
                      </button>

                      {!isViewer && (
                        <SiteActionDropdown
                          variant="vodafone"
                          label="إدارة وعمليات المواقع"
                          hasOperatorSubmenus={false}
                          onAdd={() => {
                            setVodafoneEditingSiteCode(undefined);
                            setVodafoneEditingRecord(null);
                            setVodafoneModalMode('add');
                            setIsVodafoneAddDataOpen(true);
                          }}
                          onEdit={() => {
                            setVodafoneEditingSiteCode(undefined);
                            setVodafoneEditingRecord(null);
                            setVodafoneModalMode('edit');
                            setIsVodafoneAddDataOpen(true);
                          }}
                          onDelete={() => {
                            setQuickDeleteTargetCompany('Vodafone');
                            setIsQuickDeleteModalOpen(true);
                          }}
                        />
                      )}
                    </>
                  ) : (
                    /* WE & Default Buttons Group: يقتصر حصرياً على تحليل WE وعمليات المواقع */
                    <>
                      <button
                        className="px-4 py-2 bg-gradient-to-r from-blue-700 to-indigo-800 hover:from-blue-800 hover:to-indigo-900 text-white rounded-xl font-bold text-xs flex items-center gap-1.5 shadow-sm transition cursor-pointer"
                        onClick={() => setIsWeAnalysisOpen(true)}
                        title="عرض التحليل الإحصائي المتقدم لمواقع WE"
                      >
                        <span>📊</span>
                        <span>تحليل WE (WE Analysis)</span>
                      </button>

                      {!isViewer && (
                        <>
                          <SiteActionDropdown
                            variant={filters.company === 'WE' ? 'we' : 'default'}
                            label="إدارة وعمليات المواقع"
                            hasOperatorSubmenus={filters.company === 'All' || !filters.company}
                            onAdd={() => {
                              setEditingSiteCode(undefined);
                              setEditingRecord(null);
                              setWeModalMode('add');
                              setIsWeAddDataOpen(true);
                            }}
                            onEdit={() => {
                              setEditingSiteCode(undefined);
                              setEditingRecord(null);
                              setWeModalMode('edit');
                              setIsWeAddDataOpen(true);
                            }}
                            onDelete={() => {
                              setQuickDeleteTargetCompany(filters.company === 'WE' ? 'WE' : undefined);
                              setIsQuickDeleteModalOpen(true);
                            }}
                            onAddByOperator={handleAddByOperator}
                            onEditByOperator={handleEditByOperator}
                            onDeleteByOperator={handleDeleteByOperator}
                          />

                          {filters.company === 'WE' && (
                            <button
                              type="button"
                              onClick={() => setIsBulkImportOpen(true)}
                              className="px-3.5 py-2 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer border border-teal-300 bg-teal-50 hover:bg-teal-100 text-teal-900 shadow-2xs"
                              title="تحميل الشيت الاسترشادي القابل للتعديل ورفع (أبلود) ملف الإكسيل لمواقع WE"
                            >
                              <FileSpreadsheet className="w-4 h-4 text-teal-700" />
                              <span>الرفع الجماعي لمواقع WE (تحميل / أبلود إكسيل)</span>
                            </button>
                          )}
                        </>
                      )}
                    </>
                  )}

                  {/* زر فلترة Special Target السريع لجميع مشروعات الموبايل */}
                  <button
                    type="button"
                    onClick={() => {
                      setFilters((prev) => ({
                        ...prev,
                        specialTarget: prev.specialTarget ? undefined : true,
                      }));
                    }}
                    className={`px-3.5 py-2 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer border shadow-2xs ${filters.specialTarget
                      ? 'bg-amber-500 text-white border-amber-600 shadow-sm ring-2 ring-amber-300'
                      : 'bg-amber-50 text-amber-900 border-amber-300 hover:bg-amber-100'
                      }`}
                    title="تصفية وعرض مواقع الموبايل المصنفة كـ Special Target فقط"
                  >
                    <span>⭐</span>
                    <span>Special Target {filters.specialTarget ? '(مفعل)' : ''}</span>
                    <span className={`text-[10px] px-1.5 py-0.5 rounded-full font-mono ${filters.specialTarget ? 'bg-white/30 text-white' : 'bg-amber-200/80 text-amber-900 font-bold'
                      }`}>
                      {specialTargetBadgeCount}
                    </span>
                  </button>
                </div>
              </div>
            )}

            {/* Action Buttons for Availability (الإتاحة) */}
            {(activeScope === 'AVAILABILITY' || activeScope === 'ETAHA') && (
              <div className="mb-6 p-3.5 bg-white border border-teal-200/90 rounded-2xl shadow-sm">
                <div className="flex flex-wrap items-center gap-2">
                  {/* زر موحد لإدارة وعمليات المشروعات (إضافة / تعديل / حذف) */}
                  {!isViewer && (
                    <SiteActionDropdown
                      variant="etaha"
                      label="إدارة وعمليات المشروعات"
                      itemTypeLabel="مشروع"
                      onAdd={() => {
                        setEtahaEditingSiteCode(undefined);
                        setEtahaEditingRecord(null);
                        setEtahaModalMode('add');
                        setIsEtahaAddDataOpen(true);
                      }}
                      onEdit={() => {
                        setEtahaEditingSiteCode(undefined);
                        setEtahaEditingRecord(null);
                        setEtahaModalMode('edit');
                        setIsEtahaAddDataOpen(true);
                      }}
                      onDelete={() => setIsQuickDeleteModalOpen(true)}
                    />
                  )}

                  {/* زر فلترة Special Target السريع */}
                  <button
                    type="button"
                    onClick={() => {
                      setFilters((prev) => ({
                        ...prev,
                        specialTarget: prev.specialTarget ? undefined : true,
                      }));
                    }}
                    className={`px-3.5 py-2 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer border shadow-2xs ${filters.specialTarget
                      ? 'bg-amber-500 text-white border-amber-600 shadow-sm ring-2 ring-amber-300'
                      : 'bg-amber-50 text-amber-900 border-amber-300 hover:bg-amber-100'
                      }`}
                    title="تصفية وعرض مشروعات الإتاحة المصنفة كـ Special Target فقط"
                  >
                    <span>⭐</span>
                    <span>Special Target {filters.specialTarget ? '(مفعل)' : ''}</span>
                    <span className={`text-[10px] px-1.5 py-0.5 rounded-full font-mono ${filters.specialTarget ? 'bg-white/30 text-white' : 'bg-amber-200/80 text-amber-900 font-bold'
                      }`}>
                      {specialTargetBadgeCount}
                    </span>
                  </button>
                </div>
              </div>
            )}

            {/* Action Buttons for Digital Transformation (التحول الرقمي) */}
            {activeScope === 'TAHAWOL' && (
              <div className="mb-6 p-3.5 bg-white border border-amber-200/90 rounded-2xl shadow-sm">
                <div className="flex flex-wrap items-center gap-2">
                  {!isViewer && (
                    <SiteActionDropdown
                      variant="orange"
                      label="إدارة وعمليات التحول الرقمي"
                      itemTypeLabel="مشروع"
                      onAdd={() => {
                        setTahawolEditingSiteCode(undefined);
                        setTahawolEditingRecord(null);
                        setTahawolModalMode('add');
                        setIsTahawolAddDataOpen(true);
                      }}
                      onEdit={() => {
                        setTahawolEditingSiteCode(undefined);
                        setTahawolEditingRecord(null);
                        setTahawolModalMode('edit');
                        setIsTahawolAddDataOpen(true);
                      }}
                      onDelete={() => setIsQuickDeleteModalOpen(true)}
                    />
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      setFilters((prev) => ({
                        ...prev,
                        specialTarget: prev.specialTarget ? undefined : true,
                      }));
                    }}
                    className={`px-3.5 py-2 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer border shadow-2xs ${filters.specialTarget
                      ? 'bg-amber-500 text-white border-amber-600 shadow-sm ring-2 ring-amber-300'
                      : 'bg-amber-50 text-amber-900 border-amber-300 hover:bg-amber-100'
                      }`}
                    title="تصفية وعرض مشروعات التحول الرقمي المصنفة كـ Special Target فقط"
                  >
                    <span>⭐</span>
                    <span>Special Target {filters.specialTarget ? '(مفعل)' : ''}</span>
                    <span className={`text-[10px] px-1.5 py-0.5 rounded-full font-mono ${filters.specialTarget ? 'bg-white/30 text-white' : 'bg-amber-200/80 text-amber-900 font-bold'
                      }`}>
                      {specialTargetBadgeCount}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleOpenDetails()}
                    className="px-3.5 py-2 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer border border-indigo-300 bg-indigo-50 hover:bg-indigo-100 text-indigo-900 shadow-2xs"
                    title="فتح جدول مواقع التحول الرقمي لعرض الوسوم أو إسناد وسم جماعي لمواقع متعددة"
                  >
                    <Eye className="w-4 h-4 text-indigo-700" />
                    <span>عرض جدول المواقع والوسوم ({filteredSites.length})</span>
                  </button>
                </div>

                {/* Digital Transformation ONLY: Follow-Up Group / Tag Filter Bar */}
                {(() => {
                  const activeTags = toFilterArray(filters.tags);
                  const toggleTagFilter = (tag: string) => {
                    setFilters((prev) => {
                      const curr = toFilterArray(prev.tags);
                      const exists = curr.some((t) => t.toLowerCase() === tag.toLowerCase());
                      const next = exists
                        ? curr.filter((t) => t.toLowerCase() !== tag.toLowerCase())
                        : [...curr, tag];
                      return { ...prev, tags: next.length > 0 ? next : undefined };
                    });
                  };

                  return (
                    <div className="mt-3 pt-3 border-t border-amber-100 space-y-2.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-indigo-950">
                          <Tag className="w-3.5 h-3.5 text-indigo-600" />
                          <span>فلتر الوسم / المجموعة:</span>
                        </span>

                        {allTahawolTags.length === 0 ? (
                          <span className="text-[11px] text-slate-400 font-medium">
                            لا توجد وسوم متابعة مضافة بعد — أضف وسماً عند تعديل/إضافة موقع أو عبر التحديد الجماعي في جدول المواقع
                          </span>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => handleFilterChange('tags', undefined)}
                              className={`px-2.5 py-1 rounded-full text-[11px] font-bold transition cursor-pointer border ${activeTags.length === 0
                                ? 'bg-indigo-600 text-white border-indigo-700 shadow-2xs'
                                : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-50'
                                }`}
                            >
                              الكل ({authorizedScopeData.length})
                            </button>

                            {allTahawolTags.map((tag) => {
                              const isSelected = activeTags.some((t) => t.toLowerCase() === tag.toLowerCase());
                              const count = tahawolTagCounts.get(tag) || 0;
                              return (
                                <button
                                  key={tag}
                                  type="button"
                                  onClick={() => toggleTagFilter(tag)}
                                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold transition cursor-pointer border ${isSelected
                                    ? 'bg-indigo-600 text-white border-indigo-700 shadow-xs ring-2 ring-indigo-200'
                                    : 'bg-indigo-50/80 text-indigo-900 border-indigo-200 hover:bg-indigo-100'
                                    }`}
                                >
                                  <Tag className={`w-2.5 h-2.5 ${isSelected ? 'text-indigo-200' : 'text-indigo-500'}`} />
                                  <span>{tag}</span>
                                  <span
                                    className={`text-[10px] px-1.5 py-0.2 rounded-full font-mono ${isSelected ? 'bg-white/25 text-white' : 'bg-indigo-200/70 text-indigo-900'
                                      }`}
                                  >
                                    {count}
                                  </span>
                                </button>
                              );
                            })}

                            {activeTags.length > 0 && (
                              <button
                                type="button"
                                onClick={() => handleFilterChange('tags', undefined)}
                                className="px-2 py-1 rounded-lg text-[11px] font-bold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 flex items-center gap-1 cursor-pointer transition"
                                title="مسح فلتر الوسوم"
                              >
                                <X className="w-3 h-3" />
                                <span>مسح الوسم</span>
                              </button>
                            )}
                          </>
                        )}
                      </div>

                      {/* Compact Status Breakdown Strip for Active Tag Filter */}
                      {activeTags.length > 0 && (
                        <div className="bg-indigo-50/90 border border-indigo-200 rounded-xl px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-black text-indigo-950 flex items-center gap-1">
                              <Tag className="w-3.5 h-3.5 text-indigo-600" />
                              <span>ملخص مجموعة ({activeTags.join(' + ')}):</span>
                            </span>
                            <span className="px-2 py-0.5 rounded-full bg-white border border-indigo-200 text-indigo-900 font-bold">
                              الإجمالي: <strong className="font-mono">{tahawolKpis.totalSites}</strong>
                            </span>
                            <span className="px-2 py-0.5 rounded-full bg-emerald-100/90 border border-emerald-200 text-emerald-900 font-bold">
                              تم الانتهاء: <strong className="font-mono">{tahawolKpis.overallDone}</strong>
                            </span>
                            <span className="px-2 py-0.5 rounded-full bg-sky-100/90 border border-sky-200 text-sky-900 font-bold">
                              تم خارجي: <strong className="font-mono">{tahawolKpis.externalDone}</strong>
                            </span>
                            <span className="px-2 py-0.5 rounded-full bg-teal-100/90 border border-teal-200 text-teal-900 font-bold">
                              تم داخلي: <strong className="font-mono">{tahawolKpis.internalDone}</strong>
                            </span>
                            <span className="px-2 py-0.5 rounded-full bg-amber-100/90 border border-amber-200 text-amber-900 font-bold">
                              متوقف عميل: <strong className="font-mono">{tahawolKpis.pausedOnClient}</strong>
                            </span>
                            <span className="px-2 py-0.5 rounded-full bg-rose-100/90 border border-rose-200 text-rose-900 font-bold">
                              متعذر / معوقات: <strong className="font-mono">{tahawolKpis.blockedCount}</strong>
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleOpenDetails()}
                            className="px-3 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer transition shadow-2xs"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>عرض المواقع ({filteredSites.length})</span>
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })()}
              </div>
            )}

            {/* 7. Overall Sites Execution Status - with View Mode Toggle */}
            <div ref={executionSectionRef} className="mb-6 space-y-3">
              {/* Section Header with View Mode Toggle & Export Image Button */}
              <div className="pbi-card p-3 bg-white/95 rounded-2xl border border-slate-200/90 shadow-xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-xl bg-blue-50 text-blue-700 flex items-center justify-center border border-blue-200">
                    <PieChart className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="text-sm font-black text-slate-800 tracking-tight flex items-center gap-2">
                      <span>الموقف العام لتنفيذ المواقع (Overall Sites Execution Status)</span>
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 border border-slate-200 font-mono">
                        {(filteredSites?.length || 0).toLocaleString()} موقع معروض
                      </span>
                    </h3>
                    <p className="text-[11px] text-slate-400">
                      اختر نمط العرض المناسب: المخططات الرسومية أو التقرير التنفيذي التفصيلي
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 flex-wrap self-stretch sm:self-auto">
                  {/* Export Chart as Image Button */}
                  <button
                    type="button"
                    id="btn-export-chart-image"
                    onClick={handleExportChartImage}
                    disabled={isExportingImage}
                    className="px-3.5 py-1.5 rounded-xl text-xs font-bold text-sky-800 bg-sky-50 hover:bg-sky-100 border border-sky-300 transition-all cursor-pointer flex items-center gap-1.5 shadow-2xs disabled:opacity-50"
                    title="تحميل وتصدير الموقف العام للتنفيذ كصورة عالية الدقة PNG"
                  >
                    {isExportingImage ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-600" />
                        <span>جارِ التصدير...</span>
                      </>
                    ) : (
                      <>
                        <Download className="w-3.5 h-3.5 text-sky-600" />
                        <span>تصدير الرسم البياني كصورة</span>
                      </>
                    )}
                  </button>

                  {/* View Mode Toggle Controls */}
                  <div className="flex items-center gap-1.5 p-1 bg-slate-100/90 rounded-xl border border-slate-200/80 shrink-0">
                    {/* Option 1: Graphical View */}
                    <button
                      type="button"
                      onClick={() => setExecutionViewMode('graphical')}
                      className={`flex-1 sm:flex-initial px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center justify-center gap-1.5 ${executionViewMode === 'graphical'
                        ? 'bg-white text-blue-900 shadow-sm border border-slate-200'
                        : 'text-slate-600 hover:text-slate-900'
                        }`}
                    >
                      <span>📊</span>
                      <span>العرض الرسومي</span>
                    </button>

                    {/* Option 2: Executive Detailed Report View */}
                    <button
                      type="button"
                      onClick={() => setExecutionViewMode('executive')}
                      className={`flex-1 sm:flex-initial px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center justify-center gap-1.5 ${executionViewMode === 'executive'
                        ? 'bg-gradient-to-r from-slate-900 to-slate-800 text-white shadow-sm border border-slate-700'
                        : 'text-slate-600 hover:text-slate-900'
                        }`}
                    >
                      <span>📋</span>
                      <span>العرض التنفيذي التفصيلي</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* View Content Rendering */}
              {executionViewMode === 'graphical' ? (
                /* 1. Unified Graphical View: Larger Pie Chart + Summary Table side-by-side inside a single partition */
                <div className="pbi-card p-4 sm:p-6 bg-white/95 rounded-2xl border border-slate-200/90 shadow-xs">
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
                    {/* Larger Donut Chart with Hierarchical Drill-down & Separated Stalled/Obstacles */}
                    <div className="lg:col-span-5 xl:col-span-5 lg:pl-5 lg:border-l lg:border-slate-200/80">
                      <DonutChart
                        data={weFullStatusSummaries ?? statusSummaries}
                        totalSites={weFullStatusSummaries ? kpiScopeSites.length : filteredSites.length}
                        activeStatusFilter={filters.status}
                        onSelectStatus={handleStatusSelect}
                        sitesData={weFullStatusSummaries ? kpiScopeSites : filteredSites}
                        activeSector={filters.sector}
                        onSelectSector={(sec) => handleFilterChange('sector', sec)}
                        onSelectGeneralAdmin={(admin) => handleFilterChange('generalAdmin', admin)}
                        onSelectCompetentAdmin={(admin) => handleFilterChange('competentAdmin', admin)}
                        resetTrigger={donutResetKey}
                        onResetAll={handleResetFilters}
                        embedded={true}
                        hideStatusLegend={
                          activeScope === 'FTTS' ||
                          activeScope === 'ETAHA' ||
                          activeScope === 'AVAILABILITY' ||
                          activeScope === 'TAHAWOL'
                        }
                        customBreakdownMode={weCustomPieBreakdownMode}
                      />
                    </div>

                    {/* Summary Table (جدول حصر الموقف والمسارات) with "عرض تفاصيل المواقع" only */}
                    <div className="lg:col-span-7 xl:col-span-7">
                      <SummaryTable
                        data={weFullStatusSummaries ?? statusSummaries}
                        totalSites={weFullStatusSummaries ? kpiScopeSites.length : filteredSites.length}
                        totalLinks={
                          (weFullStatusSummaries ? kpiScopeSites : filteredSites).reduce(
                            (sum, s) => sum + (s.linksCount || 1),
                            0
                          )
                        }
                        activeStatusFilter={wePieDrill?.status ?? ''}
                        onSelectStatus={(status) => {
                          // Strict single-select exclusivity in "جدول حصر الموقف والمسارات" across all modules
                          if (!status || wePieDrill?.status === status) {
                            setWePieDrill(null);
                            setFilters((prev) => ({ ...prev, status: '' }));
                          } else {
                            setWePieDrill({ status });
                            setFilters((prev) => ({ ...prev, status }));
                          }
                        }}
                        onOpenDetailsModal={handleOpenDetails}
                        onOpenReasonBreakdown={(status) => {
                          setWePieDrill({ status });
                          setFilters((prev) => ({ ...prev, status }));
                          setReasonBreakdownStatus(status);
                        }}
                        onOpenSupportEntities={(status) => {
                          setWeSupportEntitiesCategory(
                            status === 'معوقات' || status.includes('معوق') ? 'obstacles' : 'unfeasible'
                          );
                        }}
                        onOpenSectorAreaBreakdown={(status) => {
                          setWeSectorAreaCategory(
                            status === 'معوقات' || status.includes('معوق') ? 'obstacles' : 'unfeasible'
                          );
                        }}
                        companyVariant={
                          filters.company === 'Orange' ? 'orange' :
                            filters.company === 'Vodafone' ? 'vodafone' :
                              activeScope === 'ETAHA' ? 'etaha' :
                                (filters.company === 'All' || !filters.company ? 'default' : 'we')
                        }
                        embedded={true}
                      />
                    </div>
                  </div>
                </div>
              ) : (
                /* 2. Executive Detailed Report View matching WE Executive Report */
                <WeExecutiveReportView
                  sites={filteredSites}
                  onSelectSector={(sec) => handleFilterChange('sector', sec)}
                  onOpenDetailsModal={(st, _sec, customSites, customTitle) => {
                    if (customSites) {
                      setCustomDetailsModal({
                        title: customTitle || _sec || 'تفاصيل مواقع التحول الرقمي',
                        sites: customSites,
                      });
                      setIsDetailsModalOpen(true);
                    } else {
                      handleOpenDetails(st);
                    }
                  }}
                  selectedSector={filters.sector}
                  companyVariant={
                    activeScope === 'TAHAWOL'
                      ? 'tahawol'
                      : filters.company === 'Orange'
                        ? 'orange'
                        : filters.company === 'Vodafone'
                          ? 'vodafone'
                          : activeScope === 'ETAHA'
                            ? 'etaha'
                            : filters.company === 'All' || !filters.company
                              ? 'default'
                              : 'we'
                  }
                />
              )}
            </div>

            {/* 8. Weekly Performance Tracking Line Chart (Positioned at the VERY BOTTOM, bound 1:1 to kpiScopeSites in Availability so Top Cards & Progress match identically) */}
            <div className="mb-8">
              <WeeklyPerformanceLineChart
                sites={activeScope === 'ETAHA' || activeScope === 'AVAILABILITY' ? kpiScopeSites : filteredSites}
                filters={filters}
                activeScope={activeScope}
                onInspectSites={(title, inspectSites) => {
                  setCustomDetailsModal({ title, sites: inspectSites });
                  setIsDetailsModalOpen(true);
                }}
              />
            </div>
          </>
        )}

        {/* Footer info bar */}
        <footer className="mt-8 pt-4 border-t border-slate-200 text-center text-xs text-slate-400 flex flex-col sm:flex-row items-center justify-between gap-2">
          <span>
            منظومة متابعة المشروعات القومية للاتصالات والفايبر • FTTS • Availability • Digital Transformation
          </span>
          <span className="font-mono text-[11px]">
            {activeScope === 'FTTS'
              ? 'مصدر البيانات: ftts.xlsx (Orange/Vodafone) & We.xlsx (WE)'
              : activeScope === 'ETAHA'
                ? 'مصدر البيانات: الاتاحه .xlsx (1,374 موقع)'
                : activeScope === 'TAHAWOL'
                  ? `مصدر البيانات: بيان التحول الرقمى.xlsx (${(tahawolSites?.length || 0).toLocaleString()} موقع)`
                  : `ملف مخصص: ${uploadedMetadata?.fileName}`}
          </span>
        </footer>
      </div>

      {/* Reason-by-Reason Breakdown Modal for متعذر & معوقات */}
      <ReasonBreakdownModal
        isOpen={Boolean(reasonBreakdownStatus)}
        onClose={() => setReasonBreakdownStatus(null)}
        sites={filteredSites}
        statusLabel={reasonBreakdownStatus || ''}
        operatorLabel={
          filters.company === 'WE'
            ? 'WE'
            : filters.company === 'Vodafone'
              ? 'Vodafone'
              : filters.company === 'Orange'
                ? 'Orange'
                : 'All Operators'
        }
        activeSectorLabel={(() => {
          const secs = toFilterArray(filters.sector);
          if (secs.length > 0) return secs.join(' • ');
          if (user && user.role !== 'admin' && user.sector && user.sector !== 'ALL') return user.sector;
          return undefined;
        })()}
        onSelectReasonSites={(reasonLabel, reasonSites) => {
          const parentStatus = reasonBreakdownStatus || '';
          setReasonBreakdownStatus(null);
          setCustomDetailsModal({
            title: `${parentStatus} — ${reasonLabel}`,
            sites: reasonSites,
          });
          setIsDetailsModalOpen(true);
        }}
        onViewAllCategorySites={(allCategorySites) => {
          const parentStatus = reasonBreakdownStatus || '';
          setReasonBreakdownStatus(null);
          setCustomDetailsModal({
            title: parentStatus,
            sites: allCategorySites,
          });
          setIsDetailsModalOpen(true);
        }}
      />

      {/* Support Entities Breakdown Modal ("الجهات المطلوب الدعم منها") for متعذرات & معوقات across all modules */}
      <SupportEntitiesModal
        isOpen={Boolean(weSupportEntitiesCategory)}
        onClose={() => setWeSupportEntitiesCategory(null)}
        sites={weSupportEntitiesCategory === 'obstacles' ? weObstaclesSitesList : weStalledSitesList}
        categoryKind={weSupportEntitiesCategory || 'unfeasible'}
        moduleLabel={activeModuleLabel}
        activeSectorLabel={(() => {
          const secs = toFilterArray(filters.sector);
          if (secs.length > 0) return secs.join(' • ');
          if (user && user.role !== 'admin' && user.sector && user.sector !== 'ALL') return user.sector;
          return undefined;
        })()}
        onSelectEntitySites={(entityLabel, entitySites) => {
          const isObs = weSupportEntitiesCategory === 'obstacles';
          setWeSupportEntitiesCategory(null);
          setCustomDetailsModal({
            title: `${isObs ? `معوقات ${activeModuleLabel}` : `متعذرات ${activeModuleLabel}`} — الجهة المطلوب الدعم منها: ${entityLabel}`,
            sites: entitySites,
          });
          setIsDetailsModalOpen(true);
        }}
      />

      {/* Hierarchical Sector -> Area Breakdown Modal ("توزيع القطاعات والمناطق") for متعذرات & معوقات across all modules */}
      <SectorAreaBreakdownModal
        isOpen={Boolean(weSectorAreaCategory)}
        onClose={() => setWeSectorAreaCategory(null)}
        sites={weSectorAreaCategory === 'obstacles' ? weObstaclesSitesList : weStalledSitesList}
        categoryKind={weSectorAreaCategory || 'unfeasible'}
        moduleLabel={activeModuleLabel}
        activeSectorLabel={(() => {
          const secs = toFilterArray(filters.sector);
          if (secs.length > 0) return secs.join(' • ');
          if (user && user.role !== 'admin' && user.sector && user.sector !== 'ALL') return user.sector;
          return undefined;
        })()}
        onSelectSites={(title, matchingSites) => {
          setWeSectorAreaCategory(null);
          setCustomDetailsModal({ title, sites: matchingSites });
          setIsDetailsModalOpen(true);
        }}
      />

      {/* Drill-down Modal with Error Boundary */}
      <ModalErrorBoundary
        isOpen={isDetailsModalOpen}
        onClose={() => {
          setIsDetailsModalOpen(false);
          setCustomDetailsModal(null);
        }}
        title="نافذة تفاصيل المواقع"
      >
        <SiteDetailsModal
          isOpen={isDetailsModalOpen}
          onClose={() => {
            setIsDetailsModalOpen(false);
            setCustomDetailsModal(null);
          }}
          sites={resolvedCustomDetailsSites ?? filteredSites}
          activeStatusFilter={customDetailsModal ? customDetailsModal.title : (modalFilterStatus || filters.status || undefined)}
          isTahawolScope={activeScope === 'TAHAWOL'}
          availableTahawolTags={activeScope === 'TAHAWOL' ? allTahawolTags : undefined}
          onBulkUpdateTahawolTags={
            activeScope === 'TAHAWOL' && canEditAny
              ? async (siteCodes, tag, action) => {
                const res = await bulkUpdateTahawolTags(siteCodes, tag, action);
                if (res.success) {
                  setToastMessage(
                    action === 'add'
                      ? `تم إسناد الوسم "${tag}" إلى ${res.count ?? siteCodes.length} موقع في التحول الرقمي ✅`
                      : `تم إزالة الوسم "${tag}" من ${res.count ?? siteCodes.length} موقع في التحول الرقمي ✅`
                  );
                }
                return res;
              }
              : undefined
          }
          onEditSite={!canEditAny ? undefined : (siteCode, editOptions) => {
            try {
              const targetCode = String(siteCode || '').trim().toUpperCase();
              if (!targetCode) return;

              if (activeScope === 'TAHAWOL') {
                const matchedTahawol = tahawolSites.find(
                  (s) => String(s?.siteCode || '').trim().toUpperCase() === targetCode
                );
                const thRec = tahawolRecords.find(
                  (r) => String(r?.['الكود'] || '').trim().toUpperCase() === targetCode
                ) || (matchedTahawol?.rawRecord as TahawolRecord) || null;
                const perm = checkMutationPermission('edit', thRec || matchedTahawol);
                if (!perm.allowed) {
                  setToastMessage(`⛔ ${perm.reason}`);
                  return;
                }

                setTahawolEditingSiteCode(targetCode);
                setTahawolEditingRecord(thRec);
                setTahawolModalMode('edit');
                setIsTahawolAddDataOpen(true);
                return;
              }

              if (activeScope === 'ETAHA' || activeScope === 'AVAILABILITY') {
                const matchedEtaha = etahaSites.find(
                  (s) => String(s?.siteCode || '').trim().toUpperCase() === targetCode
                );
                const etRec = etahaRecords.find(
                  (r) => String(r?.['Code'] || r?.['siteCode'] || r?.Code || '').trim().toUpperCase() === targetCode
                ) || (matchedEtaha?.rawRecord as EtahaRecord) || null;

                const perm = checkMutationPermission('edit', etRec || matchedEtaha);
                if (!perm.allowed) {
                  setToastMessage(`⛔ ${perm.reason}`);
                  return;
                }

                setEtahaEditingSiteCode(targetCode);
                setEtahaEditingRecord(etRec);
                setEtahaModalMode('edit');
                setIsEtahaAddDataOpen(true);
                return;
              }

              const matched =
                authorizedScopeData.find((s) => String(s?.siteCode || '').trim().toUpperCase() === targetCode) ||
                liveWeSites.find((s) => String(s?.siteCode || '').trim().toUpperCase() === targetCode) ||
                orangeSites.find((s) => String(s?.siteCode || '').trim().toUpperCase() === targetCode) ||
                vodafoneSites.find((s) => String(s?.siteCode || '').trim().toUpperCase() === targetCode);

              if (!matched) {
                setToastMessage(`⛔ الموقع (${targetCode}) غير موجود ضمن نطاقك الجغرافي.`);
                return;
              }

              const editPerm = checkMutationPermission('edit', matched);
              if (!editPerm.allowed) {
                setToastMessage(`⛔ ${editPerm.reason}`);
                return;
              }

              if (matched?.company === 'Orange') {
                const orgRec = orangeRecords.find(
                  (r) => String(r?.['Site code'] || r?.['site code'] || r?.[' Site code'] || r?.['Site Code'] || r?.siteCode || r?.HUBID || '').trim().toUpperCase() === targetCode
                ) || (matched?.rawRecord as OrangeRecord) || null;
                setOrangeEditingSiteCode(targetCode);
                setOrangeEditingRecord(orgRec);
                setOrangeModalMode('edit');
                setOrangeFocusAttachment(Boolean(editOptions?.focusAttachment));
                setIsOrangeAddDataOpen(true);
                return;
              }

              if (matched?.company === 'Vodafone') {
                const vdfRec = vodafoneRecords.find(
                  (r) => String(r?.['Site code'] || r?.['site code'] || r?.[' Site code'] || r?.siteCode || '').trim().toUpperCase() === targetCode
                ) || (matched?.rawRecord as VodafoneRecord) || null;
                setVodafoneEditingSiteCode(targetCode);
                setVodafoneEditingRecord(vdfRec);
                setVodafoneModalMode('edit');
                setIsVodafoneAddDataOpen(true);
                return;
              }

              if (matched) {
                const weRaw = weCentralRecords.find(
                  (r) => String(r?.['site code'] || r?.['Site code'] || (r as any)?.site_code || '').trim().toUpperCase() === targetCode
                ) || (matched?.rawRecord as WeRecord);
                const rawSiteStatus = String(weRaw?.['Site Status'] || weRaw?.['حالة الموقع'] || (matched.rawRecord?.['Site Status']) || '').replace(/\s+/g, ' ').trim();
                const cleanSiteStatus = rawSiteStatus && !isClassificationValue(rawSiteStatus) ? rawSiteStatus : 'ON AIR';
                const rawTasneef = weRaw?.['التصنيف'] || matched.classification || 'جاري مدني';

                setEditingRecord({
                  ...weRaw,
                  'site code': matched.siteCode || targetCode,
                  'Exc sector': matched.sector,
                  'Sectores': matched.sector,
                  'Sectore': matched.sector,
                  'السنترال': matched.central || '',
                  'الادارة العامة لتنفيذ الشبكات': matched.generalAdmin || '',
                  'اداره التنفيذ المختصه': matched.competentAdmin || '',
                  'Zone': matched.competentAdmin || '',
                  'Exc Zone': matched.generalAdmin || '',
                  'المسئولية': matched.civilContractor || '',
                  'Type': weRaw?.['Type'] || matched.rawRecord?.['Type'] || 'New',
                  'Site Status': cleanSiteStatus,
                  'التصنيف': rawTasneef,
                  'اسباب التعذر': weRaw?.['اسباب التعذر'] || matched.obstacleReason || 'لا يوجد تعذر',
                  'نسبة الإنجاز %': String(matched.progressPercent || 0),
                  'التاريخ المتوقع للانتهاء': weRaw?.['التاريخ المتوقع للانتهاء'] || matched.expectedDate || '',
                  'تاريخ التسليم': weRaw?.['تاريخ التسليم'] || matched.deliveryDate || '',
                  'التاريخ الفعلى للانتهاء': weRaw?.['التاريخ الفعلى للانتهاء'] || weRaw?.['تاريخ التسليم'] || matched.deliveryDate || '',
                  'الملاحظات': weRaw?.['الملاحظات'] || matched.notes || '',
                  'المستند': weRaw?.['المستند'] || (weRaw as any)?.stalledProofName || matched.documentName || '',
                  documentUrl: (weRaw as any)?.stalledProofUrl || weRaw?.documentUrl || matched.documentUrl || '',
                  attachmentUrl: weRaw?.attachmentUrl || matched.attachmentUrl || weRaw?.documentUrl || (weRaw as any)?.stalledProofUrl || matched.documentUrl || '',
                  _id: weRaw?._id || matched.id || '',
                });
              } else {
                setEditingRecord(null);
              }
              setEditingSiteCode(targetCode);
              setWeModalMode('edit');
              setIsWeAddDataOpen(true);
            } catch (err: any) {
              console.error('Error opening edit site modal:', err);
              setToastMessage(`تعذر فتح نافذة التعديل للموقع (${siteCode}): ${err?.message || ''}`);
            }
          }}
          onAddNewSite={() => {
            if (activeScope === 'ETAHA' || activeScope === 'AVAILABILITY') {
              setEtahaEditingSiteCode(undefined);
              setEtahaEditingRecord(null);
              setEtahaModalMode('add');
              setIsEtahaAddDataOpen(true);
            } else if (filters.company === 'Orange') {
              setOrangeEditingSiteCode(undefined);
              setOrangeEditingRecord(null);
              setOrangeModalMode('add');
              setIsOrangeAddDataOpen(true);
            } else if (filters.company === 'Vodafone') {
              setVodafoneEditingSiteCode(undefined);
              setVodafoneEditingRecord(null);
              setVodafoneModalMode('add');
              setIsVodafoneAddDataOpen(true);
            } else {
              setEditingSiteCode(undefined);
              setEditingRecord(null);
              setWeModalMode('add');
              setIsWeAddDataOpen(true);
            }
          }}
          onDeleteSite={async (siteOrCode) => {
            try {
              const rawCode = typeof siteOrCode === 'string' ? siteOrCode : siteOrCode?.siteCode;
              const code = String(rawCode || '').trim();
              if (!code) return;
              const targetCode = code.toUpperCase();
              const matched = authorizedScopeData.find((s) => String(s?.siteCode || '').trim().toUpperCase() === targetCode);
              const delPerm = checkMutationPermission('delete', matched || (typeof siteOrCode === 'object' ? siteOrCode : undefined));
              if (!delPerm.allowed) {
                setToastMessage(`⛔ ${delPerm.reason}`);
                return;
              }
              if (activeScope === 'ETAHA' || activeScope === 'AVAILABILITY' || matched?.company === 'Availability' || matched?.company === 'الإتاحة') {
                await deleteEtahaRecord(code);
                setDeletedSiteCodes((prev) => {
                  const next = new Set(prev);
                  next.add(targetCode);
                  persistDeletedSiteCodes(next);
                  return next;
                });
                setToastMessage(`تم حذف وإلغاء مشروع الإتاحة (${code}) بنجاح ✅`);
              } else if (matched?.company === 'Orange') {
                await deleteOrangeRecord(code);
                setDeletedSiteCodes((prev) => {
                  const next = new Set(prev);
                  next.add(targetCode);
                  persistDeletedSiteCodes(next);
                  return next;
                });
                setToastMessage(`تم حذف وإلغاء موقع Orange (${code}) بنجاح ✅`);
              } else if (matched?.company === 'Vodafone') {
                await deleteVodafoneRecord(code);
                setDeletedSiteCodes((prev) => {
                  const next = new Set(prev);
                  next.add(targetCode);
                  persistDeletedSiteCodes(next);
                  return next;
                });
                setToastMessage(`تم حذف وإلغاء موقع Vodafone (${code}) بنجاح ✅`);
              } else {
                handleDeleteSite(siteOrCode);
              }
            } catch (err: any) {
              console.error('Error deleting site:', err);
              setToastMessage(`حدث خطأ أثناء حذف الموقع: ${err?.message || ''}`);
            }
          }}
          onDeleteBulkSites={async (siteCodes) => {
            await handleBulkDeleteSites(siteCodes);
          }}
        />
      </ModalErrorBoundary>

      <WeDataAnalysisModal
        isOpen={isWeAnalysisOpen}
        onClose={() => setIsWeAnalysisOpen(false)}
        weSites={authorizedWeSites}
      />
      <WeDataManagerModal
        isOpen={isWeManagerOpen}
        onClose={() => setIsWeManagerOpen(false)}
        records={authorizedWeCentralRecords}
        onRefresh={async () => {
          await Promise.all([refetchWeRecords(false, true), refetchWeCodes(true)]);
        }}
        onAddNew={() => {
          if (!hasGlobalAccess) return;
          setEditingSiteCode(undefined);
          setEditingRecord(null);
          setWeModalMode('add');
          setIsWeAddDataOpen(true);
        }}
        onEditRecord={(siteCode, record) => {
          const perm = checkMutationPermission('edit', record || allowedSectorsList[0]);
          if (!perm.allowed) {
            setToastMessage(`⛔ ${perm.reason}`);
            return;
          }
          setEditingSiteCode(siteCode);
          setEditingRecord(record || null);
          setWeModalMode('edit');
          setIsWeAddDataOpen(true);
        }}
      />
      <ModalErrorBoundary
        isOpen={isWeAddDataOpen}
        onClose={() => {
          setIsWeAddDataOpen(false);
          setEditingSiteCode(undefined);
          setEditingRecord(null);
        }}
        title="نافذة تعديل موقع WE"
      >
        <WeAddDataModal
          isOpen={isWeAddDataOpen}
          onClose={() => {
            setIsWeAddDataOpen(false);
            setEditingSiteCode(undefined);
            setEditingRecord(null);
          }}
          allSiteCodes={authorizedWeCodes}
          initialSiteCode={editingSiteCode}
          initialRecord={editingRecord}
          mode={weModalMode}
          sitesData={authorizedScopeData}
          onSaved={handleWeRecordSaved}
          onSwitchToBulk={() => {
            setIsWeAddDataOpen(false);
            setIsBulkImportOpen(true);
          }}
        />
      </ModalErrorBoundary>
      {/* WE Excel Bulk Import Modal (Unlocked Editable Template & Upload for Editors "محرر" & Admins) */}
      <WeBulkImportModal
        isOpen={isBulkImportOpen}
        onClose={() => setIsBulkImportOpen(false)}
        baselineSites={(() => {
          const base = liveWeSites.length > 0 ? liveWeSites : combinedFttsSites.filter((s) => s.company === 'WE');
          return filterByUserScope(base);
        })()}
        userSector={user?.sector}
        isAdmin={user?.role === 'admin'}
        isEditor={user?.role === 'editor' || canEditAny}
        onSwitchToManual={() => {
          setIsBulkImportOpen(false);
          setEditingSiteCode(undefined);
          setEditingRecord(null);
          setWeModalMode(user?.role === 'admin' ? 'add' : 'edit');
          setIsWeAddDataOpen(true);
        }}
        onSuccess={(savedRecords, stats) => {
          savedRecords.forEach((r) => updateOrAddRecordLocally(r));
          refetchWeRecords(false, true);
          refetchWeCodes(true);
          const detail = stats
            ? ` (${stats.insertedCount} إضافة جديدة، ${stats.updatedCount} تحديث)`
            : '';
          setToastMessage(`تم استيراد وحفظ ${savedRecords.length} موقع لـ WE بنجاح في قاعدة البيانات المركزية${detail} ✅`);
        }}
      />

      {/* ── Orange Modules ── */}
      <OrangeDataAnalysisModal
        isOpen={isOrangeAnalysisOpen}
        onClose={() => setIsOrangeAnalysisOpen(false)}
        orangeSites={authorizedOrangeSites}
      />

      <ModalErrorBoundary
        isOpen={isOrangeAddDataOpen}
        onClose={() => {
          setIsOrangeAddDataOpen(false);
          setOrangeEditingSiteCode(undefined);
          setOrangeEditingRecord(null);
          setOrangeFocusAttachment(false);
        }}
        title="نافذة تعديل موقع Orange"
      >
        <OrangeAddDataModal
          isOpen={isOrangeAddDataOpen}
          onClose={() => {
            setIsOrangeAddDataOpen(false);
            setOrangeEditingSiteCode(undefined);
            setOrangeEditingRecord(null);
            setOrangeFocusAttachment(false);
          }}
          allSiteCodes={authorizedOrangeSites.map((s) => s.siteCode)}
          initialSiteCode={orangeEditingSiteCode}
          initialRecord={orangeEditingRecord}
          mode={orangeModalMode}
          sitesData={authorizedOrangeSites}
          focusAttachmentSection={orangeFocusAttachment}
          onSave={async (record) => {
            const perm = checkMutationPermission(orangeModalMode === 'add' ? 'add' : 'edit', record);
            if (!perm.allowed) {
              setToastMessage(`⛔ ${perm.reason}`);
              return { success: false, error: perm.reason };
            }
            const res = await saveOrangeRecord(record);
            if (res.success) {
              const code = record['Site code'] || record['site code'] || (record as any).site_code || '';
              if (code) {
                setDeletedSiteCodes((prev) => {
                  const next = new Set(prev);
                  next.delete(String(code).trim().toUpperCase());
                  persistDeletedSiteCodes(next);
                  return next;
                });
              }
              setToastMessage(res.message || `تم حفظ وتحديث بيانات موقع Orange (${code}) بنجاح في قاعدة البيانات ✅`);
            } else {
              setToastMessage(`❌ خطأ: ${res.error || 'فشل حفظ وتحديث الموقع في قاعدة البيانات'}`);
            }
            return res;
          }}
          onSwitchToBulk={() => {
            setIsOrangeAddDataOpen(false);
            setIsOrangeBulkImportOpen(true);
          }}
        />
      </ModalErrorBoundary>

      <OrangeBulkImportModal
        isOpen={isOrangeBulkImportOpen}
        onClose={() => setIsOrangeBulkImportOpen(false)}
        baselineSites={authorizedOrangeSites}
        onSuccess={async (savedRecords) => {
          const firstDenied = savedRecords
            .map((rec) => checkMutationPermission('add', rec))
            .find((perm) => !perm.allowed);
          if (firstDenied) {
            setToastMessage(`⛔ ${firstDenied.reason}`);
            return { success: false, savedCount: 0, insertedCount: 0, updatedCount: 0, error: firstDenied.reason };
          }
          const res = await bulkImportOrangeRecords(savedRecords);
          if (res.success) {
            await refetchOrangeRecords(true);
            const detail = ` (${res.insertedCount} إضافة جديدة، ${res.updatedCount} تحديث)`;
            setToastMessage(`تم استيراد وحفظ ${res.savedCount} موقع لـ Orange بنجاح في قاعدة البيانات${detail} ✅`);
          } else {
            setToastMessage(`خطأ أثناء استيراد مواقع Orange: ${res.error || 'فشل الحفظ'}`);
          }
          return res;
        }}
        onSwitchToManual={() => {
          setIsOrangeBulkImportOpen(false);
          setOrangeEditingSiteCode(undefined);
          setOrangeEditingRecord(null);
          setOrangeModalMode('edit');
          setIsOrangeAddDataOpen(true);
        }}
      />

      <VodafoneBulkImportModal
        isOpen={isVodafoneBulkImportOpen}
        onClose={() => setIsVodafoneBulkImportOpen(false)}
        baselineSites={authorizedVodafoneSites}
        onSuccess={async (savedRecords) => {
          const firstDenied = savedRecords
            .map((rec) => checkMutationPermission('add', rec))
            .find((perm) => !perm.allowed);
          if (firstDenied) {
            setToastMessage(`⛔ ${firstDenied.reason}`);
            return { success: false, savedCount: 0, insertedCount: 0, updatedCount: 0, error: firstDenied.reason };
          }
          const res = await bulkImportVodafoneRecords(savedRecords);
          if (res.success) {
            await refetchVodafoneRecords(true);
            const detail = ` (${res.insertedCount} إضافة جديدة، ${res.updatedCount} تحديث)`;
            setToastMessage(`تم استيراد وحفظ ${res.savedCount} موقع لـ Vodafone بنجاح في قاعدة البيانات${detail} ✅`);
          } else {
            setToastMessage(`خطأ أثناء استيراد مواقع Vodafone: ${res.error || 'فشل الحفظ'}`);
          }
          return res;
        }}
        onSwitchToManual={() => {
          setIsVodafoneBulkImportOpen(false);
          setVodafoneEditingSiteCode(undefined);
          setVodafoneEditingRecord(null);
          setVodafoneModalMode('edit');
          setIsVodafoneAddDataOpen(true);
        }}
      />

      {/* ── Vodafone Analysis Modal ── */}
      <VodafoneDataAnalysisModal
        isOpen={isVodafoneAnalysisOpen}
        onClose={() => setIsVodafoneAnalysisOpen(false)}
        vodafoneSites={authorizedVodafoneSites}
        activeFilters={filters}
        onEditSite={(code) => {
          const matchedVdf = authorizedVodafoneSites.find(
            (s) => String(s?.siteCode || '').trim().toUpperCase() === String(code || '').trim().toUpperCase()
          );
          const perm = checkMutationPermission('edit', matchedVdf || code);
          if (!perm.allowed) {
            setToastMessage(`⛔ ${perm.reason}`);
            return;
          }
          setVodafoneEditingSiteCode(code);
          setVodafoneEditingRecord(null);
          setVodafoneModalMode('edit');
          setIsVodafoneAddDataOpen(true);
        }}
      />

      {/* Vodafone Add / Edit Data Modal */}
      <ModalErrorBoundary
        isOpen={isVodafoneAddDataOpen}
        onClose={() => {
          setIsVodafoneAddDataOpen(false);
          setVodafoneEditingSiteCode(undefined);
          setVodafoneEditingRecord(null);
        }}
        title="نافذة تعديل موقع Vodafone"
      >
        <VodafoneAddDataModal
          isOpen={isVodafoneAddDataOpen}
          onClose={() => {
            setIsVodafoneAddDataOpen(false);
            setVodafoneEditingSiteCode(undefined);
            setVodafoneEditingRecord(null);
          }}
          allSiteCodes={authorizedVodafoneSites.map((s) => s.siteCode)}
          initialSiteCode={vodafoneEditingSiteCode}
          initialRecord={vodafoneEditingRecord}
          mode={vodafoneModalMode}
          sitesData={authorizedVodafoneSites}
          onSave={async (record) => {
            const perm = checkMutationPermission(vodafoneModalMode === 'add' ? 'add' : 'edit', record);
            if (!perm.allowed) {
              setToastMessage(`⛔ ${perm.reason}`);
              return { success: false, cloudSaved: false, error: perm.reason };
            }
            const code = String(record['Site code'] || record['site code'] || (record as any).site_code || '').trim().toUpperCase();
            if (code) {
              setDeletedSiteCodes((prev) => {
                const next = new Set(prev);
                next.delete(code);
                next.delete(`VDF-${code}`);
                persistDeletedSiteCodes(next);
                return next;
              });
            }
            const res = await saveVodafoneRecord(record);
            if (res.success && (res as any).cloudSaved === true) {
              setToastMessage(res.message || `تم حفظ وتحديث بيانات موقع Vodafone (${code}) بنجاح في قاعدة البيانات ✅`);
            } else {
              setToastMessage(`❌ تعذر حفظ الموقع (${code}): ${res.error || 'لم تؤكد قاعدة البيانات تحديث السجل'}`);
            }
            return res;
          }}
          onSwitchToBulk={() => {
            setIsVodafoneAddDataOpen(false);
            setIsVodafoneBulkImportOpen(true);
          }}
        />
      </ModalErrorBoundary>

      {/* Availability (الإتاحة) Bulk Import Modal */}
      <EtahaBulkImportModal
        isOpen={isEtahaBulkImportOpen}
        onClose={() => setIsEtahaBulkImportOpen(false)}
        baselineSites={authorizedEtahaSites}
        onSuccess={async (savedRecords) => {
          const firstDenied = savedRecords
            .map((rec) => checkMutationPermission('add', rec))
            .find((perm) => !perm.allowed);
          if (firstDenied) {
            setToastMessage(`⛔ ${firstDenied.reason}`);
            return { success: false, savedCount: 0, insertedCount: 0, updatedCount: 0, error: firstDenied.reason };
          }
          const res = await bulkImportEtahaRecords(savedRecords);
          if (res.success) {
            await refetchEtahaRecords(true);
            const detail = ` (${res.insertedCount} إضافة جديدة، ${res.updatedCount} تحديث)`;
            setToastMessage(`تم استيراد وحفظ ${res.savedCount} مشروع بنجاح في قاعدة بيانات الإتاحة${detail} ✅`);
          } else {
            setToastMessage(`خطأ أثناء استيراد بيانات الإتاحة: ${res.error || 'فشل الحفظ'}`);
          }
          return res;
        }}
        onSwitchToManual={() => {
          setIsEtahaBulkImportOpen(false);
          setEtahaEditingSiteCode(undefined);
          setEtahaEditingRecord(null);
          setEtahaModalMode('edit');
          setIsEtahaAddDataOpen(true);
        }}
      />

      {/* Availability (الإتاحة) Add / Edit Data Modal */}
      <ModalErrorBoundary
        isOpen={isEtahaAddDataOpen}
        onClose={() => {
          setIsEtahaAddDataOpen(false);
          setEtahaEditingSiteCode(undefined);
          setEtahaEditingRecord(null);
        }}
        title="نافذة تعديل مشروع Availability"
      >
        <EtahaAddDataModal
          isOpen={isEtahaAddDataOpen}
          onClose={() => {
            setIsEtahaAddDataOpen(false);
            setEtahaEditingSiteCode(undefined);
            setEtahaEditingRecord(null);
          }}
          allSiteCodes={authorizedEtahaSites.map((s) => s.siteCode)}
          initialSiteCode={etahaEditingSiteCode}
          initialRecord={etahaEditingRecord}
          mode={etahaModalMode}
          sitesData={authorizedEtahaSites}
          onSave={async (record) => {
            const perm = checkMutationPermission(etahaModalMode === 'add' ? 'add' : 'edit', record);
            if (!perm.allowed) {
              setToastMessage(`⛔ ${perm.reason}`);
              return { success: false, error: perm.reason };
            }
            const res = await saveEtahaRecord(record);
            if (res.success) {
              const code = record['Code'] || record['siteCode'] || record['code'] || '';
              if (code) {
                setDeletedSiteCodes((prev) => {
                  const next = new Set(prev);
                  next.delete(String(code).trim().toUpperCase());
                  persistDeletedSiteCodes(next);
                  return next;
                });
              }
              await refetchEtahaRecords(true);
              setToastMessage(`تم حفظ وتحديث بيانات مشروع الإتاحة (${code}) بنجاح ✅`);
            } else {
              setToastMessage(`حدث خطأ أثناء حفظ بيانات الإتاحة: ${res.error || ''}`);
            }
            return res;
          }}
          onBulkSave={async (savedRecords) => {
            const firstDenied = savedRecords
              .map((rec) => checkMutationPermission('add', rec))
              .find((perm) => !perm.allowed);
            if (firstDenied) {
              setToastMessage(`⛔ ${firstDenied.reason}`);
              return { success: false, savedCount: 0, insertedCount: 0, updatedCount: 0, error: firstDenied.reason };
            }
            const res = await bulkImportEtahaRecords(savedRecords);
            if (res.success) {
              await refetchEtahaRecords(true);
              const detail = ` (${res.insertedCount} إضافة جديدة، ${res.updatedCount} تحديث)`;
              setToastMessage(`تم استيراد وحفظ ${res.savedCount} مشروع بنجاح في قاعدة بيانات الإتاحة${detail} ✅`);
            } else {
              setToastMessage(`خطأ أثناء استيراد بيانات الإتاحة: ${res.error || 'فشل الحفظ'}`);
            }
            return res;
          }}
          onSwitchToBulk={() => {
            setIsEtahaAddDataOpen(false);
            setIsEtahaBulkImportOpen(true);
          }}
        />
      </ModalErrorBoundary>

      {/* Digital Transformation (التحول الرقمي) Add / Edit Modal with Error Boundary */}
      <ModalErrorBoundary
        isOpen={isTahawolAddDataOpen}
        onClose={() => {
          setIsTahawolAddDataOpen(false);
          setTahawolEditingSiteCode(undefined);
          setTahawolEditingRecord(null);
        }}
        title="نافذة إدارة مشروعات التحول الرقمي"
      >
        <TahawolAddDataModal
          isOpen={isTahawolAddDataOpen}
          onClose={() => {
            setIsTahawolAddDataOpen(false);
            setTahawolEditingSiteCode(undefined);
            setTahawolEditingRecord(null);
          }}
          allSiteCodes={authorizedTahawolSites.map((s) => s.siteCode)}
          initialSiteCode={tahawolEditingSiteCode}
          initialRecord={tahawolEditingRecord}
          mode={tahawolModalMode}
          sitesData={authorizedTahawolSites}
          availableTags={allTahawolTags}
          onSwitchToBulk={() => {
            setIsTahawolAddDataOpen(false);
            setIsTahawolBulkImportOpen(true);
          }}
          onSave={async (record) => {
            const perm = checkMutationPermission(tahawolModalMode === 'add' ? 'add' : 'edit', record);
            if (!perm.allowed) {
              setToastMessage(`⛔ ${perm.reason}`);
              return { success: false, error: perm.reason };
            }
            const res = await saveTahawolRecord(record);
            if (res.success) {
              const code = String(record['الكود'] || '').trim();
              if (code) {
                setDeletedSiteCodes((prev) => {
                  const next = new Set(prev);
                  next.delete(code.toUpperCase());
                  persistDeletedSiteCodes(next);
                  return next;
                });
              }
              setToastMessage(`تم حفظ وتحديث بيانات مشروع التحول الرقمي (${code}) بنجاح ✅`);
            } else {
              setToastMessage(`حدث خطأ أثناء حفظ بيانات التحول الرقمي: ${res.error || ''}`);
            }
            return res;
          }}
        />
      </ModalErrorBoundary>

      {/* Digital Transformation (التحول الرقمي) Bulk Excel Import Modal */}
      <ModalErrorBoundary
        isOpen={isTahawolBulkImportOpen}
        onClose={() => setIsTahawolBulkImportOpen(false)}
        title="نافذة الإضافة الجماعية عبر إكسيل — التحول الرقمي"
      >
        <TahawolBulkImportModal
          isOpen={isTahawolBulkImportOpen}
          onClose={() => setIsTahawolBulkImportOpen(false)}
          existingSites={authorizedTahawolSites}
          onSwitchToManual={() => {
            setIsTahawolBulkImportOpen(false);
            setTahawolEditingSiteCode(undefined);
            setTahawolEditingRecord(null);
            setTahawolModalMode('add');
            setIsTahawolAddDataOpen(true);
          }}
          onImportBulk={async (records) => {
            const firstDenied = records
              .map((rec) => checkMutationPermission('add', rec))
              .find((perm) => !perm.allowed);
            if (firstDenied) {
              setToastMessage(`⛔ ${firstDenied.reason}`);
              return { success: false, error: firstDenied.reason };
            }
            const res = await saveTahawolRecordsBulk(records);
            if (res.success) {
              await refetchTahawolRecords(true);
              setDeletedSiteCodes((prev) => {
                const next = new Set(prev);
                records.forEach((r) => {
                  const code = String(r['الكود'] || '').trim().toUpperCase();
                  if (code) next.delete(code);
                });
                persistDeletedSiteCodes(next);
                return next;
              });
              setToastMessage(`تمت إضافة ${res.insertedCount ?? records.length} موقع تحول رقمي جديد بنجاح عبر إكسيل ✅`);
            } else {
              setToastMessage(`خطأ أثناء الإضافة الجماعية للتحول الرقمي: ${res.error || 'فشل الحفظ'}`);
            }
            return res;
          }}
        />
      </ModalErrorBoundary>

      {/* Excel Uploader Modal */}
      <ExcelUploaderModal
        isOpen={isUploadModalOpen}
        onClose={() => setIsUploadModalOpen(false)}
        onApplyData={handleApplyUploadedData}
        onResetToDefault={handleResetToDefault}
        activeMetadata={uploadedMetadata}
      />

      {/* Bulk Delete Modal (Multi-Select & Excel File Bulk Delete) */}
      <BulkDeleteModal
        isOpen={isQuickDeleteModalOpen}
        onClose={() => {
          setIsQuickDeleteModalOpen(false);
          setQuickDeleteSelectedCode('');
          setQuickDeleteTargetCompany(undefined);
        }}
        sites={
          quickDeleteTargetCompany
            ? authorizedScopeData.filter((s) => s.company === quickDeleteTargetCompany)
            : (filters.company && filters.company !== 'All'
              ? authorizedScopeData.filter((s) => s.company === filters.company)
              : authorizedScopeData)
        }
        initialSelectedCodes={quickDeleteSelectedCode ? [quickDeleteSelectedCode] : []}
        activeScopeLabel={
          activeScope === 'TAHAWOL'
            ? 'مشروعات التحول الرقمي'
            : activeScope === 'ETAHA'
              ? 'مشروعات الإتاحة'
              : quickDeleteTargetCompany
                ? `مواقع ${quickDeleteTargetCompany}`
                : 'مواقع FTTS'
        }
        onDeleteBulk={async (siteCodes) => {
          await handleBulkDeleteSites(siteCodes, quickDeleteTargetCompany || filters.company);
          setIsQuickDeleteModalOpen(false);
          setQuickDeleteSelectedCode('');
          setQuickDeleteTargetCompany(undefined);
        }}
      />

      {/* Login & Sector Permissions Modal */}
      <LoginModal
        isOpen={isLoginModalOpen}
        onClose={closeLoginModal}
      />

      {/* Admin-only User Management Modal */}
      <UserManagementModal />

      {/* Admin-only Activity & Sessions Log Modal */}
      <ActivitySessionsModal />

      {/* Backup Email Configuration & Sending Modal */}
      <BackupEmailConfigModal
        isOpen={isBackupSettingsOpen}
        onClose={() => setIsBackupSettingsOpen(false)}
        onSendWithCredentials={handleEmailBackup}
        isSending={isEmailingBackup}
        targetEmail="Elsoltanalex@gmail.com"
      />
    </div>
  );
};
