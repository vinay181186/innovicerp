-- ============================================================
-- 0283_work_notices
-- ADR-350 (owner 2026-12-24): tell the department whose turn it is.
--   jc_issue_ready: Store hears that a released Job Card has customer material
--     to issue. Bell AND Windows pop-up. qty = Available to Issue then;
--     base_qty = the lowest (available + issued) since then: more than this =
--     new material.
--   party_grn_qc: QC hears that a Party GRN was received. Pop-up only; the bell
--     note comes from the activity log as before.
--   jc_issue_start: one marker per company (no recipient), written by the first
--     check: cards waiting at that moment get no pop-up.
-- One row per person per event; push_status as in task_notices. Written by
-- modules/work-notices (the timer has no user, so created_by is nullable).
-- Private: a person reads only their own rows. Not in the realtime publication.
-- Additive and idempotent: a new table only, no data change.
-- Rollback: WORK_NOTICES_ENABLED=false stops it; the table can stay.
-- ============================================================

CREATE TABLE IF NOT EXISTS "work_notices" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "company_id" uuid NOT NULL REFERENCES "companies"("id"),
  "recipient_id" uuid REFERENCES "users"("id"),
  "kind" text NOT NULL,
  "job_card_id" uuid REFERENCES "job_cards"("id"),
  "party_grn_id" uuid REFERENCES "party_grn"("id"),
  "qty" integer NOT NULL DEFAULT 0,
  "base_qty" integer NOT NULL DEFAULT 0,
  "event_at" timestamptz NOT NULL DEFAULT now(),
  "push_status" text NOT NULL DEFAULT 'pending',
  "push_attempts" integer NOT NULL DEFAULT 0,
  "sent_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "created_by" uuid REFERENCES "users"("id"),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  "updated_by" uuid REFERENCES "users"("id"),
  "deleted_at" timestamptz,
  "deleted_by" uuid REFERENCES "users"("id"),
  CONSTRAINT "work_notices_doc_chk" CHECK (
    ("kind" = 'jc_issue_ready' AND "recipient_id" IS NOT NULL AND "qty" > 0
      AND "job_card_id" IS NOT NULL AND "party_grn_id" IS NULL)
    OR ("kind" = 'party_grn_qc' AND "recipient_id" IS NOT NULL AND "qty" > 0
      AND "party_grn_id" IS NOT NULL AND "job_card_id" IS NULL)
    OR ("kind" = 'jc_issue_start' AND "recipient_id" IS NULL AND "push_status" = 'off'
      AND "job_card_id" IS NULL AND "party_grn_id" IS NULL)),
  CONSTRAINT "work_notices_push_status_chk"
    CHECK ("push_status" IN ('pending', 'sent', 'failed', 'off')),
  CONSTRAINT "work_notices_qty_chk"
    CHECK ("qty" >= 0 AND "base_qty" >= 0 AND "push_attempts" >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "work_notices_jc_uq"
  ON "work_notices" ("job_card_id", "recipient_id", "event_at")
  WHERE "kind" = 'jc_issue_ready' AND "deleted_at" IS NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "work_notices_start_uq"
  ON "work_notices" ("company_id") WHERE "kind" = 'jc_issue_start';
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "work_notices_pgrn_uq"
  ON "work_notices" ("party_grn_id", "recipient_id")
  WHERE "kind" = 'party_grn_qc' AND "deleted_at" IS NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "work_notices_company_recipient_event_idx"
  ON "work_notices" ("company_id", "recipient_id", "event_at" DESC) WHERE "deleted_at" IS NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "work_notices_pending_idx"
  ON "work_notices" ("event_at") WHERE "push_status" = 'pending' AND "deleted_at" IS NULL;
--> statement-breakpoint
CREATE OR REPLACE TRIGGER work_notices_set_updated_at
  BEFORE UPDATE ON public.work_notices
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
--> statement-breakpoint
ALTER TABLE "work_notices" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$ BEGIN
  CREATE POLICY "work_notices_self_read" ON "work_notices"
    FOR SELECT TO authenticated
    USING (company_id = current_company_id() AND recipient_id = current_user_id());
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
