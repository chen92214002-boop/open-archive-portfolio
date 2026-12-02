export type Reason = {
  id: string;
  title: string;
  shortTitle: string;
  // When the project ran, printed under the title so a reader can tell a
  // three-week exercise from a seven-month thesis without reading the copy.
  period?: string;
  body: string;
  note: string;
  tag: string;
  author?: string;
  source?: string;
  // Copy + one piece of media, the same shape the 02 page uses: a paragraph is
  // followed by the clip that belongs to it.
  media?: string | null;
  kind?: 'video' | 'image';
  poster?: string | null;
  width?: number;
  height?: number;
  // The second slot under a paragraph: a document to download (script, storyboard
  // sheet, PDF) rather than something to watch. Two slots because one project
  // usually has both a script and a shot list.
  file?: string | null;
  fileName?: string | null;
  fileBytes?: number;
  file2?: string | null;
  fileName2?: string | null;
  fileBytes2?: number;
  // The row of stills under a paragraph — storyboard frames, set photos, mood
  // boards. As many as the project needs; clicking one opens it full size.
  pictures?: string[];
};

// Must stay above every array that uses it: `reasons` is initialised at module
// load, so a `const` declared further down would still be in its dead zone.
const workAsset = (filename: string) => `${import.meta.env.BASE_URL}assets/template/${filename}`;

// Edit this profile and the entries below to make the template your own.
export const templateProfile = {
  brand: 'STUDIO',
  name: '陈家琪',
  role: 'Independent creative',
  discipline: 'INDEPENDENT CREATIVE',
  disciplines: '\u00A0',
  pageTitle: '陈家琪 · 作品集',
  website: 'https://example.com',
  location: '期望城市：深圳/广州',
  introduction: 'A space for ideas, observations, and work in progress.',
  biography: '网络与新媒体专业本科在读（成绩专业前5%）。具备扎实的“策划-编导-制作-运营”全链路能力，擅长将创意概念转化为可落地的视频。\n\n核心能力覆盖：统筹策划、短片编导、内容运营以及AIGC内容生产。\n具备较强的项目执行力与落地思维，致力于提供高质高效的内容解决方案与视觉呈现。',
};

export const contactEmail = '邮箱：2363260037@qq.com';
export const contactPhone = '电话：13068143067（微信同号）';
export const otherPortfolioUrl = templateProfile.website;

// Set both fields to null for the original text-only computer screen.
export const introMedia: { src: string | null; poster: string | null } = {
  src: `${import.meta.env.BASE_URL}assets/template/intro-loop.mp4`,
  poster: `${import.meta.env.BASE_URL}assets/template/intro-loop-poster.jpg`,
};

