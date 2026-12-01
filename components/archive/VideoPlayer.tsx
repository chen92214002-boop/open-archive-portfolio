import { useEffect, useRef, useState } from 'react';
import type Hls from 'hls.js';
import { playlistOf } from './media';

/**
 * A clip that starts on the first chunk instead of the whole file.
 *
 * The long cuts here run 3–9 minutes at 1–4 Mbit/s, so a plain `<video src>`
 * on a slow link meant "wait for 90 MB before anything appears" — and dragging
 * the scrubber re-fetched from a byte offset that the CDN had to go upstream
 * for. Split into ~7-second HLS segments, both problems collapse: playback
 * needs one segment, and a jump to minute six needs the two segments around
 * that timestamp.
 *
 * Short clips keep playing from their mp4 — there is nothing to gain from
 * splitting 4 MB. The playlist is discovered by name, so `content.ts` never has
 * to know which is which.
 */
type Props = React.VideoHTMLAttributes<HTMLVideoElement> & {
  src: string;
  /**
   * Hold the network until the frame is on screen. A page can hold three long
   * cuts; letting all three autoplay on mount meant three parallel streams
   * competing for one thin link before the reader had scrolled anywhere.
   */
  defer?: boolean;
};

// One probe per playlist, shared by every player on the page: the row of clips
// on a page would otherwise each ask the same question.
//
// A HEAD check, not a ranged GET. Asking for the first 32 bytes looked tighter
// but its 206 response was cached under the same URL, and the player's own XHR
// then read those 32 bytes as the whole playlist and stalled.
//
// The test is "did an HTML page come back", because that is exactly what a
// server says when the file is not there: the dev server falls back to
// index.html with a 200, and a real 404 also arrives as HTML. A real playlist
// answers with application/vnd.apple.mpegurl, or no type at all in dev.
const playlists = new Map<string, Promise<boolean>>();
function playlistExists(src: string) {
  const url = playlistOf(src);
  let known = playlists.get(url);
  if (!known) {
    known = fetch(url, { method: 'HEAD' })
      .then((response) => {
        if (!response.ok) return false;
        const type = (response.headers.get('content-type') ?? '').toLowerCase();
        return !/text\/html|application\/xhtml/.test(type);
      })
      .catch(() => false);
    playlists.set(url, known);
  }
  return known;
}

export default function VideoPlayer({ src, poster, defer = false, ...rest }: Props) {
  const node = useRef<HTMLVideoElement>(null);
  const [armed, setArmed] = useState(!defer);

  useEffect(() => {
    if (!defer) return;
    const video = node.current;
    if (!video) return;
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      setArmed(true);
      observer.disconnect();
    }, { rootMargin: '160px' });
    observer.observe(video);
    return () => observer.disconnect();
  }, [defer]);

  useEffect(() => {
    if (!armed) return;
    const video = node.current;
    if (!video) return;
    let alive = true;
    let hls: Hls | null = null;

    (async () => {
      const split = await playlistExists(src);
      if (!alive) return;

      // Not split: play the file itself.
      if (!split) {
        video.src = src;
        return;
      }

      const url = playlistOf(src);

      // MSE first, native second — not the other way round.
      //
      // `canPlayType('application/vnd.apple.mpegurl')` answers "maybe" in
      // Chrome, so the obvious feature test sent Chrome down the native path,
      // where it silently played nothing. hls.js knows whether it can actually
      // drive the media element; when it cannot (iOS Safari without MSE) the
      // browser really does read playlists on its own.
      const { default: HlsPlayer } = await import('hls.js');
      if (!alive) return;
      if (!HlsPlayer.isSupported()) {
        video.src = url;
        return;
      }

      hls = new HlsPlayer({
        // Enough to keep playing through a stall, not so much that a reader who
        // closes the dialog has downloaded half the film.
        maxBufferLength: 24,
        maxMaxBufferLength: 40,
        maxBufferSize: 40 * 1024 * 1024,
        enableWorker: true,
      });
      hls.on(HlsPlayer.Events.ERROR, (_event, data) => {
        if (!data.fatal) return;
        hls?.destroy();
        hls = null;
        // A playlist that will not load must not leave a dead player behind.
        video.src = src;
        video.load();
      });
      hls.loadSource(url);
      hls.attachMedia(video);
    })();

    return () => {
      alive = false;
      hls?.destroy();
    };
  }, [src, armed]);

  // `src` is set imperatively above — React must not fight the library for it.
  return <video ref={node} poster={poster} {...rest} />;
}
