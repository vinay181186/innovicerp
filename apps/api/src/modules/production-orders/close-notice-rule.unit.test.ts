// ADR-344: when a "ready to close" message is due, and its words. No DB.
import { proCloseNoticeText } from '@innovic/shared';
import { describe, expect, it } from 'vitest';
import { proCloseNote } from '../dashboard/personal/pro-close-notes';
import { buildProClosePushPayload } from '../push/payload';
import { dueNotice, type ToldNotice } from './close-notice-rule';

const at = (finishedQty: number, stockReceivedQty = 0, orderQty = 10) => ({
  orderQty,
  finishedQty,
  stockReceivedQty,
});
const partly = (f: number, s = 0, o = 10): ToldNotice => ({
  kind: 'partly_finished',
  ...at(f, s, o),
  cleared: false,
});
const fully = (f: number, s = 0, o = 10): ToldNotice => ({
  kind: 'fully_finished',
  ...at(f, s, o),
  cleared: false,
});

describe('dueNotice', () => {
  it('nothing finished: no message', () => expect(dueNotice(at(0), [])).toBeNull());
  it('first pieces: one message', () => expect(dueNotice(at(6), [])).toBe('partly_finished'));
  it('more pieces before a close: no second message', () => {
    expect(dueNotice(at(8), [partly(6)])).toBeNull();
  });
  it('part close alone: no message', () => {
    expect(dueNotice(at(8, 6), [partly(8)])).toBeNull();
  });
  it('part close, then more finished: a new message', () => {
    expect(dueNotice(at(8, 6), [partly(6)])).toBe('partly_finished');
  });
  it('fully finished: once, also after a partly message or a part close', () => {
    expect(dueNotice(at(10), [partly(6)])).toBe('fully_finished');
    expect(dueNotice(at(10), [fully(10), partly(6)])).toBeNull();
    expect(dueNotice(at(10, 6), [fully(10)])).toBeNull();
  });
  it('more finished than ordered counts as fully', () => {
    expect(dueNotice(at(11), [])).toBe('fully_finished');
  });
  it('reversed and finished again: no repeat', () => {
    expect(dueNotice(at(6), [fully(10), partly(6)])).toBeNull();
    expect(dueNotice(at(10), [fully(10), partly(6)])).toBeNull();
  });
  it('reversed, then all closed, then more finished: a new message', () => {
    const cleared = (t: ToldNotice): ToldNotice => ({ ...t, cleared: true });
    expect(dueNotice(at(7, 5), [partly(8)])).toBeNull();
    expect(dueNotice(at(7, 5), [cleared(partly(8))])).toBe('partly_finished');
    expect(dueNotice(at(10, 7), [cleared(fully(10))])).toBe('fully_finished');
  });
  it('reversed to nothing and finished again, no close: no repeat', () => {
    expect(dueNotice(at(6), [{ ...partly(6), cleared: true }])).toBeNull();
  });
  it('a close reversed, closed smaller, more finished: a new message', () => {
    expect(dueNotice(at(9, 4), [partly(8, 6), partly(6)])).toBe('partly_finished');
  });
  it('PRO Qty raised after fully finished: told again only at the new target', () => {
    expect(dueNotice(at(10, 0, 15), [fully(10)])).toBeNull();
    expect(dueNotice(at(15, 0, 15), [fully(10)])).toBe('fully_finished');
  });
});

describe('the words', () => {
  const words = (orderQty: number, finishedQty: number, availableToClose: number) =>
    proCloseNoticeText({ orderQty, finishedQty, availableToClose });
  it('partly, fully, last part, nothing left', () => {
    expect(words(10, 6, 6)).toBe(
      '6 of 10 finished. Close 6 now, or Finish Short if no more will be made.',
    );
    expect(words(10, 10, 10)).toBe('all 10 finished. Ready to close.');
    expect(words(10, 10, 4)).toBe('all 10 finished. Close the last 4 now.');
    expect(words(10, 6, 0)).toBe('6 of 10 finished');
  });

  const row = {
    id: 'n1',
    orderId: 'p1',
    code: 'IN-PRO-00123',
    ts: '2026-12-21T09:00:00.000Z',
    orderQty: 10,
    finishedQty: 6,
    liveOrderQty: 10,
    liveFinishedQty: 8,
    availableToClose: 8,
    newest: true,
  };
  const read = (r: typeof row): string =>
    proCloseNote(r)
      .text.map((t) => ('code' in t ? t.code : t.text))
      .join('');
  it('bell: the newest reads the live figures and asks to close', () => {
    expect(proCloseNote(row).open).toBe(true);
    expect(read(row)).toBe(
      'IN-PRO-00123: 8 of 10 finished. Close 8 now, or Finish Short if no more will be made.',
    );
  });
  it('bell: an older one, or nothing left to close, is the fact at that time', () => {
    for (const r of [
      { ...row, newest: false },
      { ...row, availableToClose: 0 },
    ]) {
      expect(proCloseNote(r).open).toBe(false);
      expect(read(r)).toBe('IN-PRO-00123: 6 of 10 finished');
    }
  });
  it('pop-up: same words, opens that order', () => {
    const p = buildProClosePushPayload({
      noticeId: '11111111-1111-4111-8111-111111111111',
      kind: 'fully_finished',
      orderId: '22222222-2222-4222-8222-222222222222',
      code: 'IN-PRO-00123',
      itemName: 'Shaft',
      orderQty: 10,
      finishedQty: 10,
      availableToClose: 10,
    });
    expect(p).toMatchObject({
      title: 'Ready to close · IN-PRO-00123',
      body: 'All 10 finished. Ready to close.\nShaft',
      href: '/production-orders/22222222-2222-4222-8222-222222222222',
    });
  });
});
