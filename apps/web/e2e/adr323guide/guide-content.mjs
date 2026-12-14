// Text of the GUIDE323 Drawing Register test guide. Every sentence describes what the
// TEST screens showed during the photo run on 27-11-2026.

export const cover = `
<div style="margin-top:30mm"></div>
<h1>Drawing Register — Step-by-Step Test Guide</h1>
<div class="sub">Innovic ERP · TEST site (innovic-erp.pages.dev) · 27-11-2026</div>
<div class="box lead">
<b>The new rule in one paragraph.</b> Every drawing now lives in one place: <b>Design › Drawing Register</b>.
When a Sales Order line is saved, its Item + Drawing Rev appears in the register by itself, with the
Drawing No. you typed but <b>no PDF</b>. A drawing PDF is uploaded only in the Drawing Register. A new
Route Card cannot be saved until that PDF is there. Design then opens the PDF, checks it and presses
<b>✓ Verify</b>. There is no Review, Approve or Release any more. Plan, Production Order and Job Card
are still allowed on an Unverified drawing — they only show an orange note.
</div>
<h3>The 3 statuses</h3>
<div class="chips">
  <div class="chip or"><b>UNVERIFIED</b><br>No PDF yet, or the PDF has not been checked. Also comes back when a Verified PDF is replaced.</div>
  <div class="chip gr"><b>VERIFIED</b><br>Design opened the PDF, ticked the check box and pressed ✓ Verify. Shows Verified On and Verified By.</div>
  <div class="chip rd"><b>OBSOLETE</b><br>Not to be used for new work. Plan, PRO and Job Card refuse it.</div>
</div>
<h3>Who can do what</h3>
<table class="t">
<tr><th>Action</th><th>Right needed</th></tr>
<tr><td>Upload drawing / Replace drawing</td><td>Drawing Register — Entry</td></tr>
<tr><td>✓ Verify, ↺ Undo verify, Mark Obsolete</td><td>Drawing Register — Approve tick</td></tr>
</table>
<h3>Before you start</h3>
<ul>
<li>Log in on the TEST site. Use a login with Drawing Register Entry and Approve rights.</li>
<li>Keep a small PDF ready on your PC (any one-page PDF). Keep a second PDF for the Replace step.</li>
<li>Write <b>GUIDE323</b> in Client PO / remarks of everything you create, so it is easy to find later.</li>
<li>Tick <b>☐ OK</b> or <b>☐ Problem</b> at the bottom of every step. Write what you saw if it is a problem.</li>
</ul>
`;

