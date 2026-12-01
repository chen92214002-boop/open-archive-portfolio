import type { CSSProperties } from 'react';
import type { GalleryNotesLayout } from './galleryNotesLayout';

export default function GalleryNotes({ layout }: { layout: GalleryNotesLayout }) {
  if (layout.level === 'hidden') return null;
  const rectStyle = (rect: GalleryNotesLayout['left']): CSSProperties => ({
    left: rect.left, top: rect.top, width: rect.width, height: rect.height,
    '--note-width': `${rect.width}px`,
  } as CSSProperties);
  const screenHeight = layout.left.height / layout.fontUnit;
  const tight = screenHeight < 320;
  const headingSize = Math.min(layout.headingSize,
    layout.level === 'full' && tight ? 30 : layout.level === 'compact' && screenHeight < 160 ? 22 : layout.headingSize,
  );

  return (
    <div className="archive-gallery-notes" data-density={layout.level} data-tight={tight} aria-hidden="true" style={{
      opacity: layout.opacity,
      '--note-unit': layout.fontUnit,
      '--note-heading': `${headingSize}px`,
    } as CSSProperties}>
      <div className="archive-gallery-note archive-gallery-note-left" style={rectStyle(layout.left)}>
        <span className="archive-gallery-note-label">{layout.level === 'minimal' ? '05' : 'ARCHIVE / 05'}</span>
        <h2>{layout.level === 'minimal' ? 'Work.' : <>视觉<br /><em>呈现</em></>}</h2>
        {layout.level === 'full' && <div className="archive-gallery-note-copy">
          <p>本板块收录8件商业级视觉作品，展现从“平面排版-动态包装-商业实拍”的完整视觉链路。</p>
          <p>1、平面与图文：产出郁美净系列海报及2篇公众号长图排版，懂审美懂传播。<br />2、动态包装：独立制作3个AE动画成品。<br />3、商业实拍：L'UÔDAIS精油商业摄影6张，独立打通“布景-打光-拍摄-精修”全SOP，可高质高效完成品牌宣发物料。</p>
        </div>}
        {layout.level === 'compact' && <p className="archive-gallery-note-copy">Images and ideas,<br />always in progress.</p>}
        {layout.level === 'full' && <span className="archive-gallery-note-foot">LOOK A LITTLE CLOSER ↗</span>}
      </div>
    </div>
  );
}
