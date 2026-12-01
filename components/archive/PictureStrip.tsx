import { Plus } from 'lucide-react';
import { isClip, posterOf, thumbOf } from './media';

/**
 * A tile is a door, not the room. Both kinds draw a cheap stand-in — a 720px
 * thumbnail for a still, a single frame grab for a clip — and the real file is
 * fetched only when the reader opens it. Before this, a row of eight clips
 * meant eight `<video preload="metadata">` elements and a dozen megabytes
 * before the row could even settle.
 */
function TileArt({ src }: { src: string }) {
  if (isClip(src)) {
    return <img src={posterOf(src)} alt="" loading="lazy" decoding="async" />;
  }
  return (
    <img
      src={thumbOf(src)}
      alt=""
      loading="lazy"
      decoding="async"
      // Files uploaded before thumbnails existed still resolve — a miss simply
      // falls back to the original rather than leaving a broken tile.
      onError={(event) => {
        const img = event.currentTarget;
        if (img.src !== src) img.src = src;
      }}
    />
  );
}

/**
 * The row of stills under a block of copy: storyboard frames, set photos,
 * mood boards, certificates — as many as the block needs. No file-name line
 * here (a screenshot called "IMG_2381.png" tells a reader nothing); the
 * thumbnail is the label. Clicking one opens it full size, which is what a
 * reader actually wants.
 *
 * `fit` decides how a still fills its tile. Paragraphs keep the shared 4:3
 * crop so a row of storyboards reads as one strip; blocks that open their own
 * picture row (AIGC, contact, the resume) keep the original proportions — a
 * character sheet, a QR code or a certificate must never be cropped.
 *
 * `id` + `array` are the markers the editor uses to write the list back into
 * content.ts, so the same component serves a paragraph inside `reasons` and a
 * plain field on `templateResume`.
 */
export default function PictureStrip({ id, array, pictures, fit = 'cover', emptyHint = '剧情截图 / 分镜 / 参考图，点开可放大看', onOpen }: {
  id: string;
  array: string;
  pictures?: string[];
  fit?: 'cover' | 'contain';
  emptyHint?: string;
  onOpen: (list: string[], index: number) => void;
}) {
  const list = pictures ?? [];
  if (!list.length) {
    return (
      <button type="button" className={`archive-detail-picture-empty${fit === 'contain' ? ' is-contain' : ''}`} data-oa-add-pictures={id} data-oa-pictures-array={array}>
        <span>＋ 插入图片 / 视频（可多个）</span>
        <small>{emptyHint}</small>
      </button>
    );
  }
  return (
    <div className={`archive-detail-pictures${fit === 'contain' ? ' is-contain' : ''}`} data-oa-picture-list={id} data-oa-pictures-array={array}>
      {list.map((src, index) => {
        const clip = isClip(src);
        return (
          <span key={`${src}-${index}`} className={`archive-detail-picture-cell${clip ? ' is-clip' : ''}`}>
            <button
              type="button"
              className="archive-detail-picture"
              onClick={() => onOpen(list, index)}
              title={clip ? '点击播放' : '点击查看大图'}
            >
              <TileArt src={src} />
              {clip && <span className="archive-detail-picture-play" aria-hidden="true">▶</span>}
            </button>
            {/* Only visible in edit mode: a row that can only grow is a trap. */}
            <button
              type="button"
              className="archive-detail-picture-remove"
              data-oa-remove-picture={id}
              data-oa-pictures-array={array}
              data-oa-picture-index={index}
              title={clip ? '删除这个视频' : '删除这张图片'}
              aria-label={clip ? '删除这个视频' : '删除这张图片'}
            >×</button>
          </span>
        );
      })}
      <button type="button" className="archive-detail-picture-add" data-oa-add-pictures={id} data-oa-pictures-array={array} title="再加几张图片或视频">
        <Plus size={16} aria-hidden="true" />
        <small>再加</small>
      </button>
    </div>
  );
}
