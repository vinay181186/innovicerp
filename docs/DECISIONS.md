# Decisions: the rules of today

This file holds **only the latest rules** that are common to the whole ERP. Follow it.

- **Rules of one document** (Job Card, PO, Invoice and so on): `docs/features/`. Read the file of the document you are changing.
- **History, and why a rule was made:** `docs/decisions/`, one file per decision. The list is `docs/decisions/INDEX.md`. Never take a rule from a decision marked Replaced.
- To open one decision: `docs/decisions/ADR-230-*.md`.

**When a rule changes:** add a decision file (status Proposed) and a change note (`docs/changes/README.md`). Do not edit the rule here or its Rev by hand: the release to the main site does both.

A rule with no ADR number was a standing rule of the project with no decision written for it.
Every rule was checked against the main site, version 28f13d72, on 29-12-2026.

## Access rights (Rev R0, 29-12-2026)

- **ACC-1** Access Control ticks alone decide who may save. A person's role never allows or refuses a save, and a test fails the build if a role check comes back. [ADR-232]
- **ACC-2** Levels per department: L1 Viewer, L2 Data Entry, L3 Editor, L4 Approver, L5 Department Admin. L6 Super Admin and L7 Auditor cover the whole account. [ADR-134]
- **ACC-3** Rights are View, Entry, Edit, Approve and Advance. Edit includes Advance. Edit does not include Approve, and Approve does not include Entry or Edit. [ADR-134, ADR-231]
- **ACC-4** Advance moves a saved record to its next step: close, short close, decide an NC, assign a QC call. L2 to L5 have it, L1 does not. [ADR-231]
- **ACC-5** L7 Auditor reads everything and never saves anything. [ADR-134, ADR-232]
- **ACC-6** Only L6 Super Admin can delete. Exceptions: the Delete tick on Item, Customer and Vendor Master, and a user's own saved report. [ADR-232, ADR-335]
- **ACC-7** Users, Access Control, company, backup, approval setup and Trash are for admins only. [ADR-232]
- **ACC-8** A button, menu item or link shows only if the user may open the page it leads to. Every page has one rule in PAGE_ACCESS. The server still checks every save. [ADR-234]
- **ACC-9** A screen offers an action only when it loads the data that action needs. [ADR-234]
- **ACC-10** Order pickers, and the RM Grade, RM Size and Machine Group lists, can be read by every login. Changing a list needs the right on its own page. [ADR-237, ADR-267]
- **ACC-11** Without the price right the server sends no price. Prints and exports drop the money columns. [ADR-310, ADR-354]
- **ACC-12** The History of a document follows the document's own right and shows everyone's entries. [ADR-345]
- **ACC-13** A right switched off works on the next click. In code: read rights only through getMyAccess and toEffectiveAccess, and never keep them between requests. [ADR-229]
- **ACC-14** A switched-off user is refused at once on every page. A failed login never says whether the email or the password was wrong. [ADR-153]

## Approvals (Rev R0, 29-12-2026)

- **APR-1** Every approval appears in the one approvals list and uses the document's own approve and reject action. [ADR-265]
- **APR-2** With Document Edit Approval ON, a change to a document in use waits for approval, one box per change. The document does not change until then. [ADR-202b, ADR-249]
- **APR-3** Only one edit can wait on a document at a time. If the value changed meanwhile, that change is marked superseded and is not applied. [ADR-202b, ADR-249]
- **APR-4** A person who cannot see prices may reject a price change but cannot approve it. [ADR-249]
- **APR-5** A person with the Approve right may approve their own document, a PO included. A PR needs no approval. [ADR-198, ADR-262]
- **APR-6** A decision on a document sends a message to the person who raised it. [ADR-250]

## Cancel and delete (Rev R1, 31-12-2026)

