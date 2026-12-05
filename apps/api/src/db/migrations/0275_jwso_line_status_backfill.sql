-- ============================================================
-- 0275_jwso_line_status_backfill
-- ADR-333 (owner 2026-12-05) — fill jwso_line_status_snapshots (0274) for the
-- days before the timer started: every IST date from 2026-11-21 to (IST today
-- − 1), rows marked source = 'rebuilt', cut at 23:55 IST of each day.
--
-- How a day is rebuilt (the rules of the owner's PROD Excel, pvp2.sql):
--   lines / JWSO       created by the cut, not deleted / cancelled by the cut
--                      (closed JWSOs included, as the live reader). A line
--                      cancelled today is left out when its last change
--                      (updated_at) is by the cut — lines keep no cancel time.
--   short-closed line  short_closed_at by the cut → order qty = min(order,
--                      completed), so Balance / RM Pending read 0 (as live)
--   plans, PROs, JCs   created by the cut, not deleted / cancelled by the cut;
--                      JCs: rework / repair children left out
--   Route Card         per plan with ops_source 'route_card': the exact Item +
--                      Rev card (Create PRO rule) existing at the cut; approved
--                      = approval_status 'approved' and approved_at by the cut.
--                      A JC-only line (no plan) uses its own Item + Rev card.
--   started            any op log / running op of a counted JC by the cut
--   completed          per JC: last op output by the cut (qc_required → QC
--                      accepted; else completed, + QC rows on an outsource op),
--                      capped at JC qty; summed over the line's OWN-item JCs
--                      only (§26.2), capped at order qty. Child-part JCs still
--                      count in JC count / started / JC No.
--   Customer RM        the live rule (partyGrnStatus / customerRmGrnPendingQty):
--                      GRN pending = required − (QC pending + accepted +
--                      deviated) as at the cut. Per GRN line live at the cut:
--                      in = received − rejected when its QC was done by the
--                      cut (qc_at), else received; + deviated = rejected qty of
--                      NCs on it raised by the cut and still pending at the
--                      cut (status pending, or closed after the cut).
--                      received = Σ received, capped at order qty.
-- Taken from TODAY's data (cannot be rebuilt): Drawing Rev links, item code /
-- name, customer name, JWSO Created By, POL (client_po_line_no), line order qty and dispatched (returned) qty.
--
-- Never overwrites: a day that already has a timer copy ('saved') for the
-- company is skipped entirely, and ON CONFLICT (live unique index) DO NOTHING.
-- Idempotent: a second run inserts 0 rows. Prints counts (RAISE NOTICE).
-- Only inserts into the new table; no other table is written.
-- ============================================================

DO $$
DECLARE
  n_before bigint;
  n_after bigint;
  d record;
BEGIN
  SELECT count(*) INTO n_before FROM public.jwso_line_status_snapshots
   WHERE source = 'rebuilt' AND deleted_at IS NULL;
  RAISE NOTICE '0275: rebuilt rows before = %', n_before;

  INSERT INTO public.jwso_line_status_snapshots (
    company_id, snap_date, jw_id, jw_code, jw_created_at, jw_created_by_name, customer_name, jw_line_id, line_no,
    client_po_line_no, item_code, drawing_rev, part_name, order_qty, plan_nos, plan_count, plan_qty,
    rm_received_qty, rm_status, rc_state, pro_nos, jc_nos, jc_count, jc_qty,
    jc_started, completed_qty, returned_qty, source, taken_at
  )
  WITH cuts AS (
    SELECT g::date AS snap_date,
           ((g::date + time '23:55') AT TIME ZONE 'Asia/Kolkata') AS cut
      FROM generate_series(date '2026-11-21',
                           (now() AT TIME ZONE 'Asia/Kolkata')::date - 1,
                           interval '1 day') g
  ),
  ln AS (
    SELECT h.company_id, c.snap_date, c.cut, h.id AS jw_id, h.code AS jw_code,
           h.created_at AS jw_created_at, l.client_po_line_no,
           (SELECT COALESCE(NULLIF(btrim(u.full_name), ''), split_part(u.email, '@', 1))
              FROM public.users u WHERE u.id = h.created_by) AS jw_created_by_name,
           COALESCE(cl.name, h.customer_name) AS customer_name,
           l.id AS line_id, l.line_no, COALESCE(i.code, l.item_code_text) AS item_code,
           ir.rev AS drawing_rev, COALESCE(i.name, l.part_name) AS part_name,
           l.item_id, l.item_revision_id,
           (l.short_closed_at IS NOT NULL AND l.short_closed_at <= c.cut) AS short_closed,
           l.order_qty, l.returned_qty,
           CASE WHEN (l.rm_item_id IS NOT NULL OR l.party_material_id IS NOT NULL)
                     AND (l.short_closed_at IS NULL OR l.short_closed_at > c.cut)
                     AND l.status <> 'cancelled'
                THEN l.order_qty ELSE 0 END AS required_qty
      FROM cuts c
      JOIN public.job_work_order_lines l
        ON l.created_at <= c.cut AND (l.deleted_at IS NULL OR l.deleted_at > c.cut)
       AND NOT (l.status = 'cancelled' AND l.updated_at <= c.cut)
      JOIN public.job_work_orders h
        ON h.id = l.job_work_order_id AND h.created_at <= c.cut
       AND (h.deleted_at IS NULL OR h.deleted_at > c.cut)
       AND (h.cancelled_at IS NULL OR h.cancelled_at > c.cut)
       AND (h.status <> 'cancelled' OR h.cancelled_at > c.cut)
      LEFT JOIN public.clients cl ON cl.id = h.client_id
      LEFT JOIN public.items i ON i.id = l.item_id
      LEFT JOIN public.item_revisions ir ON ir.id = l.item_revision_id
     WHERE NOT EXISTS (
       SELECT 1 FROM public.jwso_line_status_snapshots s
        WHERE s.company_id = h.company_id AND s.snap_date = c.snap_date
          AND s.source = 'saved' AND s.deleted_at IS NULL)
  ),
  pl AS (
    SELECT ln.snap_date, ln.line_id, p.id, p.code, p.plan_qty, p.ops_source,
           p.item_id, p.item_revision_id, ln.cut, ln.company_id
      FROM ln
      JOIN public.plans p
        ON p.jw_line_id = ln.line_id AND p.company_id = ln.company_id
       AND p.created_at <= ln.cut AND (p.deleted_at IS NULL OR p.deleted_at > ln.cut)
       AND (p.cancelled_at IS NULL OR p.cancelled_at > ln.cut)
       AND (p.plan_status <> 'cancelled' OR p.cancelled_at > ln.cut)
  ),
  pl_agg AS (
    SELECT snap_date, line_id, count(*)::int AS n, SUM(plan_qty) AS qty,
           string_agg(code, ', ' ORDER BY code) AS nos
      FROM pl GROUP BY snap_date, line_id
  ),
  rc_agg AS (
    SELECT pl.snap_date, pl.line_id, count(*)::int AS n,
           bool_and(EXISTS (
             SELECT 1 FROM public.route_cards rc
              WHERE rc.company_id = pl.company_id AND rc.item_id = pl.item_id
                AND rc.item_revision_id IS NOT DISTINCT FROM pl.item_revision_id
                AND rc.created_at <= pl.cut
                AND (rc.deleted_at IS NULL OR rc.deleted_at > pl.cut))) AS has_card,
           bool_and(EXISTS (
             SELECT 1 FROM public.route_cards rc
              WHERE rc.company_id = pl.company_id AND rc.item_id = pl.item_id
                AND rc.item_revision_id IS NOT DISTINCT FROM pl.item_revision_id
                AND rc.created_at <= pl.cut
                AND (rc.deleted_at IS NULL OR rc.deleted_at > pl.cut)
                AND rc.approval_status = 'approved'
                AND (rc.approved_at IS NULL OR rc.approved_at <= pl.cut))) AS approved
      FROM pl WHERE pl.ops_source = 'route_card'
     GROUP BY pl.snap_date, pl.line_id
  ),
  pro_agg AS (
    SELECT pl.snap_date, pl.line_id, string_agg(po.code, ', ' ORDER BY po.code) AS nos
      FROM pl
      JOIN public.production_orders po
        ON po.plan_id = pl.id AND po.company_id = pl.company_id
       AND po.created_at <= pl.cut AND (po.deleted_at IS NULL OR po.deleted_at > pl.cut)
       AND (po.cancelled_at IS NULL OR po.cancelled_at > pl.cut)
       AND (po.status <> 'cancelled' OR po.cancelled_at > pl.cut)
     GROUP BY pl.snap_date, pl.line_id
  ),
  jc AS (
    SELECT ln.snap_date, ln.line_id, j.id, j.code, j.order_qty,
           (j.item_id IS NOT DISTINCT FROM ln.item_id) AS own_item,
           GREATEST(0, LEAST(j.order_qty, COALESCE((
             SELECT CASE WHEN lo.qc_required THEN lo.qc
                         ELSE lo.done + CASE WHEN lo.op_type = 'outsource' THEN lo.qc ELSE 0 END END
               FROM (
                 SELECT o.qc_required, o.op_type,
                        COALESCE(SUM(g.qty) FILTER (WHERE g.log_type = 'qc'), 0) AS qc,
                        COALESCE(SUM(g.qty) FILTER (WHERE g.log_type = 'complete'), 0) AS done
                   FROM (SELECT o2.id, o2.qc_required, o2.op_type FROM public.jc_ops o2
                          WHERE o2.job_card_id = j.id
                            AND (o2.deleted_at IS NULL OR o2.deleted_at > ln.cut)
                          ORDER BY o2.op_seq DESC LIMIT 1) o
                   LEFT JOIN public.op_log g ON g.jc_op_id = o.id AND g.created_at <= ln.cut
                  GROUP BY o.qc_required, o.op_type
               ) lo), 0))) AS done_qty,
           (EXISTS (SELECT 1 FROM public.jc_ops o JOIN public.op_log g ON g.jc_op_id = o.id
                     WHERE o.job_card_id = j.id AND g.created_at <= ln.cut)
            OR EXISTS (SELECT 1 FROM public.jc_ops o JOIN public.running_ops ro ON ro.jc_op_id = o.id
                        WHERE o.job_card_id = j.id AND ro.created_at <= ln.cut)) AS started
      FROM ln
      JOIN public.job_cards j
        ON j.source_jw_line_id = ln.line_id AND j.company_id = ln.company_id
       AND j.parent_job_card_id IS NULL
       AND j.created_at <= ln.cut AND (j.deleted_at IS NULL OR j.deleted_at > ln.cut)
       AND (j.cancelled_at IS NULL OR j.cancelled_at > ln.cut)
  ),
  jc_agg AS (
    SELECT snap_date, line_id, count(*)::int AS n,
           COALESCE(SUM(order_qty) FILTER (WHERE own_item), 0) AS qty,
           COALESCE(SUM(done_qty) FILTER (WHERE own_item), 0) AS done,
           bool_or(started) AS started,
           string_agg(code, ', ' ORDER BY code) AS nos
      FROM jc GROUP BY snap_date, line_id
  ),
  rm AS (
    SELECT ln.snap_date, ln.line_id, COALESCE(SUM(g.received_qty), 0) AS received,
           COALESCE(SUM(
             CASE WHEN g.qc_at IS NOT NULL AND g.qc_at <= ln.cut
                  THEN g.received_qty - g.rejected_qty ELSE g.received_qty END
             + COALESCE((SELECT SUM(nc.rejected_qty) FROM public.nc_register nc
                          WHERE nc.party_grn_line_id = g.id AND nc.company_id = ln.company_id
                            AND nc.created_at <= ln.cut
                            AND (nc.deleted_at IS NULL OR nc.deleted_at > ln.cut)
                            AND (nc.status = 'pending' OR nc.closed_at > ln.cut)), 0)
           ), 0) AS got
      FROM ln
      JOIN public.party_grn_lines g
        ON g.jw_line_id = ln.line_id AND g.company_id = ln.company_id
       AND g.created_at <= ln.cut AND (g.deleted_at IS NULL OR g.deleted_at > ln.cut)
      JOIN public.party_grn pg
        ON pg.id = g.party_grn_id AND (pg.deleted_at IS NULL OR pg.deleted_at > ln.cut)
     GROUP BY ln.snap_date, ln.line_id
  )
  ,
  fin AS (
    SELECT ln.*, pa.nos AS plan_nos, COALESCE(pa.n, 0) AS plan_n, COALESCE(pa.qty, 0) AS plan_q,
           ra.n AS rc_n, ra.has_card, ra.approved, oa.nos AS pro_nos, ja.nos AS jc_nos,
           COALESCE(ja.n, 0) AS jc_n, COALESCE(ja.qty, 0) AS jc_q, COALESCE(ja.started, false) AS jc_st,
           COALESCE(ja.done, 0) AS done_q, COALESCE(rm.received, 0) AS received, COALESCE(rm.got, 0) AS got,
           CASE WHEN ln.short_closed THEN LEAST(ln.order_qty, COALESCE(ja.done, 0))
                ELSE ln.order_qty END AS eff_order
      FROM ln
      LEFT JOIN pl_agg pa ON pa.snap_date = ln.snap_date AND pa.line_id = ln.line_id
      LEFT JOIN rc_agg ra ON ra.snap_date = ln.snap_date AND ra.line_id = ln.line_id
      LEFT JOIN pro_agg oa ON oa.snap_date = ln.snap_date AND oa.line_id = ln.line_id
      LEFT JOIN jc_agg ja ON ja.snap_date = ln.snap_date AND ja.line_id = ln.line_id
      LEFT JOIN rm ON rm.snap_date = ln.snap_date AND rm.line_id = ln.line_id
  )
  SELECT f.company_id, f.snap_date, f.jw_id, f.jw_code, f.jw_created_at, f.jw_created_by_name,
         f.customer_name, f.line_id, f.line_no, f.client_po_line_no, f.item_code, f.drawing_rev,
         f.part_name, f.eff_order, f.plan_nos, f.plan_n, f.plan_q,
         LEAST(GREATEST(f.received, 0), f.eff_order),
         CASE
           WHEN f.required_qty = 0 THEN CASE WHEN f.got > 0 THEN 'done' ELSE 'none' END
           WHEN GREATEST(0, f.required_qty - f.got) = 0 THEN 'done'
           WHEN GREATEST(0, f.required_qty - f.got) < f.required_qty THEN 'part_done'
           ELSE 'not_done'
         END,
         CASE
           WHEN f.plan_n = 0 AND f.jc_n = 0 THEN 'none'
           WHEN f.plan_n = 0 THEN
             CASE
               WHEN NOT EXISTS (SELECT 1 FROM public.route_cards rc
                                 WHERE rc.company_id = f.company_id AND rc.item_id = f.item_id
                                   AND rc.item_revision_id IS NOT DISTINCT FROM f.item_revision_id
                                   AND rc.created_at <= f.cut
                                   AND (rc.deleted_at IS NULL OR rc.deleted_at > f.cut)) THEN 'pending'
               WHEN EXISTS (SELECT 1 FROM public.route_cards rc
                             WHERE rc.company_id = f.company_id AND rc.item_id = f.item_id
                               AND rc.item_revision_id IS NOT DISTINCT FROM f.item_revision_id
                               AND rc.created_at <= f.cut
                               AND (rc.deleted_at IS NULL OR rc.deleted_at > f.cut)
                               AND rc.approval_status = 'approved'
                               AND (rc.approved_at IS NULL OR rc.approved_at <= f.cut)) THEN 'ready'
               ELSE 'not_approved'
             END
           WHEN COALESCE(f.rc_n, 0) = 0 OR NOT f.has_card THEN 'pending'
           WHEN f.approved THEN 'ready'
           ELSE 'not_approved'
         END,
         f.pro_nos, f.jc_nos, f.jc_n, f.jc_q, f.jc_st,
         LEAST(f.done_q, f.eff_order),
         f.returned_qty, 'rebuilt', f.cut
    FROM fin f
  ON CONFLICT (company_id, snap_date, jw_line_id) WHERE deleted_at IS NULL DO NOTHING;

  SELECT count(*) INTO n_after FROM public.jwso_line_status_snapshots
   WHERE source = 'rebuilt' AND deleted_at IS NULL;
  RAISE NOTICE '0275: rebuilt rows after = % (inserted %)', n_after, n_after - n_before;
  FOR d IN
    SELECT snap_date, count(*) AS n FROM public.jwso_line_status_snapshots
     WHERE source = 'rebuilt' AND deleted_at IS NULL GROUP BY snap_date ORDER BY snap_date
  LOOP
    RAISE NOTICE '0275: % → % lines', d.snap_date, d.n;
  END LOOP;
END $$;