export const reasons: Reason[] = [
  {
    id: '10',
    title: '信息流广告・手机数码对比（竖屏 9:16 / 2\'27\'\'）',
    shortTitle: 'Quiet things',
    body: '采用“真人出镜口播+产品特写+三格分屏”的复合剪辑结构。视觉上，利用高亮字幕提炼“够用党”等核心痛点词汇，强化记忆锚点。剪辑黄色节奏紧凑，通过高频切镜维持受众注意力，全面适配抖音/快手等竖屏碎片化观看习惯，具备极强的带货转化属性。',
    note: 'Leave room for a pause.',
    tag: 'Fragments',
    author: 'Walt Whitman',
    source: 'https://poets.org/poem/clear-midnight',
  },
  {
    id: '01',
    title: '宠物领养中心公益微综艺《狗狗向前冲》 | 核心角色：策划 / 导演（进行中）',
    shortTitle: 'Make, notice, repeat',
    period: '2026.09 — 2027.03 · 毕业设计',
    body: '•	项目概述：主导公益微综艺《狗狗向前冲》的全案策划。将节目作为领养机构的“定制化宣传载体”，采用“游戏化闯关+实景综艺”的手法，在完成科学养宠科普的同时，深度植入机构品牌故事与真实救助案例，旨在扩大机构的社会曝光量，实现从“公益科普”到“机构引流”的双效合一。\n•	执行流程与产出：\n1.	核心机制设计：通过“狗狗银行”经济系统（答题赚币→购买锦囊→兑换狗粮捐赠），用游戏化目标驱动节目走向，兼顾综艺效果与公益闭环。\n2.	关卡与文本统筹：规划5大实景闯关，设计35个锦囊道具与10道破冰科普题库，完成节目流程与三方采访的策划案撰写。\n3.	制片统筹执行：拆解全案落地SOP，精准列出节目组与主办方的物料筹备清单，保障拍摄可执行性。\n•	核心成果：交付完整微综艺全案策划案+狗狗向前冲账号\n•	业务价值：具备敏锐的受众洞察力与内容包装力。能通过综艺化手段打破传统公益的“说教感”，不仅实现科普内容的有效传递，更能为合作机构提供高转化率的品宣方案，提升机构的公众认知度与社会影响力。\n•	核心成果：《狗狗向前冲》综艺成片、节目包装动效、节目策划案',
    note: 'One mark at a time.',
    tag: 'Practice',
    file: workAsset('upload-43c936057a.docx'),
    fileName: '宠物领养中心微综艺_完整策划案.docx',
    fileBytes: 774329,
    pictures: [workAsset('upload-3b48aba225.jpg'), workAsset('upload-14d778c2cf.mp4'), workAsset('upload-b548dccc7c.mp4'), workAsset('upload-2f8d5da934.mp4'), workAsset('upload-9a2a951e13.mp4'), workAsset('upload-9102783047.mp4')],
    media: workAsset('upload-93660e76c9.jpg'),
    kind: 'image',
    poster: null,
    width: 1125,
    height: 1680,
  },
  {
    id: '02',
    title: '校园短片《请和我做朋友》 | 核心角色：编导 / 编剧',
    shortTitle: 'Look closely',
    period: '2026.05 — 2026.06',
    body: '•	项目概述：独立主导双女主校园短片从0到1的创作。围绕“两天记忆”的核心设定，负责剧本架构、分镜设计及现场拍摄调度。\n•	执行流程与产出：\n1.	剧本统筹：搭建5天时间轴的倒叙+插叙叙事结构，完成完整剧本、人物对白与动作调度设计。\n2.	编写分镜：独立产出148镜分镜脚本，规划推/拉/摇/移及空镜的视听语言。\n3.	现场执行：以分镜脚本为执行SOP，降低拍摄现场的沟通成本与试错风险。\n4.	后期统筹：统筹后期剪辑，把控最终成片的节奏与情感表达。\n•	核心成果：交付完整剧本 + 148镜专业分镜表 + 成片。',
    note: 'Attention is a beginning.',
    tag: 'Observation',
    file: workAsset('upload-447f9ea9f7.pdf'),
    fileName: '请和我做朋友（脚本）.pdf',
    fileBytes: 2353901,
    media: workAsset('upload-2364d6cf7a-web.mp4'),
    kind: 'video',
    poster: workAsset('poster-b98543da.jpg'),
    width: 2560,
    height: 1442,
    file2: workAsset('upload-0caf0f77bd.pdf'),
    fileName2: '剧本(1).pdf',
    fileBytes2: 267921,
  },
  {
    id: '05',
    title: '即梦 AI 赛道短片《木有灵犀》｜核心角色：创意策划 / AIGC生成 / 后期合成',
    shortTitle: 'From idea to experience',
    body: '时长 4分09秒・画幅 16:9・核心工具：即梦AI、可灵AI、剪映（2025年上半年制作）\n•	内容与结构：作品采用“根雕工作室”与“AI仙侠赛场”虚实结合的双线叙事。以“美不是彼此取代”为核心议题，通过AI角色竞技与真实匠人的对话，最终借由一张实体照片完成跨次元的视觉收束。\n•	技术攻坚：攻克了AIGC视频的两大痛点——“角色一致性”与“场景风格统一”。',
    note: 'Keep the question open.',
    tag: 'Exploration',
    media: workAsset('upload-9fbbdf81fd.mp4'),
    kind: 'video',
    poster: workAsset('ai-poster.jpg'),
    width: 963,
    height: 544,
    file: workAsset('upload-6eb213c432.docx'),
    fileName: '根雕剧本.docx',
    fileBytes: 19320,
    pictures: [workAsset('aigc-character.jpg'), workAsset('aigc-storyboard-grid.jpg'), workAsset('aigc-generate-preview.jpg')],
  },
  {
    id: '03',
    title: '情感调解类微综艺《寻寻蜜蜜》 | 核心角色：编导 / 编剧',
    shortTitle: 'A line to open with',
    period: '2026.03 — 2026.04',
    body: '•	项目概述：独立撰写的一档以“友情调解”为主题的演播厅微综艺台本。节目聚焦“闺蜜与恋爱”的社会痛点，采用“真人情感观察员+现场对峙”的复合模式。\n•	台本统筹与设计：\n1.	冲突与叙事设计：设计了从“冷漠对峙”到“核心痛点暴露”，再到“和解”的起承转合；结尾巧妙设置“份子钱反转彩蛋”，打破常规调解套路。\n2.	多场景与调度规划：统筹“VCR引入+现场演播厅+后期追踪采访”三个空间，明确画面、灯光、音效、人物走位与机位调度，具备极强的现场可执行性。\n•	核心成果：交付完整微综艺录制脚本+短片',
    note: 'One line, one image.',
    tag: 'Fragments',
    media: workAsset('upload-f33ac13133.mp4'),
    kind: 'video',
    poster: workAsset('poster-e49d5f40.jpg'),
    width: 967,
    height: 544,
    file: workAsset('upload-30b4620944.docx'),
    fileName: '寻寻觅觅脚本.docx',
    fileBytes: 21923,
  },
  {
    id: '06',
    title: '懂策划、能落地、会AIGC的复合型内容创作者\n期待把好想法变成好作品',
    shortTitle: 'Say hello',
    // Empty on purpose: this paragraph is a picture frame now (contact card,
    // QR code, a shot of the workspace), so the body row is left out entirely
    // instead of printing an empty grey box.
    body: '',
    note: 'Begin with a conversation.',
    tag: 'Collaboration',
    pictures: [workAsset('upload-1cda4a49af.png')],
  },
];

