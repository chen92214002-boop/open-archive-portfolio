import type { ModuleId } from './timeline';

// `media: true` gives every paragraph on this page its own slot for a picture
// or a clip. `pictures: true` adds the multi-image row underneath. The AIGC page
// asks for it because a set of stills belongs next to the clip they came from;
// the contact page asks for it because that paragraph is a picture frame (a
// contact card, a QR code) rather than copy. Pages that already hold stills keep
// showing them; they just have no empty row inviting more.
export const portfolioModules: Array<{ id: ModuleId; label: string; reasonIds: string[]; media?: boolean; pictures?: boolean }> = [
  { id: 'about', label: 'About', reasonIds: [] },
  { id: 'fragments', label: '剪辑部分', reasonIds: [] },
  { id: 'craft', label: '编导部分', reasonIds: ['01', '02', '03'], media: true },
  { id: 'perspective', label: 'AIGC', reasonIds: ['05'], media: true, pictures: true },
  { id: 'works', label: 'Selected work', reasonIds: [] },
  { id: 'collaboration', label: '联系方式', reasonIds: ['06'], pictures: true },
];
