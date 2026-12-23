-- ============================================================
-- 0281_nc_cancel
-- ADR-346 — Cancel NC (needs 0280: the 'cancelled' nc_status value).
--   1. nc_register gains cancel_reason / cancelled_at / cancelled_by, written by
--      the approved Cancel Request (apps/api/src/modules/nc-register/nc-cancel.ts),
--      like job_cards' cancel columns.
--   2. cancel_requests_doc_type_chk re-added with 0265's list + 'nc'
--      (packages/shared CANCEL_DOC_TYPES).
--   3. op_log_reject_qty_nonneg: the NC cancel put-back row. A manual NC now
--      posts its Deviated qty as an op_log row (reject_qty n); cancelling the NC
--      writes ONE row with the same log_type, qty 0, reject_qty −n and log_no
--      'NCX-<NC code>' (not a reversal — reversal_of_id stays NULL, so the
--      original row is not shown as "reversed" and no reversal unique index is
--      taken). Only that exact shape may carry a negative reject without a
--      reversal_of_id. Existing rows all satisfy the old rule, so they pass.
--   4. v_nc_op_breakup: a cancelled NC counts in NO bucket (before, the
--      `status <> 'closed'` legs would have counted it as open). Body = live
--      pg_get_viewdef on TEST 2026-12-23 (last written by 0138) + one WHERE
--      condition; same columns, order and types → CREATE OR REPLACE is safe.
-- Idempotent. Apply to BOTH databases (release script), after 0280.
-- Rollback: drop the three columns only while no NC is cancelled; re-add the
-- two constraints with 0265 / 0179 bodies; re-run 0138's view body.
-- ============================================================

ALTER TABLE public.nc_register
  ADD COLUMN IF NOT EXISTS cancel_reason text,
  ADD COLUMN IF NOT EXISTS cancelled_at timestamptz,
  ADD COLUMN IF NOT EXISTS cancelled_by uuid REFERENCES public.users(id);
--> statement-breakpoint
ALTER TABLE public.cancel_requests DROP CONSTRAINT IF EXISTS cancel_requests_doc_type_chk;
--> statement-breakpoint
ALTER TABLE public.cancel_requests ADD CONSTRAINT cancel_requests_doc_type_chk
  CHECK (doc_type IN (
    'invoice', 'jw_invoice', 'customer_dispatch',
    'jw_return', 'customer_material_return', 'party_grn', 'party_material_issue',
    'delivery_challan', 'store_issue', 'stock_count', 'tool_issue',
    'purchase_request', 'purchase_order',
    'jw_dc_outward', 'plan', 'job_work_order', 'sales_order', 'grn',
    'job_card', 'production_order', 'dc_receipt', 'jw_dc_inward',
    'party_grn_line', 'party_grn_line_qc', 'nc_disposition',
    'nc'
  ));
--> statement-breakpoint
ALTER TABLE public.op_log DROP CONSTRAINT IF EXISTS op_log_reject_qty_nonneg;
--> statement-breakpoint
ALTER TABLE public.op_log
  ADD CONSTRAINT op_log_reject_qty_nonneg CHECK (
    (reversal_of_id IS NULL AND reject_qty >= 0)
    OR (reversal_of_id IS NOT NULL AND reject_qty <= 0)
    OR (reversal_of_id IS NULL AND log_no LIKE 'NCX-%' AND qty = 0 AND reject_qty <= 0)
  );
--> statement-breakpoint
CREATE OR REPLACE VIEW public.v_nc_op_breakup AS
 SELECT jc_op_id,
    job_card_id,
    company_id,
    COALESCE(sum(
        CASE
            WHEN status = 'pending'::nc_status THEN rejected_qty
            ELSE 0::numeric
        END), 0::numeric)::integer AS nc_raised_qty,
    COALESCE(sum(
        CASE
            WHEN status = 'under_rework'::nc_status THEN rejected_qty - cleared_qty - failed_qty
            WHEN disposition = 'rework'::nc_disposition AND (status = ANY (ARRAY['disposed'::nc_status, 'rework_done'::nc_status])) THEN GREATEST(0::numeric, rejected_qty - COALESCE(rework_done_qty, 0::numeric))
            ELSE 0::numeric
        END), 0::numeric)::integer AS under_rework_qty,
    COALESCE(sum(
        CASE
            WHEN status = 'under_repair'::nc_status THEN rejected_qty - cleared_qty - failed_qty
            ELSE 0::numeric
        END), 0::numeric)::integer AS under_repair_qty,
    COALESCE(sum(
        CASE
            WHEN status = ANY (ARRAY['sent_to_vendor'::nc_status, 'received_qc_pending'::nc_status]) THEN rtv_sent_qty - rtv_received_qty
            ELSE 0::numeric
        END), 0::numeric)::integer AS sent_to_vendor_qty,
    COALESCE(sum(
        CASE
            WHEN status = 'received_qc_pending'::nc_status THEN rtv_received_qty - cleared_qty - failed_qty
            ELSE 0::numeric
        END), 0::numeric)::integer AS received_qc_pending_qty,
    COALESCE(sum(
        CASE
            WHEN disposition = 'scrap'::nc_disposition AND status = 'closed'::nc_status THEN rejected_qty
            ELSE 0::numeric
        END), 0::numeric)::integer AS scrap_qty,
    COALESCE(sum(
        CASE
            WHEN status = 'closed'::nc_status AND disposition IS DISTINCT FROM 'scrap'::nc_disposition THEN
            CASE
                WHEN disposition = 'make_fresh'::nc_disposition THEN rejected_qty
                WHEN (cleared_qty + failed_qty) > 0::numeric THEN cleared_qty
                ELSE rejected_qty
            END
            ELSE 0::numeric
        END), 0::numeric)::integer AS nc_closed_qty,
    COALESCE(sum(
        CASE
            WHEN status <> 'closed'::nc_status THEN rejected_qty - cleared_qty - failed_qty
            ELSE 0::numeric
        END), 0::numeric)::integer AS nc_open_qty,
    count(*) FILTER (WHERE status <> 'closed'::nc_status)::integer AS open_nc_count,
    COALESCE(sum(
        CASE
            WHEN disposition = 'return_to_vendor'::nc_disposition AND status = 'disposed'::nc_status THEN rejected_qty - cleared_qty - failed_qty
            ELSE 0::numeric
        END), 0::numeric)::integer AS rtv_awaiting_challan_qty
   FROM public.nc_register nc
  WHERE deleted_at IS NULL AND jc_op_id IS NOT NULL
    -- 0281 (ADR-346): a cancelled NC is void — it counts in no bucket.
    AND status <> 'cancelled'::nc_status
  GROUP BY jc_op_id, job_card_id, company_id;
