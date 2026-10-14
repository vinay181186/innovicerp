// ADR-230 v2 — a minimal Server-Sent Events parser for a fetch() body.
//
// fetch streaming is used instead of EventSource so the Authorization header
// can be sent (EventSource cannot set headers, and a token in the URL ends up
// in proxy logs). That means parsing the wire format ourselves — this file,
// per the WHATWG event-stream rules that matter here:
//   - lines end in \n, \r\n or \r; a chunk may end mid-line or mid-\r\n
//   - `field: value` (one optional space after the colon is dropped)
//   - several `data:` lines join with \n
//   - a line starting with `:` is a comment (the server's ping)
//   - a blank line dispatches the event; an event with no data is dropped
//     (the spec's rule — the server always sends `data:` on events it means)

export interface SseEvent {
  /** `message` when the server named none. */
  event: string;
  data: string;
}

export class SseParser {
  private buffer = '';
  private eventName = '';
  private dataLines: string[] = [];
  /** A chunk that ended on \r: a following \n belongs to the same line end. */
  private pendingCr = false;

  /** Feed decoded text; returns the events completed by it, in order. */
  feed(chunk: string): SseEvent[] {
    let text = chunk;
    if (this.pendingCr && text.startsWith('\n')) text = text.slice(1);
    this.pendingCr = false;
    this.buffer += text;

    const events: SseEvent[] = [];
    let start = 0;
    for (let i = 0; i < this.buffer.length; i++) {
      const ch = this.buffer[i];
      if (ch !== '\n' && ch !== '\r') continue;
      const line = this.buffer.slice(start, i);
      if (ch === '\r') {
        if (i + 1 === this.buffer.length) this.pendingCr = true;
        else if (this.buffer[i + 1] === '\n') i++;
      }
      start = i + 1;
      const event = this.line(line);
      if (event) events.push(event);
    }
    this.buffer = this.buffer.slice(start);
    return events;
  }

  private line(line: string): SseEvent | null {
    if (line === '') return this.dispatch();
    if (line.startsWith(':')) return null; // comment / ping
    const colon = line.indexOf(':');
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? '' : line.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    if (field === 'event') this.eventName = value;
    else if (field === 'data') this.dataLines.push(value);
    // `id` and `retry` are not used: the transport has its own backoff, and
    // a missed change is closed by the re-read on reconnect, not by replay.
    return null;
  }

  private dispatch(): SseEvent | null {
    const event = this.eventName || 'message';
    const hasData = this.dataLines.length > 0;
    const data = this.dataLines.join('\n');
    this.eventName = '';
    this.dataLines = [];
    return hasData ? { event, data } : null;
  }
}