export const overview = `
<h2>The chain you will walk</h2>
<div class="flow">
  <div class="fbox">Sales Order<small>Type Drawing No. + Drawing Rev. No file box.</small></div><div class="arrow">→</div>
  <div class="fbox" style="border-color:#f59f00;background:#fff4e6">Drawing Register<small><b>Upload</b> the PDF here.<br><b>✓ Verify</b> here.</small></div><div class="arrow">→</div>
  <div class="fbox">Route Card<small>Needs the PDF.<br>Save is off without it.</small></div><div class="arrow">→</div>
  <div class="fbox">Plan<small>Allowed when Unverified — orange note.</small></div><div class="arrow">→</div>
  <div class="fbox">PRO<small>Orange note if Unverified.</small></div><div class="arrow">→</div>
  <div class="fbox">Job Card<small>Shows the Drawing No. and the PDF.</small></div>
</div>
<table class="t" style="margin-top:14px">
<tr><th style="width:34px">Step</th><th>What you do</th><th>Where</th><th>Status after it</th></tr>
<tr><td>1</td><td>Make a Sales Order with Drawing No. GUIDE323-DWG and Drawing Rev G1</td><td>Sales &amp; CRM › SO Master › New</td><td>Unverified, PDF Missing</td></tr>
<tr><td>2</td><td>Find the new Rev in the register; Verify is greyed</td><td>Design › Drawing Register</td><td>Unverified, PDF Missing</td></tr>
<tr><td>3</td><td>See the Design checks on Home</td><td>Home › Design</td><td>—</td></tr>
<tr><td>4</td><td>Try a new Route Card — red message, Save off</td><td>Planning › Route Card Master › New</td><td>—</td></tr>
<tr><td>5</td><td><b>Upload</b> the PDF from the red message link</td><td>Drawing page (new tab)</td><td>Unverified, PDF Available</td></tr>
<tr><td>6</td><td>Save, submit and approve the Route Card</td><td>Route Card</td><td>—</td></tr>
<tr><td>7</td><td>See "Drawing to verify" in Approvals</td><td>Home › Approvals</td><td>—</td></tr>
<tr><td>8</td><td><b>✓ Verify</b> the drawing</td><td>Drawing page</td><td><span style="color:#1b6e2c"><b>Verified</b></span></td></tr>
<tr><td>9</td><td>See the Rev on the item</td><td>Store › Item Master › item</td><td>Verified</td></tr>
<tr><td>10</td><td>Replace the PDF of a Verified drawing</td><td>Drawing page</td><td><span style="color:#b35c00"><b>Unverified</b></span> again</td></tr>
<tr><td>11</td><td>Make a Plan — orange note, still saves</td><td>Planning › SO/JWSO Planning</td><td>Unverified</td></tr>
<tr><td>12</td><td>Verify again, then make the PRO and Job Card — no note</td><td>Drawing page, Production</td><td>Verified</td></tr>
<tr><td>13</td><td>Extra checks: Undo verify reason, Rev not in register, filters</td><td>Drawing page, Route Card, Register</td><td>—</td></tr>
</table>
<div class="warn" style="margin-top:14px"><b>About the photos.</b> They were taken by a test robot on the TEST site on 27-11-2026.
The red band "Desktop pop-ups are blocked in this browser" and the empty grey drawing area on the
drawing page come from the robot's browser. On your PC the PDF shows in that area.</div>
`;

