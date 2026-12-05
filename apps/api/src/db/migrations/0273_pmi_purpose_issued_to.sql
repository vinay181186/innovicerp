-- 0273_pmi_purpose_issued_to
--
-- ADR-332 (owner plan "JW Material Issue" v2, decision D2-2): a Job-Work Job
-- Card's customer -RM is issued from the Store Issue screen (Customer RM mode),
-- which asks Purpose and Issued To like an own-stock Item Issue. The Customer
-- Material Issue row (party_material_issues) had no place for either.
--
--   purpose            what the material is for (free text, optional)
--   issued_to_user_id  the Production person who took it (active login of the
--                      company — checked by the API, same rule as Item Issue)
--   issued_to_text     a typed name when the person has no login
--
-- All three are nullable: issues made from Party GRN › Issue and every row
-- before this file carry none. Add only — nothing renamed, no data rewritten.
-- Rollback: ALTER TABLE public.party_material_issues DROP COLUMN purpose,
--           DROP COLUMN issued_to_user_id, DROP COLUMN issued_to_text;

ALTER TABLE public.party_material_issues
  ADD COLUMN IF NOT EXISTS purpose varchar(255),
  ADD COLUMN IF NOT EXISTS issued_to_user_id uuid REFERENCES public.users(id),
  ADD COLUMN IF NOT EXISTS issued_to_text varchar(255);

-- FK column index (SCHEMA.md index discipline): who took customer material.
CREATE INDEX IF NOT EXISTS party_material_issues_issued_to_user_idx
  ON public.party_material_issues (issued_to_user_id)
  WHERE issued_to_user_id IS NOT NULL;