// A small text box drawn over a work in the enlarged view — used for detail
// captions and portfolio commentary. x/y is the box centre as a percentage of
// the media area; size/font are optional per-box overrides.
export type WorkNote = {
  id: string;
  text: string;
  x: number;
  y: number;
  size?: number;
  font?: string;
};

export type PortfolioWork = {
  id: string;
  category: 'fragments' | 'illustration' | 'character-illustration' | 'red-envelope' | 'branding' | 'platform' | 'product' | 'pet-design' | '3d';
  title: string;
  caption: string;
  image: string;
  thumbnail: string;
  /** Set for video entries — rendered as a muted looping clip. */
  video?: string;
  /** Still frame shown before the clip starts, and used as the thumbnail. */
  poster?: string;
  /** Annotation boxes shown over this work in the enlarged view. */
  notes?: WorkNote[];
  alt: string;
  width: number;
  height: number;
}; export const workCategories: Array<{
  id: 'all' | PortfolioWork['category'];
  label: string;
}> = [
  { id: 'all', label: 'All work' },
  { id: 'fragments', label: '剪辑部分' },
  { id: 'illustration', label: 'Studies' },
  { id: 'branding', label: 'Visual systems' },
  { id: 'product', label: 'Experiments' },
];

// Portrait shown at the top-right of the resume details. Replace the file in
// `public/assets/template/` — or click the photo in edit mode to upload your own.
export const portrait: { src: string; alt: string } = {
  src: workAsset('_20241223162205.jpg'),
  alt: '个人照片',
};

