// ADR-350: when Store is told, and the words of both messages. No DB.
import { describe, expect, it } from 'vitest';
import { jcIssueNote } from '../dashboard/personal/jc-issue-notes';
import { buildJcIssuePushPayload, buildPartyGrnPushPayload } from '../push/payload';
import { jcIssueNoticeDue } from './jc-issue-rule';

const told = (totalQty: number, cleared = false) => ({ totalQty, cleared });

describe('jcIssueNoticeDue', () => {
  it('first material: told; nothing to issue: not', () => {
    expect(jcIssueNoticeDue({ qty: 10, issued: 0 }, undefined)).toBe(true);
    expect(jcIssueNoticeDue({ qty: 0, issued: 10 }, undefined)).toBe(false);
  });
  it('same material, or a part issue: no second message', () => {
    expect(jcIssueNoticeDue({ qty: 10, issued: 0 }, told(10))).toBe(false);
    expect(jcIssueNoticeDue({ qty: 6, issued: 4 }, told(10))).toBe(false);
  });
  it('more material after a part issue: a new message', () => {
    expect(jcIssueNoticeDue({ qty: 9, issued: 4 }, told(10))).toBe(true);
  });
  it('material reversed (less than before): no message', () => {
    expect(jcIssueNoticeDue({ qty: 5, issued: 0 }, told(10))).toBe(false);
  });
  it('all issued, then material again: a new message', () => {
    expect(jcIssueNoticeDue({ qty: 2, issued: 8 }, told(10, true))).toBe(true);
  });
});

const id = '11111111-1111-4111-8111-111111111111';
const jc = '22222222-2222-4222-8222-222222222222';

describe('the words', () => {
  const row = {
    id,
    jobCardId: jc,
    code: 'IN-JC-26-00170',
    ts: '2026-12-24T09:00:00.000Z',
    qty: 49,
    liveQty: 40,
    newest: true,
  };
  const read = (r: typeof row): string =>
    jcIssueNote(r)
      .text.map((t) => ('code' in t ? t.code : t.text))
      .join('');
  it('bell: the newest reads the live figure', () => {
    expect(read(row)).toBe('IN-JC-26-00170 released: 40 to issue');
    expect(jcIssueNote(row).open).toBe(true);
  });
  it('bell: issued, or an older note, is the past fact', () => {
    for (const r of [
      { ...row, liveQty: 0 },
      { ...row, newest: false },
    ]) {
      expect(read(r)).toBe('IN-JC-26-00170 released with 49 to issue');
      expect(jcIssueNote(r).open).toBe(false);
    }
  });
  it('pop-up for Store opens New Item Issue on that card', () => {
    expect(
      buildJcIssuePushPayload({
        noticeId: id,
        jobCardId: jc,
        code: 'IN-JC-26-00170',
        jwsoCode: 'IN-JW-00064',
        itemCode: 'ABC-RM',
        qty: 49,
      }),
    ).toMatchObject({
      title: 'Item to issue · IN-JC-26-00170',
      body: 'Job Card released: 49 to issue\nIN-JW-00064 · ABC-RM',
      href: `/issue-register/new?issueAgainst=job_card&jobCardId=${jc}`,
    });
  });
  it('pop-up for QC opens Incoming QC on that Party GRN; blanks are left out', () => {
    expect(
      buildPartyGrnPushPayload({
        noticeId: id,
        partyGrnId: jc,
        code: 'PGRN-00092',
        customer: null,
        orderCode: 'IN-JW-00064',
        qty: 5,
      }),
    ).toMatchObject({
      title: 'Incoming QC pending · PGRN-00092',
      body: '5 received, waiting for Incoming QC\nIN-JW-00064',
      href: `/incoming-qc?pgrn=${jc}`,
    });
  });
});
