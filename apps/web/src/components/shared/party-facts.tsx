// <PartyFacts> — a customer's / vendor's GSTIN and Address shown READ-ONLY
// beside its name, on screens where the party is not picked but comes from the
// source document (Party GRN, CMR, Dispatch, Invoice, JW Invoice / Return,
// JW DC, OSP DC / GRN against PO…). Owner ask 2026-12-23, Group B. The twin of
// the picking <PartyLookupFields>; same labels, same "—" for a blank.
//
// Live from the master (useClient / useVendor — the same query keys the rest
// of the app uses, so a page that already loads the party makes no extra
// request), unless `copy` is given: a tax document's own saved copy (Invoice,
// Dispatch — owner D1: the detail page shows what was printed and filed).
//
// Two looks: `as="form"` (default) = read-only FormFields for a FormGrid or,
// with `cellClassNames`, plain cells for a Cluster / two-column pop-up;
// `as="cluster"` = ClusterFacts for a detail page's Cluster.

import { partyAddressLines } from '@/lib/print/company';
import { useClient } from '@/modules/clients/api';
import { useVendor } from '@/modules/vendors/api';
import { ClusterFact, FormField } from '@/ui/forms';
import type { FormFieldSize } from '@/ui/forms/FormField';

export type PartyFact = 'party' | 'gstin' | 'address';

export interface PartyFactsProps {
  kind: 'client' | 'vendor';
  /** The party's master id. Null / undefined = nothing loaded: every fact "—". */
  id: string | null | undefined;
  /** The name to show in the party fact (the screen already has it). */
  name?: string | null | undefined;
  /** Which facts to render, in this order. Default GSTIN + Address — the name
   *  is usually already on the screen. */
  show?: readonly PartyFact[] | undefined;
  /** A saved copy that wins over the live master (tax documents). */
  copy?:
    | {
        gstin?: string | null | undefined;
        addressLine1?: string | null | undefined;
        city?: string | null | undefined;
        state?: string | null | undefined;
        pincode?: string | null | undefined;
      }
    | undefined;
  as?: 'form' | 'cluster' | undefined;
  /** as="form" on a 12-column FormGrid. Default party md, gstin md, address md. */
  sizes?: Partial<Record<PartyFact, FormFieldSize>> | undefined;
  /** as="form" off a FormGrid: plain `form-grp` cells with these classes. */
  cellClassNames?: Partial<Record<PartyFact, string>> | undefined;
  /** as="cluster": cells each fact takes in its row. Default 1. */
  spans?: Partial<Record<PartyFact, 1 | 2 | 3 | 4>> | undefined;
}

const BLANK = '—';

export function PartyFacts(props: PartyFactsProps): React.JSX.Element {
  // Both hooks every render (rules of hooks); only the matching one is enabled.
  const { data: client } = useClient(props.kind === 'client' ? (props.id ?? undefined) : undefined);
  const { data: vendor } = useVendor(props.kind === 'vendor' ? (props.id ?? undefined) : undefined);
  const master = props.kind === 'client' ? client : vendor;
  const live = master && master.id === props.id ? master : null;

  const copy = props.copy;
  const gstin = (copy ? copy.gstin : live?.gstNumber)?.trim() || null;
  const src = copy ?? live;
  const address =
    partyAddressLines(
      src
        ? {
            addressLine1: src.addressLine1 ?? null,
            city: src.city ?? null,
            state: src.state ?? null,
            pincode: src.pincode ?? null,
          }
        : null,
    ).join(', ') || null;
  const values: Record<PartyFact, string | null> = {
    party: props.name?.trim() || null,
    gstin,
    address,
  };
  const labels: Record<PartyFact, string> = {
    party: props.kind === 'client' ? 'Customer' : 'Vendor',
    gstin: 'GSTIN',
    address: props.kind === 'client' ? 'Customer Address' : 'Vendor Address',
  };
  const show = props.show ?? (['gstin', 'address'] as const);

  return (
    <>
      {show.map((f) => {
        const v = values[f];
        if (props.as === 'cluster') {
          return (
            <ClusterFact
              key={f}
              label={labels[f]}
              value={v ?? BLANK}
              empty={!v}
              num={f === 'gstin'}
              span={props.spans?.[f] ?? 1}
              {...(v ? { title: v } : {})}
            />
          );
        }
        const text = (
          <div
            className="text2"
            title={v ?? undefined}
            style={{
              fontSize: 'var(--fs-sm)',
              fontWeight: 600,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {v ?? BLANK}
          </div>
        );
        const cell = props.cellClassNames?.[f];
        if (props.cellClassNames) {
          return (
            <div key={f} className={cell ? `form-grp ${cell}` : 'form-grp'}>
              <span className="form-label">{labels[f]}</span>
              {text}
            </div>
          );
        }
        return (
          <FormField key={f} label={labels[f]} size={props.sizes?.[f] ?? 'md'}>
            {text}
          </FormField>
        );
      })}
    </>
  );
}
