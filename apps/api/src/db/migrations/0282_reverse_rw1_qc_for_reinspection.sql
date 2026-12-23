-- ============================================================
-- 0282_reverse_rw1_qc_for_reinspection
-- One-off DATA correction (owner, 23-Dec-2026): reverse the 22-Dec QC entry
-- on rework card IN-JC-26-00081-RW1 Op 20 DIR (LOG-20261222101502, 10
-- accepted) so QC re-inspects all 10 pieces through the normal QC Entry.
--
-- The screens refuse this reversal on purpose (reverse-op-log.ts: last op of a
-- rework child, card closed, card complete) because the 22-Dec entry also
-- moved things downstream. This file undoes EVERY effect of that one save,
-- using the same row shapes the app writes:
--   1. RW1 Op 20: reversal row REV-LOG-20261222101502 (qty −10, reversal_of_id)
--      → QC Pending 10 again; qc_attended_date back to NULL (the next QC
--      Entry stamps it again).
--   2. Parent IN-JC-26-00081 Op 70 DIR: reversal of the recovery re-inject
--      LOG-NC-NC-00013 (qty −10). Its log_no keeps the 'LOG-NC-' prefix
--      (LOG-NC-NC-00013-REV) because v_jc_op_status (0196) nets re-injects by
--      that prefix: without it the parent op would show QC Pending 10.
--      → parent Op 80 M10 Tapping Available 10 → 0 until QC passes pieces.
--   3. NC-00013 (rework, 10): cleared 10 → 0, Closed → Under Rework
--      (closed_at / closed_by cleared). A documented exception to
--      NC_STATUS_MOVES, like disposition-undo.ts: the effects are taken back
--      in this same transaction.
--   4. RW1 card: closed_at → NULL (it closed only because of the 22-Dec save).
--   5. Activity log: one row per record, reason below.
-- Left as is: task TSK-0114 (QC call, auto-completed 22-Dec) — the QC Call
-- Register lists the op as Pending again; QC Center can assign it afresh.
--
-- SAFETY: runs only when PRODUCTION still matches the 23-Dec state exactly.
--   - rows absent (TEST, any other copy)            → NOTICE, nothing changes
--   - rows present but anything moved since 22-Dec → EXCEPTION, the release
--     stops before pushing (release-prod.sh), nothing changes
-- Checked: no op_log after 22-Dec on either card (Tapping not started),
-- exactly the two 22-Dec rows unreversed, NC-00013 Closed with cleared 10 /
-- failed 0, RW1 closed, no other NC on the RW1 op that holds pieces.
-- ============================================================
DO $$
DECLARE
  c_company   uuid := 'd997c3ed-3496-49b6-a54d-6e9ea9d50548';
  c_parent_jc uuid := '5f648015-eac8-42c8-9925-123d24bce78e';  -- IN-JC-26-00081
  c_rw1_jc    uuid := 'a7a19893-a495-484b-bda3-7bc74fcdf51c';  -- IN-JC-26-00081-RW1
  c_rw1_op    uuid := '64d3f9b6-5a79-42ce-9616-0bbe10259343';  -- RW1 Op 20 DIR
  c_nc13      uuid := '65d921c9-0887-4a54-a520-6ca40b3fdf3f';  -- NC-00013
  c_qc_log    uuid := 'a2715436-8bc9-4413-9e8d-9a19e466ab1e';  -- LOG-20261222101502
  c_ri_log    uuid := 'c6385045-f4ff-4412-8e64-69e354e0fdd2';  -- LOG-NC-NC-00013
  c_reason    text := 'Owner 23-Dec-2026: reverse 22-Dec QC of IN-JC-26-00081-RW1 for re-inspection of all 10 pcs';
  v_parent_op uuid;
  v_n         int;
