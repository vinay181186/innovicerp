// Job Card → Material tab (ADR-193 3b): read-only. What the card needs, what
// the store issued / got back, and the slips — plus a link to issue more.
import { Link } from '@tanstack/react-router';
import { Loader2 } from 'lucide-react';
import { effectiveFormPerms, useMyAccess } from '@/lib/access-control';
import { useJcMaterial } from '../api';
import { IssueSlipList } from './issue-slip-list';
import { JcCustomerMaterialTable } from './jc-customer-material';
import { JcMaterialTable } from './jc-material-table';
import { RefreshFailedNote, hardError } from '@/lib/refresh-failed-note';

export function JcMaterialPanel({
  jobCardId,
  stopped = false,
}: {
  jobCardId: string;
  stopped?: boolean;
}): React.JSX.Element {
  const query = useJcMaterial(jobCardId);
  const { data, isLoading, isError, error } = query;
  const { data: eff } = useMyAccess();
  const canIssue = effectiveFormPerms(eff, 'issue_create').entry && !stopped;
  // ADR-332 — a Job-Work card issues the customer's -RM as a Customer Material
  // Issue: that needs the Customer Material (party_create) Entry tick.
  const canIssueCustomerRm =
    effectiveFormPerms(eff, 'party_create').entry &&
    effectiveFormPerms(eff, 'issue_create').entry &&
    !stopped;
  if (isLoading)
    return (
      <div className="text3" style={{ fontSize: 'var(--fs-xs)' }}>
        <Loader2 size={14} className="inline animate-spin" /> Loading…
      </div>
    );
  // No view right on Material (403) — say so plainly, not the raw server text.
  if (isError && (error as { status?: number }).status === 403)
    return (
      <div className="text3" style={{ fontSize: 'var(--fs-xs)' }}>
        Your access does not include the Material view.
      </div>
    );
  if (!data || hardError(query))
    return (
      <div style={{ color: 'var(--red2)', fontSize: 'var(--fs-sm)' }}>
        {error instanceof Error ? error.message : 'Could not load material.'}
      </div>
    );
  const cm = data.customerMaterial ?? null;
  return (
    <div>
      <RefreshFailedNote show={isError} />
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 'var(--sp-2)',
          marginBottom: 'var(--sp-2)',
        }}
      >
        <span className="text3" style={{ fontSize: 'var(--fs-xs)' }}>
          Order Qty <b className="mono">{data.orderQty}</b>
        </span>
        {(cm ? canIssueCustomerRm && cm.toIssueQty > 0 : canIssue) ? (
          <Link
            to="/issue-register/new"
            search={{ issueAgainst: 'job_card', jobCardId }}
            className="btn btn-primary btn-sm"
            style={{ marginLeft: 'auto' }}
          >
            Issue from Store
          </Link>
        ) : null}
      </div>
      {cm ? (
        <>
          {cm.requiredQty === 0 ? (
            <div
              className="text3"
              style={{ fontSize: 'var(--fs-sm)', marginBottom: 'var(--sp-2)' }}
            >
              Rework / replacement card — material is issued to the original Job Card.
            </div>
          ) : null}
          <JcCustomerMaterialTable cm={cm} />
          {/* Own-stock slips raised on this card before ADR-332 stay visible. */}
          {data.issues.length > 0 ? <IssueSlipList issues={data.issues} /> : null}
        </>
      ) : (
        <>
          <JcMaterialTable data={data} />
          <IssueSlipList issues={data.issues} />
        </>
      )}
    </div>
  );
}
