-- 0270 — one-time PROD data fix (owner approved 02-Dec-2026, "go"): nine open
-- JWSO lines are on a different Drawing Rev than the item's only Route Card,
-- so no Production Order can be made for them (PRO create needs Plan Rev =
-- Route Card Rev). The owner's call: the ORDER LINE takes the Route Card's
-- Rev. The screen cannot do it (ADR-177, a Rev never goes backwards), hence
-- this file. Each line's Plan moves with it.
--
--   IN-JW-00056 Ln 1  01038036MKD-1  2 -> 0  IN-RC-00132  PLN-0232
--   IN-JW-00056 Ln 2  01038036MKD-2  2 -> 0  IN-RC-00134  PLN-0231
--   IN-JW-00056 Ln 3  01036245MKD-1  0 -> A  IN-RC-00137  PLN-0233
--   IN-JW-00053 Ln 1  9537051        3 -> 0  IN-RC-00129  PLN-0242
--   IN-JW-00053 Ln 2  9537051        3 -> 0  IN-RC-00129  PLN-0239
--   IN-JW-00053 Ln 3  8623115        1 -> 0  IN-RC-00130  PLN-0238
--   IN-JW-00053 Ln 4  8623115        3 -> 0  IN-RC-00130  PLN-0240
--   IN-JW-00053 Ln 5  9537164        3 -> 0  IN-RC-00131  PLN-0241
--   IN-JW-00023 Ln 1  9537052        3 -> 0  IN-RC-00086  PLN-0179
--
-- Checked on PROD 02-Dec: all open, all plans Planned, no PRO / Job Card on
-- any of them, every card Approved. Every UPDATE is guarded on today's values
-- (old Rev still on the line, card still on the new Rev, no Production Order
-- on the plan), so a second run, a changed row, or the TEST database (no such
-- rows) changes nothing and only raises a NOTICE.
-- Afterwards each Rev the lines left is marked Obsolete IF nothing live uses
-- it any more (lines, plans, route cards, PROs, Job Cards). Drawing files stay.
-- Undo: put old_rev_id / old_rev back on the line and plan (values below) and
-- set those Revs' release_status back to 'unverified'.
DO $$
DECLARE
  v_company constant uuid := 'd997c3ed-3496-49b6-a54d-6e9ea9d50548';
  r record;
  n integer;
