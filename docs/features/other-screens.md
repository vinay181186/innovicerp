# Other screens

|                       |                                                          |
| --------------------- | -------------------------------------------------------- |
| **Latest Rev**        | R9                                                       |
| **Live on main site** | 02-01-2027 02:39 PM, version f90b2eb6                    |
| **Basis**             | Live code, from the check of all decisions on 29-12-2026 |

Rules of screens that have no feature file of their own. A rule number never changes. A new rule takes the next free number.

## 2. Rules today

### Access Control

| No. | Rule                                                                                                                                                                      | Source  | Basis     |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- | --------- |
| 1   | A person's PO approval limit is set in Access Control, not in User Management.                                                                                            | ADR-038 | Live code |
| 2   | A user with no access set can do nothing until an admin sets it. After Add User, the ERP opens that person's Access Control box.                                          | ADR-135 | Live code |
| 3   | In Access Control you pick the person's main department. It starts at L3 and can be changed. Changing the main department moves only that level; levels set by hand stay. | ADR-136 | Live code |
| 4   | Nobody can remove their own admin access. Removing another person's admin access needs a second confirmation.                                                             | ADR-137 | Live code |
| 5   | The user lists show the department, not the role word.                                                                                                                    | ADR-137 | Live code |

### Activity Log

| No. | Rule                                                                                                                                                         | Source  | Basis     |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------- | --------- |
| 6   | A person needs the View right on Activity Log, and sees only the users chosen for him.                                                                       | ADR-019 | Live code |
| 7   | In the Activity Log a person sees own entries plus those of the users chosen for them in Access Control, or All users. Super Admin and Auditor see everyone. | ADR-345 | Live code |
| 8   | Amounts in the log read '₹ hidden' for a person without the price right on that document.                                                                    | ADR-345 | Live code |

### Alerts

| No. | Rule                                                                                                                 | Source  | Basis     |
| --- | -------------------------------------------------------------------------------------------------------------------- | ------- | --------- |
| 9   | Alert rules are written in code. A company can only switch each one on or off.                                       | ADR-024 | Live code |
| 10  | Only the Super Admin can switch a company alert on or off.                                                           | ADR-024 | Live code |
| 11  | Alert e-mails go out only when Redis, Resend and the push setting are all set up. Without them the page still works. | ADR-024 | Live code |

### Approval Configuration

| No. | Rule                                                                                       | Source  | Basis     |
| --- | ------------------------------------------------------------------------------------------ | ------- | --------- |
| 12  | This approval can be switched off in Approval Configuration. It is ON unless switched off. | ADR-130 | Live code |

### Approvals

| No. | Rule                                                                                                                                             | Source  | Basis     |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ------- | --------- |
| 13  | The Approve right decides it: Op Entry for production entries, QC Call Register for QC entries. A person with that right corrects directly.      | ADR-130 | Live code |
| 14  | One entry can have only one correction waiting. Rejecting needs a reason.                                                                        | ADR-130 | Live code |
| 15  | The Approvals list shows only rows this user can approve.                                                                                        | ADR-190 | Live code |
| 16  | There is one Approvals list. It shows only what this person can decide, and the Home view, the Approvals page and the top-menu count all use it. | ADR-265 | Live code |

### Ask ERP

| No. | Rule                                                                                                        | Source  | Basis     |
| --- | ----------------------------------------------------------------------------------------------------------- | ------- | --------- |
| 17  | Ask ERP is only for the L6 Super Admin.                                                                     | ADR-293 | Live code |
| 18  | Ask ERP can only read. The database itself refuses a write, and the AI never writes its own database query. | ADR-293 | Live code |
| 19  | Each person can ask 100 questions a day unless the server setting says otherwise. Every question is logged. | ADR-293 | Live code |
| 20  | Ask ERP is a solid blue button with symbol and name, just before the search box in the top bar.             | ADR-300 | Live code |

### Backup & Export

| No. | Rule                                                                           | Source  | Basis     |
| --- | ------------------------------------------------------------------------------ | ------- | --------- |
| 21  | Backup & Export gives at most 5,000 rows per table. It is not the real backup. | ADR-036 | Live code |

### Customer JWSO Status

| No. | Rule                                                                                                | Source  | Basis     |
| --- | --------------------------------------------------------------------------------------------------- | ------- | --------- |
| 22  | Pending means work is still owed: a line with Balance Qty 0 has no Plan, Route Card or PRO pending. | ADR-337 | Live code |
| 23  | A Short Closed PRO leaves its plan pending again.                                                   | ADR-337 | Live code |
| 24  | Child-part Job Cards are listed, but their pieces are never added to the line.                      | ADR-337 | Live code |
| 25  | The report has no column filters: everything that narrows it is in the filter row.                  | ADR-337 | Live code |