- **CAN-1** Nothing is deleted for good. A deleted record is only marked and hidden, and Trash can only restore it. Known exception: editing a BOM or Route Card replaces its old rows after a copy is kept in the revision history. [ADR-006, ADR-188]
- **CAN-2** Cancel: a person with the Edit right gives a reason and a person with the Approve right approves. It can be the same person. [ADR-235]
- **CAN-3** A PR is the exception: Cancel is one step with a reason and no approval. [ADR-262]
- **CAN-4** A cancel never cancels other live documents. If a later document is live, the cancel is refused and names what to cancel first. The one exception: a PRO takes its own unused Job Card with it. [ADR-235]
- **CAN-5** While a cancel waits for approval, the document cannot be edited or used further. [ADR-235]
- **CAN-6** Taking something back is always called Cancel: Cancel entry, Cancel decision, Cancel QC. The Drawing Register keeps its own words: Undo verify and Undo Obsolete. [ADR-370]
- **CAN-7** A record used on any document cannot be deleted. [ADR-335]
- **CAN-8** In code: a new document type gets its Cancel through the one cancel list, and stock goes back through the document's own stock writer. [ADR-235]

## Document numbers and names (Rev R0, 29-12-2026)

- **NUM-1** The server gives every document number at save. A create screen shows it as a read-only preview and never sends it. [ADR-227]
- **NUM-2** Exceptions: the Item Code may be typed, and an SO number may be typed as digits only. [ADR-227, ADR-306]
- **NUM-3** A number is used once, for ever. A deleted or cancelled document leaves a gap. [ADR-227]
- **NUM-4** In code: take lockDocSeries, read the highest number and insert, all in one transaction. Never build a number in the browser. [ADR-227]
- **NUM-5** Never renumber a series without the owner's approval. The SO number is the one approved exception. [ADR-306]
- **NUM-6** New document codes follow IN-<ABBR>-#####. Older series stay as they are. [ADR-183]
- **NUM-7** PO means Purchase Order. A Production Order is always PRO. [ADR-170]
- **NUM-8** Look a name up in docs/NAMING.md before inventing a label, field, column or code. A new name gets its row there in the same commit.
- **NUM-9** A column header names the fact, such as GRN Date or PO Status. A short form is used only if it is unique in the whole ERP: POL yes, Rev no. [ADR-236]
- **NUM-10** One name carries one fact. Never write one fact in another fact's field: our line is lineNo, the customer's line is clientPoLineNo (POL). [ADR-236]
- **NUM-11** Item Code with a Drawing Rev is written CODE/REV through the one shared helper, for showing only. With no Rev, show only the code. [ADR-159, ADR-160]
- **NUM-12** A Plan, PRO or Job Card shows the Drawing Rev saved on it. A blank Rev is never treated as Rev 0. [ADR-160, ADR-356]
- **NUM-13** Names and codes come from the master first. The text saved on the document is only the fallback. [ADR-063, ADR-271]

## Dates (Rev R0, 29-12-2026)

- **DAT-1** A document is never dated before the document it comes from: PO before PR, GRN before PO, Job Card before SO. The server refuses it. [ADR-320]
- **DAT-2** Dates show as dd-mm-yyyy in India time. The database stores UTC. In code use the helpers in lib/date.ts.
- **DAT-3** Created On is the time the system saved the record, not the typed document date. [ADR-261]

## Figures (Rev R0, 29-12-2026)

- **FIG-1** Every figure has one shared definition. A new screen reads it and never works the figure out again. [ADR-185]
- **FIG-2** A count or sum leaves out cancelled, rejected and deleted documents, and drafts unless the screen says draft. Check the deleted mark on the header, not only on the line. [ADR-320]
- **FIG-3** PR Pending Qty is the exception: it counts Draft POs, so a PR cannot be ordered twice. PO Raised on SO Status counts approved POs only. [ADR-152, ADR-320]
- **FIG-4** A figure never goes above its parent qty. [ADR-320]
- **FIG-5** Never show "x or y" totals. Show the right total or "Not required". [ADR-320]
- **FIG-6** A tick on a status or operation means done. [ADR-320]
- **FIG-7** A new screen shows a real value or no field. Never a field that is always blank. [ADR-320]
- **FIG-8** Before finishing: name the documents counted, the statuses left out, the level and the cap, then check one real document. [ADR-320]
- **FIG-9** Prints and saved totals use the server's figure. Only a report total added from rows already on screen may be added in the browser. [ADR-188]

## Saving safely (Rev R0, 29-12-2026)