BEGIN
  -- Absent → not this database (TEST / copies): skip quietly.
  IF NOT EXISTS (SELECT 1 FROM public.nc_register WHERE id = c_nc13)
     OR NOT EXISTS (SELECT 1 FROM public.op_log WHERE id = c_qc_log) THEN
    RAISE NOTICE '0282: IN-JC-26-00081-RW1 chain not on this database — nothing to do';
    RETURN;
  END IF;

  SELECT jc_op_id INTO v_parent_op FROM public.op_log WHERE id = c_ri_log;

  -- Lock the rows we change (same order as the app: ops, then NC).
  PERFORM 1 FROM public.jc_ops WHERE id IN (c_rw1_op, v_parent_op) FOR UPDATE;
  PERFORM 1 FROM public.nc_register WHERE id = c_nc13 FOR UPDATE;
  PERFORM 1 FROM public.job_cards WHERE id = c_rw1_jc FOR UPDATE;

  -- ── Pre-checks: the exact 23-Dec state, or stop ──────────────────────────
  SELECT count(*) INTO v_n FROM public.op_log
   WHERE id = c_qc_log AND jc_op_id = c_rw1_op AND log_type = 'qc'
     AND qty = 10 AND reject_qty = 0 AND reversal_of_id IS NULL;
  IF v_n <> 1 THEN RAISE EXCEPTION '0282: LOG-20261222101502 is not the 10-accepted QC entry any more'; END IF;

  SELECT count(*) INTO v_n FROM public.op_log
   WHERE id = c_ri_log AND log_no = 'LOG-NC-NC-00013' AND log_type = 'qc'
     AND qty = 10 AND reject_qty = 0 AND reversal_of_id IS NULL
     AND jc_op_id IN (SELECT id FROM public.jc_ops WHERE job_card_id = c_parent_jc AND op_seq = 7);
  IF v_n <> 1 THEN RAISE EXCEPTION '0282: LOG-NC-NC-00013 on parent op 7 is not the 10-piece re-inject any more'; END IF;

  SELECT count(*) INTO v_n FROM public.op_log WHERE reversal_of_id IN (c_qc_log, c_ri_log);
  IF v_n <> 0 THEN RAISE EXCEPTION '0282: one of the 22-Dec entries is already reversed'; END IF;

  -- Nothing logged on either card after the 22-Dec save (Tapping not started).
  SELECT count(*) INTO v_n FROM public.op_log l JOIN public.jc_ops o ON o.id = l.jc_op_id
   WHERE o.job_card_id IN (c_parent_jc, c_rw1_jc)
     AND l.created_at > '2026-12-22 10:15:03+00';
  IF v_n <> 0 THEN RAISE EXCEPTION '0282: % entr(ies) logged on IN-JC-26-00081 / RW1 after the 22-Dec QC — not safe to reverse', v_n; END IF;

  SELECT count(*) INTO v_n FROM public.running_ops r JOIN public.jc_ops o ON o.id = r.jc_op_id
   WHERE o.job_card_id IN (c_parent_jc, c_rw1_jc) AND r.status = 'running';
  IF v_n <> 0 THEN RAISE EXCEPTION '0282: an operation is running on IN-JC-26-00081 / RW1 — stop it first'; END IF;

  SELECT count(*) INTO v_n FROM public.nc_register
   WHERE id = c_nc13 AND status = 'closed' AND disposition = 'rework'
     AND cleared_qty = 10 AND failed_qty = 0 AND rejected_qty = 10
     AND child_job_card_id = c_rw1_jc AND deleted_at IS NULL;
  IF v_n <> 1 THEN RAISE EXCEPTION '0282: NC-00013 is not Closed with 10 recovered any more'; END IF;

  SELECT count(*) INTO v_n FROM public.job_cards
   WHERE id = c_rw1_jc AND closed_at IS NOT NULL AND deleted_at IS NULL AND cancelled_at IS NULL;
  IF v_n <> 1 THEN RAISE EXCEPTION '0282: IN-JC-26-00081-RW1 is not closed any more'; END IF;

  -- No live NC holding pieces on the RW1 op (NC-00020 is cancelled, no entry).
  SELECT count(*) INTO v_n FROM public.nc_register
   WHERE jc_op_id = c_rw1_op AND deleted_at IS NULL AND status NOT IN ('cancelled', 'closed');
  IF v_n <> 0 THEN RAISE EXCEPTION '0282: an open NC sits on RW1 Op 20 — decide it first'; END IF;

  -- ── 1. Reverse the RW1 QC entry (reverse-op-log.ts shape) ────────────────
  INSERT INTO public.op_log
    (company_id, jc_op_id, log_no, log_type, log_date, shift, qty, reject_qty,
     operator_id, operator_name, machine_id, machine_code_text, qc_user_id,
     start_time, remarks, is_tpi, reversal_of_id, reversal_reason, created_by)
  SELECT company_id, jc_op_id, 'REV-' || log_no, log_type,
         (now() AT TIME ZONE 'Asia/Kolkata')::date, shift, -qty, -reject_qty,
         operator_id, operator_name, machine_id, machine_code_text, qc_user_id,
         (now() AT TIME ZONE 'Asia/Kolkata')::time(0),
         'Reversal of ' || log_no || ': ' || c_reason, is_tpi, id, c_reason, created_by
    FROM public.op_log WHERE id = c_qc_log;

  UPDATE public.jc_ops SET qc_attended_date = NULL, updated_at = now()
   WHERE id = c_rw1_op;

  -- ── 2. Reverse the recovery re-inject on parent Op 70 ────────────────────
  INSERT INTO public.op_log
    (company_id, jc_op_id, log_no, log_type, log_date, shift, qty, reject_qty,
     operator_id, operator_name, machine_id, machine_code_text, qc_user_id,
     start_time, remarks, is_tpi, report_required, reversal_of_id, reversal_reason, created_by)
  SELECT company_id, jc_op_id, log_no || '-REV', log_type,
         (now() AT TIME ZONE 'Asia/Kolkata')::date, shift, -qty, -reject_qty,
         operator_id, operator_name, machine_id, machine_code_text, qc_user_id,
         (now() AT TIME ZONE 'Asia/Kolkata')::time(0),
         'Reversal of ' || log_no || ': ' || c_reason, is_tpi, false, id, c_reason, created_by
    FROM public.op_log WHERE id = c_ri_log;

  -- ── 3. NC-00013 back to Under Rework, nothing recovered yet ──────────────
  UPDATE public.nc_register
     SET status = 'under_rework', cleared_qty = 0, closed_at = NULL, closed_by = NULL,
         updated_at = now()
   WHERE id = c_nc13 AND status = 'closed' AND cleared_qty = 10;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 1 THEN RAISE EXCEPTION '0282: NC-00013 changed while reversing'; END IF;

  -- ── 4. RW1 card open again ──────────────────────────────────────────────
  UPDATE public.job_cards SET closed_at = NULL, updated_at = now()
   WHERE id = c_rw1_jc AND closed_at IS NOT NULL;

  -- ── 5. Activity log ─────────────────────────────────────────────────────
  INSERT INTO public.activity_log
    (company_id, ts, user_name, action, entity, entity_id, ref_id, op_ref, qty, reason, detail)
  VALUES
    (c_company, now(), 'Data correction', 'REVERSE', 'JobCard', c_rw1_jc, 'IN-JC-26-00081-RW1',
     'Op 20 · DIR', -10, c_reason,
     'Reverses LOG-20261222101502 (QC entry of 22-12-2026): 10 accepted taken back — entry REV-LOG-20261222101502; QC Pending 10 again'),
    (c_company, now(), 'Data correction', 'REVERSE', 'JobCard', c_parent_jc, 'IN-JC-26-00081',
     'Op 70 · DIR', -10, c_reason,
     'Reverses LOG-NC-NC-00013 (10 back from rework IN-JC-26-00081-RW1) — entry LOG-NC-NC-00013-REV'),
    (c_company, now(), 'Data correction', 'UPDATE', 'NonConformance', c_nc13, 'NC-00013',
     NULL, NULL, c_reason,
     'NC-00013 Closed → Under Rework; recovered 10 → 0 (RW1 QC of 22-12-2026 reversed for re-inspection)'),
    (c_company, now(), 'Data correction', 'UPDATE', 'JobCard', c_rw1_jc, 'IN-JC-26-00081-RW1',
     NULL, NULL, c_reason,
     'IN-JC-26-00081-RW1 reopened (closed 22-12-2026 by the reversed QC entry)');

  RAISE NOTICE '0282: reversed — RW1 Op 20 QC Pending 10, parent Op 80 Available 0, NC-00013 Under Rework';
END $$;