### Customer Master

| No. | Rule                                                                                                                                                                            | Source  | Basis     |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- | --------- |
| 26  | A customer needs a GST Category and a valid GSTIN. Only Unregistered and Overseas customers may have none.                                                                      | ADR-244 | Live code |
| 27  | The first two digits of the GSTIN must match the State.                                                                                                                         | ADR-244 | Live code |
| 28  | This refuses the save in every Master Rules mode, on create, edit, import and quick add. An edit that does not touch the GST fields, or sets the customer Inactive, is allowed. | ADR-244 | Live code |

### Day Log

| No. | Rule                                                                                                                                                                     | Source  | Basis     |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------- | --------- |
| 29  | Daily Task Reports take no new entries. The Day Log is used instead.                                                                                                     | ADR-043 | Live code |
| 30  | A person changes the Working On text of his own Day Log entry directly, with no approval.                                                                                | ADR-255 | Live code |
| 31  | Every old version of an entry is kept, and only a Super Admin can see it. The user is never told, and nothing about the text goes to the Activity Log.                   | ADR-255 | Live code |
| 32  | Only a Super Admin can reply on a Day Log entry. The person sees the reply until he opens the entry.                                                                     | ADR-255 | Live code |
| 33  | Start time, Stop time and SO / JWSO No. of a Day Log entry are changed directly, with no approval.                                                                       | ADR-256 | Live code |
| 34  | Every save that changes an entry adds one Entry Rev, which holds the whole entry after that save. A save that only adds or removes files adds no Entry Rev.              | ADR-256 | Live code |
| 35  | A person whose Day Log is hidden is left out of Team Day Logs.                                                                                                           | ADR-257 | Live code |
| 36  | In Teams Config a user is given a team mate. He can then see that mate's Day Log. The mate cannot see his unless that is set too.                                        | ADR-258 | Live code |
| 37  | Only a Super Admin sets Teams Config.                                                                                                                                    | ADR-258 | Live code |
| 38  | A team mate only reads the saved entries. He sees no edit history and no replies, and cannot approve.                                                                    | ADR-258 | Live code |
| 39  | A Day Log can be written for any day up to today, in any order. A future day is refused.                                                                                 | ADR-266 | Live code |
| 40  | A working day before today with no Day Log entry is pending. Sundays, holidays and a Full Day Personal Leave are not pending. A Half Day leave with no entry is.         | ADR-272 | Live code |
| 41  | Super Admins, Auditors and people whose Day Log is hidden are never pending.                                                                                             | ADR-272 | Live code |
| 42  | Pending days show in a banner on every page until they are filled. Only a Super Admin sees the Pending Entries tab.                                                      | ADR-272 | Live code |
| 43  | Log Date and Log Time show when an entry was first saved. When it was edited is shown to a Super Admin only.                                                             | ADR-272 | Live code |
| 44  | Pending Entries shows one row per person. Opening it shows a calendar: green for filled days, red for pending days. Its print and file have one row per person and date. | ADR-273 | Live code |
| 45  | The banner, the list and the calendar use one pending rule, so they always agree.                                                                                        | ADR-273 | Live code |
| 46  | Only a Super Admin can make a person's Day Log History PDF. It shows the entries with every edit and reply.                                                              | ADR-278 | Live code |
| 47  | Day Log History is made for From Date to To Date, at most 92 days, and never after today.                                                                                | ADR-287 | Live code |
| 48  | A person's day prints without edit history or replies, except for a Super Admin, who gets the History PDF of that date.                                                  | ADR-288 | Live code |
| 49  | A person's Day Log print is always the whole day, even when the screen is filtered.                                                                                      | ADR-288 | Live code |
| 50  | A Day Log entry can hold up to 10 files: PDF, photo, Word or Excel.                                                                                                      | ADR-341 | Live code |
| 51  | Only a person who may see the entry can open its files; they are kept in their own private store.                                                                        | ADR-341 | Live code |
| 52  | A removed file is hidden, never erased; only a Super Admin can still see it.                                                                                             | ADR-341 | Live code |

### Design Tracker

| No. | Rule                                                                                            | Source  | Basis     |
| --- | ----------------------------------------------------------------------------------------------- | ------- | --------- |
| 53  | All design time is kept in one Design Work Log, also when it is logged from the Design Tracker. | ADR-188 | Live code |

### Edit Plan (old plans)

