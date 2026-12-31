// SO QC Status view (legacy renderSOQCStatus L18347) — the "SO Status" tab of
// QC Documents, converted to the shared fit table (ADR-199, tableKey
// qcDocsStatus). SO selector → per-line QC-stage report with the GRN / TPI / Doc
// detail tables under a clicked row and a totals footer (engine showTotals).
//
// Reimplemented inside the qc-documents module (this agent's only permitted
// module) rather than editing the separate so-qc-status module; it reuses that
// module's existing `useSoQcStatus` hook and the shared SoQc* types unchanged.

import type { SoQcLine, SoStatus } from '@innovic/shared';
import { useCallback, useMemo, useState } from 'react';
import { StatStrip } from '@/components/shared/stat-strip';
import { fmtDate } from '@/lib/date';
import { soNoWithInternal } from '@/lib/so-number';
import { OrderSelect } from '@/modules/order-options/components/order-select';
import { SoStatusBadge } from '@/modules/sales-orders/components/so-status-badge';
import { useSoQcStatus } from '@/modules/so-qc-status/api';
import { DataTable, Panel, ROW_TINT, useTableView } from '@/ui/data';
import { TABLE_KEYS } from '@/ui/data/table-keys';
import { ListHeader, PageState } from '@/ui/layout';
import { soStatusExportSpec, withSoStatusExportValues } from '../lib/export';
import { buildSoStatusColumns, SO_STATUS_DETAIL_IDS } from './so-status-columns';
import { SoStatusExpanded } from './so-status-detail';

const ROW_TINT_BY_OVERALL: Record<SoQcLine['overall'], string | undefined> = {
  passed: ROW_TINT.done,
  pending: ROW_TINT.pending,
  in_progress: undefined,
  none: undefined,
};

const hasDetail = (l: SoQcLine): boolean =>
  l.grnDetail.length > 0 || l.tpiDetail.length > 0 || l.docDetail.length > 0;