export const steps = [
  {
    n: 1,
    title: 'New Sales Order with Drawing No. and Drawing Rev',
    where: 'Sales & CRM › SO Master › New',
    shots: [
      { crop: [0.15, 1], name: '01a-so-form', cap: 'New SO / WO — the line has Item Code, Drawing Rev and Drawing No. There is no Drawing File box and no status tag.' },
      { crop: [0.15, 0.74], name: '01b-so-saved', cap: 'The saved Sales Order IN-SO-00027. The line shows Drawing GUIDE323-DWG.', half: false },
    ],
    doThis: [
      'Open **Sales & CRM › SO Master** and click **+ New**.',
      'Customer: pick any customer. **Client PO No.**: GUIDE323-01.',
      'Due Date: one month ahead.',
      'Line 1: pick a **make** item. **Drawing Rev**: G1. **Drawing No.**: GUIDE323-DWG.',
      'POL: 1. Order Qty: 10. Remarks: GUIDE323 test line.',
      'Click **Save SO**.',
    ],
    see: [
      'The line has **no Drawing File box** and **no status tag** (no Unverified / Verified chip).',
      'Drawing Rev sits beside the Item Code; Drawing No. sits just under it on the same line.',
      'After Save the SO opens. The line shows the Drawing No. GUIDE323-DWG.',
    ],
  },
  {
    n: 2,
    title: 'The new Rev is in the Drawing Register — PDF Missing',
    where: 'Design › Drawing Register',
    shots: [
      { name: '02a-register-row', cap: 'Row 1: IN-SO-00027 · RVC-ITM-01/G1 · GUIDE323-DWG · ✕ Missing · UNVERIFIED (orange).', half: true },
      { name: '02b-register-menu', cap: 'The ⋯ menu: "✓ Verify…" is greyed with "Upload the drawing first".', half: true },
    ],
    doThis: [
      'Open **Design › Drawing Register**.',
      'Type the item code in the search box.',
      'Find the row for **<item>/G1**.',
      'Click **⋯** at the end of the row.',
    ],
    see: [
      'The row was added by the SO save. Nobody typed it in the register.',
      'Drawing No. **GUIDE323-DWG**, PDF **✕ Missing**, Drawing Rev Status **UNVERIFIED** in orange.',
      'Open Lines = 1, SO No. = your new SO.',
      'Menu: Open drawing · ⬆ Upload drawing… · ✓ Verify… (greyed, "**Upload the drawing first**") · Mark Obsolete…',
    ],
  },
  {
    n: 3,
    title: 'Home › Design checks',
    where: 'Home › Departments › Design',
    shots: [{ name: '03a-home-design', cap: 'Home › Design: 6. Drawing Revs to verify, 7. Open lines with no drawing PDF, 8. PDF replaced on a Verified drawing.' }],
    doThis: [
      'Click **Dashboard** (Home).',
      'In the left list under DEPARTMENTS click **Design**.',
      'Click **Show** on "**Open lines with no drawing PDF**".',
    ],
    see: [
      'Check **6. Drawing Revs to verify** and **7. Open lines with no drawing PDF** are listed with a count.',
      'Under Show, your SO line (<item>/G1) is in "Open lines with no drawing PDF".',
    ],
    note: 'The robot photographed the counts (3 and 38 on TEST) but did not open the Show list. Please check by hand that your SO line is in it.',
  },
  {
    n: 4,
    title: 'New Route Card — red message, Save is off',
    where: 'Planning › Route Card Master › New',
    shots: [{ name: '04a-rc-no-pdf', cap: 'New Route Card for RVC-ITM-01 / G1: red message, Save and Save & Submit are grey.' }],
    doThis: [
      'Open **Planning › Route Card Master** and click **+ Add Route Card**.',
      'Item Code: pick the same item.',
      'Drawing Rev: type **G1**. Wait a moment.',
    ],
    see: [
      'Red message: "**No drawing file for <item>/G1. Upload it in the Drawing Register first.**"',
      'Under it the link "**Click here to upload it**".',
      '**Save** and **Save & Submit** are grey. The bottom bar repeats the reason.',
    ],
  },
  {
    n: 5,
    title: 'Upload the PDF from the link',
    where: 'Drawing page (opens in a new tab)',
    shots: [
      { name: '05a-upload-dialog', cap: 'New tab: the drawing page with "Upload drawing of RVC-ITM-01/G1" already open.', half: true },
      { name: '05c-drawing-page-uploaded', cap: 'After upload: still UNVERIFIED, orange strip "Unverified — open the PDF, check it, then click Verify."', half: true },
    ],
    doThis: [
      'Click **Click here to upload it**. A new tab opens.',
      'In the pop-up, click **Choose File** and pick your PDF.',
      'Click **Upload drawing**.',
      'Leave this tab open.',
    ],
    see: [
      'The pop-up says the file goes on every SO / JWSO line, Route Card and Job Card of this Rev, and that Design then opens it and clicks Verify.',
      'After upload the page shows **✓ Verify…**, **⬆ Replace drawing…** and **Mark Obsolete…**.',
      'Status stays **UNVERIFIED** (orange). The orange strip says: open the PDF, check it, then click Verify.',
    ],
  },
  {
    n: 6,
    title: 'Back on the Route Card — save, submit, approve',
    where: 'Planning › Route Card Master',
    shots: [
      { crop: [0, 0.6], name: '06b-rc-ready', cap: 'No red message. Header shows Drawing GUIDE323-drawing-G1.pdf and "View drawing". One operation added.' },
      { name: '06d-rc-approve-dialog', cap: 'IN-RC-00030 Pending Approval → Approve → "Once approved, this card can be used for a Production Order."', half: true },
      { name: '06e-rc-approved', cap: 'IN-RC-00030 APPROVED.', half: true },
    ],
    doThis: [
      'Go back to the Route Card tab.',
      'Check the red message is gone and **View drawing** shows.',
      'Click **+ Add Operation**. Machine: pick one. Operation: Turning. Cycle Time: 5.',
      'Route Card Remarks: GUIDE323 test route card.',
      'Click **Save & Submit**.',
      'On the Route Card page click **Approve**, then **Approve** in the pop-up.',
    ],
    see: [
      'The red message has gone. In its place: the PDF name and **📎 View drawing**.',
      'Save and Save & Submit are now blue.',
      'After Save & Submit: **PENDING APPROVAL**. After Approve: **APPROVED**.',
    ],
    note: 'Check by hand: the message should go away by itself when you come back to the Route Card tab (no retyping). In the robot run it did not go away within 16 seconds, because the robot\'s browser never "returns" to a tab. A freshly opened New Route Card for the same Rev showed no message and View drawing (photo above).',
  },
  {
    n: 7,
    title: 'Approvals shows "Drawing to verify"',
    where: 'Home › Approvals',
    shots: [{ name: '07a-approvals', cap: 'Row 1: Drawing to verify · RVC-ITM-01/G1 · Raised by jinal · Action "Open drawing to verify". No tick box, no ✓ / ✗.' }],
    doThis: ['On Home click **Approvals** in the left list.', 'Find the row **Drawing to verify** for <item>/G1.'],
    see: [
      'Approval Type and Request: **Drawing to verify**. Document: <item>/G1.',
      'Action column: the button **Open drawing to verify** — not ✓ / ✗ buttons.',
      'The row has **no tick box** (it cannot be approved in bulk).',
    ],
  },
  {
    n: 8,
    title: '✓ Verify the drawing',
    where: 'Drawing page',
    shots: [
      { name: '08b-verify-dialog-before-tick', cap: 'Before the tick: ✓ Verify is pale (cannot be clicked).', half: true },
      { name: '08c-verify-dialog-ticked', cap: 'After the tick: ✓ Verify is blue.', half: true },
      { crop: [0, 0.45], name: '08d-verified', cap: 'VERIFIED (green). Details: Drawing No. GUIDE323-DWG · Verified On 27-11-2026 10:20 AM · Verified By jinal. Buttons now: Replace drawing…, ↺ Undo verify…, Mark Obsolete…' },
    ],
    doThis: [
      'Click **Open drawing to verify**. The drawing page opens.',
      'Click **✓ Verify…**.',
      'In the pop-up click **Open the PDF** and check Drawing No. and Rev.',
      'Tick **I opened the PDF and checked the Drawing No. and Rev match this record.**',
      'Click **✓ Verify**.',
    ],
    see: [
      'Pop-up shows **PDF: GUIDE323-drawing-G1.pdf**, who uploaded it and when.',
      '**✓ Verify** stays pale until you tick the box.',
      'After Verify: status **VERIFIED** in green, orange strip gone.',
      'Click **▸ Details**: Verified On and Verified By are filled.',
    ],
    note: '"Open the PDF" is a link but looks like plain grey text in the pop-up — easy to miss. It is there, just under the upload line.',
  },
  {
    n: 9,
    title: 'Item Master shows every Drawing Rev',
    where: 'Store › Item Master › item',
    shots: [{ name: '09a-item-drawing-revs', cap: 'Drawing Revs panel: RVC-ITM-01/G1 · GUIDE323-DWG · View drawing · VERIFIED · 27-11-2026 · jinal.' }],
    doThis: ['Open **Store › Item Master**.', 'Search the item and open it.', 'Look at the **Drawing Revs** panel.'],
    see: [
      'One row per Rev: Drawing Rev, Drawing No., PDF (**View drawing** or ✕ Missing), status, Verified On, Verified By.',
      'G1 shows GUIDE323-DWG, View drawing, **VERIFIED**.',
    ],
    note: 'This photo was taken after step 12 (the drawing was Verified again by then). Right after step 8 it shows the same row.',
  },
  {
    n: 10,
    title: 'Replace the PDF of a Verified drawing',
    where: 'Drawing page',
    shots: [
      { name: '10a-replace-dialog', cap: 'Orange text: "This drawing is Verified. After you save the new PDF it becomes Unverified and must be verified again."', half: true },
      { name: '10b-after-replace', cap: 'After Replace: UNVERIFIED again, orange strip back, Drawing History 2.', half: true },
    ],
    doThis: [
      'On the drawing page click **⬆ Replace drawing…**.',
      'New drawing file: pick your second PDF.',
      'Replace Reason: GUIDE323 new drawing v2 from customer.',
      'Click **Replace drawing**.',
    ],
    see: [
      'The pop-up warns in orange that the drawing **becomes Unverified**.',
      'The old file stays in the drawing\'s history.',
      'After saving: status **UNVERIFIED**, ✓ Verify… is back, Drawing History count went up by 1.',
    ],
  },
  {
    n: 11,
    title: 'Plan on an Unverified drawing — orange note, still saves',
    where: 'Planning › SO/JWSO Planning',
    shots: [
      { crop: [0, 0.5], name: '11f-plan-modal-recheck', cap: 'Create Plan pop-up, opened again after PLN-0023 was saved (Already Planned 9, To Plan 1): orange note "Drawing RVC-ITM-01/G1 is Unverified — Design has not checked the PDF yet."' },
      { name: '11e-plan-saved', cap: '"✓ Plan PLN-0023 saved for IN-SO-00027 Ln 1" — Next: Create Production Order.', half: true },
      { name: '11g-pro-form-unverified', cap: 'New Production Order on the same plan: the same orange note at the top.', half: true },
    ],
    doThis: [
      'Open the SO and click **Plan** (or Planning › SO/JWSO Planning and pick the SO).',
      'On the line click **⋯** › **Plan 10**.',
      'Fill Planned Start and End Date. Remarks: GUIDE323 test plan.',
      'Wait a few seconds, then click **Save Plan**.',
    ],
    see: [
      'The orange note "**Drawing <item>/G1 is Unverified — Design has not checked the PDF yet.**" at the top of the pop-up.',
      'Save Plan still works. Green message "Plan PLN-… saved".',
      'The New Production Order form shows the same orange note.',
    ],
    note: 'The note took several seconds to appear. The first photo, taken about 5 seconds after the pop-up opened, had no note; opening it again and waiting showed it (photo above). On TEST the item had 1 piece on the shelf, so Plan Qty came pre-filled as 9 with Reserve Qty 1. The plan was saved for 9.',
  },
  {
    n: 12,
    title: 'Verify again, then Production Order and Job Card — no note',
    where: 'Drawing page › Production',
    shots: [
      { crop: [0, 0.7], name: '12c-pro-form-no-warning', cap: 'New Production Order after Verify: no orange note. Plan PLN-0023, Route Card IN-RC-00030, PRO Qty 9.' },
      { name: '12d-pro-saved', cap: 'IN-PRO-00009 OPEN with Job Card IN-JC-26-00041.', half: true },
      { name: '12e-job-card', cap: 'Job Card IN-JC-26-00041: Drawing No. GUIDE323-DWG, Drawing Rev RVC-ITM-01/G1, the v2 PDF on the left.', half: true },
    ],
    doThis: [
      'Open the drawing again, click **✓ Verify…**, tick the box, click **✓ Verify**.',
      'Go back to Planning, line **⋯** › **PLN-… · Create Production Order**.',
      'Tick **Raw Material Available — In store**. Remarks: GUIDE323.',
      'Click **Save Production Order & Create JC**.',
      'On the PRO page click **Open Job Card**.',
    ],
    see: [
      'The Verify pop-up now names the new PDF (GUIDE323-drawing-G1-v2.pdf).',
      'The New Production Order form has **no orange note**.',
      'PRO saves and creates the Job Card. The Job Card shows Drawing No. **GUIDE323-DWG**, Drawing Rev and the PDF.',
    ],
  },
  {
    n: 13,
    title: 'Extra checks',
    where: 'Drawing page · Route Card · Drawing Register',
    shots: [
      { crop: [0.2, 0.8], name: '13a-undo-short-reason', cap: 'Undo verify with "abcd": red "Undo Reason is required (at least 5 characters)." The pop-up stays open.', half: true },
      { crop: [0, 0.6], name: '13b-rc-rev-not-in-register', cap: 'New Route Card, Rev G9: "RVC-ITM-01/G9 is not in the Drawing Register. Add it there with its drawing PDF first. Click here to add it"', half: true },
      { name: '13c-new-drawing-rev-prefilled', cap: '"Click here to add it" → new tab, New Drawing Rev pop-up with Item Code RVC-ITM-01 and Drawing Rev G9 filled in.', half: true },
      { crop: [0, 0.6], name: '13d-filter-pdf-missing', cap: 'Drawing Register, PDF = PDF Missing: "39 Drawing Revs · PDF Missing only". Status filter: Unverified / Verified / Obsolete.', half: true },
    ],
    doThis: [
      'Drawing page › **↺ Undo verify…** › type "abcd" › click **↺ Undo verify**. Then **Cancel**.',
      'New Route Card › same item › Drawing Rev **G9** (a Rev that does not exist).',
      'Click **Click here to add it**. Look at the new tab, then close it **without saving**.',
      'Drawing Register › PDF box › **PDF Missing**. Then status box › **Verified**.',
    ],
    see: [
      'Undo verify refuses a reason shorter than 5 letters.',
      'Rev not in register: red message with **Click here to add it**; Save stays grey.',
      'The new tab opens **New Drawing Rev** with Item and Rev already filled.',
      'The PDF filter shows only ✕ Missing rows; the status filter shows only that status.',
    ],
  },
];

