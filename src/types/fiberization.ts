// src/types/fiberization.ts
// Types & interfaces for the Fiberization & Materials module

export type FiberizationTechnology = 'Traditional' | 'ODN';

export type FiberizationSubTab =
  | 'reconciliation'
  | 'sources'
  | 'projects'
  | 'project-detail'
  | 'materials'
  | 'rates'
  | 'quota';

/**
 * Raw/normalized project activity row following the Fiberization2 Excel schema (21 columns)
 */
export interface FiberizationProjectRow {
  id: string;
  projectCode: string;
  projectLongCode: string;
  regionalDirectors: string;
  regionalSectors: string;
  executionSectors: string;
  executionGMs: string;
  executionDepartments: string;
  regionalGMs: string;
  projectName: string;
  exchange: string;
  plannedYear: string;
  msan: number;
  customers: number;
  homePassed: number;
  passiveNodes: number;
  technology: FiberizationTechnology;
  poDate: string;
  company: string;
  activity: string;
  achievedPassiveNodes: number;
  achievedMsan: number;
  createdAt?: string;
  updatedAt?: string;
}

/**
 * Aggregated project-level view combining all activities belonging to a Project Long Code.
 * MSAN & Passive Nodes are project totals (not multiplied by the number of activity rows).
 */
export interface FiberizationProjectSummary {
  projectLongCode: string;
  projectCodes: string[];
  primaryProjectCode: string;
  projectName: string;
  exchange: string;
  plannedYear: string;
  regionalDirectors: string;
  regionalSectors: string;
  executionSectors: string;
  executionGMs: string;
  executionDepartments: string;
  regionalGMs: string;
  company: string;
  companies?: string[];
  technology: FiberizationTechnology;
  poDate: string;
  msan: number;
  customers: number;
  homePassed: number;
  passiveNodes: number;
  achievedMsan: number;
  achievedPassiveNodes: number;
  activityCount: number;
  completedActivities: number;
  activities: FiberizationProjectRow[];
}

/**
 * Material catalog item following the "بيان المهمات بأرقام الشطب" schema
 */
export interface MaterialCatalogItem {
  id: string;
  writeOffCode: string;
  normalizedWriteOffCode: string;
  itemName: string;
  itemNameAlt?: string;
  unit: string;
  createdAt?: string;
  updatedAt?: string;
}

/**
 * Editable Cabinet / Node Consumption Rate rule per MSAN & per Passive Node
 */
export interface ConsumptionRateItem {
  id: string;
  writeOffCode: string;
  normalizedWriteOffCode: string;
  itemName: string;
  unit: string;
  technology: FiberizationTechnology | 'ALL';
  stage?: string;
  ratePerMsan: number;
  ratePerPassiveNode: number;
  notes?: string;
  updatedAt?: string;
  updatedBy?: string;
}

/**
 * Material issuance transaction / allocation entry per project & write-off code
 */
export interface MaterialIssuanceRecord {
  id: string;
  projectLongCode: string;
  projectCode?: string;
  projectNumber?: string;
  projectName?: string;
  company?: string;
  executionSectors?: string;
  executionDepartments?: string;
  disbursementType?: string;
  monthKey?: string;
  writeOffCode: string;
  normalizedWriteOffCode: string;
  itemName: string;
  unit: string;
  issuedQty: number;
  issueDate: string;
  sourceType?: 'manual' | 'yomiat_import' | 'rate_sheet_import';
  notes?: string;
  createdBy?: string;
  createdAt?: string;
  updatedAt?: string;
}

/**
 * Periodic Physical Company Stock / Inventory Snapshot ("رصيد الشركة")
 */
export interface CompanyStockRecord {
  id: string;
  company: string;
  executionSectors?: string;
  writeOffCode: string;
  normalizedWriteOffCode: string;
  itemName: string;
  unit: string;
  stockQty: number;
  snapshotDate: string;
  notes?: string;
  createdBy?: string;
  createdAt?: string;
  updatedAt?: string;
}

/**
 * Project Material Allocation & Fieldbook Tracking ("شيت التخصيص")
 */
export interface ProjectAllocationRecord {
  id: string;
  projectCode: string;
  projectLongCode: string;
  projectNumber: string;
  projectName?: string;
  company: string;
  regionalDirectors: string;
  executionSectors: string;
  executionDepartments?: string;
  executionYear: string;
  contract1: string;
  contract2: string;
  contract3: string;
  writeOffCode: string;
  normalizedWriteOffCode: string;
  itemName: string;
  unit: string;
  plannedQty: number;
  issuedQty: number;
  transferInQty: number;
  transferOutQty: number;
  fieldbookUsedQty: number;
  netBalance: number;
  remainingWithCompany: number;
  requestedQty: number;
  notes?: string;
  createdBy?: string;
  createdAt?: string;
  updatedAt?: string;
}

export type QuotaStatus = 'within_quota' | 'near_limit' | 'exceeded' | 'no_rate';