export function SoStatusView({ tabs }: { tabs: React.ReactNode }): React.JSX.Element {
  const [selectedSo, setSelectedSo] = useState<{ id: string; code: string } | null>(null);
  const detail = useSoQcStatus(selectedSo?.id);

  const [expandedKeys, setExpandedKeys] = useState<Set<string>>(new Set());
  const toggleExpand = useCallback((key: string): void => {
    setExpandedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const lines = useMemo(() => detail.data?.lines ?? [], [detail.data]);
  const order = detail.data?.so ?? null;
  const view = useTableView<SoQcLine>();
  const columns = useMemo(
    () =>
      withSoStatusExportValues(
        buildSoStatusColumns(order ? { code: order.code, internalSoNo: order.internalSoNo } : null),
      ),
    [order],
  );
  // ADR-310 — the shared Export: the chosen SO's lines shown after the ▾ filters.
  const exportSpec = useMemo(
    () =>
      selectedSo
        ? soStatusExportSpec({
            columns,
            tableKey: TABLE_KEYS.qcDocsStatus,
            defaultHidden: SO_STATUS_DETAIL_IDS,
            soCode: selectedSo.code,
            rows: lines,
            viewRef: view,
          })
        : undefined,
    [columns, selectedSo, lines, view],
  );

  return (
    // `page-fill` (ADR-202/203): the title, SO picker, SO card and totals strip
    // are fixed chrome; the lines table takes the rest of the screen and is the
    // ONE thing that scrolls, so its column header never leaves the screen.
    <div className="page-fill">
      <ListHeader
        title="QC Documents"
        icon="🗃"
        exportSpec={exportSpec}
        searchSlot={
          <OrderSelect
            id="so-qc-select"
            kind="so"
            value={selectedSo?.code ?? null}
            onChange={(o) => setSelectedSo(o ? { id: o.id, code: o.code } : null)}
          />
        }
      >
        {tabs}
      </ListHeader>

      {!selectedSo ? (
        <PageState
          state="empty"
          icon="🔬"
          title="Select a Sales Order to view QC status"
          message=" "
        />
      ) : detail.isLoading ? (
        <PageState state="loading" message="Loading QC status…" />
      ) : detail.isError || !detail.data ? (
        <PageState
          state="error"
          message={
            detail.error instanceof Error
              ? detail.error.message
              : 'Could not load SO QC status. Try again.'
          }
        />
      ) : (
        <>
          <div
            style={{
              padding: 14,
              background: 'var(--cyan3)',
              border: '1px solid var(--sig-info-bd)',
              borderRadius: 'var(--radius)',
              marginBottom: 'var(--sp-4)',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: 'var(--sp-2)',
            }}
          >
            <div>
              <span className="mono fw-700" style={{ fontSize: 18, color: 'var(--cyan)' }}>
                {soNoWithInternal(detail.data.so.code, detail.data.so.internalSoNo)}
              </span>
              <span
                style={{ marginLeft: 'var(--sp-3)', fontSize: 'var(--fs-sm)', fontWeight: 600 }}
              >
                {detail.data.so.customerName ?? '—'}
              </span>
              <span style={{ marginLeft: 'var(--sp-3)' }}>
                <SoStatusBadge status={detail.data.so.status as SoStatus} />
              </span>
            </div>
            <div className="text3" style={{ fontSize: 'var(--fs-xs)' }}>
              SO Date: {fmtDate(detail.data.so.soDate)}
              {detail.data.so.dueDate ? ` · Due: ${fmtDate(detail.data.so.dueDate)}` : ''}
              {detail.data.so.type ? ` · Type: ${detail.data.so.type}` : ''}
            </div>
          </div>

          <SummaryStrip lines={lines} />

          <Panel fill bodyPadding="none">
            <DataTable
              tableKey={TABLE_KEYS.qcDocsStatus}
              columns={columns}
              rows={lines}
              viewRef={view}
              rowKey={(l) => l.soLineId}
              emptyText="No lines on this SO yet."
              defaultHidden={SO_STATUS_DETAIL_IDS}
              showTotals
              totalsLabel="Total"
              rowClassName={(l) => ROW_TINT_BY_OVERALL[l.overall]}
              wholeRowClick
              isRowClickable={hasDetail}
              onRowClick={(l) => toggleExpand(l.soLineId)}
              renderExpanded={(l) =>
                hasDetail(l) && expandedKeys.has(l.soLineId) ? <SoStatusExpanded l={l} /> : null
              }
            />
          </Panel>
        </>
      )}
    </div>
  );
}

function SummaryStrip({ lines }: { lines: SoQcLine[] }): React.JSX.Element {
  const t = lines.reduce(
    (a, l) => ({
      qcOps: a.qcOps + l.qcOpsTotal,
      qcPassed: a.qcPassed + l.qcOpsPassed,
      grn: a.grn + l.grnTotal,
      grnDone: a.grnDone + l.grnDone,
      docs: a.docs + l.docCount,
      docsUp: a.docsUp + l.docUploaded,
    }),
    { qcOps: 0, qcPassed: 0, grn: 0, grnDone: 0, docs: 0, docsUp: 0 },
  );
  const allDone = (done: number, total: number): string =>
    total > 0 && done >= total ? 'var(--green)' : 'var(--amber)';
  return (
    <div style={{ marginBottom: 'var(--sp-4)' }}>
      <StatStrip
        items={[
          {
            key: 'qc-ops',
            label: 'QC Ops',
            count: `${t.qcPassed}/${t.qcOps}`,
            sub: 'Accepted',
            color: allDone(t.qcPassed, t.qcOps),
          },
          {
            key: 'incoming-qc',
            label: 'Incoming QC',
            count: `${t.grnDone}/${t.grn}`,
            sub: 'Completed',
            color: allDone(t.grnDone, t.grn),
          },
          {
            key: 'documents',
            label: 'Documents',
            count: `${t.docsUp}/${t.docs}`,
            sub: 'Uploaded',
            color: allDone(t.docsUp, t.docs),
          },
        ]}
      />
    </div>
  );
}
