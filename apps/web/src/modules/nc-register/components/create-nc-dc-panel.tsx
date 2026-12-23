// Create DC from an NC — the return-to-vendor challan (docs/QC-NC-HANDLING-
// DESIGN.md §5). Shown on the NC detail while the NC is `return_to_vendor` +
// `disposed` with no challan yet. A pop-up opened from the page's Create DC
// button, like the Dispose pop-up (owner 2026-11-15).

import type { CreateNcDcInput, NcRegister } from '@innovic/shared';
import { Loader2, Truck } from 'lucide-react';
import { useState } from 'react';
import { Modal } from '@/ui/feedback';
import { todayIst } from '@/lib/date';
import { VendorLookupFields } from '@/modules/vendors/components/vendor-lookup-fields';
import { Note } from './nc-note';

// Return-to-vendor challan, raised from the NC (design §5). The DC date defaults
// to today (like every other DC/receipt screen); the qty is not asked because
// the challan line is the NC's full rejected qty by rule (interlock 4).
/** The form lives in the pop-up body; its Save button sits in the footer. */
const FORM_ID = 'create-nc-dc-form';

export function CreateNcDcPanel(props: {
  nc: NcRegister;
  pending: boolean;
  error: string | null;
  onSubmit: (input: CreateNcDcInput) => Promise<void> | void;
  onCancel: () => void;
}): React.JSX.Element {
  const { nc, pending, error, onSubmit, onCancel } = props;
  // Defaults to today, like every other DC / receipt screen (delivery-challans
  // create + receive, nc-register-form). It opened blank before, which left the
  // Save DC button disabled after a vendor was picked — a required ★ field the
  // user could not see was empty. Still editable.
  const [dcDate, setDcDate] = useState(todayIst());
  // Preselect the return vendor from the NC's source when the material came
  // from a vendor (GRN/OSP reject) — the server also defaults it, but showing
  // it here lets the operator see and confirm the supplier. Still overridable.
  const [vendorId, setVendorId] = useState<string | null>(nc.sourceVendorId ?? null);
  // The challan stores the code text alongside the id (the DC's ADR-015
  // pair), taken straight off the picked vendor row.
  const [vendorCodeText, setVendorCodeText] = useState(nc.sourceVendorCode ?? '');
  const [transport, setTransport] = useState('');
  const [vehicleNo, setVehicleNo] = useState('');
  const [remarks, setRemarks] = useState('');

  const canSubmit = dcDate !== '' && vendorId != null && vendorCodeText !== '';

  const submit = (e: React.FormEvent): void => {
    e.preventDefault();
    if (!canSubmit) return;
    void onSubmit({
      dcDate,
      vendorId,
      vendorCodeText,
      transport: transport.trim() || null,
      vehicleNo: vehicleNo.trim() || null,
      remarks: remarks.trim() || null,
    });
  };

  return (
    <Modal
      title={`Create DC: return ${Number(nc.rejectedQty)} pcs to vendor`}
      onClose={onCancel}
      closeLocked={pending}
      size="sm"
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onCancel} disabled={pending}>
            Cancel
          </button>
          <button
            type="submit"
            form={FORM_ID}
            className="btn btn-primary"
            disabled={pending || !canSubmit}
            title={
              canSubmit ? undefined : dcDate === '' ? 'DC Date is required' : 'Vendor is required'
            }
          >
            {pending ? <Loader2 size={13} className="animate-spin" /> : <Truck size={13} />}
            {pending ? 'Saving…' : 'Save DC'}
          </button>
        </>
      }
    >
      <form id={FORM_ID} onSubmit={submit}>
        {/* First, so a failed save is seen without scrolling the pop-up. */}
        {error ? <Note tone="red">{error}</Note> : null}
        <div className="form-grid">
          <div className="form-grp">
            <label className="form-label" htmlFor="ncDcDate">
              DC Date<span className="req">★</span>
            </label>
            <input
              id="ncDcDate"
              type="date"
              className="innovic-input"
              value={dcDate}
              onChange={(e) => setDcDate(e.target.value)}
              required
            />
          </div>
          {/* Vendor · GSTIN · Vendor Address, linked (a pick in any box fills
              the other two). In the two-column grid they flow DC Date · Vendor,
              then GSTIN · Vendor Address. */}
          <VendorLookupFields
            idPrefix="ncDcVendor"
            value={vendorId}
            fallbackLabel={
              nc.sourceVendorId && nc.sourceVendorCode
                ? `${nc.sourceVendorCode}${nc.sourceVendorName ? ` — ${nc.sourceVendorName}` : ''}`
                : ''
            }
            required
            cellClassNames={{ party: '', gstin: '', address: '' }}
            onChange={(id, row) => {
              setVendorId(id);
              setVendorCodeText(id ? (row?.code ?? '') : '');
            }}
          />
          <div className="form-grp">
            <label className="form-label" htmlFor="ncDcTransport">
              Transport
            </label>
            <input
              id="ncDcTransport"
              className="innovic-input"
              maxLength={200}
              value={transport}
              onChange={(e) => setTransport(e.target.value)}
            />
          </div>
          <div className="form-grp">
            <label className="form-label" htmlFor="ncDcVehicle">
              Vehicle No.
            </label>
            <input
              id="ncDcVehicle"
              className="innovic-input"
              maxLength={50}
              value={vehicleNo}
              onChange={(e) => setVehicleNo(e.target.value)}
            />
          </div>
          <div className="form-grp form-full">
            <label className="form-label" htmlFor="ncDcRemarks">
              Remarks
            </label>
            <textarea
              id="ncDcRemarks"
              className="innovic-textarea"
              rows={2}
              maxLength={500}
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
            />
          </div>
        </div>
      </form>
    </Modal>
  );
}
