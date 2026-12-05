// JWSO Line / Qty Status (ADR-333) — the module's named numbers.

/** Rows per INSERT in the snapshot upsert (~25 parameters per row; a statement
 *  carries at most 65,535). */
export const JWSO_LINE_SNAPSHOT_CHUNK = 500;

/** How document numbers are joined in one cell ("PL-1, PL-2"). */
export const DOC_NO_JOINER = ', ';

/** Excel download name: "JWSO Line-Qty Status 2026-12-05.xlsx". */
export const JWSO_LINE_STATUS_FILE_PREFIX = 'JWSO Line-Qty Status';

/** Activity Log title of the export (ADR-310). */
export const JWSO_LINE_STATUS_TITLE = 'JWSO Line / Qty Status';

/** JC ids per call of the shared OSP-accepted / open-rework helpers (they take
 *  id lists), so one statement never carries more than this many parameters. */
export const JC_ID_CHUNK = 500;
