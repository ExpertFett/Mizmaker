/**
 * TileMap — renders CARTO dark map tiles behind kneeboard route overlays.
 *
 * Uses slippy-map math to compute which tiles cover the bounding box,
 * then renders them as <img> elements that html2canvas can capture.
 * Children (SVG route overlay) are positioned on top.
 *
 * The recon-print monochrome look is baked into the tile PIXELS (canvas
 * re-encode per tile, see tileBake.ts) rather than applied as a CSS filter:
 * html2canvas — the kneeboard export renderer — ignores CSS `filter`, so a
 * CSS-filtered card previews mono but EXPORTS in full color. Baked pixels
 * survive any renderer.
 */

import { useEffect, useState } from 'react';
import { toneTile, tonedTile, type TileTone } from './tileBake';

const TILE_SIZE = 256;

function MonoTile({ src, tone, left, top, width, height, opacity }: {
  src: string; tone: TileTone; left: number; top: number;
  width: number; height: number; opacity: number;
}) {
  const [url, setUrl] = useState<string | null>(tonedTile(src, tone) ?? null);
  useEffect(() => {
    let live = true;
    if (tonedTile(src, tone) == null) toneTile(src, tone).then((u) => { if (live) setUrl(u); });
    return () => { live = false; };
  }, [src, tone]);
  if (!url) return null;
  return (
    <img src={url} width={width} height={height}
         style={{ position: 'absolute', left, top, display: 'block',
                  imageRendering: 'auto', opacity }} alt="" />
  );
}

export type BaseLayer = 'dark' | 'satellite' | 'light';

/* Two basemaps. Both send `Access-Control-Allow-Origin: *`, so html2canvas can
   capture the card without tainting the canvas. Note the URL schemes differ:
   CARTO is {z}/{x}/{y}, ESRI is {z}/{row}/{col} i.e. {z}/{y}/{x}. Swapping them
   silently returns valid-but-wrong tiles rather than a 404. */
const LAYERS: Record<BaseLayer, {
  url: (z: number, x: number, y: number) => string;
  opacity: number;
  credit: string;
}> = {
  dark: {
    // Esri Dark Gray Canvas — no API key (CARTO now watermarks
    // unauthenticated tiles). Esri {z}/{y}/{x} order. v1.19.142.
    url: (z, x, y) => `https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/${z}/${y}/${x}`,
    opacity: 0.85,
    credit: 'Basemap (c) Esri',
  },
  satellite: {
    url: (z, x, y) =>
      `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`,
    // Held back slightly so route lines and threat rings stay readable on top.
    opacity: 0.9,
    credit: 'Imagery (c) Esri',
  },
  // Esri Light Gray Canvas: coastlines, borders and roads on near-white,
  // the base for the print look's paper maps. Esri {z}/{y}/{x} order.
  light: {
    url: (z, x, y) => `https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/${z}/${y}/${x}`,
    opacity: 1,
    credit: 'Basemap (c) Esri',
  },
};

/* ---- Slippy-map tile math ---- */

function lon2tile(lon: number, zoom: number): number {
  return ((lon + 180) / 360) * Math.pow(2, zoom);
}

function lat2tile(lat: number, zoom: number): number {
  const latRad = (lat * Math.PI) / 180;
  return (
    ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) *
    Math.pow(2, zoom)
  );
}

/** Find the highest zoom level where the bbox fits within the given pixel
 *  dimensions. `maxZoom` defaults to 16 — the detail cards push to 17, the
 *  practical ceiling of ESRI World Imagery coverage outside big cities. */
function fitZoom(
  minLat: number,
  maxLat: number,
  minLon: number,
  maxLon: number,
  width: number,
  height: number,
  maxZoom = 16,
): number {
  for (let z = maxZoom; z >= 2; z--) {
    const x0 = lon2tile(minLon, z);
    const x1 = lon2tile(maxLon, z);
    const y0 = lat2tile(maxLat, z); // Note: y increases downward
    const y1 = lat2tile(minLat, z);
    const pxW = (x1 - x0) * TILE_SIZE;
    const pxH = (y1 - y0) * TILE_SIZE;
    if (pxW <= width * 1.2 && pxH <= height * 1.2) return z;
  }
  return 2;
}