- **SAV-1** A limit is checked inside the save: lock the parent row first, then add up, then insert, so two people saving together cannot both pass. [ADR-098, ADR-182]
- **SAV-2** Every counted qty (made, accepted, received, stock) has one function that writes it. Before adding a write, find every existing writer and reuse one. [ADR-193]
- **SAV-3** A status change is one update that also checks the old status. If nothing changed, someone was first: answer 409. [ADR-265]
- **SAV-4** Every save from the web carries a save key, one per open form (useSaveKey). The same key sent again gives the first result, not a second document. [ADR-172]
- **SAV-5** An edit sends only the fields the user changed, with the updated time the screen opened with (expectedUpdatedAt). [ADR-226]
- **SAV-6** If someone else saved first, the screen reads again and saves once more. If both changed the same field, the later value stays and a notice shows the old one. [ADR-226]
- **SAV-7** Access Control, Job Card operations and a Saved Report layout are never merged. The save is refused. [ADR-226]
- **SAV-8** A refresh never overwrites what the user is typing. A failed refresh keeps the data on screen with a note above it. [ADR-226, ADR-313]
- **SAV-9** Never open a second withUserContext inside one. [ADR-057]
- **SAV-10** Every create, edit, approve, cancel and delete writes one activity row in the same save, with old and new values for an edit. Reject, Cancel, Close Short and Delete need a reason. [ADR-197]

## Stock (Rev R0, 29-12-2026)

- **STK-1** All stock moves go through one shared stock function. Item stock is the total of the stock ledger, never changed directly. [ADR-193, ADR-027]
- **STK-2** A ledger row is never edited or deleted. A mistake is put right with an opposite row. [ADR-027]
- **STK-3** All stock bookings are written by one shared file, which locks the item first. [ADR-180]
- **STK-4** Qty is whole for units such as NOS and SET. KGS and MTR can have decimals. [ADR-193]
- **STK-5** Pieces on QC Hold cannot be moved, closed or cancelled. Every code path that moves qty asks the one hold check first. [ADR-340]

## Raw material (Rev R0, 29-12-2026)

- **RAW-1** Raw material grade and size are entered in two places only: the Route Card, and the BOM line for a BOM part. [ADR-218]
- **RAW-2** The way down is one direction: Route Card or BOM line, then Plan, PRO, Job Card and print. Later screens only show it. [ADR-215, ADR-218]
- **RAW-3** A blank grade or size is filled from the BOM line first, then from the approved Route Card of the same item and Drawing Rev. A value already there is never replaced. [ADR-215, ADR-218, ADR-253]
- **RAW-4** A rework or repair Job Card copies raw material from its parent.
- **RAW-5** For any business field, trace the whole chain both ways before changing it: where it is entered, every reader, every print.

## Operations (Rev R0, 29-12-2026)

- **OPS-1** Job Card and operation status are worked out from the entries. Nobody types them. [ADR-011]
- **OPS-2** Pending of an operation is worked out once, in the database view v_jc_op_status. [ADR-111]
- **OPS-3** Stop Operation never counts the same pieces again. [ADR-154]
- **OPS-4** Never show a machine beside a qty without saying whether it is the planned machine or the one that made the pieces. [ADR-126b]
- **OPS-5** Cycle time is entered in minutes per piece. [ADR-186]
- **OPS-6** A QC step is picked from the QC Process Master, never typed. [ADR-133]
- **OPS-7** Rework still owed is worked out from open NCs. Rework and repair cards are never added to the order line's Job Card qty. [ADR-112, ADR-175]

## Orders and money (Rev R0, 29-12-2026)

- **ORD-1** Every SO and JWSO line needs the POL. Later documents show the POL of their order line. In code use polSql or polOf. [ADR-236]
- **ORD-2** The same customer cannot have the same Client PO No. on two SOs, or on two JWSOs. A cancelled or deleted order frees it, a closed one does not. [ADR-245, ADR-259]
- **ORD-3** Customer in our State: CGST + SGST. Another State, SEZ or overseas: IGST. The server decides. [ADR-243]
- **ORD-4** Order total = subtotal + GST, rounded to the nearest rupee with Round-off on its own line, worked out in one place (computeGstTotals). [ADR-243]
- **ORD-5** On the SO, JWSO and PO the rate is Unit Value (Basic) and qty x rate before GST is Total Value (Basic). Invoices keep Rate and Amount. [ADR-302]

## Lists and tables (Rev R1, 01-01-2027)

