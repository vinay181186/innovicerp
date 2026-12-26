-- ============================================================
-- 0287_rev_link_repair_rest (ADR-359)
-- DATA correction (owner, 26-Dec-2026: these four are Rev 0). The remaining
-- open JWSO lines 0234 unlinked, with their plans: PLN-0174, PLN-0190,
-- PLN-0192, PLN-0196. Same steps as 0285, plus:
--   - 01OCTOST34-10-422-90 / 0, which 0234 had deleted from the Drawing
--     Register, is restored (nothing else used it, so no line re-made it);
--   - a line with no drawing file takes the Rev's, as saving the order does.
-- SAFETY: fills blank links only. Absent rows, a changed Rev or a plan with a
-- Production Order are skipped. Running it again changes nothing.
-- ============================================================
DO $$
DECLARE
  r record;
  v_n int;
BEGIN
  UPDATE public.item_revisions ir SET deleted_at = NULL, deleted_by = NULL, updated_at = now()
   WHERE ir.id = 'f8694007-9007-4ab3-b2fa-481e84955fb2' AND ir.rev = '0' AND ir.deleted_at IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.item_revisions x
                      WHERE x.company_id = ir.company_id AND x.item_id = ir.item_id
                        AND x.rev = ir.rev AND x.deleted_at IS NULL);

  FOR r IN
    SELECT l.id AS line_id, l.line_no, l.company_id, l.item_id, h.id AS order_id, h.code AS order_code,
           p.id AS plan_id, p.code AS plan_code, ir.id AS rev_id, ir.drawing_file_path AS file, i.code || '/' || ir.rev AS label
      FROM (VALUES ('ad9948be-59af-45a8-bf56-54b1a544eba1'::uuid, '87bd23dd-b812-456e-8959-a3129bf1440d'::uuid),
                   ('0bdaf6f9-7882-430e-94dd-74fcd22fadf8'::uuid, '5ebbeab7-eeed-4277-9205-def74e8349bc'::uuid),
                   ('2b3d8608-9cde-4843-a9e5-56e9f069f188'::uuid, '5ab491df-6bbf-4127-9f12-e023585de919'::uuid),
                   ('a5ce3ff0-3f54-4ac4-b7a0-e3317c687eeb'::uuid, '49f9fc21-4d34-494b-ad4e-1e36b7fc4540'::uuid))
           AS want(line_id, plan_id)
      JOIN public.job_work_order_lines l ON l.id = want.line_id AND l.deleted_at IS NULL
      JOIN public.job_work_orders h ON h.id = l.job_work_order_id
      JOIN public.items i ON i.id = l.item_id
      JOIN public.plans p ON p.id = want.plan_id AND p.jw_line_id = l.id AND p.item_id = l.item_id
      JOIN public.item_revisions ir ON ir.company_id = l.company_id AND ir.item_id = l.item_id
       AND ir.rev = '0' AND ir.deleted_at IS NULL
     WHERE UPPER(BTRIM(l.revision)) = '0'
     ORDER BY h.code, l.line_no
       FOR UPDATE OF l, p
  LOOP
    UPDATE public.job_work_order_lines SET item_revision_id = r.rev_id,
           drawing_file_path = COALESCE(drawing_file_path, r.file)
     WHERE id = r.line_id AND item_revision_id IS NULL;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    IF v_n > 0 THEN
      INSERT INTO public.activity_log
        (company_id, ts, user_name, action, entity, entity_id, ref_id, reason, detail)
      VALUES (r.company_id, now(), 'Data correction', 'EDIT', 'JobWorkOrder', r.order_id, r.order_code,
        'Owner 26-Dec-2026: Drawing Rev link was removed by mistake on 31-10-2026',
        'Line ' || r.line_no || ' linked to Drawing Rev ' || r.label);
    END IF;

    UPDATE public.plans p
       SET item_revision_id = r.rev_id,
           raw_material_grade_id = CASE WHEN p.raw_material_grade_id IS NULL AND p.raw_material_grade_text IS NULL
             THEN rc.raw_material_grade_id ELSE p.raw_material_grade_id END,
           raw_material_grade_text = CASE WHEN p.raw_material_grade_id IS NULL AND p.raw_material_grade_text IS NULL
             THEN rc.raw_material_grade_text ELSE p.raw_material_grade_text END,
           raw_material_size_id = CASE WHEN p.raw_material_size_id IS NULL AND p.raw_material_size_text IS NULL
             THEN rc.raw_material_size_id ELSE p.raw_material_size_id END,
           raw_material_size_text = CASE WHEN p.raw_material_size_id IS NULL AND p.raw_material_size_text IS NULL
             THEN rc.raw_material_size_text ELSE p.raw_material_size_text END,
           updated_at = now()
      FROM (SELECT 1) one
      LEFT JOIN public.route_cards rc
        ON rc.item_revision_id = r.rev_id AND rc.deleted_at IS NULL AND rc.approval_status = 'approved'
     WHERE p.id = r.plan_id AND p.item_revision_id IS NULL AND p.deleted_at IS NULL
       AND p.plan_status = 'planned'
       AND NOT EXISTS (SELECT 1 FROM public.production_orders po
                        WHERE po.plan_id = p.id AND po.deleted_at IS NULL);
    GET DIAGNOSTICS v_n = ROW_COUNT;
    IF v_n > 0 THEN
      INSERT INTO public.activity_log
        (company_id, ts, user_name, action, entity, entity_id, ref_id, reason, detail)
      VALUES (r.company_id, now(), 'Data correction', 'EDIT', 'Plan', r.plan_id, r.plan_code,
        'Owner 26-Dec-2026: Drawing Rev link was removed by mistake on 31-10-2026',
        'Linked to Drawing Rev ' || r.label);
    END IF;
  END LOOP;
END $$;