BEGIN
  PERFORM 1 FROM public.job_work_order_lines
   WHERE id = '06a9ab37-a16e-4619-a19e-bb8f8933b4cd' AND company_id = v_company;
  IF NOT FOUND THEN
    RAISE NOTICE '0270: these JWSO lines are not on this database - nothing to do';
    RETURN;
  END IF;

  FOR r IN
    SELECT * FROM (VALUES
      ('IN-JW-00056 Ln 1', '06a9ab37-a16e-4619-a19e-bb8f8933b4cd'::uuid, 'ce49f084-809b-4d60-844e-a0f6090c1512'::uuid,
       'fca22033-9428-486b-96bd-8e718dacdefa'::uuid, '2', '849206d2-61a2-4500-87fc-d3458fc1c1de'::uuid, 'PLN-0232',
       '88981376-e351-4c2a-82d3-f322ada4b97c'::uuid, 'IN-RC-00132', '5fd8a067-c8c5-45f5-93d8-facf5078f281'::uuid, '0'),
      ('IN-JW-00056 Ln 2', 'cca6e91d-ed36-4d3d-9e79-ed538f40ab8f'::uuid, '1b697417-3ea8-430c-9d47-0c07b775cf18'::uuid,
       '707c78a7-54e5-4646-b0dc-d2e46fe6872f'::uuid, '2', 'd3f0a272-2cd7-4be8-8d65-e6876923fbbb'::uuid, 'PLN-0231',
       '43665699-4b09-4219-b620-49e043bccac5'::uuid, 'IN-RC-00134', '3b214cff-a0a3-437b-aff5-0a55647f767a'::uuid, '0'),
      ('IN-JW-00056 Ln 3', '1737c17e-ec72-411e-bdce-625c60da76e6'::uuid, 'fb53b03a-cbde-46a9-91f2-665b0aca21a5'::uuid,
       'c13f6173-1e56-400b-8cd9-9636b95289b4'::uuid, '0', 'b8f9adf8-c421-48d3-86f8-c7b2c599841d'::uuid, 'PLN-0233',
       '13790865-0f4e-432f-b275-a45b3608c501'::uuid, 'IN-RC-00137', 'd98debbb-301b-428b-a2fa-07f5bf3d94c7'::uuid, 'A'),
      ('IN-JW-00053 Ln 1', '6172af74-0aab-48fa-952b-9fb61b6a323b'::uuid, 'c5f84471-abb7-484d-a4c7-c2de3dad204f'::uuid,
       'f825eb12-6cf7-4034-839b-1e68ed98c7a5'::uuid, '3', 'a085c580-7833-4b11-841f-fd2a7709ad06'::uuid, 'PLN-0242',
       '3e807b6c-5764-4e37-a9e3-1674e45c3394'::uuid, 'IN-RC-00129', '42dd1b15-394e-43f7-a5b4-07277d4a4af4'::uuid, '0'),
      ('IN-JW-00053 Ln 2', 'a3d3a86e-fc10-42f1-a675-4aa36ff181c3'::uuid, 'c5f84471-abb7-484d-a4c7-c2de3dad204f'::uuid,
       'f825eb12-6cf7-4034-839b-1e68ed98c7a5'::uuid, '3', '08f1995f-dcda-4e31-b883-1bc9160672f6'::uuid, 'PLN-0239',
       '3e807b6c-5764-4e37-a9e3-1674e45c3394'::uuid, 'IN-RC-00129', '42dd1b15-394e-43f7-a5b4-07277d4a4af4'::uuid, '0'),
      ('IN-JW-00053 Ln 3', 'eb9f7128-84e1-4b84-a974-a1ace05ae2dd'::uuid, '1ecb2a96-0ce1-4ad0-80cc-4e34c90f17d9'::uuid,
       '1463d290-6efe-40d1-85f8-bb2615b19762'::uuid, '1', 'b557352e-374e-40f0-b28c-056d0f5f6fcc'::uuid, 'PLN-0238',
       '72a1166d-70de-437a-b0de-1434cee58b55'::uuid, 'IN-RC-00130', '5c758b26-275c-467a-90ed-d990facefc64'::uuid, '0'),
      ('IN-JW-00053 Ln 4', '0a6c44c6-cdaf-4432-af80-e86d2bf8c5ce'::uuid, '1ecb2a96-0ce1-4ad0-80cc-4e34c90f17d9'::uuid,
       '45ba6b03-d8ba-49c0-a717-5701a24d8f89'::uuid, '3', 'b8b83274-328d-457c-9ea0-2ffcdd2ab519'::uuid, 'PLN-0240',
       '72a1166d-70de-437a-b0de-1434cee58b55'::uuid, 'IN-RC-00130', '5c758b26-275c-467a-90ed-d990facefc64'::uuid, '0'),
      ('IN-JW-00053 Ln 5', 'fc4ac27b-e451-4cb4-9f57-7ba4aa8a6162'::uuid, '06cb3b6a-c93c-4aff-928d-78010153e748'::uuid,
       'da183acd-a074-4d93-828b-97d6156d2e5c'::uuid, '3', '1e94dd84-46a5-4f00-a9c6-8d9fb8881032'::uuid, 'PLN-0241',
       '94029eed-e2bf-4fda-bc09-755e6f1e9768'::uuid, 'IN-RC-00131', 'fc80c173-7a7f-4941-94a6-0830df96237b'::uuid, '0'),
      ('IN-JW-00023 Ln 1', 'e3c794d6-8d05-4b9a-ab18-27e8f5293abd'::uuid, 'adc52c30-3334-4185-ab29-f627019a32de'::uuid,
       'd4cbaefb-d903-4566-a525-5bb23e0ec710'::uuid, '3', '911e3f68-d48a-478a-901e-0cf20a50e876'::uuid, 'PLN-0179',
       '24cf67f0-c6db-4272-b46f-62f15a159711'::uuid, 'IN-RC-00086', '4da64cc7-eeaf-445a-8cf6-cf06f6482c38'::uuid, '0')
    ) AS t(line_label, line_id, item_id, old_rev_id, old_rev, plan_id, plan_code, rc_id, rc_code, new_rev_id, new_rev)
  LOOP
    -- The card must still be this item's live card on the new Rev record.
    PERFORM 1 FROM public.route_cards rc
      JOIN public.item_revisions ir ON ir.id = rc.item_revision_id
     WHERE rc.id = r.rc_id AND rc.item_id = r.item_id AND rc.item_revision_id = r.new_rev_id
       AND rc.deleted_at IS NULL AND ir.item_id = r.item_id AND ir.rev = r.new_rev AND ir.deleted_at IS NULL;
    IF NOT FOUND THEN
      RAISE NOTICE '0270: % - % is no longer on Rev % - skipped', r.line_label, r.rc_code, r.new_rev;
      CONTINUE;
    END IF;

    -- The plan must still be on the old Rev with no Production Order.
    UPDATE public.plans p
       SET item_revision_id = r.new_rev_id, updated_at = now()
     WHERE p.id = r.plan_id AND p.company_id = v_company AND p.item_id = r.item_id
       AND p.item_revision_id = r.old_rev_id AND p.deleted_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM public.production_orders po
                        WHERE po.plan_id = p.id AND po.deleted_at IS NULL);
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n <> 1 THEN
      RAISE NOTICE '0270: % - plan % changed since 02-Dec (or has a PRO) - skipped', r.line_label, r.plan_code;
      CONTINUE;
    END IF;

    UPDATE public.job_work_order_lines
       SET item_revision_id = r.new_rev_id, revision = r.new_rev, updated_at = now()
     WHERE id = r.line_id AND company_id = v_company AND item_id = r.item_id
       AND item_revision_id = r.old_rev_id AND deleted_at IS NULL;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n <> 1 THEN
      -- Keep line and plan together: put the plan back.
      UPDATE public.plans SET item_revision_id = r.old_rev_id, updated_at = now() WHERE id = r.plan_id;
      RAISE NOTICE '0270: % - line changed since 02-Dec - skipped (plan left on Rev %)', r.line_label, r.old_rev;
      CONTINUE;
    END IF;

    RAISE NOTICE '0270: % Rev % -> % (%, %)', r.line_label, r.old_rev, r.new_rev, r.rc_code, r.plan_code;
    INSERT INTO public.activity_log (company_id, user_name, action, entity, detail, ref_id, entity_id, reason)
    VALUES (v_company, 'system (data fix 0270)', 'EDIT', 'JobWorkOrderLine',
            'Drawing Rev ' || r.old_rev || ' → ' || r.new_rev || ' (match ' || r.rc_code || ', plan ' || r.plan_code || ')',
            r.line_label, r.line_id,
            'Order line Rev differed from its Route Card; owner-approved data fix 02-Dec-2026');
  END LOOP;

  -- Revs the lines left: Obsolete when nothing live uses them any more.
  FOR r IN
    SELECT ir.id, ir.rev, i.code AS item_code
      FROM public.item_revisions ir JOIN public.items i ON i.id = ir.item_id
     WHERE ir.company_id = v_company AND ir.deleted_at IS NULL AND ir.release_status <> 'obsolete'
       AND ir.id IN ('fca22033-9428-486b-96bd-8e718dacdefa', '707c78a7-54e5-4646-b0dc-d2e46fe6872f',
                     'c13f6173-1e56-400b-8cd9-9636b95289b4', 'f825eb12-6cf7-4034-839b-1e68ed98c7a5',
                     '1463d290-6efe-40d1-85f8-bb2615b19762', '45ba6b03-d8ba-49c0-a717-5701a24d8f89',
                     'da183acd-a074-4d93-828b-97d6156d2e5c', 'd4cbaefb-d903-4566-a525-5bb23e0ec710')
       AND NOT EXISTS (SELECT 1 FROM public.job_work_order_lines x WHERE x.item_revision_id = ir.id AND x.deleted_at IS NULL)
       AND NOT EXISTS (SELECT 1 FROM public.sales_order_lines x WHERE x.item_revision_id = ir.id AND x.deleted_at IS NULL)
       AND NOT EXISTS (SELECT 1 FROM public.plans x WHERE x.item_revision_id = ir.id AND x.deleted_at IS NULL)
       AND NOT EXISTS (SELECT 1 FROM public.route_cards x WHERE x.item_revision_id = ir.id AND x.deleted_at IS NULL)
       AND NOT EXISTS (SELECT 1 FROM public.production_orders x WHERE x.item_revision_id = ir.id AND x.deleted_at IS NULL)
       AND NOT EXISTS (SELECT 1 FROM public.job_cards x WHERE x.item_revision_id = ir.id AND x.deleted_at IS NULL)
  LOOP
    UPDATE public.item_revisions
       SET release_status = 'obsolete', obsoleted_at = now(), updated_at = now()
     WHERE id = r.id;
    RAISE NOTICE '0270: % / % marked Obsolete', r.item_code, r.rev;
    INSERT INTO public.activity_log (company_id, user_name, action, entity, detail, ref_id, entity_id, reason)
    VALUES (v_company, 'system (data fix 0270)', 'EDIT', 'ItemRevision',
            'Drawing Rev ' || r.item_code || ' / ' || r.rev || ' → Obsolete', r.item_code || ' / ' || r.rev, r.id,
            'No order line uses this Rev after data fix 0270; owner-approved 02-Dec-2026');
  END LOOP;
END $$;
