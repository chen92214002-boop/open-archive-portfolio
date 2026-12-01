// Inline emphasis inside a single stored string.
//
// Copy lives in `content.ts` as one plain string per field, so a "bold" choice
// used to be a CSS rule for the whole paragraph. Partial emphasis is written
// into the string itself as `**…**`, which survives every save because it is
// just characters — no extra files, no markup to escape, and it still reads
// fine in the source file.
//
// Everything here is pure so both the page (render) and the editor (write back)
// agree on what the markers mean.

export type BoldRun = { text: string; bold: boolean };

const MARK = '**';

export function splitBold(raw: string): BoldRun[] {
  const source = typeof raw === 'string' ? raw : String(raw ?? '');
  const out: BoldRun[] = [];
  const re = /\*\*([^*]+)\*\*/g;
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = re.exec(source))) {
    if (match.index > last) out.push({ text: source.slice(last, match.index), bold: false });
    out.push({ text: match[1], bold: true });
    last = match.index + match[0].length;
  }
  if (last < source.length) out.push({ text: source.slice(last), bold: false });
  return out.length ? out : [{ text: source, bold: false }];
}

/** The words a reader sees — markers removed. */
export function plainFromRaw(raw: string): string {
  return splitBold(raw)
    .map((run) => run.text)
    .join('');
}

/** Serialise runs back into `**…**` form, merging neighbours with equal weight. */
export function runsToRaw(runs: BoldRun[]): string {
  const merged: BoldRun[] = [];
  for (const run of runs) {
    if (!run.text) continue;
    const last = merged[merged.length - 1];
    if (last && last.bold === run.bold) last.text += run.text;
    else merged.push({ text: run.text, bold: run.bold });
  }
  return merged.map((run) => (run.bold ? `${MARK}${run.text}${MARK}` : run.text)).join('');
}

/**
 * Bold (or un-bold) the plain-text range [start, end) of a stored string.
 * Works with a partial overlap — the affected run is split, the rest keeps the
 * weight it already had.
 */
export function applyBoldToRange(raw: string, start: number, end: number, bold: boolean): string {
  if (end <= start) return raw;
  const runs = splitBold(raw);
  const out: BoldRun[] = [];
  let pos = 0;
  for (const run of runs) {
    const runStart = pos;
    const runEnd = pos + run.text.length;
    pos = runEnd;
    if (runEnd <= start || runStart >= end) {
      out.push({ ...run });
      continue;
    }
    const cutFrom = Math.max(runStart, start) - runStart;
    const cutTo = Math.min(runEnd, end) - runStart;
    if (cutFrom > 0) out.push({ text: run.text.slice(0, cutFrom), bold: run.bold });
    out.push({ text: run.text.slice(cutFrom, cutTo), bold });
    if (cutTo < run.text.length) out.push({ text: run.text.slice(cutTo), bold: run.bold });
  }
  return runsToRaw(out);
}

/**
 * Carry existing emphasis over to edited copy: every bold run is looked for in
 * the new words (in order) and re-wrapped where it still exists. Words the user
 * deleted simply stop being bold, which is what they would expect.
 */
export function mergeBold(oldRaw: string, nextPlain: string): string {
  const runs = splitBold(oldRaw).filter((run) => run.bold && run.text.trim());
  if (!runs.length) return nextPlain;
  let out = '';
  let cursor = 0;
  for (const run of runs) {
    const at = nextPlain.indexOf(run.text, cursor);
    if (at < 0) continue;
    out += nextPlain.slice(cursor, at) + `${MARK}${run.text}${MARK}`;
    cursor = at + run.text.length;
  }
  return out + nextPlain.slice(cursor);
}

/** Paint a stored string into an element, keeping the markers on the element. */
export function renderRaw(el: HTMLElement, raw: string) {
  el.setAttribute('data-oa-raw', raw);
  el.textContent = '';
  for (const run of splitBold(raw)) {
    if (!run.text) continue;
    if (run.bold) {
      const strong = document.createElement('strong');
      strong.textContent = run.text;
      el.appendChild(strong);
    } else {
      el.appendChild(document.createTextNode(run.text));
    }
  }
}

export default function RichText({ text }: { text: string }) {
  const runs = splitBold(text);
  if (runs.length === 1 && !runs[0].bold) return <>{runs[0].text}</>;
  return (
    <>
      {runs.map((run, index) =>
        run.bold ? <strong key={index}>{run.text}</strong> : run.text,
      )}
    </>
  );
}
