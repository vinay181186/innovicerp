// ADR-219 CASE 2 — BUILD the chain. TEST STACK ONLY.
//
// Creates a brand-new job-work chain on https://innovic-erp.pages.dev and leaves
// it in exactly the state Case 2 needs:
//
//   item + Route Card carrying ONE outsource op → SO 10 → Plan → Production
//   Order → Job Card → auto JW PR → JW PO (10) → outward DC for 5 → GRN
//   receives those 5 → Incoming QC: 0 accepted, 5 deviated → auto deviation
//   → disposed "Return to Vendor" for 5 → STOP.
//
//   fresh still owed = 5   ·   waiting to go back = 5   ·   no return challan.
//
// WHY A ROUTE CARD. The Planning "Plan N" box now always saves the plan with
// `opsSource: 'route_card'` (so-planning/create-plan-modal.tsx) and no longer
// offers an editable op list, and the Production Order screen's operations panel
// is read-only by design. The Route Card is therefore the ONLY author of an
// outsource operation (ADR-170 / 204 / 218). The first version of this spec was
// written against the older behaviour and failed waiting for an ops table that
// no longer appears.
//
// THE ROUTE-CARD TRAP (ADR-218). The card must carry RM Grade and RM Size, or
// Create Production Order refuses the plan with "This plan has no raw material —
// fill RM Grade and RM Size on the item's Route Card…". The plan reads both off
// the card when it is created, which is why the card is built first.
//
// Every typed value carries ZZ-A219A- so these rows are obviously test rows and
// cannot be confused with the Case 1 chain (ZZ-A219B-).
//
// Resumable: what has been built is recorded in
// apps/web/.playwright/adr219a-state-v2.json, so a re-run skips finished steps.
// Delete that file to build a brand-new chain.
//
// Run from apps/web/:
//   npx playwright test --config=playwright.pages.config.ts \
//     e2e/adr219-case2-flow-build.spec.ts --reporter=list

import { expect, test, type Page } from '@playwright/test';
import { clickRowMenuItem, findRowWithMenuItem, planningLineRows } from './row-menu';
import {
  apiGet,
  assertTestStack,
  CLIENT_SEARCH,
  type JcOpApi,
  log,
  type NcApi,
  norm,
  ORDER_QTY,
  pickFirst,
  pickFromCombo,
  poFromList,
  readState,
  reCode,
  saveState,
  SEND_QTY,
  shot,
  TAG,
  today,
  VENDOR_CODE,
} from './adr219-case2-chain';

test.describe.configure({ mode: 'serial' });

/** The one action an outsource op offers first is rendered as a plain button
 *  beside the row; the rest sit in that row's ⋯ (jc-ops-table-row.tsx). Try the
 *  button, then the menu, so the step does not care which it is today. */
async function clickOpAction(page: Page, name: RegExp): Promise<string> {
  const btn = page.getByRole('button', { name }).first();
  if (await btn.count()) {
    const label = (await btn.innerText()).trim();
    await btn.click();
    return label;
  }
  const rows = page.locator('tbody tr').filter({ has: page.getByRole('button', { name: /actions/i }) });
  const row = await findRowWithMenuItem(page, rows, name);
  expect(row, `no operation offers "${String(name)}" as a button or a ⋯ item`).toBeTruthy();
  await clickRowMenuItem(page, row!, name);
  return '(from the ⋯ menu)';
}

test('A0 - guard: this is the TEST stack', async ({ page }) => {
  test.setTimeout(180_000);
  const api = await assertTestStack(page);
  const s = readState();
  const stamp = s.stamp ?? String(Date.now()).slice(-9);
  log(`api base: ${api} · stamp: ${stamp}`);
  saveState({ apiBase: api, stamp });
});