export interface ProjectMaterialQuotaStatus {
  projectLongCode: string;
  projectName: string;
  company: string;
  executionSectors: string;
  technology: FiberizationTechnology;
  msan: number;
  passiveNodes: number;
  writeOffCode: string;
  normalizedWriteOffCode: string;
  itemName: string;
  unit: string;
  ratePerMsan: number;
  ratePerPassiveNode: number;
  allowedQuota: number;
  issuedQty: number;
  remainingAllowed: number;
  utilizationPct: number;
  exceedsQuota: boolean;
  excessQty: number;
  status: QuotaStatus;
  hasConfiguredRate: boolean;
}

export interface IssuanceQuotaCheckResult {
  allowedQuota: number;
  alreadyIssuedQty: number;
  requestedQty: number;
  projectedTotalIssued: number;
  remainingBefore: number;
  remainingAfter: number;
  wouldExceed: boolean;
  excessQty: number;
  hasConfiguredRate: boolean;
}

export interface CompanyActivityProgressItem {
  id: string;
  projectCode: string;
  activity: string;
  executionDepartments: string;
  executionGMs: string;
  poDate: string;
  msanTarget: number;
  msanAchieved: number;
  msanRemaining: number;
  msanCompletionPct: number;
  passiveTarget: number;
  passiveAchieved: number;
  passiveRemaining: number;
  passiveCompletionPct: number;
}

export interface ProjectCompanyBreakdown {
  company: string;
  msanTarget: number;
  msanAchievedMax: number;
  msanAchievedPhysical: number;
  msanRemainingPhysical: number;
  passiveTarget: number;
  passiveAchievedMax: number;
  passiveAchievedPhysical: number;
  passiveRemainingPhysical: number;
  activitiesCount: number;
  activeActivitiesCount: number;
  avgCompletionPct: number;
  activities: CompanyActivityProgressItem[];
  materialQuotas: ProjectMaterialQuotaStatus[];
}

export interface MaterialRequestCheckVerdict {
  allowedQuota: number;
  alreadyIssuedQty: number;
  requestedQty: number;
  projectedTotalIssued: number;
  remainingBefore: number;
  remainingAfter: number;
  wouldExceed: boolean;
  excessQty: number;
  hasConfiguredRate: boolean;
  verdict: 'ALLOWED' | 'EXCEEDS_QUOTA' | 'NO_RATE';
  verdictLabelAr: string;
}

export type ReconciliationLevel = 'item' | 'project' | 'department' | 'sector' | 'enterprise';

export type IssuanceEligibilityStatus = 'ALLOWED' | 'HOLD' | 'NO_RATE';

export interface ReconciliationFilterOptions {
  sector?: string;
  department?: string;
  company?: string;
  projectLongCode?: string;
  writeOffCode?: string;
  technology?: FiberizationTechnology | 'ALL';
  searchQuery?: string;
  eligibilityFilter?: IssuanceEligibilityStatus | 'ALL';
  varianceFilter?: 'ALL' | 'SURPLUS' | 'DEFICIT' | 'BALANCED';
  assumedMonthlyCabinetsPace?: number;
  stockHoldMonthsThreshold?: number;
  unexecutedCustodyHoldPct?: number;
}

export interface IssuanceEligibilityDecision {
  status: IssuanceEligibilityStatus;
  labelAr: string;
  labelEn: string;
  reasonAr: string;
  allowedToDrawQty: number;
}

export interface ReconciliationRow {
  key: string;
  level: ReconciliationLevel;
  label: string;
  subLabel?: string;
  sector?: string;
  department?: string;
  company?: string;
  projectLongCode?: string;
  projectCode?: string;
  writeOffCode?: string;
  normalizedWriteOffCode?: string;
  unit?: string;
  stage?: string;
  plannedPassive: number;
  achievedPassive: number;
  remainingPassive: number;
  plannedMsan: number;
  achievedMsan: number;
  remainingMsan: number;
  ratePerPassive: number;
  ratePerMsan: number;
  plannedMaterialQty: number;
  quotaAllowedQty: number;
  issuedGrossQty: number;
  transferInQty: number;
  transferOutQty: number;
  netIssuedQty: number;
  fieldbookUsedQty: number;
  hasFieldbookBaseline: boolean;
  executionBaselineSource: 'fieldbook' | 'cabinet_rate';
  cabinetExecutedEquivalentQty: number;
  effectiveExecutedQty: number;
  fieldbookVsRateVarianceQty: number;
  unexecutedCustodyPct: number;
  companyStockQty: number;
  remainingWithCompanyQty: number;
  plusMinusVarianceQty: number;
  remainingAllowedQuotaQty: number;
  equivalentCabinetsCovered: number;
  cabinetsVariance: number;
  monthlyBurnRateQty: number;
  monthsOfCover: number | null;
  monthsOfCoverBasis: 'company_stock' | 'surplus_on_hand' | 'remaining_quota' | 'none';
  requestedQty: number;
  eligibilityStatus: IssuanceEligibilityStatus;
  eligibilityLabelAr: string;
  eligibilityReasonAr: string;
  maxAdditionalIssuableQty: number;
  itemCount?: number;
  projectCount?: number;
}
