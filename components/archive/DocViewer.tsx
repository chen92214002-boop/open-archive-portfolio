import { useEffect, useRef, useState } from 'react';
import { ArrowDownToLine, X } from 'lucide-react';

/**
 * A .docx opened the way a reader expects — as the document itself, not as a
 * file in the downloads folder.
 *
 * Browsers cannot render Word files on their own: the format is a ZIP of XML
 * parts, so a click on the link either downloads it or opens a blank tab. The
 * only honest fix is to parse it in the page, which is what `docx-preview`
 * does — it keeps headings, tables, images and page breaks, and the library is
 * pulled in on demand so visitors who never open a document never pay for it.
 */
export type DocPreview = { src: string; name: string };

type State = {
  phase: 'loading' | 'ready' | 'error';
  message?: string;
  /** 0–1 while the file is arriving; undefined once it is all here. */
  progress?: number;
};

export default function DocViewer({ doc, onClose }: { doc: DocPreview; onClose: () => void }) {
  const body = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<State>({ phase: 'loading' });

  // The page behind must not scroll while a document is being read — the
  // window scrollbar would also paint a white strip along the header.
  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, []);

  useEffect(() => {
    let alive = true;
    setState({ phase: 'loading' });
    body.current?.replaceChildren();
    stage.current?.scrollTo({ top: 0 });

    (async () => {
      try {
        const response = await fetch(doc.src);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);

        // Read the body in chunks so the sheet can report how far along the
        // download is. A 2 MB script over a thin link is a real wait, and an
        // unchanging "正在打开文档…" reads as a hung page.
        const total = Number(response.headers.get('content-length') ?? 0);
        let buffer: ArrayBuffer;
        if (response.body && total > 0) {
          const reader = response.body.getReader();
          const chunks: Uint8Array[] = [];
          let received = 0;
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            chunks.push(value);
            received += value.length;
            if (!alive) return;
            setState({ phase: 'loading', progress: Math.min(1, received / total) });
          }
          const merged = new Uint8Array(received);
          let offset = 0;
          for (const chunk of chunks) {
            merged.set(chunk, offset);
            offset += chunk.length;
          }
          buffer = merged.buffer;
        } else {
          buffer = await response.arrayBuffer();
        }

        if (alive) setState({ phase: 'loading' });
        // Loaded only now: a few hundred kilobytes that a visitor looking at
        // photos should never download.
        const { renderAsync } = await import('docx-preview');
        if (!alive || !body.current) return;
        await renderAsync(buffer, body.current, body.current, {
          className: 'oa-doc',
          inWrapper: true,
          // The page is laid out at the document's own width, so a narrow
          // screen scrolls sideways instead of reflowing a script into nonsense.
          ignoreWidth: false,
          ignoreHeight: false,
          breakPages: true,
          renderHeaders: true,
          renderFooters: true,
          useBase64URL: true,
        });
        if (alive) setState({ phase: 'ready' });
      } catch (error) {
        if (!alive) return;
        setState({
          phase: 'error',
          message: error instanceof Error ? error.message : String(error),
        });
      }
    })();

    return () => {
      alive = false;
    };
  }, [doc.src]);

  return (
    <div className="archive-doc" role="dialog" aria-modal="true" aria-label={doc.name}>
      <header className="archive-doc-bar">
        <span className="archive-doc-name" title={doc.name}>{doc.name}</span>
        <a className="archive-doc-action" href={doc.src} download={doc.name}>
          <ArrowDownToLine size={15} aria-hidden="true" /> 下载原件
        </a>
        <button type="button" className="archive-doc-action is-close" onClick={onClose} aria-label="关闭文档">
          <X size={18} aria-hidden="true" />
        </button>
      </header>
      {/* Clicking the margin around the paper closes the document; clicking the
          page itself does not, so text can be selected and read. */}
      <div
        className="archive-doc-stage"
        ref={stage}
        onClick={(event) => { if (event.target === stage.current) onClose(); }}
      >
        <div className="archive-doc-paper">
          {/* The parser writes straight into this node, so React must never
              render children of its own inside it. */}
          <div className="archive-doc-body" ref={body} />
          {state.phase !== 'ready' && (
            <p className={`archive-doc-tip${state.phase === 'error' ? ' is-error' : ''}`}>
              {state.phase === 'loading'
                ? (state.progress === undefined
                  ? '正在排版文档…'
                  : `正在下载文档 ${Math.round(state.progress * 100)}%`)
                : `文档打不开（${state.message ?? '未知原因'}）。`}
              {state.phase === 'loading' && state.progress !== undefined && (
                <span className="archive-doc-bar-meter" aria-hidden="true">
                  <span style={{ width: `${Math.round(state.progress * 100)}%` }} />
                </span>
              )}
              {state.phase === 'error' && (
                <a href={doc.src} download={doc.name}>下载原件</a>
              )}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