test('A1 - a brand-new item and its Route Card with ONE outsource op', async ({ page }) => {
  test.setTimeout(900_000);
  let s = readState();
  const stamp = s.stamp!;
  expect(stamp, 'A0 must have run').toBeTruthy();

  // ── the item. Brand new, so this chain never touches an existing master and
  //    its Route Card is ours to write. ──
  if (!s.itemCode) {
    const code = `${TAG}P${stamp}`;
    await page.goto('/items/new', { waitUntil: 'domcontentloaded' });
    await page.locator('#code').waitFor({ timeout: 90_000 });
    await page.locator('#code').fill(code);
    await page.locator('#name').fill(`${TAG}ADR-219 Case 2 test part`);
    await page
      .locator('#description')
      .fill(`${TAG}created by the ADR-219 Case 2 e2e run — safe to delete`);
    await page.locator('#material').fill(`${TAG}EN24`);
    await page.locator('#uom').selectOption('NOS');
    await page.locator('#itemType').selectOption('component');
    await page.locator('#procurementType').selectOption('make');
    await shot(page, 'a1a-item-form');
    await page.getByRole('button', { name: /^Save Item$/ }).click();
    await page.waitForURL((u) => !/items\/new/.test(u.pathname), { timeout: 120_000 });
    await page.waitForTimeout(2500);
    s = saveState({ itemCode: code, itemUrl: page.url() });
    log(`item created: ${code} (${page.url()})`);
  }
  const itemCode = s.itemCode!;

  // ── its Route Card: ONE outsourced operation, on the standing E2E vendor. ──
  if (!s.rcCode) {
    await page.goto('/route-cards/new', { waitUntil: 'domcontentloaded' });
    await page.locator('#rc-item').waitFor({ timeout: 90_000 });
    await pickFromCombo(page, 'rc-item', itemCode, reCode(itemCode));
    await page.waitForTimeout(1500);

    // ADR-218 — without RM Grade / RM Size here, Create Production Order
    // refuses the plan later ("This plan has no raw material…"). Master-only
    // pickers, so take whatever the masters offer.
    const grade = await pickFirst(page, page.locator('#rc-rm-grade'), 'a');
    const size = await pickFirst(page, page.locator('#rc-rm-size'), '');
    log(`route card raw material: grade "${grade}" · size "${size}"`);

    await page
      .locator('#rc-remarks')
      .fill(`${TAG}ADR-219 Case 2 route card — safe to cancel`)
      .catch(() => {});

    const opName = `${TAG}HEAT TREATMENT`;
    await page.getByRole('button', { name: /\+ Outsourced op/ }).click();
    await page.waitForTimeout(800);
    const opRow = page.locator('table tbody tr').filter({ hasText: /OSP/ }).first();
    await opRow.getByPlaceholder('Coating / Painting / HT…').fill(opName);
    await pickFirst(page, page.locator('#rc-vend-0'), VENDOR_CODE);
    await page.waitForTimeout(800);
    await shot(page, 'a1b-route-card-form');

    const save = page.getByRole('button', { name: /^Save Route Card$/ }).last();
    await expect(save, 'Save on the Route Card form').toBeEnabled({ timeout: 60_000 });
    await save.click();
    await page.waitForURL((u) => !/route-cards\/new/.test(u.pathname), { timeout: 180_000 });
    await page.waitForTimeout(3000);
    await shot(page, 'a1c-route-card-saved');
    const body = await norm(page);
    const rc = /IN-RC-\d+/.exec(body)?.[0];
    expect(rc, `no Route Card code after save — page said: ${body.slice(0, 400)}`).toBeTruthy();
    s = saveState({ rcCode: rc!, rcUrl: page.url(), opName });
    log(`route card created: ${rc} with one outsource op "${opName}" on ${VENDOR_CODE}`);
  }
  expect(readState().rcCode, 'the route card exists').toMatch(/IN-RC-\d+/);
});

