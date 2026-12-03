-- ============================================================
-- 0271_party_name_follow.sql — a Customer / Vendor name edit reaches its
-- documents (owner plan 2026-12-03, "party edit follows to documents").
--
-- Before this file nothing carried a master edit to the documents: the only
-- triggers on clients / vendors were *_set_updated_at.
--
-- 1. When a Customer's name changes (clients AFTER UPDATE OF name), in the SAME
--    transaction as the edit, for that company and that client only, and only
--    rows whose value differs:
--      sales_orders.customer_name     (client_id)  -> new name
--      job_work_orders.customer_name  (client_id)  -> new name
--      design_projects.client_text    (client_id)  -> new name, ONLY where it
--         still equals the OLD name (Design Project lets a person type their
--         own text, design-projects/service.ts — typed text is left alone)
--    When a Vendor's name changes (vendors AFTER UPDATE OF name):
--      jw_dc_outward.vendor_name_text (vendor_id)  -> new name
--
--    LEFT AS ISSUED (legal copies, never rewritten): invoices.client_*_text /
--    client_*, jw_invoices, jw_return_challans, customer_dispatches (0186 froze
--    them at issue). Also left: activity_log, store_transactions remarks and
--    every other free text (history and people's own words). *_code_text copies
--    hold the CODE, which cannot be edited — nothing to follow.
--
-- 2. updated_at does NOT move on the rewritten documents. An SO / JWSO open on
--    someone's screen keeps its updated_at, so their next Save is not refused as
--    "changed by …" (CLAUDE.md §20.4) for an edit they never saw on the order.
--    How: the rewrite sets the transaction-local flag innovic.party_name_follow
--    = 'on' around its UPDATEs, and set_updated_at() leaves updated_at alone
--    while the flag is on. The flag is set ONLY inside party_follow_* below and
--    put back straight after, so for every other caller of set_updated_at()
--    (46 tables) the behaviour is identical. updated_by is never touched.
--    jw_dc_outward and design_projects have no updated_at trigger (TEST
--    2026-12-03), so a plain UPDATE already leaves theirs alone.
--    sales_orders_code_change (0254) is BEFORE UPDATE OF code; the rewrite never
--    sets code, so it does not fire.
--
-- 3. One-time repair: every live copy that already differs from its master is
--    set to the master name (SO / JWSO customer_name, JW DC vendor_name_text;
--    NOT design_projects — free text). Each changed value is copied first into
--    public._fix0271_backup. TEST 2026-12-03: 0 / 0 / 0 rows differ.
--
-- SECURITY DEFINER (writes across company tables, like 0254); EXECUTE revoked
-- from everyone — only the triggers call them. One transaction (apply-sql.ts).
--
-- ROLLBACK:
--   DROP TRIGGER IF EXISTS clients_name_follow ON public.clients;
--   DROP TRIGGER IF EXISTS vendors_name_follow ON public.vendors;
--   DROP FUNCTION IF EXISTS public.party_follow_client_name();
--   DROP FUNCTION IF EXISTS public.party_follow_vendor_name();
--   CREATE OR REPLACE FUNCTION public.set_updated_at() RETURNS trigger
--     LANGUAGE plpgsql AS $$ BEGIN NEW.updated_at = now(); RETURN NEW; END; $$;
--   -- repaired values back:
--   UPDATE public.sales_orders t SET customer_name = b.old_value FROM public._fix0271_backup b
--     WHERE b.table_name = 'sales_orders' AND t.id = b.row_id;      -- same for job_work_orders,
--   -- jw_dc_outward (vendor_name_text); then DROP TABLE public._fix0271_backup;
--   (names already followed by later edits are not reverted — re-type the name.)
-- ============================================================

CREATE OR REPLACE FUNCTION public.set_updated_at() RETURNS trigger
  LANGUAGE plpgsql AS $$
  BEGIN
    -- 0271: a master name following onto its documents keeps their updated_at.
    IF current_setting('innovic.party_name_follow', true) = 'on' THEN
      RETURN NEW;
    END IF;
    NEW.updated_at = now();
    RETURN NEW;
  END;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.party_follow_client_name()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_prev text;
BEGIN
  IF NEW.name IS NOT DISTINCT FROM OLD.name THEN
    RETURN NULL;
  END IF;
  v_prev := current_setting('innovic.party_name_follow', true);
  PERFORM set_config('innovic.party_name_follow', 'on', true);
  UPDATE public.sales_orders SET customer_name = NEW.name
    WHERE company_id = NEW.company_id AND client_id = NEW.id
      AND customer_name IS DISTINCT FROM NEW.name;
  UPDATE public.job_work_orders SET customer_name = NEW.name
    WHERE company_id = NEW.company_id AND client_id = NEW.id
      AND customer_name IS DISTINCT FROM NEW.name;
  UPDATE public.design_projects SET client_text = NEW.name
    WHERE company_id = NEW.company_id AND client_id = NEW.id
      AND client_text = OLD.name;
  PERFORM set_config('innovic.party_name_follow', COALESCE(v_prev, ''), true);
  RETURN NULL;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.party_follow_client_name() FROM PUBLIC;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.party_follow_vendor_name()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_prev text;
BEGIN
  IF NEW.name IS NOT DISTINCT FROM OLD.name THEN
    RETURN NULL;
  END IF;
  v_prev := current_setting('innovic.party_name_follow', true);
  PERFORM set_config('innovic.party_name_follow', 'on', true);
  UPDATE public.jw_dc_outward SET vendor_name_text = NEW.name
    WHERE company_id = NEW.company_id AND vendor_id = NEW.id
      AND vendor_name_text IS DISTINCT FROM NEW.name;
  PERFORM set_config('innovic.party_name_follow', COALESCE(v_prev, ''), true);
  RETURN NULL;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.party_follow_vendor_name() FROM PUBLIC;
--> statement-breakpoint
DROP TRIGGER IF EXISTS clients_name_follow ON public.clients;
--> statement-breakpoint
CREATE TRIGGER clients_name_follow
  AFTER UPDATE OF name ON public.clients
  FOR EACH ROW WHEN (NEW.name IS DISTINCT FROM OLD.name)
  EXECUTE FUNCTION public.party_follow_client_name();
--> statement-breakpoint
DROP TRIGGER IF EXISTS vendors_name_follow ON public.vendors;
--> statement-breakpoint
CREATE TRIGGER vendors_name_follow
  AFTER UPDATE OF name ON public.vendors
  FOR EACH ROW WHEN (NEW.name IS DISTINCT FROM OLD.name)
  EXECUTE FUNCTION public.party_follow_vendor_name();
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS public._fix0271_backup (
  table_name text NOT NULL,
  row_id uuid NOT NULL,
  old_value text,
  new_value text,
  fixed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (table_name, row_id)
);
--> statement-breakpoint
-- RLS on, no policies: PostgREST (anon / authenticated) cannot read or write it (as 0185).
ALTER TABLE public._fix0271_backup ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
COMMENT ON TABLE public._fix0271_backup IS
  'Before-copy of the SO / JWSO customer_name and JW DC vendor_name_text values migration 0271 set to the master name. Safe to drop once checked.';
--> statement-breakpoint
DO $$
DECLARE
  n_so int; n_jw int; n_dc int;
BEGIN
  PERFORM set_config('innovic.party_name_follow', 'on', true);

  INSERT INTO public._fix0271_backup (table_name, row_id, old_value, new_value)
  SELECT 'sales_orders', s.id, s.customer_name, c.name
  FROM public.sales_orders s
  JOIN public.clients c ON c.id = s.client_id AND c.company_id = s.company_id
  WHERE s.customer_name IS DISTINCT FROM c.name
  ON CONFLICT DO NOTHING;
  UPDATE public.sales_orders s SET customer_name = c.name
  FROM public.clients c
  WHERE c.id = s.client_id AND c.company_id = s.company_id
    AND s.customer_name IS DISTINCT FROM c.name;
  GET DIAGNOSTICS n_so = ROW_COUNT;

  INSERT INTO public._fix0271_backup (table_name, row_id, old_value, new_value)
  SELECT 'job_work_orders', s.id, s.customer_name, c.name
  FROM public.job_work_orders s
  JOIN public.clients c ON c.id = s.client_id AND c.company_id = s.company_id
  WHERE s.customer_name IS DISTINCT FROM c.name
  ON CONFLICT DO NOTHING;
  UPDATE public.job_work_orders s SET customer_name = c.name
  FROM public.clients c
  WHERE c.id = s.client_id AND c.company_id = s.company_id
    AND s.customer_name IS DISTINCT FROM c.name;
  GET DIAGNOSTICS n_jw = ROW_COUNT;

  INSERT INTO public._fix0271_backup (table_name, row_id, old_value, new_value)
  SELECT 'jw_dc_outward', d.id, d.vendor_name_text, v.name
  FROM public.jw_dc_outward d
  JOIN public.vendors v ON v.id = d.vendor_id AND v.company_id = d.company_id
  WHERE d.vendor_name_text IS DISTINCT FROM v.name
  ON CONFLICT DO NOTHING;
  UPDATE public.jw_dc_outward d SET vendor_name_text = v.name
  FROM public.vendors v
  WHERE v.id = d.vendor_id AND v.company_id = d.company_id
    AND d.vendor_name_text IS DISTINCT FROM v.name;
  GET DIAGNOSTICS n_dc = ROW_COUNT;

  PERFORM set_config('innovic.party_name_follow', '', true);
  RAISE NOTICE '0271 repair: % Sales Order, % Job Work Order, % JW DC Outward names set to the master name', n_so, n_jw, n_dc;
END $$;
