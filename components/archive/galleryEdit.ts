// The editor panel is mounted into its own React root, so it cannot reach the
// portfolio tree through context. This tiny module-level store carries the
// edit flag (and the gallery's edit actions) across both roots. It stays inert
// in production: nothing ever flips it on outside `vite serve`.

export type GalleryEditActions = {
  /** Insert a new image or video right after this work. */
  onAdd?: (afterId: string) => void;
  /** Shift this work by `delta` slots (-1 earlier, +1 later). */
  onMove?: (id: string, delta: number) => void;
  /** Drag & drop: drop this work on an absolute page index (0-based). */
  onReorder?: (id: string, targetIndex: number) => void;
  /** Delete this work. */
  onRemove?: (id: string) => void;
};

/** Live state of an in-flight drag, mirrored so every slide can react to it. */
export type GalleryDragState = {
  id: string;
  from: number;
  to: number;
  x: number;
  y: number;
};

let enabled = false;
let actions: GalleryEditActions = {}; const listeners = new Set<() => void>();

const notify = () => {
  for (const listener of listeners) listener();
};

export function subscribeGalleryEdit(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export const getGalleryEdit = (): boolean => enabled;
export const getGalleryEditServer = (): boolean => false;
export const galleryEditActions = (): GalleryEditActions => actions;

export function setGalleryEdit(next: boolean, nextActions?: GalleryEditActions): void {
  if (nextActions) actions = nextActions;
  if (enabled === next) {
    notify();
    return;
  }
  enabled = next;
  notify();
}
