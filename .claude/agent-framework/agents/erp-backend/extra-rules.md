# erp-backend — database rules not yet in CLAUDE.md

These rules exist only here today. Owner decision pending: move each into CLAUDE.md
(then delete it here) so every agent gets it from one place.

## schema.ts and limits
- `apps/api/src/db/schema.ts` is read by services all over the app: add columns, never rename or drop one.
- Never widen a limit or cap on your own — that is a contract change. Report it instead.

## Every migration you write
- A new table ships with RLS in the same file: enable row level security and add policies copied from a comparable neighbouring table (grep the newest migrations that create a table). Never a table without them.
- Before you drop or retype a column, run `select count(*) from public.<table> where <column> is not null;` on TEST. 0 rows → go ahead. More than 0 → STOP, report the count and ask. The same for anything that rewrites or deletes rows.
- Apply the migration on TEST while you write the code that needs it. Code that reaches a database without its column takes the whole module down, even paths that never name the new field (a bare drizzle `.select()` asks for every column in schema.ts).
- You ran it on TEST, so you verify it yourself: a read-back query, and both the statements and the result go in your report. The same file runs on PROD at release.

## A table that should be live (§22)
- Propose it in your report; write the publication migration (§22.3 b) only if the brief asks. The newest one today is `0230_day_log_team_mates.sql` (grep `supabase_realtime` in the migrations folder).
- Name the owners of `LIVE_TABLES` (packages/shared) and `LIVE_TABLE_KEYS` (web) — never edit them.
