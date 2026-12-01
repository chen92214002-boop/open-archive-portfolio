import { thumbOf } from './media';

/**
 * A still drawn at grid size, from the small copy when one exists.
 *
 * `content.ts` keeps the full-resolution file as the address of record, and
 * the portfolio grid pointed straight at it: a 12.7 MB, 2500×23692 scan was
 * being downloaded to paint a 160-pixel card. The derived `-thumb` file is the
 * same picture at 480px, about a hundredth of the bytes.
 *
 * The fallback matters: a file uploaded before thumbnails existed has no
 * sibling, and a 404 must quietly become the original rather than a broken box.
 */
export default function Thumb({ src, ...rest }: React.ImgHTMLAttributes<HTMLImageElement> & { src: string }) {
  return (
    <img
      src={thumbOf(src)}
      loading="lazy"
      decoding="async"
      {...rest}
      onError={(event) => {
        const img = event.currentTarget;
        if (img.src !== src) img.src = src;
      }}
    />
  );
}
