// QC Call Register — the Excel export (EVERY call matching the filters, ADR-201)
// and the "NC raised" banner. Split out of routes/index.tsx so that file stays
// under the 400-line ceiling.

import type {
  IncomingQcCompletedRow,
  IncomingQcPendingRow,
  PartyGrnQcRow,
  QcHistoryLogRow,
  QcHistoryPendingRow,
  QcRegisterQuery,
} from '@innovic/shared';
import { Link } from '@tanstack/react-router';
import { useCanOpen } from '@/components/shared/action-link';
import { effectiveFormPerms, useMyAccess } from '@/lib/access-control';
import { fetchAllPages } from '@/lib/list-paging';
import { Banner } from '@/ui/feedback/Banner';
import { fetchQcRegister } from '@/modules/qc-history/api';
import {
  type QcExportExtras,
  exportCompletedQc,
  exportPendingQc,
} from '@/modules/qc-history/lib/export';
import { PartyGrnQcModal } from '@/modules/party-grn/components/party-grn-qc-modal';
import type { RaisedNc } from './qc-call-inspect-form';
import type { CompletedVM } from './qc-call-completed-columns';
import { factExportCells } from './qc-call-fact-columns';
import { qcOperationText, qcPartyText } from './qc-call-operation';
import { deviationReasonOf } from './qc-call-remark-columns';
import { type PendingVM, pgrnMaterialOf, pgrnOrderOf } from './qc-call-pending-columns';
import type { QcView } from './qc-sheet';

// A Party GRN line (ADR-203) rides the export's incoming rows: its PGRN no.
// fills the GRN No. column, the customer stands in the vendor slot, the JWSO
// line fills SO No. and the customer RM the Item Name. Operation is the extras'.
function pgrnAsPending(r: PartyGrnQcRow): IncomingQcPendingRow {
  return {
    grnLineId: r.partyGrnLineId,
    grnId: r.partyGrnId,
    grnNo: r.partyGrnNo,
    grnDate: r.grnDate,
    poCode: null,
    vendorName: r.customerName,
    // The JWSO line (a job-work sales order) fills the SO No. column.
    soCode: pgrnOrderOf(r),
    soInternalNo: null,
    jcCode: null,
    opSeq: null,
    opName: null,
    itemCode: r.partCode,
    itemRevision: r.partRevision,
    clientPoLineNo: r.clientPoLineNo,
    itemName: `Customer RM ${pgrnMaterialOf(r)}`,
    receivedQty: r.receivedQty,
    pendingQty: r.pendingQty,
    qcHolds: r.qcHolds,
    waitDays: r.waitDays,
    createdByName: r.createdByName,
  };
}
function pgrnAsCompleted(r: PartyGrnQcRow): IncomingQcCompletedRow {
  return {
    grnLineId: r.partyGrnLineId,
    grnId: r.partyGrnId,
    grnNo: r.partyGrnNo,
    grnDate: r.grnDate,
    qcDate: r.qcDate,
    respDays: r.qcDate ? r.waitDays : null,
    vendorName: r.customerName,
    itemCode: r.partCode,
    itemRevision: r.partRevision,
    clientPoLineNo: r.clientPoLineNo,
    itemName: `Customer RM ${pgrnMaterialOf(r)}`,
    receivedQty: r.receivedQty,
    acceptedQty: r.acceptedQty,
    rejectedQty: r.rejectedQty,
    // Part QC (0233): pieces still pending read as a partial result. The
    // shared disposition enum has no "Partial", so 'Partial Accept' carries it.
    disposition:
      r.pendingQty > 0
        ? 'Partial Accept'
        : r.rejectedQty > 0
          ? r.acceptedQty > 0
            ? 'Partial Accept'
            : 'Rejected'
          : 'Accepted',
    qcAt: r.qcDate,
    qcInspectedBy: r.qcByName,
    qcRemarks: r.qcRemarks,
    qcReportPath: null,
    qcReportName: null,
    reports: [],
    createdByName: r.createdByName,
  };
}

/** Export every call matching the register query (search + stage + operation +
 *  GRN Type + Mine + Sort & Filter), with the register's own facts (Planned /
 *  Actual Machine — not on Incoming QC — and Client PO No.) as the last columns;
 *  the Completed sheet ends with Deviation Reason (Party GRN lines only). The
 *  Operation key overrides the sheet's own Operation cell, in place, with the
 *  words the screen shows (ADR-286). The register's Pending sheet (not Incoming
 *  QC's) also gets SO Qty / JC Qty, and its Accepted / Deviated cells are
 *  overridden the same way with the figures the screen shows. */