export const problems = `
<h2>Problems found</h2>
<p>No step was blocked. Everything in steps 1–13 worked as described. Four small points to check by hand:</p>
<table class="t">
<tr><th style="width:26px">#</th><th style="width:70px">Step</th><th>What the screen showed</th><th style="width:120px">Kind</th></tr>
<tr><td>1</td><td>6</td><td>After uploading the PDF in the other tab, the red message on the open New Route Card was still there 16 seconds later. The page is built to clear it when you come back to the tab; the robot's browser does not "come back" the way a person does. A freshly opened New Route Card showed no message and View drawing.</td><td>Not proven — check by hand</td></tr>
<tr><td>2</td><td>11</td><td>The orange "Unverified" note in the Create Plan pop-up came several seconds late. A photo at about 5 seconds had no note; after reopening and waiting 15 seconds it was there. A fast user may save before seeing it.</td><td>Small — timing</td></tr>
<tr><td>3</td><td>8</td><td>"Open the PDF" in the Verify pop-up is a link, but it looks like plain grey text.</td><td>Small — look</td></tr>
<tr><td>4</td><td>3</td><td>The robot saw the Design checks with counts (Drawing Revs to verify 3, Open lines with no drawing PDF 38) but did not open the list to see the GUIDE323 line in it.</td><td>Not checked</td></tr>
</table>
`;

