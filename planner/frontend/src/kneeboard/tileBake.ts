/**
 * Tile tone — the monochrome map treatments, baked into the tile pixels.
 *
 * html2canvas, which draws the exported kneeboard page, ignores CSS `filter`:
 * a CSS-filtered map previews grey but EXPORTS in full colour. So the tile is
 * redrawn through a canvas and the card shows the result. Both tile providers
 * send `Access-Control-Allow-Origin: *`, so the canvas stays readable.
 *
 * Two tones:
 *   mono — the recon print: grey, a little brighter and harder than the photo.
 *   dim  — grey and dark, for a page where the drawing on top carries the
 *          information (the Threats page) and colour must mean only that.
 */

export type TileTone = 'mono' | 'dim';

interface Tone {
  /** Canvas filter, in CSS filter syntax. */
  css: string;
  /** The same treatment on one luminance value, for a canvas with no
   *  `filter` (old Safari). */
  px: (luma: number) => number;
}

const TONES: Record<TileTone, Tone> = {
  mono: {
    css: 'grayscale(1) contrast(1.18) brightness(1.06)',
    px: (g) => Math.max(0, (g - 128) * 1.18 + 128) * 1.06,
  },
  dim: {
    css: 'grayscale(1) brightness(0.68) contrast(1.15)',
    px: (g) => (g * 0.68 - 128) * 1.15 + 128,
  },
};

const cache = new Map<string, string>();
/** Bakes still running. The exporter waits for these (see `tilesSettled`). */
const pending = new Set<Promise<string>>();

const keyOf = (src: string, tone: TileTone) => `${tone}|${src}`;

/** A tile already baked in this tone, or undefined. */
export function tonedTile(src: string, tone: TileTone): string | undefined {
  return cache.get(keyOf(src, tone));
}

/** Bake a tile into a data URL. Falls back to the colour source on any
 *  failure (unreadable canvas, network error): a colour tile beats a hole. */
export function toneTile(src: string, tone: TileTone): Promise<string> {
  const key = keyOf(src, tone);
  const hit = cache.get(key);
  if (hit) return Promise.resolve(hit);
  const job = new Promise<string>((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const c = document.createElement('canvas');
        c.width = img.naturalWidth || 256;
        c.height = img.naturalHeight || 256;
        const ctx = c.getContext('2d')!;
        if (typeof ctx.filter === 'string') {
          ctx.filter = TONES[tone].css;
          ctx.drawImage(img, 0, 0);
        } else {
          ctx.drawImage(img, 0, 0);
          const d = ctx.getImageData(0, 0, c.width, c.height);
          const p = d.data;
          for (let i = 0; i < p.length; i += 4) {
            const g = 0.2126 * p[i] + 0.7152 * p[i + 1] + 0.0722 * p[i + 2];
            p[i] = p[i + 1] = p[i + 2] = Math.min(255, Math.max(0, TONES[tone].px(g)));
          }
          ctx.putImageData(d, 0, 0);
        }
        const url = c.toDataURL('image/png');
        cache.set(key, url);
        resolve(url);
      } catch {
        resolve(src);
      }
    };
    img.onerror = () => resolve(src);
    img.src = src;
  });
  pending.add(job);
  void job.then(() => { pending.delete(job); });
  return job;
}

/**
 * Resolves when no tile is still being baked, or after `timeoutMs`.
 *
 * A toned tile is not on the page until its bake finishes, so a page drawn
 * for export with a cold cache would be captured with holes in the map. The
 * exporter waits here first. The timeout keeps a dead tile server from
 * hanging an export: the page then goes out with whatever tiles arrived.
 */
export async function tilesSettled(timeoutMs = 8000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let waited = false;
  while (pending.size > 0 && Date.now() < deadline) {
    waited = true;
    await Promise.race([
      Promise.allSettled([...pending]),
      new Promise((r) => setTimeout(r, Math.max(0, deadline - Date.now()))),
    ]);
  }
  // One more beat for React to put the finished tiles on the page.
  if (waited) await new Promise((r) => setTimeout(r, 60));
}
