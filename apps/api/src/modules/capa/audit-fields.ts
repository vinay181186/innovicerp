// CAPA fields compared for the Activity Log "Edited" line (C2, owner approved
// 2026-12-03; AS9100D 10.2 / 7.5.3.2 — corrective-action history is traceable).
// Labels are the CAPA screen's own (capa-edit-modal / capa-view).
import type { DiffField } from '../../lib/audit-trail';

export const CAPA_FIELDS: readonly DiffField[] = [
  { key: 'problem', label: 'Problem' },
  { key: 'rootCauseMethod', label: 'Method' },
  { key: 'rootCause', label: 'Root Cause' },
  { key: 'correctiveAction', label: 'Corrective Action' },
  { key: 'responsible', label: 'Responsible' },
  { key: 'targetDate', label: 'Target Date' },
  { key: 'verification', label: 'Verification' },
  { key: 'verifiedBy', label: 'Verified By' },
  { key: 'verifiedDate', label: 'Verification Date' },
  { key: 'preventiveAction', label: 'Preventive Action' },
  { key: 'effectiveness', label: 'Effectiveness' },
  { key: 'reviewDate', label: 'Review Date' },
  { key: 'status', label: 'CAPA Status' },
];
