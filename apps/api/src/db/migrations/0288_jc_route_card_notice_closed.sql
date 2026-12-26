-- ADR-364 — a Job Card editor can close the "Differs from Route Card" line, for
-- everyone, without changing the Route Card.
--
--   route_card_notice_closed_at  when the line was closed; NULL = not closed
--   route_card_notice_closed_by  who closed it
--
-- Its own stamp, not route_card_not_sent: that flag also stops a job-only Outsource
-- switch from reaching the Route Card, so closing the line must leave it as it is.
-- A new routing outcome on the Job Card clears both (route-card-outcome.ts).
--
-- Both nullable, no backfill: every line shown today stays shown until closed.
-- No trigger, index or RLS change; job_cards' own policies cover the new columns.
-- Safe to re-run.
--
-- ROLLBACK (only after the code reading them is gone):
--   ALTER TABLE public.job_cards
--     DROP COLUMN route_card_notice_closed_at, DROP COLUMN route_card_notice_closed_by;

ALTER TABLE public.job_cards
  ADD COLUMN IF NOT EXISTS route_card_notice_closed_at timestamptz,
  ADD COLUMN IF NOT EXISTS route_card_notice_closed_by uuid REFERENCES public.users(id);
