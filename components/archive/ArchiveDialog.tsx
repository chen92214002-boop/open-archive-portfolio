import { useLayoutEffect, useRef, useState, useEffect, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import type { PointerEvent as ReactPointerEvent } from 'react';
import {
  ArrowUpRight,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Play,
  Plus,
  RotateCcw,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { contactEmail, contactPhone, fragmentStories, otherPortfolioUrl, portfolioWorks, reasons } from './content';
import type { PortfolioWork, WorkNote } from './content';
import DocViewer from './DocViewer';
import type { DocPreview } from './DocViewer';
import PdfViewer from './PdfViewer';
import type { PdfPreview } from './PdfViewer';
import FileSlot from './FileSlot';
import PictureStrip from './PictureStrip';
import Thumb from './Thumb';
import VideoPlayer from './VideoPlayer';
import { isClip } from './media';
import { FONT_PRESETS } from './fontPresets';
import { getGalleryEdit, getGalleryEditServer, subscribeGalleryEdit } from './galleryEdit';
import { portfolioModules } from './modules';
import type { ModuleId } from './timeline';
import ResumeDetails from './ResumeDetails';
import RichText from './RichText';

/**
 * The enlarged still, with the wait made visible.
 *
 * An opening picture is the one file people wait for on purpose, and the scans
 * behind it are a megabyte or two. Silence during that read looked exactly like
 * a broken link, so the frame says what it is doing.
 */
function ShotImage({ src }: { src: string }) {
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(false), [src]);
  return (
    <>
      <img
        className="archive-shot-image"
        src={src}
        alt=""
        decoding="async"
        onLoad={() => setReady(true)}
        onClick={(event) => event.stopPropagation()}
      />
      {!ready && <p className="archive-shot-loading">正在载入原图…</p>}
    </>
  );
}

export type ArchiveDetail =
  | { type: 'module'; id: ModuleId }
  | { type: 'work'; id: string }
  | { type: 'resume' };

type ArchiveDialogProps = {
  detail: ArchiveDetail | null;
  onClose: () => void;
  onView: (id: string) => void;
};

const MIN_ZOOM = 1;
const MAX_ZOOM = 6;

const saveNotes = async (workId: string, notes: WorkNote[]) => {
  const res = await fetch('/__edit/works/notes', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ workId, notes }),
  });
  return res.json().catch(() => ({ ok: false, message: '保存失败' }));
};

