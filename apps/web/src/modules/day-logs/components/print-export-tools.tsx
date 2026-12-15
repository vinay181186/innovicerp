// Print + Export ▾ (CSV / Excel) for a Day Log or the Team Day Logs table.
// `table` is called at the click, so the file holds the rows on screen then,
// after the search box and the ▾ filters (ADR-336).

import { Icon } from '@/ui/core';
import { useState } from 'react';
import { useMyCompany } from '@/modules/settings/api';
import type { Company } from '@innovic/shared';
import { ActionMenu } from '@/ui/layout';
import { exportCsv, exportXlsx, type ExportTable } from '../lib/export';
import { errText } from '../lib/format';

const NOTHING = 'Nothing to export for the current filter.';

export function PrintExportTools({
  table,
  disabled: off,
  printsTable = false,
  filter,
  fileName,
  sheetName,
  onPrint,
}: {
  table: () => ExportTable;
  /** Nothing at all to print or export (before any filter). */
  disabled: boolean;
  /** Print writes the same shown rows, so no rows = no print. */
  printsTable?: boolean | undefined;
  /** The search and ▾ filters in words, read at the click; '' = none. */
  filter?: (() => string) | undefined;
  fileName: string;
  sheetName: string;
  onPrint: (company: Company | undefined) => boolean;
}): React.JSX.Element {
  const { data: company } = useMyCompany();
  const [err, setErr] = useState<string | null>(null);
  /** The rows on screen now; null (and a message) when the filter leaves none. */
  const readTable = (): ExportTable | null => {
    const t = table();
    setErr(t.rows.length === 0 ? NOTHING : null);
    return t.rows.length === 0 ? null : t;
  };
  return (
    <>
      {err ? <span style={{ color: 'var(--red2)', fontSize: 'var(--fs-xs)' }}>{err}</span> : null}
      <button
        type="button"
        className="btn btn-ghost"
        disabled={off}
        title={off ? 'Nothing to print' : undefined}
        onClick={() => {
          if (printsTable && !readTable()) return;
          setErr(onPrint(company) ? null : 'The print window was blocked. Allow pop-ups.');
        }}
      >
        <Icon name="printer" size={13} /> Print
      </button>
      <ActionMenu
        label="Export"
        items={[
          {
            label: 'CSV',
            disabled: off,
            onClick: () => {
              const t = readTable();
              if (t) exportCsv(t, fileName, filter?.());
            },
          },
          {
            label: 'Excel',
            disabled: off,
            onClick: () => {
              const t = readTable();
              if (!t) return;
              exportXlsx(t, fileName, sheetName, filter?.()).then(
                () => setErr(null),
                (e: unknown) => setErr(errText(e, 'Could not build the Excel file.')),
              );
            },
          },
        ]}
      />
    </>
  );
}
