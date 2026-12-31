---
features: plan, production-order, other-screens
adr: ADR-373
what: Many Plans of one SO or JWSO can be cancelled in one save from the Planning page, and no PRO can be made from a Plan whose cancel is waiting for approval.
---

- plan add: Cancel Plans on the Planning page of an order cancels the ticked Plans with one reason, at most 200 in one save. It needs both the Edit and the Approve right. All are cancelled or none, and every refused Plan is named with its reason.
- plan add: Each Plan cancelled together with others still has its own cancel request and its own Activity Log entry.
- plan add: Cancelling a Plan on a line closed short does not put its qty back to To Plan.
- production-order add: No PRO can be made from a Plan while the cancel of that Plan waits for approval.
- other-screens add: Plans cancelled together show as one message on Home, with the number of Plans.
