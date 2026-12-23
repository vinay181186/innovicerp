// Vendor · GSTIN · Vendor Address — the vendor wiring of the shared
// <PartyLookupFields> (components/shared/party-lookup-fields.tsx), the twin of
// CustomerLookupFields. Used by the PO, PR, NC DC and GRN edit forms in place
// of the single VendorPicker. Pick in any box; the other two fill from the
// vendor master (read-only — the form still saves only the vendor id).

import type { ReactNode } from 'react';
import type { PartySearchIn, Vendor } from '@innovic/shared';
import {
  PartyLookupFields,
  type PartyAccessors,
  type PartyLookupBox,
  type PartySearchResult,
} from '@/components/shared/party-lookup-fields';
import { partyAddressLines } from '@/lib/print/company';
import type { FormFieldSize } from '@/ui/forms/FormField';
import { useVendor, useVendorsList } from '../api';

/** One box's vendor list. Active vendors only (A10), as VendorPicker — an
 *  edit keeps its own vendor via useVendor. */
function useVendorSearch(term: string, searchIn: PartySearchIn): PartySearchResult<Vendor> {
  const t = term.trim();
  const { data, isFetching, error } = useVendorsList({
    ...(t ? { search: t, ...(searchIn !== 'any' ? { searchIn } : {}) } : {}),
    isActive: true,
    limit: 50,
    offset: 0,
  });
  return { rows: data?.vendors ?? [], loading: isFetching, error };
}

const VENDOR_ACCESSORS: PartyAccessors<Vendor> = {
  id: (v) => v.id,
  code: (v) => v.code,
  name: (v) => v.name,
  gstin: (v) => v.gstNumber,
  address: (v) => partyAddressLines(v).join(', '),
};

const PLACEHOLDERS = {
  party: '🔍 Type vendor code or name…',
  gstin: '🔍 Type GSTIN…',
  address: '🔍 Type address, city or pincode…',
};

/** "CODE — Name", the label every VendorPicker caller was handed. */
export function vendorLabel(v: Pick<Vendor, 'code' | 'name'>): string {
  return `${v.code} — ${v.name}`;
}

export interface VendorLookupFieldsProps {
  /** id of the Vendor box (GSTIN / Address get -gstin / -address). */
  idPrefix: string;
  /** The form's vendor id. */
  value: string | null;
  onChange: (id: string | null, row: Vendor | null) => void;
  /** Vendor box text while the vendor row loads (edit form, draft, seed). */
  fallbackLabel?: string | undefined;
  /** Party box label. Default "Vendor". */
  label?: string | undefined;
  required?: boolean | undefined;
  error?: ReactNode | undefined;
  help?: ReactNode | undefined;
  /** An older document whose vendor was only ever free text (ADR-015): shown
   *  under the Vendor box while no vendor is linked, as VendorPicker did. */
  carriedText?: string | undefined;
  partyExtra?: ReactNode | undefined;
  sizes?: Partial<Record<PartyLookupBox, FormFieldSize>> | undefined;
  /** Not on a 12-column FormGrid — see PartyLookupFields.cellClassNames. */
  cellClassNames?: Record<PartyLookupBox, string> | undefined;
  disabled?: boolean | undefined;
}

export function VendorLookupFields(props: VendorLookupFieldsProps): React.JSX.Element {
  const { data: vendor } = useVendor(props.value ?? undefined);
  const carried =
    !props.value && props.carriedText ? (
      <>
        Saved as free text: <b>{props.carriedText}</b> — pick a vendor to link it.
      </>
    ) : undefined;
  return (
    <PartyLookupFields<Vendor>
      idPrefix={props.idPrefix}
      value={props.value}
      onChange={props.onChange}
      picked={vendor ?? null}
      fallbackLabel={props.fallbackLabel}
      useSearch={useVendorSearch}
      accessors={VENDOR_ACCESSORS}
      labels={{ party: props.label ?? 'Vendor', gstin: 'GSTIN', address: 'Vendor Address' }}
      placeholders={PLACEHOLDERS}
      required={props.required}
      error={props.error}
      help={props.help ?? carried}
      partyExtra={props.partyExtra}
      sizes={props.sizes}
      cellClassNames={props.cellClassNames}
      disabled={props.disabled}
    />
  );
}