| No. | Rule                                                                                                                              | Source  | Basis     |
| --- | --------------------------------------------------------------------------------------------------------------------------------- | ------- | --------- |
| 54  | On an old Plan that still has its own operations, choosing a Machine Group only narrows the machine list; it is never compulsory. | ADR-150 | Live code |

### Home

| No. | Rule                                                                                                                                                                    | Source  | Basis     |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- | --------- |
| 55  | Each person can choose and order his own Home widgets and quick links; they are saved to his login.                                                                     | ADR-044 | Live code |
| 56  | Everybody has the same Home. What a person sees there depends only on his access rights, never on his job title or role.                                                | ADR-250 | Live code |
| 57  | Home shows each department's numbered checks with a count. A department shows only to a person with access in that department.                                          | ADR-264 | Live code |
| 58  | The lines inside a Home check have no action buttons. The document number opens the next step.                                                                          | ADR-264 | Live code |
| 59  | The Home check of these lines is not added to the Planning total, because the same lines are already counted there.                                                     | ADR-279 | Live code |
| 60  | View all on a Home check opens that check's own list, read with the same query, so the count always equals the list.                                                    | ADR-312 | Live code |
| 61  | In a Home check the document number opens the page where the next step is done, if the person has that right; else the document.                                        | ADR-312 | Live code |
| 62  | Home shows a department by the same rule as the top menu: any access tier in that department, or Super Admin.                                                           | ADR-312 | Live code |
| 63  | Home › Design shows four drawing checks: drawings to verify, open lines with no drawing PDF, open lines on an Obsolete drawing, and PDF replaced on a Verified drawing. | ADR-370 | Live code |
| 64  | Late rows on Home stay red but are not pulled to the top.                                                                                                               | ADR-318 | Live code |
| 65  | My widgets is the first Home view and the one that opens by default.                                                                                                    | ADR-327 | Live code |
| 66  | A widget shows only if the person has the department, can open its page and has the price right it needs. Customize shows the others greyed, with the reason.           | ADR-327 | Live code |
| 67  | Every Home view starts with the same white title band: title, no icon, small buttons on the right.                                                                      | ADR-331 | Live code |
| 68  | Home › Sales lists what is in stock and still owed, one row per SO / JWSO line. The earliest Due Date is served first, so a piece is never on two lines.                | ADR-347 | Live code |
| 69  | Home › Store lists released JWSO Job Cards with customer material in store and still to issue. The older card is served first.                                          | ADR-349 | Live code |
| 70  | Saving an SO or JWSO puts back a lost link; the Home check 'Drawing Rev link missing' should always be 0.                                                               | ADR-359 | Live code |

### Incoming QC

| No. | Rule                                                                                            | Source  | Basis     |
| --- | ----------------------------------------------------------------------------------------------- | ------- | --------- |
| 71  | Incoming QC and the QC Call Register are the same screen. Change one and the other changes too. | ADR-251 | Live code |

### JC Operation Qty Status

| No. | Rule                                                                                                                                                          | Source  | Basis     |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- | --------- |
| 72  | JC Operation Qty Status shows where every piece of an open Job Card is now. A piece is counted once, so the rows add up to JC Qty less finished and scrapped. | ADR-360 | Live code |
| 73  | Incoming QC = received from the vendor, QC not done; In-process QC = QC pending on the Job Card. Held pieces show under QC Hold only.                         | ADR-360 | Live code |
| 74  | Search on JC Operation Qty Status needs every word typed to be in the row.                                                                                    | ADR-365 | Live code |

### JC Operations

| No. | Rule                                                                                                                                             | Source  | Basis     |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ------- | --------- |
| 75  | A PR can be raised from an OSP operation when its name matches an OSP Process. If that process has a vendor and Auto PO, a Draft PO is made too. | ADR-039 | Live code |
| 76  | The button is refused if the operation already has a PR.                                                                                         | ADR-039 | Live code |

### JWSO Line / Qty Status

| No. | Rule                                                                                                                                           | Source  | Basis     |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ------- | --------- |
| 77  | JWSO Line / Qty Status has one row per JWSO line per day. Every figure comes from one shared summariser; nothing is summed again elsewhere.    | ADR-333 | Live code |
| 78  | Closed JWSOs count; cancelled ones and rework Job Cards do not. Received and completed are capped at the line's order qty.                     | ADR-333 | Live code |
| 79  | Its saved copy is written in the same run as SO / JWSO Status; past days are never rewritten.                                                  | ADR-333 | Live code |
| 80  | On Line / Qty Status, lines waiting for the same Item + Drawing Rev need one Route Card: the oldest line is New, the later ones are Duplicate. | ADR-356 | Live code |