- **LST-1** Every list uses the shared DataTable with a tableKey: white rows, one line per row, no sideways scroll. Exception: JC Operation Qty Status scrolls sideways, with the pinned columns staying on the left. (owner, 01-01-2027)
- **LST-2** A list header has two rows: title, count and buttons, then the shared search and filter row (ListFilterBar). Reports use the same row. [ADR-192, ADR-365]
- **LST-3** No tiles or count strips on a list. Counts go in the Status filter or the footer. StatStrip is only for dashboards and reports. [ADR-192]
- **LST-4** Click a column name to sort or filter. A list that shows part of its rows filters on the server. [ADR-200]
- **LST-5** Search covers every column the user can see, in any case, and works inside the other filters.
- **LST-6** Text and codes left, quantities centre, money right. Dates, status, UOM, Sr No, POL, Op, Rev and actions centre. A list column does not set its own alignment. [ADR-280]
- **LST-7** A list tied to an order starts with Sr No, its own document number, Created On (time under the date), then the order block. Created By is last. In code use the shared lead columns. [ADR-261, ADR-295]
- **LST-8** Only the document number opens a row: blue and bold, no underline. [ADR-296]
- **LST-9** A document list shows one row per document with a Lines count. [ADR-303]
- **LST-10** Lists open with the newest Created On first. A new exception is named in the guard test with its reason. [ADR-318]
- **LST-11** A list tied to orders has the one shared SO / JWSO dropdown beside the search. [ADR-267]
- **LST-12** Two separate facts never share one column. [ADR-283]
- **LST-13** Only the table scrolls. Build a list page with page-fill and Panel fill. [ADR-202, ADR-304]

## Forms and page layout (Rev R0, 29-12-2026)

- **FRM-1** Build screens from the shared parts in apps/web/src/ui. A completely new kind of part is added there first. A new hand-made table, plain dropdown, typed colour or typed spacing stops the release. [ADR-181, ADR-284]
- **FRM-2** Create, edit and view of a document use ClusterGrid: an identity line on top, then named rows of four cells. [ADR-213]
- **FRM-3** Save is at the bottom of a form, never in the page header. A saved message is a sliding toast. [ADR-269]
- **FRM-4** Every pop-up uses the shared pop-up. It asks before closing only if something was typed. The browser alert box is never used. [ADR-269]
- **FRM-5** A field that fills other fields uses useFieldCascade: change refills every dependent, clear resets all, and what the user typed is never overwritten. An edit form opens with its saved data. [ADR-124]
- **FRM-6** The mouse wheel never changes a number. It is one page-wide guard; no per-field code is needed.
- **FRM-7** A dropdown that cannot load shows the server's reason, not "No matches". Every screen has loading, empty and error states. [ADR-237]
- **FRM-8** Text is 13 px, titles 16 px and controls 28 px high, from the shared size names. [ADR-181]
- **FRM-9** The menu is one band at the top. Menu, breadcrumb and tabs read one list of pages. [ADR-173]
- **FRM-10** Nothing floats over a page and covers its Save bar. [ADR-299]
- **FRM-11** Coming back to an open tab shows the same search, filters and scroll place. A form keeps a draft per person, never saved by itself. [ADR-313]
- **FRM-12** Every document page has the same Related Documents tabs. Each row names its item. [ADR-269, ADR-271]

## Print, PDF and Excel (Rev R0, 29-12-2026)

- **PRT-1** Every document print uses the one shared sheet and opens in the Preview box with Print and Download. In code go through runPrint. [ADR-155, ADR-241]
- **PRT-2** Every report uses the one shared report sheet, Excel look and file name: Title, what was picked, date. [ADR-338, ADR-339, ADR-355, ADR-361]
- **PRT-3** Every list has the one shared Export: visible columns and every row that matches the filters, up to 10,000. Each export is logged. [ADR-310]
- **PRT-4** Print, PDF and Excel hold the rows left after the column filters and name the filter used. Totals are added from the rows in the file. [ADR-336]

## Files (Rev R0, 29-12-2026)

- **FIL-1** Files are uploaded through the one shared upload code, into the company folder, up to 50 MB. No one can delete a stored file from the browser. [ADR-032, ADR-033]
- **FIL-2** Opening a file shows it inside the ERP. Drawings can be downloaded only with the download tick, and every opening is logged. [ADR-142]
- **FIL-3** An order line's Drawing Rev always keeps its link to the Drawing Register. [ADR-359]

