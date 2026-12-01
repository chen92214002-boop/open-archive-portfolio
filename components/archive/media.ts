/**
 * Path helpers for the two derived files every heavy asset gets.
 *
 * The originals in `public/assets/template/` are the address of record —
 * `content.ts` keeps pointing at `photo.jpg` / `clip.mp4` and nothing in the
 * data has to change when a thumbnail or a playlist appears next to it. These
 * helpers only guess the sibling names; every caller treats a miss as "just
 * use the original", so a file without a thumbnail still renders.
 */

const CLIP_EXT = /\.(mp4|webm|mov|m4v|ogv)$/i;
const STILL_EXT = /\.(jpe?g|png|webp|gif|avif)$/i;

/** True for anything a `<video>` should handle. */
export const isClip = (src: string) => CLIP_EXT.test(src);

/**
 * A 720px-wide copy of a still, used wherever the picture is drawn small (the
 * thumbnail rows, the resume strip). The originals are 2500×23692 and 2480×3508
 * scans — a few hundred KB each — and a row of eight of them was the single
 * biggest reason a page felt slow on a phone.
 */
export const thumbOf = (src: string) => src.replace(STILL_EXT, '-thumb.jpg');

/** The frame-grab beside a clip, so a row of clips costs 30 KB each, not 8 MB. */
export const posterOf = (src: string) => src.replace(CLIP_EXT, '-poster.jpg');

/**
 * Clips above a threshold are stored as an HLS playlist (`clip.mp4` →
 * `clip.m3u8` + `clip.hls/`) and fetched one ~1 MB chunk at a time. That is
 * what makes scrubbing into minute six instant instead of re-downloading the
 * whole file over a slow link. Short clips stay plain mp4.
 */
export const playlistOf = (src: string) => src.replace(CLIP_EXT, '.m3u8');
