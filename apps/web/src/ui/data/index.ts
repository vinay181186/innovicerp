// Barrel for ui/data — the data-display primitives.
//
// APPEND ONLY. More than one group writes into this folder; re-read this file
// immediately before editing it and add your line rather than replacing the
// list. `export *` is used deliberately so a component can add or rename its
// own exports without anyone having to touch this file.

export * from './DataTable';
export * from './data-table-foot';
export * from './FitSelection';
export { ROW_TINT } from './data-table-cells';
export * from './use-client-sort';
export * from './dynamic-columns';
export * from './EmptyState';
export * from './ItemBadge';
export * from './MachineCard';
export * from './Panel';
export * from './ProgressBar';
export * from './QtyStrip';
export * from './RelatedDocs';
export * from './Skeleton';
export * from './SortHeader';
export * from './StatStrip';
export * from './Timeline';
// ⋯ row-action menu (owner-approved spec 2026-10-01).
export * from './RowMenu';
export * from './HoverCard';
// Shared ⋯ link renderer that splits `to?query` into path + search.
export * from './row-menu-link';
// Locked lead columns: SO No. · POL · Item Code · Item Name.
export * from './lead-columns';
// ADR-310 — the shared list Export (button + hook + spec type).
export * from './list-export';
// ADR-336 — what a table shows, for the Print / Export buttons outside it.
export * from './table-view';
