-- 0272_qc_docs_drop_delete_policy
--
-- C1 (owner approved 2026-12-03, VPS kit PENDING list §C; AS9100D 7.5.3.2
-- "protected from loss of integrity").
--
-- 0041 let ANY logged-in user of the company permanently delete any file in the
-- private `qc-docs` bucket (QC reports, drawings, item pictures) by calling the
-- file store directly — outside the ERP screens, with no rights check and no
-- Activity Log line. No ERP code uses it: the app never deletes a stored file
-- (a QC report "delete" is the L6 soft delete that keeps the file). Removing the
-- policy means a browser login can no longer delete files at all. The server's
-- admin key (service role) bypasses RLS and is not affected.
--
-- Read and upload policies (qc_docs_company_read / _insert) are unchanged.
-- Rollback: re-create the policy exactly as in 0041.

DROP POLICY IF EXISTS "qc_docs_company_delete" ON storage.objects;
