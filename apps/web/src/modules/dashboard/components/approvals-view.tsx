// ADR-265 — Approvals on the home: THE one list of everything waiting for my
// decision (modules/approvals ApprovalsList), the same list Settings →
// Approvals shows, decided in place. ADR-331: the Home title band (ViewHead)
// like every other Home view; the list below sits 16px in from the menu.

import { ApprovalsList } from '@/modules/approvals/components/approvals-list';
import { ViewHead } from './view-head';

export function ApprovalsView(): React.JSX.Element {
  return (
    <>
      <ViewHead title="Approvals" />
      <div className="dh-fillbody">
        <ApprovalsList sticky={false} homeView />
      </div>
    </>
  );
}
