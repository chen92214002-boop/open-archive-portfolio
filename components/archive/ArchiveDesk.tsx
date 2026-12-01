import React from 'react';
import { ArrowUpRight, Circle, Box, Pencil } from 'lucide-react';
import { contactEmail, contactPhone, templateProfile } from './content';
import ResumeSlip from './ResumeSlip';
import type { ModuleId } from './timeline';

type ArchiveDeskProps = {
  onSelect: (id: ModuleId) => void;
  onResume: () => void;
};

function CardArrow() {
  return (
    <span className="archive-desk-card-arrow" aria-hidden="true">
      <ArrowUpRight size={28} />
    </span>
  );
}

export default function ArchiveDesk({ onSelect, onResume }: ArchiveDeskProps) {
  return (
    <div className="archive-desk">
      <div className="archive-desk-module archive-desk-about" data-module="about">
        <button className="archive-desk-about-main" type="button" onClick={onResume} aria-label="Open the profile">
          <span className="archive-desk-about-sheet">
            <span className="archive-desk-eyebrow">01 / {templateProfile.brand}</span>
            <strong className="archive-desk-about-title">自我<br /><span className="archive-desk-title-accent">介绍</span></strong>
            <span className="archive-desk-about-description">【个人定位：全链路内容创作者】</span>
            <span className="archive-desk-about-copy">核心能力覆盖：<br />微综艺统筹策划<br />短片编导（剧本与分镜）<br />视觉落地（摄影/排版/动效）<br />AIGC内容生产</span>
          </span>
          <CardArrow />
        </button>
      </div>
      <ResumeSlip onOpen={onResume} />

      <button type="button" className="archive-desk-module archive-desk-fragments" data-module="fragments" onClick={() => onSelect('fragments')} aria-label="Open collected fragments">
        <span className="archive-desk-eyebrow">02</span>
        <strong className="archive-desk-stat">剪辑</strong>
        <span className="archive-desk-stat-label">【信息流 / 访谈 / 短广告】</span>
        <span className="archive-desk-fragment-facts">本系列包含3个剪辑作品，覆盖三大核心投放场景：竖屏信息流、剧情短广告、品牌访谈。均独立完成从粗剪、精剪到字幕包装的全链路后期。</span>
        <CardArrow />
      </button>

      <button type="button" className="archive-desk-module archive-desk-craft" data-module="craft" onClick={() => onSelect('craft')} aria-label="Explore the creative practice">
        <span className="archive-desk-eyebrow">03</span>
        <strong className="archive-desk-module-title">编导</strong>
        <span className="archive-desk-craft-marks" aria-hidden="true">
          <Pencil size={34} /><Circle size={34} /><Box size={34} />
        </span>
        <span className="archive-desk-craft-copy">本板块展示了本人在“短片”与“微综艺”项目中的全链路编导能力。既能完成结构化剧本与148镜分镜的拆解，也能从0到1构建微综艺的游戏机制与全案策划。统筹现场调度与后期把控，保障项目高标准交付。</span>
        <span className="archive-desk-platforms">{'\u00A0'}</span>
        <CardArrow />
      </button>

      <button type="button" className="archive-desk-module archive-desk-perspective" data-module="perspective" onClick={() => onSelect('perspective')} aria-label="Read notes on perspective">
        <span className="archive-desk-eyebrow">04</span>
        <strong className="archive-desk-module-title">AIGC</strong>
        <span className="archive-desk-user-tag">本版块收录即梦AI赛道4分09秒的短片。该作品采用“现实世界+AI仙侠”的跨媒介双线叙事。合作项目中，我独立负责创意剧本、Prompt提示词编写、AI生图（角色/场景视觉）及AI配音工作。攻克多场景下的角色一致性与美术风格统一难题，跑通了AIGC从文字策划到视觉素材生成的核心生产链路。</span>
        <span className="archive-desk-user-fact">{'\u00A0'}</span>
        <CardArrow />
      </button>

      <button type="button" className="archive-desk-module archive-desk-collaboration" data-module="collaboration" onClick={() => onSelect('collaboration')} aria-label="Contact and collaboration">
        <span className="archive-desk-eyebrow">06</span>
        <strong className="archive-desk-module-title">联系方式</strong>
        <span className="archive-desk-email"><span>{contactEmail}</span><span>{contactPhone}</span></span>
        <CardArrow />
      </button>
    </div>
  );
}
