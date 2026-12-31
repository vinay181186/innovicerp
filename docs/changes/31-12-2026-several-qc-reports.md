---
features: in-process-qc, other-screens, job-card, sales-order
adr: ADR-371
what: One QC entry can hold several reports, for example one for each piece
---

- in-process-qc add: One QC or TPI entry can hold several reports, up to 50 in one save. More can be added later from the QC Dossier. Where a report is compulsory, one is enough.
- in-process-qc add: Replacing a report changes only that report. The other reports of the entry stay current.
- other-screens add: The Dossier in QC Documents shows every current report of a QC entry. Only a file that was replaced is marked earlier. Add report adds one more, Replace changes one.
- other-screens add: In QC Documents, if two people replace the same report, the second is refused and must refresh.
- other-screens add: In QC Documents, reports of a cancelled QC entry are not shown or counted in the Dossier.
- job-card change 25: A Job Card can be cancelled only while nothing was done on it: no live entry, running operation, PR / PO / DC, NC, rework card, material or tool issue, QC report, or stock from it. Each one is named and must be cancelled first. A report of a cancelled QC entry does not count.
- sales-order add: SO Documents shows every current QC report of the order, also the ones attached at Submit QC. Reports of a cancelled QC entry are left out.
- other-screens add: The File Register in QC Documents lists uploads made in QC Documents only. Reports attached at Submit QC are in the Dossier.
