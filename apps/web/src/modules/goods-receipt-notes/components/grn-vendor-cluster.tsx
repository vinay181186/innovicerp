// Rows 2-3 of every GRN header grid — WHO DELIVERED IT.
//
// The create screens (against PO / DC / NC): Vendor (two) · Vendor Code ·
// GSTIN, then Vendor Address on its own continuation row. It was written out
// four times, byte for byte, in the three create forms and the edit form, and
// so was the `useVendor` read behind it. One copy, one answer: Vendor Code,
// GSTIN and Address come off the vendor master through the same hook the GRN
// detail page uses, so the receipt screens and the saved GRN can never show
// different codes for one vendor.
//
// The edit screen lets the vendor be changed: it hands in `lookup`, the three
// linked boxes Vendor (two) · GSTIN · Vendor Address (VendorLookupFields), as
// the first row; the continuation row then carries only Vendor Code, so GSTIN
// and Address are never shown twice. This component does not know, and must
// not ask, which screen it is on — it reads the props.

import type { ReactNode } from 'react';
import { PartyFacts } from '@/components/shared/party-facts';
import { useVendor } from '@/modules/vendors/api';
import { Cluster, ClusterFact } from '@/ui/forms';

export interface GrnVendorClusterProps {
  /** The vendor master row to read Vendor Code and GSTIN from. Undefined (a
   *  free-text vendor, or nothing picked yet) leaves both cells a quiet dash. */
  vendorId?: string | null | undefined;
  /** The vendor's NAME, for the read-only Vendor cell this component then
   *  builds itself (the three create screens derive it from the picked source
   *  document). Ignored when `lookup` is given. */
  vendorLabel?: string | undefined;
  /** What the Vendor cell says when `vendorLabel` is empty — where the name is
   *  going to come FROM, e.g. "— from the PO —". */
  vendorFrom?: string | undefined;
  /** The edit screen's linked Vendor · GSTIN · Vendor Address boxes
   *  (VendorLookupFields with `cellClassNames` party `cl-span-2`) — a full row
   *  of four cells. Given this, `vendorLabel` / `vendorFrom` are not read and
   *  the GSTIN / Address facts are not drawn (the boxes already show them). */
  lookup?: ReactNode;
  /** Shown in the Vendor Code cell when the vendor is NOT in the master — the
   *  document's own `vendorCodeText` snapshot, or the edit screen's free-text
   *  box for it. A string is rendered as the fact's value; a node is rendered
   *  in place of the whole cell. */
  codeFallback?: ReactNode;
}

export function GrnVendorCluster({
  vendorId,
  vendorLabel = '',
  vendorFrom,
  lookup,
  codeFallback,
}: GrnVendorClusterProps): React.JSX.Element {
  // One fetch per screen, deduped by TanStack Query against the detail page's
  // own read of the same vendor (PartyFacts reads the same query key).
  const { data: master } = useVendor(vendorId || undefined);
  const code = master?.code ?? null;
  const gstin = master?.gstNumber ?? null;
  // The LINK decides which cell this is, never the fetch: keying off `code`
  // would flash the "not linked" box for one render while the master row is
  // still loading for a vendor that is perfectly well linked.
  const linked = Boolean(vendorId);
  const fallbackIsCell = codeFallback !== undefined && typeof codeFallback !== 'string';
  const fallbackText = typeof codeFallback === 'string' ? codeFallback : null;
  const shown = linked ? code : fallbackText;

  const codeCell =
    !linked && fallbackIsCell ? (
      codeFallback
    ) : (
      <ClusterFact
        label="Vendor Code"
        num
        value={shown ?? '—'}
        empty={!shown}
        {...(shown ? { title: shown } : {})}
      />
    );

  if (lookup !== undefined) {
    return (
      <>
        <Cluster name="Vendor">{lookup}</Cluster>
        <Cluster name={null}>{codeCell}</Cluster>
      </>
    );
  }

  return (
    <>
      <Cluster name="Vendor">
        <ClusterFact
          label="Vendor"
          span={2}
          value={vendorLabel || vendorFrom || '—'}
          empty={!vendorLabel}
          {...(vendorLabel ? { title: vendorLabel } : {})}
        />
        {codeCell}
        <ClusterFact
          label="GSTIN"
          num
          value={gstin ?? '—'}
          empty={!gstin}
          {...(gstin ? { title: gstin } : {})}
        />
      </Cluster>
      <Cluster name={null}>
        <PartyFacts
          kind="vendor"
          id={vendorId || null}
          show={['address']}
          as="cluster"
          spans={{ address: 4 }}
        />
      </Cluster>
    </>
  );
}
