// src/components/FiberizationProjectDetailView.tsx
// Detailed "Project Companies, Activities & Material Quota" breakdown view

import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  Building2,
  CheckCircle2,
  AlertTriangle,
  Search,
  Package,
  ShieldCheck,
  Ban,
  Layers,
  Calendar,
  MapPin,
  Cpu,
} from 'lucide-react';
import type {
  ConsumptionRateItem,
  FiberizationProjectSummary,
  MaterialCatalogItem,
  MaterialIssuanceRecord,
} from '../types/fiberization';
import {
  buildProjectCompanyBreakdown,
  buildProjectQuotaReport,
  checkMaterialIssuanceRequest,
  formatQtyClean,
  normalizeWriteOffCode,
} from '../utils/fiberizationExcelService';

interface FiberizationProjectDetailViewProps {
  project: FiberizationProjectSummary;
  allProjects: FiberizationProjectSummary[];
  rates: ConsumptionRateItem[];
  issuances: MaterialIssuanceRecord[];
  catalog: MaterialCatalogItem[];
  canMutate: boolean;
  onSelectProject: (projectLongCode: string) => void;
  onBackToProjects: () => void;
  onRecordIssuance?: (record: MaterialIssuanceRecord) => Promise<void>;
  onNavigateToRates?: () => void;
}

