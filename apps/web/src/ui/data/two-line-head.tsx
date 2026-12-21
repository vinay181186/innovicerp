// The two-line column heading, shared by every table with narrow qty columns.
// Give the column a plain `label` too: Columns ▾, filters and Export read that.

/** Way 4 (owner 2026-12-03): a long heading on two lines, split where the
 *  longer line is shortest, so narrow qty columns fit. One word stays as is. */
export function twoLineHead(label: string): React.ReactNode {
  const words = label.split(' ');
  if (words.length < 2) return label;
  let best = 1;
  let bestLen = Infinity;
  for (let i = 1; i < words.length; i += 1) {
    const len = Math.max(words.slice(0, i).join(' ').length, words.slice(i).join(' ').length);
    if (len < bestLen) {
      bestLen = len;
      best = i;
    }
  }
  return (
    <>
      {words.slice(0, best).join(' ')}
      <br />
      {words.slice(best).join(' ')}
    </>
  );
}
