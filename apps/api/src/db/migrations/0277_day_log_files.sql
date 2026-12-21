-- ADR-341 (owner 2026-12-21) — Day Log: files on an entry's Working On.
--
--   daily_report_line_files — one row per file attached to an entry. Written by
--     the API only, in the entry's own save (new rows / Working On edit), under
--     the day header's FOR UPDATE lock. A removed file is hidden (deleted_at),
--     never erased, and its stored object is kept.
--   day-log-files — its own PRIVATE bucket, 50 MB a file (the same number as
--     ATTACHMENT_MAX_BYTES in packages/shared/src/schemas/attachment.ts).
--
-- PRIVACY: a Day Log is seen by its owner and the few people allowed to see that
-- person, so "same company" is not enough here. RLS is ON with a deny-all SELECT
-- policy for client roles, the table is not published to Realtime (CLAUDE.md
-- §22.3), and the bucket has NO storage.objects policy: browsers get no direct
-- access. The API hands out one-time upload tickets and short-lived links.
--
-- storage_path is unique outright (removed rows count too): an uploaded file
-- belongs to one entry only, for ever.
--
-- Idempotent. Rollback (loses which files belong to which entry; the stored
-- objects stay): DROP TABLE public.daily_report_line_files;
-- then, once the bucket is empty, delete bucket 'day-log-files' in Storage.
-- Apply to BOTH test and production (release script).

CREATE TABLE IF NOT EXISTS "daily_report_line_files" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "company_id" uuid NOT NULL REFERENCES "companies"("id"),
  "line_id" uuid NOT NULL REFERENCES "daily_report_lines"("id"),
  "storage_path" text NOT NULL,
  "file_name" text NOT NULL,
  "file_size" integer NOT NULL,
  "file_type" text,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "created_by" uuid NOT NULL REFERENCES "users"("id"),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  "updated_by" uuid NOT NULL REFERENCES "users"("id"),
  "deleted_at" timestamptz,
  "deleted_by" uuid REFERENCES "users"("id")
);
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "daily_report_line_files" ADD CONSTRAINT "dl_files_size_chk"
    CHECK ("file_size" > 0);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "dl_files_storage_path_uq"
  ON "daily_report_line_files" ("storage_path");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "dl_files_company_line_idx"
  ON "daily_report_line_files" ("company_id", "line_id");
--> statement-breakpoint
ALTER TABLE "daily_report_line_files" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$ BEGIN
  CREATE POLICY "dl_files_no_client_read" ON "daily_report_line_files"
    FOR SELECT TO authenticated
    USING (false);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES ('day-log-files', 'day-log-files', false, 52428800)
ON CONFLICT (id) DO UPDATE
  SET public = EXCLUDED.public, file_size_limit = EXCLUDED.file_size_limit;