### OSP At Vendor Register

| No. | Rule                                                                                                                      | Source  | Basis     |
| --- | ------------------------------------------------------------------------------------------------------------------------- | ------- | --------- |
| 81  | Ready to Send on the OSP At Vendor Register = cleared by the operation before, less finished in-house, less already sent. | ADR-141 | Live code |

### OSP Outward DC

| No. | Rule                                                                                                                       | Source  | Basis     |
| --- | -------------------------------------------------------------------------------------------------------------------------- | ------- | --------- |
| 82  | The At-Vendor Register is the second tab on the OSP Outward DC page. It is read-only and is worked out from the documents. | ADR-066 | Live code |

### Op Entry

| No. | Rule                                                                                                                                | Source   | Basis     |
| --- | ----------------------------------------------------------------------------------------------------------------------------------- | -------- | --------- |
| 83  | A machine can run only one operation at a time, and an operation can have only one running session.                                 | ADR-011  | Live code |
| 84  | Correcting the date or time needs the Edit right: on Op Entry for production, on QC Call Register for QC. A future date is refused. | ADR-127b | Live code |
| 85  | A date or time correction waits for approval. Until then the entry and all reports keep the old value.                              | ADR-130  | Live code |
| 86  | Stopping a machine saves the pieces made and ends the session in one save. Both happen or none.                                     | ADR-154  | Live code |
| 87  | Stop asks for Qty, Log Date, time, shift and operator. Enter 0 if nothing was made; then only the session ends.                     | ADR-154  | Live code |
| 88  | Completed + Deviated on Stop cannot be more than Available.                                                                         | ADR-154  | Live code |
| 89  | Start asks for the Actual Machine. It fills with the planned machine and can be changed.                                            | ADR-164  | Live code |
| 90  | A QC operation is started without a machine.                                                                                        | ADR-164  | Live code |

### Print Templates

| No. | Rule                                                                                             | Source  | Basis     |
| --- | ------------------------------------------------------------------------------------------------ | ------- | --------- |
| 91  | Notes, terms, footer and signature on printed documents are changed on the Print Templates page. | ADR-034 | Live code |
| 92  | Changing a print template needs the Edit right on Print Templates.                               | ADR-034 | Live code |
| 93  | Old versions of a template are kept. The page shows the last few.                                | ADR-034 | Live code |

### QC Call Register

| No. | Rule                                                                                                      | Source  | Basis     |
| --- | --------------------------------------------------------------------------------------------------------- | ------- | --------- |
| 94  | QC History is not in the menu. Open it with "Full History" on the Completed view of the QC Call Register. | ADR-075 | Live code |
| 95  | QC Call Register is one list with one search, one Export and a Pending or Completed choice.               | ADR-169 | Live code |

### QC Center

| No. | Rule                                                | Source  | Basis     |
| --- | --------------------------------------------------- | ------- | --------- |
| 96  | A QC operation has one current inspector at a time. | ADR-031 | Live code |

### QC Documents

| No. | Rule                                                                                                                                                          | Source  | Basis     |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- | --------- |
| 97  | All QC reports of an order are in one place: QC Documents, Dossier, by SO or JWSO, then POL, then report. The folders are labels only; files are never moved. | ADR-252 | Live code |
| 98  | Seeing the Dossier needs the View right on QC Documents. Uploading a report there needs the Entry right.                                                      | ADR-252 | Live code |

### QC Process Master

| No. | Rule                                                                                                 | Source  | Basis     |
| --- | ---------------------------------------------------------------------------------------------------- | ------- | --------- |
| 99  | A QC process used on any Job Card, Plan or Route Card cannot be deleted. Set it to Inactive instead. | ADR-133 | Live code |

### Reports

| No. | Rule                                                                                                                                               | Source  | Basis     |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ------- | --------- |
| 100 | Reports are never put one by one in the menus. Each department menu has one last item, Reports.                                                    | ADR-191 | Live code |
| 101 | A report is seen through its own department or the Reports right. The server checks this for the list, the run and the Excel.                      | ADR-191 | Live code |
| 102 | A report with money needs a right that sees prices. If price is OFF for the page that owns the figures, the report is hidden, also for an Auditor. | ADR-191 | Live code |

### SO / JWSO Planning

| No. | Rule                                                                                                                     | Source  | Basis     |
| --- | ------------------------------------------------------------------------------------------------------------------------ | ------- | --------- |
| 103 | The table of parts under a BOM line in Planning is the shared table. A part without a plan reads 'No plan yet'.          | ADR-305 | Live code |
| 104 | A BOM line with two or more plans shows only the number of plans in the Plans cell; the plans are in the table under it. | ADR-305 | Live code |

