// ADR-332 (D2-2) — the state and the save of the Item Issue form's Customer RM
// mode, kept out of create.tsx. Books through the EXISTING writer
// (POST /party-material-issues, createPartyMaterialIssue) — no second writer
// (§20.1). Its own idempotency key: the plugin refuses one key on two paths, so
// it never shares the store slip's key (R2, ADR-172).
import type { CreatePartyMaterialIssueInput, PartyMaterialIssue } from '@innovic/shared';
import { useState } from 'react';
import { effectiveFormPerms, useMyAccess } from '@/lib/access-control';
import { useSaveKey } from '@/lib/use-save-key';
import {
  useCreatePartyMaterialIssue,
  usePartyMaterialIssuable,
} from '../../party-material-issues/api';
import { customerRmBlockReason, parseCustomerRmQty } from './customer-rm-issue-line';

export interface CustomerRmSaveArgs {
  issueDate: string;
  jobCardId: string;
  jcCode: string | undefined;
  purpose: string;
  issuedToUserId: string | null;
  issuedToText: string;
  remarks: string;
  onError: (message: string) => void;
  onSaved: (created: PartyMaterialIssue, message: string) => void;
}

export function useCustomerRmIssue(jobCardId: string | null, jcCode: string | undefined) {
  const [qtyText, setQtyText] = useState('');
  const saveKey = useSaveKey();
  const mut = useCreatePartyMaterialIssue(saveKey);
  const q = usePartyMaterialIssuable(jobCardId);
  const { data: eff } = useMyAccess();
  const canEnter = effectiveFormPerms(eff, 'party_create').entry;
  const block = customerRmBlockReason(q.data, jcCode);
  const canSave = Boolean(q.data) && !block && canEnter && !mut.isPending;

  const save = (a: CustomerRmSaveArgs): void => {
    const iss = q.data;
    if (!canEnter) return a.onError('Your access does not include Customer Material entry.');
    if (!iss) return a.onError('The customer RM is still loading — try again in a moment.');
    if (block) return a.onError(block);
    if (!iss.jobWorkOrderId) return a.onError('This Job Card has no Job Work Order line.');
    if (!a.issueDate) return a.onError('Issue Date is required.');
    if (!a.issuedToUserId && !a.issuedToText.trim())
      return a.onError('Pick who received it, or type a name.');
    if (a.purpose.trim().length < 3) return a.onError('Enter the Purpose (at least 3 characters).');
    const parsed = parseCustomerRmQty(qtyText, iss);
    if (!parsed.ok) return a.onError(parsed.error);

    const input: CreatePartyMaterialIssueInput = {
      issueDate: a.issueDate,
      jobWorkOrderId: iss.jobWorkOrderId,
      jobCardId: a.jobCardId,
      qty: parsed.qty,
      purpose: a.purpose.trim(),
    };
    if (iss.partyMaterialId) input.partyMaterialId = iss.partyMaterialId;
    if (a.issuedToUserId) input.issuedToUserId = a.issuedToUserId;
    else input.issuedToText = a.issuedToText.trim();
    if (a.remarks.trim()) input.remarks = a.remarks.trim();

    const rm = iss.rmItemCode ?? 'customer RM';
    mut.mutate(input, {
      onSuccess: (created) => {
        setQtyText('');
        a.onSaved(
          created,
          `${created.code} — ${created.qty} of ${rm} issued to ${a.jcCode ?? 'the Job Card'}`,
        );
      },
      onError: (e) => a.onError(e instanceof Error ? e.message : 'Could not save the issue.'),
    });
  };

  return {
    issuable: q.data,
    loading: q.isLoading,
    error: q.error,
    qtyText,
    setQtyText,
    canEnter,
    canSave,
    isPending: mut.isPending,
    save,
  };
}