function generateId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export const FiberizationProjectDetailView: React.FC<FiberizationProjectDetailViewProps> = ({
  project,
  allProjects,
  rates,
  issuances,
  catalog,
  canMutate,
  onSelectProject,
  onBackToProjects,
  onRecordIssuance,
  onNavigateToRates,
}) => {
  const [quickProjectQuery, setQuickProjectQuery] = useState('');
  const [selectedCompanyFilter, setSelectedCompanyFilter] = useState<string>('ALL');
  const [materialQuery, setMaterialQuery] = useState('');

  // Material Request / Issuance Check states
  const [checkCompany, setCheckCompany] = useState<string>('ALL');
  const [checkWriteOffCode, setCheckWriteOffCode] = useState<string>('');
  const [checkMaterialFilter, setCheckMaterialFilter] = useState<string>('');
  const [requestedQtyInput, setRequestedQtyInput] = useState<string>('');
  const [checkNotes, setCheckNotes] = useState<string>('');
  const [isRecording, setIsRecording] = useState(false);
  const [actionMsg, setActionMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const companyBreakdowns = useMemo(
    () => buildProjectCompanyBreakdown(project, rates, issuances, catalog),
    [project, rates, issuances, catalog]
  );

  const projectWideQuotas = useMemo(
    () => buildProjectQuotaReport([project], rates, issuances, catalog),
    [project, rates, issuances, catalog]
  );

  const projectCompanies = useMemo(
    () => companyBreakdowns.map((b) => b.company),
    [companyBreakdowns]
  );

  // Quick project switcher matches by Project Name, Project Long Code, Project Code, Company, or Exchange
  const quickProjectMatches = useMemo(() => {
    const q = quickProjectQuery.trim().toLowerCase();
    if (!q) return allProjects.slice(0, 40);
    return allProjects
      .filter((p) => {
        const hay = `${p.projectLongCode} ${p.projectCodes.join(' ')} ${p.projectName} ${p.exchange} ${(p.companies || [p.company]).join(' ')}`.toLowerCase();
        return hay.includes(q);
      })
      .slice(0, 40);
  }, [allProjects, quickProjectQuery]);

  const visibleCompanyBreakdowns = useMemo(() => {
    if (selectedCompanyFilter === 'ALL') return companyBreakdowns;
    return companyBreakdowns.filter((b) => b.company === selectedCompanyFilter);
  }, [companyBreakdowns, selectedCompanyFilter]);

  // Select active quota table rows (Project-wide or scoped to selected Company)
  const activeQuotaRows = useMemo(() => {
    const base =
      selectedCompanyFilter === 'ALL'
        ? projectWideQuotas
        : companyBreakdowns.find((b) => b.company === selectedCompanyFilter)?.materialQuotas || [];

    const q = materialQuery.trim().toLowerCase();
    const normQ = normalizeWriteOffCode(materialQuery).toLowerCase();
    if (!q) return base;
    return base.filter(
      (row) =>
        row.writeOffCode.toLowerCase().includes(q) ||
        row.normalizedWriteOffCode.toLowerCase().includes(normQ) ||
        row.itemName.toLowerCase().includes(q)
    );
  }, [selectedCompanyFilter, projectWideQuotas, companyBreakdowns, materialQuery]);

  // Selectable materials for the Issuance Request Check
  const selectableMaterials = useMemo(() => {
    const map = new Map<string, { writeOffCode: string; itemName: string; unit: string; hasRate: boolean }>();
    for (const r of rates) {
      if (r.technology !== 'ALL' && r.technology !== project.technology) continue;
      const code = normalizeWriteOffCode(r.writeOffCode);
      if (!code) continue;
      map.set(code, {
        writeOffCode: r.writeOffCode,
        itemName: r.itemName,
        unit: r.unit,
        hasRate: true,
      });
    }
    for (const m of catalog) {
      const code = normalizeWriteOffCode(m.writeOffCode);
      if (!code || map.has(code)) continue;
      map.set(code, {
        writeOffCode: m.writeOffCode,
        itemName: m.itemName,
        unit: m.unit,
        hasRate: false,
      });
    }
    const all = Array.from(map.values());
    const q = checkMaterialFilter.trim().toLowerCase();
    const normQ = normalizeWriteOffCode(checkMaterialFilter).toLowerCase();
    if (!q) return all;
    return all.filter(
      (m) =>
        m.writeOffCode.toLowerCase().includes(q) ||
        normalizeWriteOffCode(m.writeOffCode).toLowerCase().includes(normQ) ||
        m.itemName.toLowerCase().includes(q)
    );
  }, [rates, catalog, project.technology, checkMaterialFilter]);

  const requestVerdict = useMemo(() => {
    if (!checkWriteOffCode) return null;
    const qty = Number(requestedQtyInput) || 0;
    return checkMaterialIssuanceRequest({
      project,
      companyFilter: checkCompany,
      writeOffCode: checkWriteOffCode,
      rates,
      existingIssuances: issuances,
      requestedQty: qty,
    });
  }, [project, checkCompany, checkWriteOffCode, rates, issuances, requestedQtyInput]);

  // Overall project physical progress across companies
  const totalMsanAchieved = useMemo(() => {
    if (companyBreakdowns.length === 1) return companyBreakdowns[0].msanAchievedPhysical;
    return Math.min(
      project.msan,
      companyBreakdowns.reduce((s, b) => s + b.msanAchievedPhysical, 0)
    );
  }, [companyBreakdowns, project.msan]);

  const totalPassiveAchieved = useMemo(() => {
    if (companyBreakdowns.length === 1) return companyBreakdowns[0].passiveAchievedPhysical;
    return Math.min(
      project.passiveNodes,
      companyBreakdowns.reduce((s, b) => s + b.passiveAchievedPhysical, 0)
    );
  }, [companyBreakdowns, project.passiveNodes]);

  const handleRecordAllowedIssuance = async () => {
    if (!canMutate || !onRecordIssuance || !requestVerdict || !checkWriteOffCode) return;
    const qty = Number(requestedQtyInput);
    if (!Number.isFinite(qty) || qty <= 0) {
      setActionMsg({ type: 'error', text: 'يرجى إدخال كمية مطلوبة أكبر من صفر.' });
      return;
    }
    if (requestVerdict.verdict !== 'ALLOWED') {
      setActionMsg({ type: 'error', text: requestVerdict.verdictLabelAr });
      return;
    }

    const meta = selectableMaterials.find(
      (m) => normalizeWriteOffCode(m.writeOffCode) === normalizeWriteOffCode(checkWriteOffCode)
    );

    setIsRecording(true);
    setActionMsg(null);
    try {
      await onRecordIssuance({
        id: generateId('iss'),
        projectLongCode: project.projectLongCode,
        projectCode: project.primaryProjectCode,
        projectName: project.projectName,
        company:
          checkCompany !== 'ALL'
            ? checkCompany
            : projectCompanies.length === 1
              ? projectCompanies[0]
              : '',
        executionSectors: project.executionSectors,
        writeOffCode: meta?.writeOffCode || checkWriteOffCode,
        normalizedWriteOffCode: normalizeWriteOffCode(checkWriteOffCode),
        itemName: meta?.itemName || checkWriteOffCode,
        unit: meta?.unit || '( وحدة )',
        issuedQty: qty,
        issueDate: new Date().toISOString().slice(0, 10),
        notes: checkNotes.trim() || undefined,
      });
      setRequestedQtyInput('');
      setCheckNotes('');
      setActionMsg({
        type: 'success',
        text: `تم تسجيل صرف (${formatQtyClean(qty)}) من الصنف ${meta?.writeOffCode || checkWriteOffCode} بنجاح.`,
      });
    } catch (err: any) {
      setActionMsg({ type: 'error', text: err?.message || 'حدث خطأ أثناء تسجيل الصرف.' });
    } finally {
      setIsRecording(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* 1. Back Bar & Quick Project Switcher */}
      <div className="pbi-card p-3.5 bg-white border border-slate-200/90 rounded-2xl shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 flex-wrap">
          <button
            type="button"
            onClick={onBackToProjects}
            className="px-3.5 py-2 rounded-xl text-xs font-extrabold bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 flex items-center gap-1.5 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to All Projects</span>
          </button>
          <div>
            <h3 className="text-sm font-black text-slate-800">
              Project Companies, Activities & Material Quota
            </h3>
            <p className="text-[11px] text-slate-500">
              تفاصيل الشركات المنفذة والأنشطة والمتبقي من الكبائن والمهمات المسموح بصرفها
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-56">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={quickProjectQuery}
              onChange={(e) => setQuickProjectQuery(e.target.value)}
              placeholder="Jump to Project / Company..."
              className="w-full pl-8 pr-2.5 py-1.5 text-xs rounded-xl border border-slate-200 bg-slate-50"
            />
          </div>
          <select
            value={project.projectLongCode}
            onChange={(e) => {
              setSelectedCompanyFilter('ALL');
              setCheckCompany('ALL');
              setActionMsg(null);
              onSelectProject(e.target.value);
            }}
            className="px-3 py-1.5 text-xs font-bold rounded-xl border border-violet-200 bg-violet-50 text-violet-900 max-w-xs"
          >
            {!quickProjectMatches.some((p) => p.projectLongCode === project.projectLongCode) && (
              <option value={project.projectLongCode}>
                {project.projectLongCode} — {project.projectName}
              </option>
            )}
            {quickProjectMatches.map((p) => (
              <option key={p.projectLongCode} value={p.projectLongCode}>
                {p.projectLongCode} — {p.projectName} ({(p.companies || [p.company]).filter(Boolean).join(' / ')})
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* 2. Selected Project Identity & Top Totals */}
      <div className="pbi-card p-4 bg-gradient-to-br from-slate-900 via-indigo-950 to-violet-950 text-white rounded-2xl shadow-md border border-slate-800">
        <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
          <div className="space-y-2">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-mono text-sm font-black px-3 py-1 rounded-lg bg-violet-500/25 border border-violet-400/40 text-violet-200">
                {project.projectLongCode}
              </span>
              <span
                className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full border ${
                  project.technology === 'ODN'
                    ? 'bg-emerald-500/20 text-emerald-200 border-emerald-400/40'
                    : 'bg-sky-500/20 text-sky-200 border-sky-400/40'
                }`}
              >
                <Cpu className="w-3 h-3 inline mr-1" />
                {project.technology}
              </span>
              {project.plannedYear && (
                <span className="text-[11px] font-mono font-bold px-2.5 py-0.5 rounded-full bg-white/10 text-slate-200">
                  Plan {project.plannedYear}
                </span>
              )}
            </div>

            <h2 className="text-lg sm:text-xl font-black text-white leading-snug">
              {project.projectName}
            </h2>

            <div className="flex flex-wrap items-center gap-4 text-xs text-slate-300">
              <span className="flex items-center gap-1">
                <MapPin className="w-3.5 h-3.5 text-sky-400" />
                {project.exchange || '—'} • {project.executionSectors || project.regionalSectors || '—'}
              </span>
              <span className="flex items-center gap-1 font-mono">
                <Calendar className="w-3.5 h-3.5 text-amber-400" />
                PO: {project.poDate || '—'}
              </span>
              <span className="flex items-center gap-1">
                <Layers className="w-3.5 h-3.5 text-violet-300" />
                {project.activityCount} Activities • {projectCompanies.length} Companies
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              <span className="text-[11px] text-slate-400 font-bold mr-1">Companies:</span>
              {projectCompanies.map((co) => (
                <button
                  key={co}
                  type="button"
                  onClick={() =>
                    setSelectedCompanyFilter((prev) => (prev === co ? 'ALL' : co))
                  }
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer flex items-center gap-1 ${
                    selectedCompanyFilter === co
                      ? 'bg-amber-400 text-slate-950 shadow-sm'
                      : 'bg-white/10 hover:bg-white/20 text-white border border-white/15'
                  }`}
                >
                  <Building2 className="w-3 h-3" />
                  <span>{co}</span>
                </button>
              ))}
              {selectedCompanyFilter !== 'ALL' && (
                <button
                  type="button"
                  onClick={() => setSelectedCompanyFilter('ALL')}
                  className="px-2 py-1 rounded-lg text-[10px] font-bold bg-white/15 hover:bg-white/25 text-sky-200 cursor-pointer"
                >
                  Show All Companies
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 shrink-0">
            <div className="bg-white/10 border border-white/15 rounded-xl p-3 min-w-[130px]">
              <span className="text-[10px] font-bold text-slate-300 block">MSAN (Target / Ach / Rem)</span>
              <div className="font-mono text-lg font-black text-white mt-0.5">
                {formatQtyClean(project.msan)}
              </div>
              <div className="text-[11px] font-mono text-emerald-300">
                Ach: {formatQtyClean(totalMsanAchieved)} • Rem: {formatQtyClean(Math.max(0, project.msan - totalMsanAchieved))}
              </div>
            </div>

            <div className="bg-white/10 border border-white/15 rounded-xl p-3 min-w-[140px]">
              <span className="text-[10px] font-bold text-slate-300 block">Passive Nodes (T / A / R)</span>
              <div className="font-mono text-lg font-black text-white mt-0.5">
                {formatQtyClean(project.passiveNodes)}
              </div>
              <div className="text-[11px] font-mono text-sky-300">
                Ach: {formatQtyClean(totalPassiveAchieved)} • Rem:{' '}
                {formatQtyClean(Math.max(0, project.passiveNodes - totalPassiveAchieved))}
              </div>
            </div>

            <div className="bg-white/10 border border-white/15 rounded-xl p-3 min-w-[125px] col-span-2 sm:col-span-1">
              <span className="text-[10px] font-bold text-slate-300 block">Customers / HP</span>
              <div className="font-mono text-base font-black text-amber-200 mt-0.5">
                {project.customers.toLocaleString()}
              </div>
              <div className="text-[11px] font-mono text-slate-300">
                HP: {project.homePassed.toLocaleString()}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* 3. Section A: Per-Company & Per-Activity Progress Breakdown */}
      <div className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-1">
          <h3 className="text-sm font-black text-slate-800 flex items-center gap-2">
            <Building2 className="w-4 h-4 text-violet-700" />
            <span>1. Per-Company & Activity Breakdown ({visibleCompanyBreakdowns.length} Companies)</span>
          </h3>
          <span className="text-[11px] text-slate-500">
            Click a company badge above to filter both activities and material allowance
          </span>
        </div>

        {visibleCompanyBreakdowns.map((comp) => (
          <div
            key={comp.company}
            className="pbi-card bg-white border border-slate-200/90 rounded-2xl shadow-xs overflow-hidden"
          >
            {/* Company Summary Header */}
            <div className="p-4 bg-slate-50/90 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-violet-100 text-violet-800 border border-violet-200 flex items-center justify-center shrink-0">
                  <Building2 className="w-5 h-5" />
                </div>
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <h4 className="text-sm sm:text-base font-black text-slate-900">{comp.company}</h4>
                    <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-violet-100 text-violet-800 border border-violet-200">
                      {comp.activeActivitiesCount} / {comp.activitiesCount} Active Stages
                    </span>
                    <span className="text-[11px] font-mono font-bold px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200">
                      Avg Progress: {comp.avgCompletionPct}%
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Target MSAN: <strong className="font-mono">{formatQtyClean(comp.msanTarget)}</strong> •
                    Physical Ach: <strong className="font-mono text-emerald-700">{formatQtyClean(comp.msanAchievedPhysical)}</strong> •
                    Remaining: <strong className="font-mono text-amber-700">{formatQtyClean(comp.msanRemainingPhysical)}</strong>
                    {'  |  '}
                    Target Passive: <strong className="font-mono">{formatQtyClean(comp.passiveTarget)}</strong> •
                    Physical Ach: <strong className="font-mono text-emerald-700">{formatQtyClean(comp.passiveAchievedPhysical)}</strong> •
                    Remaining: <strong className="font-mono text-amber-700">{formatQtyClean(comp.passiveRemainingPhysical)}</strong>
                  </p>
                </div>
              </div>
            </div>

            {/* Activities Table */}
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left border-collapse">
                <thead className="bg-slate-800 text-white">
                  <tr>
                    <th className="p-2.5">Activity</th>
                    <th className="p-2.5">Project Code</th>
                    <th className="p-2.5">Execution Dept.</th>
                    <th className="p-2.5">PO Date</th>
                    <th className="p-2.5 text-right">MSAN Target</th>
                    <th className="p-2.5 text-right">MSAN Achieved</th>
                    <th className="p-2.5 text-right">MSAN Remaining</th>
                    <th className="p-2.5 text-right">Passive Target</th>
                    <th className="p-2.5 text-right">Passive Achieved</th>
                    <th className="p-2.5 text-right">Passive Remaining</th>
                    <th className="p-2.5 text-center w-36">Progress</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {comp.activities.map((act) => {
                    const pct = act.passiveTarget > 0 ? act.passiveCompletionPct : act.msanCompletionPct;
                    const isDone = pct >= 100;
                    const isPartial = pct > 0 && pct < 100;
                    return (
                      <tr key={act.id} className="hover:bg-violet-50/30">
                        <td className="p-2.5 font-extrabold text-slate-800 whitespace-nowrap">{act.activity}</td>
                        <td className="p-2.5 font-mono text-slate-600 whitespace-nowrap">{act.projectCode}</td>
                        <td className="p-2.5 text-slate-600">{act.executionDepartments}</td>
                        <td className="p-2.5 font-mono text-slate-600 whitespace-nowrap">{act.poDate}</td>
                        <td className="p-2.5 text-right font-mono text-slate-700">{formatQtyClean(act.msanTarget)}</td>
                        <td className="p-2.5 text-right font-mono font-bold text-emerald-700">
                          {formatQtyClean(act.msanAchieved)}
                        </td>
                        <td className="p-2.5 text-right font-mono font-bold text-amber-700">
                          {formatQtyClean(act.msanRemaining)}
                        </td>
                        <td className="p-2.5 text-right font-mono text-slate-700">
                          {formatQtyClean(act.passiveTarget)}
                        </td>
                        <td className="p-2.5 text-right font-mono font-bold text-emerald-700">
                          {formatQtyClean(act.passiveAchieved)}
                        </td>
                        <td className="p-2.5 text-right font-mono font-bold text-amber-700">
                          {formatQtyClean(act.passiveRemaining)}
                        </td>
                        <td className="p-2.5">
                          <div className="flex items-center gap-2">
                            <div className="flex-1 h-2 bg-slate-100 rounded-full overflow-hidden">
                              <div
                                className={`h-full rounded-full ${
                                  isDone ? 'bg-emerald-500' : isPartial ? 'bg-amber-500' : 'bg-slate-300'
                                }`}
                                style={{ width: `${Math.min(100, pct)}%` }}
                              />
                            </div>
                            <span className="font-mono text-[10px] font-bold text-slate-600 w-10 text-right">
                              {pct}%
                            </span>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        ))}
      </div>

      {/* 4. Section B: Per-Project / Per-Company Material Allowance vs Issued vs Remaining */}
      <div className="pbi-card p-4 bg-white border border-slate-200/90 rounded-2xl shadow-xs space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-2 border-b border-slate-100">
          <div>
            <h3 className="text-sm font-black text-slate-800 flex items-center gap-2">
              <Package className="w-4 h-4 text-blue-700" />
              <span>
                2. Material Quota Breakdown (Allowed vs. Issued vs. Remaining)
                {selectedCompanyFilter !== 'ALL' ? ` — ${selectedCompanyFilter}` : ' — Project Total'}
              </span>
            </h3>
            <p className="text-[11px] text-slate-500">
              المسموح به (بناءً على عدد كبائن MSAN و Passive Nodes × معدلات الاستهلاك) مقابل المصروف والمتبقي المسموح به
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-64">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={materialQuery}
                onChange={(e) => setMaterialQuery(e.target.value)}
                placeholder="Search رقم الشطب or item name..."
                className="w-full pl-8 pr-2.5 py-1.5 text-xs rounded-xl border border-slate-200 bg-slate-50"
              />
            </div>
            {onNavigateToRates && (
              <button
                type="button"
                onClick={onNavigateToRates}
                className="px-3 py-1.5 rounded-xl text-xs font-bold bg-violet-50 hover:bg-violet-100 text-violet-700 border border-violet-200 cursor-pointer"
              >
                Edit Consumption Rates
              </button>
            )}
          </div>
        </div>

        {activeQuotaRows.length === 0 ? (
          <div className="py-8 text-center text-xs text-slate-500 bg-slate-50 rounded-xl border border-dashed border-slate-200">
            لا توجد معدلات استهلاك منطبقة على تقنية هذا المشروع ({project.technology}) أو لم يتم صرف مهمات بعد.
          </div>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-slate-200">
            <table className="w-full text-xs text-left border-collapse">
              <thead className="bg-slate-800 text-white">
                <tr>
                  <th className="p-2.5">رقم الشطب</th>
                  <th className="p-2.5">اسم الصنف</th>
                  <th className="p-2.5">الوحدة</th>
                  <th className="p-2.5 text-right">Rates (MSAN / Passive)</th>
                  <th className="p-2.5 text-right">المسموح (Allowed)</th>
                  <th className="p-2.5 text-right">المصروف (Issued)</th>
                  <th className="p-2.5 text-right">المتبقي المسموح به (Remaining)</th>
                  <th className="p-2.5 text-center">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {activeQuotaRows.map((row) => (
                  <tr
                    key={`${row.company}__${row.normalizedWriteOffCode}`}
                    className={row.exceedsQuota ? 'bg-rose-50/70' : 'hover:bg-slate-50'}
                  >
                    <td className="p-2.5 font-mono font-bold text-blue-800 whitespace-nowrap">
                      {row.writeOffCode}
                    </td>
                    <td className="p-2.5 font-semibold text-slate-800">{row.itemName}</td>
                    <td className="p-2.5 text-slate-600">{row.unit}</td>
                    <td className="p-2.5 text-right font-mono text-slate-500">
                      {row.ratePerMsan} / {row.ratePerPassiveNode}
                    </td>
                    <td className="p-2.5 text-right font-mono font-extrabold text-slate-900">
                      {formatQtyClean(row.allowedQuota)}
                    </td>
                    <td className="p-2.5 text-right font-mono font-bold text-blue-700">
                      {formatQtyClean(row.issuedQty)}
                    </td>
                    <td
                      className={`p-2.5 text-right font-mono font-extrabold ${
                        row.remainingAllowed < 0 ? 'text-rose-700' : 'text-emerald-700'
                      }`}
                    >
                      {formatQtyClean(row.remainingAllowed)}
                    </td>
                    <td className="p-2.5 text-center whitespace-nowrap">
                      {row.status === 'exceeded' ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-rose-100 text-rose-800 border border-rose-300">
                          <AlertTriangle className="w-3 h-3" />
                          تجاوز الحد (+{formatQtyClean(row.excessQty)})
                        </span>
                      ) : row.status === 'near_limit' ? (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-300">
                          قريب من الحد ({row.utilizationPct}%)
                        </span>
                      ) : row.status === 'no_rate' ? (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-700 border border-slate-300">
                          بدون معدل استهلاك
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                          مسموح ({row.utilizationPct}%)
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

      {/* 5. Section C: Interactive Material Request / Issuance Check */}
      <div className="pbi-card p-4 bg-white border border-slate-200/90 rounded-2xl shadow-xs space-y-3">
        <div className="pb-2 border-b border-slate-100">
          <h3 className="text-sm font-black text-slate-800 flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-700" />
            <span>3. Material Request / Issuance Eligibility Check (فحص طلب صرف مهمات)</span>
          </h3>
          <p className="text-[11px] text-slate-500">
            اختر الشركة المنفذة ورقم الشطب والكمية المطلوبة للتحقق فوراً مما إذا كان الصرف مسموحاً به أو يتجاوز الحد المسموح.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 items-end">
          <div>
            <label className="text-[11px] font-bold text-slate-600 block mb-1">الشركة (Company)</label>
            <select
              value={checkCompany}
              onChange={(e) => setCheckCompany(e.target.value)}
              className="w-full px-3 py-2 text-xs font-semibold rounded-xl border border-slate-200 bg-slate-50"
            >
              <option value="ALL">All / Project Total ({projectCompanies.join(', ')})</option>
              {projectCompanies.map((co) => (
                <option key={co} value={co}>
                  {co}
                </option>
              ))}
            </select>
          </div>

          <div className="lg:col-span-2">
            <label className="text-[11px] font-bold text-slate-600 block mb-1">
              بحث واختيار الصنف / رقم الشطب *
            </label>
            <div className="flex gap-1.5">
              <input
                type="text"
                value={checkMaterialFilter}
                onChange={(e) => setCheckMaterialFilter(e.target.value)}
                placeholder="فلتر برقم الشطب أو الاسم..."
                className="w-36 px-2.5 py-2 text-xs rounded-xl border border-slate-200 bg-slate-50"
              />
              <select
                value={checkWriteOffCode}
                onChange={(e) => setCheckWriteOffCode(e.target.value)}
                className="flex-1 px-2.5 py-2 text-xs font-semibold rounded-xl border border-slate-200 bg-slate-50"
              >
                <option value="">-- اختر رقم الشطب ({selectableMaterials.length}) --</option>
                {selectableMaterials.slice(0, 250).map((m) => (
                  <option key={m.writeOffCode} value={m.writeOffCode}>
                    {m.writeOffCode} — {m.itemName} {m.hasRate ? '✓' : '(No Rate)'}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="text-[11px] font-bold text-slate-600 block mb-1">الكمية المطلوبة</label>
            <input
              type="number"
              min="0"
              step="any"
              value={requestedQtyInput}
              onChange={(e) => setRequestedQtyInput(e.target.value)}
              placeholder="0"
              className="w-full px-3 py-2 text-xs font-mono font-bold rounded-xl border border-slate-200 bg-slate-50"
            />
          </div>

          <div>
            <label className="text-[11px] font-bold text-slate-600 block mb-1">ملاحظات الصرف</label>
            <input
              type="text"
              value={checkNotes}
              onChange={(e) => setCheckNotes(e.target.value)}
              placeholder="رقم الإذن / ملاحظة..."
              disabled={!canMutate}
              className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 bg-slate-50 disabled:opacity-60"
            />
          </div>
        </div>

        {/* Verdict Banner */}
        {requestVerdict && (
          <div
            className={`p-3.5 rounded-xl border flex flex-col lg:flex-row lg:items-center justify-between gap-3 ${
              requestVerdict.verdict === 'ALLOWED'
                ? 'bg-emerald-50 border-emerald-300 text-emerald-950'
                : requestVerdict.verdict === 'EXCEEDS_QUOTA'
                  ? 'bg-rose-50 border-rose-300 text-rose-950'
                  : 'bg-amber-50 border-amber-300 text-amber-950'
            }`}
          >
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-sm font-black">
                {requestVerdict.verdict === 'ALLOWED' ? (
                  <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                ) : requestVerdict.verdict === 'EXCEEDS_QUOTA' ? (
                  <Ban className="w-5 h-5 text-rose-600 shrink-0" />
                ) : (
                  <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0" />
                )}
                <span>{requestVerdict.verdictLabelAr}</span>
              </div>
              <div className="flex flex-wrap items-center gap-4 text-xs font-mono">
                <span>
                  المسموح: <strong>{formatQtyClean(requestVerdict.allowedQuota)}</strong>
                </span>
                <span>
                  المصروف سابقاً: <strong>{formatQtyClean(requestVerdict.alreadyIssuedQty)}</strong>
                </span>
                <span>
                  المتبقي قبل الطلب: <strong>{formatQtyClean(requestVerdict.remainingBefore)}</strong>
                </span>
                <span>
                  المتبقي بعد الطلب: <strong>{formatQtyClean(requestVerdict.remainingAfter)}</strong>
                </span>
              </div>
            </div>

            {canMutate && onRecordIssuance && (
              <button
                type="button"
                disabled={
                  isRecording ||
                  requestVerdict.verdict !== 'ALLOWED' ||
                  !(Number(requestedQtyInput) > 0)
                }
                onClick={() => void handleRecordAllowedIssuance()}
                className="px-4 py-2 rounded-xl text-xs font-extrabold bg-emerald-700 hover:bg-emerald-800 text-white shadow-sm cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed shrink-0"
              >
                {isRecording ? 'جاري التسجيل...' : 'تسجيل الصرف الفعلي (Record Issuance)'}
              </button>
            )}
          </div>
        )}

        {actionMsg && (
          <div
            className={`p-2.5 rounded-xl border text-xs font-bold ${
              actionMsg.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-rose-50 border-rose-200 text-rose-800'
            }`}
            dir="rtl"
          >
            {actionMsg.text}
          </div>
        )}
      </div>
    </div>
  );
};
