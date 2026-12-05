// Customer Material Issue register columns (ADR-199 fit table, table standard
// 2026-10-01). Split out of party-material-issue-view.tsx to keep every file
// under the 400-line rule.
//
// TWO different items sit on every row and must never be swapped (see the long
// note on partyMaterialIssueSchema in packages/shared):
//   · "Item Code" / "Item Name" = OUR produced part off the job card
//     (jcItemCode / REV / jcItemName).
//   · "Customer RM" = the CLIENT'S supplied stock this issue debits
//     (rmItemCode ?? partyMaterialCodeText — the <item>-RM code, never PM-####).
// Both are kept visible so no fact the old table showed is lost; the fit engine
// drops the rightmost into ▸ when the screen is narrow. Remarks lives in the ▸
// expand (party-material-issue-expand.tsx).

import type { PartyMaterialIssueListItem } from '@innovic/shared';
import { fmtDate } from '@/lib/date';
import { createdByColumn, type DataTableColumn, leadColumns } from '@/ui/data';

/** ADR-235 — a Cancelled issue (listed with includeCancelled). cancelledAt is
 *  the standard Cancel's stamp; deletedAt alone is an issue cancelled before it. */
export function isIssueCancelled(
  it: Pick<PartyMaterialIssueListItem, 'cancelledAt' | 'deletedAt'>,
): boolean {
  return Boolean(it.cancelledAt ?? it.deletedAt);
}

export function partyMaterialIssueColumns(
  firstRowNo: number,
): DataTableColumn<PartyMaterialIssueListItem>[] {
  return [
    // Owner rule 2026-10-31 — Issue No. then the lead columns first (no
    // Internal SO No.; SO No. = the JWSO No., or the SO No. on ADR-307 issues). Item Code / Item Name =
    // OUR produced part. The row carries no POL yet (needs API).
    ...leadColumns<PartyMaterialIssueListItem>({
      firstRowNo,
      doc: {
        id: 'issue_code',
        sortFilterField: 'issueCode',
        header: 'Issue No.',
        kind: 'code',
        nowrap: true,
        render: (it) => (
          <>
            <span className="td-code" style={{ color: 'var(--cyan)' }}>
              {it.code}
            </span>
            {/* ADR-235: the register has no status column — a Cancelled issue
                says so beside its number. */}
            {isIssueCancelled(it) ? (
              <>
                {' '}
                <span className="badge b-red">Cancelled</span>
              </>
            ) : null}
          </>
        ),
      },
      // ADR-307 — assembly issues of an Equipment SO carry no JWSO / JC: the
      // one order column shows the SO No. there (NAMING.md: heading SO No.).
      so: 'so',
      soNo: (it) => it.soCode ?? it.jwCodeText,
      pol: () => null,
      createdOn: (it) => it.createdAt,
      itemCode: (it) => it.jcItemCode,
      itemRev: (it) => it.jcItemRevision,
      itemName: (it) => it.jcItemName,
      overrides: {
        so_no: { sortFilterField: 'jwsoCode' },
        item_code: { sortFilterField: 'itemCode' },
        item_name: { sortFilterField: 'itemName' },
      },
    }),
    {
      id: 'issue_date',
      sortFilterField: 'issueDate',
      header: 'Issue Date',
      kind: 'date',
      className: 'text2',
      nowrap: true,
      render: (it) => fmtDate(it.issueDate),
    },
    {
      id: 'jc_code',
      sortFilterField: 'jcCode',
      header: 'JC No.',
      kind: 'code',
      className: 'mono text2',
      nowrap: true,
      render: (it) => it.jcCodeText ?? '—',
    },
    {
      // The CLIENT'S supplied material this issue debits — NOT the produced part.
      id: 'customer_material',
      sortFilterField: 'customerMaterial',
      header: 'Customer RM',
      align: 'left',
      ellipsis: true,
      className: 'fw-700',
      render: (it) => (
        <>
          <span className="mono" style={{ color: 'var(--text)' }}>
            {it.rmItemCode ?? it.partyMaterialCodeText ?? '—'}
          </span>
          {(it.rmItemName ?? it.partyMaterialName) ? (
            <span className="text3" style={{ fontSize: 'var(--fs-xs)' }}>
              {' '}
              — {it.rmItemName ?? it.partyMaterialName}
            </span>
          ) : null}
        </>
      ),
      title: (it) =>
        [it.rmItemCode ?? it.partyMaterialCodeText, it.rmItemName ?? it.partyMaterialName]
          .filter(Boolean)
          .join(' — ') || '',
    },
    {
      id: 'issue_qty',
      sortFilterField: 'qty',
      header: 'Issue Qty',
      kind: 'num',
      align: 'right',
      headColor: 'var(--green)',
      nowrap: true,
      render: (it) => (
        <span className="mono fw-700" style={{ color: 'var(--green2)' }}>
          {it.qty}
        </span>
      ),
    },
    {
      // ADR-332 (D2-2) — who took it from the store; filled on issues made in
      // the Store Issue screen's Customer RM mode (blank on older rows).
      id: 'issued_to',
      header: 'Issued To',
      sortFilterField: 'issuedTo',
      kind: 'text',
      align: 'left',
      ellipsis: true,
      render: (it) => it.issuedToName ?? it.issuedToText ?? '—',
      title: (it) => it.issuedToName ?? it.issuedToText ?? '',
    },
    {
      id: 'purpose',
      header: 'Purpose',
      sortFilterField: 'purpose',
      kind: 'text',
      align: 'left',
      ellipsis: true,
      className: 'text3',
      render: (it) => it.purpose || '—',
      title: (it) => it.purpose ?? '',
    },
    {
      // ADR-203: unused pieces put back from the Job Card into the register.
      // No sortFilterField: the API's sf-columns has no such field yet.
      id: 'returned_to_store_qty',
      header: 'Returned to Store',
      kind: 'num',
      align: 'right',
      nowrap: true,
      render: (it) =>
        it.returnedToStoreQty > 0 ? (
          <span className="mono fw-700">{it.returnedToStoreQty}</span>
        ) : (
          <span className="text3">—</span>
        ),
    },
    // ADR-261 rev — Created By, the last data column.
    createdByColumn({ createdByName: (r) => r.createdByName }),
  ];
}