/**
 * How the bounds sit in the viewport: which tile zoom, how many pixels a
 * tile is drawn at, and where the viewport's top-left is in tile-pixel space.
 *
 * Default: tiles at their own 256 px, at the highest whole zoom level where
 * the bounds fit (within 20%). The scale moves in steps of two, so the
 * bounds may fill the viewport or sit in the middle half of it.
 *
 * `exact`: the bounds fill the viewport on their tighter axis. The tiles are
 * the next zoom level up, drawn smaller than 256 px to make up the
 * difference.
 */
function viewFor(
  minLat: number,
  maxLat: number,
  minLon: number,
  maxLon: number,
  width: number,
  height: number,
  maxZoom?: number,
  exact = false,
): { zoom: number; tilePx: number; originPxX: number; originPxY: number } {
  let zoom: number;
  let tilePx = TILE_SIZE;
  if (exact) {
    // Width of the whole world in pixels at the scale that fits the bounds.
    const spanX = Math.max(lon2tile(maxLon, 0) - lon2tile(minLon, 0), 1e-9);
    const spanY = Math.max(lat2tile(minLat, 0) - lat2tile(maxLat, 0), 1e-9);
    const worldPx = Math.min(width / spanX, height / spanY);
    zoom = Math.min(maxZoom ?? 16, Math.max(2, Math.ceil(Math.log2(worldPx / TILE_SIZE))));
    tilePx = worldPx / Math.pow(2, zoom);
  } else {
    zoom = fitZoom(minLat, maxLat, minLon, maxLon, width, height, maxZoom);
  }

  // Center of the bbox in tile-space
  const centerTileX = (lon2tile(minLon, zoom) + lon2tile(maxLon, zoom)) / 2;
  const centerTileY = (lat2tile(maxLat, zoom) + lat2tile(minLat, zoom)) / 2;

  // Pixel origin (top-left of the viewport in global tile-pixel space):
  // the center of the viewport maps to the center of the bbox.
  return {
    zoom,
    tilePx,
    originPxX: centerTileX * tilePx - width / 2,
    originPxY: centerTileY * tilePx - height / 2,
  };
}

export interface TileMapProps {
  /** Map viewport in pixels */
  width: number;
  height: number;
  /** Geographic bounds */
  minLat: number;
  maxLat: number;
  minLon: number;
  maxLon: number;
  /** SVG overlay rendered on top of tiles */
  children?: React.ReactNode;
  /** Basemap style. Real imagery is the default — it is what makes a target
   *  area recognisable from the air. */
  layer?: BaseLayer;
  /** Suppress the attribution strip (only when the caller draws its own). */
  hideCredit?: boolean;
  /** Recon-print monochrome, baked into the tile pixels so it survives the
   *  html2canvas export (CSS filters do not). `'dim'` is the darker grey for
   *  a page where the overlay carries the information. */
  mono?: boolean | 'dim';
  /** Tile-zoom ceiling — must match the value given to createProjection or
   *  overlays land off the imagery. Detail cards pass 17. */
  maxZoom?: number;
  /** Fill the viewport with the bounds instead of stopping at a whole zoom
   *  level. Must match the value given to createProjection. */
  exact?: boolean;
}

/**
 * Project a lat/lon to pixel coordinates within this TileMap.
 * Call with the same bounds you pass to <TileMap>.
 */
export function createProjection(
  minLat: number,
  maxLat: number,
  minLon: number,
  maxLon: number,
  width: number,
  height: number,
  maxZoom?: number,
  exact = false,
) {
  const { zoom, tilePx, originPxX, originPxY } =
    viewFor(minLat, maxLat, minLon, maxLon, width, height, maxZoom, exact);

  return {
    zoom,
    originPxX,
    originPxY,
    project(lat: number, lon: number): [number, number] {
      const px = lon2tile(lon, zoom) * tilePx - originPxX;
      const py = lat2tile(lat, zoom) * tilePx - originPxY;
      return [px, py];
    },
    /** Convert a distance in meters to pixels at the map center latitude */
    metersToPixels(meters: number): number {
      const midLat = (minLat + maxLat) / 2;
      const metersPerPixel =
        ((156543.03392 * Math.cos((midLat * Math.PI) / 180)) /
        Math.pow(2, zoom)) * (TILE_SIZE / tilePx);
      return meters / metersPerPixel;
    },
  };
}

