-- ==============================================================================
-- FTTS & Availability Dashboard - Complete Database Schema & Storage Configuration
-- Project: srqkxzgaijcagseesvej
-- Run this script in the Supabase SQL Editor:
-- https://supabase.com/dashboard/project/srqkxzgaijcagseesvej/sql/new
-- ==============================================================================

-- Enable extensions
CREATE EXTENSION IF NOT EXISTS "pgcrypto";
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- ==============================================================================
-- 1. WE CENTRAL RECORDS TABLES (public.we and public.we_records)
-- ==============================================================================

-- 1A. TABLE: public.we (matches the table created in Supabase Dashboard)
CREATE TABLE IF NOT EXISTS public.we (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE public.we ADD COLUMN IF NOT EXISTS site_code TEXT DEFAULT '';
ALTER TABLE public.we ADD COLUMN IF NOT EXISTS "site code" TEXT DEFAULT '';
ALTER TABLE public.we ADD COLUMN IF NOT EXISTS "Exc Sectores" TEXT DEFAULT '';
ALTER TABLE public.we ADD COLUMN IF NOT EXISTS "Sectores" TEXT DEFAULT '';
ALTER TABLE public.we ADD COLUMN IF NOT EXISTS "Exc sector" TEXT DEFAULT '';
ALTER TABLE public.we ADD COLUMN IF NOT EXISTS "Sectore" TEXT DEFAULT '';
ALTER TABLE public.we ADD COLUMN IF NOT EXISTS "Exc Zone" TEXT DEFAULT '';
ALTER TABLE public.we ADD COLUMN IF NOT EXISTS "Zone" TEXT DEFAULT '';
ALTER TABLE public.we ADD COLUMN IF NOT EXISTS "السنترال" TEXT DEFAULT '';
ALTER TABLE public.we ADD COLUMN IF NOT EXISTS "اداره التنفيذ المختصه" TEXT DEFAULT '';
ALTER TABLE public.we ADD COLUMN IF NOT EXISTS "Type" TEXT DEFAULT '';
ALTER TABLE public.we ADD COLUMN IF NOT EXISTS "التصنيف" TEXT DEFAULT '';
ALTER TABLE public.we ADD COLUMN IF NOT EXISTS "اسباب التعذر" TEXT DEFAULT '';
ALTER TABLE public.we ADD COLUMN IF NOT EXISTS "الجهة المطلوب الدعم منها" TEXT DEFAULT '';
ALTER TABLE public.we ADD COLUMN IF NOT EXISTS "خطة" TEXT DEFAULT '';
ALTER TABLE public.we ADD COLUMN IF NOT EXISTS "مواقع تم اضافتها بتاريخ2" TEXT DEFAULT '';
ALTER TABLE public.we ADD COLUMN IF NOT EXISTS "Site Status" TEXT DEFAULT '';
ALTER TABLE public.we ADD COLUMN IF NOT EXISTS "التاريخ المتوقع للانتهاء" TEXT DEFAULT '';
ALTER TABLE public.we ADD COLUMN IF NOT EXISTS "التاريخ الفعلى للانتهاء" TEXT DEFAULT '';
ALTER TABLE public.we ADD COLUMN IF NOT EXISTS "NLongitude" TEXT DEFAULT '';
ALTER TABLE public.we ADD COLUMN IF NOT EXISTS "NLatitude" TEXT DEFAULT '';
ALTER TABLE public.we ADD COLUMN IF NOT EXISTS "المسافة كم" TEXT DEFAULT '';
ALTER TABLE public.we ADD COLUMN IF NOT EXISTS "تكلفة التوصيل بدون مسار تراسلى بالجنيه" TEXT DEFAULT '';
ALTER TABLE public.we ADD COLUMN IF NOT EXISTS "تكلفة التوصيل على المسار التراسلى بالجنيه" TEXT DEFAULT '';
ALTER TABLE public.we ADD COLUMN IF NOT EXISTS "المستند" TEXT DEFAULT '';
ALTER TABLE public.we ADD COLUMN IF NOT EXISTS "المسئولية" TEXT DEFAULT '';
ALTER TABLE public.we ADD COLUMN IF NOT EXISTS data JSONB DEFAULT '{}'::jsonb;
ALTER TABLE public.we ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();
ALTER TABLE public.we ADD COLUMN IF NOT EXISTS created_by TEXT DEFAULT 'user';

CREATE INDEX IF NOT EXISTS idx_we_site_code ON public.we(site_code);
CREATE INDEX IF NOT EXISTS idx_we_site_code_quoted ON public.we("site code");
CREATE INDEX IF NOT EXISTS idx_we_status ON public.we("Site Status");
CREATE INDEX IF NOT EXISTS idx_we_tasneef ON public.we("التصنيف");

-- Open full permissions for anonymous / public access on table public.we
ALTER TABLE public.we ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow public read we" ON public.we;
CREATE POLICY "Allow public read we" ON public.we FOR SELECT USING (true);

DROP POLICY IF EXISTS "Allow public insert we" ON public.we;
CREATE POLICY "Allow public insert we" ON public.we FOR INSERT WITH CHECK (true);

DROP POLICY IF EXISTS "Allow public update we" ON public.we;
CREATE POLICY "Allow public update we" ON public.we FOR UPDATE USING (true);

DROP POLICY IF EXISTS "Allow public delete we" ON public.we;
CREATE POLICY "Allow public delete we" ON public.we FOR DELETE USING (true);

-- 1B. TABLE: public.we_records (alias / legacy compatibility)
CREATE TABLE IF NOT EXISTS public.we_records (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    site_code TEXT NOT NULL DEFAULT '',
    "site code" TEXT NOT NULL DEFAULT '',
    "Exc Sectores" TEXT DEFAULT '',
    "Sectores" TEXT DEFAULT '',
    "Exc sector" TEXT DEFAULT '',
    "Sectore" TEXT DEFAULT '',
    "Exc Zone" TEXT DEFAULT '',
    "Zone" TEXT DEFAULT '',
    "السنترال" TEXT DEFAULT '',
    "اداره التنفيذ المختصه" TEXT DEFAULT '',
    "Type" TEXT DEFAULT '',
    "التصنيف" TEXT DEFAULT '',
    "اسباب التعذر" TEXT DEFAULT '',
    "الجهة المطلوب الدعم منها" TEXT DEFAULT '',
    "خطة" TEXT DEFAULT '',
    "مواقع تم اضافتها بتاريخ2" TEXT DEFAULT '',
    "Site Status" TEXT DEFAULT '',
    "التاريخ المتوقع للانتهاء" TEXT DEFAULT '',
    "التاريخ الفعلى للانتهاء" TEXT DEFAULT '',
    "NLongitude" TEXT DEFAULT '',
    "NLatitude" TEXT DEFAULT '',
    "المسافة كم" TEXT DEFAULT '',
    "تكلفة التوصيل بدون مسار تراسلى بالجنيه" TEXT DEFAULT '',
    "تكلفة التوصيل على المسار التراسلى بالجنيه" TEXT DEFAULT '',
    "المستند" TEXT DEFAULT '',
    "المسئولية" TEXT DEFAULT '',
    data JSONB DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    created_by TEXT DEFAULT 'user'
);

-- Indexes for WE Records
CREATE INDEX IF NOT EXISTS idx_we_records_site_code ON public.we_records(site_code);
CREATE INDEX IF NOT EXISTS idx_we_records_site_code_quoted ON public.we_records("site code");
CREATE INDEX IF NOT EXISTS idx_we_records_sectore ON public.we_records("Sectore");
CREATE INDEX IF NOT EXISTS idx_we_records_status ON public.we_records("Site Status");
CREATE INDEX IF NOT EXISTS idx_we_records_tasneef ON public.we_records("التصنيف");

-- RLS for WE Records
ALTER TABLE public.we_records ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow public read we_records" ON public.we_records;
CREATE POLICY "Allow public read we_records" ON public.we_records FOR SELECT USING (true);

DROP POLICY IF EXISTS "Allow public insert we_records" ON public.we_records;
CREATE POLICY "Allow public insert we_records" ON public.we_records FOR INSERT WITH CHECK (true);

DROP POLICY IF EXISTS "Allow public update we_records" ON public.we_records;
CREATE POLICY "Allow public update we_records" ON public.we_records FOR UPDATE USING (true);

DROP POLICY IF EXISTS "Allow public delete we_records" ON public.we_records;
CREATE POLICY "Allow public delete we_records" ON public.we_records FOR DELETE USING (true);

-- ==============================================================================
-- 2. VODAFONE RECORDS TABLE (public.vodafone_records)
-- ==============================================================================
CREATE TABLE IF NOT EXISTS public.vodafone_records (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    site_code TEXT NOT NULL DEFAULT '',
    site_name TEXT DEFAULT '',
    "site code" TEXT DEFAULT '',
    "Site code" TEXT DEFAULT '',
    " Site code" TEXT DEFAULT '',
    central TEXT DEFAULT '',
    sector TEXT DEFAULT '',
    execution_sector TEXT DEFAULT '',
    governorate TEXT DEFAULT '',
    general_admin TEXT DEFAULT '',
    competent_admin TEXT DEFAULT '',
    status TEXT DEFAULT '',
    classification TEXT DEFAULT '',
    "التصنيف" TEXT DEFAULT '',
    "الملاحظات" TEXT DEFAULT '',
    "مسئولية التنفيذ" TEXT DEFAULT '',
    "احدثيات خط الطول" TEXT DEFAULT '',
    "احدثيات خط العرض" TEXT DEFAULT '',
    data JSONB DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    created_by TEXT DEFAULT 'user'
);

ALTER TABLE public.vodafone_records ADD COLUMN IF NOT EXISTS site_name TEXT DEFAULT '';
ALTER TABLE public.vodafone_records ADD COLUMN IF NOT EXISTS execution_sector TEXT DEFAULT '';
ALTER TABLE public.vodafone_records ADD COLUMN IF NOT EXISTS governorate TEXT DEFAULT '';

-- Indexes for Vodafone Records
CREATE INDEX IF NOT EXISTS idx_vodafone_site_code ON public.vodafone_records(site_code);
CREATE INDEX IF NOT EXISTS idx_vodafone_sector ON public.vodafone_records(sector);

-- RLS for Vodafone Records
ALTER TABLE public.vodafone_records ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow public read vodafone_records" ON public.vodafone_records;
CREATE POLICY "Allow public read vodafone_records" ON public.vodafone_records FOR SELECT USING (true);

DROP POLICY IF EXISTS "Allow public insert vodafone_records" ON public.vodafone_records;
CREATE POLICY "Allow public insert vodafone_records" ON public.vodafone_records FOR INSERT WITH CHECK (true);

DROP POLICY IF EXISTS "Allow public update vodafone_records" ON public.vodafone_records;
CREATE POLICY "Allow public update vodafone_records" ON public.vodafone_records FOR UPDATE USING (true);

DROP POLICY IF EXISTS "Allow public delete vodafone_records" ON public.vodafone_records;
CREATE POLICY "Allow public delete vodafone_records" ON public.vodafone_records FOR DELETE USING (true);

-- ==============================================================================
-- 3. ORANGE RECORDS TABLE (public.orange_records)
-- ==============================================================================
CREATE TABLE IF NOT EXISTS public.orange_records (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    site_code TEXT NOT NULL DEFAULT '',
    site_name TEXT DEFAULT '',
    "site code" TEXT DEFAULT '',
    "Site code" TEXT DEFAULT '',
    " Site code" TEXT DEFAULT '',
    central TEXT DEFAULT '',
    sector TEXT DEFAULT '',
    execution_sector TEXT DEFAULT '',
    governorate TEXT DEFAULT '',
    general_admin TEXT DEFAULT '',
    competent_admin TEXT DEFAULT '',
    status TEXT DEFAULT '',
    classification TEXT DEFAULT '',
    "التصنيف" TEXT DEFAULT '',
    "الملاحظات" TEXT DEFAULT '',
    "مسئولية التنفيذ" TEXT DEFAULT '',
    "مستند الموقف" TEXT DEFAULT '',
    data JSONB DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    created_by TEXT DEFAULT 'user'
);

ALTER TABLE public.orange_records ADD COLUMN IF NOT EXISTS site_name TEXT DEFAULT '';
ALTER TABLE public.orange_records ADD COLUMN IF NOT EXISTS execution_sector TEXT DEFAULT '';
ALTER TABLE public.orange_records ADD COLUMN IF NOT EXISTS governorate TEXT DEFAULT '';

-- Indexes for Orange Records
CREATE INDEX IF NOT EXISTS idx_orange_site_code ON public.orange_records(site_code);
CREATE INDEX IF NOT EXISTS idx_orange_sector ON public.orange_records(sector);

-- RLS for Orange Records
ALTER TABLE public.orange_records ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow public read orange_records" ON public.orange_records;
CREATE POLICY "Allow public read orange_records" ON public.orange_records FOR SELECT USING (true);

DROP POLICY IF EXISTS "Allow public insert orange_records" ON public.orange_records;
CREATE POLICY "Allow public insert orange_records" ON public.orange_records FOR INSERT WITH CHECK (true);

DROP POLICY IF EXISTS "Allow public update orange_records" ON public.orange_records;
CREATE POLICY "Allow public update orange_records" ON public.orange_records FOR UPDATE USING (true);

DROP POLICY IF EXISTS "Allow public delete orange_records" ON public.orange_records;
CREATE POLICY "Allow public delete orange_records" ON public.orange_records FOR DELETE USING (true);

-- ==============================================================================
-- 4. AVAILABILITY & ETAHA RECORDS TABLE (public.etaha_records)
-- ==============================================================================
CREATE TABLE IF NOT EXISTS public.etaha_records (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code TEXT NOT NULL DEFAULT '',
    client_name TEXT DEFAULT '',
    branch_name TEXT DEFAULT '',
    address TEXT DEFAULT '',
    sector TEXT DEFAULT '',
    execution_sector TEXT DEFAULT '',
    governorate TEXT DEFAULT '',
    central TEXT DEFAULT '',
    status TEXT DEFAULT '',
    delivery_status TEXT DEFAULT '',
    external_reason_category TEXT DEFAULT '',
    support_entity TEXT DEFAULT '',
    classification TEXT DEFAULT '',
    "التصنيف" TEXT DEFAULT '',
    "اسم العميل" TEXT DEFAULT '',
    "اسم الفرع" TEXT DEFAULT '',
    "العنوان" TEXT DEFAULT '',
    "المحافظة" TEXT DEFAULT '',
    "سنترال الربط" TEXT DEFAULT '',
    project_type TEXT DEFAULT 'إتاحة',
    data JSONB DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    created_by TEXT DEFAULT 'user'
);

ALTER TABLE public.etaha_records ADD COLUMN IF NOT EXISTS execution_sector TEXT DEFAULT '';
ALTER TABLE public.etaha_records ADD COLUMN IF NOT EXISTS delivery_status TEXT DEFAULT '';
ALTER TABLE public.etaha_records ADD COLUMN IF NOT EXISTS delivery_date TEXT DEFAULT '';
ALTER TABLE public.etaha_records ADD COLUMN IF NOT EXISTS external_reason_category TEXT DEFAULT '';
ALTER TABLE public.etaha_records ADD COLUMN IF NOT EXISTS support_entity TEXT DEFAULT '';

-- Indexes for Etaha Records
CREATE INDEX IF NOT EXISTS idx_etaha_code ON public.etaha_records(code);
CREATE INDEX IF NOT EXISTS idx_etaha_sector ON public.etaha_records(sector);
CREATE INDEX IF NOT EXISTS idx_etaha_project_type ON public.etaha_records(project_type);

-- RLS for Etaha Records
ALTER TABLE public.etaha_records ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow public read etaha_records" ON public.etaha_records;
CREATE POLICY "Allow public read etaha_records" ON public.etaha_records FOR SELECT USING (true);

DROP POLICY IF EXISTS "Allow public insert etaha_records" ON public.etaha_records;
CREATE POLICY "Allow public insert etaha_records" ON public.etaha_records FOR INSERT WITH CHECK (true);

DROP POLICY IF EXISTS "Allow public update etaha_records" ON public.etaha_records;
CREATE POLICY "Allow public update etaha_records" ON public.etaha_records FOR UPDATE USING (true);

DROP POLICY IF EXISTS "Allow public delete etaha_records" ON public.etaha_records;
CREATE POLICY "Allow public delete etaha_records" ON public.etaha_records FOR DELETE USING (true);

-- ==============================================================================
-- 4B. DIGITAL TRANSFORMATION TABLE (public.tahawol_records)
-- ==============================================================================
CREATE TABLE IF NOT EXISTS public.tahawol_records (
    id TEXT PRIMARY KEY,
    code TEXT NOT NULL DEFAULT '',
    special_target BOOLEAN DEFAULT false,
    tags JSONB DEFAULT '[]'::jsonb,
    data JSONB DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_tahawol_code ON public.tahawol_records(code);
CREATE INDEX IF NOT EXISTS idx_tahawol_tags_gin ON public.tahawol_records USING GIN (tags);

ALTER TABLE public.tahawol_records ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Allow public read tahawol_records" ON public.tahawol_records;
CREATE POLICY "Allow public read tahawol_records" ON public.tahawol_records FOR SELECT USING (true);
DROP POLICY IF EXISTS "Allow public insert tahawol_records" ON public.tahawol_records;
CREATE POLICY "Allow public insert tahawol_records" ON public.tahawol_records FOR INSERT WITH CHECK (true);
DROP POLICY IF EXISTS "Allow public update tahawol_records" ON public.tahawol_records;
CREATE POLICY "Allow public update tahawol_records" ON public.tahawol_records FOR UPDATE USING (true);
DROP POLICY IF EXISTS "Allow public delete tahawol_records" ON public.tahawol_records;
CREATE POLICY "Allow public delete tahawol_records" ON public.tahawol_records FOR DELETE USING (true);

-- ==============================================================================
-- 5. UPLOADED CUSTOM DATASETS TABLE (public.uploaded_datasets)
-- ==============================================================================
CREATE TABLE IF NOT EXISTS public.uploaded_datasets (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    file_name TEXT NOT NULL,
    sheet_name TEXT DEFAULT '',
    total_rows INT DEFAULT 0,
    scope TEXT DEFAULT 'CUSTOM',
    metadata JSONB DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    created_by TEXT DEFAULT 'user'
);

ALTER TABLE public.uploaded_datasets ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow public read uploaded_datasets" ON public.uploaded_datasets;
CREATE POLICY "Allow public read uploaded_datasets" ON public.uploaded_datasets FOR SELECT USING (true);

DROP POLICY IF EXISTS "Allow public insert uploaded_datasets" ON public.uploaded_datasets;
CREATE POLICY "Allow public insert uploaded_datasets" ON public.uploaded_datasets FOR INSERT WITH CHECK (true);

DROP POLICY IF EXISTS "Allow public update uploaded_datasets" ON public.uploaded_datasets;
CREATE POLICY "Allow public update uploaded_datasets" ON public.uploaded_datasets FOR UPDATE USING (true);

DROP POLICY IF EXISTS "Allow public delete uploaded_datasets" ON public.uploaded_datasets;
CREATE POLICY "Allow public delete uploaded_datasets" ON public.uploaded_datasets FOR DELETE USING (true);

-- ==============================================================================
-- 6. STORAGE BUCKETS CONFIGURATION (public storage for documents & attachments)
-- ==============================================================================

-- Create buckets
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES 
    ('site-attachments', 'site-attachments', true, 52428800, null),
    ('excel-uploads', 'excel-uploads', true, 52428800, null)
ON CONFLICT (id) DO UPDATE SET public = true;

-- Storage Objects Policies
DROP POLICY IF EXISTS "Allow Public Read Storage" ON storage.objects;
CREATE POLICY "Allow Public Read Storage" ON storage.objects
    FOR SELECT USING (bucket_id IN ('site-attachments', 'excel-uploads'));

DROP POLICY IF EXISTS "Allow Public Insert Storage" ON storage.objects;
CREATE POLICY "Allow Public Insert Storage" ON storage.objects
    FOR INSERT WITH CHECK (bucket_id IN ('site-attachments', 'excel-uploads'));

DROP POLICY IF EXISTS "Allow Public Update Storage" ON storage.objects;
CREATE POLICY "Allow Public Update Storage" ON storage.objects
    FOR UPDATE USING (bucket_id IN ('site-attachments', 'excel-uploads'));

DROP POLICY IF EXISTS "Allow Public Delete Storage" ON storage.objects;
CREATE POLICY "Allow Public Delete Storage" ON storage.objects
    FOR DELETE USING (bucket_id IN ('site-attachments', 'excel-uploads'));

-- ==============================================================================
-- 7. SPECIAL TARGET SUPPORT (Mobile & Availability Projects)
-- ==============================================================================
ALTER TABLE public.we ADD COLUMN IF NOT EXISTS special_target BOOLEAN DEFAULT false;
ALTER TABLE public.we_records ADD COLUMN IF NOT EXISTS special_target BOOLEAN DEFAULT false;
ALTER TABLE public.vodafone_records ADD COLUMN IF NOT EXISTS special_target BOOLEAN DEFAULT false;
ALTER TABLE public.orange_records ADD COLUMN IF NOT EXISTS special_target BOOLEAN DEFAULT false;
ALTER TABLE public.etaha_records ADD COLUMN IF NOT EXISTS special_target BOOLEAN DEFAULT false;

-- ==============================================================================
-- 8. DIGITAL TRANSFORMATION MULTI-TAG FOLLOW-UP GROUPS (public.we_records DT-*)
-- ==============================================================================
ALTER TABLE public.we_records ADD COLUMN IF NOT EXISTS tags JSONB DEFAULT '[]'::jsonb;
CREATE INDEX IF NOT EXISTS idx_we_records_tags_gin ON public.we_records USING GIN (tags);

-- ==============================================================================
-- 9. FIBERIZATION & MATERIALS MODULE TABLES (Material Governance & Reconciliation)
-- Target Supabase Project: https://srqkxzgaijcagseesvej.supabase.co
-- Idempotent & non-destructive: safe to re-run at any time.
-- Preserves all FTTS Plan, Availability (we_records, vodafone_records, orange_records,
-- etaha_records, uploaded_datasets), and RBAC (app_users) tables untouched.
-- ==============================================================================

-- 9A. FIBERIZATION PROJECTS & ACTIVITIES (Fiberization2 schema)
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

-- 9B. MATERIALS CATALOG ("بيان المهمات بأرقام الشطب" schema)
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

-- 9C. EDITABLE CABINET CONSUMPTION RATES (per MSAN & Passive Nodes, by Technology & Stage)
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

-- 9D. PROJECT MATERIAL ISSUANCES ("بيان المهمات المنصرفة" / يوميات الصرف + اليدوي)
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

-- 9E. COMPANY STOCK / INVENTORY SNAPSHOTS ("رصيد الشركة")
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

-- 9F. PROJECT MATERIAL ALLOCATIONS ("شيت التخصيص" + Transfers + Fieldbook Usage)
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

NOTIFY pgrst, 'reload schema';

-- ==============================================================================
-- 10. APP USERS & RBAC TABLE (public.app_users)
-- ==============================================================================
CREATE TABLE IF NOT EXISTS public.app_users (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL UNIQUE,
    email TEXT,
    display_name TEXT NOT NULL DEFAULT '',
    password TEXT NOT NULL DEFAULT '',
    role TEXT NOT NULL DEFAULT 'viewer',
    sector TEXT DEFAULT 'ALL',
    allowed_sectors JSONB DEFAULT '["ALL"]'::jsonb,
    can_add BOOLEAN DEFAULT false,
    can_edit BOOLEAN DEFAULT false,
    can_delete BOOLEAN DEFAULT false,
    is_active BOOLEAN DEFAULT true,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_app_users_username ON public.app_users(username);
CREATE INDEX IF NOT EXISTS idx_app_users_email ON public.app_users(email);

ALTER TABLE public.app_users ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Allow public read app_users" ON public.app_users;
CREATE POLICY "Allow public read app_users" ON public.app_users FOR SELECT USING (true);
DROP POLICY IF EXISTS "Allow public insert app_users" ON public.app_users;
CREATE POLICY "Allow public insert app_users" ON public.app_users FOR INSERT WITH CHECK (true);
DROP POLICY IF EXISTS "Allow public update app_users" ON public.app_users;
CREATE POLICY "Allow public update app_users" ON public.app_users FOR UPDATE USING (true);
DROP POLICY IF EXISTS "Allow public delete app_users" ON public.app_users;
CREATE POLICY "Allow public delete app_users" ON public.app_users FOR DELETE USING (true);

-- ==============================================================================
-- 11. SUPABASE STORAGE BUCKETS & POLICIES (Attachments & Excel Datasets)
-- ==============================================================================
INSERT INTO storage.buckets (id, name, public)
VALUES
  ('site-attachments', 'site-attachments', true),
  ('excel-uploads', 'excel-uploads', true)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS "Allow public read site-attachments" ON storage.objects;
CREATE POLICY "Allow public read site-attachments" ON storage.objects
  FOR SELECT USING (bucket_id IN ('site-attachments', 'excel-uploads'));

DROP POLICY IF EXISTS "Allow public insert site-attachments" ON storage.objects;
CREATE POLICY "Allow public insert site-attachments" ON storage.objects
  FOR INSERT WITH CHECK (bucket_id IN ('site-attachments', 'excel-uploads'));

DROP POLICY IF EXISTS "Allow public update site-attachments" ON storage.objects;
CREATE POLICY "Allow public update site-attachments" ON storage.objects
  FOR UPDATE USING (bucket_id IN ('site-attachments', 'excel-uploads'));

DROP POLICY IF EXISTS "Allow public delete site-attachments" ON storage.objects;
CREATE POLICY "Allow public delete site-attachments" ON storage.objects
  FOR DELETE USING (bucket_id IN ('site-attachments', 'excel-uploads'));

-- ==============================================================================
-- 12. USER SESSIONS & AUDIT LOGS (public.user_sessions & public.activity_logs)
-- ==============================================================================
CREATE TABLE IF NOT EXISTS public.user_sessions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL DEFAULT '',
    user_name TEXT DEFAULT '',
    username TEXT NOT NULL DEFAULT '',
    role TEXT DEFAULT 'viewer',
    login_at TIMESTAMPTZ DEFAULT NOW(),
    last_active_at TIMESTAMPTZ DEFAULT NOW(),
    logout_at TIMESTAMPTZ,
    duration_seconds INT DEFAULT 0,
    is_active BOOLEAN DEFAULT true
);

CREATE INDEX IF NOT EXISTS idx_user_sessions_username ON public.user_sessions(username);
CREATE INDEX IF NOT EXISTS idx_user_sessions_login_at ON public.user_sessions(login_at DESC);

ALTER TABLE public.user_sessions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Allow public read user_sessions" ON public.user_sessions;
CREATE POLICY "Allow public read user_sessions" ON public.user_sessions FOR SELECT USING (true);
DROP POLICY IF EXISTS "Allow public insert user_sessions" ON public.user_sessions;
CREATE POLICY "Allow public insert user_sessions" ON public.user_sessions FOR INSERT WITH CHECK (true);
DROP POLICY IF EXISTS "Allow public update user_sessions" ON public.user_sessions;
CREATE POLICY "Allow public update user_sessions" ON public.user_sessions FOR UPDATE USING (true);
DROP POLICY IF EXISTS "Allow public delete user_sessions" ON public.user_sessions;
CREATE POLICY "Allow public delete user_sessions" ON public.user_sessions FOR DELETE USING (true);

CREATE TABLE IF NOT EXISTS public.activity_logs (
    id TEXT PRIMARY KEY,
    session_id TEXT,
    user_id TEXT NOT NULL DEFAULT '',
    user_name TEXT DEFAULT '',
    username TEXT NOT NULL DEFAULT '',
    action_type TEXT DEFAULT '',
    module TEXT DEFAULT '',
    site_code TEXT DEFAULT '',
    details TEXT DEFAULT '',
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_activity_logs_created_at ON public.activity_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_activity_logs_module ON public.activity_logs(module);

ALTER TABLE public.activity_logs ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Allow public read activity_logs" ON public.activity_logs;
CREATE POLICY "Allow public read activity_logs" ON public.activity_logs FOR SELECT USING (true);
DROP POLICY IF EXISTS "Allow public insert activity_logs" ON public.activity_logs;
CREATE POLICY "Allow public insert activity_logs" ON public.activity_logs FOR INSERT WITH CHECK (true);
DROP POLICY IF EXISTS "Allow public update activity_logs" ON public.activity_logs;
CREATE POLICY "Allow public update activity_logs" ON public.activity_logs FOR UPDATE USING (true);
DROP POLICY IF EXISTS "Allow public delete activity_logs" ON public.activity_logs;
CREATE POLICY "Allow public delete activity_logs" ON public.activity_logs FOR DELETE USING (true);

-- Ensure anon/authenticated roles have full schema/table privileges
GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT ALL ON ALL TABLES IN SCHEMA public TO anon, authenticated;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO anon, authenticated;

NOTIFY pgrst, 'reload schema';

-- ==============================================================================
-- Schema configuration completed successfully!
-- ==============================================================================