test('A2 - Sales Order for 10 on that item', async ({ page }) => {
  test.setTimeout(600_000);
  const s = readState();
  if (s.soCode) {
    log(`A2 skipped — SO already built: ${s.soCode}`);
    return;
  }
  const itemCode = s.itemCode!;
  const stamp = s.stamp!;
  expect(itemCode, 'A1 must have run').toBeTruthy();

  await page.goto('/sales-orders/new', { waitUntil: 'domcontentloaded' });
  const client = page.getByPlaceholder(/Type customer code or name/i).first();
  await client.waitFor({ state: 'visible', timeout: 90_000 });
  await pickFirst(page, client, CLIENT_SEARCH);

  const clientPo = `${TAG}CPO-${stamp}`;
  await page.locator('#clientPoNo').fill(clientPo);
  const internalSoNo = `SO-ZZ-A219A-${stamp}`;
  await page.locator('#internalSoNo').fill(internalSoNo);

  // One line: our item, qty 10, Rev A, a rate so the order has a value.
  //
  // The form OPENS with one blank line already. Clicking "Add Line" first left a
  // second, empty one behind and the server rightly refused the save with
  // "Line 2: pick an Item Code from Item Master." Only add a line if there is
  // genuinely none — this was a fault in the test, not in the app.
  if ((await page.locator('#soln-ic-0').count()) === 0) {
    await page.getByRole('button', { name: /Add Line/i }).first().click();
    await page.waitForTimeout(800);
  }
  await pickFirst(page, page.locator('#soln-ic-0'), itemCode);
  await page.getByLabel('Drawing Rev, line 1', { exact: true }).fill('A');
  await page.getByPlaceholder('Qty', { exact: true }).first().fill(String(ORDER_QTY));
  await page
    .getByPlaceholder('₹ Rate', { exact: true })
    .first()
    .fill('10')
    .catch(() => {});
  await page.waitForTimeout(500);
  await shot(page, 'a2-so-form');

  await page.getByRole('button', { name: /^Save SO$/ }).click();
  await page.waitForURL((u) => !/\/sales-orders\/new/.test(u.pathname), { timeout: 120_000 });
  await page.waitForTimeout(3000);
  await shot(page, 'a2-so-saved');

  const body = await norm(page);
  const code = /IN-SO-\d+/.exec(body)?.[0];
  expect(code, `no IN-SO-… on ${page.url()} — body: ${body.slice(0, 400)}`).toBeTruthy();
  log(`SO ${code} (Internal ${internalSoNo}, Client PO ${clientPo})`);
  saveState({ soCode: code!, soUrl: page.url(), internalSoNo });
});

