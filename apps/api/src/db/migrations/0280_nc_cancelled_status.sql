-- ============================================================
-- 0280_nc_cancelled_status
-- ADR-346 — an NC with no decision yet can be Cancelled through the standard
-- Cancel Request + Approve (cancel-requests docType 'nc'). This file only adds
-- the 'cancelled' value to the nc_status enum (packages/shared NC_STATUSES).
--
-- ALTER TYPE ... ADD VALUE must be its own auto-committed statement; apply-sql
-- runs an enum-adding file statement by statement. Nothing here uses the new
-- value — 0281 does, in its own file. Idempotent. Apply to BOTH databases
-- (release script). Rollback: none needed — enum values cannot be removed;
-- 'cancelled' simply stays unused.
-- ============================================================

ALTER TYPE nc_status ADD VALUE IF NOT EXISTS 'cancelled';
