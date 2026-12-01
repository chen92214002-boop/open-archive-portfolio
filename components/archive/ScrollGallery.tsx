import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ArrowUpRight, ChevronLeft, ChevronRight, GripVertical, Maximize2 } from 'lucide-react';
import type { CSSProperties, PointerEvent as ReactPointerEvent } from 'react';
import { otherPortfolioUrl, portfolioWorks } from './content';
import { sampleGalleryLayoutProgress, type GalleryLayout } from './galleryLayout';
import type { GalleryComposition } from './galleryComposition';
import {
  galleryEditActions,
  getGalleryEdit,
  getGalleryEditServer,
  subscribeGalleryEdit,
  type GalleryDragState,
} from './galleryEdit';

/** Minimum pointer travel that counts as one page shift, in CSS pixels. */
const DRAG_STRIDE_MIN = 96;
const DRAG_STRIDE_MAX = 200;

type ScrollGalleryProps = {
  layout: GalleryLayout;
  composition: GalleryComposition;
  progress: number;
  reducedMotion?: boolean;
  onView: (id: string) => void;
  onSeek: (index: number) => void;
};

export default function ScrollGallery({ layout, composition, progress, reducedMotion = false, onView, onSeek }: ScrollGalleryProps) {
  const count = portfolioWorks.length;
  const clampedProgress = Number.isFinite(progress) ? Math.max(0, Math.min(1, progress)) : 0;
  const galleryFrame = sampleGalleryLayoutProgress(clampedProgress, layout);
  const index = galleryFrame.currentIndex;
  const position = reducedMotion ? index : clampedProgress * (count - 1);
  const ribbonPosition = reducedMotion ? layout.positions[index] * layout.maxTravel : galleryFrame.position;
  const maxAspectRatio = Math.max(...portfolioWorks.map(work => work.width / work.height));
  const editMode = useSyncExternalStore(subscribeGalleryEdit, getGalleryEdit, getGalleryEditServer);
  const edit = galleryEditActions();
  const clips = useRef(new Map<string, HTMLVideoElement>());
  const activeId = portfolioWorks[Math.min(index, count - 1)]?.id;
  const slides = useRef(new Map<string, HTMLElement>());
  const dragRef = useRef<{ id: string; from: number; startX: number; stride: number } | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [drag, setDrag] = useState<GalleryDragState | null>(null);

  // ------------------------------------------------------- drag to reorder (05)
  const beginDrag = (event: ReactPointerEvent<HTMLButtonElement>, id: string, from: number) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const rect = slides.current.get(id)?.getBoundingClientRect();
    const stride = Math.max(DRAG_STRIDE_MIN, Math.min((rect?.width ?? 240) * 0.5, DRAG_STRIDE_MAX));
    dragRef.current = { id, from, startX: event.clientX, stride };
    document.body.classList.add('oa-gallery-dragging');
    setDrag({ id, from, to: from, x: event.clientX, y: event.clientY });
    setDragActive(true);
  };

  // Tracked on window, not on the handle: a fast flick must not lose the page,
  // and the drop has to land even when the cursor has left the little button.
  useEffect(() => {
    if (!dragActive) return undefined;
    const land = (clientX: number, state: { from: number; startX: number; stride: number }) =>
      Math.max(0, Math.min(count - 1, state.from + Math.round((clientX - state.startX) / state.stride)));
    const onMove = (event: PointerEvent) => {
      const state = dragRef.current;
      if (!state) return;
      setDrag({ id: state.id, from: state.from, to: land(event.clientX, state), x: event.clientX, y: event.clientY });
    };
    const onUp = (event: PointerEvent) => {
      const state = dragRef.current;
      if (!state) return;
      const to = land(event.clientX, state);
      dragRef.current = null;
      setDrag(null);
      setDragActive(false);
      document.body.classList.remove('oa-gallery-dragging');
      if (to !== state.from) edit.onReorder?.(state.id, to);
    };
    const onCancel = () => {
      dragRef.current = null;
      setDrag(null);
      setDragActive(false);
      document.body.classList.remove('oa-gallery-dragging');
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
    };
  }, [dragActive, count, edit]);

  useEffect(() => () => document.body.classList.remove('oa-gallery-dragging'), []);

  // Only the work on screen plays; the rest stay paused on their first frame.
  useEffect(() => {
    clips.current.forEach((clip, id) => {
      if (id === activeId && !reducedMotion) {
        const played = clip.play();
        if (played && typeof played.catch === 'function') played.catch(() => undefined);
      } else if (!clip.paused) {
        clip.pause();
      }
    });
  }, [activeId, reducedMotion, count]);

  return (
    <section className="archive-scroll-gallery" data-ribbon={layout.compact} aria-label="Selected work gallery" style={{
      '--gallery-max-ratio': maxAspectRatio,
      '--gallery-image-height': `${layout.imageHeight}px`,
    } as CSSProperties}>
      <header className="archive-gallery-header">
        <span className="archive-gallery-counter" data-oa-skip style={{ transform: `translate3d(${composition.counterOffsetX}px, ${composition.counterOffsetY}px, 0)` }}>
          {String(index + 1).padStart(2, '0')} / {String(count).padStart(2, '0')}
        </span>
      </header>

      <div className="archive-gallery-viewport" style={{ transform: `translate3d(${composition.artOffsetX}px, ${composition.artOffsetY ?? 0}px, 0) scale(${composition.artScale})` }}>
        <div className="archive-gallery-track" style={layout.compact ? {
          transform: `translate3d(${-ribbonPosition}px, 0, 0)`,
          width: layout.trackWidth,
          paddingLeft: layout.leading,
          paddingRight: layout.trailing,
        } : { transform: `translate3d(${-position * 100}%, 0, 0)` }}>
          {portfolioWorks.map((work, workIndex) => (
            <figure
              className={`archive-gallery-slide${drag?.id === work.id ? ' is-dragging' : ''}${drag && drag.to === workIndex && drag.id !== work.id ? ' is-drop-target' : ''}`}
              key={work.id}
              ref={(element) => {
                if (element) slides.current.set(work.id, element);
                else slides.current.delete(work.id);
              }}
              style={layout.compact ? { width: layout.widths[workIndex] } : undefined}
            >
              <div className="archive-gallery-art-area">
                <button
                  className="archive-gallery-art"
                  type="button"
                  onClick={() => onView(work.id)}
                  tabIndex={workIndex === index ? 0 : -1}
                  aria-label={`View ${work.title}`}
                  style={{ aspectRatio: `${work.width} / ${work.height}` }}
                >
                  {work.video ? (
                    <video
                      ref={(element) => {
                        if (element) clips.current.set(work.id, element);
                        else clips.current.delete(work.id);
                      }}
                      src={work.video}
                      poster={work.poster ?? work.image}
                      width={work.width}
                      height={work.height}
                      muted
                      loop
                      playsInline
                      preload="metadata"
                    />
                  ) : (
                    <img
                      src={work.image}
                      alt={work.alt}
                      width={work.width}
                      height={work.height}
                      loading={workIndex < 2 ? 'eager' : 'lazy'}
                      decoding="async"
                    />
                  )}
                </button>
              </div>
              <figcaption className="archive-gallery-caption" data-oa-array="portfolioWorks" data-oa-work={work.id} style={{ transform: `translate3d(0, ${composition.captionOffsetY}px, 0)` }}>
                <span className="archive-gallery-title" data-oa-field="title">{work.title}</span>
                {work.caption && <span className="archive-gallery-description" data-oa-field="caption">{work.caption}</span>}
              </figcaption>
              {editMode && (
                <div className="archive-gallery-tools" data-oa-noedit="">
                  <button
                    className="archive-gallery-tool is-drag"
                    type="button"
                    title="按住拖动，可以把这一页移到任意位置"
                    aria-label="拖动排序"
                    onPointerDown={(event) => beginDrag(event, work.id, workIndex)}
                    onClick={(event) => event.stopPropagation()}
                  >
                    <GripVertical size={14} aria-hidden="true" />
                  </button>
                  <button
                    className="archive-gallery-tool is-add"
                    type="button"
                    title="在此页后面添加图片或视频"
                    aria-label="在此页后面添加图片或视频"
                    onClick={() => edit.onAdd?.(work.id)}
                  >
                    +
                  </button>
                  <button
                    className="archive-gallery-tool"
                    type="button"
                    title="放大查看这一页（可缩放、加文字框）"
                    aria-label="放大查看这一页"
                    onClick={() => onView(work.id)}
                  >
                    <Maximize2 size={13} aria-hidden="true" />
                  </button>
                  <button
                    className="archive-gallery-tool"
                    type="button"
                    title="往前移一位"
                    aria-label="往前移一位"
                    disabled={workIndex === 0}
                    onClick={() => edit.onMove?.(work.id, -1)}
                  >
                    ←
                  </button>
                  <button
                    className="archive-gallery-tool"
                    type="button"
                    title="往后移一位"
                    aria-label="往后移一位"
                    disabled={workIndex === count - 1}
                    onClick={() => edit.onMove?.(work.id, 1)}
                  >
                    →
                  </button>
                  <button
                    className="archive-gallery-tool is-remove"
                    type="button"
                    title="删除这一页"
                    aria-label="删除这一页"
                    disabled={count <= 1}
                    onClick={() => edit.onRemove?.(work.id)}
                  >
                    ×
                  </button>
                </div>
              )}
            </figure>
          ))}
        </div>
      </div>

      {layout.compact && <div className="archive-gallery-current-caption" data-oa-array="portfolioWorks" data-oa-work={portfolioWorks[index].id} style={{ transform: `translate3d(${composition.artOffsetX}px, ${composition.artOffsetY ?? 0}px, 0) scale(${composition.artScale})` }}>
        <span className="archive-gallery-title" data-oa-field="title">{portfolioWorks[index].title}</span>
        {portfolioWorks[index].caption && <span className="archive-gallery-description" data-oa-field="caption">{portfolioWorks[index].caption}</span>}
      </div>}

      {editMode && drag && (
        <div className="oa-drag-ghost" data-oa-noedit="" style={{ transform: `translate3d(${drag.x + 16}px, ${drag.y + 16}px, 0)` }}>
          <span className="oa-drag-ghost-index">
            {String(drag.to + 1).padStart(2, '0')} / {String(count).padStart(2, '0')}
          </span>
          <span className="oa-drag-ghost-hint">
            {drag.to === drag.from ? '拖动以改变顺序' : `松手移到第 ${drag.to + 1} 页`}
          </span>
        </div>
      )}

      <footer className="archive-gallery-controls" style={{ transform: `translate3d(0, ${composition.controlsOffsetY}px, 0)` }}>
        <button
          className="archive-gallery-prev"
          type="button"
          onClick={() => onSeek(index - 1)}
          disabled={index === 0}
          aria-label="Previous image"
        >
          <ChevronLeft size={20} aria-hidden="true" />
        </button>
        <button
          className="archive-gallery-next"
          type="button"
          onClick={() => onSeek(index + 1)}
          disabled={index === count - 1}
          aria-label="Next image"
        >
          <ChevronRight size={20} aria-hidden="true" />
        </button>
        <span className="archive-gallery-scroll-hint">KEEP SCROLLING</span>
        <a className="archive-gallery-other-works" href={otherPortfolioUrl} target="_blank" rel="noopener noreferrer">
          Elsewhere <ArrowUpRight size={16} aria-hidden="true" />
        </a>
      </footer>
    </section>
  );
}
