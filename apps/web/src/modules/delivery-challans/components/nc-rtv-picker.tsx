// Against NC picker (ADR-219) — the candidate table + ONE search box for the
// "Against NC" source on +New DC. It only FINDS a return-to-vendor NC; picking
// one hands its id back to NcDcSection (routes/create.tsx), which opens the
// Against-NC form, so the save is still useCreateNcDc (one writer for the RTV
// qty, one-challan-per-NC lock).
//
// ADR-219 merged the old "Against JW PO / DC" source INTO this one. That source
// was never a different document: it saved through the same createNcDc and
// produced the same challan — a second search box pretending to be a second
// choice. Its ability to find a deviation by the JW PO No. or by the DC No. the
// parts first went out on now lives in the single search box below, so the store
// can type whichever number it happens to be holding.
//
// This was shipped as jwpo-dc-rtv-picker.tsx / JwpoDcPickerBody; renamed with
// the source it used to serve.

import { RTV_CANDIDATE_STATE_LABELS } from '@innovic/shared';
import { Loader2 } from 'lucide-react';
import { useMemo } from 'react';
import { matchesSearchTerm } from '@/components/shared/search-match';
import { itemCodeWithRev } from '@/lib/item-code';
import { useRtvCandidates } from '../api';

// GET /delivery-challans/rtv-candidates — the RICHER of the two sources the old
// pair of pickers used, and the reason the merge cannot lose or add a deviation:
// both pickers already shared ONE SQL predicate (rtvReadyForChallanSql), which
// is documented as never allowed to disagree with itself.
//
// The whole candidate set loads in one fetch (capped server-side) and scrolls;
// the search filters it client-side with the shared matchesSearchTerm across
// EVERY visible column — NC No., PO No., Sent on DC No., POL, item code/name,
// qty and the Return Challan Status words (universal-search standard).
//
// BOTH states are listed: `ready` can go on a challan now and carries a Select
// button; `awaiting_decision` is a vendor-sourced deviation QC has not decided
// yet — shown greyed with its reason on the row, never selectable. The old thin
// Against-NC list showed only the ready ones, so the store could not see that
// the other pieces existed at all.
export function NcRtvPickerBody({
  search,
  onSearchChange,
  onSelect,
}: {
  search: string;
  onSearchChange: (s: string) => void;
  onSelect: (ncId: string) => void;
}): React.JSX.Element {
  const { data, isLoading, isError } = useRtvCandidates();

  const rows = useMemo(() => {
    const items = data?.items ?? [];
    if (search.trim() === '') return items;
    return items.filter((c) =>
      matchesSearchTerm(
        [
          c.ncCode,
          c.poCode,
          c.sourceDeliveryChallanCode,
          c.clientPoLineNo,
          // The item cell reads `CODE/REV`, so the search matches that exact
          // string as well as the bare code inside it.
          itemCodeWithRev(c.itemCode ?? c.itemCodeText, c.itemRevision, ''),
          c.itemName,
          c.itemNameText,
          c.rejectedQty,
          RTV_CANDIDATE_STATE_LABELS[c.state],
        ],
        search,
      ),
    );
  }, [data, search]);

  return (
    <>
      <div className="text3" style={{ fontSize: 11, marginBottom: 12 }}>
        Pick the NC to send back. Search by NC No., by the PO No. the parts were ordered on, or by
        the DC No. they first went out on — any one of the three finds it.
      </div>

      <div className="form-grp" style={{ maxWidth: 420, marginBottom: 12 }}>
        <label className="form-label" htmlFor="dc-nc-search">
          Search this list
        </label>
        <input
          id="dc-nc-search"
          className="innovic-input"
          value={search}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder="NC No., PO No., Sent on DC No., item…"
        />
      </div>

      {isLoading ? (
        <div className="empty-state">
          <Loader2 className="inline h-4 w-4 animate-spin" /> Loading NCs…
        </div>
      ) : isError ? (
        <div className="empty-state" style={{ color: 'var(--red2)' }}>
          Could not load NCs. Try again.
        </div>
      ) : rows.length === 0 ? (
        <div className="empty-state" style={{ color: 'var(--amber2)' }}>
          {search.trim()
            ? 'Nothing waiting to go back to a vendor matches this search.'
            : 'No NC is waiting to go back to a vendor. Dispose an NC as “Return to Vendor” first.'}
        </div>
      ) : (
        <div className="tbl-wrap">
          <table className="innovic-table" style={{ width: '100%' }}>
            <thead>
              <tr>
                <th>NC No.</th>
                <th>PO No.</th>
                <th>Sent on DC No.</th>
                {/* POL = the CUSTOMER's own PO line number. */}
                <th style={{ color: 'var(--purple)' }}>POL</th>
                <th>Item Code · Name</th>
                <th className="th-num">Qty to Return</th>
                <th>Return Challan Status</th>
                <th style={{ width: 110 }} />
              </tr>
            </thead>
            <tbody>
              {rows.map((c) => {
                const ready = c.state === 'ready';
                // Greyed while QC has not decided — shown so the store knows the
                // pieces exist, never selectable.
                const codeColor = ready ? 'var(--blue)' : 'var(--text2)';
                return (
                  <tr key={c.ncId} style={ready ? undefined : { color: 'var(--text2)' }}>
                    <td className="mono fw-700" style={{ color: codeColor }}>
                      {c.ncCode}
                    </td>
                    <td className="mono fw-700" style={{ color: codeColor }}>
                      {c.poCode ?? '—'}
                    </td>
                    <td className="mono fw-700" style={{ color: codeColor }}>
                      {c.sourceDeliveryChallanCode ?? '—'}
                    </td>
                    <td
                      className="mono fw-700"
                      style={{ color: ready ? 'var(--purple)' : 'var(--text2)' }}
                    >
                      {c.clientPoLineNo ?? '—'}
                    </td>
                    <td>
                      <b className="mono fw-700" style={{ color: 'var(--text)' }}>
                        {itemCodeWithRev(c.itemCode ?? c.itemCodeText, c.itemRevision)}
                      </b>
                      <div className="text2" style={{ fontSize: 11 }}>
                        {c.itemName ?? c.itemNameText ?? '—'}
                      </div>
                    </td>
                    <td
                      className="mono td-num"
                      style={{ color: ready ? 'var(--red2)' : 'var(--text2)' }}
                    >
                      {Number(c.rejectedQty)}
                    </td>
                    <td>
                      {RTV_CANDIDATE_STATE_LABELS[c.state]}
                      {/* Why this row cannot be picked, said on the row itself. */}
                      {ready ? null : (
                        <div className="text2" style={{ fontSize: 11 }}>
                          Cannot be sent yet — QC has to decide on this NC first.
                        </div>
                      )}
                    </td>
                    <td>
                      {ready ? (
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          onClick={() => onSelect(c.ncId)}
                        >
                          Select
                        </button>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
