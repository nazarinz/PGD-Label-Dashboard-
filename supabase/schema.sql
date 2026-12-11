-- Supabase PostgreSQL Schema for Label Print Control
-- Jalankan script ini di Supabase Dashboard -> SQL Editor

CREATE TABLE IF NOT EXISTS tracking_orders (
  id TEXT PRIMARY KEY,
  po_number TEXT NOT NULL,
  so_number TEXT NOT NULL DEFAULT '-',
  line TEXT,
  model_name TEXT,
  article_no TEXT,
  buyer TEXT NOT NULL,
  style_code TEXT NOT NULL,
  label_type TEXT NOT NULL,
  printer_group TEXT NOT NULL,
  qty_prs INTEGER NOT NULL DEFAULT 0,
  printed_prs INTEGER NOT NULL DEFAULT 0,
  podd_date TEXT NOT NULL,
  lpd_date TEXT,
  psdd_date TEXT,
  cutting_date TEXT,
  assembly_date TEXT,
  rfid_type TEXT,
  deadline_label_date TEXT NOT NULL,
  days_delta INTEGER NOT NULL DEFAULT 0,
  urgency TEXT NOT NULL DEFAULT 'aman',
  cs_ready TEXT NOT NULL DEFAULT 'Y',
  is_special_label BOOLEAN NOT NULL DEFAULT FALSE,
  material_code TEXT NOT NULL DEFAULT 'MAT-RBN-110',
  assigned_pic_id TEXT,
  status TEXT NOT NULL DEFAULT 'Antre',
  notes TEXT,
  label_breakdown JSONB NOT NULL DEFAULT '[]'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_tracking_orders_podd ON tracking_orders (podd_date);
CREATE INDEX IF NOT EXISTS idx_tracking_orders_group ON tracking_orders (printer_group);
CREATE INDEX IF NOT EXISTS idx_tracking_orders_urgency ON tracking_orders (urgency);
CREATE INDEX IF NOT EXISTS idx_tracking_orders_po ON tracking_orders (po_number);

CREATE TABLE IF NOT EXISTS printer_groups (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  machines_active INTEGER NOT NULL DEFAULT 0,
  machines_total INTEGER NOT NULL DEFAULT 0,
  daily_capacity_prs INTEGER NOT NULL DEFAULT 0,
  queue_prs INTEGER NOT NULL DEFAULT 0,
  queue_days INTEGER NOT NULL DEFAULT 0,
  color_class TEXT NOT NULL,
  hex_color TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS daily_outputs (
  iso_date TEXT PRIMARY KEY,
  date_label TEXT NOT NULL,
  output_prs INTEGER NOT NULL DEFAULT 0,
  target_prs INTEGER NOT NULL DEFAULT 275000,
  is_partial BOOLEAN NOT NULL DEFAULT FALSE,
  downtime_minutes INTEGER NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT '',
  by_group JSONB NOT NULL DEFAULT '{}'::jsonb,
  by_pic JSONB NOT NULL DEFAULT '{}'::jsonb,
  loss_reasons_by_group JSONB NOT NULL DEFAULT '{}'::jsonb,
  loss_reasons_by_pic JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS material_stocks (
  code TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  printer_group TEXT NOT NULL,
  stock_qty INTEGER NOT NULL DEFAULT 0,
  unit TEXT NOT NULL DEFAULT 'roll',
  daily_burn INTEGER NOT NULL DEFAULT 1,
  days_remaining NUMERIC(6,1) NOT NULL DEFAULT 0,
  incoming_po TEXT,
  incoming_eta TEXT,
  restock_requested BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS pic_operators (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  shift TEXT NOT NULL,
  primary_group TEXT NOT NULL,
  machine_code TEXT NOT NULL,
  daily_target_prs INTEGER NOT NULL DEFAULT 0,
  today_output_prs INTEGER NOT NULL DEFAULT 0,
  efficiency_pct INTEGER NOT NULL DEFAULT 100,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS upload_history (
  id TEXT PRIMARY KEY,
  filename TEXT NOT NULL,
  uploaded_at TEXT NOT NULL,
  report_date_label TEXT NOT NULL,
  rows_processed INTEGER NOT NULL DEFAULT 0,
  uploaded_by TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'Sukses',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS dashboard_settings (
  id TEXT PRIMARY KEY DEFAULT 'default',
  adjustments JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Enable Row Level Security (RLS)
ALTER TABLE tracking_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE printer_groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE daily_outputs ENABLE ROW LEVEL SECURITY;
ALTER TABLE material_stocks ENABLE ROW LEVEL SECURITY;
ALTER TABLE pic_operators ENABLE ROW LEVEL SECURITY;
ALTER TABLE upload_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE dashboard_settings ENABLE ROW LEVEL SECURITY;

-- Starter policies for internal dashboard deployment.
-- Untuk produksi dengan login Supabase Auth, ubah `TO public` menjadi `TO authenticated`.
CREATE POLICY "Allow full access tracking_orders" ON tracking_orders FOR ALL TO public USING (true) WITH CHECK (true);
CREATE POLICY "Allow full access printer_groups" ON printer_groups FOR ALL TO public USING (true) WITH CHECK (true);
CREATE POLICY "Allow full access daily_outputs" ON daily_outputs FOR ALL TO public USING (true) WITH CHECK (true);
CREATE POLICY "Allow full access material_stocks" ON material_stocks FOR ALL TO public USING (true) WITH CHECK (true);
CREATE POLICY "Allow full access pic_operators" ON pic_operators FOR ALL TO public USING (true) WITH CHECK (true);
CREATE POLICY "Allow full access upload_history" ON upload_history FOR ALL TO public USING (true) WITH CHECK (true);
CREATE POLICY "Allow full access dashboard_settings" ON dashboard_settings FOR ALL TO public USING (true) WITH CHECK (true);