## Live updates and messages (Rev R0, 29-12-2026)

- **LIV-1** Every new screen has a refresh plan: live, every 60 seconds, or on opening. It is listed in REFRESH_POLICY. [ADR-230]
- **LIV-2** To make a table live: add it to LIVE_TABLES, publish it in a migration and map its screens, all in one change. [ADR-230]
- **LIV-3** A live message only tells the screen to read again. Never make a table with private rows live: Realtime sends the whole row. [ADR-230, ADR-254]
- **LIV-4** A save refreshes every screen that shows the data, through each module's key factory. Never type a literal key.
- **LIV-5** A message goes to the people who hold the right to do the next step, and leaves their work when it is done. Super Admins get every message. [ADR-250]
- **LIV-6** A failed pop-up never fails the save. [ADR-309]

## Database and code (Rev R0, 29-12-2026)

- **COD-1** The stack is fixed: TypeScript strict, React + Vite, TanStack Query and Router, Fastify 5, Drizzle, Zod, Postgres, Supabase login and storage, Node.js 24, pnpm workspace. Ask the owner before adding a library or a paid service. [ADR-001, ADR-002, ADR-003, ADR-007, ADR-008, ADR-009]
- **COD-2** routes.ts only declares routes. Business logic lives in service.ts. Zod shapes live in packages/shared. All web calls go through apiFetch. [ADR-172]
- **COD-3** The API is not stopped by row security, so every query filters by company and every save calls requireFormAccess. [ADR-005, ADR-232]
- **COD-4** Every new table has row security and policies in the same migration. [ADR-005]
- **COD-5** Schema changes are hand-written SQL migrations. Add columns; never rename or drop one. Count the rows on TEST before changing or dropping data, and stop if there are any. [ADR-334]
- **COD-6** Business records are never stored as a list inside one column. [ADR-030]
- **COD-7** Never widen a limit on your own. Report it.
- **COD-8** React hooks go at the top of a component, above every return. Never switch off that lint error. [ADR-270]
- **COD-9** Log with Pino, never console.log. Secrets are never in git. The GitHub repo is public.
- **COD-10** Choose the smallest build. Reuse before writing. Keep each rule in one place. [ADR-230]
- **COD-11** The old HTML ERP is history only. It is never proof of a rule. [ADR-028]

## Working and testing (Rev R0, 29-12-2026)

- **WRK-1** Every requirement starts with the six-point plan and its size (S, M or L). No code, migration or data change before the owner's OK.
- **WRK-2** If a requirement is unclear or goes against a rule, name the rule and ask. Never invent a business rule.
- **WRK-3** Typecheck and lint do not prove a screen opens. Done means the owner's path works on TEST. [ADR-270]
- **WRK-4** Tests run only on TEST, never on production. Test data is made through the ERP's own screens, with E2E\_ in a text field, on your own chain only. [ADR-343]
- **WRK-5** Never edit app code or a test to turn a failure green. Stop after the same failure three times.
- **WRK-6** A new spec that saves data is named flow-<thing>.spec.ts and uses the login from auth.setup.ts. Run only your own spec.
- **WRK-7** The page-open check does not open pages with an id in the address. Open those by hand. [ADR-270]

## Release and hosting (Rev R0, 29-12-2026)

- **REL-1** The ERP runs on our own server in Mumbai: screens, API and self-hosted Supabase, with separate databases for the main site and TEST. [ADR-367]
- **REL-2** TEST is test.innovicerp.com. It is updated only with release/deploy-test.sh --push. A plain push to test does not update it. [ADR-343]
- **REL-3** The main site is released only with release/release-prod.sh, when the owner says so. Never run a production migration or push to main another way. [ADR-357]
- **REL-4** GitHub runs typecheck, lint, format, the standard check and unit tests after each push. A release stops unless they passed on that exact version. [ADR-357]
- **REL-5** Every page is opened on TEST before a release. A pass counts for 60 minutes on the same version. [ADR-357]
- **REL-6** A failed migration stops the update and the old version keeps running. Going back does not undo database changes. [ADR-343, ADR-357]
- **REL-7** The databases are reached by tunnel: localhost:15432 is TEST, localhost:15433 is production. [ADR-334]
- **REL-8** The database is copied every night, tested, and sent to AWS Mumbai. [ADR-367]
