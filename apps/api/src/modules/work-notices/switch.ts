/** ADR-350: WORK_NOTICES_ENABLED=false stops the Store and QC messages. Never
 *  on under test: a test GRN must not send pop-ups, and its clean-up deletes it. */
export const WORK_NOTICES_ENV = 'WORK_NOTICES_ENABLED';
export const workNoticesOn = (): boolean =>
  process.env['NODE_ENV'] !== 'test' && process.env[WORK_NOTICES_ENV] !== 'false';
