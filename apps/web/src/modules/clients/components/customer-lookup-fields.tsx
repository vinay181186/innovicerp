// Customer · GSTIN · Customer Address — the customer wiring of the shared
// <PartyLookupFields> (components/shared/party-lookup-fields.tsx). Used by the
// SO and JWSO create/edit forms. A vendor form gets its own thin wrapper like
// this one (vendor list hook + vendor accessors); the boxes stay shared.

import type { ReactNode } from 'react';
import type { Client, PartySearchIn } from '@innovic/shared';
import {
  PartyLookupFields,
  type PartyAccessors,
  type PartyLookupBox,
  type PartySearchResult,
} from '@/components/shared/party-lookup-fields';
import type { FormFieldSize } from '@/ui/forms/FormField';
import { partyAddressLines } from '@/lib/print/company';
import { useClient, useClientsList } from '../api';

/** One box's customer list. Active customers only (A10) — the server refuses a
 *  newly linked inactive one; an edit keeps its own customer via useClient. */
function useCustomerSearch(term: string, searchIn: PartySearchIn): PartySearchResult<Client> {
  const t = term.trim();
  const { data, isFetching, error } = useClientsList({
    ...(t ? { search: t, ...(searchIn !== 'any' ? { searchIn } : {}) } : {}),
    isActive: true,
    limit: 50,
    offset: 0,
  });
  return { rows: data?.clients ?? [], loading: isFetching, error };
}

const CLIENT_ACCESSORS: PartyAccessors<Client> = {
  id: (c) => c.id,
  code: (c) => c.code,
  name: (c) => c.name,
  gstin: (c) => c.gstNumber,
  address: (c) => partyAddressLines(c).join(', '),
};

const LABELS = { party: 'Customer', gstin: 'GSTIN', address: 'Customer Address' };

const PLACEHOLDERS = {
  party: '🔍 Type customer code or name…',
  gstin: '🔍 Type GSTIN…',
  address: '🔍 Type address, city or pincode…',
};

export interface CustomerLookupFieldsProps {
  /** id of the Customer box (GSTIN / Address get -gstin / -address). Default clientId. */
  idPrefix?: string | undefined;
  sizes?: Partial<Record<PartyLookupBox, FormFieldSize>> | undefined;
  /** Not on a 12-column FormGrid — see PartyLookupFields.cellClassNames. */
  cellClassNames?: Record<PartyLookupBox, string> | undefined;
  /** The form's header.clientId. */
  value: string | null;
  onChange: (id: string | null, row: Client | null) => void;
  /** Customer box text while the customer row loads (edit form, draft). */
  fallbackLabel?: string | undefined;
  required?: boolean | undefined;
  error?: ReactNode | undefined;
  help?: ReactNode | undefined;
  addSlot?: ReactNode | undefined;
  partyExtra?: ReactNode | undefined;
  disabled?: boolean | undefined;
}

export function CustomerLookupFields(props: CustomerLookupFieldsProps): React.JSX.Element {
  // Same query key as useOrderSupplyPreview's useClient — one request, shared.
  const { data: client } = useClient(props.value ?? undefined);
  return (
    <PartyLookupFields<Client>
      idPrefix={props.idPrefix ?? 'clientId'}
      sizes={props.sizes}
      cellClassNames={props.cellClassNames}
      value={props.value}
      onChange={props.onChange}
      picked={client ?? null}
      fallbackLabel={props.fallbackLabel}
      useSearch={useCustomerSearch}
      accessors={CLIENT_ACCESSORS}
      labels={LABELS}
      placeholders={PLACEHOLDERS}
      required={props.required}
      error={props.error}
      help={props.help}
      addSlot={props.addSlot}
      partyExtra={props.partyExtra}
      disabled={props.disabled}
    />
  );
}
