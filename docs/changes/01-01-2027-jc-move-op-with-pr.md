---
features: job-card
adr: ADR-374
what: On Job Card Edit an operation can be moved above or below one that has a PR or PO, until a DC is made
---

- job-card change 11: An OSP operation with any live PR or PO cannot be removed or retyped. It can be moved, and other operations can be moved past it, until a DC is made; its PR and PO stay with it.
- job-card change 12: An operation on a DC keeps its place and number. Cancelling the DC frees it.