### SO / JWSO Sales Report

| No. | Rule                                                                                                                                                                    | Source  | Basis     |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- | --------- |
| 105 | The Sales Reports list order lines by Planned End Date. Cancelled, short closed and fully delivered lines are left out; a Closed JWSO line stays until it is delivered. | ADR-354 | Live code |
| 106 | Pending Qty = Plan Qty - PRO Closed Qty.                                                                                                                                | ADR-354 | Live code |
| 107 | A week runs Sunday to Saturday; this week and this month include everything older.                                                                                      | ADR-354 | Live code |

### SO / JWSO Status

| No. | Rule                                                                                                                        | Source  | Basis     |
| --- | --------------------------------------------------------------------------------------------------------------------------- | ------- | --------- |
| 108 | SO / JWSO Status shows today live; past days come from a copy saved every 10 minutes. A past day is never worked out again. | ADR-325 | Live code |
| 109 | Its figures come from one reader. Cancelled orders and rework Job Cards are left out; closed orders are kept.               | ADR-325 | Live code |
| 110 | Home shows this view to the same people who may open the report page.                                                       | ADR-325 | Live code |
| 111 | The Show filter (All / SO / JWSO) only hides rows. It follows from the list to the day page, Excel and print.               | ADR-326 | Live code |
| 112 | SO / JWSO Status lists only days with figures. A Sunday shows only when something changed since Saturday.                   | ADR-330 | Live code |

### SO Costing

| No. | Rule                                                                                                                                       | Source  | Basis     |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------ | ------- | --------- |
| 113 | SO Costing = material on POs + outsource cost + machine time. Machine time is priced at the hourly rate of the machine that made each Qty. | ADR-042 | Live code |

### SO Line / Qty Status

| No. | Rule                                                                                                               | Source  | Basis     |
| --- | ------------------------------------------------------------------------------------------------------------------ | ------- | --------- |
| 114 | SO Line / Qty Status follows the rules of the JWSO report, without the Customer RM block; both share one rule set. | ADR-358 | Live code |
| 115 | An equipment line counts sets, and its least finished part decides.                                                | ADR-358 | Live code |
| 116 | New Pending on the SO and the JWSO report must not be added together: the same Item + Rev can be New on both.      | ADR-358 | Live code |

### SO Status

| No. | Rule                                                                                                                           | Source  | Basis     |
| --- | ------------------------------------------------------------------------------------------------------------------------------ | ------- | --------- |
| 117 | SO Status counts OSP pieces accepted at Incoming QC as done.                                                                   | ADR-167 | Live code |
| 118 | PO Raised on SO Status counts approved POs only. Of all outsourced operations the lowest one decides, capped at the order qty. | ADR-320 | Live code |
| 119 | An approved PO that goes back to Draft for an edit keeps counting its last approved qty.                                       | ADR-320 | Live code |

### SO/JWSO Planning

| No. | Rule                                                                                                            | Source  | Basis     |
| --- | --------------------------------------------------------------------------------------------------------------- | ------- | --------- |
| 120 | The lines of an order in Planning use the standard table. All actions are in the row ⋯.                         | ADR-209 | Live code |
| 121 | A line's plan status comes from one shared rule: it is Fully Planned only when every plan has a Job Card or PR. | ADR-209 | Live code |
| 122 | A line closed short always reads Fully Planned.                                                                 | ADR-209 | Live code |
| 123 | A plan for a BOM part shows that part's own code and name, without the customer's Drawing Rev.                  | ADR-216 | Live code |
| 124 | Under a BOM line, Planning shows each part with its required and planned qty.                                   | ADR-216 | Live code |

### Saved Reports

| No. | Rule                                                                                                                                                          | Source  | Basis     |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- | --------- |
| 125 | A user-made report can use only the five allowed sources: Sales Orders, Purchase Orders, Job Cards, Item stock and NC Register, and only their listed fields. | ADR-018 | Live code |
| 126 | A saved report is private to its maker unless it is shared.                                                                                                   | ADR-018 | Live code |
| 127 | A saved report shows at most 5,000 rows.                                                                                                                      | ADR-018 | Live code |
| 128 | A person without the price right does not see price fields in a saved report.                                                                                 | ADR-018 | Live code |

### Stock Valuation

| No. | Rule                                                                                                 | Source  | Basis     |
| --- | ---------------------------------------------------------------------------------------------------- | ------- | --------- |
| 129 | Stock value = stock in hand x the PO rate behind the last GRN, or the last PO rate if there is none. | ADR-042 | Live code |

### Store Inventory