// Enlarged single-work view: wheel/buttons zoom, drag pans, and (while the
// site editor is on) draggable annotation boxes for portfolio commentary.
function WorkLightbox({ work, workIndex, onView }: {
  work: PortfolioWork;
  workIndex: number;
  onView: (id: string) => void;
}) {
  const editMode = useSyncExternalStore(subscribeGalleryEdit, getGalleryEdit, getGalleryEditServer);
  const mediaBox = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const pan = useRef<{ x: number; y: number; ox: number; oy: number; moved: boolean } | null>(null);
  const [notes, setNotes] = useState<WorkNote[]>(work.notes ?? []);
  const [dragNote, setDragNote] = useState<{ id: string; x: number; y: number } | null>(null);
  const dragNoteRef = useRef<{ id: string; x: number; y: number } | null>(null);
  const noteDrag = useRef<{ id: string; startX: number; startY: number; ox: number; oy: number; rect: DOMRect; moved: boolean } | null>(null);
  const [notePanel, setNotePanel] = useState<{ id: string; text: string; size: string; font: string } | null>(null);

  // Fresh artwork: reset the viewport and reload its annotations.
  useEffect(() => {
    setZoom(1);
    setOffset({ x: 0, y: 0 });
    setNotes(work.notes ?? []);
    setDragNote(null);
    setNotePanel(null);
  }, [work.id]); // eslint-disable-line react-hooks/exhaustive-deps -- reset on artwork switch

  // How far the artwork may travel from centre. Two candidates: the plain box
  // formula (always available), and the scaled artwork's own overflow (more for
  // a very large source). The larger one wins, plus a fixed slice of slack so a
  // 130% view never hits a wall after a few pixels.
  const PAN_SLACK = 0.15;

  const clampOffset = (next: { x: number; y: number }, scale: number) => {
    const rect = mediaBox.current?.getBoundingClientRect();
    if (!rect) return next;
    if (scale <= MIN_ZOOM) return { x: 0, y: 0 };
    const aspect = work.width > 0 && work.height > 0 ? work.width / work.height : rect.width / rect.height;
    const contentH = Math.min(rect.height, rect.width / aspect);
    const contentW = contentH * aspect;
    const maxX = Math.max((rect.width * (scale - 1)) / 2, Math.max(0, (contentW * scale - rect.width) / 2)) + rect.width * PAN_SLACK;
    const maxY = Math.max((rect.height * (scale - 1)) / 2, Math.max(0, (contentH * scale - rect.height) / 2)) + rect.height * PAN_SLACK;
    return {
      x: Math.max(-maxX, Math.min(maxX, next.x)),
      y: Math.max(-maxY, Math.min(maxY, next.y)),
    };
  };

  const applyZoom = (next: number, focus?: { x: number; y: number }) => {
    const scale = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, next));
    const rect = mediaBox.current?.getBoundingClientRect();
    if (!rect || !focus) {
      setZoom(scale);
      setOffset((o) => clampOffset(scale === 1 ? { x: 0, y: 0 } : o, scale));
      return;
    }
    setZoom((prev) => {
      const k = scale / prev;
      const cx = focus.x - rect.left - rect.width / 2;
      const cy = focus.y - rect.top - rect.height / 2;
      setOffset((o) => clampOffset({ x: cx - (cx - o.x) * k, y: cy - (cy - o.y) * k }, scale));
      return scale;
    });
  };

  // Wheel zoom needs a non-passive listener to be able to preventDefault.
  useEffect(() => {
    const box = mediaBox.current;
    if (!box) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      applyZoom(zoom * (event.deltaY < 0 ? 1.2 : 1 / 1.2), { x: event.clientX, y: event.clientY });
    };
    box.addEventListener('wheel', onWheel, { passive: false });
    return () => box.removeEventListener('wheel', onWheel);
  }, [zoom]);

  // Step used by the arrow pad and the arrow keys: a readable slice of the viewport.
  const panStep = () => {
    const rect = mediaBox.current?.getBoundingClientRect();
    return rect ? Math.max(28, Math.min(rect.width, rect.height) * 0.12) : 48;
  };

  // dx/dy move the artwork itself, the same way dragging it would.
  const nudge = (dx: number, dy: number) => {
    if (zoom <= MIN_ZOOM) return;
    const step = panStep();
    setOffset((o) => clampOffset({ x: o.x + dx * step, y: o.y + dy * step }, zoom));
  };

  // Holding a pad button keeps moving, exactly like holding an arrow key does.
  const holdTimer = useRef<number | null>(null);
  const stopHold = () => {
    if (holdTimer.current !== null) {
      window.clearTimeout(holdTimer.current);
      holdTimer.current = null;
    }
  };
  useEffect(() => stopHold, []);
  const pressPad = (dx: number, dy: number) => (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    nudge(dx, dy);
    stopHold();
    const tick = () => {
      nudge(dx, dy);
      holdTimer.current = window.setTimeout(tick, 70);
    };
    holdTimer.current = window.setTimeout(tick, 320);
  };

  // Arrow keys move the artwork while the enlarged view is open.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable || target.closest?.('.oa-note-panel'))) return;
      const step: Record<string, [number, number]> = {
        ArrowLeft: [-1, 0],
        ArrowRight: [1, 0],
        ArrowUp: [0, -1],
        ArrowDown: [0, 1],
      };
      const move = step[event.key];
      if (move) {
        if (zoom <= MIN_ZOOM) return;
        event.preventDefault();
        nudge(move[0], move[1]);
        return;
      }
      if (event.key === '+' || event.key === '=') { event.preventDefault(); applyZoom(zoom * 1.3); }
      else if (event.key === '-' || event.key === '_') { event.preventDefault(); applyZoom(zoom / 1.3); }
      else if (event.key === '0') { event.preventDefault(); applyZoom(1); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [zoom]); // eslint-disable-line react-hooks/exhaustive-deps -- nudge/applyZoom read live state

  const markPan = () => document.body.setAttribute('data-oa-pan', '1');
  const clearPan = () => window.setTimeout(() => document.body.removeAttribute('data-oa-pan'), 250);

  const onPanDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    // A video's own control bar sits on top of it — leave those clicks alone.
    const target = event.target as HTMLElement | null;
    if (target instanceof HTMLVideoElement) {
      const rect = target.getBoundingClientRect();
      if (event.clientY > rect.bottom - 60) return;
    }
    // Stops the browser's native image drag (the 🚫 cursor) from stealing the gesture.
    event.preventDefault();
    pan.current = { x: event.clientX, y: event.clientY, ox: offset.x, oy: offset.y, moved: false };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const onPanMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const state = pan.current;
    if (!state) return;
    const dx = event.clientX - state.x;
    const dy = event.clientY - state.y;
    if (!state.moved && Math.hypot(dx, dy) > 3) {
      state.moved = true;
      markPan();
    }
    if (state.moved) setOffset(clampOffset({ x: state.ox + dx, y: state.oy + dy }, zoom));
  };
  const onPanUp = () => {
    if (pan.current?.moved) clearPan();
    pan.current = null;
  };

  // ---------------------------------------------------------- annotation boxes

  const persistNotes = async (next: WorkNote[]) => {
    setNotes(next);
    const result = await saveNotes(work.id, next);
    if (!result.ok) console.warn('[edit] 保存文字框失败', result.message);
  };

  const addNote = () => {
    const note: WorkNote = {
      id: `note-${Date.now().toString(36)}`,
      text: '在这里输入作品阐述…',
      x: 50,
      y: 50,
      size: 16,
    };
    void persistNotes([...notes, note]);
    setNotePanel({ id: note.id, text: note.text, size: '16', font: '' });
  };

  const [noteDragActive, setNoteDragActive] = useState(false);

  const startNoteDrag = (event: ReactPointerEvent<HTMLDivElement>, note: WorkNote) => {
    if (!editMode || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const rect = mediaBox.current?.getBoundingClientRect();
    if (!rect) return;
    noteDrag.current = { id: note.id, startX: event.clientX, startY: event.clientY, ox: note.x, oy: note.y, rect, moved: false };
    setNoteDragActive(true);
  };

  // Tracked on window so a fast drag never loses the box, and the drop still
  // lands when the cursor races off the little note.
  useEffect(() => {
    if (!noteDragActive) return undefined;
    const onMove = (event: PointerEvent) => {
      const state = noteDrag.current;
      if (!state) return;
      const dx = ((event.clientX - state.startX) / state.rect.width) * 100;
      const dy = ((event.clientY - state.startY) / state.rect.height) * 100;
      if (!state.moved && Math.hypot(event.clientX - state.startX, event.clientY - state.startY) > 3) {
        state.moved = true;
        markPan();
      }
      if (state.moved) {
        const position = {
          id: state.id,
          x: Math.max(0, Math.min(100, state.ox + dx)),
          y: Math.max(0, Math.min(100, state.oy + dy)),
        };
        dragNoteRef.current = position;
        setDragNote(position);
      }
    };
    const onUp = () => {
      const state = noteDrag.current;
      if (!state) return;
      noteDrag.current = null;
      setNoteDragActive(false);
      if (state.moved) {
        const position = dragNoteRef.current;
        dragNoteRef.current = null;
        if (position) {
          void persistNotes(notes.map((note) => (note.id === state.id ? { ...note, x: position.x, y: position.y } : note)));
        }
        setDragNote(null);
        clearPan();
      }
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [noteDragActive, notes]); // eslint-disable-line react-hooks/exhaustive-deps -- persist uses the latest notes

  const openNotePanel = (note: WorkNote) => {
    setNotePanel({ id: note.id, text: note.text, size: String(note.size ?? ''), font: note.font ?? '' });
  };

  const saveNotePanel = () => {
    if (!notePanel) return;
    const size = Number(notePanel.size);
    void persistNotes(notes.map((note) => (note.id === notePanel.id ? {
      ...note,
      text: notePanel.text,
      size: Number.isFinite(size) && size > 0 ? size : undefined,
      font: notePanel.font || undefined,
    } : note)));
    setNotePanel(null);
  };

  const removeNote = () => {
    if (!notePanel) return;
    void persistNotes(notes.filter((note) => note.id !== notePanel.id));
    setNotePanel(null);
  };

  return (
    <>
      <figure className="archive-lightbox">
        <div
          className={`archive-lightbox-image${zoom > 1 ? ' is-zoomed' : ''}`}
          ref={mediaBox}
          onPointerDown={onPanDown}
          onPointerMove={onPanMove}
          onPointerUp={onPanUp}
          onPointerCancel={onPanUp}
          onDragStart={(event) => event.preventDefault()}
        >
          <div className="archive-lightbox-zoomable" style={{ transform: `translate(${offset.x}px, ${offset.y}px) scale(${zoom})` }}>
            {work.video ? (
              <VideoPlayer
                src={work.video}
                poster={work.poster ?? work.image}
                width={work.width}
                height={work.height}
                controls
                loop
                playsInline
                preload="metadata"
                draggable={false}
              />
            ) : (
              <img src={work.image} alt={work.alt} width={work.width} height={work.height} decoding="async" draggable={false} />
            )}
            <div className="archive-lightbox-notes" data-oa-noedit="">
              {notes.map((note) => {
                const live = dragNote && dragNote.id === note.id ? dragNote : null;
                return (
                  <div
                    key={note.id}
                    className={`archive-lightbox-note${editMode ? ' is-editable' : ''}`}
                    style={{
                      left: `${live ? live.x : note.x}%`,
                      top: `${live ? live.y : note.y}%`,
                      fontSize: note.size ? `${note.size}px` : undefined,
                      fontFamily: note.font || undefined,
                    }}
                    onPointerDown={(event) => startNoteDrag(event, note)}
                    onClick={(event) => {
                      event.stopPropagation();
                      if (editMode && !noteDrag.current) openNotePanel(note);
                    }}
                  >
                    {note.text}
                  </div>
                );
              })}
            </div>
          </div>

          <div className="archive-lightbox-zoom" data-oa-noedit="">
            <button type="button" onClick={() => applyZoom(zoom / 1.3)} disabled={zoom <= MIN_ZOOM} aria-label="缩小"><ZoomOut size={15} /></button>
            <span>{Math.round(zoom * 100)}%</span>
            <button type="button" onClick={() => applyZoom(zoom * 1.3)} disabled={zoom >= MAX_ZOOM} aria-label="放大"><ZoomIn size={15} /></button>
            <button type="button" onClick={() => applyZoom(1)} disabled={zoom === MIN_ZOOM} aria-label="还原大小"><RotateCcw size={14} /></button>
          </div>

          <div className="archive-lightbox-pan" data-oa-noedit="">
            <button type="button" className="is-up" onPointerDown={pressPad(0, -1)} onPointerUp={stopHold} onPointerLeave={stopHold} onPointerCancel={stopHold} disabled={zoom <= MIN_ZOOM} aria-label="向上移动" title="向上移动（↑）"><ChevronUp size={15} /></button>
            <button type="button" className="is-left" onPointerDown={pressPad(-1, 0)} onPointerUp={stopHold} onPointerLeave={stopHold} onPointerCancel={stopHold} disabled={zoom <= MIN_ZOOM} aria-label="向左移动" title="向左移动（←）"><ChevronLeft size={15} /></button>
            <button type="button" className="is-right" onPointerDown={pressPad(1, 0)} onPointerUp={stopHold} onPointerLeave={stopHold} onPointerCancel={stopHold} disabled={zoom <= MIN_ZOOM} aria-label="向右移动" title="向右移动（→）"><ChevronRight size={15} /></button>
            <button type="button" className="is-down" onPointerDown={pressPad(0, 1)} onPointerUp={stopHold} onPointerLeave={stopHold} onPointerCancel={stopHold} disabled={zoom <= MIN_ZOOM} aria-label="向下移动" title="向下移动（↓）"><ChevronDown size={15} /></button>
          </div>

          {editMode && (
            <button type="button" className="archive-lightbox-note-add" data-oa-noedit="" onClick={addNote}>
              <Plus size={14} /> 添加文字框
            </button>
          )}
        </div>
        <figcaption data-oa-array="portfolioWorks" data-oa-work={work.id} data-oa-field="caption" data-oa-raw={work.caption}><RichText text={work.caption} /></figcaption>
      </figure>

      {notePanel && (
        <div className="oa-note-panel" data-oa-noedit="">
          <div className="oa-edit-head">文字框</div>
          <textarea
            className="oa-edit-input"
            rows={3}
            value={notePanel.text}
            onChange={(event) => setNotePanel({ ...notePanel, text: event.target.value })}
            placeholder="写这一件作品的阐述、细节说明…"
          />
          <div className="oa-edit-style-grid">
            <label>
              字号 (px)
              <input
                className="oa-edit-input"
                value={notePanel.size}
                placeholder="如 16"
                onChange={(event) => setNotePanel({ ...notePanel, size: event.target.value })}
              />
            </label>
            <label>
              字体
              <select
                className="oa-edit-input"
                value={FONT_PRESETS.some((preset) => preset.value === notePanel.font) ? notePanel.font : '__custom'}
                onChange={(event) => {
                  if (event.target.value !== '__custom') setNotePanel({ ...notePanel, font: event.target.value });
                }}
              >
                {FONT_PRESETS.map((preset) => (
                  <option key={preset.label} value={preset.value}>{preset.label}</option>
                ))}
                <option value="__custom">自定义…</option>
              </select>
            </label>
          </div>
          {!FONT_PRESETS.some((preset) => preset.value === notePanel.font) && (
            <input
              className="oa-edit-input"
              value={notePanel.font}
              placeholder="自定义 font-family，如 'KaiTi', serif"
              onChange={(event) => setNotePanel({ ...notePanel, font: event.target.value })}
            />
          )}
          <div className="oa-edit-actions">
            <button type="button" className="oa-edit-cancel" onClick={removeNote}>删除文字框</button>
            <button type="button" className="oa-edit-cancel" onClick={() => setNotePanel(null)}>取消</button>
            <button type="button" className="oa-edit-save" onClick={saveNotePanel}>保存</button>
          </div>
        </div>
      )}

      <nav className="archive-lightbox-actions" aria-label="Browse enlarged images">
        <button type="button" disabled={workIndex === 0} onClick={() => onView(portfolioWorks[workIndex - 1].id)}><ChevronLeft size={17} />Previous</button>
        <span>{workIndex + 1} / {portfolioWorks.length}</span>
        <button type="button" disabled={workIndex === portfolioWorks.length - 1} onClick={() => onView(portfolioWorks[workIndex + 1].id)}>Next<ChevronRight size={17} /></button>
      </nav>
    </>
  );
}

export default function ArchiveDialog({ detail, onClose, onView }: ArchiveDialogProps) {
  const sheet = useRef<HTMLDivElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const module = detail?.type === 'module' ? portfolioModules.find(item => item.id === detail.id) : undefined;
  const workIndex = detail?.type === 'work' ? portfolioWorks.findIndex(work => work.id === detail.id) : -1;
  const work = portfolioWorks[workIndex];
  const selectedReasons = module?.id === 'about' ? reasons : reasons.filter(reason => module?.reasonIds.includes(reason.id));
  const isResume = detail?.type === 'resume';
  // A still opened from a paragraph's picture row. Kept as an index into the
  // list so the arrows can walk the whole row without reloading anything.
  const [shot, setShot] = useState<{ list: string[]; index: number } | null>(null);
  // A Word document opened in place. Kept here rather than inside FileSlot so
  // Escape can close the document before the sheet.
  const [doc, setDoc] = useState<DocPreview | null>(null);
  // A PDF opened in place, for the same reason — and because a new tab is not
  // something an embedded preview can be relied on to provide.
  const [pdf, setPdf] = useState<PdfPreview | null>(null);
  // A clip opened for real: the inline loop is muted and has no scrubber, which
  // is fine as a preview but useless when someone actually wants to watch the
  // edit. Clicking a video (or the edit panel's play button) opens this.
  const [clip, setClip] = useState<{ src: string; poster?: string; title?: string } | null>(null);

  // The site editor lives outside this sheet, so its media panel cannot call
  // setClip directly — it announces the clip instead.
  useEffect(() => {
    const onOpen = (event: Event) => {
      const detail = (event as CustomEvent<{ src?: string; poster?: string; title?: string }>).detail;
      if (!detail?.src) return;
      setClip({ src: detail.src, poster: detail.poster, title: detail.title });
    };
    window.addEventListener('oa:open-clip', onOpen);
    return () => window.removeEventListener('oa:open-clip', onOpen);
  }, []);

  // This used to be a native <dialog>.showModal(), but a modal dialog is
  // promoted into the browser's top layer, which sits above *everything* —
  // including the dev-only text editor. Clicking a word then opened a style
  // panel nobody could see or reach. A plain fixed overlay keeps the same
  // look while leaving the editor usable inside the sheet.
  useLayoutEffect(() => {
    const element = sheet.current;
    if (!element) return;
    element.scrollTop = 0;
    setShot(null);
    setDoc(null);
    setPdf(null);
    setClip(null);
    closeButton.current?.focus({ preventScroll: true });
  }, [detail]);

  useEffect(() => {
    if (!detail) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      // Escape closes the enlarged still first — closing the whole sheet from
      // under a picture would lose the reader's place.
      if (clip) {
        setClip(null);
        return;
      }
      if (pdf) {
        setPdf(null);
        return;
      }
      if (doc) {
        setDoc(null);
        return;
      }
      if (shot) {
        setShot(null);
        return;
      }
      onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [detail, onClose, shot, doc, pdf, clip]);

  const requestClose = () => onClose();

  // One entry point for "watch this clip", shared by the paragraph clips, the
  // 02-page clips and the editor's "play the whole thing" button.
  const openClip = (src?: string | null, poster?: string | null, title?: string) => {
    if (!src) return;
    setClip({ src, poster: poster ?? undefined, title });
  };

  if (!detail) return null;

  return (
    <div className="archive-dialog-root" onClick={event => { if (event.target === event.currentTarget) requestClose(); }}>
    <div
      ref={sheet}
      role="dialog"
      aria-modal="true"
      className={`archive-archive-dialog${isResume ? ' archive-resume-dialog' : ''}${work ? ' archive-image-dialog' : ''}`}
      aria-labelledby={isResume ? undefined : 'archive-detail-title'}
      aria-label={isResume ? 'Profile' : undefined}
    >
      {detail && <div className="archive-detail-paper">
        <button ref={closeButton} type="button" className="archive-detail-close" onClick={requestClose} aria-label="Close details"><X size={20} /></button>
        {isResume ? <ResumeDetails onOpenShot={(list, index) => setShot({ list, index })} onOpenDoc={setDoc} onOpenPdf={setPdf} /> : <h2 id="archive-detail-title" data-oa-array={work ? 'portfolioWorks' : 'modules'} data-oa-work={work ? work.id : module?.id} data-oa-field={work ? 'title' : 'label'}>{work?.title || module?.label}</h2>}
        {module && selectedReasons.map((reason, index) => <article key={reason.id} className="archive-detail-reason">
          {/* The visible number is the paragraph's position on *this* page, not
              the entry id. Ids are global (the 06 note is shared by two pages),
              so printing them made a page read 05 / 07 / 08 / 09 and look
              broken. Position keeps every page starting at 01 and never needs
              hand-maintaining — which is also why it is no longer editable. */}
          <span data-oa-skip>{String(index + 1).padStart(2, '0')}</span><div><h3 data-oa-array="reasons" data-oa-work={reason.id} data-oa-field="title">{reason.title}</h3>{reason.period && <p className="archive-detail-period" data-oa-array="reasons" data-oa-work={reason.id} data-oa-field="period"><span>{reason.period}</span></p>}{reason.body && <p className={reason.author ? 'archive-poem' : undefined} data-oa-array="reasons" data-oa-work={reason.id} data-oa-field="body" data-oa-raw={reason.body}><RichText text={reason.body} /></p>}{module.media && <figure className="archive-detail-fragment-media">
            {reason.media ? (
              reason.kind === 'video' ? (
                <button
                  type="button"
                  className="archive-detail-clip"
                  onClick={() => openClip(reason.media, reason.poster, reason.title)}
                  aria-label={`播放视频：${reason.title}`}
                >
                  <VideoPlayer
                    src={reason.media}
                    poster={reason.poster ?? undefined}
                    width={reason.width || undefined}
                    height={reason.height || undefined}
                    data-oa-story={reason.id}
                    data-oa-media-array="reasons"
                    defer
                    autoPlay
                    muted
                    loop
                    playsInline
                    preload="metadata"
                  />
                  <span className="archive-detail-clip-badge" aria-hidden="true"><Play size={11} /> 点开播放</span>
                </button>
              ) : (
                <img
                  src={reason.media}
                  alt={reason.title}
                  width={reason.width || undefined}
                  height={reason.height || undefined}
                  data-oa-story={reason.id}
                  data-oa-media-array="reasons"
                  loading="lazy"
                  decoding="async"
                />
              )
            ) : (
              <button type="button" className="archive-detail-media-empty" data-oa-add-media={reason.id} data-oa-media-array="reasons">
                <span>＋ 插入图片 / 视频 / 文件</span>
                <small>图片视频直接显示；PDF、Word、PPT 会放到下面的文件框</small>
              </button>
            )}
          </figure>}{module.media && <div className="archive-detail-files"><FileSlot id={reason.id} array="reasons" slot={1} file={reason.file} fileName={reason.fileName} fileBytes={reason.fileBytes} onOpenDoc={setDoc} onOpenPdf={setPdf} />{reason.file2 && <FileSlot id={reason.id} array="reasons" slot={2} file={reason.file2} fileName={reason.fileName2} fileBytes={reason.fileBytes2} onOpenDoc={setDoc} onOpenPdf={setPdf} />}</div>}{(module.pictures || (reason.pictures?.length ?? 0) > 0) && <PictureStrip id={reason.id} array="reasons" pictures={reason.pictures} fit={module.pictures ? 'contain' : 'cover'} emptyHint={module.id === 'collaboration' ? '联系方式卡片 / 二维码，点开可放大看' : undefined} onOpen={(list, index) => setShot({ list, index })} />}{reason.author && <a className="archive-poem-credit" href={reason.source} target="_blank" rel="noopener noreferrer">— {reason.author} <ArrowUpRight size={12} aria-hidden="true" /></a>}</div>
        </article>)}
        {module?.id === 'fragments' && <div className="archive-detail-stories">
          {fragmentStories.map(story => <article key={story.id} className="archive-detail-story">
            <span className="archive-detail-story-index" data-oa-skip>{story.id}</span>
            <div className="archive-detail-story-main">
              {/* Both placeholder blocks start with the same copy, so each one
                  names its own story — otherwise the writer cannot tell which
                  of the two identical strings it is being asked to replace.
                  The array name is part of the address too: `reasons` 01 and
                  `fragmentStories` 01 both exist. */}
              <h3 data-oa-array="fragmentStories" data-oa-work={story.id} data-oa-field="title">{story.title}</h3>
              <p data-oa-array="fragmentStories" data-oa-work={story.id} data-oa-field="body" data-oa-raw={story.body}><RichText text={story.body} /></p>
              <figure className="archive-detail-fragment-media">
                {story.media ? (
                  story.kind === 'video' ? (
                    <button
                      type="button"
                      className="archive-detail-clip"
                      onClick={() => openClip(story.media, story.poster, story.title)}
                      aria-label={`播放视频：${story.title}`}
                    >
                      <VideoPlayer
                        src={story.media}
                        poster={story.poster ?? undefined}
                        width={story.width || undefined}
                        height={story.height || undefined}
                        data-oa-story={story.id}
                        defer
                        autoPlay
                        muted
                        loop
                        playsInline
                        preload="metadata"
                      />
                      <span className="archive-detail-clip-badge" aria-hidden="true"><Play size={11} /> 点开播放</span>
                    </button>
                  ) : (
                    <img
                      src={story.media}
                      alt={story.title}
                      width={story.width || undefined}
                      height={story.height || undefined}
                      data-oa-story={story.id}
                      loading="lazy"
                      decoding="async"
                    />
                  )
                ) : (
                  <button type="button" className="archive-detail-media-empty" data-oa-add-media={story.id}>
                    <span>＋ 插入图片 / 视频 / 文件</span>
                    <small>图片视频直接显示；PDF、Word、PPT 会存成下载文件</small>
                  </button>
                )}
              </figure>
              {story.file && <div className="archive-detail-files"><FileSlot id={story.id} array="fragmentStories" slot={1} file={story.file} fileName={story.fileName} fileBytes={story.fileBytes} onOpenDoc={setDoc} onOpenPdf={setPdf} />{story.file2 && <FileSlot id={story.id} array="fragmentStories" slot={2} file={story.file2} fileName={story.fileName2} fileBytes={story.fileBytes2} onOpenDoc={setDoc} onOpenPdf={setPdf} />}</div>}
              {/* No picture row on this page: every clip here already has its
                  video, and three dashed "＋ 插入图片" boxes under three clips
                  read as clutter rather than as an invitation. */}
            </div>
          </article>)}
        </div>}
        {module?.id === 'works' && <div className="archive-detail-works">
          {portfolioWorks.map(item => <article key={item.id}>
            <button className="archive-detail-work-button" type="button" onClick={() => onView(item.id)} aria-label={`View ${item.title}`}>
              <Thumb src={item.thumbnail} alt={item.alt} />
            </button>
            <h3>{item.title}</h3>
          </article>)}
        </div>}
        {work && <WorkLightbox work={work} workIndex={workIndex} onView={onView} />}
        {module?.id === 'collaboration' && <div>
          <a className="archive-detail-contact" href={`mailto:${contactEmail}`}>{contactEmail}<ArrowUpRight size={18} /></a>
          <a className="archive-detail-contact" href={`tel:${contactPhone}`}>{contactPhone}<ArrowUpRight size={18} /></a>
        </div>}
        {module?.id === 'works' && <a className="archive-detail-other-works" href={otherPortfolioUrl} target="_blank" rel="noopener noreferrer">Elsewhere<ArrowUpRight size={15} /></a>}
      </div>}
    </div>
    {/* Portalled to the body: the sheet is z-index 800, which makes any
        overlay rendered inside it lose to the editor's own toggle. */}
    {shot && createPortal((
      <div className="archive-shot" onClick={() => setShot(null)}>
        <button type="button" className="archive-shot-close" onClick={() => setShot(null)} aria-label="关闭图片"><X size={22} /></button>
        {shot.list.length > 1 && (
          <>
            <button
              type="button"
              className="archive-shot-nav is-prev"
              aria-label="上一张"
              onClick={(event) => {
                event.stopPropagation();
                setShot({ list: shot.list, index: (shot.index - 1 + shot.list.length) % shot.list.length });
              }}
            ><ChevronLeft size={24} /></button>
            <button
              type="button"
              className="archive-shot-nav is-next"
              aria-label="下一张"
              onClick={(event) => {
                event.stopPropagation();
                setShot({ list: shot.list, index: (shot.index + 1) % shot.list.length });
              }}
            ><ChevronRight size={24} /></button>
          </>
        )}
        {isClip(shot.list[shot.index]) ? (
          <VideoPlayer
            className="archive-shot-video"
            src={shot.list[shot.index]}
            controls
            autoPlay
            playsInline
            onClick={(event) => event.stopPropagation()}
          />
        ) : (
          <ShotImage src={shot.list[shot.index]} />
        )}
        <p className="archive-shot-count">{shot.index + 1} / {shot.list.length}</p>
      </div>
    ), document.body)}
    {/* The inline clips loop muted with no scrubber, so a reader who wants to
        actually watch one gets the native player: full length, sound, the
        progress bar they can drag. Portalled for the same z-index reason as
        the still viewer above. */}
    {clip && createPortal((
      <div className="archive-clip" onClick={() => setClip(null)}>
        <div className="archive-clip-bar" onClick={(event) => event.stopPropagation()}>
          <span className="archive-clip-name">{clip.title || '视频'}</span>
          <button type="button" className="archive-clip-close" onClick={() => setClip(null)} aria-label="关闭视频"><X size={20} /></button>
        </div>
        <VideoPlayer
          className="archive-clip-video"
          src={clip.src}
          poster={clip.poster}
          controls
          autoPlay
          playsInline
          preload="metadata"
          onClick={(event) => event.stopPropagation()}
        />
        <p className="archive-clip-tip">可拖动进度条、调音量、全屏；点空白处或按 Esc 关闭</p>
      </div>
    ), document.body)}
    {doc && createPortal(<DocViewer doc={doc} onClose={() => setDoc(null)} />, document.body)}
    {pdf && createPortal(<PdfViewer doc={pdf} onClose={() => setPdf(null)} />, document.body)}
    </div>
  );
}
