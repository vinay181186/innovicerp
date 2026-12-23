/** The op_log.log_no marker every Op Entry write stamps: `LOG-<yyyymmddhhmmss>`.
 *  Not unique by spec (ADR-011 #4 acknowledges legacy log_no duplicates); the
 *  uuid PK is the addressable id. Shared by op-entry and the manual NC reject
 *  (ADR-346) so both write the same shape. Never 'LOG-NC-…' — v_jc_op_status
 *  reads that prefix as an NC re-inject. */
export function nextOpLogNo(): string {
  const stamp = new Date()
    .toISOString()
    .replace(/[-:T.Z]/g, '')
    .slice(0, 14);
  return `LOG-${stamp}`;
}
