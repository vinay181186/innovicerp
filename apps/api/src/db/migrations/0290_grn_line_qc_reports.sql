-- ADR-372 (owner 31-12-2026): one GRN line can hold several QC reports, and a later
-- part inspection adds reports instead of overwriting the earlier one.
--
-- goods_receipt_note_lines.qc_report_path stays the line's FIRST report. Every later
-- file is one row here. seq keeps the order the files were picked: rows of one save
-- share created_at.
--
-- No backfill: a line saved before this has its one report in the column already.
--
-- Written only by Incoming QC (modules/incoming-qc/service.ts), read through
-- lib/grn-line-reports.ts. Read policy only, so nobody can add a report past the
-- Incoming QC Entry right.
--
-- Not on Realtime: every save here also updates the GRN line.
-- New table only, no existing column or row is touched. Safe to re-run.
--
-- ROLLBACK (only after the code reading the table is gone; loses every report after
-- the first one of each line):
--   DROP TABLE IF EXISTS public.grn_line_qc_reports;

CREATE TABLE IF NOT EXISTS public.grn_line_qc_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id),
  grn_line_id uuid NOT NULL REFERENCES public.goods_receipt_note_lines(id) ON DELETE CASCADE,
  seq bigint GENERATED ALWAYS AS IDENTITY,
  storage_path text NOT NULL,
  file_name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL REFERENCES public.users(id),
  CONSTRAINT grn_line_qc_reports_line_path_uq UNIQUE (grn_line_id, storage_path),
  CONSTRAINT grn_line_qc_reports_storage_path_check CHECK (btrim(storage_path) <> ''),
  CONSTRAINT grn_line_qc_reports_file_name_check CHECK (btrim(file_name) <> '')
);
--> statement-breakpoint
ALTER TABLE public.grn_line_qc_reports ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$ BEGIN
  CREATE POLICY grn_line_qc_reports_company_read ON public.grn_line_qc_reports
    FOR SELECT TO authenticated
    USING (company_id = current_company_id());
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
