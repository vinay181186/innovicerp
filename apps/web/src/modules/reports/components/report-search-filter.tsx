// A report filter of kind 'search': the ERP's one type-to-search picker
// (SearchableSelect) over a master / document list, searched on the server.
//
// One small component per source, each calling ONLY its own list hook (§23),
// so a filter bar with no search filter never fetches machines or job cards.
// The filter value — what goes into the URL and to the report — is the picked
// row's CODE, never its id: every option's `id` IS the code.
//
// A list the user may not read (ADR-237) shows the server's reason in the box
// via `error`; that is expected, not worked around.
import type { ReportFilterField } from '@innovic/shared';
import { useMemo, useState } from 'react';
import { SearchableSelect } from '@/ui/forms';
import { OrderSelect } from '@/modules/order-options/components/order-select';
import { useJobCardsList } from '@/modules/job-cards/api';
import { useMachineGroupsList, useMachinesList } from '@/modules/machines/api';

/** One page of matches for what was typed — server-side search, never the whole list. */
const PICK_LIMIT = 50;
/** The picker width the other lists' filter bars use. */
const PICKER_STYLE = { minWidth: 170 };

interface PickerProps {
  id: string;
  label: string;
  /** The current filter value (a code) from the URL, '' when unset. */
  value: string;
  /** Called with the picked code, or '' when cleared. */
  onChange: (code: string) => void;
}

export function ReportSearchFilter({
  filter,
  ...props
}: PickerProps & { filter: ReportFilterField }): React.JSX.Element | null {
  switch (filter.source) {
    case 'machine':
      return <MachinePicker {...props} />;
    case 'machineGroup':
      return <MachineGroupPicker {...props} />;
    case 'jobCard':
      return <JobCardPicker {...props} />;
    case 'order':
      return <OrderPicker {...props} />;
    case 'salesOrder':
      return <OrderPicker {...props} kind="so" />;
    default:
      return null;
  }
}

function searchArg(term: string): { search?: string } {
  const t = term.trim();
  return t ? { search: t } : {};
}

/** The shared SO / JWSO dropdown; it brings its own ×. */
function OrderPicker({
  id,
  value,
  onChange,
  kind,
}: PickerProps & { kind?: 'so' }): React.JSX.Element {
  return (
    <OrderSelect
      id={id}
      kind={kind}
      value={value || null}
      onChange={(o) => onChange(o?.code ?? '')}
    />
  );
}

function MachinePicker({ id, label, value, onChange }: PickerProps): React.JSX.Element {
  const [term, setTerm] = useState('');
  const list = useMachinesList({ ...searchArg(term), limit: PICK_LIMIT, offset: 0 });
  const options = useMemo(
    () => (list.data?.machines ?? []).map((m) => ({ id: m.code, code: m.code, name: m.name })),
    [list.data],
  );
  return (
    <SearchableSelect
      style={PICKER_STYLE}
      id={id}
      ariaLabel={label}
      value={value || null}
      valueLabel={value || undefined}
      onChange={(code) => onChange(code ?? '')}
      onSearch={setTerm}
      loading={list.isFetching}
      error={list.error}
      options={options}
      selectedLabel={(o) => o.code ?? o.name}
      placeholder="All Machines"
      clearable
    />
  );
}

function MachineGroupPicker({ id, label, value, onChange }: PickerProps): React.JSX.Element {
  const [term, setTerm] = useState('');
  const list = useMachineGroupsList({ ...searchArg(term), limit: PICK_LIMIT, offset: 0 });
  // The group master carries one value: `code` IS the name the shop floor reads.
  const options = useMemo(
    () => (list.data?.groups ?? []).map((g) => ({ id: g.code, name: g.code })),
    [list.data],
  );
  return (
    <SearchableSelect
      style={PICKER_STYLE}
      id={id}
      ariaLabel={label}
      value={value || null}
      valueLabel={value || undefined}
      onChange={(code) => onChange(code ?? '')}
      onSearch={setTerm}
      loading={list.isFetching}
      error={list.error}
      options={options}
      selectedLabel={(o) => o.name}
      placeholder="All Machine Groups"
      clearable
    />
  );
}

function JobCardPicker({ id, label, value, onChange }: PickerProps): React.JSX.Element {
  const [term, setTerm] = useState('');
  const list = useJobCardsList({ ...searchArg(term), limit: PICK_LIMIT, offset: 0 });
  const options = useMemo(
    () => (list.data?.items ?? []).map((j) => ({ id: j.code, name: j.code })),
    [list.data],
  );
  return (
    <SearchableSelect
      style={PICKER_STYLE}
      id={id}
      ariaLabel={label}
      value={value || null}
      valueLabel={value || undefined}
      onChange={(code) => onChange(code ?? '')}
      onSearch={setTerm}
      loading={list.isFetching}
      error={list.error}
      options={options}
      selectedLabel={(o) => o.name}
      placeholder="All Job Cards"
      clearable
    />
  );
}