export const portfolioWorks: PortfolioWork[] = [
  {
    id: 'work-mvou3fzz',
    category: 'illustration',
    title: '郁美净  海报设计',
    caption: '',
    image: workAsset('_-1.jpg'),
    thumbnail: workAsset('_-1.jpg'),
    alt: '海报完成 画板 1',
    width: 2480,
    height: 3508,
  },
  {
    id: 'silence',
    category: 'fragments',
    title: '郁美净  海报设计',
    caption: '\u00A0',
    image: workAsset('-02.jpg'),
    thumbnail: workAsset('-02.jpg'),
    alt: 'Black and white typographic study titled Silence.',
    width: 2480,
    height: 3508,
  },
  {
    id: 'feathers',
    category: 'fragments',
    title: '公众号  排版设计',
    caption: '\u00A0',
    image: workAsset('b53638a6429c15bcd1e35e4ef7818b5a-poster.jpg'),
    thumbnail: workAsset('b53638a6429c15bcd1e35e4ef7818b5a-poster.jpg'),
    alt: 'Black and white typographic study titled Feathers.',
    width: 592,
    height: 1280,
    video: workAsset('b53638a6429c15bcd1e35e4ef7818b5a.mp4'),
    poster: workAsset('b53638a6429c15bcd1e35e4ef7818b5a-poster.jpg'),
  },
  {
    id: 'horizon',
    category: 'illustration',
    title: '公众号  排版设计',
    caption: '\u00A0',
    image: workAsset('-11_-1.jpg'),
    thumbnail: workAsset('-11_-1.jpg'),
    alt: 'Monochrome graphic study of a horizon.',
    width: 2500,
    height: 23692,
  },
  {
    id: 'grain',
    category: 'branding',
    title: 'AE动画开头设计',
    caption: '\u00A0',
    image: workAsset('dec7feaf4f66e7d21c5e4da1079e0480-poster.jpg'),
    thumbnail: workAsset('dec7feaf4f66e7d21c5e4da1079e0480-poster.jpg'),
    alt: 'Black and white graphic study titled Grain.',
    width: 840,
    height: 1080,
    video: workAsset('dec7feaf4f66e7d21c5e4da1079e0480.mp4'),
    poster: workAsset('dec7feaf4f66e7d21c5e4da1079e0480-poster.jpg'),
  },
  {
    id: 'orbit',
    category: 'illustration',
    title: 'AE动画开头设计',
    caption: '\u00A0',
    image: workAsset('d8faaaa1b6f1786b67c5e1e13ae8937a-poster.jpg'),
    thumbnail: workAsset('d8faaaa1b6f1786b67c5e1e13ae8937a-poster.jpg'),
    alt: 'Monochrome graphic study of orbital forms.',
    width: 480,
    height: 640,
    video: workAsset('d8faaaa1b6f1786b67c5e1e13ae8937a.mp4'),
    poster: workAsset('d8faaaa1b6f1786b67c5e1e13ae8937a-poster.jpg'),
  },
  {
    id: 'room',
    category: 'product',
    title: 'AE动画连贯设计',
    caption: '\u00A0',
    image: workAsset('1cc1b800d3d263f951e0156cd0dd91c0-poster.jpg'),
    thumbnail: workAsset('1cc1b800d3d263f951e0156cd0dd91c0-poster.jpg'),
    alt: 'Black and white graphic composition titled Room.',
    width: 1280,
    height: 720,
    video: workAsset('1cc1b800d3d263f951e0156cd0dd91c0.mp4'),
    poster: workAsset('1cc1b800d3d263f951e0156cd0dd91c0-poster.jpg'),
  },
  {
    id: 'beginning',
    category: 'illustration',
    title: 'L\'UÔDAIS精油商业摄影',
    caption: '\u00A0',
    image: workAsset('LUODAIS__16x9.jpg'),
    thumbnail: workAsset('LUODAIS__16x9.jpg'),
    alt: 'Black and white typographic composition titled Beginning.',
    width: 2560,
    height: 1440,
  },
];

// The 02 page stacks a few of these: one short note, then one piece of media.
// `media: null` renders an empty slot — click it in edit mode to drop in a
// picture or a clip.
export type FragmentStory = {
  id: string;
  title: string;
  body: string;
  media: string | null;
  kind: 'image' | 'video';
  poster: string | null;
  width: number;
  height: number;
  file?: string | null;
  fileName?: string | null;
  fileBytes?: number;
  file2?: string | null;
  fileName2?: string | null;
  fileBytes2?: number;
  pictures?: string[];
};

