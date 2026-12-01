// Font stacks offered by the editors (style panel and annotation boxes).
// Everything here renders offline — no webfont downloads.
export const FONT_PRESETS: Array<{ label: string; value: string }> = [
  { label: '跟随模板（默认）', value: '' },
  { label: 'Inter · 无衬线', value: "'Inter', 'PingFang SC', 'Microsoft YaHei', sans-serif" },
  { label: 'Space Grotesk · 模板展示体', value: "'Archive Space', 'Inter', sans-serif" },
  { label: 'Archive Mono · 等宽', value: "'Archive Mono', 'Courier New', monospace" },
  { label: '宋体 · 衬线', value: "'SimSun', 'Songti SC', 'Georgia', serif" },
  { label: '楷体', value: "'KaiTi', 'STKaiti', 'Georgia', serif" },
  { label: '微软雅黑', value: "'Microsoft YaHei', 'PingFang SC', sans-serif" },
  { label: 'Georgia · 西文衬线', value: "'Georgia', 'Times New Roman', serif" },
  { label: 'Arial · 无衬线', value: "'Arial', 'Helvetica', sans-serif" },
  { label: 'Courier New · 等宽', value: "'Courier New', 'Menlo', monospace" },
];
