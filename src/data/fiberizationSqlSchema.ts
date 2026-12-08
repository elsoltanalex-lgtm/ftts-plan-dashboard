// Complete, idempotent Supabase SQL setup script for the Fiberization & Materials module.
// Target Supabase Project: https://srqkxzgaijcagseesvej.supabase.co
// Non-destructive: safe to run multiple times without affecting existing data or other modules.

export const FIBERIZATION_SUPABASE_SQL = `-- ==============================================================================
-- FIBERIZATION & MATERIALS MODULE — COMPLETE IDEMPOTENT SUPABASE SQL SCHEMA
-- Target Supabase Project: https://srqkxzgaijcagseesvej.supabase.co
-- Safe to re-run at any time (preserves FTTS Plan, Availability, and App Users).
-- ==============================================================================

-- 1. FIBERIZATION PROJECTS & ACTIVITIES (Fiberization2 schema)
CREATE TABLE IF NOT EXISTS public.fiberization_projects (
    id TEXT PRIMARY KEY,
    project_code TEXT NOT NULL DEFAULT '',
    project_long_code TEXT NOT NULL DEFAULT '',
    regional_directors TEXT DEFAULT '',
    regional_sectors TEXT DEFAULT '',
    execution_sectors TEXT DEFAULT '',
    execution_gms TEXT DEFAULT '',
    execution_departments TEXT DEFAULT '',
    regional_gms TEXT DEFAULT '',
    project_name TEXT DEFAULT '',
    exchange TEXT DEFAULT '',
    planned_year TEXT DEFAULT '',
    msan NUMERIC DEFAULT 0,
    customers NUMERIC DEFAULT 0,
    home_passed NUMERIC DEFAULT 0,
    passive_nodes NUMERIC DEFAULT 0,
    technology TEXT DEFAULT 'Traditional',
    po_date TEXT DEFAULT '',
    company TEXT DEFAULT '',
    activity TEXT DEFAULT '',
    achieved_passive_nodes NUMERIC DEFAULT 0,
    achieved_msan NUMERIC DEFAULT 0,
    data JSONB DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    created_by TEXT DEFAULT 'user'
);

CREATE INDEX IF NOT EXISTS idx_fiberization_project_long_code ON public.fiberization_projects(project_long_code);
CREATE INDEX IF NOT EXISTS idx_fiberization_project_code ON public.fiberization_projects(project_code);
CREATE INDEX IF NOT EXISTS idx_fiberization_execution_sectors ON public.fiberization_projects(execution_sectors);
CREATE INDEX IF NOT EXISTS idx_fiberization_technology ON public.fiberization_projects(technology);
CREATE INDEX IF NOT EXISTS idx_fiberization_company ON public.fiberization_projects(company);

ALTER TABLE public.fiberization_projects ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Allow public read fiberization_projects" ON public.fiberization_projects;
CREATE POLICY "Allow public read fiberization_projects" ON public.fiberization_projects FOR SELECT USING (true);
DROP POLICY IF EXISTS "Allow public insert fiberization_projects" ON public.fiberization_projects;
CREATE POLICY "Allow public insert fiberization_projects" ON public.fiberization_projects FOR INSERT WITH CHECK (true);
DROP POLICY IF EXISTS "Allow public update fiberization_projects" ON public.fiberization_projects;
CREATE POLICY "Allow public update fiberization_projects" ON public.fiberization_projects FOR UPDATE USING (true);
DROP POLICY IF EXISTS "Allow public delete fiberization_projects" ON public.fiberization_projects;
CREATE POLICY "Allow public delete fiberization_projects" ON public.fiberization_projects FOR DELETE USING (true);

-- 2. MATERIALS CATALOG ("بيان المهمات بأرقام الشطب")
CREATE TABLE IF NOT EXISTS public.materials_catalog (
    id TEXT PRIMARY KEY,
    write_off_code TEXT NOT NULL DEFAULT '',
    normalized_write_off_code TEXT NOT NULL DEFAULT '',
    item_name TEXT NOT NULL DEFAULT '',
    item_name_alt TEXT DEFAULT '',
    unit TEXT DEFAULT '( وحدة )',
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_materials_catalog_norm_code ON public.materials_catalog(normalized_write_off_code);
CREATE INDEX IF NOT EXISTS idx_materials_catalog_name ON public.materials_catalog(item_name);

ALTER TABLE public.materials_catalog ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Allow public read materials_catalog" ON public.materials_catalog;
CREATE POLICY "Allow public read materials_catalog" ON public.materials_catalog FOR SELECT USING (true);
DROP POLICY IF EXISTS "Allow public insert materials_catalog" ON public.materials_catalog;
CREATE POLICY "Allow public insert materials_catalog" ON public.materials_catalog FOR INSERT WITH CHECK (true);
DROP POLICY IF EXISTS "Allow public update materials_catalog" ON public.materials_catalog;
CREATE POLICY "Allow public update materials_catalog" ON public.materials_catalog FOR UPDATE USING (true);
DROP POLICY IF EXISTS "Allow public delete materials_catalog" ON public.materials_catalog;
CREATE POLICY "Allow public delete materials_catalog" ON public.materials_catalog FOR DELETE USING (true);

-- 3. EDITABLE CABINET CONSUMPTION RATES (MSAN, Passive Nodes & Stage)
CREATE TABLE IF NOT EXISTS public.material_consumption_rates (
    id TEXT PRIMARY KEY,
    write_off_code TEXT NOT NULL DEFAULT '',
    normalized_write_off_code TEXT NOT NULL DEFAULT '',
    item_name TEXT NOT NULL DEFAULT '',
    unit TEXT DEFAULT '( وحدة )',
    technology TEXT NOT NULL DEFAULT 'ALL',
    stage TEXT DEFAULT 'ALL',
    rate_per_msan NUMERIC NOT NULL DEFAULT 0,
    rate_per_passive_node NUMERIC NOT NULL DEFAULT 0,
    notes TEXT DEFAULT '',
    updated_by TEXT DEFAULT 'user',
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE public.material_consumption_rates ADD COLUMN IF NOT EXISTS stage TEXT DEFAULT 'ALL';

CREATE INDEX IF NOT EXISTS idx_consumption_rates_norm_code ON public.material_consumption_rates(normalized_write_off_code);
CREATE INDEX IF NOT EXISTS idx_consumption_rates_tech ON public.material_consumption_rates(technology);

ALTER TABLE public.material_consumption_rates ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Allow public read material_consumption_rates" ON public.material_consumption_rates;
CREATE POLICY "Allow public read material_consumption_rates" ON public.material_consumption_rates FOR SELECT USING (true);
DROP POLICY IF EXISTS "Allow public insert material_consumption_rates" ON public.material_consumption_rates;
CREATE POLICY "Allow public insert material_consumption_rates" ON public.material_consumption_rates FOR INSERT WITH CHECK (true);
DROP POLICY IF EXISTS "Allow public update material_consumption_rates" ON public.material_consumption_rates;
CREATE POLICY "Allow public update material_consumption_rates" ON public.material_consumption_rates FOR UPDATE USING (true);
DROP POLICY IF EXISTS "Allow public delete material_consumption_rates" ON public.material_consumption_rates;
CREATE POLICY "Allow public delete material_consumption_rates" ON public.material_consumption_rates FOR DELETE USING (true);

-- 4. PROJECT MATERIAL ISSUANCES ("بيان المهمات المنصرفة" / يوميات الصرف + اليدوي)
CREATE TABLE IF NOT EXISTS public.project_material_issuances (
    id TEXT PRIMARY KEY,
    project_long_code TEXT NOT NULL DEFAULT '',
    project_code TEXT DEFAULT '',
    project_number TEXT DEFAULT '',
    project_name TEXT DEFAULT '',
    company TEXT DEFAULT '',
    execution_sectors TEXT DEFAULT '',
    execution_departments TEXT DEFAULT '',
    disbursement_type TEXT DEFAULT 'Fiberization',
    month_key TEXT DEFAULT '',
    write_off_code TEXT NOT NULL DEFAULT '',
    normalized_write_off_code TEXT NOT NULL DEFAULT '',
    item_name TEXT DEFAULT '',
    unit TEXT DEFAULT '( وحدة )',
    issued_qty NUMERIC NOT NULL DEFAULT 0,
    issue_date TEXT DEFAULT '',
    source_type TEXT DEFAULT 'manual',
    notes TEXT DEFAULT '',
    created_by TEXT DEFAULT 'user',
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE public.project_material_issuances ADD COLUMN IF NOT EXISTS project_number TEXT DEFAULT '';
ALTER TABLE public.project_material_issuances ADD COLUMN IF NOT EXISTS execution_departments TEXT DEFAULT '';
ALTER TABLE public.project_material_issuances ADD COLUMN IF NOT EXISTS disbursement_type TEXT DEFAULT 'Fiberization';
ALTER TABLE public.project_material_issuances ADD COLUMN IF NOT EXISTS month_key TEXT DEFAULT '';
ALTER TABLE public.project_material_issuances ADD COLUMN IF NOT EXISTS source_type TEXT DEFAULT 'manual';

CREATE INDEX IF NOT EXISTS idx_issuances_project_long_code ON public.project_material_issuances(project_long_code);
CREATE INDEX IF NOT EXISTS idx_issuances_norm_code ON public.project_material_issuances(normalized_write_off_code);
CREATE INDEX IF NOT EXISTS idx_issuances_execution_sectors ON public.project_material_issuances(execution_sectors);
CREATE INDEX IF NOT EXISTS idx_issuances_company ON public.project_material_issuances(company);
CREATE INDEX IF NOT EXISTS idx_issuances_month_key ON public.project_material_issuances(month_key);

ALTER TABLE public.project_material_issuances ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Allow public read project_material_issuances" ON public.project_material_issuances;
CREATE POLICY "Allow public read project_material_issuances" ON public.project_material_issuances FOR SELECT USING (true);
DROP POLICY IF EXISTS "Allow public insert project_material_issuances" ON public.project_material_issuances;
CREATE POLICY "Allow public insert project_material_issuances" ON public.project_material_issuances FOR INSERT WITH CHECK (true);
DROP POLICY IF EXISTS "Allow public update project_material_issuances" ON public.project_material_issuances;
CREATE POLICY "Allow public update project_material_issuances" ON public.project_material_issuances FOR UPDATE USING (true);
DROP POLICY IF EXISTS "Allow public delete project_material_issuances" ON public.project_material_issuances;
CREATE POLICY "Allow public delete project_material_issuances" ON public.project_material_issuances FOR DELETE USING (true);

-- 5. COMPANY STOCK / INVENTORY SNAPSHOTS ("رصيد الشركة")
CREATE TABLE IF NOT EXISTS public.company_stock_snapshots (
    id TEXT PRIMARY KEY,
    company TEXT NOT NULL DEFAULT '',
    execution_sectors TEXT DEFAULT '',
    write_off_code TEXT NOT NULL DEFAULT '',
    normalized_write_off_code TEXT NOT NULL DEFAULT '',
    item_name TEXT NOT NULL DEFAULT '',
    unit TEXT DEFAULT '( وحدة )',
    stock_qty NUMERIC NOT NULL DEFAULT 0,
    snapshot_date TEXT DEFAULT '',
    notes TEXT DEFAULT '',
    created_by TEXT DEFAULT 'user',
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_company_stock_company ON public.company_stock_snapshots(company);
CREATE INDEX IF NOT EXISTS idx_company_stock_norm_code ON public.company_stock_snapshots(normalized_write_off_code);
CREATE INDEX IF NOT EXISTS idx_company_stock_snapshot_date ON public.company_stock_snapshots(snapshot_date);

ALTER TABLE public.company_stock_snapshots ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Allow public read company_stock_snapshots" ON public.company_stock_snapshots;
CREATE POLICY "Allow public read company_stock_snapshots" ON public.company_stock_snapshots FOR SELECT USING (true);
DROP POLICY IF EXISTS "Allow public insert company_stock_snapshots" ON public.company_stock_snapshots;
CREATE POLICY "Allow public insert company_stock_snapshots" ON public.company_stock_snapshots FOR INSERT WITH CHECK (true);
DROP POLICY IF EXISTS "Allow public update company_stock_snapshots" ON public.company_stock_snapshots;
CREATE POLICY "Allow public update company_stock_snapshots" ON public.company_stock_snapshots FOR UPDATE USING (true);
DROP POLICY IF EXISTS "Allow public delete company_stock_snapshots" ON public.company_stock_snapshots;
CREATE POLICY "Allow public delete company_stock_snapshots" ON public.company_stock_snapshots FOR DELETE USING (true);

-- 6. PROJECT MATERIAL ALLOCATIONS ("شيت التخصيص" + Transfers + Fieldbook Usage)
CREATE TABLE IF NOT EXISTS public.project_material_allocations (
    id TEXT PRIMARY KEY,
    project_code TEXT DEFAULT '',
    project_long_code TEXT NOT NULL DEFAULT '',
    project_number TEXT DEFAULT '',
    project_name TEXT DEFAULT '',
    company TEXT NOT NULL DEFAULT '',
    regional_directors TEXT DEFAULT '',
    execution_sectors TEXT DEFAULT '',
    execution_departments TEXT DEFAULT '',
    execution_year TEXT DEFAULT '',
    contract_1 TEXT DEFAULT '',
    contract_2 TEXT DEFAULT '',
    contract_3 TEXT DEFAULT '',
    write_off_code TEXT NOT NULL DEFAULT '',
    normalized_write_off_code TEXT NOT NULL DEFAULT '',
    item_name TEXT NOT NULL DEFAULT '',
    unit TEXT DEFAULT '( وحدة )',
    planned_qty NUMERIC NOT NULL DEFAULT 0,
    issued_qty NUMERIC NOT NULL DEFAULT 0,
    transfer_in_qty NUMERIC NOT NULL DEFAULT 0,
    transfer_out_qty NUMERIC NOT NULL DEFAULT 0,
    fieldbook_used_qty NUMERIC NOT NULL DEFAULT 0,
    net_balance NUMERIC NOT NULL DEFAULT 0,
    remaining_with_company NUMERIC NOT NULL DEFAULT 0,
    requested_qty NUMERIC NOT NULL DEFAULT 0,
    notes TEXT DEFAULT '',
    created_by TEXT DEFAULT 'user',
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE public.project_material_allocations ADD COLUMN IF NOT EXISTS execution_departments TEXT DEFAULT '';
ALTER TABLE public.project_material_allocations ADD COLUMN IF NOT EXISTS planned_qty NUMERIC NOT NULL DEFAULT 0;
ALTER TABLE public.project_material_allocations ADD COLUMN IF NOT EXISTS issued_qty NUMERIC NOT NULL DEFAULT 0;
ALTER TABLE public.project_material_allocations ADD COLUMN IF NOT EXISTS transfer_in_qty NUMERIC NOT NULL DEFAULT 0;
ALTER TABLE public.project_material_allocations ADD COLUMN IF NOT EXISTS transfer_out_qty NUMERIC NOT NULL DEFAULT 0;
ALTER TABLE public.project_material_allocations ADD COLUMN IF NOT EXISTS fieldbook_used_qty NUMERIC NOT NULL DEFAULT 0;
ALTER TABLE public.project_material_allocations ADD COLUMN IF NOT EXISTS net_balance NUMERIC NOT NULL DEFAULT 0;
ALTER TABLE public.project_material_allocations ADD COLUMN IF NOT EXISTS remaining_with_company NUMERIC NOT NULL DEFAULT 0;
ALTER TABLE public.project_material_allocations ADD COLUMN IF NOT EXISTS requested_qty NUMERIC NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_allocations_project_long_code ON public.project_material_allocations(project_long_code);
CREATE INDEX IF NOT EXISTS idx_allocations_project_number ON public.project_material_allocations(project_number);
CREATE INDEX IF NOT EXISTS idx_allocations_company ON public.project_material_allocations(company);
CREATE INDEX IF NOT EXISTS idx_allocations_sector ON public.project_material_allocations(execution_sectors);
CREATE INDEX IF NOT EXISTS idx_allocations_norm_code ON public.project_material_allocations(normalized_write_off_code);

ALTER TABLE public.project_material_allocations ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Allow public read project_material_allocations" ON public.project_material_allocations;
CREATE POLICY "Allow public read project_material_allocations" ON public.project_material_allocations FOR SELECT USING (true);
DROP POLICY IF EXISTS "Allow public insert project_material_allocations" ON public.project_material_allocations;
CREATE POLICY "Allow public insert project_material_allocations" ON public.project_material_allocations FOR INSERT WITH CHECK (true);
DROP POLICY IF EXISTS "Allow public update project_material_allocations" ON public.project_material_allocations;
CREATE POLICY "Allow public update project_material_allocations" ON public.project_material_allocations FOR UPDATE USING (true);
DROP POLICY IF EXISTS "Allow public delete project_material_allocations" ON public.project_material_allocations;
CREATE POLICY "Allow public delete project_material_allocations" ON public.project_material_allocations FOR DELETE USING (true);

-- Notify PostgREST schema cache reload so tables are immediately available via API
NOTIFY pgrst, 'reload schema';
`;