| No. | Rule                                                                           | Source  | Basis     |
| --- | ------------------------------------------------------------------------------ | ------- | --------- |
| 130 | Store Inventory shows At Vendor as its own column. It is not part of In Stock. | ADR-093 | Live code |

### Stuck Dashboard

| No. | Rule                                                                                     | Source  | Basis     |
| --- | ---------------------------------------------------------------------------------------- | ------- | --------- |
| 131 | Stuck Dashboard and SO Cycle Time read the SO stage dates from one shared piece of code. | ADR-041 | Live code |
| 132 | The day limits for "stuck" are fixed in code; no screen changes them.                    | ADR-041 | Live code |

### TPI

| No. | Rule                                                                                                                                  | Source  | Basis     |
| --- | ------------------------------------------------------------------------------------------------------------------------------------- | ------- | --------- |
| 133 | The TPI inspector is picked from the active names in TPI Master. Picking one also fills the Organisation, which can still be changed. | ADR-146 | Live code |
| 134 | A TPI entry keeps the inspector's name as it was on that day; later changes in the master do not alter it.                            | ADR-146 | Live code |

### TPI Master

| No. | Rule                                                                                                    | Source  | Basis     |
| --- | ------------------------------------------------------------------------------------------------------- | ------- | --------- |
| 135 | An inspector's name in TPI Master cannot be changed after it is made. To retire a person, set Inactive. | ADR-146 | Live code |

### Task Board

| No. | Rule                                                                                                                                                                                 | Source  | Basis     |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------- | --------- |
| 136 | A task is Overdue when it is open and its due date is before today. Overdue is worked out, never saved.                                                                              | ADR-043 | Live code |
| 137 | Only the assignee, the creator or an admin can update a task.                                                                                                                        | ADR-043 | Live code |
| 138 | Inbox is work given to me, Outbox is work I gave, My To-Do is my own. All Tasks is for admins only.                                                                                  | ADR-176 | Live code |
| 139 | A My To-Do is private. Nobody else sees it, not even an admin.                                                                                                                       | ADR-176 | Live code |
| 140 | A My To-Do cannot be reassigned. Assign a new task instead.                                                                                                                          | ADR-176 | Live code |
| 141 | Any user with a write right can assign a task.                                                                                                                                       | ADR-176 | Live code |
| 142 | A task linked to a QC call closes by itself when nothing is left to inspect. A task linked to an NC closes when the whole NC is decided. PO and GRN tasks never close by themselves. | ADR-190 | Live code |
| 143 | A My To-Do task is seen only by the person who wrote it. Admins cannot see it, open it or find it in search.                                                                         | ADR-254 | Live code |
| 144 | A personal to-do cannot be reassigned. To hand work over, assign a new task.                                                                                                         | ADR-254 | Live code |
| 145 | A person whose Task Board is hidden cannot be given a task.                                                                                                                          | ADR-257 | Live code |
| 146 | A Super Admin's reply on a Day Log raises a task in the person's Inbox and the sender's Outbox: one open task per entry and sender.                                                  | ADR-274 | Live code |
| 147 | Only the person can complete a reply task. Nobody can edit or reassign it.                                                                                                           | ADR-274 | Live code |
| 148 | All Tasks shows Assigned By and Assigned Date. Both change together when the task is reassigned.                                                                                     | ADR-283 | Live code |
| 149 | A task assigned, completed or cancelled gives a bell note and a desktop pop-up to the people it concerns; never to the person who did it, and never for a private to-do.             | ADR-309 | Live code |

### Trash

| No. | Rule                                               | Source  | Basis     |
| --- | -------------------------------------------------- | ------- | --------- |
| 150 | Trash can only restore. It cannot delete for good. | ADR-036 | Live code |

### User Management

| No. | Rule                                                                                                                                              | Source  | Basis     |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ------- | --------- |
| 151 | Only the Super Admin can add a user. He types the first password and gives it to the person; no e-mail is sent.                                   | ADR-046 | Live code |
| 152 | A new user can do nothing until his departments are set in Access Control.                                                                        | ADR-046 | Live code |
| 153 | The Super Admin can set or reset any user's password himself, without e-mail. The Activity Log shows who did it and for whom.                     | ADR-049 | Live code |
| 154 | Adding a user with the e-mail of a deleted user brings that same account back with the new password. An active user who has signed in is refused. | ADR-050 | Live code |
| 155 | User Management keeps only who the person is. Rights and the PO approval limit are set only in Access Control.                                    | ADR-135 | Live code |
| 156 | Desktop Pop-ups can be set to Disabled for one login in User Management: no pop-up and no band for that person; bell notes still come.            | ADR-314 | Live code |