export async function exportRegister(
  query: Omit<QcRegisterQuery, 'limit' | 'offset'>,
  view: QcView,
  incoming: boolean,
): Promise<void> {
  const all = await fetchAllPages((limit, offset) => fetchQcRegister({ ...query, limit, offset }));
  const extras: QcExportExtras = { ops: [], inc: [] };
  const facts = (it: PendingVM | CompletedVM): void =>
    void (it.kind === 'op' ? extras.ops : extras.inc).push({
      ...factExportCells(it, !incoming),
      Operation: qcOperationText(it),
      'Vendor / Customer': qcPartyText(it) ?? '',
    });
  if (view === 'pending') {
    const ops: QcHistoryPendingRow[] = [];
    const inc: IncomingQcPendingRow[] = [];
    for (const it of all as PendingVM[]) {
      facts(it);
      const cells = (it.kind === 'op' ? extras.ops : extras.inc).at(-1);
      if (cells && !incoming) {
        cells['SO Qty'] = it.soQty ?? '';
        cells['JC Qty'] = it.jcQty ?? '';
        cells['Accepted'] = it.qcAcceptedQty;
        cells['Deviated'] = it.qcRejectedQty;
      }
      if (it.kind === 'op') ops.push(it.row);
      else if (it.kind === 'pgrn') inc.push(pgrnAsPending(it.row));
      else inc.push(it.row);
    }
    exportPendingQc(ops, inc, extras);
    return;
  }
  const ops: QcHistoryLogRow[] = [];
  const inc: IncomingQcCompletedRow[] = [];
  for (const it of all as CompletedVM[]) {
    facts(it);
    // Deviation Reason (Party GRN lines only) — its own column, after the facts.
    const cells = (it.kind === 'op' ? extras.ops : extras.inc).at(-1);
    if (cells) cells['Deviation Reason'] = deviationReasonOf(it) ?? '';
    if (it.kind === 'op') ops.push(it.row);
    else if (it.kind === 'pgrn') inc.push(pgrnAsCompleted(it.row));
    else inc.push(it.row);
  }
  exportCompletedQc(ops, inc, extras);
}

/** ADR-234 — the link after "NC-xxx raised —". Dispose needs NC Advance, so
 *  only that tick reads "Dispose now →"; an NC viewer gets "Open NC →"; anyone
 *  else gets no link. Used by this banner and by Incoming QC's. */
export function RaisedNcLink(props: { ncId: string }): React.JSX.Element | null {
  const { data: eff } = useMyAccess();
  const canOpen = useCanOpen();
  if (!eff) return null;
  const dispose = effectiveFormPerms(eff, 'nc_dispose').advance;
  if (!dispose && !canOpen('/nc-register/$id')) return null;
  return (
    <>
      —{' '}
      <Link to="/nc-register/$id" params={{ id: props.ncId }}>
        {dispose ? 'Dispose now →' : 'Open NC →'}
      </Link>
    </>
  );
}

/** The NC the last QC submit raised (ADR-190), with a link to dispose it. */
export function RaisedNcBanner(props: { nc: RaisedNc; onDismiss: () => void }): React.JSX.Element {
  const { nc, onDismiss } = props;
  return (
    <Banner
      tone="warn"
      accent
      onDismiss={onDismiss}
      title={
        <>
          NC{' '}
          <span className="mono fw-700" style={{ color: 'var(--text)' }}>
            {nc.code}
          </span>{' '}
          raised <RaisedNcLink ncId={nc.id} />
        </>
      }
    >
      The deviated qty from the QC Inspection just saved is on this NC until it is disposed.
    </Banner>
  );
}

/** Incoming QC for ONE Party GRN line (ADR-203): the Party GRN QC popup,
 *  focused on that line. Saving refreshes the party-grn queries (the popup's
 *  own mutation); onClose refreshes the register. */
export function PgrnQcPopup(props: { row: PartyGrnQcRow; onClose: () => void }): React.JSX.Element {
  const { row, onClose } = props;
  return (
    <PartyGrnQcModal
      row={{
        id: row.partyGrnId,
        code: row.partyGrnNo,
        jwCodeText: row.jwCode,
        clientName: row.customerName,
        clientCodeText: null,
      }}
      onlyLineId={row.partyGrnLineId}
      onClose={onClose}
    />
  );
}
