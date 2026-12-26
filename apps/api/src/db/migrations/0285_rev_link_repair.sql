-- ============================================================
-- 0285_rev_link_repair (ADR-359)
-- DATA correction (owner, 26-Dec-2026). 0234 unlinked every JWSO line on
-- Rev '0' (and its plans) from the Drawing Register, taking '0' for a server
-- default. On IN-JW-00016 lines 1 and 4 the customer's drawing IS Rev 0, so
-- PLN-0093 / PLN-0096 could not use their approved Rev 0 Route Cards.
--   1. The two lines link to their item's live Rev 0.
--   2. Their plans take the line's link, and the approved card's RM Grade /
--      Size where the plan has none (what a card save does, rm-backfill.ts).
-- The other open lines of the same kind wait for the owner to read the Rev off
-- the drawing; they are not touched here.
-- SAFETY: fills blank links only. Absent rows, a changed Rev or a plan with a
-- Production Order are skipped. Running it again changes nothing.
-- ============================================================
DO $$
DECLARE
  r record;
  v_n int;
BEGIN
  FOR r IN
    SELECT l.id AS line_id, l.line_no, l.company_id, l.item_id, h.id AS order_id, h.code AS order_code,
           p.id AS plan_id, p.code AS plan_code, ir.id AS rev_id, i.code || '/' || ir.rev AS label
      FROM (VALUES ('4e29e68d-d4eb-49db-8196-884ddb0f4577'::uuid, 'd1d5b173-d9d5-45e1-8b8c-db34c93b3a77'::uuid),
                   ('a436c220-0a1e-4b51-919c-5688ca91c6b2'::uuid, '40de1a6a-d158-44ca-a2b5-2f2b5615cb57'::uuid))
           AS want(line_id, plan_id)
      JOIN public.job_work_order_lines l ON l.id = want.line_id AND l.deleted_at IS NULL
      JOIN public.job_work_orders h ON h.id = l.job_work_order_id
      JOIN public.items i ON i.id = l.item_id
      JOIN public.plans p ON p.id = want.plan_id AND p.jw_line_id = l.id AND p.item_id = l.item_id
      JOIN public.item_revisions ir ON ir.company_id = l.company_id AND ir.item_id = l.item_id
       AND ir.rev = '0' AND ir.deleted_at IS NULL
     WHERE UPPER(BTRIM(l.revision)) = '0'
     ORDER BY l.line_no
       FOR UPDATE OF l, p
  LOOP
    UPDATE public.job_work_order_lines SET item_revision_id = r.rev_id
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
