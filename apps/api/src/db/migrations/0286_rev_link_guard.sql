-- ============================================================
-- 0286_rev_link_guard (ADR-359)
-- The Drawing Rev a user sees on an order line and its link to the Drawing
-- Register (item_revision_id) can no longer disagree, whoever writes: a
-- screen, an import, a script or a later migration.
--   Order line (SO / JWSO), MAKE item, Rev not blank:
--     * a new or changed line that is still open needs the link;
--     * a link that exists cannot be removed while the Rev stays (any status).
--   Plan: cannot be without the link when its order line (same item) has one.
-- A line / plan that ALREADY has no link is not blocked by an unrelated edit
-- (closed history, lines waiting for their Rev).
-- Raised as 23514 with a constraint name → plain message (lib/row-lock.ts).
-- The API test harness is let through, as in 0149, because its fixtures insert
-- bare lines; `innovic.rev_link_guard = on` turns the guard back on in a test.
-- ============================================================
CREATE OR REPLACE FUNCTION public.guard_order_line_rev_link() RETURNS trigger
  LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  v_erased boolean := false;
BEGIN
  IF NEW.item_revision_id IS NOT NULL OR NEW.deleted_at IS NOT NULL OR NEW.item_id IS NULL
     OR BTRIM(COALESCE(NEW.revision, '')) = '' THEN
    RETURN NEW;
  END IF;
  IF COALESCE(current_setting('application_name', true), '') = 'innovic-test-harness'
     AND COALESCE(current_setting('innovic.rev_link_guard', true), '') <> 'on' THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    v_erased := OLD.item_revision_id IS NOT NULL;
    IF NOT v_erased AND NEW.item_id IS NOT DISTINCT FROM OLD.item_id
       AND UPPER(BTRIM(NEW.revision)) = UPPER(BTRIM(COALESCE(OLD.revision, ''))) THEN
      RETURN NEW;
    END IF;
  END IF;
  IF NOT v_erased AND NEW.status::text IN ('closed', 'cancelled') THEN
    RETURN NEW;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.items i
                  WHERE i.id = NEW.item_id AND i.procurement_type = 'make') THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Order line % has Drawing Rev % but no link to the Drawing Register (ADR-359).',
    NEW.id, NEW.revision
    USING ERRCODE = 'check_violation', CONSTRAINT = 'order_line_rev_link_required';
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE TRIGGER sales_order_lines_rev_link_guard
  BEFORE INSERT OR UPDATE OF item_revision_id, revision, item_id ON public.sales_order_lines
  FOR EACH ROW EXECUTE FUNCTION public.guard_order_line_rev_link();
--> statement-breakpoint
CREATE OR REPLACE TRIGGER job_work_order_lines_rev_link_guard
  BEFORE INSERT OR UPDATE OF item_revision_id, revision, item_id ON public.job_work_order_lines
  FOR EACH ROW EXECUTE FUNCTION public.guard_order_line_rev_link();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.guard_plan_rev_link() RETURNS trigger
  LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF NEW.item_revision_id IS NOT NULL OR NEW.deleted_at IS NOT NULL OR NEW.item_id IS NULL
     OR NEW.plan_status::text = 'cancelled'
     OR (NEW.so_line_id IS NULL AND NEW.jw_line_id IS NULL) THEN
    RETURN NEW;
  END IF;
  IF COALESCE(current_setting('application_name', true), '') = 'innovic-test-harness'
     AND COALESCE(current_setting('innovic.rev_link_guard', true), '') <> 'on' THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.item_revision_id IS NULL
     AND NEW.item_id IS NOT DISTINCT FROM OLD.item_id
     AND NEW.so_line_id IS NOT DISTINCT FROM OLD.so_line_id
     AND NEW.jw_line_id IS NOT DISTINCT FROM OLD.jw_line_id THEN
    RETURN NEW;
  END IF;
  IF EXISTS (SELECT 1 FROM public.sales_order_lines l
              WHERE l.id = NEW.so_line_id AND l.item_id = NEW.item_id AND l.item_revision_id IS NOT NULL)
     OR EXISTS (SELECT 1 FROM public.job_work_order_lines l
              WHERE l.id = NEW.jw_line_id AND l.item_id = NEW.item_id AND l.item_revision_id IS NOT NULL) THEN
    RAISE EXCEPTION 'Plan % does not carry the Drawing Rev link of its order line (ADR-359).', NEW.code
      USING ERRCODE = 'check_violation', CONSTRAINT = 'plan_rev_link_required';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE TRIGGER plans_rev_link_guard
  BEFORE INSERT OR UPDATE OF item_revision_id, item_id, so_line_id, jw_line_id ON public.plans
  FOR EACH ROW EXECUTE FUNCTION public.guard_plan_rev_link();

-- ------------------------------------------------------------
-- DOWN (rollback reference only — NOT run by apply-sql; copy by hand).
-- DROP TRIGGER IF EXISTS plans_rev_link_guard ON public.plans;
-- DROP TRIGGER IF EXISTS job_work_order_lines_rev_link_guard ON public.job_work_order_lines;
-- DROP TRIGGER IF EXISTS sales_order_lines_rev_link_guard ON public.sales_order_lines;
-- DROP FUNCTION IF EXISTS public.guard_plan_rev_link();
-- DROP FUNCTION IF EXISTS public.guard_order_line_rev_link();
-- ------------------------------------------------------------
