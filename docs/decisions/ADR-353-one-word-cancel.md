---
id: ADR-353
topic: 'Cancel and delete'
subject: 'One word: Cancel'
rev: R6
status: Partly replaced
decided: 24-12-2026
replaces:
partly_replaces: ADR-235, ADR-324
replaced_by:
partly_replaced_by: ADR-370
checked: '29-12-2026, live version 28f13d72: apps/web/src/modules/op-log/routes/list.tsx:326; apps/web/src/modules/nc-register/routes/detail.tsx:385; apps/web/src/modules/party-grn/components/party-grn-line-table.tsx:200'
---

> **Partly replaced.** Some of the text below is old. Changed by ADR-370.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-353: One word "Cancel" for taking things back; Cancel decision on job card NCs (owner 2026-12-24)

**Date:** 2026-12-24
**Status:** Accepted

### Context

NC-00022 (IN-JC-26-00152 Op 20): QC entered 1 accepted + 5 deviated, the NC was cancelled (5 back to QC
Pending), but the entry itself could not be reversed — a cancelled NC still blocked it. The owner also
found the words confusing: Operation Log said Reverse, NC said Undo decision, Party GRN said Reverse QC,
documents said Cancel. And a decided job card NC could not be taken back at all.

### Decision

Standard ERP practice: one word, newest first, each step on its own page, the system names what must be
cancelled first.

1. **Cancel entry** (Operation Log, was Reverse). A cancelled NC no longer blocks it; the cancelling row
   takes back only the deviated pieces the NC cancel has not already put back (NCX- rows). Still immediate
   for Edit + Approve on the entry's page, as before.
2. **Cancel decision** (NC page, was Undo decision), now for job card NCs too: Scrap, Use As Is (LOG-NC-
   row cancelled; refused on the last op or when the next op used the pieces), Rework / Repair (child card
   cancelled while untouched). Return to vendor, Make fresh and NCs on rework cards: not yet.
3. **Cancel QC** (Party GRN line, was Reverse QC).

Chain for a wrong QC with an NC: Cancel decision → Cancel NC → Cancel entry.

### Consequences

- Data names stay (REV- log numbers, reversal_of_id, docType nc_disposition).
- docs/NAMING.md rows updated to the new words.