export const fragmentStories: FragmentStory[] = [
  {
    id: '01',
    title: '信息流广告・手机数码对比（竖屏 9:16 / 2\'27\'\'）\n【强转化：竖屏信息流种草】',
    body: '采用“真人出镜口播+产品特写”的复合剪辑结构。视觉上，利用高亮字幕提炼“够用党”等核心痛点词汇，强化记忆锚点。剪辑节奏紧凑，通过高频切镜维持受众注意力，全面适配抖音/小红书等竖屏碎片化观看习惯，具备带货转化属性。',
    media: workAsset('upload-f7014ee67e.mp4'),
    kind: 'video',
    poster: workAsset('poster.jpg'),
    width: 1080,
    height: 1920,
  },
  {
    id: '02',
    title: '剧情短广告・QCY 真降噪耳机（横屏 / 47\'\'）\n【强视觉：卖点可视化剧情广告】',
    body: '本片在47秒内完成品牌记忆植入。通过“戴前吵闹vs戴后降噪”的对比小剧场，将抽象的“降噪”听感转化为直观的视觉反差。争吵段落叠加拟声特效字放大混乱情绪，结尾以品牌Logo+产品竖大拇指画面完成利落落版，展现短平快商业内容的闭环剪辑能力。',
    media: workAsset('upload-f602f1934a-f602f193.mp4'),
    kind: 'video',
    poster: workAsset('poster-132f1c28.jpg'),
    width: 944,
    height: 532,
  },
  {
    id: '03',
    title: '访谈类・陈传腐乳非遗纪录（横屏 16:9 / 3\'06\'\'）\n【重质感：老字号品牌故事纪录片】',
    body: '始于1819年的肇庆非遗老字号“陈传腐乳”。用工艺空镜作情绪铺垫，主体梳理非遗传承人访谈逻辑，穿插产品礼盒等商业镜头。剪辑重点在于精准把控“人物呼吸感与信息密度”的平衡，以“在快时代中依旧坚持慢手艺”作主题收束，赋予商业产品以纪录片式的品牌温度。',
    media: workAsset('upload-36381165b7.mp4'),
    kind: 'video',
    poster: workAsset('poster-1c5faa9b.jpg'),
    width: 1920,
    height: 1080,
  },
];

export const templateResume = {
  // Documents under the tool list — a PDF resume or a portfolio deck. Empty by
  // default: reading mode renders nothing here, edit mode shows the slot.
  file: null,
  fileName: null,
  fileBytes: 0,
  // Stills that sit under the tool list: certificates, awards, a shot of the
  // set, a printed page. Empty by default — in reading mode the row renders
  // nothing at all, and only edit mode shows the slot inviting pictures.
  pictures: [workAsset('award-gd-skill-2025.jpg'), workAsset('award-adcampus-jimeng.jpg'), workAsset('award-adcampus-yumeijing.jpg')],
  experience: {
    title: '校园短片《请和我做朋友》 | 核心角色：编导 / 编剧',
    period: '\u00A0',
    bullets: [
      '•	项目概述：独立主导双女主校园短片的从0到1创作，负责项目核心叙事与视觉统筹。',
      '•	流程与职责：\n1.	剧本统筹：搭建5天时间轴的倒叙+插叙故事结构，完成完整剧本及对白设计。\n2.	工业化分镜：产出148镜全要素分镜脚本，规划推拉摇移等全套镜头语言。\n3.	现场执行：以分镜脚本为制片抓手，统筹现场调度与镜头落地，保障拍摄进度。\n4.	后期制作：与剪辑一同把控最后的成片效果。',
      '•	交付结果：完整剧本 + 148镜分镜脚本 + 成片。\n•	业务价值：通过前置化、精细化的分镜设计，大幅降低现场沟通与试错成本，显著提升剧组协作效率。',
    ],
  },
  education: {
    title: '院校：广东工商职业技术大学/专业：网络与新媒体',
    period: '2023.09——2027.06',
  },
  practice: '1.	宠物领养中心公益微综艺（进行中）｜策划、导演：主导项目全案策划。设计“狗狗银行”经济系统闭环（答题赚币-购锦囊-兑狗粮），规划5大闯关关卡、35个锦囊道具及10题科普库。实现公益内容的游戏化、综艺化包装，保障内容的传播度与趣味性。\n2.	大广赛·豪士面包横屏短视频广告｜编导：独立完成商业广告的剧本撰写与分镜设计，了解商业短视频从策划到成片的全链路作业流。\n3.	AIGC 内容生产实验（即梦AI赛道）：负责创意构思与AI生成落地。独立完成剧本编写、AI生图、配音，跑通AIGC从策划到生成再到成片的全流程。\n4.	视觉与后期制作：具备多栖视觉执行能力，完成过公众号长图排版、商业产品海报、商业摄影（布光、精修）及多类型视频剪辑（信息流、访谈/广告）。',
  tools: ['•	 影视后期：Premiere Pro、After Effects、剪映（熟练操作，具备省级赛事获奖）\n•	 AIGC 引擎：即梦、可灵（了解全流程视频生成工作流）', '•	 视觉设计：公众号排版、商业海报设计、商业摄影、布光精修\n•	 核心专长：综艺与活动策划、剧本与分镜撰写、具备全流程统筹把控力'],
};