### Users

| No. | Rule                                                                                                                                  | Source  | Basis     |
| --- | ------------------------------------------------------------------------------------------------------------------------------------- | ------- | --------- |
| 157 | Add User can repair a login of our own company only if it was never used. For a used login, set the password on the user's edit page. | ADR-153 | Live code |

### Vendor Master

| No. | Rule                                                                                                                                                                                                                                                                                                                                                                            | Source  | Basis                 |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- | --------------------- |
| 158 | A vendor needs a GST Category and a valid GSTIN, by the same rule as a customer.                                                                                                                                                                                                                                                                                                | ADR-246 | Live code             |
| 159 | On JC Operation Qty Status, Show (All / SO / JWSO) keeps the Job Cards made from that kind of order. It only hides rows; a Job Card without an order shows only under All.                                                                                                                                                                                                      | Owner   | **Owner, 31-12-2026** |
| 160 | The Dossier in QC Documents shows every current report of a QC entry. Only a file that was replaced is marked earlier. Add report adds one more, Replace changes one.                                                                                                                                                                                                           | ADR-371 | Live code             |
| 161 | In QC Documents, if two people replace the same report, the second is refused and must refresh.                                                                                                                                                                                                                                                                                 | ADR-371 | Live code             |
| 162 | In QC Documents, reports of a cancelled QC entry are not shown or counted in the Dossier.                                                                                                                                                                                                                                                                                       | ADR-371 | Live code             |
| 163 | The File Register in QC Documents lists uploads made in QC Documents only. Reports attached at Submit QC are in the Dossier.                                                                                                                                                                                                                                                    | ADR-371 | Live code             |
| 164 | Plans cancelled together show as one message on Home, with the number of Plans.                                                                                                                                                                                                                                                                                                 | ADR-373 | Live code             |
| 165 | SO Status in QC Documents shows every Incoming QC report of a GRN line.                                                                                                                                                                                                                                                                                                         | ADR-372 | Live code             |
| 166 | A report's page leaves spare room, so the print box may use Default, None or Minimum margins, or its own up to 15 mm, without rows running on to a nearly empty page.                                                                                                                                                                                                           | Owner   | **Owner, 31-12-2026** |
| 167 | On the Sales Reports, PRO Target Date is the latest target date of the line's live PROs. Month and Week No. come from that date: days 1-7 are W1, 8-14 W2, 15-21 W3, 22-28 W4 and 29-31 W5. A line with no PRO shows a dash.                                                                                                                                                    | Owner   | **Owner, 01-01-2027** |
| 168 | On the Sales Reports, a picked PRO Target Month is used instead of the Period, and picking a Period clears the month. A picked Week works inside the month, or inside the Period when no month is picked.                                                                                                                                                                       | Owner   | **Owner, 01-01-2027** |
| 169 | On JC Operation Qty Status, Operation Sequence is the complete route of the Job Card, every operation with its number in order. Op No. and Operation stay the operation of that row. Search also finds the operation names of the route, not its numbers.                                                                                                                       | Owner   | **Owner, 01-01-2027** |
| 170 | The Procurement Tracker shows the Drawing Rev only when the PR's item is the item on the order line, as on the PR list.                                                                                                                                                                                                                                                         | Owner   | **Owner, 01-01-2027** |
| 171 | On JC Operation Qty Status, PRO Target Date and Planned End Date are those of the Job Card's own PRO and its Plan; a rework Job Card uses the PRO of the original card. Month and Week No. come from the PRO Target Date, as on the Sales Reports. The Sales Report shows the latest PRO date of the whole order line, so the two can differ when a line has more than one PRO. | Owner   | **Owner, 01-01-2027** |
| 172 | On JC Operation Qty Status, the Operation Sequence lines start closed; Show opens one and Show all opens them all. Print and files always hold the complete route.                                                                                                                                                                                                              | Owner   | **Owner, 01-01-2027** |
| 173 | On Home › Quality, a QC operation shows in one check only. TPI pending holds every operation with TPI in its name. Final Inspection pending holds the last operation of the Job Card, not counting TPI. In-process QC calls pending holds the rest.                                                                                                                             | Owner   | **Owner, 01-01-2027** |
| 174 | On Home, QC reports to upload shows the QC Stage of each line, Incoming or In-Process, by the same rule as the QC Call Register. The list holds Job Card QC only, so every line is In-Process.                                                                                                                                                                                  | Owner   | **Owner, 01-01-2027** |

## 3. Revision history

