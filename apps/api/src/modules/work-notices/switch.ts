/** ADR-350: WORK_NOTICES_ENABLED=false stops the Store and QC messages. */
export const WORK_NOTICES_ENV = 'WORK_NOTICES_ENABLED';
export const workNoticesOn = (): boolean => process.env[WORK_NOTICES_ENV] !== 'false';
