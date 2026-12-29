---
id: ADR-244
topic: 'Masters'
subject: 'Customer GSTIN compulsory'
rev: R0
status: Latest
decided: 21-10-2026
replaces:
partly_replaces:
replaced_by:
partly_replaced_by:
checked: '29-12-2026, live version 28f13d72: apps/api/src/lib/master-rules.ts:151; apps/api/src/modules/clients/service.ts:307'
---

> **Latest.** This is still the rule.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-244: Customer GSTIN compulsory

**Date:** 2026-10-21
**Status:** Accepted (owner approved 2026-10-21)

### Decision

A customer's GST Category is required, and its GSTIN is required and must be
valid unless the category is Unregistered or Overseas (and its first two
digits must match the State). These problems REFUSE the save in every Master
Rules Mode (`applyCustomerGstRules` / `customerBlockingIssues`,
apps/api/src/lib/master-rules.ts) — create, edit, Excel import and the
quick-add box on SO / JWSO. Other master-rule notes still follow the setting;
vendors are unchanged. On an EDIT the hard stop applies only when the edit
carries the GST fields (the Customer form always does; an Excel row or an
approved staged edit of phone / address does not) and does not set the
customer Inactive. The issue list is the shared `isCustomerHardIssue`; the
GSTIN-vs-State clash carries `code: 'gstin_state_clash'`, not a text match.

### Consequences

- Existing customers without a GSTIN are untouched until edited; the edit
  then asks for the GSTIN. Their SO / JWSO still save with the ADR-243 warning.
