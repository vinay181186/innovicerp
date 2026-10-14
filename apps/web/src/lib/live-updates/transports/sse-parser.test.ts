import { describe, expect, it } from 'vitest';
import { SseParser } from './sse-parser';

describe('SseParser (ADR-230 v2)', () => {
  it('parses a named event and an unnamed data event', () => {
    const p = new SseParser();
    expect(p.feed('event: ready\ndata: {}\n\ndata: {"changes":[]}\n\n')).toEqual([
      { event: 'ready', data: '{}' },
      { event: 'message', data: '{"changes":[]}' },
    ]);
  });

  it('joins an event split across chunks at any byte', () => {
    const wire = 'event: ready\ndata: {}\n\ndata: {"changes":[{"table":"jc_ops","id":null}]}\n\n';
    for (let cut = 1; cut < wire.length; cut++) {
      const p = new SseParser();
      const events = [...p.feed(wire.slice(0, cut)), ...p.feed(wire.slice(cut))];
      expect(events).toHaveLength(2);
      expect(events[1]?.data).toBe('{"changes":[{"table":"jc_ops","id":null}]}');
    }
  });

  it('joins multi-line data with \\n', () => {
    const p = new SseParser();
    expect(p.feed('data: line one\ndata: line two\n\n')).toEqual([
      { event: 'message', data: 'line one\nline two' },
    ]);
  });

  it('ignores comments (the ping) and events without data', () => {
    const p = new SseParser();
    expect(p.feed(': ping\n\n: ping\n\nevent: lonely\n\n')).toEqual([]);
  });

  it('accepts \\r\\n and \\r line ends, including a \\r\\n split between chunks', () => {
    const p = new SseParser();
    expect(p.feed('data: a\r\n\r\ndata: b\r\r')).toEqual([
      { event: 'message', data: 'a' },
      { event: 'message', data: 'b' },
    ]);
    const q = new SseParser();
    expect(q.feed('data: c\r')).toEqual([]);
    expect(q.feed('\n\r\n')).toEqual([{ event: 'message', data: 'c' }]);
  });

  it('keeps a value without the optional space, and a field with no colon', () => {
    const p = new SseParser();
    expect(p.feed('data:x\ndata\n\n')).toEqual([{ event: 'message', data: 'x\n' }]);
  });

  it('holds an incomplete event until its blank line arrives', () => {
    const p = new SseParser();
    expect(p.feed('data: half')).toEqual([]);
    expect(p.feed('\n')).toEqual([]);
    expect(p.feed('\n')).toEqual([{ event: 'message', data: 'half' }]);
  });
});
