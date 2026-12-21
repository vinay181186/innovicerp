-- ============================================================
-- 0278_pro_close_notices
-- ADR-344 (owner 2026-12-21): tell the people who may close a Production Order
-- that its Job Card has finished pieces.
--   pro_close_notices: one row per person per order per finished stage
--     (partly_finished / fully_finished). Feeds the bell AND the Windows pop-up
--     (push_status, the same states as task_notices). The figures are the ones
--     at that moment; the bell reads the live ones to say what can be closed.
--   recipient_id NULL = a marker: the order had reached that stage but nobody
--     was told (already waiting at release, or nobody held the right). It keeps
--     the order from being announced later.
--   cleared_at = when, after this notice, nothing was left to close on the
--     running order: pieces finished after that are news again.
-- One writer: modules/production-orders/close-notices.ts (a system timer, so
-- created_by / updated_by stay NULL, as in 0269).
-- Private to the recipient (self read), NOT in the realtime publication.
-- The INSERT below marks the orders already waiting to be closed: they stay on
-- the Home check and get no message. It writes only to the new table.
-- Additive and idempotent. Must run before the API deploy.
-- Apply: DB_TARGET=TEST|PROD … tsx src/db/apply-sql.ts (see apply-sql.ts header).
-- ============================================================

CREATE TABLE IF NOT EXISTS "pro_close_notices" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "company_id" uuid NOT NULL REFERENCES "companies"("id"),
  "recipient_id" uuid REFERENCES "users"("id"),
  "production_order_id" uuid NOT NULL REFERENCES "production_orders"("id"),
  "kind" text NOT NULL,
  "order_qty" integer NOT NULL,
  "finished_qty" integer NOT NULL,
  "stock_received_qty" integer NOT NULL,
  "event_at" timestamptz NOT NULL DEFAULT now(),
  "push_status" text NOT NULL DEFAULT 'pending',
  "push_attempts" integer NOT NULL DEFAULT 0,
  "sent_at" timestamptz,
  "cleared_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "created_by" uuid REFERENCES "users"("id"),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  "updated_by" uuid REFERENCES "users"("id"),
  "deleted_at" timestamptz,
  "deleted_by" uuid REFERENCES "users"("id"),
  CONSTRAINT "pro_close_notices_kind_chk"
    CHECK ("kind" IN ('partly_finished', 'fully_finished')),
  CONSTRAINT "pro_close_notices_push_status_chk"
    CHECK ("push_status" IN ('pending', 'sent', 'failed', 'off')),
  CONSTRAINT "pro_close_notices_marker_chk"
    CHECK ("recipient_id" IS NOT NULL OR "push_status" = 'off'),
  CONSTRAINT "pro_close_notices_qty_chk"
    CHECK ("finished_qty" > 0 AND "stock_received_qty" >= 0 AND "push_attempts" >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "pro_close_notices_event_uq"
  ON "pro_close_notices" ("production_order_id", "recipient_id", "kind", "order_qty", "finished_qty", "stock_received_qty")
  WHERE "deleted_at" IS NULL AND "recipient_id" IS NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "pro_close_notices_marker_uq"
  ON "pro_close_notices" ("production_order_id", "kind", "order_qty", "finished_qty", "stock_received_qty")
  WHERE "deleted_at" IS NULL AND "recipient_id" IS NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "pro_close_notices_company_recipient_event_idx"
  ON "pro_close_notices" ("company_id", "recipient_id", "event_at" DESC) WHERE "deleted_at" IS NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "pro_close_notices_pending_idx"
  ON "pro_close_notices" ("event_at") WHERE "push_status" = 'pending' AND "deleted_at" IS NULL;
--> statement-breakpoint
CREATE OR REPLACE TRIGGER pro_close_notices_set_updated_at
  BEFORE UPDATE ON public.pro_close_notices
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
--> statement-breakpoint
ALTER TABLE "pro_close_notices" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$ BEGIN
  CREATE POLICY "pro_close_notices_self_read" ON "pro_close_notices"
    FOR SELECT TO authenticated
    USING (company_id = current_company_id() AND recipient_id = current_user_id());
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
-- Orders already waiting at release: remembered, nobody told. Runs only while
-- the table is empty, so a second run never silences a later order.
INSERT INTO public.pro_close_notices
  (company_id, recipient_id, production_order_id, kind, order_qty, finished_qty,
   stock_received_qty, push_status)
SELECT pro.company_id, NULL, pro.id,
       CASE WHEN jf.finished_qty >= pro.order_qty THEN 'fully_finished' ELSE 'partly_finished' END,
       pro.order_qty, jf.finished_qty, COALESCE(pro.credited_qty, 0), 'off'
FROM public.production_orders pro
JOIN (
  SELECT DISTINCT ON (vos.job_card_id) vos.job_card_id,
         (CASE WHEN vos.op_type = 'qc' OR vos.qc_required
           THEN vos.qc_accepted_qty ELSE vos.completed_qty END)::int AS finished_qty
  FROM public.v_jc_op_status vos
  ORDER BY vos.job_card_id, vos.op_seq DESC
) jf ON jf.job_card_id = pro.job_card_id
WHERE pro.deleted_at IS NULL AND pro.cancelled_at IS NULL
  AND pro.status IN ('open', 'partially_closed')
  AND jf.finished_qty > COALESCE(pro.credited_qty, 0)
  AND NOT EXISTS (SELECT 1 FROM public.pro_close_notices)
ON CONFLICT DO NOTHING;

-- ------------------------------------------------------------
-- DOWN (rollback reference only — NOT run by apply-sql; copy by hand).
--
-- DROP TABLE IF EXISTS "pro_close_notices";
-- ------------------------------------------------------------
