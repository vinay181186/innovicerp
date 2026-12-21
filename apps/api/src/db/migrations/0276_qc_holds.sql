-- ============================================================
-- 0276_qc_holds
-- ADR-340 (owner 2026-12-21) — QC Hold, the third QC decision beside Accepted
-- and Deviated. One row = some pieces of ONE Party GRN line, ONE GRN line or
-- ONE Job Card QC operation put on hold with a reason. Held pieces stay part of
-- QC Pending (nothing here changes what QC Pending means): they enter no stock,
-- move to no next operation and raise no NC, and cannot be accepted, deviated
-- or held again until the row is released.
--
--   held at / held by = created_at / created_by
--   open hold         = released_at IS NULL AND deleted_at IS NULL
--
-- Written and read ONLY by apps/api/src/modules/qc-holds/service.ts (§20.1).
-- Not the Job Card operation hold (jc_ops.hold_kind, 0250).
--
-- New table only — no existing column or row is touched. Idempotent.
-- Realtime: every company user may already read these lines and operations, and
-- the SELECT policy is the same company rule, so the row is safe to publish.
-- Apply: DB_TARGET=TEST|PROD … tsx src/db/apply-sql.ts (see its header).
--
-- Rollback (by hand; loses the hold records):
--   ALTER PUBLICATION supabase_realtime DROP TABLE public.qc_holds;
--   DROP TABLE public.qc_holds;
-- ============================================================

CREATE TABLE IF NOT EXISTS public.qc_holds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id),
  party_grn_line_id uuid REFERENCES public.party_grn_lines(id) ON DELETE CASCADE,
  goods_receipt_note_line_id uuid REFERENCES public.goods_receipt_note_lines(id) ON DELETE CASCADE,
  jc_op_id uuid REFERENCES public.jc_ops(id) ON DELETE CASCADE,
  hold_qty numeric(14, 3) NOT NULL,
  hold_reason text NOT NULL,
  released_at timestamptz,
  released_by uuid REFERENCES public.users(id),
  release_note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL REFERENCES public.users(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL REFERENCES public.users(id),
  deleted_at timestamptz,
  CONSTRAINT qc_holds_one_target_check
    CHECK (num_nonnulls(party_grn_line_id, goods_receipt_note_line_id, jc_op_id) = 1),
  CONSTRAINT qc_holds_hold_qty_check CHECK (hold_qty > 0),
  CONSTRAINT qc_holds_hold_reason_check CHECK (btrim(hold_reason) <> ''),
  CONSTRAINT qc_holds_release_check CHECK (
    num_nonnulls(released_at, released_by, release_note) IN (0, 3)
    AND (release_note IS NULL OR btrim(release_note) <> '')
  )
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS qc_holds_party_grn_line_open_idx
  ON public.qc_holds (party_grn_line_id) WHERE released_at IS NULL AND deleted_at IS NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS qc_holds_grn_line_open_idx
  ON public.qc_holds (goods_receipt_note_line_id) WHERE released_at IS NULL AND deleted_at IS NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS qc_holds_jc_op_open_idx
  ON public.qc_holds (jc_op_id) WHERE released_at IS NULL AND deleted_at IS NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS qc_holds_company_idx ON public.qc_holds (company_id, created_at DESC);
--> statement-breakpoint
ALTER TABLE public.qc_holds ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
-- Read only for logged-in users (Realtime needs SELECT). Only the API writes: a
-- write policy would let anyone release a hold past the QC Entry right.
DROP POLICY IF EXISTS qc_holds_company_all ON public.qc_holds;
--> statement-breakpoint
DO $$ BEGIN
  CREATE POLICY qc_holds_company_read ON public.qc_holds
    FOR SELECT TO authenticated
    USING (company_id = current_company_id());
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    RAISE NOTICE 'realtime: no supabase_realtime publication on this database — nothing to do';
    RETURN;
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'qc_holds'
  ) THEN
    RAISE NOTICE 'realtime: qc_holds already published';
  ELSE
    ALTER PUBLICATION supabase_realtime ADD TABLE public.qc_holds;
    RAISE NOTICE 'realtime: added qc_holds';
  END IF;
END $$;
