// The PR's Vendor boxes: the shared Vendor · GSTIN · Vendor Address trio
// (<VendorLookupFields>, owner 2026-12-23 — pick in any box, the other two fill
// from the vendor master, only the vendor id is saved) plus the one rule that
// makes it safe to have removed the old "Vendor Code (fallback)" box.
//
// The boxes themselves (search state, vendor list hook, dropdowns, carried-text
// note) live in `@/modules/vendors/components/vendor-lookup-fields` — the same
// component the PO header uses. What stays here is what is specific to THIS
// form: the field path (`vendorId`), the required-rule, and the Cluster cells
// (Vendor two of the row's four, GSTIN one, Vendor Address one).
//
// The fallback input is gone, but `vendorCodeText` is NOT. Two kinds of PR hold
// free text and no `vendorId`: ones raised before this change, and every
// OSP-generated PR, which carries the `(vendor TBD)` sentinel written by the BOM
// cascade. Both the Zod refine and the DB CHECK
// (`num_nonnulls(vendor_id, vendor_code_text) >= 1`, ADR-015) accept either, so
// the rule below mirrors the SERVER rule instead of demanding a vendor
// unconditionally — force one and those PRs become permanently uneditable.
// On create there is never carried text, so it reads as a plain
// "Vendor is required".

import type { UseFormReturn } from 'react-hook-form';
import { VendorLookupFields, vendorLabel } from '@/modules/vendors/components/vendor-lookup-fields';
import type { PrFormValues } from './pr-form-values';

/** One full Cluster row: Vendor two cells, GSTIN one, Vendor Address one. */
const VENDOR_CELLS = { party: 'cl-span-2', gstin: '', address: '' } as const;

export interface PrVendorFieldProps {
  form: UseFormReturn<PrFormValues>;
  /** Free-text vendor already stored on this PR (edit only, '' otherwise). Its
   *  presence is what allows the picker to be left empty. */
  carriedVendorText: string;
  /** Vendor code/name joined onto the detail, so an edit form shows the current
   *  vendor before the search page containing it has loaded. */
  initialLabel: string;
  /** Reports the picked vendor's "CODE — Name" (create page's Save & New keeps
   *  the vendor, and needs its label to show it on the fresh form). */
  onPickLabel?: ((label: string) => void) | undefined;
}

export function PrVendorField({
  form,
  carriedVendorText,
  initialLabel,
  onPickLabel,
}: PrVendorFieldProps): React.JSX.Element {
  const { register, setValue, watch, formState } = form;

  const selectedId = watch('vendorId') ?? null;
  const errorMessage = formState.errors.vendorId?.message;

  return (
    <VendorLookupFields
      idPrefix="vendorId"
      value={selectedId}
      onChange={(id, row) => {
        setValue('vendorId', id ?? undefined, { shouldValidate: true });
        onPickLabel?.(id && row ? vendorLabel(row) : '');
      }}
      fallbackLabel={initialLabel}
      required
      carriedText={carriedVendorText}
      error={errorMessage}
      cellClassNames={VENDOR_CELLS}
      partyExtra={
        <input
          type="hidden"
          {...register('vendorId', {
            validate: (v) => Boolean(v) || Boolean(carriedVendorText) || 'Vendor is required.',
          })}
        />
      }
    />
  );
}
