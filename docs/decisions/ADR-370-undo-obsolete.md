---
id: ADR-370
topic: 'Files and attachments'
subject: 'Undo Obsolete, and no Obsolete Drawing Rev on an order'
rev: R7
status: Latest
decided: 31-12-2026
replaces:
partly_replaces: ADR-323, ADR-317, ADR-353
replaced_by:
partly_replaced_by:
checked: 'Live since 31-12-2026 06:46 PM, version 37be34c9'
---

> **Latest.** This is still the rule.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-370: Undo Obsolete, and no Obsolete Drawing Rev on an order (owner 2026-12-31)

**Date:** 2026-12-31

### Context

SO-571 line 6 was typed with Drawing Rev 1 of the JOINT, four days after Rev 1 was marked Obsolete. The order saved without a word, and only Create Plan refused it.
Three JWSO lines had their Rev marked Obsolete while the order was still open.
An Obsolete Rev could never be used again, even when it was marked by mistake.

### Decision

- **Undo Obsolete** in the Drawing Register and on the drawing page: Approve right, reason of at least 5 characters. The Rev goes back to **Unverified**, never straight to Verified. If the item has another Verified Rev, the box says so and still allows it.
- The word stays "Undo Obsolete", like "Undo verify" on the same screen (owner). It is an exception to "taking something back is always called Cancel".
- A new or changed SO, JWSO or BOM line with an Obsolete Rev is refused on Save. A line that is not changed can still be saved with its old Rev.
- **Mark Obsolete** is refused while an open order line or a BOM line whose Rev can still be changed uses it; the lines are named. If work has already started on the line, it is listed and a tick is needed (owner).
- One message everywhere: "ABC/1 is Obsolete. Latest Verified is ABC/2."
- New Plan, PRO and Job Card show it in red when the form opens.
- Home › Design has a check "Open lines on an Obsolete drawing". It is not added to the menu badge.

### Alternatives considered

- Refuse Mark Obsolete while any order is open: a line in production would stop it until dispatch.
- A note on the SO / JWSO line while typing: the owner removed drawing notes from those lines on 30-11-2026.

### Consequences

- No migration. Running Job Cards, dispatch, stock and Engineering Change are not changed.
