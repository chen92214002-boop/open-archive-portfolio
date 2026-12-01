import RichText from './RichText';
import FileSlot from './FileSlot';
import PictureStrip from './PictureStrip';
import type { DocPreview } from './DocViewer';
import {
  contactEmail,
  contactPhone,
  portrait,
  templateProfile,
  templateResume,
} from './content';

type ResumeDetailsProps = {
  /** Opening a still here needs the sheet's own lightbox, which lives in the dialog. */
  onOpenShot: (list: string[], index: number) => void;
  /** A .docx sits in the same document row, so it uses the dialog's reader too. */
  onOpenDoc: (doc: DocPreview) => void;
  /** A PDF opens in the dialog's page reader, not in a tab. */
  onOpenPdf: (pdf: { src: string; name: string }) => void;
};

export default function ResumeDetails({ onOpenShot, onOpenDoc, onOpenPdf }: ResumeDetailsProps) {
  return (
    <article className="archive-resume-details" aria-label="Curriculum vitae template">
      <header className="archive-resume-details-header">
        <div className="archive-resume-details-intro">
          <h2 className="archive-resume-details-name">{templateProfile.name}</h2>
          <p className="archive-resume-subline">{templateProfile.disciplines}</p>
          <div className="archive-resume-contact">
            <a href={`mailto:${contactEmail}`}>{contactEmail}</a>
            <span aria-hidden="true">{'\u00A0'}</span>
            <a href={`tel:${contactPhone.replace(/[^\d+]/g, '')}`}>{contactPhone}</a>
            <span aria-hidden="true">/</span>
            <span>{templateProfile.location}</span>
          </div>
        </div>
        <img className="archive-resume-portrait" src={portrait.src} alt={portrait.alt} width={110} height={147} />
      </header>

      <div className="archive-resume-details-body">
        <section className="archive-resume-section">
          <h3>关于我</h3>
          <p data-oa-raw={templateProfile.biography}><RichText text={templateProfile.biography} /></p>
        </section>

        <section className="archive-resume-section">
          <h3>{"精选经验"}</h3>
          <div className="archive-resume-entry-heading">
            <h4>{templateResume.experience.title}</h4>
            <span className="archive-resume-entry-date">{templateResume.experience.period}</span>
          </div>
          <ul className="archive-resume-bullets">
            {templateResume.experience.bullets.map((item, index) => (
              <li key={index} data-oa-raw={item}><RichText text={item} /></li>
            ))}
          </ul>
        </section>

        <section className="archive-resume-section">
          <h3>实践</h3>
          <p data-oa-raw={templateResume.practice}><RichText text={templateResume.practice} /></p>
        </section>

        <section className="archive-resume-section">
          <h3>{"教育背景"}</h3>
          <div className="archive-resume-entry-heading">
            <h4>{templateResume.education.title}</h4>
            <span className="archive-resume-entry-date">{templateResume.education.period}</span>
          </div>
        </section>

        <section className="archive-resume-section">
          <h3>{"工具"}</h3>
          <div className="archive-resume-skills">
            {templateResume.tools.map((item, index) => (
              <p key={index} data-oa-raw={item}><RichText text={item} /></p>
            ))}
          </div>
        </section>

        {/* Documents first, then the stills: a PDF resume or portfolio is what
            a reader actually wants to take away, while the pictures below are
            evidence. Both rows carry no heading — an empty one would just be a
            gap, and their empty boxes only exist while editing. */}
        <section
          className="archive-resume-section is-files"
          data-filled={templateResume.file ? 'true' : undefined}
        >
          <FileSlot
            id="resume"
            array="resume"
            file={templateResume.file}
            fileName={templateResume.fileName}
            fileBytes={templateResume.fileBytes}
            onOpenDoc={onOpenDoc}
            onOpenPdf={onOpenPdf}
            hint="简历 / 作品集 PDF，点开可直接阅读"
          />
        </section>

        {/* Evidence under the tool list: certificates, awards, a shot of the
            set, a printed page. No heading — a title with nothing under it
            reads like a mistake, and the empty slot only exists in edit mode. */}
        <section
          className="archive-resume-section is-pictures"
          data-filled={templateResume.pictures?.length ? 'true' : undefined}
        >
          <PictureStrip
            id="resume"
            array="resume"
            pictures={templateResume.pictures}
            fit="contain"
            emptyHint="证书 / 获奖截图 / 现场照片，点开可放大看"
            onOpen={onOpenShot}
          />
        </section>
      </div>
    </article>
  );
}
