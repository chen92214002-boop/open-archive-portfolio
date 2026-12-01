import type { DocPreview } from './DocViewer';

/**
 * One document row: a script, a deck, a PDF portfolio, a zip of stills.
 *
 * Empty it is a dashed box; filled it is a single line carrying the original
 * file name (the copy on disk gets a hashed name, so the name kept in
 * content.ts is what the visitor reads) and its size.
 *
 * Where a click leads depends on what the browser can do with the format:
 * - PDF / text / image → open in a tab (a PDF opens in the browser's own
 *   reader, which is what "点击打开" means to a reader);
 * - .docx → rendered in place by DocViewer, because a browser refuses to
 *   display Word and a download prompt looks like a broken link;
 * - anything else (PPT, Excel, zip) → download, since no browser can show it.
 *
 * `id` + `array` + `slot` are the markers the editor writes back into
 * content.ts, so the same row serves a paragraph inside `reasons` and a plain
 * field on `templateResume`.
 */
export const VIEWABLE_FILE = /\.(pdf|png|jpe?g|webp|gif|avif|svg|txt|md|json)$/i;
export const WORD_FILE = /\.docx$/i;
export const PDF_FILE = /\.pdf$/i;

export default function FileSlot({ id, array, slot = 1, file, fileName, fileBytes, onOpenDoc, onOpenPdf, hint }: {
  id: string;
  array: string;
  slot?: 1 | 2;
  file?: string | null;
  fileName?: string | null;
  fileBytes?: number;
  onOpenDoc?: (doc: DocPreview) => void;
  /** A PDF is rendered in place, like a Word file — no new tab, no download. */
  onOpenPdf?: (pdf: { src: string; name: string }) => void;
  /** Line under the label in the empty state, e.g. "简历 PDF / 作品集". */
  hint?: string;
}) {
  const slotId = String(slot);
  if (file) {
    const size = fileBytes && fileBytes > 0
      ? (fileBytes >= 1048576 ? `${(fileBytes / 1048576).toFixed(1)}MB` : `${Math.max(1, Math.round(fileBytes / 1024))}KB`)
      : '';
    const clean = file.split('?')[0];
    const inline = VIEWABLE_FILE.test(clean);
    const word = WORD_FILE.test(clean);
    const pdf = PDF_FILE.test(clean);
    // Both of these open a reader layer inside the page. A new tab would be the
    // natural thing in a browser, but an embedded preview swallows it, and the
    // row then reads as a link that does nothing.
    const inPlace = word || pdf;
    const name = fileName || '附件';
    const label = (
      <>
        <span className="archive-detail-file-mark" aria-hidden="true">{inPlace ? '▤' : inline ? '↗' : '↓'}</span>
        <span className="archive-detail-file-name">{name}</span>
        {size && <small>{size}</small>}
      </>
    );
    const row = inPlace ? (
      <button
        type="button"
        className="archive-detail-file is-doc"
        onClick={() => (pdf ? onOpenPdf?.({ src: file, name }) : onOpenDoc?.({ src: file, name }))}
        title="在页面里打开"
        data-oa-add-file={id}
        data-oa-file-slot={slotId}
        data-oa-file-array={array}
      >
        {label}
      </button>
    ) : (
      <a
        className="archive-detail-file"
        href={file}
        {...(inline ? { target: '_blank', rel: 'noreferrer' } : { download: name })}
        title={inline ? '在新标签页打开' : '此格式浏览器无法直接打开，点击下载'}
        data-oa-add-file={id}
        data-oa-file-slot={slotId}
        data-oa-file-array={array}
      >
        {label}
      </a>
    );
    // Two authoring controls sit beside the row rather than inside it: a button
    // cannot nest in the link a reader clicks. They are hidden outside edit
    // mode, where the row has exactly one meaning — open this file.
    return (
      <span className="archive-file-cell">
        {row}
        <button
          type="button"
          className="archive-detail-file-replace"
          data-oa-replace-file={id}
          data-oa-file-array={array}
          data-oa-file-slot={slotId}
          title="换一个文件（不会删除原文件）"
          aria-label="换一个文件"
        >⇄</button>
        <button
          type="button"
          className="archive-detail-file-remove"
          data-oa-remove-file={id}
          data-oa-file-array={array}
          data-oa-file-slot={slotId}
          title="删除这个文件"
          aria-label="删除这个文件"
        >×</button>
      </span>
    );
  }
  return (
    <button type="button" className="archive-detail-file-empty" data-oa-add-file={id} data-oa-file-slot={slotId} data-oa-file-array={array}>
      <span>{slot === 2 ? '＋ 插入第 2 个文件' : '＋ 插入文件'}</span>
      <small>{hint ?? 'PDF / Word / PPT / Excel / 压缩包'}</small>
    </button>
  );
}
