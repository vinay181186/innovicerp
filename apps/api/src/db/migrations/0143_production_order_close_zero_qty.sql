-- ============================================================
-- 0143_production_order_close_zero_qty  (ADR-182)
--
-- A Production Order close that credits NOTHING must still leave a line in the
-- close ledger.
--
-- Migration 0140 gave production_order_closes a `qty integer NOT NULL
-- CHECK (qty > 0)` and, two lines below it, documented store_txn_id as
-- "null on a 0-credit short close" — a row the CHECK made impossible. The
-- service worked around the contradiction by wrapping the whole ledger insert
-- in `if (creditNow > 0)`, so a finish-short that credits 0 wrote no row at
-- all. The order flipped to 'closed', the whole qty was recorded as lost, and
-- reverse-close — which takes the id of a ledger row — had nothing to point
-- at. There was no way back short of editing the table by hand.
--
-- That close is a legitimate action: an order where every piece was scrapped
-- and the NCs say so is finished at zero. It must be recorded, and it must be
-- reversible like any other.
--
-- Widening a CHECK only: every existing row satisfies qty >= 0 already, no row
-- is written or moved, and no stock figure changes. Idempotent.
--
-- Paired code change (same commit): closeProductionOrder writes the ledger row
-- unconditionally (store_txn_id null at 0), and reverseProductionOrderClose
-- skips the store_transactions leg when the close it reverses credited 0 —
-- store_transactions keeps its own CHECK (qty > 0) and would reject it.
-- ============================================================

-- The 0140 constraint is an inline column CHECK, so Postgres named it
-- production_order_closes_qty_check. Drop by definition rather than by name:
-- if the name ever differed, a DROP ... IF EXISTS by name would silently
-- no-op and leave qty > 0 in force beside the new constraint.
DO $$
DECLARE
  c text;
BEGIN
  FOR c IN
    SELECT con.conname
    FROM pg_constraint con
    JOIN pg_class rel ON rel.oid = con.conrelid
    JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
    WHERE nsp.nspname = 'public'
      AND rel.relname = 'production_order_closes'
      AND con.contype = 'c'
      AND pg_get_constraintdef(con.oid) LIKE '%(qty > 0)%'
  LOOP
    EXECUTE format('ALTER TABLE public.production_order_closes DROP CONSTRAINT %I', c);
  END LOOP;
END $$;
--> statement-breakpoint

ALTER TABLE public.production_order_closes
  DROP CONSTRAINT IF EXISTS production_order_closes_qty_nonneg;
--> statement-breakpoint

ALTER TABLE public.production_order_closes
  ADD CONSTRAINT production_order_closes_qty_nonneg CHECK (qty >= 0);
