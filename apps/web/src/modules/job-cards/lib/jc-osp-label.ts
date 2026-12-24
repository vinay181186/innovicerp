import type { JcOspFilter } from '@innovic/shared';

/** The OSP filter's names (ADR-351) — dropdown, count note and Export. */
export const JC_OSP_LABEL: Record<JcOspFilter, string> = {
  immediate: 'Immediate OSP',
  available: 'Available OSP',
};
