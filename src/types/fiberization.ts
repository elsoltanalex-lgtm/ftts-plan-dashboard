// src/types/fiberization.ts
// Types & interfaces for the Fiberization & Materials module

export type FiberizationTechnology = 'Traditional' | 'ODN';

export type FiberizationSubTab = 'projects' | 'project-detail' | 'materials' | 'rates' | 'quota';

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
  projectName?: string;
  company?: string;
  executionSectors?: string;
  writeOffCode: string;
  normalizedWriteOffCode: string;
  itemName: string;
  unit: string;
  issuedQty: number;
  issueDate: string;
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
