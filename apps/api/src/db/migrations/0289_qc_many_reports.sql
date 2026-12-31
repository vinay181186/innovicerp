-- ADR-371 — one QC entry (op_log, log_type 'qc') can hold several current QC reports.
--
--   report_slot_id  which report of the entry this file is a version of.
--                   NULL = the entry's main report, whose first file is
--                   op_log.qc_report_path. An added report carries its OWN id here; a
--                   file that replaces it copies the value. The newest live file of
--                   each slot is the current one (lib/qc-entry-reports.ts).
--
-- NO foreign key, on purpose: the value names a report, not a row that must stay.
-- The first file of a report can be deleted while its later versions live on, and a
-- key with ON DELETE SET NULL would turn those versions into versions of the main
-- report. The server alone writes the value, from ids it made or read itself.
--
-- Nullable, no backfill: every file saved before this is a version of the main
-- report, which is what it meant until now.
--
-- qc_documents_op_log_path_uq: the same stored file is never twice on one entry
-- (a double click, or a save sent again after a timeout). Checked 31-12-2026: 0
-- duplicates on PROD and on TEST.
--
-- No trigger or RLS change; qc_documents' own policies cover the new column.
-- Safe to re-run.
--
-- ROLLBACK (only after the code reading the column is gone):
--   DROP INDEX IF EXISTS public.qc_documents_op_log_path_uq;
--   ALTER TABLE public.qc_documents DROP COLUMN report_slot_id;

ALTER TABLE public.qc_documents
  ADD COLUMN IF NOT EXISTS report_slot_id uuid;
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS qc_documents_op_log_path_uq
  ON public.qc_documents (op_log_id, storage_path)
  WHERE deleted_at IS NULL AND op_log_id IS NOT NULL;
