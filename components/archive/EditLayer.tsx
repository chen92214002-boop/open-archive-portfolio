// Development-only inline content editor.
// Every piece of copy in the running page can be edited where it stands:
// click it, type (Enter = new line), click away — the change is written back to
// the source file that owns it. Alt+click (or double-click) any text to restyle
// it — the font size and family are saved into `user-overrides.css`. Chapter 05
// additionally grows: each page offers a "+" that inserts an image or a video,
// plus controls to reorder and remove pages. Only mounted while `vite` runs.

import { useCallback, useEffect, useRef, useState } from 'react';
import './edit-layer.css';
import { setGalleryEdit } from './galleryEdit';
import { FONT_PRESETS } from './fontPresets';
import { applyBoldToRange, mergeBold, plainFromRaw, renderRaw } from './RichText';

const HOVER_CLASS = 'oa-edit-hover';
const ACTIVE_CLASS = 'oa-edit-active';
const BLANK_CLASS = 'oa-edit-blank';
const BREAK_CLASS = 'oa-edit-breaks';
const MAX_TEXT = 900;
// Matches the server: anything up to 2GB is accepted, and a clip over 150MB is
// re-encoded to 1080p H.264 on the way in, so a 1GB master still lands playable.
const MAX_ASSET_MB = 2048;
const MAX_ASSET_BYTES = MAX_ASSET_MB * 1024 * 1024;
const COMPRESS_HINT_MB = 150;
const SCROLL_KEY = 'oa-edit-scroll';
const DRAFT_KEY = 'oa-edit-draft';

type Target = {
  el: HTMLElement;
  text: string;
  kind: 'text' | 'media' | 'file' | 'pictures';
  inline: boolean;
  hints: string[];
  /** One entry per `<br/>`-separated line, when the copy is split that way. */
  lines?: string[];
  src?: string;
  isVideo?: boolean;
  inAssets?: boolean;
  /** Set on an empty media slot: the story id the upload belongs to. */
  addStoryId?: string;
  /** Which content.ts array owns that slot — `fragmentStories` or `reasons`. */
  mediaArray?: string;
  /** Set on the document slot under a paragraph (empty or already filled). */
  addFileId?: string;
  fileArray?: string;
  /** Which of the two document rows under a paragraph this click belongs to. */
  fileSlot?: 1 | 2;
  /** Set when the click landed on a document's × rather than on the row itself. */
  removeFile?: boolean;
  /** Set when the click landed on the small ⇄ that swaps a file. */
  replaceFile?: boolean;
  /** Set on the stills row under a paragraph — appends, never replaces. */
  addPicturesId?: string;
  picturesArray?: string;
  /** The stills already in that row, so an append keeps what is there. */
  pictures?: string[];
  /** Set when the click landed on a still's × rather than on "add". */
  removePictureIndex?: number;
  /** Set on media that belongs to a 02-page block rather than the gallery. */
  storyId?: string;
};

// Elements that render an array field of content.ts carry these markers, so two
// identical strings (same caption in two works, or a title that equals its alt)
// can still be saved to the right spot. The array name matters because ids are
// only unique inside one array: `reasons` 01 and `fragmentStories` 01 collide.
function slotIdentity(el: HTMLElement) {
  return {
    owner: el.closest('[data-oa-array]')?.getAttribute('data-oa-array') || undefined,
    workId: el.closest('[data-oa-work]')?.getAttribute('data-oa-work') || undefined,
    field: el.closest('[data-oa-field]')?.getAttribute('data-oa-field') || undefined,
  };
}

type StyleDraft = {  el: HTMLElement;
  selector: string;
  fontSize: string;
  fontFamily: string;
  fontWeight: string;
};

type Measured = {
  kind: 'image' | 'video';
  width: number;
  height: number;
  poster?: { base64: string; name: string };
};

// A block whose stored string holds "\n" (Enter pressed while editing) must
// render those newlines as real breaks — HTML folds them into spaces otherwise,
// which is why a typed list came back as one run-on paragraph. The stylesheet
// covers the blocks we know about; this catches any other one.
function keepStoredLineBreaks(root: ParentNode = document.body) {
  root
    .querySelectorAll<HTMLElement>('p, li, span, dd, dt, figcaption, blockquote, h1, h2, h3, h4, h5, h6')
    .forEach((el) => {
      if (el.classList.contains(BREAK_CLASS)) return;
      const text = (el.textContent ?? '').trim();
      // Only a newline *between* words counts: one that just pads JSX
      // formatting would otherwise add a stray blank line.
      if (!/\S\s*\n\s*\S/.test(text)) return;
      el.classList.add(BREAK_CLASS);
    });
}

// What the writer actually sees in an editable block, read off the nodes
// instead of `innerText`. `innerText` follows the *rendered* layout, so on an
// element whose CSS folds newlines (a title, for instance) a typed Enter came
// back as a space and the stored copy lost its line break.
function readEdited(el: HTMLElement): string {
  let out = '';
  const walk = (node: Node) => {
    node.childNodes.forEach((child) => {
      if (child.nodeType === 3) {
        out += child.nodeValue ?? '';
        return;
      }
      if (child.nodeName === 'BR') {
        out += '\n';
        return;
      }
      if (child.nodeType !== 1) return;
      const block = /^(DIV|P|LI|H[1-6]|TR)$/.test(child.nodeName);
      if (block && out && !out.endsWith('\n')) out += '\n';
      walk(child);
      if (block && !out.endsWith('\n')) out += '\n';
    });
  };
  walk(el);
  return out;
}

// CSS classes of the element and a few ancestors — lets the server tell
// apart identical copy that lives in different components.
function classHints(el: HTMLElement): string[] {
  const out: string[] = [];
  let cur: HTMLElement | null = el;
  for (let hop = 0; cur && hop < 5; hop += 1, cur = cur.parentElement) {
    for (const token of Array.from(cur.classList)) {
      // Editor chrome classes are added at runtime and exist in no source file.
      if (token && !token.startsWith('oa-edit-') && !out.includes(token)) out.push(token);
    }
  }
  return out.slice(0, 24);
}

// A stable, human-readable CSS selector for a clicked text element. Elements
// with a class target themselves; anything else gets an exact path of
// `:nth-of-type()` steps up to the nearest classed ancestor. Without the index a
// bare `p` collapsed to `.archive-resume-section p`, so restyling one paragraph
// silently restyled every paragraph on the page.
function styleSelector(el: Element): string {
  // Editor chrome classes (hover / active outlines) are added and removed at
  // runtime — they must never end up in a persisted selector.
  const firstClass = (node: Element) =>
    Array.from(node.classList).find(
      (token) => /^[A-Za-z][A-Za-z0-9_-]*$/.test(token) && !token.startsWith('oa-edit-'),
    );
  const step = (node: Element) => {
    const tag = node.tagName.toLowerCase();
    const parent: Element | null = node.parentElement;
    const sameTag = parent
      ? Array.from(parent.children).filter((child) => child.tagName === node.tagName)
      : [];
    const index = sameTag.length > 1 ? sameTag.indexOf(node) + 1 : 0;
    return { tag, index };
  };

  // One link of the chain: a stable data hook when the node has one, else its
  // class, and only then the bare tag. The index keeps repeated elements apart
  // (`li:nth-of-type(3)`), but a class alone is not enough when the same class
  // is used by three cards on the desk — `.archive-desk-module-title` matched
  // 03, 04 and 06 at once, so restyling one title restyled all of them.
  const segment = (node: Element) => {
    const { tag, index } = step(node);
    const mark = ['data-module', 'data-oa-work', 'data-oa-field']
      .map((name) => [name, node.getAttribute(name)] as const)
      .find(([, value]) => !!value);
    if (mark) return `.${firstClass(node) ?? tag}[${mark[0]}="${mark[1]}"]`;
    const cls = firstClass(node);
    const base = cls ? `.${cls}` : tag;
    return index ? `${base}:nth-of-type(${index})` : base;
  };

  // Grow the selector upward one ancestor at a time and stop at the first one
  // that answers to exactly one element — short when the class is already
  // unique, specific only where the page actually repeats itself.
  const chain: Element[] = [];
  let cur: Element | null = el;
  for (let hop = 0; cur && hop < 6; hop += 1) {
    chain.push(cur);
    cur = cur.parentElement;
  }

  const parts: string[] = [];
  for (const node of chain) {
    parts.unshift(segment(node));
    const selector = parts.join(' > ');
    try {
      if (document.querySelectorAll(selector).length === 1) return selector;
    } catch {
      // An invalid step (rare, e.g. a class starting with a digit) — keep going.
    }
  }
  return parts.join(' > ');
}

