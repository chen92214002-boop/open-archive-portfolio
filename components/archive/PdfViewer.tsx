import { useEffect, useRef, useState } from 'react';
import { ArrowDownToLine, Minus, Plus, X } from 'lucide-react';

/**
 * A PDF opened the way a reader expects — as pages, in place.
 *
 * A plain `<a target="_blank">` looks right in a normal browser tab, but inside
 * an embedded preview the new tab never appears, so the file reads as a dead
 * link. Rendering the pages here removes that dependency entirely: the reader
 * scrolls the script instead of hunting for a window that never opened.
 *
 * `pdfjs-dist` is pulled in on demand, so a visitor who never opens a document
 * never downloads the parser.
 */
export type PdfPreview = { src: string; name: string };

type Phase = 'loading' | 'ready' | 'error';
type Stage = 'engine' | 'file' | 'render';

export default function PdfViewer({ doc, onClose }: { doc: PdfPreview; onClose: () => void }) {
  const pages = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const [phase, setPhase] = useState<Phase>('loading');
  const [message, setMessage] = useState('');
  const [count, setCount] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [step, setStep] = useState<Stage>('engine');
  const [progress, setProgress] = useState<number | undefined>(undefined);

  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, []);

  useEffect(() => {
    let alive = true;
    const host = pages.current;
    setPhase('loading');
    setMessage('');
    setCount(0);
    setStep('engine');
    setProgress(undefined);
    host?.replaceChildren();
    stage.current?.scrollTo({ top: 0 });

    (async () => {
      try {
        const pdfjs = await import('pdfjs-dist');
        const worker = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
        pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
        if (!alive || !host) return;
        setStep('file');
        const task = pdfjs.getDocument({ url: doc.src });
        // Reported per chunk: pdf.js walks the file's cross-reference table
        // first, so a long scan can sit at 0% for a moment before it moves.
        task.onProgress = ({ loaded, total }: { loaded: number; total: number }) => {
          if (!alive || !total) return;
          setProgress(Math.min(1, loaded / total));
        };
        const pdf = await task.promise;
        if (!alive || !host) return;
        setStep('render');
        setProgress(undefined);
        setCount(pdf.numPages);

        // Render above the display size so widening a page does not turn the
        // text to mush; capped so a long script does not eat the tab's memory.
        const ratio = Math.min(2, window.devicePixelRatio || 1) * 1.25;
        const target = Math.min(980, (stage.current?.clientWidth ?? 900) - 32);
        for (let index = 1; index <= pdf.numPages; index += 1) {
          const page = await pdf.getPage(index);
          if (!alive || !host) return;
          const base = page.getViewport({ scale: 1 });
          const scale = Math.max(1, (target / base.width) * ratio);
          const viewport = page.getViewport({ scale });
          const canvas = document.createElement('canvas');
          canvas.width = Math.floor(viewport.width);
          canvas.height = Math.floor(viewport.height);
          const frame = document.createElement('div');
          frame.className = 'archive-pdf-page';
          frame.appendChild(canvas);
          host.appendChild(frame);
          const context = canvas.getContext('2d');
          if (!context) continue;
          await page.render({ canvasContext: context, viewport }).promise;
          // The first page is enough to start reading; the rest keep painting
          // below while the reader is already on page one.
          if (alive && index === 1) setPhase('ready');
        }
        if (alive) setPhase('ready');
      } catch (error) {
        if (!alive) return;
        setPhase('error');
        setMessage(error instanceof Error ? error.message : String(error));
      }
    })();

    return () => {
      alive = false;
    };
  }, [doc.src]);

  return (
    <div className="archive-doc archive-pdf" role="dialog" aria-modal="true" aria-label={doc.name}>
      <header className="archive-doc-bar">
        <span className="archive-doc-name" title={doc.name}>{doc.name}</span>
        {count > 0 && <span className="archive-pdf-count">共 {count} 页</span>}
        <div className="archive-pdf-zoom">
          <button type="button" className="archive-doc-action" onClick={() => setZoom((z) => Math.max(0.6, +(z - 0.15).toFixed(2)))} aria-label="缩小">
            <Minus size={15} aria-hidden="true" />
          </button>
          <button type="button" className="archive-doc-action" onClick={() => setZoom((z) => Math.min(2, +(z + 0.15).toFixed(2)))} aria-label="放大">
            <Plus size={15} aria-hidden="true" />
          </button>
        </div>
        <a className="archive-doc-action" href={doc.src} download={doc.name}>
          <ArrowDownToLine size={15} aria-hidden="true" /> 下载原件
        </a>
        <button type="button" className="archive-doc-action is-close" onClick={onClose} aria-label="关闭文档">
          <X size={18} aria-hidden="true" />
        </button>
      </header>
      <div
        className="archive-doc-stage"
        ref={stage}
        onClick={(event) => { if (event.target === stage.current) onClose(); }}
      >
        <div className="archive-pdf-pages" ref={pages} style={{ width: `${Math.round(zoom * 100)}%` }} />
        {phase !== 'ready' && (
          <p className={`archive-doc-tip${phase === 'error' ? ' is-error' : ''}`}>
            {phase === 'error'
              ? `文档打不开（${message || '未知原因'}）。`
              : step === 'engine'
                ? '正在准备阅读器…'
                : step === 'file'
                  ? (progress === undefined ? '正在读取 PDF…' : `正在下载 PDF ${Math.round(progress * 100)}%`)
                  : '正在排版页面…'}
            {phase === 'loading' && progress !== undefined && (
              <span className="archive-doc-bar-meter" aria-hidden="true">
                <span style={{ width: `${Math.round(progress * 100)}%` }} />
              </span>
            )}
            {phase === 'error' && <a href={doc.src} download={doc.name}>下载原件</a>}
          </p>
        )}
      </div>
    </div>
  );
}
