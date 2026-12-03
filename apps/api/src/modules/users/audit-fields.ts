// Login fields compared for the Activity Log "Edited" line (C2, owner approved
// 2026-12-03; AS9100D 7.5.3.2 — who changed whose access, and when).
// Passwords are never compared or logged.
import type { DiffField } from '../../lib/audit-trail';

export const USER_FIELDS: readonly DiffField[] = [
  { key: 'fullName', label: 'Name' },
  { key: 'role', label: 'Role' },
  { key: 'phone', label: 'Phone' },
  { key: 'isActive', label: 'Status', format: (v) => (v ? 'Active' : 'Inactive') },
  { key: 'approvalLimit', label: 'Approval Limit' },
  { key: 'desktopPopups', label: 'Desktop Pop-ups' },
];
