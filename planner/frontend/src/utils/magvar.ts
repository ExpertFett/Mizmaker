/**
 * Magnetic variation, the way DCS computes it (v1.19.177).
 *
 * DCS has no per-map figure: it evaluates the IGRF-12 geomagnetic model for
 * the mission's month and year at the point asked for. The backend sends that
 * model's coefficients for the mission date (services/magvar.py, `magModel`
 * in the upload response); this file evaluates them, so a route gets the
 * variation at each leg rather than one number for the whole map.
 *
 *   declination(model, lat, lon)        degrees, east positive
 *   toMagnetic(trueDeg, model, lat, lon)  the course a compass shows
 *
 * East variation is subtracted from a true course ("east is least").
 */

export interface MagModel {
  /** Decimal year the coefficients are for. */
  year: number;
  nmax: number;
  /** Gauss coefficients in nT, flattened in (n, m) order: n = 1..nmax, m = 0..n. */
  g: number[];
  h: number[];
  /** The mission date is outside 1900..2020, the span IGRF-12 covers. */
  extrapolated?: boolean;
}

const RAD = Math.PI / 180;
const A = 6378.137;            // WGS84 equatorial radius, km
const B = 6356.7523142;        // WGS84 polar radius, km
const RE = 6371.2;             // geomagnetic reference radius, km

/** Index of (n, m) in the flattened lists. */
const at = (n: number, m: number) => (n * (n + 1)) / 2 - 1 + m;

/**
 * Magnetic declination in degrees (east positive) at a geodetic position.
 * Spherical-harmonic synthesis with Schmidt semi-normalised functions, then
 * the rotation from geocentric to geodetic axes.
 */
export function declination(model: MagModel, latDeg: number, lonDeg: number, altKm = 0): number {
  const nmax = model.nmax;
  const phi = Math.max(-89.999, Math.min(89.999, latDeg)) * RAD;
  const lam = lonDeg * RAD;

  // Geodetic → geocentric
  const e2 = 1 - (B * B) / (A * A);
  const sinPhi = Math.sin(phi);
  const N = A / Math.sqrt(1 - e2 * sinPhi * sinPhi);
  const p = (N + altKm) * Math.cos(phi);
  const z = (N * (1 - e2) + altKm) * sinPhi;
  const r = Math.hypot(p, z);
  const phiC = Math.atan2(z, p);
  const ct = Math.sin(phiC);              // cos(colatitude)
  const st = Math.cos(phiC);              // sin(colatitude)

  // Schmidt semi-normalised P[n][m](cos θ) and dP/dθ
  const P: number[][] = [[1]];
  const dP: number[][] = [[0]];
  for (let n = 1; n <= nmax; n++) {
    P[n] = new Array<number>(n + 1).fill(0);
    dP[n] = new Array<number>(n + 1).fill(0);
    const k = n === 1 ? 1 : Math.sqrt(1 - 1 / (2 * n));
    P[n][n] = k * st * P[n - 1][n - 1];
    dP[n][n] = k * (st * dP[n - 1][n - 1] + ct * P[n - 1][n - 1]);
    for (let m = 0; m < n; m++) {
      const pm1 = P[n - 1][m] ?? 0;
      const dpm1 = dP[n - 1][m] ?? 0;
      const pm2 = n >= 2 ? (P[n - 2][m] ?? 0) : 0;
      const dpm2 = n >= 2 ? (dP[n - 2][m] ?? 0) : 0;
      const root = Math.sqrt(n * n - m * m);
      const c = Math.sqrt((n - 1) * (n - 1) - m * m);
      P[n][m] = ((2 * n - 1) * ct * pm1 - c * pm2) / root;
      dP[n][m] = ((2 * n - 1) * (ct * dpm1 - st * pm1) - c * dpm2) / root;
    }
  }

  // Field in geocentric axes: north, east, down
  let north = 0, east = 0, down = 0;
  const ratio = RE / r;
  let power = ratio * ratio;               // (RE/r)^(n+2), starting at n = 0
  for (let n = 1; n <= nmax; n++) {
    power *= ratio;
    for (let m = 0; m <= n; m++) {
      const g = model.g[at(n, m)] ?? 0;
      const h = model.h[at(n, m)] ?? 0;
      const cos = Math.cos(m * lam), sin = Math.sin(m * lam);
      const gh = g * cos + h * sin;
      north += power * gh * dP[n][m];
      east += power * m * (g * sin - h * cos) * P[n][m];
      down -= power * (n + 1) * gh * P[n][m];
    }
  }
  east /= st;

  // Geocentric → geodetic: only the north component matters for declination.
  const psi = phiC - phi;
  const northGeodetic = north * Math.cos(psi) - down * Math.sin(psi);
  return Math.atan2(east, northGeodetic) / RAD;
}

/** A true course or bearing as a compass shows it at that place: 0..359.99. */
export function toMagnetic(trueDeg: number, model: MagModel | null | undefined, latDeg: number, lonDeg: number): number {
  if (!model) return ((trueDeg % 360) + 360) % 360;
  return (((trueDeg - declination(model, latDeg, lonDeg)) % 360) + 360) % 360;
}

/** "5.3°E", "11.8°W", "0.0°": how a chart prints variation. */
export function variationText(deg: number): string {
  const v = Math.round(Math.abs(deg) * 10) / 10;
  return v === 0 ? '0.0°' : `${v.toFixed(1)}°${deg > 0 ? 'E' : 'W'}`;
}
