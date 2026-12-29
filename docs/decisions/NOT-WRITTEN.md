## Numbers with no decision file

These numbers are used in the code or in other decisions, but the decision itself was never written. What the code does under each number is in the rules of today.

| ADR | What the code uses it for                                                    |
| --- | ---------------------------------------------------------------------------- |
| 080 | Receiving a DC makes its GRN                                                 |
| 081 | One operation done partly in-house and partly by a vendor                    |
| 195 | Customer material can never go on a PO; an item code never changes           |
| 201 | Sort and filter on every table, done by the server                           |
| 203 | Customer material and JWSO rules, `-RM` items, Party GRN through Incoming QC |
| 228 | Login token follows the user record                                          |
| 332 | Customer raw material on the Job Card and Item Issue                         |
| 346 | Cancel NC, and an NC raised by hand                                          |

Never used at all: 013, 014, 020, 021, 210, 242, 328.

## Changed in the live code with no decision written

The older decision is marked, and the live code was followed. Write a decision for one of these when it is next changed.

| Decision | What is different today                                                                                                                                                                        |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ADR-012  | A Draft status was added for the SO, and With Material can no longer be chosen for a new SO.                                                                                                   |
| ADR-028  | The missing modules were built, except CRM leads and reminders, but the old HTML is no longer the pattern: later owner decisions changed the menu, production flow, rights and delete rules.   |
| ADR-033  | The delete permission it gave to company users was removed; read and upload rules are the same.                                                                                                |
| ADR-034  | The right is now a tick, not admin only; the Header Note block was removed, and eight kinds of document are covered instead of three.                                                          |
| ADR-036  | Permanent delete was removed from Trash, managers can no longer change OSP Processes, and the PR approval switch is no longer used.                                                            |
| ADR-037  | The separate Service PO screens are gone (Service is now only a PO type), Outsource Jobs is a view inside Purchase Requests, and one PO is for one vendor and one SO.                          |
| ADR-043  | Daily Task Reports are closed and the Day Log is used; the Task Board is now Inbox / Outbox / My To-Do; and anyone with a writing right can give a task, not only managers.                    |
| ADR-048  | List sorting is now the shared Sort & Filter on every table, and the Assign Task button is left only on GRN and NC.                                                                            |
| ADR-064  | Still true for most forms, but the Item Issue and Tool Issue forms no longer show the number before saving.                                                                                    |
| ADR-086  | The type is now filled from the PR but the buyer can change it, and Service is a third choice.                                                                                                 |
| ADR-087  | Its approval step was dropped by ADR-088, and the separate Service PO screens were later removed; a service is now bought on a normal PO of type Service.                                      |
| ADR-088  | The separate Service PO document has no screens or server routes any more; Service is a PO type.                                                                                               |
| ADR-119  | The separate Service PO page is gone; a service order is now an ordinary PO of type Service.                                                                                                   |
| ADR-138  | One PO can now cover several PRs, one PR can be ordered in parts on several POs, and an NC is also accepted; the form asks for the vendor first, not the PR first.                             |
| ADR-139  | The removed POST /purchase-orders route is open again; the check is now on the lines, and an NC also counts.                                                                                   |
| ADR-142  | Drawing files now need a per-person tick to download and use a link made by the server; no decision was found for this (live code, migration 0121).                                            |
| ADR-148  | The NC button opens the NC Register, not a filled new NC form; in the operations table the first step is a button and the others are in the row menu.                                          |
| ADR-151  | The group is no longer small text inside the machine cell; it has its own Group column, with a QC or OSP badge for those operations                                                            |
| ADR-153  | The magic-link login was removed; the login page now has only password login and a reset link                                                                                                  |
| ADR-154  | Stop now asks for date, time, shift and operator instead of copying them from the start, and an entry with only deviated pieces is accepted and raises an NC.                                  |
| ADR-160  | Later documents keep their own Rev instead of always following the order line, and most Excel exports now write CODE/REV in the Item Code cell (user rule of 23-09-2026, no decision written). |
| ADR-163  | A return DC is found from the JW PO / DC choice too, and one return DC can carry several NCs of one SO (owner 01-11-2026, no decision found).                                                  |
| ADR-174  | The date on the PRO is called PRO Target Date again (owner label of 30-09-2026 noted in the code, no decision written).                                                                        |
| ADR-185  | BOM part plans no longer add into the line's Plan Qty; an equipment line counts complete sets. Empty Trash was removed.                                                                        |
| ADR-187  | The PO Tax Type is no longer picked by hand, the JW Invoice has no fixed SGST + CGST default, and a blank unit is no longer printed as NOS on invoices and JW DC.                              |
| ADR-189  | Purchase Requests no longer need approval, a PO has one GST %, and PO Pending is now counted from accepted qty, not received qty.                                                              |
| ADR-193  | Item Issue is taken back by a Cancel Request instead of a direct Reverse, plan screens only show the raw material, and a sixth Item Type, Party Supplied Material, was added.                  |
| ADR-194  | QC is now a separate step that can be done in parts, cancels go through a request, short close needs Advance + Approve, and JW Invoice uses the Invoice right.                                 |
| ADR-200  | The Sort & Filter button before the search box was removed; each column name now opens its own menu.                                                                                           |
| ADR-211  | A return DC can now carry several NCs, and the store JW DC has the same guard.                                                                                                                 |
| ADR-216  | Point 3 is gone: Plan Qty no longer adds up child parts as if they were machines. The parts table was moved to the standard table.                                                             |
| ADR-239  | Print became Preview and Download PDF, JWSO totals now come from the server with the GST split, and users without price rights get no Rate and Amount columns instead of a dash.               |
| ADR-243  | Round-off now also applies to the Tax Invoice and JW Invoice, and the split is fixed once an invoice exists (owner 03-12-2026.                                                                 |
| ADR-272  | A person can now mark Personal Leave, and a reply on a blank date raises one task per sender instead of one per date (274).                                                                    |
