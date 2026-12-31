---
id: ADR-094
topic: 'Planning'
subject: 'Full Outsource material always purchased'
rev: R1
status: Replaced
decided: 03-08-2026
replaces: ADR-091
partly_replaces:
replaced_by: ADR-095
partly_replaced_by:
checked: '29-12-2026, live version 28f13d72: apps/api/src/modules/plans/service.ts:2820-2832; no FO_MATERIAL_SRC in packages/shared'
---

> **Replaced.** The text below is old. Do not follow it. The material PR was dropped the same day; only the Job Work PR is raised.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-094: "From Stock" removed — full-outsource material is always purchased

**Date:** 2026-08-03
**Status:** Accepted (supersedes the choice introduced in ADR-091)

### Context

The Material Source picker on a full-outsource plan offered "From Stock" and
"Purchase New". ADR-091 fixed the backend so only "Purchase New" raised a
material PR — correct as far as it went, but it left "From Stock" meaning
nothing coherent: it raised no material PR AND issued nothing from the store
ledger, so selecting it sent the vendor no material at all.

The user's rule (2026-08-03): **a full-outsource plan is created at the initial
stage, before any stock exists** — "so there is no question to send material from
stock". With no BOM the raw and finished part share one item code, and the store
holds nothing for that code at plan time. "From Stock" therefore described a
situation that cannot occur.

Live data agreed: all 8 full_outsource plans carried 'From Stock', and not one of
them ever produced a store issue — because there was never anything to issue.

### Decision

Remove the option. Material source is fixed at `FO_MATERIAL_SRC = 'Purchase New'`,
exported from `packages/shared/src/schemas/plan.ts` so both UIs and any future
caller share one literal.

- `plans/components/plan-form.tsx` and `so-planning/components/edit-plan-modal.tsx`:
  the `<select>` becomes a read-only display of the constant with a caption
  ("Material PR is raised on execute"). The field is kept visible rather than
  deleted so the planner can still see what will happen on execute.
- Both payload builders send `FO_MATERIAL_SRC` for `full_outsource` and `null`
  otherwise, so a legacy row is normalised off 'From Stock' when re-saved.
- `plans/service.ts` keeps its `matSrc === 'purchase new'` test rather than
  raising unconditionally. This is deliberate: an un-executed legacy plan still
  holding 'From Stock' keeps its original no-PR behaviour instead of silently
  buying material the planner never asked for. New plans can only be 'Purchase New',
  so the guard is a legacy shim, not a live branch.

### Alternatives Considered

- Leave a one-option `<select>` — rejected: a dropdown with a single choice reads
  as broken and invites re-adding the retired value.
- Delete `fo_material_src` from the schema — rejected: 8 prod rows carry it and the
  plan detail screen displays it; dropping the column loses history for no gain.
- Raise the material PR unconditionally on execute — rejected for now, see above:
  it would change behaviour for un-executed legacy 'From Stock' rows.

### Consequences

- Positive: the option that could leave a vendor with no material is gone; every
  new full-outsource plan raises a material PR on execute.
- Positive: one shared constant replaces two hand-typed string literals across
  two modules, so the value can't drift.
- Negative: if a shop ever genuinely does have shelf stock to send a vendor, this
  needs revisiting — that flow would also need a real store issue on the outward
  DC, which does not exist today (ADR-067 made the send stock-neutral).
- Open: whether "the vendor supplies his own material" deserves its own explicit
  option. Not modelled; today it is indistinguishable from 'Purchase New'.
