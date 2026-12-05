-- ============================================================
-- 0274_jwso_line_status_snapshots
-- ADR-333 (owner 2026-12-05) — Reports › JWSO Line / Qty Status.
--   jwso_line_status_snapshots — the saved copy of every live JWSO line's
--     figures, one row per JWSO line per IST day (the shared jwsoLineRowSchema,
--     snake_case). Written by ONE writer: the ADR-325 snapshot timer
--     (apps/api/src/modules/so-jwso-status/snapshot-job.ts → jwso-line-status/
--     snapshot.ts), inside the same transaction and advisory lock, every 10
--     minutes, for TODAY's IST date only. A past day is never rewritten.
--     source = 'saved' (timer) or 'rebuilt' (backfill 0275, from document dates).
--   jw_id / jw_line_id have NO foreign key on purpose: the row is a copy of how
--     the line read that day and must outlive a later delete of the JWSO.
--   created_by / updated_by are NULLABLE on purpose: the writer is a system
--     timer with no signed-in user (same as so_status_snapshots, 0269).
-- RLS: every user in the company may read; only an admin may write through
-- PostgREST. The API connects as postgres (RLS not enforced at runtime); the
-- service filters company_id on every query. NOT added to the realtime
-- publication (a history table, nobody watches it change).
-- Additive and idempotent — new table only, no data change.
-- Apply: DB_TARGET=TEST|PROD … tsx src/db/apply-sql.ts (see apply-sql.ts header).
-- ============================================================

CREATE TABLE IF NOT EXISTS "jwso_line_status_snapshots" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "company_id" uuid NOT NULL REFERENCES "companies"("id"),
  "snap_date" date NOT NULL,
  "jw_id" uuid NOT NULL,
  "jw_code" text NOT NULL,
  "jw_created_at" timestamptz NOT NULL,
  "jw_created_by_name" text,
  "customer_name" text,
  "jw_line_id" uuid NOT NULL,
  "line_no" integer,
  "client_po_line_no" text,
  "item_code" text,
  "drawing_rev" text,
  "part_name" text,
  "order_qty" numeric(14, 3) NOT NULL DEFAULT 0,
  "plan_nos" text,
  "plan_count" integer NOT NULL DEFAULT 0,
  "plan_qty" numeric(14, 3) NOT NULL DEFAULT 0,
  "rm_received_qty" numeric(14, 3) NOT NULL DEFAULT 0,
  "rm_status" text NOT NULL,
  "rc_state" text NOT NULL,
  "pro_nos" text,
  "jc_nos" text,
  "jc_count" integer NOT NULL DEFAULT 0,
  "jc_qty" numeric(14, 3) NOT NULL DEFAULT 0,
  "jc_started" boolean NOT NULL DEFAULT false,
  "completed_qty" numeric(14, 3) NOT NULL DEFAULT 0,
  "returned_qty" numeric(14, 3) NOT NULL DEFAULT 0,
  "source" text NOT NULL DEFAULT 'saved',
  "taken_at" timestamptz NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "created_by" uuid REFERENCES "users"("id"),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  "updated_by" uuid REFERENCES "users"("id"),
  "deleted_at" timestamptz,
  "deleted_by" uuid REFERENCES "users"("id"),
  CONSTRAINT "jwso_line_status_snapshots_rm_status_chk"
    CHECK ("rm_status" IN ('done', 'part_done', 'not_done', 'none')),
  CONSTRAINT "jwso_line_status_snapshots_rc_state_chk"
    CHECK ("rc_state" IN ('ready', 'not_approved', 'pending', 'none')),
  CONSTRAINT "jwso_line_status_snapshots_source_chk"
    CHECK ("source" IN ('saved', 'rebuilt'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "jwso_line_status_snapshots_day_line_uq"
  ON "jwso_line_status_snapshots" ("company_id", "snap_date", "jw_line_id")
  WHERE "deleted_at" IS NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "jwso_line_status_snapshots_company_day_idx"
  ON "jwso_line_status_snapshots" ("company_id", "snap_date") WHERE "deleted_at" IS NULL;
--> statement-breakpoint
CREATE OR REPLACE TRIGGER jwso_line_status_snapshots_set_updated_at
  BEFORE UPDATE ON public.jwso_line_status_snapshots
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
--> statement-breakpoint
ALTER TABLE "jwso_line_status_snapshots" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$ BEGIN
  CREATE POLICY "jwso_line_status_snapshots_company_read" ON "jwso_line_status_snapshots"
    FOR SELECT TO authenticated
    USING (company_id = current_company_id());
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
  CREATE POLICY "jwso_line_status_snapshots_admin_write" ON "jwso_line_status_snapshots"
    FOR ALL TO authenticated
    USING (current_user_role() = 'admin' AND company_id = current_company_id())
    WITH CHECK (current_user_role() = 'admin' AND company_id = current_company_id());
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
-- ADR-261 lead columns (contract b86b4840): JWSO Created On + POL. The first
-- TEST run of this file (05-12) created the table without them; these three
-- statements bring that copy level and do nothing on a fresh database.
ALTER TABLE "jwso_line_status_snapshots"
  ADD COLUMN IF NOT EXISTS "jw_created_at" timestamptz,
  ADD COLUMN IF NOT EXISTS "client_po_line_no" text,
  ADD COLUMN IF NOT EXISTS "jw_created_by_name" text;
--> statement-breakpoint
UPDATE public.jwso_line_status_snapshots s
   SET jw_created_at = h.created_at,
       client_po_line_no = COALESCE(s.client_po_line_no, l.client_po_line_no)
  FROM public.job_work_orders h, public.job_work_order_lines l
 WHERE s.jw_created_at IS NULL AND h.id = s.jw_id AND l.id = s.jw_line_id;
--> statement-breakpoint
ALTER TABLE "jwso_line_status_snapshots" ALTER COLUMN "jw_created_at" SET NOT NULL;
--> statement-breakpoint
-- JWSO Created By (contract 2de5a8a9): full name, else the email's name part —
-- the lib/created-by-sql.ts createdByNameSql rule.
UPDATE public.jwso_line_status_snapshots s
   SET jw_created_by_name = (SELECT COALESCE(NULLIF(btrim(u.full_name), ''), split_part(u.email, '@', 1))
                               FROM public.users u WHERE u.id = h.created_by)
  FROM public.job_work_orders h
 WHERE s.jw_created_by_name IS NULL AND h.id = s.jw_id;

-- ------------------------------------------------------------
-- DOWN (rollback reference only — NOT run by apply-sql; copy by hand).
--
-- DROP TABLE IF EXISTS "jwso_line_status_snapshots";
-- ------------------------------------------------------------
