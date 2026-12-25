-- ============================================================
-- 0284_so_line_status_snapshots
-- ADR-358 (owner 2026-12-25) — Reports › SO Line / Qty Status.
--   so_line_status_snapshots — the saved copy of every live SO line's figures,
--     one row per SO line per IST day (the shared soLineRowSchema, snake_case).
--     Written by ONE writer: the ADR-325 snapshot timer (so-jwso-status/
--     snapshot-job.ts → so-line-status/snapshot.ts), for TODAY's IST date only.
--     A past day is never rewritten, and days before the first run have no rows
--     (no backfill, owner's choice).
--   so_id / so_line_id have NO foreign key on purpose: the row is a copy of how
--     the line read that day and must outlive a later delete of the SO.
--   created_by / updated_by are NULLABLE on purpose: the writer is a system
--     timer with no signed-in user (same as 0269, 0274).
-- RLS: every user in the company may read; only an admin may write through
-- PostgREST. The service filters company_id on every query. NOT added to the
-- realtime publication.
-- Additive and idempotent — new table only, no data change.
-- Apply: DB_TARGET=TEST|PROD … tsx src/db/apply-sql.ts (see apply-sql.ts header).
-- ============================================================

CREATE TABLE IF NOT EXISTS "so_line_status_snapshots" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "company_id" uuid NOT NULL REFERENCES "companies"("id"),
  "snap_date" date NOT NULL,
  "so_id" uuid NOT NULL,
  "so_code" text NOT NULL,
  "so_created_at" timestamptz NOT NULL,
  "so_created_by_name" text,
  "customer_name" text,
  "so_line_id" uuid NOT NULL,
  "line_no" integer,
  "client_po_line_no" text,
  "item_code" text,
  "drawing_rev" text,
  "part_name" text,
  "order_qty" numeric(14, 3) NOT NULL DEFAULT 0,
  "plan_nos" text,
  "plan_count" integer NOT NULL DEFAULT 0,
  "plan_qty" numeric(14, 3) NOT NULL DEFAULT 0,
  "rc_state" text NOT NULL,
  "pro_nos" text,
  "jc_nos" text,
  "jc_count" integer NOT NULL DEFAULT 0,
  "jc_qty" numeric(14, 3) NOT NULL DEFAULT 0,
  "jc_started" boolean NOT NULL DEFAULT false,
  "completed_qty" numeric(14, 3) NOT NULL DEFAULT 0,
  "dispatched_qty" numeric(14, 3) NOT NULL DEFAULT 0,
  "taken_at" timestamptz NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "created_by" uuid REFERENCES "users"("id"),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  "updated_by" uuid REFERENCES "users"("id"),
  "deleted_at" timestamptz,
  "deleted_by" uuid REFERENCES "users"("id"),
  CONSTRAINT "so_line_status_snapshots_rc_state_chk"
    CHECK ("rc_state" IN ('ready', 'not_approved', 'pending', 'none'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "so_line_status_snapshots_day_line_uq"
  ON "so_line_status_snapshots" ("company_id", "snap_date", "so_line_id")
  WHERE "deleted_at" IS NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "so_line_status_snapshots_company_day_idx"
  ON "so_line_status_snapshots" ("company_id", "snap_date") WHERE "deleted_at" IS NULL;
--> statement-breakpoint
CREATE OR REPLACE TRIGGER so_line_status_snapshots_set_updated_at
  BEFORE UPDATE ON public.so_line_status_snapshots
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
--> statement-breakpoint
ALTER TABLE "so_line_status_snapshots" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$ BEGIN
  CREATE POLICY "so_line_status_snapshots_company_read" ON "so_line_status_snapshots"
    FOR SELECT TO authenticated
    USING (company_id = current_company_id());
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
  CREATE POLICY "so_line_status_snapshots_admin_write" ON "so_line_status_snapshots"
    FOR ALL TO authenticated
    USING (current_user_role() = 'admin' AND company_id = current_company_id())
    WITH CHECK (current_user_role() = 'admin' AND company_id = current_company_id());
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ------------------------------------------------------------
-- DOWN (rollback reference only — NOT run by apply-sql; copy by hand).
--
-- DROP TABLE IF EXISTS "so_line_status_snapshots";
-- ------------------------------------------------------------