const api = async (route: string, body?: unknown) => {
  const res = await fetch(`/__edit/${route}`, {
    method: body ? 'POST' : 'GET',
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  return res.json().catch(() => ({ ok: false, message: '服务器返回异常' }));
};

const squash = (value: string) => value.replace(/\s+/g, ' ').trim();
const fileOf = (url: string) => url.split('/').pop() || '';
const cleanName = (name: string) =>
  name
    .replace(/\.[a-z0-9]+$/i, '')
    .replace(/[-_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 40);

const scrollHost = () => document.querySelector('.archive-scroll-track') as HTMLElement | null;

function rememberScroll() {
  const host = scrollHost();
  sessionStorage.setItem(SCROLL_KEY, String(host ? host.scrollTop : window.scrollY));
}

function insideLayer(node: Node | null) {
  let cur = node;
  while (cur) {
    if (cur instanceof Element && cur.classList?.contains('oa-edit-layer')) return true;
    cur = cur.parentNode;
  }
  return false;
}

// Editor chrome lives inside the page (the 05 "+" controls), so the copy
// picker must leave those buttons alone.
function insideEditorChrome(node: Node | null) {
  let cur = node;
  while (cur) {
    if (cur instanceof Element && cur.hasAttribute?.('data-oa-noedit')) return true;
    cur = cur.parentNode;
  }
  return false;
}

// Text held directly by this element, ignoring child markup. `Selected<br/>
// <em>work.</em>` yields "Selected" — the exact slot the source file holds.
function ownText(el: HTMLElement): string {
  let out = '';
  for (const node of Array.from(el.childNodes)) {
    if (node.nodeType === 3) out += node.textContent ?? '';
  }
  return out.replace(/\s+/g, ' ').trim();
}

// Copy broken across `<br/>` ("Images and ideas,<br/>always in progress.") is
// two separate slots in the source. Keep the lines apart so each one can be
// written back on its own instead of failing as one merged sentence.
function lineParts(el: HTMLElement): string[] | null {
  const children = Array.from(el.children);
  if (!children.length || !children.every((child) => child.tagName === 'BR')) return null;
  const parts = Array.from(el.childNodes)
    .filter((node) => node.nodeType === 3)
    .map((node) => (node.textContent ?? '').replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  return parts.length > 1 ? parts : null;
}

// The stills already in a paragraph's row, in the order they are shown — the
// server keeps the whole list, so every action (add one, drop one) sends it all.
function pictureRow(host: HTMLElement): string[] {
  const row = host.closest('[data-oa-picture-list]');
  if (!row) return [];
  return Array.from(row.querySelectorAll('img'))
    .map((img) => fileOf(img.getAttribute('src') || ''))
    .filter(Boolean);
}

// Smallest element around the pointer that holds copy we can safely rewrite.
function resolveTarget(node: Node): Target | null {
  let el: HTMLElement | null = node.nodeType === 1 ? (node as HTMLElement) : node.parentElement;

  // Generated labels — chapter numbers ("02"), the gallery counter ("03 / 08") —
  // are computed from data, not stored as copy. Clicking one used to start an
  // edit for the bare string "02", which exists in three files at once and so
  // could never be saved. Route the click to the heading the number belongs to;
  // where there is none (the gallery counter), the label is simply inert.
  const skipHost = el?.closest('[data-oa-skip]') as HTMLElement | null;
  if (skipHost) {
    const heading = skipHost.parentElement?.querySelector<HTMLElement>('[data-oa-field="title"]');
    if (!heading || heading === skipHost) return null;
    el = heading;
  }

  // An empty media slot is a button with its own label — the label must not win
  // the "editable text" vote, or clicking the slot would start editing the hint
  // instead of opening the file picker.
  const slotHost = el?.closest('[data-oa-add-media]') as HTMLElement | null;
  if (slotHost && !insideLayer(slotHost)) {
    return {
      el: slotHost,
      text: '（空媒体位）',
      kind: 'media',
      inline: false,
      hints: classHints(slotHost),
      addStoryId: slotHost.getAttribute('data-oa-add-media') ?? undefined,
      mediaArray: slotHost.getAttribute('data-oa-media-array') ?? undefined,
    };
  }

  // The stills row under a paragraph. It only ever grows, so the click hands
  // the picker the pictures already there and the server writes the whole row.
  const picturesHost = el?.closest('[data-oa-add-pictures]') as HTMLElement | null;
  if (picturesHost && !insideLayer(picturesHost)) {
    return {
      el: picturesHost,
      text: '（图片组）',
      kind: 'pictures',
      inline: false,
      hints: classHints(picturesHost),
      addPicturesId: picturesHost.getAttribute('data-oa-add-pictures') ?? undefined,
      picturesArray: picturesHost.getAttribute('data-oa-pictures-array') ?? undefined,
      pictures: pictureRow(picturesHost),
    };
  }

  // The small × on a still (edit mode only).
  const removeHost = el?.closest('[data-oa-remove-picture]') as HTMLElement | null;
  if (removeHost && !insideLayer(removeHost)) {
    return {
      el: removeHost,
      text: '（删除图片）',
      kind: 'pictures',
      inline: false,
      hints: classHints(removeHost),
      addPicturesId: removeHost.getAttribute('data-oa-remove-picture') ?? undefined,
      picturesArray: removeHost.getAttribute('data-oa-pictures-array') ?? undefined,
      pictures: pictureRow(removeHost),
      removePictureIndex: Number(removeHost.getAttribute('data-oa-picture-index')),
    };
  }

  // A still (or the enlarged view of one) is for looking at, not for editing —
  // let the click through to the page so it opens the big picture.
  if (el?.closest('.archive-shot, [data-oa-picture-list]')) return null;

  // The small × on a document row (edit mode only).
  const removeFileHost = el?.closest('[data-oa-remove-file]') as HTMLElement | null;
  if (removeFileHost && !insideLayer(removeFileHost)) {
    return {
      el: removeFileHost,
      text: '（删除文件）',
      kind: 'file',
      inline: false,
      hints: classHints(removeFileHost),
      addFileId: removeFileHost.getAttribute('data-oa-remove-file') ?? undefined,
      fileArray: removeFileHost.getAttribute('data-oa-file-array') ?? undefined,
      fileSlot: removeFileHost.getAttribute('data-oa-file-slot') === '2' ? 2 : 1,
      removeFile: true,
    };
  }

  // The swap control beside a filled document row. Keeping it separate from
  // the row means the row can go on opening its reader in edit mode.
  const replaceFileHost = el?.closest('[data-oa-replace-file]') as HTMLElement | null;
  if (replaceFileHost && !insideLayer(replaceFileHost)) {
    return {
      el: replaceFileHost,
      text: '（文件位）',
      kind: 'file',
      inline: false,
      hints: classHints(replaceFileHost),
      addFileId: replaceFileHost.getAttribute('data-oa-replace-file') ?? undefined,
      fileArray: replaceFileHost.getAttribute('data-oa-file-array') ?? undefined,
      fileSlot: replaceFileHost.getAttribute('data-oa-file-slot') === '2' ? 2 : 1,
      replaceFile: true,
    };
  }

  // The document slot under a paragraph. When it is already filled it is a
  // download link, so a click in edit mode replaces the file instead of
  // navigating away.
  const fileHost = el?.closest('[data-oa-add-file]') as HTMLElement | null;
  if (fileHost && !insideLayer(fileHost)) {
    return {
      el: fileHost,
      text: '（文件位）',
      kind: 'file',
      inline: false,
      hints: classHints(fileHost),
      addFileId: fileHost.getAttribute('data-oa-add-file') ?? undefined,
      fileArray: fileHost.getAttribute('data-oa-file-array') ?? undefined,
      fileSlot: fileHost.getAttribute('data-oa-file-slot') === '2' ? 2 : 1,
    };
  }

  for (let hop = 0; hop < 8 && el; hop += 1) {
    if (insideLayer(el)) return null;

    if (el.tagName === 'IMG' || el.tagName === 'VIDEO') {
      const media = el as HTMLImageElement & HTMLVideoElement;
      const isVideo = el.tagName === 'VIDEO';
      const src = isVideo
        ? media.getAttribute('src') || media.currentSrc || media.poster || ''
        : media.src;
      return {
        el,
        text: media.getAttribute('alt') || fileOf(src),
        kind: 'media',
        inline: false,
        hints: classHints(el),
        src,
        isVideo,
        inAssets: src.includes('/assets/template/'),
        storyId: el.getAttribute('data-oa-story') ?? undefined,
        mediaArray: el.getAttribute('data-oa-media-array') ?? undefined,
      };
    }

    if (el instanceof HTMLElement) {
      // A `<strong>` inside a stored string is part of the same sentence — the
      // pointer belongs to the paragraph around it, not to that fragment.
      const holder = el.closest('[data-oa-raw]');
      if (holder && holder !== el) el = holder as HTMLElement;
      const raw = el.textContent ?? '';
      // A line the user cleared earlier is a single blank marker — still editable.
      const blankLine = raw.includes('\u00a0') && raw.replace(/\u00a0/g, '').trim() === '';
      const text = raw.trim();
      if ((text || blankLine) && text.length <= MAX_TEXT) {
        // `<strong>` inside a paragraph is inline emphasis, not a separate slot —
        // the whole sentence still lives in one string and stays editable.
        const rich = Array.from(el.children).filter(
          (child) =>
            !['BR', 'WBR', 'STRONG', 'B', 'EM', 'I'].includes(child.tagName) &&
            !child.hasAttribute('data-oa-plain'),
        );
        const isSvg = el instanceof SVGElement || !!el.closest('svg');
        const stored = el.getAttribute('data-oa-raw');
        if (rich.length === 0 || isSvg) {
          const lines = !isSvg && !blankLine ? lineParts(el) : null;
          return {
            el,
            text:
              stored ??
              (blankLine
                ? '\u00a0'
                : lines
                  ? lines.join('\n')
                  : isSvg
                    ? text.replace(/\s+/g, ' ').trim()
                    : text),
            kind: 'text',
            inline: !isSvg && rich.length === 0,
            hints: classHints(el),
            lines: stored ? undefined : (lines ?? undefined),
          };
        }
        // Mixed markup: edit just this element's own words (a real slot in the
        // source) instead of the concatenation, which matches nothing.
        const slice = ownText(el);
        if (slice && slice.length <= MAX_TEXT) {
          return { el, text: slice, kind: 'text', inline: false, hints: classHints(el) };
        }
      }
    }
    el = el.parentElement;
  }
  return null;
}

function nodeAt(x: number, y: number): Node | null {
  // Images and videos hold no text, so `caretRangeFromPoint` jumps straight
  // past them to the nearest text position — hit-test instead, otherwise
  // clicking a photo or clip never selects the media itself. Only the topmost
  // element counts: a small control drawn over a still (the "×") must win, and
  // `find` used to skip past it to the picture underneath.
  const stack = document.elementsFromPoint?.(x, y) ?? [];
  const top = stack[0];
  if (top && (top.tagName === 'IMG' || top.tagName === 'VIDEO')) return top;
  const range = document.caretRangeFromPoint?.(x, y);
  if (range?.startContainer) return range.startContainer;
  return top ?? document.elementFromPoint(x, y) ?? null;
}

// Real pixel size of whatever the user picked — the server cannot read video
// headers, and this also gives us a poster frame to show before playback.
async function measureMedia(file: File): Promise<Measured> {
  if (file.type.startsWith('video/')) return measureVideo(file);
  return measureImage(file);
}

// Stills are the usual upload here, and they arrive straight off a 4K screen:
// several megabytes each, while the row that shows them is 148px wide and even
// the enlarged view never needs more than the display. Six of those once left
// the page grey for a second or two, so shrink them before the bytes leave the
// browser. Animated and vector files do not survive a canvas round trip.
const PICTURE_EDGE = 1600;
const PICTURE_SKIP_BYTES = 400 * 1024;

async function shrinkPicture(file: File): Promise<File> {
  if (!file.type.startsWith('image/')) return file;
  if (/gif|svg/i.test(file.type)) return file;
  if (file.size <= PICTURE_SKIP_BYTES) return file;
  try {
    const bitmap = await createImageBitmap(file);
    const { width, height } = bitmap;
    const scale = Math.min(1, PICTURE_EDGE / Math.max(width, height));
    if (scale === 1 && file.size <= PICTURE_SKIP_BYTES * 2) {
      bitmap.close();
      return file;
    }
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      bitmap.close();
      return file;
    }
    // A PNG can carry transparency and JPEG cannot, so lay down white first
    // rather than let the clear pixels come out black.
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
    if (!blob || blob.size >= file.size) return file;
    return new File([blob], `${file.name.replace(/\.[^.]+$/, '')}.jpg`, { type: 'image/jpeg' });
  } catch {
    return file;
  }
}

// One slot, any file. Pictures and clips become the paragraph's media; a script,
// a deck or a PDF has no picture to show, so it goes to the document row directly
// underneath instead of being refused — picking the wrong box used to look like
// the box was broken.
const MEDIA_NAME = /\.(png|jpe?g|webp|gif|avif|svg|mp4|webm|mov|m4v|ogv)$/i;

function isMediaFile(file: File) {
  if (file.type.startsWith('image/') || file.type.startsWith('video/')) return true;
  if (file.type) return false;
  return MEDIA_NAME.test(file.name);
}

async function measureImage(file: File): Promise<Measured> {
  const url = URL.createObjectURL(file);
  try {
    const size = await new Promise<{ width: number; height: number }>((resolve) => {
      const image = new Image();
      const settle = (width: number, height: number) => resolve({ width, height });
      image.onload = () => settle(image.naturalWidth, image.naturalHeight);
      image.onerror = () => settle(0, 0);
      image.src = url;
      window.setTimeout(() => settle(image.naturalWidth, image.naturalHeight), 8000);
    });
    return { kind: 'image', width: size.width || 1200, height: size.height || 900 };
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function measureVideo(file: File): Promise<Measured> {
  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.preload = 'metadata';
  video.muted = true;
  video.playsInline = true;
  try {
    video.src = url;
    await new Promise<void>((resolve) => {
      const done = () => resolve();
      video.onloadedmetadata = done;
      video.onerror = done;
      window.setTimeout(done, 10000);
    });
    const width = video.videoWidth || 1920;
    const height = video.videoHeight || 1080;

    // Grab a frame to use as the still thumbnail everywhere else in the site.
    let poster: Measured['poster'];
    try {
      await new Promise<void>((resolve) => {
        const done = () => resolve();
        video.onseeked = done;
        window.setTimeout(done, 4000);
        try {
          video.currentTime = Math.min(0.4, (video.duration || 1) / 2);
        } catch {
          done();
        }
      });
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(video, 0, 0, width, height);
        const data = canvas.toDataURL('image/jpeg', 0.82).split(',')[1];
        const base = file.name.replace(/\.[a-z0-9]+$/i, '').replace(/[^\w.-]/g, '-');
        if (data) poster = { base64: data, name: `${base}-poster.jpg` };
      }
    } catch {
      /* a missing poster is fine — the clip still plays */
    }
    return { kind: 'video', width, height, poster };
  } finally {
    URL.revokeObjectURL(url);
  }
}

// Put an element back exactly as it was. Line-broken copy must be rebuilt with
// its `<br/>` separators — assigning textContent would flatten it into one run
// and quietly destroy the markup the source still has.
// Where a caret sits inside a block, counted in visible characters. The stored
// string may carry `**…**` markers, so plain offsets are the only common unit.
function textOffset(root: HTMLElement, node: Node, offset: number): number {
  const range = document.createRange();
  range.selectNodeContents(root);
  try {
    range.setEnd(node, offset);
  } catch {
    return 0;
  }
  return range.toString().length;
}

/** The highlighted run, if the user picked words inside this block. */
function selectionInside(el: HTMLElement): { start: number; end: number } | null {
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return null;
  const range = selection.getRangeAt(0);
  if (!el.contains(range.startContainer) || !el.contains(range.endContainer)) return null;
  const start = textOffset(el, range.startContainer, range.startOffset);
  const end = textOffset(el, range.endContainer, range.endOffset);
  return end > start ? { start, end } : null;
}

function restoreText(el: HTMLElement, lines: string[] | undefined, fallback: string) {
  // Elements built from a stored string can carry inline bold — repaint the
  // markers instead of flattening them into plain text.
  if (el.getAttribute('data-oa-raw') !== null && !lines) {
    renderRaw(el, fallback);
    return;
  }
  if (!lines || lines.length < 2) {
    el.textContent = fallback;
    return;
  }
  el.textContent = '';
  lines.forEach((line, index) => {
    if (index) el.appendChild(document.createElement('br'));
    el.appendChild(document.createTextNode(line));
  });
}

export default function EditLayer() {
  const [enabled, setEnabled] = useState(true);
  const [values, setValues] = useState<string[]>([]);
  const [panel, setPanel] = useState<Target | null>(null);
  const [panelText, setPanelText] = useState('');
  const [stylePanel, setStylePanel] = useState<StyleDraft | null>(null);
  const [styleRules, setStyleRules] = useState<
    Map<string, { fontSize: string; fontFamily: string; fontWeight: string }>
  >(() => new Map());
  const [busy, setBusy] = useState(false);
  // Media panel only: the reason an upload was refused, kept on screen instead
  // of a four-second toast that is easy to miss while a big clip is loading.
  const [panelError, setPanelError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  // Long-running uploads (a 1GB clip plus its compression) need a line that
  // stays put until the server answers, not a toast that disappears.
  const [progress, setProgress] = useState<string | null>(null);
  const hoverRef = useRef<HTMLElement | null>(null);
  const activeRef = useRef<{ el: HTMLElement; original: string; hints: string[]; lines?: string[] } | null>(null);
  // Text we last knew to be in the source for a given element. A failed save can
  // leave newer words sitting in the DOM; using those as the "before" text makes
  // every later save unmatchable, so always send this value instead.
  const syncedRef = useRef<WeakMap<HTMLElement, string>>(new WeakMap());
  const addInputRef = useRef<HTMLInputElement | null>(null);
  // Opening the style panel means Alt+clicking, and that click collapses the
  // text selection — remember the run the writer highlighted so "加粗" can act
  // on those words instead of the whole paragraph.
  const pickedRef = useRef<{ el: HTMLElement; start: number; end: number } | null>(null);
  const pendingAfterId = useRef<string | null>(null);
  // Set when the picker was opened from an empty slot on the 02 page.
  const pendingStoryId = useRef<{ id: string; array?: string } | null>(null);
  // Same, for the document slot under a paragraph.
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const pendingFileId = useRef<{ id: string; array?: string; slot: 1 | 2 } | null>(null);
  // And for the stills row, which takes several pictures at once.
  const picturesInputRef = useRef<HTMLInputElement | null>(null);
  const pendingPicturesId = useRef<{ id: string; array?: string; pictures: string[] } | null>(null);

  const refreshStyles = useCallback(() => {
    api('style').then((data) => {
      const map = new Map();
      if (data.ok && Array.isArray(data.rules)) {
        for (const rule of data.rules) map.set(rule.selector, rule);
      }
      setStyleRules(map);
    });
  }, []);

  useEffect(() => {
    api('values').then((data) => {
      if (data.ok) setValues(Array.isArray(data.values) ? data.values : []);
    });
    refreshStyles();
  }, [refreshStyles]);

  // Show stored line breaks from the first paint, not only after the next save.
  useEffect(() => {
    // Picture rows grow a small "×" per still; the stylesheet shows it only
    // while this attribute is on, so a reader never sees editor controls.
    document.body.toggleAttribute('data-oa-editing', enabled);
    keepStoredLineBreaks();
    const late = window.setTimeout(() => keepStoredLineBreaks(), 900);
    return () => window.clearTimeout(late);
  }, [enabled]);

  // Come back to the same spot after the reload that follows a save.
  useEffect(() => {
    const saved = sessionStorage.getItem(SCROLL_KEY);
    if (saved == null) return;
    sessionStorage.removeItem(SCROLL_KEY);
    const top = Number(saved);
    const apply = () => {
      const host = scrollHost();
      if (host) host.scrollTo({ top, left: 0, behavior: 'instant' as ScrollBehavior });
      else window.scrollTo({ top, behavior: 'instant' as ScrollBehavior });
    };
    const frame = requestAnimationFrame(apply);
    // The runway height changes with the work count, so settle it twice.
    const first = window.setTimeout(apply, 120);
    const second = window.setTimeout(apply, 420);
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(first);
      window.clearTimeout(second);
    };
  }, []);

  const flash = useCallback((type: 'ok' | 'err', text: string) => {
    setToast({ type, text });
    window.setTimeout(() => setToast(null), 4000);
  }, []);

  const paint = useCallback((target: Target | null) => {
    if (hoverRef.current) {
      hoverRef.current.classList.remove(HOVER_CLASS);
      hoverRef.current.classList.remove(BLANK_CLASS);
      hoverRef.current = null;
    }
    if (!target) return;
    if (activeRef.current?.el === target.el) return;
    target.el.classList.add(HOVER_CLASS);
    // A cleared line is only a space wide — give it something to click.
    if (target.text === '\u00a0') target.el.classList.add(BLANK_CLASS);
    hoverRef.current = target.el;
  }, []);

  // ------------------------------------------------------------------- uploading

  const putAsset = useCallback(
    async (file: File, measured: Measured) => {
      const refuse = (message: string) => {
        flash('err', message);
        setPanelError(message);
        return null;
      };
      if (file.size > MAX_ASSET_BYTES) {
        return refuse(
          `这个文件 ${(file.size / 1073741824).toFixed(2)}GB，超过 ${MAX_ASSET_MB / 1024}GB 上限。请先在剪辑软件里导出 1080p 的版本再传。`,
        );
      }
      const megabytes = Math.round(file.size / 1048576);
      const willCompress = measured.kind === 'video' && file.size > COMPRESS_HINT_MB * 1024 * 1024;
      if (willCompress) {
        // A gigabyte takes minutes: not a toast that vanishes in four seconds,
        // but a line that stays until the server answers.
        setProgress(`正在上传 ${megabytes}MB 视频，上传后会自动压缩成 1080p（1GB 大约几分钟，请不要关闭页面）…`);
      }
      // Raw bytes, not base64: a 200MB clip used to become a 270MB string in both
      // the browser and the server, which is where large uploads died.
      const query = new URLSearchParams({
        name: file.name,
        width: String(measured.width),
        height: String(measured.height),
      });
      let res: Response;
      try {
        res = await fetch(`/__edit/asset-raw?${query.toString()}`, {
          method: 'POST',
          headers: { 'content-type': 'application/octet-stream' },
          body: file,
        });
      } catch (error) {
        setProgress(null);
        return refuse(`上传中断：${error instanceof Error ? error.message : '网络异常'}。请确认开发服务器仍在运行，然后重试。`);
      } finally {
        if (!willCompress) setProgress(null);
      }
      const uploaded = await res.json().catch(() => ({ ok: false, message: `服务器返回 ${res.status}` }));
      setProgress(null);
      if (!uploaded.ok) return refuse(uploaded.message || '上传失败');
      setPanelError(null);
      if (uploaded.message) flash('ok', uploaded.message);
      return uploaded as { ok: true; url: string; message?: string };
    },
    [flash],
  );

  // The document slot: no measuring, no poster — just the bytes and the name the
  // visitor will see when they download it.
  const putFile = useCallback(
    async (file: File) => {
      const refuse = (message: string) => {
        flash('err', message);
        return null;
      };
      if (file.size > MAX_ASSET_BYTES) {
        return refuse(`这个文件 ${(file.size / 1073741824).toFixed(2)}GB，超过 2GB 上限。`);
      }
      setProgress(`正在上传 ${file.name}（${Math.round(file.size / 1024)}KB）…`);
      const query = new URLSearchParams({ name: file.name, kind: 'file' });
      try {
        const res = await fetch(`/__edit/asset-raw?${query.toString()}`, {
          method: 'POST',
          headers: { 'content-type': 'application/octet-stream' },
          body: file,
        });
        const uploaded = await res.json().catch(() => ({ ok: false, message: `服务器返回 ${res.status}` }));
        if (!uploaded.ok) return refuse(uploaded.message || '上传失败');
        return uploaded as { ok: true; url: string; bytes?: number };
      } catch (error) {
        return refuse(`上传中断：${error instanceof Error ? error.message : '网络异常'}。`);
      } finally {
        setProgress(null);
      }
    },
    [flash],
  );

  const putPoster = useCallback(
    async (poster: NonNullable<Measured['poster']>) => {
      const uploaded = await api('asset', { name: poster.name, base64: poster.base64 });
      return uploaded.ok ? fileOf(String(uploaded.url)) : undefined;
    },
    [],
  );

  // Insert a brand new page into chapter 05.
  const addMedia = useCallback(
    async (afterId: string | null, file: File) => {
      setPanelError(null);
      setBusy(true);
      try {
        const measured = await measureMedia(file);
        const uploaded = await putAsset(file, measured);
        if (!uploaded) return;
        const poster = measured.poster ? await putPoster(measured.poster) : undefined;
        rememberScroll();
        const result = await api('works/add', {
          afterId,
          kind: measured.kind,
          file: fileOf(uploaded.url),
          poster,
          width: measured.width,
          height: measured.height,
          title: cleanName(file.name) || 'Untitled',
        });
        if (!result.ok) flash('err', result.message || '添加失败');
      } finally {
        setBusy(false);
      }
    },
    [flash, putAsset, putPoster],
  );

  // Swap the picture or clip already sitting on a page.
  const replaceMedia = useCallback(
    async (file: File) => {
      if (!panel?.src) return;
      const current = fileOf(panel.src);
      setPanelError(null);
      setBusy(true);
      try {
        const measured = await measureMedia(file);
        const uploaded = await putAsset(file, measured);
        if (!uploaded) return;
        const poster = measured.poster ? await putPoster(measured.poster) : undefined;
        const next = fileOf(uploaded.url);
        rememberScroll();
        // A 02-page block owns its own media field — writing through the gallery
        // would silently update a different entry that happens to share the file.
        if (panel.storyId) {
          const result = await api('story-media', {
            storyId: panel.storyId,
            array: panel.mediaArray,
            media: next,
            kind: measured.kind,
            poster,
            width: measured.width,
            height: measured.height,
          });
          if (!result.ok) {
            const message = result.message || '替换失败';
            flash('err', message);
            setPanelError(message);
            return;
          }
          setPanel(null);
          return;
        }
        const result = await api('works/media', {
          file: current,
          kind: measured.kind,
          next,
          poster,
          width: measured.width,
          height: measured.height,
        });
        if (!result.ok) {
          // Not a gallery entry (portrait, intro poster…) — plain reference swap.
          const patched = await api('asset-ref', {
            from: current,
            to: next,
            size: { width: measured.width, height: measured.height },
          });
          if (!patched.ok) {
            const message = patched.message || result.message || '替换失败';
            flash('err', message);
            setPanelError(message);
            return;
          }
        }
        setPanel(null);
      } finally {
        setBusy(false);
      }
    },
    [flash, panel, putAsset, putPoster],
  );

  // Drop a picture or clip into one of the empty media slots (02 page stories,
  // or a paragraph on the 03 page).
  const addStoryMedia = useCallback(
    async (storyId: string, file: File, array?: string) => {
      setPanelError(null);
      setBusy(true);
      try {
        const measured = await measureMedia(file);
        const uploaded = await putAsset(file, measured);
        if (!uploaded) return;
        const poster = measured.poster ? await putPoster(measured.poster) : null;
        rememberScroll();
        const result = await api('story-media', {
          storyId,
          array,
          media: fileOf(uploaded.url),
          kind: measured.kind,
          poster,
          width: measured.width,
          height: measured.height,
        });
        if (!result.ok) flash('err', result.message || '插入失败');
      } finally {
        setBusy(false);
      }
    },
    [flash, putAsset, putPoster],
  );

  // Drop a document into one of the two slots under a paragraph (also replaces
  // whatever is already there).
  const addStoryFile = useCallback(
    async (storyId: string, file: File, array?: string, slot: 1 | 2 = 1) => {
      setPanelError(null);
      setBusy(true);
      try {
        const uploaded = await putFile(file);
        if (!uploaded) return;
        rememberScroll();
        const result = await api('story-file', {
          storyId,
          array,
          slot,
          file: fileOf(uploaded.url),
          fileName: file.name,
          fileBytes: uploaded.bytes ?? file.size,
        });
        if (!result.ok) flash('err', result.message || '插入失败');
        else flash('ok', `已放好文件：${file.name}`);
      } finally {
        setBusy(false);
      }
    },
    [flash, putFile],
  );

  // Clear a document row. Same request as dropping a file, with no file in it —
  // the server writes `file: null` back, and the row disappears from the page.
  const removeStoryFile = useCallback(
    async (storyId: string, array: string | undefined, slot: 1 | 2) => {
      setPanelError(null);
      rememberScroll();
      const result = await api('story-file', { storyId, array, slot, file: '', fileName: '', fileBytes: 0 });
      if (!result.ok) flash('err', result.message || '删除失败');
      else flash('ok', '已删掉这个文件');
    },
    [flash],
  );

  // Add stills (or a short clip) to the row under a paragraph. Several at once,
  // appended to what is already there — this is a growing gallery, not one
  // replacement slot.
  const addStoryPictures = useCallback(
    async (storyId: string, files: File[], array: string | undefined, existing: string[]) => {
      setPanelError(null);
      const picked = files.filter(
        (file) => isMediaFile(file) && (file.type.startsWith('image/') || file.type.startsWith('video/')),
      );
      if (!picked.length) {
        flash('err', '这里收图片和视频（jpg / png / webp / mp4 / mov）。');
        return;
      }
      setBusy(true);
      const added: string[] = [];
      try {
        for (const file of picked) {
          const picture = await shrinkPicture(file);
          const measured = await measureMedia(picture);
          const uploaded = await putAsset(picture, measured);
          if (!uploaded) break;
          added.push(fileOf(uploaded.url));
        }
        if (!added.length) return;
        rememberScroll();
        const result = await api('story-pictures', {
          storyId,
          array,
          pictures: [...existing, ...added],
        });
        if (!result.ok) flash('err', result.message || '插入失败');
        else flash('ok', `已加入 ${added.length} 项 · 图片点开看大图，视频点开播放`);
      } finally {
        setBusy(false);
      }
    },
    [flash, putAsset],
  );

  const removeStoryPicture = useCallback(
    async (storyId: string, array: string | undefined, pictures: string[], index: number) => {
      setPanelError(null);
      rememberScroll();
      const result = await api('story-pictures', {
        storyId,
        array,
        pictures: pictures.filter((_, at) => at !== index),
      });
      if (!result.ok) flash('err', result.message || '删除失败');
      else flash('ok', '已删掉这张图片');
    },
    [flash],
  );

  const moveWork = useCallback(    async (id: string, delta: number) => {
      rememberScroll();
      const result = await api('works/move', { id, delta });
      if (!result.ok) flash('err', result.message || '移动失败');
    },
    [flash],
  );

  // Drag & drop lands on an absolute page index.
  const reorderWork = useCallback(
    async (id: string, targetIndex: number) => {
      rememberScroll();
      const result = await api('works/move', { id, target: targetIndex });
      if (!result.ok) flash('err', result.message || '移动失败');
    },
    [flash],
  );

  const removeWork = useCallback(
    async (id: string) => {
      if (!window.confirm('确定删除这一页吗？可以在编辑器里点“撤销”恢复。')) return;
      rememberScroll();
      const result = await api('works/remove', { id });
      if (!result.ok) flash('err', result.message || '删除失败');
    },
    [flash],
  );

  // Hand the gallery its edit controls; the flag also toggles the "+" buttons.
  useEffect(() => {
    setGalleryEdit(enabled, {
      onAdd: (id) => {
        pendingAfterId.current = id;
        addInputRef.current?.click();
      },
      onMove: (id, delta) => void moveWork(id, delta),
      onReorder: (id, target) => void reorderWork(id, target),
      onRemove: (id) => void removeWork(id),
    });
    return () => setGalleryEdit(false);
  }, [enabled, moveWork, reorderWork, removeWork]);

  // ------------------------------------------------------------- inline editing

  const stopInline = useCallback((restore = false) => {
    const active = activeRef.current;
    if (!active) return;
    active.el.removeAttribute('contenteditable');
    active.el.removeAttribute('spellcheck');
    active.el.classList.remove(ACTIVE_CLASS);
    if (restore) restoreText(active.el, active.lines, active.original);
    activeRef.current = null;
  }, []);

  const commitInline = useCallback(async () => {
    const active = activeRef.current;
    if (!active) return;
    const stored = active.el.getAttribute('data-oa-raw');
    const previous = stored !== null ? plainFromRaw(stored) : active.original;
    // Read the nodes, not the rendered layout — see readEdited().
    const next = readEdited(active.el).replace(/\u00a0/g, ' ').trim();
    // Nothing changed? Leave the source alone.
    if (next === previous) {
      stopInline(true);
      return;
    }
    // Clearing the line is allowed: it stays on the page as a blank line.
    stopInline(false);
    rememberScroll();
    // Saved with breaks? Mark the block so the next paint keeps them.
    if (next.includes('\n')) active.el.classList.add(BREAK_CLASS);
    // Bold runs live in the stored string as `**…**`; carry them over to the
    // edited words so restyling a sentence never wipes the emphasis.
    const outgoing = stored !== null ? mergeBold(stored, next) : next;
    // Most copy is one string in one slot, and a line break typed on the page
    // lives in that string as "\n". Ask for the whole block first — splitting it
    // would look for several slots that were never there.
    const whole = await api('text', {
      from: stored ?? active.original,
      to: outgoing,
      hints: active.hints,
      ...slotIdentity(active.el),
    });
    if (whole.ok) {
      if (stored !== null) {
        if (outgoing) renderRaw(active.el, outgoing);
        else active.el.textContent = '\u00a0';
      }
      syncedRef.current.set(active.el, outgoing === '' ? '\u00a0' : outgoing);
      if (outgoing === '' && stored === null) active.el.textContent = '\u00a0';
      flash('ok', next === '' ? '已清空 · 保留一行空白' : '已保存');
      return;
    }
    // Copy broken into several source slots by `<br/>` — write each line back
    // to its own slot instead of asking for one sentence that never matches.
    if (active.lines && active.lines.length > 1) {
      const parts = next.split('\n').map((part) => part.trim());
      if (parts.length === active.lines.length) {
        const changed = parts
          .map((part, index) => ({ from: active.lines![index], to: part }))
          .filter((job) => job.from !== job.to);
        let failure = '';
        for (const job of changed) {
          const res = await api('text', { from: job.from, to: job.to, hints: active.hints, ...slotIdentity(active.el) });
          if (!res.ok) {
            failure = res.message || '保存失败';
            break;
          }
        }
        if (failure) {
          restoreText(active.el, active.lines, active.lines.join('\n'));
          flash('err', failure);
          return;
        }
        active.lines = parts;
        syncedRef.current.set(active.el, parts.join('\n'));
        flash('ok', changed.length ? '已保存' : '没有改动');
        return;
      }
    }
    // Still nothing: put the words back exactly as the source has them, so page
    // and file never drift apart — otherwise every retry fails the same way.
    const known = syncedRef.current.get(active.el) ?? active.original;
    if ((active.el.textContent ?? '') !== known) restoreText(active.el, active.lines, known);
    flash('err', whole.message || '保存失败');
  }, [flash, stopInline]);

  const startInline = useCallback((target: Target) => {
    const el = target.el;
    stopInline(true);
    // Prefer the words we know the file still holds. A save that failed earlier
    // can leave newer text in the DOM, and matching on that would always miss.
    const known = syncedRef.current.get(el);
    const original = known ?? target.text;
    if (!known) syncedRef.current.set(el, original);
    // Plain-text elements can be snapped back safely; ones with inner markup
    // (`<em>`, `<br/>`) must keep their children intact.
    if (el.getAttribute('data-oa-raw') !== null) {
      // Emphasis markers stay in the file, never in the editable copy.
      el.textContent = plainFromRaw(original);
    } else if (known !== undefined && target.inline && !target.lines && (el.textContent ?? '') !== known) {
      el.textContent = known;
    }
    el.setAttribute('contenteditable', 'plaintext-only');
    el.setAttribute('spellcheck', 'false');
    el.classList.add(ACTIVE_CLASS);
    el.classList.remove(HOVER_CLASS);
    activeRef.current = { el, original, hints: target.hints, lines: target.lines };
    el.focus();
    const range = document.createRange();
    range.selectNodeContents(el);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
  }, [stopInline]);

  // -------------------------------------------------------------------- styling

  // Anything picked in the panel is painted on the element right away. Without
  // this, clicking 加粗 looked like a dead button: the value only reached the
  // page after 保存, and on a 13px paragraph the wait reads as "nothing happened".
  const previewRef = useRef<{
    el: HTMLElement;
    prev: Array<[string, string, string]>;
  } | null>(null);

  const releasePreview = useCallback(() => {
    const held = previewRef.current;
    if (!held) return;
    previewRef.current = null;
    for (const [prop, value, priority] of held.prev) {
      if (value) held.el.style.setProperty(prop, value, priority);
      else held.el.style.removeProperty(prop);
    }
  }, []);

  const paintStyle = useCallback(
    (draft: StyleDraft) => {
      const el = draft.el;
      if (!previewRef.current || previewRef.current.el !== el) {
        releasePreview();
        previewRef.current = {
          el,
          prev: (['font-size', 'font-family', 'font-weight'] as const).map((prop) => [
            prop,
            el.style.getPropertyValue(prop),
            el.style.getPropertyPriority(prop),
          ]),
        };
      }
      const put = (prop: string, value: string) => {
        if (value) el.style.setProperty(prop, value, 'important');
        else el.style.removeProperty(prop);
      };
      const size = draft.fontSize.trim().replace(/^(\d+(?:\.\d+)?)$/, '$1px');
      put('font-size', /^\d+(\.\d+)?(px|em|rem|%|vw|vh|pt)$/.test(size) ? size : '');
      put('font-family', draft.fontFamily.trim());
      put('font-weight', draft.fontWeight);
    },
    [releasePreview],
  );

  useEffect(() => {
    if (stylePanel) paintStyle(stylePanel);
  }, [stylePanel, paintStyle]);

  // Drop the inline preview only once the rewritten stylesheet carries the rule —
  // otherwise the page blinks back to the old weight for a moment.
  const releaseWhenApplied = (draft: StyleDraft, tries = 0) => {
    const loaded = (() => {
      for (const sheet of Array.from(document.styleSheets)) {
        let rules: CSSRule[] = [];
        try {
          rules = Array.from(sheet.cssRules);
        } catch {
          continue;
        }
        for (const rule of rules as CSSStyleRule[]) {
          if (rule.selectorText !== draft.selector) continue;
          if (rule.style.getPropertyValue('font-weight') === draft.fontWeight) return true;
        }
      }
      return false;
    })();
    if (loaded || tries >= 12) {
      releasePreview();
      return;
    }
    window.setTimeout(() => releaseWhenApplied(draft, tries + 1), 150);
  };

  const openStyle = useCallback(
    (el: HTMLElement) => {
      stopInline(true);
      // Start from the real stylesheet values, never from a previous preview.
      releasePreview();
      const selector = styleSelector(el);
      const computed = window.getComputedStyle(el);
      const existing = styleRules.get(selector);
      // Reflect what the page currently looks like, so "加粗" is already lit on a
      // heading that ships bold — otherwise a click on it looks like nothing happened.
      const weight = Number.parseFloat(computed.fontWeight) || 400;
      const currentWeight = weight >= 600 ? '700' : weight <= 300 ? '300' : '400';
      setStylePanel({
        el,
        selector,
        fontSize: existing?.fontSize || `${Math.round(parseFloat(computed.fontSize) || 16)}px`,
        fontFamily: existing?.fontFamily || '',
        fontWeight: existing?.fontWeight || currentWeight,
      });
    },
    [releasePreview, stopInline, styleRules],
  );

  const applyStyle = async (draft: StyleDraft, keepPanel: boolean, note?: string) => {
    setBusy(true);
    const size = draft.fontSize.trim().replace(/^(\d+(?:\.\d+)?)$/, '$1px');
    const result = await api('style', {
      selector: draft.selector,
      fontSize: /^\d+(\.\d+)?(px|em|rem|%|vw|vh|pt)$/.test(size) ? size : '',
      fontFamily: draft.fontFamily.trim(),
      fontWeight: draft.fontWeight,
    });
    setBusy(false);
    if (!result.ok) {
      flash('err', result.message || '样式保存失败');
      return false;
    }
    const map = new Map<string, { fontSize: string; fontFamily: string; fontWeight: string }>();
    for (const rule of result.rules ?? []) map.set(rule.selector, rule);
    setStyleRules(map);
    flash('ok', note || result.message || (keepPanel ? '已保存' : '样式已保存'));
    if (!keepPanel) {
      setStylePanel(null);
      releaseWhenApplied(draft);
    } else if (stylePanel?.el === draft.el) {
      window.setTimeout(() => releaseWhenApplied(draft), 250);
    }
    return true;
  };

  const saveStyle = () => {
    if (stylePanel) void applyStyle(stylePanel, false);
  };

  // A highlighted run inside the paragraph is a different request from "make
  // this block bold": only those words change, and the change is stored in the
  // string itself so it survives reloads.
  const applySelectionWeight = async (value: string) => {
    const draft = stylePanel;
    if (!draft) return false;
    const el = draft.el;
    const live = selectionInside(el);
    const remembered = pickedRef.current;
    const picked =
      live ?? (remembered && remembered.el === el ? { start: remembered.start, end: remembered.end } : null);
    if (!picked) return false;
    const stored = el.getAttribute('data-oa-raw');
    if (stored === null) {
      flash('err', '这段文字暂不支持局部加粗，先整段调整');
      return true;
    }
    const bold = Number(value) >= 600;
    const next = applyBoldToRange(stored, picked.start, picked.end, bold);
    if (next === stored) {
      flash('ok', bold ? '选中的字本来就已经是加粗' : '选中的字本来就已经是常规');
      return true;
    }
    setBusy(true);
    const result = await api('text', {
      from: stored,
      to: next,
      hints: classHints(el),
      ...slotIdentity(el),
    });
    setBusy(false);
    if (!result.ok) {
      flash('err', result.message || '局部加粗保存失败');
      return true;
    }
    renderRaw(el, next);
    syncedRef.current.set(el, next);
    pickedRef.current = null;
    window.getSelection()?.removeAllRanges();
    flash('ok', bold ? `已加粗选中的 ${picked.end - picked.start} 个字` : '已取消选中部分的加粗');
    return true;
  };

  // 细体 / 常规 / 加粗: one click, done — the label says 立即生效, so it must not
  // wait for the 保存 button that sits below the fold on small screens.
  const pickWeight = async (value: string) => {
    if (!stylePanel || busy) return;
    if (await applySelectionWeight(value)) return;
    if (stylePanel.fontWeight === value) {
      flash('ok', `这段文字已是${value === '700' ? '加粗' : value === '300' ? '细体' : '常规'}`);
      return;
    }
    const draft = { ...stylePanel, fontWeight: value };
    setStylePanel(draft);
    void applyStyle(
      draft,
      true,
      value === '700' ? '已加粗' : value === '300' ? '已设为细体' : '已设为常规',
    );
  };

  const clearStyle = async () => {
    if (!stylePanel) return;
    setBusy(true);
    const result = await api('style', { selector: stylePanel.selector, fontSize: '', fontFamily: '', fontWeight: '' });
    setBusy(false);
    if (!result.ok) {
      flash('err', result.message || '清除失败');
      return;
    }
    const map = new Map();
    for (const rule of result.rules ?? []) map.set(rule.selector, rule);
    setStyleRules(map);
    setStylePanel(null);
    releasePreview();
    flash('ok', '已清除该处样式');
  };

  // ----------------------------------------------------------------- listeners

  // Alt+E is the documented way in *and* out of editing, so it has to work while
  // editing is off too. Binding it inside the enabled-only effect below meant
  // the shortcut could switch editing off and then never switch it back.
  useEffect(() => {
    const onToggle = (event: KeyboardEvent) => {
      if (event.key !== 'e' || !event.altKey || event.ctrlKey || event.metaKey) return;
      event.preventDefault();
      setEnabled((v) => !v);
    };
    window.addEventListener('keydown', onToggle, true);
    return () => window.removeEventListener('keydown', onToggle, true);
  }, []);

  useEffect(() => {
    const onSelection = () => {
      const selection = window.getSelection();
      if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return;
      const range = selection.getRangeAt(0);
      const anchor =
        range.startContainer.nodeType === 1
          ? (range.startContainer as Element)
          : range.startContainer.parentElement;
      const holder = anchor?.closest('[data-oa-raw]');
      if (!holder || !holder.contains(range.endContainer)) return;
      const start = textOffset(holder as HTMLElement, range.startContainer, range.startOffset);
      const end = textOffset(holder as HTMLElement, range.endContainer, range.endOffset);
      if (end > start) pickedRef.current = { el: holder as HTMLElement, start, end };
    };
    document.addEventListener('selectionchange', onSelection);
    return () => document.removeEventListener('selectionchange', onSelection);
  }, []);

  useEffect(() => {
    if (!enabled) {
      paint(null);
      stopInline(true);
      return;
    }

    const onMove = (event: MouseEvent) => {
      if (insideLayer(event.target as Node) || insideEditorChrome(event.target as Node)) {
        return paint(null);
      }
      if (activeRef.current) return;
      const node = nodeAt(event.clientX, event.clientY);
      paint(node ? resolveTarget(node) : null);
    };

    // The desk cards are <button>s: their own React click opens the chapter
    // before the bubble-phase listener below ever runs, so Alt+click on a title
    // navigated away instead of opening the style panel. Catch exactly that
    // gesture one phase earlier; a plain click still belongs to the page.
    const onCaptureClick = (event: MouseEvent) => {
      if (event.button !== 0 || !(event.altKey || event.detail >= 2)) return;
      if (document.body.hasAttribute('data-oa-pan')) return;
      if (insideLayer(event.target as Node) || insideEditorChrome(event.target as Node)) return;
      if (activeRef.current) return;
      const node = nodeAt(event.clientX, event.clientY);
      const target = node ? resolveTarget(node) : null;
      if (!target || target.kind !== 'text') return;
      event.preventDefault();
      event.stopPropagation();
      openStyle(target.el);
    };

    const onClick = (event: MouseEvent) => {
      if (event.button !== 0) return;
      // The lightbox sets this while a pan/annotation drag is in progress so a
      // drag that ends over a picture doesn't open the "replace" panel.
      if (document.body.hasAttribute('data-oa-pan')) return;
      if (insideLayer(event.target as Node) || insideEditorChrome(event.target as Node)) return;
      const node = nodeAt(event.clientX, event.clientY);
      const target = node ? resolveTarget(node) : null;
      // Clicking away from the line being edited saves it. Discarding silently
      // is how typed words used to disappear without a trace.
      if (activeRef.current) {
        if (activeRef.current.el.contains(event.target as Node)) return;
        void commitInline();
        // Commit-then-bail used to eat this click: right after typing, the first
        // click on "＋ 插入图片或视频" only saved the text and never opened the
        // picker, so the slot looked broken. Slots still get their click.
        if (!target || (target.kind !== 'media' && target.kind !== 'file' && target.kind !== 'pictures')) return;
      } else if (!target) {
        return;
      }
      // Highlighting words inside the block the panel is already styling is a
      // request to style that run — do not turn the line into a text input.
      if (target.kind === 'text' && stylePanel && target.el === stylePanel.el && selectionInside(target.el)) {
        return;
      }
      // A filled document row keeps its reader in edit mode. Swapping the file
      // and deleting it each have their own control, so a click that was
      // plainly meant for reading is allowed through untouched.
      if (target.kind === 'file' && target.addFileId && !target.removeFile && !target.replaceFile && !target.el.classList.contains('archive-detail-file-empty')) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      // Alt+click or double-click restyles the element instead of editing it.
      if (target.kind === 'text' && (event.altKey || event.detail >= 2)) {
        openStyle(target.el);
        return;
      }
      if (target.kind === 'pictures') {
        if (target.addPicturesId && target.removePictureIndex !== undefined) {
          const index = target.removePictureIndex;
          void removeStoryPicture(target.addPicturesId, target.picturesArray, target.pictures ?? [], index);
          return;
        }
        if (target.addPicturesId) {
          pendingPicturesId.current = {
            id: target.addPicturesId,
            array: target.picturesArray,
            pictures: target.pictures ?? [],
          };
          picturesInputRef.current?.click();
        }
        return;
      }
      if (target.kind === 'file') {
        if (target.addFileId) {
          if (target.removeFile) {
            void removeStoryFile(target.addFileId, target.fileArray, target.fileSlot ?? 1);
            return;
          }
          pendingFileId.current = { id: target.addFileId, array: target.fileArray, slot: target.fileSlot ?? 1 };
          fileInputRef.current?.click();
        }
        return;
      }
      if (target.kind === 'media') {
        // An empty slot goes straight to the file picker — there is nothing to
        // "replace" yet, so a panel would just be in the way.
        if (target.addStoryId) {
          pendingStoryId.current = { id: target.addStoryId, array: target.mediaArray };
          addInputRef.current?.click();
          return;
        }
        setPanelError(null);
        setPanel(target);
        return;
      }
      if (target.inline) {
        sessionStorage.setItem(DRAFT_KEY, '1');
        startInline(target);
      } else {
        // Same rule as inline editing: trust the last text we know is on disk.
        const known = syncedRef.current.get(target.el);
        const base = known ?? target.text;
        if (!known) syncedRef.current.set(target.el, base);
        setPanel({ ...target, text: base });
        setPanelText(base === '\u00a0' ? '' : base);
      }
    };

    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && stylePanel) {
        setStylePanel(null);
        releasePreview();
      }
      if (!activeRef.current) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        stopInline(true);
        sessionStorage.removeItem(DRAFT_KEY);
      }
      // Enter starts a new line — that is the format the writer asked for, and
      // it is stored in the file as "\n". Ctrl/Cmd+Enter saves straight away;
      // clicking anywhere else saves too.
      if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        event.stopPropagation();
        void commitInline();
      }
    };

    window.addEventListener('mousemove', onMove, true);
    window.addEventListener('click', onClick, true);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('mousemove', onMove, true);
      window.removeEventListener('click', onClick, true);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [enabled, startInline, stopInline, commitInline, paint, openStyle, stylePanel, removeStoryPicture]);

  // Keep whatever is open safe if the page decides to move on.
  useEffect(() => {
    const onBlur = () => {
      if (activeRef.current) void commitInline();
    };
    window.addEventListener('blur', onBlur);
    return () => window.removeEventListener('blur', onBlur);
  }, [commitInline]);

  // ------------------------------------------------------------------- saving

  const savePanel = async () => {
    if (!panel) return;
    setBusy(true);
    const result = await api('text', { from: panel.text, to: panelText, hints: panel.hints, ...slotIdentity(panel.el) });
    setBusy(false);
    if (!result.ok) {
      flash('err', result.message || '保存失败');
      return;
    }
    rememberScroll();
    syncedRef.current.set(panel.el, panelText === '' ? '\u00a0' : panelText);
    setPanel(null);
    flash('ok', result.file ? `已写入 ${result.file}` : '已保存');
  };

  const revert = async () => {
    setBusy(true);
    const result = await api('revert');
    setBusy(false);
    flash(result.ok ? 'ok' : 'err', result.message || '撤销失败');
    if (result.ok) rememberScroll();
  };

  const patch = stylePanel ? styleRules.get(stylePanel.selector) : undefined;

  return (
    <div className={`oa-edit-layer${enabled ? ' is-on' : ''}`}>
      {enabled && (
        <div className="oa-edit-badge">
          编辑模式 · 单击文字直接改 · 回车换行、点击别处保存（Ctrl+回车立即保存）· 单击图片/视频可替换 · 每段下面三个框：「＋ 插入图片 / 视频」「＋ 插入文件」「＋ 插入图片 / 视频（可多个）」· Alt+点文字调字号/字体/加粗 · 05 每页「＋」添加媒体、「⠿」拖动换位置 · Alt+E 退出
        </div>
      )}

      <button
        type="button"
        className={`oa-edit-toggle${enabled ? ' is-on' : ''}`}
        onClick={() => setEnabled((v) => !v)}
        title="切换编辑模式（Alt+E）"
      >
        {enabled ? '预览' : '编辑'}
      </button>

      {enabled && (
        <button type="button" className="oa-edit-revert" onClick={revert} disabled={busy}>
          撤销
        </button>
      )}

      <input
        ref={addInputRef}
        type="file"
        className="oa-edit-hidden-input"
        onChange={(event) => {
          const file = event.target.files?.[0];
          const storyId = pendingStoryId.current;
          const afterId = pendingAfterId.current;
          event.target.value = '';
          pendingStoryId.current = null;
          pendingAfterId.current = null;
          if (!file) return;
          if (storyId) {
            // Documents have nothing to show inline — park them in the file row
            // under the same paragraph rather than dropping the upload.
            if (isMediaFile(file)) void addStoryMedia(storyId.id, file, storyId.array);
            else void addStoryFile(storyId.id, file, storyId.array);
            return;
          }
          if (!isMediaFile(file)) {
            flash('err', '这里只能放图片或视频。文档请拖到它下面的「插入文件」框。');
            return;
          }
          void addMedia(afterId, file);
        }}
      />

      <input
        ref={fileInputRef}
        type="file"
        className="oa-edit-hidden-input"
        onChange={(event) => {
          const file = event.target.files?.[0];
          const pending = pendingFileId.current;
          event.target.value = '';
          pendingFileId.current = null;
          if (!file || !pending) return;
          void addStoryFile(pending.id, file, pending.array, pending.slot);
        }}
      />

      <input
        ref={picturesInputRef}
        type="file"
        accept="image/*,video/*"
        data-oa-pictures-input=""
        multiple
        className="oa-edit-hidden-input"
        onChange={(event) => {
          const files = Array.from(event.target.files ?? []);
          const pending = pendingPicturesId.current;
          event.target.value = '';
          pendingPicturesId.current = null;
          if (!files.length || !pending) return;
          void addStoryPictures(pending.id, files, pending.array, pending.pictures);
        }}
      />

      {panel?.kind === 'media' && panel.src && (
        <div className="oa-edit-panel">
          <div className="oa-edit-head">{panel.isVideo ? '替换视频' : '替换图片（也可以换成视频）'}</div>
          {panel.isVideo ? (
            <video className="oa-edit-preview" src={panel.src} muted loop playsInline autoPlay />
          ) : (
            <img className="oa-edit-preview" src={panel.src} alt="" />
          )}
          {/* The preview above is muted and silent. The sheet owns the real
              player, so hand the clip over to it instead of duplicating one. */}
          {panel.isVideo && (
            <button
              type="button"
              className="oa-edit-play"
              onClick={() => window.dispatchEvent(new CustomEvent('oa:open-clip', {
                detail: { src: panel.src, title: fileOf(panel.src ?? '') },
              }))}
            >
              ▶ 播放完整视频（带声音）
            </button>
          )}
          <div className="oa-edit-file">{fileOf(panel.src)}</div>
          {panel.inAssets ? (
            <label className="oa-edit-upload">
              {busy ? '处理中…（大文件或 H.265 转码需要等一会儿）' : '选择图片或视频…'}
              <input
                type="file"
                accept="image/*,video/*"
                disabled={busy}
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = '';
                  if (file) void replaceMedia(file);
                }}
              />
            </label>
          ) : (
            <p className="oa-edit-note">这个文件不在模板资源目录里，请直接替换对应源文件。</p>
          )}
          {panelError && <p className="oa-edit-error">{panelError}</p>}
          <button
            type="button"
            className="oa-edit-cancel"
            onClick={() => {
              setPanel(null);
              setPanelError(null);
            }}
          >
            取消
          </button>
        </div>
      )}

      {panel?.kind === 'text' && (
        <div className="oa-edit-panel">
          <div className="oa-edit-head">编辑文字</div>
          <textarea
            className="oa-edit-input"
            value={panelText}
            rows={Math.min(10, Math.max(3, panelText.split('\n').length + 1))}
            onChange={(event) => setPanelText(event.target.value)}
            placeholder="留空即可清空这一行（会保留一行空白）"
            autoFocus
          />
          <button
            type="button"
            className="oa-edit-style-link"
            onClick={() => {
              const target = panel;
              setPanel(null);
              openStyle(target.el);
            }}
          >
            调整字体 / 字号…
          </button>
          {panel?.kind === 'text' &&
            !values.some((v) => {
              const n = squash(v);
              const t = squash(panel.text);
              return n === t || (n.length > 2 && t.includes(n));
            }) && (
              <p className="oa-edit-note">源码里没找到完全一致的原文，保存时可能失败。</p>
            )}
          <div className="oa-edit-actions">
            <button type="button" className="oa-edit-cancel" onClick={() => setPanel(null)}>
              取消
            </button>
            <button type="button" className="oa-edit-save" onClick={savePanel} disabled={busy}>
              {busy ? '保存中…' : '保存'}
            </button>
          </div>
        </div>
      )}

      {stylePanel && (
        <div className="oa-edit-panel">
          <div className="oa-edit-head">文字样式</div>
          <div className="oa-edit-style-grid">
            <label>
              字号
              <input
                className="oa-edit-input"
                value={stylePanel.fontSize}
                placeholder="如 20px / 1.2em"
                onChange={(event) =>
                  setStylePanel({ ...stylePanel, fontSize: event.target.value })
                }
              />
            </label>
            <label>
              字体
              <select
                className="oa-edit-input"
                value={
                  FONT_PRESETS.some((preset) => preset.value === stylePanel.fontFamily)
                    ? stylePanel.fontFamily
                    : '__custom'
                }
                onChange={(event) => {
                  if (event.target.value !== '__custom') {
                    setStylePanel({ ...stylePanel, fontFamily: event.target.value });
                  }
                }}
              >
                {FONT_PRESETS.map((preset) => (
                  <option key={preset.label} value={preset.value}>
                    {preset.label}
                  </option>
                ))}
                <option value="__custom">自定义…</option>
              </select>
            </label>
          </div>
          <div className="oa-edit-weight">
            <span className="oa-edit-weight-label">字重</span>
            <span className="oa-edit-weight-live">选中文字 → 只加粗那一段</span>
            <div className="oa-edit-chips" role="group" aria-label="字重">
              {[
                { value: '300', label: '细体' },
                { value: '400', label: '常规' },
                { value: '700', label: '加粗' },
              ].map((item) => (
                <button
                  key={item.value}
                  type="button"
                  className={`oa-edit-chip${stylePanel.fontWeight === item.value ? ' is-on' : ''}`}
                  style={{ fontWeight: Number(item.value) }}
                  aria-pressed={stylePanel.fontWeight === item.value}
                  onClick={() => pickWeight(item.value)}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>
          {!FONT_PRESETS.some((preset) => preset.value === stylePanel.fontFamily) && (
            <input
              className="oa-edit-input"
              value={stylePanel.fontFamily}
              placeholder="自定义 font-family，如 'KaiTi', serif"
              onChange={(event) =>
                setStylePanel({ ...stylePanel, fontFamily: event.target.value })
              }
            />
          )}
          <p className="oa-edit-note">
            作用于 {stylePanel.selector}
            {patch ? ' · 已有自定义样式' : ''}
          </p>
          <div className="oa-edit-actions">
            <button type="button" className="oa-edit-cancel" onClick={clearStyle} disabled={busy}>
              清除样式
            </button>
            <button
              type="button"
              className="oa-edit-cancel"
              onClick={() => {
                setStylePanel(null);
                releasePreview();
              }}
            >
              关闭
            </button>
            <button type="button" className="oa-edit-save" onClick={saveStyle} disabled={busy}>
              {busy ? '保存中…' : '保存'}
            </button>
          </div>
        </div>
      )}

      {progress && <div className="oa-edit-progress">{progress}</div>}
      {toast && <div className={`oa-edit-toast is-${toast.type}`}>{toast.text}</div>}
    </div>
  );
}
