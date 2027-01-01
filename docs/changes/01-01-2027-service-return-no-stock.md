---
features: goods-receipt-note, incoming-qc, in-process-qc, purchase-order, store-issue, other-screens
owner: 01-01-2027
what: Own pieces coming back from a vendor on a Service PO, or on a Job Work PO without a Job Card, no longer add to store stock, and the Procurement Tracker shows the Drawing Rev only on the item it belongs to
---

- goods-receipt-note add: Pieces coming back on a DC of a Service PO or a Job Work PO without a Job Card do not change store stock, because the DC did not take them out. A JW DC takes them out, so its accepted pieces, and their replacements, go back in. Parts a vendor makes from his own material (a Full Outsource Plan, or an Outsource part of a BOM) are new goods and go in as before.
- purchase-order add: On PO (Store Inventory, Reorder List, Projected Stock) leaves out own pieces sent to a vendor on a Job Work PO without a Job Card, because they are still in stock. Pieces of such a PO sent on a JW DC are counted until they are accepted back.
- store-issue add: The Reorder List never suggests a vendor who only worked on our own pieces as the vendor to buy from.
- incoming-qc change 29: When a GRN line under inspection is not linked to a Job Card, the inspect box says "Stock only - not linked to a JC op. Wrong GRN?". For own pieces back from a vendor that do not change stock, it says "No stock change - our own pieces, back from the vendor." It is only a note and does not stop the save.
- other-screens add: The Procurement Tracker shows the Drawing Rev only when the PR's item is the item on the order line, as on the PR list.
