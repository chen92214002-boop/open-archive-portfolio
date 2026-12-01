import { Plus } from 'lucide-react';

// A tile is not always a still: a clip belongs in the same row when it is the
// artefact being shown (a cut-down, an animatic). Extension, not MIME, because
// the row stores file names, not upload metadata.
const CLIP_SRC = /\.(mp4|webm|mov|m4v|ogv)$/i;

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
        const isClip = CLIP_SRC.test(src);
        return (
          <span key={`${src}-${index}`} className={`archive-detail-picture-cell${isClip ? ' is-clip' : ''}`}>
            <button
              type="button"
              className="archive-detail-picture"
              onClick={() => onOpen(list, index)}
              title={isClip ? '点击播放' : '点击查看大图'}
            >
              {isClip ? (
                <>
                  <video src={src} preload="metadata" muted loop playsInline />
                  <span className="archive-detail-picture-play" aria-hidden="true">▶</span>
                </>
              ) : (
                <img src={src} alt="" loading="lazy" decoding="async" />
              )}
            </button>
            {/* Only visible in edit mode: a row that can only grow is a trap. */}
            <button
              type="button"
              className="archive-detail-picture-remove"
              data-oa-remove-picture={id}
              data-oa-pictures-array={array}
              data-oa-picture-index={index}
              title={isClip ? '删除这个视频' : '删除这张图片'}
              aria-label={isClip ? '删除这个视频' : '删除这张图片'}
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