| Rev | Live on main site              | What changed                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | What it replaced                                                                                                                      | ADR                  |
| --- | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- | -------------------- |
| R0  | 28-12-2026 04:10 PM            | First list                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | -                                                                                                                                     | -                    |
| R1  | 31-12-2026 06:46 PM (37be34c9) | Rule 159 new, Rule 160 new, Rule 161 new, Rule 162 new, Rule 163 new, Rule 63 changed. JC Operation Qty Status has a Show filter for All, SO or JWSO. In the QC Dossier, folder counts leave out replaced files, and Added From reads Op Entry / TPI for reports attached at Submit QC. ADR-371. One QC entry can hold several reports, for example one for each piece. ADR-371. An Obsolete Drawing Rev can be brought back, and an order can no longer be saved on one. ADR-370.                                                                                                         | Home › Design shows three drawing checks: drawings to verify, open lines with no drawing PDF, and PDF replaced on a Verified drawing. | Release by the owner |
| R2  | 31-12-2026 07:43 PM (60d28f46) | Rule 164 new, Rule 165 new, Rule 166 new. Many Plans of one SO or JWSO can be cancelled in one save from the Planning page, and no PRO can be made from a Plan whose cancel is waiting for approval. ADR-373. One GRN line can hold several Incoming QC reports, and a later inspection adds to them. ADR-372. A report prints without blank or nearly empty pages, whatever Margins setting the print box has. Clicking a row opens its details again on SO Status (QC Documents), Activity Log, Design Tracker, JW Invoices, JW Dispatch, Customer Material and Customer Material Issue. | -                                                                                                                                     | Release by the owner |
| R3  | 01-01-2027 09:50 AM (cabb24fb) | No rule changed. Incoming QC and the QC Call Register show the POL, Client PO No. and Drawing Rev of an item bought straight for an SO, an item can be searched by its code with the Rev there and on the GRN list, the Completed list shows the Report column, and Customer Material shows who recorded it by name.                                                                                                                                                                                                                                                                       | -                                                                                                                                     | Release by the owner |
| R4  | 01-01-2027 10:38 AM (2a53f68a) | Rule 167 new, Rule 168 new, Rule 169 new. SO and JWSO Sales Report show the SO / JWSO Date, and the PRO Target Date with its Month and Week No. and can be filtered by them, and JC Operation Qty Status shows the complete Operation Sequence of the Job Card.                                                                                                                                                                                                                                                                                                                            | -                                                                                                                                     | Release by the owner |
| R5  | 01-01-2027 02:32 PM (47ea70cd) | Rule 170 new. On the QC Call Register and Incoming QC, Days Waiting, Stage, QC Result and Response Days can be sorted and filtered from the column name, and the waiting days of received material follow the India date. ADR-200. Own pieces coming back from a vendor on a Service PO, or on a Job Work PO without a Job Card, no longer add to store stock, and the Procurement Tracker shows the Drawing Rev only on the item it belongs to.                                                                                                                                           | -                                                                                                                                     | Release by the owner |
| R6  | 01-01-2027 03:01 PM (956dc33d) | Rule 171 new, Rule 172 new. JC Operation Qty Status shows the SO Date, Planned End Date, PRO Target Date, Month and Week No., can be filtered by PRO Target Month and Week, and scrolls sideways so every column can be seen.                                                                                                                                                                                                                                                                                                                                                              | -                                                                                                                                     | Release by the owner |
| R7  | 01-01-2027 04:52 PM (f4f3ad1b) | Rule 173 new. On Home › Quality, pieces waiting for TPI show under TPI pending only, no longer under Final Inspection pending or In-process QC calls pending.                                                                                                                                                                                                                                                                                                                                                                                                                              | -                                                                                                                                     | Release by the owner |
| R8  | 01-01-2027 05:11 PM (fa624f58) | Rule 174 new. The Home list QC reports to upload, and its View all page and Excel, show the QC Stage.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | -                                                                                                                                     | Release by the owner |
| R9  | 02-01-2027 02:39 PM (f90b2eb6) | No rule changed. The Input, Available, Pending and vendor figures on a Job Card refresh by themselves after every save, and an operation put on a DC during an edit can be moved back to its saved place.                                                                                                                                                                                                                                                                                                                                                                                  | -                                                                                                                                     | Release by the owner |

## 4. Old, not to be used

| Old rule                                                                                                                              | Replaced by | Replaced on         |
| ------------------------------------------------------------------------------------------------------------------------------------- | ----------- | ------------------- |
| Home › Design shows three drawing checks: drawings to verify, open lines with no drawing PDF, and PDF replaced on a Verified drawing. | Rule 63     | 31-12-2026, ADR-370 |