export const FIBERIZATION_PURGE_SQL = `-- ==============================================================================
-- FIBERIZATION & MATERIALS MODULE — CLEAN RESET / PURGE SCRIPT ONLY
-- Strictly purges ONLY Fiberization & Materials tables, sync metadata, and storage.
-- 100% SAFE: Does NOT touch FTTS Plan (WE / Vodafone / Orange), Availability,
-- Digital Transformation, App Users, User Sessions, or Activity Logs.
-- ==============================================================================

DO $$
BEGIN
  IF to_regclass('public.fiberization_projects') IS NOT NULL THEN DELETE FROM public.fiberization_projects; END IF;
  IF to_regclass('public.materials_catalog') IS NOT NULL THEN DELETE FROM public.materials_catalog; END IF;
  IF to_regclass('public.material_consumption_rates') IS NOT NULL THEN DELETE FROM public.material_consumption_rates; END IF;
  IF to_regclass('public.project_material_issuances') IS NOT NULL THEN DELETE FROM public.project_material_issuances; END IF;
  IF to_regclass('public.company_stock_snapshots') IS NOT NULL THEN DELETE FROM public.company_stock_snapshots; END IF;
  IF to_regclass('public.project_material_allocations') IS NOT NULL THEN DELETE FROM public.project_material_allocations; END IF;
END $$;

-- Clear ONLY Fiberization chunked sync rows in we_records (leaves all FTTS / Availability rows intact)
DELETE FROM public.we_records
WHERE site_code LIKE '__FTTS_FIBER_%'
   OR (data->>'module') = 'FiberizationSync';

-- Clear any uploaded Fiberization Excel files in Supabase Storage buckets
DELETE FROM storage.objects
WHERE bucket_id IN ('excel-uploads', 'site-attachments')
  AND (name ILIKE 'fiberization/%' OR name ILIKE '%fiberization%');
`;