export function TileMap({
  width,
  height,
  minLat,
  maxLat,
  minLon,
  maxLon,
  children,
  layer = 'satellite',
  hideCredit = false,
  mono = false,
  maxZoom,
  exact = false,
}: TileMapProps) {
  const base = LAYERS[layer] ?? LAYERS.satellite;
  const { zoom, tilePx, originPxX, originPxY } =
    viewFor(minLat, maxLat, minLon, maxLon, width, height, maxZoom, exact);
  const tone: TileTone | null = mono === 'dim' ? 'dim' : mono ? 'mono' : null;

  // Which tiles are visible
  const tileXMin = Math.floor(originPxX / tilePx);
  const tileXMax = Math.floor((originPxX + width) / tilePx);
  const tileYMin = Math.floor(originPxY / tilePx);
  const tileYMax = Math.floor((originPxY + height) / tilePx);

  const maxTile = Math.pow(2, zoom) - 1;

  const tiles: { x: number; y: number; left: number; top: number; w: number; h: number }[] = [];
  for (let tx = tileXMin; tx <= tileXMax; tx++) {
    for (let ty = tileYMin; ty <= tileYMax; ty++) {
      // Wrap x, clamp y
      const wrappedX = ((tx % (maxTile + 1)) + (maxTile + 1)) % (maxTile + 1);
      if (ty < 0 || ty > maxTile) continue;
      if (exact) {
        // Neighbours share whole-pixel edges. A scaled tile on a fractional
        // edge leaves a hairline of background between tiles in the export.
        const left = Math.round(tx * tilePx - originPxX);
        const top = Math.round(ty * tilePx - originPxY);
        tiles.push({
          x: wrappedX,
          y: ty,
          left,
          top,
          w: Math.round((tx + 1) * tilePx - originPxX) - left,
          h: Math.round((ty + 1) * tilePx - originPxY) - top,
        });
      } else {
        tiles.push({
          x: wrappedX,
          y: ty,
          left: tx * TILE_SIZE - originPxX,
          top: ty * TILE_SIZE - originPxY,
          w: TILE_SIZE,
          h: TILE_SIZE,
        });
      }
    }
  }

  return (
    <div
      style={{
        position: 'relative',
        width,
        height,
        overflow: 'hidden',
        borderRadius: 4,
        background: 'var(--kb-bg, #1a1a1a)',
      }}
    >
      {/* Map tiles */}
      {tiles.map((t) => (
        tone ? (
          <MonoTile
            key={`m-${zoom}-${t.x}-${t.y}`}
            src={base.url(zoom, t.x, t.y)}
            tone={tone}
            left={t.left} top={t.top} width={t.w} height={t.h}
            opacity={base.opacity}
          />
        ) : (
          <img
            key={`${zoom}-${t.x}-${t.y}`}
            src={base.url(zoom, t.x, t.y)}
            crossOrigin="anonymous"
            width={t.w}
            height={t.h}
            style={{
              position: 'absolute',
              left: t.left,
              top: t.top,
              display: 'block',
              imageRendering: 'auto',
              opacity: base.opacity,
            }}
            alt=""
          />
        )
      ))}
      {/* SVG overlay */}
      {children && (
        <div style={{ position: 'absolute', top: 0, left: 0, width, height }}>
          {children}
        </div>
      )}
      {/* Attribution — required by both providers' terms of use. */}
      {!hideCredit && (
        <div style={{
          position: 'absolute', right: 3, bottom: 2, fontSize: 9,
          color: 'rgba(255,255,255,0.55)', textShadow: '0 0 3px #000',
          pointerEvents: 'none',
        }}>
          {base.credit}
        </div>
      )}
    </div>
  );
}