test('A3 - Plan 10 → Production Order → Job Card with the outsource op', async ({ page }) => {
  test.setTimeout(1_500_000);
  let s = readState();
  expect(s.soCode, 'A2 must have run').toBeTruthy();

  // ── the plan. "Plan N" in the line's ⋯ saves a route-card plan and closes;
  //    there is no op list to edit here any more. ──
  if (!s.planCode) {
    await page.goto('/planning', { waitUntil: 'domcontentloaded' });
    await page.getByPlaceholder(/Search SO/i).first().waitFor({ timeout: 90_000 });
    await page.getByPlaceholder(/Search SO/i).first().fill(s.soCode!);
    await page.getByText(s.soCode!, { exact: true }).first().waitFor({ timeout: 90_000 });
    await page.getByText(s.soCode!, { exact: true }).first().click();
    await page.waitForTimeout(2500);

    const rows = planningLineRows(page);
    await rows.first().waitFor({ state: 'visible', timeout: 90_000 });
    const row = await findRowWithMenuItem(page, rows, /^Plan \d/);
    expect(row, 'a Planning line must offer "Plan N" in its ⋯').toBeTruthy();
    await clickRowMenuItem(page, row!, /^Plan \d/);

    await page.locator('#create-plan-qty').waitFor({ state: 'visible', timeout: 90_000 });
    await page.locator('#create-plan-qty').fill(String(ORDER_QTY));
    await page
      .locator('#create-plan-remark')
      .fill(`${TAG}ADR-219 Case 2 plan`)
      .catch(() => {});
    await page.waitForTimeout(500);
    await shot(page, 'a3a-create-plan');
    await page.getByRole('button', { name: /^Save Plan$/ }).click();
    await page.waitForTimeout(7000);
    await shot(page, 'a3b-plan-saved');
    const body = await norm(page);
    const planCode = /PLN-\d+/.exec(body)?.[0];
    expect(planCode, `no plan code after Save Plan — page said: ${body.slice(0, 400)}`).toBeTruthy();
    s = saveState({ planCode: planCode! });
    log(`plan created: ${planCode}`);
  }

  // ── the Production Order, which raises the Job Card. ──
  if (!s.proCode) {
    await page.goto('/production-orders/new', { waitUntil: 'domcontentloaded' });
    await page.locator('#po-plan').waitFor({ timeout: 90_000 });
    await pickFromCombo(page, 'po-plan', s.planCode!, reCode(s.planCode!));
    await page.waitForTimeout(4000);

    // The Route Card select enables once the plan is picked. A brand-new item
    // has exactly one card — ours.
    const rcSel = page.locator('#po-route-card');
    await expect(rcSel, 'the Route Card select must enable once the plan is picked').toBeEnabled({
      timeout: 90_000,
    });
    const values = await rcSel
      .locator('option')
      .evaluateAll((els) => els.map((e) => (e as HTMLOptionElement).value).filter(Boolean));
    expect(values.length, 'a Route Card is offered for this plan').toBeGreaterThan(0);
    await rcSel.selectOption(values[0]!);
    await page.waitForTimeout(2000);

    await page.locator('#po-order-qty').fill(String(ORDER_QTY));
    await page.locator('#po-target-date').fill(today());
    await page
      .locator('#po-remarks')
      .fill(`${TAG}ADR-219 Case 2 production order`)
      .catch(() => {});
    const rm = page.locator('#po-rm-available');
    if (!(await rm.isChecked())) await rm.check();
    await page.waitForTimeout(800);
    await shot(page, 'a3c-production-order');

    const save = page.getByRole('button', { name: /Save Production Order & Create JC/i });
    // If this is disabled the screen says why right beside it — usually the
    // ADR-218 raw-material refusal, which means the Route Card is missing RM
    // Grade / RM Size.
    const why = (await norm(page)).match(/This plan has no raw material[^.]*\./)?.[0] ?? '';
    await expect(save, `Save on the Production Order form. Screen says: ${why}`).toBeEnabled({
      timeout: 60_000,
    });
    await save.click();
    await page.waitForURL(/production-orders\/[0-9a-f-]{36}/, { timeout: 240_000 });
    await page.waitForTimeout(5000);
    await shot(page, 'a3d-production-order-saved');
    const body = await norm(page);
    const pro = /IN-PRO-\d+/.exec(body)?.[0] ?? /PRO-\d+/.exec(body)?.[0] ?? '';
    s = saveState({ proCode: pro, proUrl: page.url() });
    log(`production order created: ${pro || '(code not on the page)'}`);
  }

  // ── the Job Card it raised. Taken off the Production Order's own link, so no
  //    list search can land on the wrong row. ──
  if (!s.jcUrl) {
    await page.goto(s.proUrl!, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(5000);
    const jcLink = page.locator('a[href*="/job-cards/"]').first();
    await expect(jcLink, 'the Production Order must link to its Job Card').toBeVisible({
      timeout: 120_000,
    });
    const href = (await jcLink.getAttribute('href')) ?? '';
    const jcCode = /IN-JC-\d{2}-\d+/.exec(await norm(page))?.[0] ?? '';
    expect(jcCode, 'the Production Order names its Job Card').toMatch(/IN-JC-\d{2}-\d+/);
    s = saveState({
      jcCode,
      jcUrl: new URL(href, 'https://innovic-erp.pages.dev').toString(),
    });
    log(`job card: ${jcCode} (${s.jcUrl})`);
  }

  // The operation really is an OUTSOURCE op — otherwise the whole case is
  // meaningless, and nothing downstream would say so clearly.
  const ops = await apiGet<JcOpApi[]>(
    page,
    '/op-entry/jc-ops?jobCardCode=' + encodeURIComponent(s.jcCode!),
  );
  log(
    'ops: ' +
      ops
        .map((o) => `Op${o.opSeq} ${o.operation} [${o.opType}] readyToSend=${o.readyToSendQty}`)
        .join(' ;; '),
  );
  const osp = ops.filter((o) => o.opType === 'outsource');
  expect(osp.length, 'the job card carries exactly one outsource operation').toBe(1);
  expect(
    osp[0]!.operation,
    'the outsource operation is the one the Route Card named',
  ).toContain(TAG);
});

test('A4 - job-work PO for 10 from the auto JW PR, then approve it', async ({ page }) => {
  test.setTimeout(900_000);
  const s = readState();
  if (s.poCode && s.poId) {
    log(`A4 skipped — PO already built: ${s.poCode}`);
    return;
  }
  expect(s.jcUrl, 'A3 must have run').toBeTruthy();

  // "Gen PO" on the outsource op goes to the from-PR form with the auto job-work
  // PR already chosen — the only route that keeps the PO line tied to the
  // operation, which every later guard depends on.
  await page.goto(s.jcUrl!, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(7000);
  await shot(page, 'a4a-jc-ops');
  const label = await clickOpAction(page, /Gen PO/);
  log(`pressed "${label}" on the outsource operation`);
  await expect(page).toHaveURL(/purchase-orders\/from-pr\?prId=/, { timeout: 120_000 });

  await page.locator('#pof-code').waitFor({ timeout: 90_000 });
  await expect(page.locator('#pof-code')).not.toHaveValue('', { timeout: 90_000 });
  await expect(page.getByLabel('Item Code, line 1', { exact: true })).not.toHaveValue('', {
    timeout: 90_000,
  });
  await page.waitForTimeout(2500);

  const poType = await page.locator('#pof-type').inputValue();
  log(`from-PR form: poType=${poType}`);
  const vendorBox = await page.locator('#pof-vendor').inputValue();
  log(`from-PR form: vendor box = "${vendorBox}"`);
  if (!vendorBox.includes(VENDOR_CODE)) {
    await pickFromCombo(page, 'pof-vendor', VENDOR_CODE, new RegExp(VENDOR_CODE));
  }
  await page.locator('#pof-delivery-days').fill('14');
  const qtyBox = page.getByLabel('Qty, line 1', { exact: true });
  log(`from-PR form: line qty = "${await qtyBox.inputValue()}"`);
  await qtyBox.fill(String(ORDER_QTY));
  const rate = page.getByLabel('Rate, line 1', { exact: true });
  if (!(await rate.inputValue()) || Number(await rate.inputValue()) === 0) await rate.fill('50');
  await page
    .locator('#pof-remarks')
    .fill(`${TAG}ADR-219 Case 2 — job-work order, 10 ordered — safe to cancel`);
  await shot(page, 'a4b-po-form');

  const save = page.locator('button.pof-btn-go');
  const foot = await page
    .locator('.pof-foot-msg, .pof-foot-hint')
    .first()
    .innerText()
    .catch(() => '');
  await expect(save, `Save on the PO form; footer says: ${foot}`).toBeEnabled({ timeout: 60_000 });
  await save.click();
  await expect(page).toHaveURL(/purchase-orders\/[0-9a-f-]{36}$/, { timeout: 240_000 });
  const poId = /purchase-orders\/([0-9a-f-]{36})/.exec(page.url())![1]!;
  await page.waitForTimeout(5000);
  const poCode = /IN-[A-Z]*PO-\d+(?:\/R\d+)?/.exec(await norm(page))?.[0];
  expect(poCode, 'PO code on the detail page').toBeTruthy();
  await shot(page, 'a4c-po-saved');

  // Approve: material cannot leave against a draft order.
  const badge = page.locator('.panel-hdr .badge').first();
  await expect(badge).toBeVisible({ timeout: 90_000 });
  if ((await badge.innerText()).trim().toLowerCase() === 'draft') {
    await page.getByRole('button', { name: /^Approve$/ }).click();
    await page.getByRole('button', { name: 'Approve PO' }).click();
    await expect(page.locator('.panel-hdr .badge').first()).toHaveText(/open/i, {
      timeout: 120_000,
    });
  }
  log(
    `JW PO ${poCode} — status ${(await page.locator('.panel-hdr .badge').first().innerText()).trim()}`,
  );
  await shot(page, 'a4d-po-approved');
  saveState({ poId, poCode: poCode! });
});

test('A5 - outward Delivery Challan for 5 of the 10', async ({ page }) => {
  test.setTimeout(900_000);
  const s = readState();
  if (s.dcCode) {
    log(`A5 skipped — DC already built: ${s.dcCode}`);
    return;
  }
  const poId = s.poId!;
  expect(poId, 'A4 must have run').toBeTruthy();

  // ?poId= is exactly where the op card's "Gen DC" link points.
  await page.goto(`/delivery-challans/new?poId=${poId}`, { waitUntil: 'domcontentloaded' });
  await page.locator('#dc-code').waitFor({ timeout: 120_000 });
  await expect(page.locator('#dc-code')).not.toHaveValue('', { timeout: 120_000 });
  await page.locator('#dc-transport').fill(`${TAG}Shree Ganesh Roadlines`);
  await page.locator('#dc-vehicle-no').fill('GJ-23-ZZ-0001');

  const qtyBoxes = page.locator('table.innovic-table input[type="number"]');
  await expect(qtyBoxes).toHaveCount(1, { timeout: 120_000 });
  // The allowance BEFORE anything has gone out — expected 10, the whole order.
  // Worth logging: PROOF 3 later asserts it has dropped to 5 and no further.
  const lineText = (await page.locator('table.innovic-table tbody tr').first().innerText())
    .replace(/\s+/g, ' ')
    .trim();
  log(`before any send, the line reads: ${lineText}`);
  await qtyBoxes.first().fill(String(SEND_QTY));
  const material = page.locator('table.innovic-table input.innovic-input:not([type])').first();
  if (await material.count()) await material.fill(`${TAG}EN24`);
  await shot(page, 'a5-dc-form');

  const save = page.getByRole('button', { name: /Save DC/ });
  await expect(save).toBeEnabled({ timeout: 120_000 });
  await save.click();
  await expect(page).toHaveURL(/delivery-challans\/[0-9a-f-]{36}$/, { timeout: 240_000 });
  const dcId = /delivery-challans\/([0-9a-f-]{36})/.exec(page.url())![1]!;
  await page.waitForTimeout(4000);
  const dcCode = /IN-DC-\d+(?:\/R\d+)?/.exec(await norm(page))?.[0];
  expect(dcCode, 'DC code on the detail page').toBeTruthy();
  log(`outward DC ${dcCode} — ${SEND_QTY} of ${ORDER_QTY} sent`);
  await shot(page, 'a5-dc-saved');
  saveState({ dcId, dcCode: dcCode! });
});

test('A6 - GRN receives the 5 back', async ({ page }) => {
  test.setTimeout(900_000);
  const s = readState();
  if (s.grnCode) {
    log(`A6 skipped — GRN already built: ${s.grnCode}`);
    return;
  }
  const poCode = s.poCode!;
  const dcCode = s.dcCode!;
  expect(dcCode, 'A5 must have run').toBeTruthy();

  await page.goto('/goods-receipt-notes/new', { waitUntil: 'domcontentloaded' });
  const typeSel = page.locator('#grnInwardType');
  await expect(typeSel).toBeVisible({ timeout: 120_000 });
  await typeSel.selectOption('job_work_return');
  await expect(page.locator('#jwpoId')).toBeVisible({ timeout: 60_000 });
  await page.waitForTimeout(2000);
  await pickFromCombo(page, 'jwpoId', poCode, reCode(poCode));
  await pickFromCombo(page, 'dcId', dcCode, reCode(dcCode));

  // The GRN lines table labels this box "Received, line N" (grn-lines-table.tsx).
  const line1 = page.getByLabel('Received, line 1', { exact: true });
  await line1.waitFor({ state: 'visible', timeout: 120_000 });
  log(`GRN prefilled Received line 1 = "${await line1.inputValue()}"`);
  await line1.fill(String(SEND_QTY));
  await page
    .locator('#dcRemarks')
    .fill(`${TAG}ADR-219 Case 2 — all ${SEND_QTY} back from the vendor`)
    .catch(() => {});
  await shot(page, 'a6-grn-form');

  await page.getByRole('button', { name: /Save GRN/ }).click();
  await expect(page).toHaveURL(/goods-receipt-notes\/[0-9a-f-]{36}$/, { timeout: 240_000 });
  const grnId = /goods-receipt-notes\/([0-9a-f-]{36})/.exec(page.url())![1]!;
  await page.waitForTimeout(4000);
  const grnCode = /IN-GRN-\d+/.exec(await norm(page))?.[0];
  expect(grnCode, 'GRN code on the detail page').toBeTruthy();
  log(`GRN ${grnCode} — ${SEND_QTY} received`);
  await shot(page, 'a6-grn-saved');
  saveState({ grnId, grnCode: grnCode! });
});

test('A7 - Incoming QC: 0 accepted, all 5 deviated → deviation raised', async ({ page }) => {
  test.setTimeout(900_000);
  let s = readState();
  const grnCode = s.grnCode!;
  expect(grnCode, 'A6 must have run').toBeTruthy();

  // ── the inspection. Inspect opens a popup OVER the queue now
  //    (incoming-qc-inspect-modal.tsx); the fields read "Accepted (max N)" and
  //    "Deviated". ──
  if (!s.qcDone) {
    await page.goto(`/incoming-qc?search=${encodeURIComponent(grnCode)}`, {
      waitUntil: 'domcontentloaded',
    });
    const row = page.locator('tbody tr').filter({ hasText: grnCode }).first();
    await row.waitFor({ state: 'visible', timeout: 180_000 });
    log(`Incoming QC pending row: ${(await row.innerText()).replace(/\s+/g, ' ').trim()}`);
    await shot(page, 'a7a-iqc-list');

    await clickRowMenuItem(page, row, /^Inspect/);
    const dialog = page.getByRole('dialog').first();
    await dialog.waitFor({ state: 'visible', timeout: 90_000 });
    await page.waitForTimeout(2000);

    // "Inspected By" opens prefilled with the signed-in user; only pick when it
    // is blank (a typed name is what the record keeps).
    const qcBy = dialog.getByPlaceholder(/Select QC person/).first();
    if ((await qcBy.inputValue()).trim() === '') await pickFirst(page, qcBy, '');

    const accBox = dialog
      .locator('.form-grp')
      .filter({ hasText: /^Accepted/ })
      .locator('input')
      .first();
    const rejBox = dialog
      .locator('.form-grp')
      .filter({ hasText: /^Deviated/ })
      .locator('input')
      .first();
    await accBox.fill('0');
    await rejBox.fill(String(SEND_QTY));
    await dialog
      .getByPlaceholder(/Observations/)
      .fill(`${TAG}all ${SEND_QTY} fail — to go back to the vendor`);
    await shot(page, 'a7b-iqc-form');
    await dialog.getByRole('button', { name: /Submit Inspection/i }).click();
    await page.waitForTimeout(3000);
    const alert = dialog.getByRole('alert');
    if (await alert.count()) {
      const t = (await alert.first().innerText().catch(() => '')).trim();
      if (t) throw new Error('Incoming QC refused: ' + t);
    }
    await dialog.waitFor({ state: 'hidden', timeout: 240_000 });
    await page.waitForTimeout(2500);
    await shot(page, 'a7c-iqc-done');
    s = saveState({ qcDone: true });
    log(`incoming QC done: 0 accepted, ${SEND_QTY} deviated`);
  }

  // ── the deviation the reject raised, found by our job card. ──
  if (!s.ncCode) {
    await page.goto(`/nc-register?search=${encodeURIComponent(s.jcCode!)}`, {
      waitUntil: 'domcontentloaded',
    });
    const pat = new RegExp('NC-AUTO-' + s.jcCode!.replace(/-/g, '\\-') + '-Op([0-9]+)-[0-9]+', 'i');
    const cell = page.getByText(pat).first();
    await cell.waitFor({ timeout: 180_000 });
    await shot(page, 'a7d-nc-list');
    const code = pat.exec(await cell.innerText())![0];
    s = saveState({ ncCode: code });
    log(`deviation raised: ${code}`);
  }
  if (!s.ncUrl) {
    await page.goto(`/nc-register?search=${encodeURIComponent(s.ncCode!)}`, {
      waitUntil: 'domcontentloaded',
    });
    const cell = page.getByText(s.ncCode!, { exact: false }).first();
    await cell.waitFor({ timeout: 120_000 });
    await cell.click();
    await expect(page).toHaveURL(/nc-register\/[0-9a-f-]{36}/, { timeout: 120_000 });
    s = saveState({
      ncUrl: page.url(),
      ncId: /nc-register\/([0-9a-f-]{36})/.exec(page.url())![1]!,
    });
  }
  expect(readState().ncCode, 'the deviation exists').toBeTruthy();
});

test('A8 - dispose the deviation as Return to Vendor for 5 (NO return challan)', async ({
  page,
}) => {
  test.setTimeout(900_000);
  const s = readState();
  const ncUrl = s.ncUrl!;
  expect(ncUrl, 'A7 must have run').toBeTruthy();

  if (!s.disposed) {
    await page.goto(ncUrl, { waitUntil: 'domcontentloaded' });
    const dispose = page.getByRole('button', { name: /Dispose/ }).first();
    await dispose.waitFor({ timeout: 120_000 });
    await dispose.click();
    await page.locator('#dispAction').waitFor({ state: 'visible', timeout: 90_000 });
    const offered = (
      await page
        .locator('#dispAction option')
        .evaluateAll((els) => els.map((e) => (e as HTMLOptionElement).value))
    ).filter(Boolean);
    log(`dispose actions offered: ${offered.join(', ')}`);
    expect(
      offered,
      'Return to Vendor must be offered — the material came from a vendor',
    ).toContain('return_to_vendor');
    await page.locator('#dispAction').selectOption('return_to_vendor');
    await page.locator('#dispQty').fill(String(SEND_QTY));
    await page
      .locator('#dispRemarks')
      .fill(`${TAG}ADR-219 Case 2 — send all ${SEND_QTY} back to the vendor`);
    await shot(page, 'a8a-dispose-form');
    await page.getByRole('button', { name: /^Save Disposition$/ }).click();
    for (let i = 0; i < 40; i += 1) {
      await page.waitForTimeout(3000);
      if (!(await page.locator('#dispAction').count())) break;
    }
    await page.waitForTimeout(2000);
    saveState({ disposed: true });
  }

  await page.goto(ncUrl, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('.panel-hdr .badge').first()).toBeVisible({ timeout: 120_000 });
  await page.waitForTimeout(2000);
  await shot(page, 'a8b-nc-disposed');

  // The end state, in numbers, read off the API the screens themselves read.
  const nc = await apiGet<NcApi>(page, '/nc-register/' + s.ncId);
  log(
    `${nc.code}: status=${nc.status} disposition=${nc.disposition} rejected=${Number(nc.rejectedQty)} ` +
      `cleared=${Number(nc.clearedQty)} failed=${Number(nc.failedQty)} ` +
      `challan=${nc.deliveryChallanId ?? 'none'} poCode=${nc.poCode ?? '—'} ` +
      `sentOnDc=${nc.sourceDeliveryChallanCode ?? '—'}`,
  );
  expect(nc.disposition, 'the deviation is decided "return to vendor"').toBe('return_to_vendor');
  expect(nc.status, 'the deviation is disposed').toBe('disposed');
  expect(Number(nc.rejectedQty), `the deviation is for ${SEND_QTY} pcs`).toBe(SEND_QTY);
  expect(nc.deliveryChallanId, 'NO return challan has been raised — that is the point').toBeFalsy();

  const po = await poFromList(page, s.poCode!);
  log(
    `END STATE ${po.code}: type=${po.poType} status=${po.status} ` +
      `sent ${po.dcSentQty}/${po.totalQty} · Return Challan Pending ${po.rtvAwaitingChallanQty ?? 0}`,
  );
  expect(po.totalQty, 'ordered 10').toBe(ORDER_QTY);
  expect(po.dcSentQty, `sent ${SEND_QTY}, so fresh still owed = ${SEND_QTY}`).toBe(SEND_QTY);
  expect(po.rtvAwaitingChallanQty ?? 0, `waiting to go back = ${SEND_QTY}`).toBe(SEND_QTY);
});

test('A9 - chain summary', async () => {
  const s = readState();
  log('──── ADR-219 Case 2 chain (ZZ-A219A-) ────');
  for (const k of [
    'itemCode',
    'rcCode',
    'soCode',
    'internalSoNo',
    'planCode',
    'proCode',
    'jcCode',
    'poCode',
    'dcCode',
    'grnCode',
    'ncCode',
  ] as const) {
    log(`${k}: ${s[k] ?? '(missing)'}`);
  }
  expect(s.disposed, 'the whole chain must be built').toBe(true);
});