export const data = `
<h2 style="margin-top:20px">Test data created (TEST only)</h2>
<table class="t">
<tr><th>What</th><th>Number</th><th>How to find it</th></tr>
<tr><td>Sales Order</td><td><b>IN-SO-00027</b></td><td>Customer Nova Precision Industries, Client PO No. GUIDE323-01, line remark "GUIDE323 test line"</td></tr>
<tr><td>Item + Drawing Rev</td><td><b>RVC-ITM-01 / G1</b></td><td>Drawing No. GUIDE323-DWG; PDFs GUIDE323-drawing-G1.pdf, then GUIDE323-drawing-G1-v2.pdf; status Verified</td></tr>
<tr><td>Route Card</td><td><b>IN-RC-00030</b></td><td>Approved; remarks "GUIDE323 test route card"</td></tr>
<tr><td>Plan</td><td><b>PLN-0023</b></td><td>Plan Qty 9; remarks "GUIDE323 test plan"</td></tr>
<tr><td>Production Order</td><td><b>IN-PRO-00009</b></td><td>PRO Qty 9; remarks "GUIDE323 test production order"</td></tr>
<tr><td>Job Card</td><td><b>IN-JC-26-00041</b></td><td>Open, 9 pieces, nothing logged</td></tr>
</table>
<p style="font-size:9.5pt;color:#555">Not saved: the Rev G9 pop-up (step 13) was closed without saving; Undo verify was cancelled.</p>
`;
