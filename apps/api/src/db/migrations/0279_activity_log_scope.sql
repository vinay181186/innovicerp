-- 0279 — whose entries a person sees on the Activity Log page (ADR-345).
--
--   user_access.activity_log_all   — TRUE = every user's entries.
--   user_access.activity_log_users — otherwise the chosen users; the person's
--                                    own entries are always shown as well.
-- Day one: FALSE / empty, so everyone but Super Admin and Auditor sees only
-- their own entries until a choice is saved in Access Control.
--
-- The read policy on activity_log let any logged-in user read the whole
-- company's log straight from the database, past this choice. The web reads the
-- log only through the API, which connects with BYPASSRLS, so nothing else
-- needs it. The insert policy stays.
-- Idempotent: a second run changes nothing. No column, table or row is dropped.

ALTER TABLE public.user_access ADD COLUMN IF NOT EXISTS activity_log_all boolean NOT NULL DEFAULT false;
--> statement-breakpoint
ALTER TABLE public.user_access ADD COLUMN IF NOT EXISTS activity_log_users uuid[] NOT NULL DEFAULT '{}';
--> statement-breakpoint
DROP POLICY IF EXISTS "activity_log_company_read" ON public.activity_log;
