/**
 * GPS Art Route Engine, F1 Circuit Profiles & In-Game Corner Curvature Mapper.
 *
 * Organizes routes into 3 categories:
 * 1. Real World Routes (Ura-shima Loop)
 * 2. GPS Line Art (Single-Line Bike + 12 built-in line drawings + Custom Upload)
 * 3. F1 Tracks (Monaco w/ Fairmont Hairpin, Spa, Suzuka, Silverstone, Monza)
 *
 * Maps normalized 2D polylines onto a conformal 1:1 GPS trajectory centered at Ura-shima,
 * Japan so Strava plots reproduce the drawing or F1 circuit 1:1 without distortion.
 *
 * Simultaneously computes a sharp, bounded in-game 3D corner curvature profile capable of
 * tight Monaco Fairmont-Hairpin-style bends (up to ~11.4 m radius with 30° banking) so
 * extreme tight turns in GPS Line Art and F1 Tracks feel thrilling and authentic in 3D.
 */

import { BIKE_LINE_ART_POINTS } from './bikeLineArtPath';
import { F1_TRACK_ROUTES, F1TrackId } from './f1TracksCatalog';
import { BUILT_IN_LINE_ART_ROUTES, BuiltInLineArtId } from './gpsLineArtCatalog';
import type { NormalizedPoint } from './lineArtTracer';
import { REAL_WORLD_CLIMB_ROUTES, RealWorldClimbId } from './realWorldClimbs';
import {
  sampleUrashimaGps,
  URASHIMA_CENTER_LAT,
  URASHIMA_CENTER_LON,
  VirtualGpsPoint,
} from './virtualGps';

export type GpsRouteCategory = 'real-world' | 'gps-line-art' | 'f1-tracks';

export type GpsRoutePresetId =
  | 'urashima-loop'
  | RealWorldClimbId
  | 'custom-gpx'
  | BuiltInLineArtId
  | 'custom-drawing'
  | F1TrackId;

export interface GpsRouteCategoryMeta {
  id: GpsRouteCategory;
  name: string;
  subtitle: string;
}

export const GPS_ROUTE_CATEGORIES: readonly GpsRouteCategoryMeta[] = [
  {
    id: 'real-world',
    name: 'Real World Routes',
    subtitle: 'Coastal circuits & imported .GPX / .TCX tracks',
  },
  {
    id: 'gps-line-art',
    name: 'GPS Line Art',
    subtitle: '1:1 single-line drawings & custom uploads',
  },
  {
    id: 'f1-tracks',
    name: 'F1 Tracks',
    subtitle: 'Iconic Grand Prix circuits with 30° banked hairpins',
  },
];

export interface GpsRoutePresetMeta {
  id: GpsRoutePresetId;
  category: GpsRouteCategory;
  name: string;
  subtitle: string;
  /** Optional authentic lap distance in km (used for F1 circuits & Real World routes) */
  defaultLapKm?: number;
}

export const GPS_ROUTE_PRESETS: readonly GpsRoutePresetMeta[] = [
  {
    id: 'urashima-loop',
    category: 'real-world',
    name: 'Ura-shima Loop',
    subtitle: 'Classic smooth island coastal circuit (~4.4 km laps)',
    defaultLapKm: 4.4,
  },
  ...REAL_WORLD_CLIMB_ROUTES.map(
    (climb): GpsRoutePresetMeta => ({
      id: climb.id,
      category: 'real-world',
      name: climb.name,
      subtitle: climb.subtitle,
      defaultLapKm: climb.distanceKm,
    })
  ),
  {
    id: 'custom-gpx',
    category: 'real-world',
    name: 'Imported GPX / TCX Route',
    subtitle: 'Import any .gpx or .tcx file to ride its real distance, corners & climbs',
  },
  ...BUILT_IN_LINE_ART_ROUTES.map(
    (art): GpsRoutePresetMeta => ({
      id: art.id,
      category: 'gps-line-art',
      name: art.name,
      subtitle: art.subtitle,
    })
  ),
  {
    id: 'custom-drawing',
    category: 'gps-line-art',
    name: 'Custom Line Drawing',
    subtitle: 'Upload any black-on-white line drawing to ride & plot 1:1 on Strava',
  },
  ...F1_TRACK_ROUTES.map(
    (track): GpsRoutePresetMeta => ({
      id: track.id,
      category: 'f1-tracks',
      name: track.name,
      subtitle: track.subtitle,
      defaultLapKm: track.lapDistanceKm,
    })
  ),
];

const PRESET_ID_SET = new Set<string>(GPS_ROUTE_PRESETS.map((p) => p.id));

export function isValidGpsRoutePresetId(value: unknown): value is GpsRoutePresetId {
  return typeof value === 'string' && PRESET_ID_SET.has(value);
}

export function getGpsRouteCategory(id: GpsRoutePresetId): GpsRouteCategory {
  const found = GPS_ROUTE_PRESETS.find((p) => p.id === id);
  return found ? found.category : 'gps-line-art';
}

export function getGpsRoutePresetsByCategory(
  category: GpsRouteCategory
): readonly GpsRoutePresetMeta[] {
  return GPS_ROUTE_PRESETS.filter((p) => p.category === category);
}

export function getGpsRoutePreviewPoints(
  presetId: GpsRoutePresetId,
  customPoints?: readonly NormalizedPoint[],
  customGpxPoints?: readonly NormalizedPoint[]
): readonly NormalizedPoint[] | null {
  if (presetId === 'urashima-loop') return null;
  if (presetId === 'custom-drawing') {
    return customPoints && customPoints.length >= 2 ? customPoints : null;
  }
  if (presetId === 'custom-gpx') {
    return customGpxPoints && customGpxPoints.length >= 2 ? customGpxPoints : null;
  }
  const realClimb = REAL_WORLD_CLIMB_ROUTES.find((c) => c.id === presetId);
  if (realClimb) return realClimb.points;
  const lineArt = BUILT_IN_LINE_ART_ROUTES.find((r) => r.id === presetId);
  if (lineArt) return lineArt.points;
  const f1 = F1_TRACK_ROUTES.find((t) => t.id === presetId);
  if (f1) return f1.points;
  return null;
}

const METERS_PER_DEG_LAT = 111320;
const METERS_PER_DEG_LON =
  METERS_PER_DEG_LAT * Math.cos((URASHIMA_CENTER_LAT * Math.PI) / 180);

/**
 * Maximum playable in-game 3D road curvature (rad/m).
 * 0.088 rad/m ≈ 11.4 m minimum corner radius (Monaco Fairmont Hairpin tightness) so
 * extreme 180° turns in GPS Line Art and F1 circuits carve dramatically with 30° banking
 * while staying smooth and non-folding in 3D.
 */
export const MAX_IN_GAME_CURVATURE = 0.088;

const CURVATURE_LUT_SAMPLES = 1280;

export interface RouteSummit {
  /** Arc distance along the forward route pass (meters) where the summit arch stands */
  distanceM: number;
  /** Absolute summit altitude in meters */
  elevationM: number;
  /** Vertical prominence / climb gain leading up to this summit (meters) */
  climbGainM: number;
  /** Banner text rendered on the 3D Summit Arch */
  label: string;
}

export interface CompiledGpsRoute {
  id: GpsRoutePresetId;
  name: string;
  closedLoop: boolean;
  /** Target physical arc length of one full pass of the drawing or circuit lap (meters) */
  totalLengthM: number;
  /** Normalized East/North points scaled to physical meters centered around (0, 0) */
  eastM: Float64Array;
  northM: Float64Array;
  /** Cumulative arc length in meters at each polyline vertex */
  cumDistM: Float64Array;
  /** Normalized original points (for clean UI mini-map rendering) */
  previewPoints: readonly NormalizedPoint[];
  /** Exit unit tangent vector (East, North) for graceful continuation past totalLengthM */
  exitDirX: number;
  exitDirY: number;
  /** Uniformly sampled signed in-game 3D curvature (+ = Right turn, - = Left turn) */
  curvatureLut: Float32Array;
  /** Uniformly sampled raw signed curvature (unclamped, rad/m) */
  rawCurvatureLut: Float32Array;
  /** Optional real-world GPS centroid (used by imported .gpx/.tcx routes instead of Ura-shima) */
  originLat?: number;
  originLon?: number;
  /** True when route carries an authentic GPX/TCX or real-world climb elevation profile */
  hasElevation: boolean;
  /** Total positive elevation gain across one forward pass (meters) */
  elevationGainM: number;
  /** Uniformly sampled relative elevation meters along [0..totalLengthM] (0 at route start) */
  elevationLut?: Float32Array;
  /** Uniformly sampled smoothed road grade (rise/run, clamped to [-0.18, +0.20]) */
  gradeLut?: Float32Array;
  /** Prominent climb summits along the route where 3D Summit Arches are placed */
  summits: readonly RouteSummit[];
}

export const MAX_ROUTE_UPHILL_GRADE = 0.2;
export const MAX_ROUTE_DOWNHILL_GRADE = -0.18;

/**
 * Detect prominent climb summits along an elevation LUT so dramatic 3D Summit Arches
 * appear at real mountain tops and major GPX hill crests.
 */
export function detectRouteSummits(
  elevationLut: Float32Array,
  totalLengthM: number,
  closedLoop: boolean,
  baseElevationM = 0,
  primarySummitLabel?: string
): RouteSummit[] {
  const n = elevationLut.length;
  if (n < 8 || totalLengthM < 200) return [];

  let minEle = Infinity;
  let maxEle = -Infinity;
  let maxIdx = 0;
  for (let i = 0; i < n; i++) {
    const e = elevationLut[i];
    if (e < minEle) minEle = e;
    if (e > maxEle) {
      maxEle = e;
      maxIdx = i;
    }
  }
  const totalRelief = maxEle - minEle;
  if (totalRelief < 15) return [];

  const ds = totalLengthM / Math.max(1, n - 1);
  // Look-around window (~220m each side, capped to 8% of route) to suppress tiny GPS bumps
  const windowSamples = Math.max(
    4,
    Math.min(Math.floor(n * 0.08), Math.round(220 / Math.max(1, ds)))
  );
  const minSeparationM = Math.max(450, totalLengthM * 0.14);
  const minProminenceM = Math.max(18, Math.min(45, totalRelief * 0.22));

  const candidates: Array<{ idx: number; distM: number; relEle: number; prominence: number }> = [];

  for (let i = 2; i < n - 1; i++) {
    const val = elevationLut[i];
    let isLocalMax = true;
    let leftLow = val;
    let rightLow = val;

    for (let k = 1; k <= windowSamples; k++) {
      const li = closedLoop ? (i - k + n) % n : Math.max(0, i - k);
      const ri = closedLoop ? (i + k) % n : Math.min(n - 1, i + k);
      if (elevationLut[li] > val || elevationLut[ri] > val) {
        isLocalMax = false;
        break;
      }
      if (elevationLut[li] < leftLow) leftLow = elevationLut[li];
      if (elevationLut[ri] < rightLow) rightLow = elevationLut[ri];
    }

    if (!isLocalMax) continue;
    // Measure climb gain approaching from the preceding valley (up to 4× window back)
    const approachSamples = Math.min(n - 1, windowSamples * 5);
    let approachMin = leftLow;
    for (let k = 1; k <= approachSamples; k++) {
      const li = closedLoop ? (i - k + n) % n : Math.max(0, i - k);
      if (elevationLut[li] < approachMin) approachMin = elevationLut[li];
    }
    const prominence = val - approachMin;
    if (prominence >= minProminenceM) {
      candidates.push({
        idx: i,
        distM: (i / (n - 1)) * totalLengthM,
        relEle: val,
        prominence,
      });
    }
  }

  // Always include the route's highest summit if the route climbs to its endpoint (e.g. Alpe d'Huez, Box Hill)
  const endSummitDistM = Math.min(totalLengthM - 35, (maxIdx / (n - 1)) * totalLengthM);
  const hasPeakNearMax = candidates.some((c) => Math.abs(c.distM - endSummitDistM) < minSeparationM);
  if (!hasPeakNearMax && maxIdx >= Math.floor(n * 0.15) && maxEle - minEle >= 15) {
    candidates.push({
      idx: maxIdx,
      distM: Math.max(80, endSummitDistM),
      relEle: maxEle,
      prominence: maxEle - minEle,
    });
  }

  // Sort by prominence descending, greedily keep well-separated summits (up to 6 arches per route)
  candidates.sort((a, b) => b.prominence - a.prominence);
  const chosen: typeof candidates = [];
  for (const cand of candidates) {
    if (chosen.length >= 6) break;
    const tooClose = chosen.some((c) => Math.abs(c.distM - cand.distM) < minSeparationM);
    if (!tooClose) {
      chosen.push(cand);
    }
  }

  chosen.sort((a, b) => a.distM - b.distM);

  const highestIdx = chosen.reduce(
    (best, cur, i, arr) => (cur.relEle > arr[best].relEle ? i : best),
    0
  );

  return chosen.map((c, idx) => ({
    distanceM: Math.round(c.distM),
    elevationM: Math.round(baseElevationM + c.relEle),
    climbGainM: Math.round(c.prominence),
    label:
      idx === highestIdx && primarySummitLabel
        ? primarySummitLabel
        : chosen.length === 1
          ? primarySummitLabel || 'KOM SUMMIT'
          : idx === highestIdx
            ? 'HIGHEST SUMMIT'
            : `SUMMIT ${idx + 1}`,
  }));
}

function wrapAngleDelta(delta: number): number {
  let d = delta;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

/**
 * Compile a normalized 2D polyline (East = +X, North = +Y) into an arc-length-parameterized
 * 1:1 conformal GPS route + precomputed tight in-game 3D corner curvature LUT
 * + optional real elevation/grade LUTs and detected climb summits.
 */
export function compileGpsRoute(
  id: GpsRoutePresetId,
  name: string,
  normalizedPoints: readonly NormalizedPoint[],
  targetLengthM: number,
  closedLoop = false,
  origin?: { lat: number; lon: number },
  elevationOptions?: {
    elevationsM?: readonly number[] | null;
    summitLabel?: string;
  }
): CompiledGpsRoute {
  const safePts =
    normalizedPoints.length >= 2
      ? normalizedPoints
      : [
          { x: 0, y: 0 },
          { x: 1, y: 0 },
        ];
  const n = safePts.length;
  const safeTargetM = Math.max(500, targetLengthM);

  // Measure normalized arc length & bounding box center
  const normCum = new Float64Array(n);
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  for (let i = 0; i < n; i++) {
    const p = safePts[i];
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
    if (i > 0) {
      normCum[i] =
        normCum[i - 1] + Math.hypot(p.x - safePts[i - 1].x, p.y - safePts[i - 1].y);
    }
  }

  const totalNormLen = Math.max(1e-6, normCum[n - 1]);
  const metersPerUnit = safeTargetM / totalNormLen;
  const centerX = (minX + maxX) * 0.5;
  const centerY = (minY + maxY) * 0.5;

  const eastM = new Float64Array(n);
  const northM = new Float64Array(n);
  const cumDistM = new Float64Array(n);

  for (let i = 0; i < n; i++) {
    eastM[i] = (safePts[i].x - centerX) * metersPerUnit;
    northM[i] = (safePts[i].y - centerY) * metersPerUnit;
    cumDistM[i] = normCum[i] * metersPerUnit;
  }

  // Compute exit tangent from final ~3% of path for clean baseline extension if rider exceeds length
  let exitDirX = 1;
  let exitDirY = 0;
  for (let i = n - 2; i >= 0; i--) {
    const dx = eastM[n - 1] - eastM[i];
    const dy = northM[n - 1] - northM[i];
    const len = Math.hypot(dx, dy);
    if (len >= Math.min(40, safeTargetM * 0.02)) {
      exitDirX = dx / len;
      exitDirY = dy / len;
      break;
    }
  }

  // Helper to sample C1-smooth physical (eastM, northM) via Catmull-Rom spline over polyline
  // vertices so curvature flows continuously across segments instead of pulsing to zero on chords
  // and spiking at discrete vertices.
  const uniqueCount =
    closedLoop &&
    n > 2 &&
    Math.hypot(eastM[n - 1] - eastM[0], northM[n - 1] - northM[0]) < 1e-3
      ? n - 1
      : n;
  const wrapVertexIdx = (idx: number): number => {
    if (closedLoop) {
      return ((idx % uniqueCount) + uniqueCount) % uniqueCount;
    }
    return Math.max(0, Math.min(n - 1, idx));
  };

  const sampleSmoothXY = (distM: number): [number, number] => {
    const d = closedLoop
      ? ((distM % safeTargetM) + safeTargetM) % safeTargetM
      : Math.max(0, Math.min(safeTargetM, distM));
    let lo = 0;
    let hi = n - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (cumDistM[mid] <= d) lo = mid;
      else hi = mid;
    }
    const segLen = cumDistM[hi] - cumDistM[lo];
    const u = segLen > 1e-9 ? (d - cumDistM[lo]) / segLen : 0;

    const i0 = wrapVertexIdx(lo - 1);
    const i1 = wrapVertexIdx(lo);
    const i2 = wrapVertexIdx(hi);
    const i3 = wrapVertexIdx(hi + 1);

    // Unit-bisector arc-length Hermite tangents: G1-smooth across vertices and 100% immune
    // to extreme chord-length ratios (e.g. a 2000m straight entering a tight 40m hairpin apex).
    const dxCurr = eastM[i2] - eastM[i1];
    const dyCurr = northM[i2] - northM[i1];
    const lenCurr = Math.hypot(dxCurr, dyCurr);
    if (lenCurr < 1e-6) {
      return [eastM[i1], northM[i1]];
    }
    const txCurr = dxCurr / lenCurr;
    const tyCurr = dyCurr / lenCurr;

    const dxPrev = eastM[i1] - eastM[i0];
    const dyPrev = northM[i1] - northM[i0];
    const lenPrev = Math.hypot(dxPrev, dyPrev);
    let v1x = txCurr;
    let v1y = tyCurr;
    if (lenPrev > 1e-6) {
      const bx = dxPrev / lenPrev + txCurr;
      const by = dyPrev / lenPrev + tyCurr;
      const bLen = Math.hypot(bx, by);
      if (bLen > 1e-4) {
        v1x = bx / bLen;
        v1y = by / bLen;
      }
    }

    const dxNext = eastM[i3] - eastM[i2];
    const dyNext = northM[i3] - northM[i2];
    const lenNext = Math.hypot(dxNext, dyNext);
    let v2x = txCurr;
    let v2y = tyCurr;
    if (lenNext > 1e-6) {
      const bx = txCurr + dxNext / lenNext;
      const by = tyCurr + dyNext / lenNext;
      const bLen = Math.hypot(bx, by);
      if (bLen > 1e-4) {
        v2x = bx / bLen;
        v2y = by / bLen;
      }
    }

    const u2 = u * u;
    const u3 = u2 * u;
    const m1x = v1x * lenCurr;
    const m1y = v1y * lenCurr;
    const m2x = v2x * lenCurr;
    const m2y = v2y * lenCurr;

    const h00 = 2 * u3 - 3 * u2 + 1;
    const h10 = u3 - 2 * u2 + u;
    const h01 = -2 * u3 + 3 * u2;
    const h11 = u3 - u2;

    return [
      h00 * eastM[i1] + h10 * m1x + h01 * eastM[i2] + h11 * m2x,
      h00 * northM[i1] + h10 * m1y + h01 * northM[i2] + h11 * m2y,
    ];
  };

  // Precompute signed curvature LUT along arc length with a tight-yet-smooth window so
  // Fairmont-Hairpin apexes stay razor-sharp while polyline chord faceting is completely eliminated.
  // Sign convention: + = RIGHT turn (road bends +X), - = LEFT turn (road bends -X)
  const rawCurvatureLut = new Float32Array(CURVATURE_LUT_SAMPLES);
  const curvatureLut = new Float32Array(CURVATURE_LUT_SAMPLES);
  const avgChordM = safeTargetM / Math.max(1, uniqueCount);
  const windowM = Math.max(8.0, Math.min(16, safeTargetM * 0.0022));

  for (let i = 0; i < CURVATURE_LUT_SAMPLES; i++) {
    const s = (i / (CURVATURE_LUT_SAMPLES - 1)) * safeTargetM;
    const sBack = closedLoop ? s - windowM : Math.max(0, s - windowM);
    const sMid = s;
    const sFwd = closedLoop ? s + windowM : Math.min(safeTargetM, s + windowM);

    const [x0, y0] = sampleSmoothXY(sBack);
    const [x1, y1] = sampleSmoothXY(sMid);
    const [x2, y2] = sampleSmoothXY(sFwd);

    const dx1 = x1 - x0;
    const dy1 = y1 - y0;
    const dx2 = x2 - x1;
    const dy2 = y2 - y1;
    const l1 = Math.hypot(dx1, dy1);
    const l2 = Math.hypot(dx2, dy2);

    if (l1 > 0.35 && l2 > 0.35) {
      const th1 = Math.atan2(dy1, dx1);
      const th2 = Math.atan2(dy2, dx2);
      // In East/North coords, positive dTheta = LEFT turn; negate so +curvature = RIGHT turn (+X in 3D)
      const dTheta = wrapAngleDelta(th2 - th1);
      const span = 0.5 * (l1 + l2);
      const rawK = -dTheta / Math.max(0.75, span);
      rawCurvatureLut[i] = rawK;
    }
  }

  // Meter-consistent Gaussian smoothing (iterated [0.25, 0.5, 0.25] binomial passes) scaled to
  // physical LUT spacing & chord length so high-frequency vertex ripples vanish completely
  // while real tight hairpins (e.g. Monaco Fairmont Hairpin) retain full peak curvature & 30° banking.
  const dsLut = safeTargetM / Math.max(1, CURVATURE_LUT_SAMPLES - 1);
  const targetSigmaM = Math.max(10.5, Math.min(18, avgChordM * 0.35));
  const smoothPasses = Math.max(6, Math.min(48, Math.round(2 * Math.pow(targetSigmaM / Math.max(0.5, dsLut), 2))));

  const smoothA = new Float32Array(rawCurvatureLut);
  const smoothB = new Float32Array(CURVATURE_LUT_SAMPLES);
  let src = smoothA;
  let dst = smoothB;
  for (let pass = 0; pass < smoothPasses; pass++) {
    for (let i = 0; i < CURVATURE_LUT_SAMPLES; i++) {
      const prevIdx = closedLoop
        ? (i - 1 + CURVATURE_LUT_SAMPLES) % CURVATURE_LUT_SAMPLES
        : Math.max(0, i - 1);
      const nextIdx = closedLoop
        ? (i + 1) % CURVATURE_LUT_SAMPLES
        : Math.min(CURVATURE_LUT_SAMPLES - 1, i + 1);
      dst[i] = src[prevIdx] * 0.25 + src[i] * 0.5 + src[nextIdx] * 0.25;
    }
    const tmp = src;
    src = dst;
    dst = tmp;
  }

  for (let i = 0; i < CURVATURE_LUT_SAMPLES; i++) {
    const amplified = src[i] * 2.05;
    curvatureLut[i] =
      MAX_IN_GAME_CURVATURE * Math.tanh(amplified / MAX_IN_GAME_CURVATURE);
  }

  // Optional real elevation & grade LUT compilation (for real-world climbs & imported GPX/TCX)
  let hasElevation = false;
  let elevationGainM = 0;
  let elevationLut: Float32Array | undefined;
  let gradeLut: Float32Array | undefined;
  let summits: RouteSummit[] = [];

  const rawEles = elevationOptions?.elevationsM;
  if (rawEles && rawEles.length === n && n >= 2) {
    const baseEle = Number.isFinite(rawEles[0]) ? rawEles[0] : 0;
    const rawRelLut = new Float32Array(CURVATURE_LUT_SAMPLES);

    // Sample vertex elevations uniformly along arc length
    let vIdx = 0;
    let minRel = Infinity;
    let maxRel = -Infinity;
    for (let i = 0; i < CURVATURE_LUT_SAMPLES; i++) {
      const s = (i / (CURVATURE_LUT_SAMPLES - 1)) * safeTargetM;
      while (vIdx < n - 2 && cumDistM[vIdx + 1] < s) {
        vIdx++;
      }
      const d0 = cumDistM[vIdx];
      const d1 = cumDistM[Math.min(n - 1, vIdx + 1)];
      const t = d1 > d0 + 1e-9 ? Math.max(0, Math.min(1, (s - d0) / (d1 - d0))) : 0;
      const e0 = Number.isFinite(rawEles[vIdx]) ? rawEles[vIdx] : baseEle;
      const e1 = Number.isFinite(rawEles[Math.min(n - 1, vIdx + 1)])
        ? rawEles[Math.min(n - 1, vIdx + 1)]
        : e0;
      const rel = e0 + (e1 - e0) * t - baseEle;
      rawRelLut[i] = rel;
      if (rel < minRel) minRel = rel;
      if (rel > maxRel) maxRel = rel;
    }

    if (maxRel - minRel > 2) {
      // Smooth elevation profile slightly (~18m Gaussian kernel) to remove GPS altitude stair-stepping
      const eleSmoothA = new Float32Array(rawRelLut);
      const eleSmoothB = new Float32Array(CURVATURE_LUT_SAMPLES);
      const elePasses = Math.max(4, Math.min(28, Math.round(2 * Math.pow(16 / Math.max(0.5, dsLut), 2))));
      let eSrc = eleSmoothA;
      let eDst = eleSmoothB;
      for (let pass = 0; pass < elePasses; pass++) {
        for (let i = 0; i < CURVATURE_LUT_SAMPLES; i++) {
          const prevIdx = closedLoop
            ? (i - 1 + CURVATURE_LUT_SAMPLES) % CURVATURE_LUT_SAMPLES
            : Math.max(0, i - 1);
          const nextIdx = closedLoop
            ? (i + 1) % CURVATURE_LUT_SAMPLES
            : Math.min(CURVATURE_LUT_SAMPLES - 1, i + 1);
          eDst[i] = eSrc[prevIdx] * 0.25 + eSrc[i] * 0.5 + eSrc[nextIdx] * 0.25;
        }
        const tmp = eSrc;
        eSrc = eDst;
        eDst = tmp;
      }

      // Re-zero relative start elevation after smoothing
      const startOffset = eSrc[0];
      for (let i = 0; i < CURVATURE_LUT_SAMPLES; i++) {
        eSrc[i] -= startOffset;
      }

      // Compute central-difference grade LUT clamped to realistic rideable range
      const gLut = new Float32Array(CURVATURE_LUT_SAMPLES);
      let gainAccum = 0;
      for (let i = 0; i < CURVATURE_LUT_SAMPLES; i++) {
        const prevIdx = closedLoop
          ? (i - 1 + CURVATURE_LUT_SAMPLES) % CURVATURE_LUT_SAMPLES
          : Math.max(0, i - 1);
        const nextIdx = closedLoop
          ? (i + 1) % CURVATURE_LUT_SAMPLES
          : Math.min(CURVATURE_LUT_SAMPLES - 1, i + 1);
        const spanM = (i === 0 || i === CURVATURE_LUT_SAMPLES - 1) && !closedLoop ? dsLut : dsLut * 2;
        const rawGrade = (eSrc[nextIdx] - eSrc[prevIdx]) / Math.max(0.5, spanM);
        gLut[i] = Math.max(MAX_ROUTE_DOWNHILL_GRADE, Math.min(MAX_ROUTE_UPHILL_GRADE, rawGrade));
        if (i > 0) {
          const de = eSrc[i] - eSrc[i - 1];
          if (de > 0) gainAccum += de;
        }
      }

      hasElevation = true;
      elevationLut = eSrc;
      gradeLut = gLut;
      elevationGainM = Math.round(gainAccum);
      summits = detectRouteSummits(
        eSrc,
        safeTargetM,
        closedLoop,
        baseEle + startOffset,
        elevationOptions?.summitLabel
      );
    }
  }

  return {
    id,
    name,
    closedLoop,
    totalLengthM: safeTargetM,
    eastM,
    northM,
    cumDistM,
    previewPoints: safePts,
    exitDirX,
    exitDirY,
    curvatureLut,
    rawCurvatureLut,
    originLat: origin?.lat,
    originLon: origin?.lon,
    hasElevation,
    elevationGainM,
    elevationLut,
    gradeLut,
    summits,
  };
}

export interface RouteTraversalState {
  /** Distance along the route [0..totalLengthM] where the rider currently sits */
  routeDistM: number;
  /** +1 traveling start -> end, -1 reversing end -> start on a Line route */
  direction: 1 | -1;
  /** Live rider marker position along the route [0..1] */
  riderPos01: number;
  /** Highlighted recorded coverage [0..1] — locks at 1.0 once completed so the track never clears */
  traced01: number;
  /** True for closed Loops/Circuits, false for out-and-back Lines */
  isCircuit: boolean;
  /** Number of full passes (Line) or laps (Circuit) completed */
  completedPasses: number;
}

/**
 * Map cumulative ridden distance onto a Line (ping-pong out-and-back) or Circuit (repeating loop).
 * - Line (`closedLoop === false`): reaching the end reverses direction cleanly back over the
 *   exact same route in reverse, then forward again. Once the first pass completes, `traced01`
 *   stays 1.0 so the displayed recorded GPS track is NEVER cleared.
 * - Circuit (`closedLoop === true`): wraps seamlessly lap-by-lap forward. Once lap 1 completes,
 *   `traced01` stays 1.0 while the live rider dot continues looping.
 */
export function sampleRouteTraversal(
  route: CompiledGpsRoute | null,
  distanceM: number
): RouteTraversalState {
  if (!route || route.totalLengthM <= 0) {
    return {
      routeDistM: 0,
      direction: 1,
      riderPos01: 0,
      traced01: 0,
      isCircuit: false,
      completedPasses: 0,
    };
  }

  const L = route.totalLengthM;
  const safeDist = Math.max(0, Number.isFinite(distanceM) ? distanceM : 0);
  const completedPasses = Math.floor(safeDist / L);

  if (route.closedLoop) {
    const routeDistM = safeDist % L;
    const riderPos01 = routeDistM / L;
    return {
      routeDistM,
      direction: 1,
      riderPos01,
      traced01: completedPasses >= 1 ? 1 : riderPos01,
      isCircuit: true,
      completedPasses,
    };
  }

  // Open Line route: ping-pong back and forth over the exact same route
  const cycle = 2 * L;
  const phase = safeDist % cycle;
  let routeDistM: number;
  let direction: 1 | -1;
  if (phase <= L) {
    routeDistM = phase;
    direction = 1;
  } else {
    routeDistM = cycle - phase;
    direction = -1;
  }
  const riderPos01 = Math.max(0, Math.min(1, routeDistM / L));
  return {
    routeDistM,
    direction,
    riderPos01,
    traced01: completedPasses >= 1 ? 1 : riderPos01,
    isCircuit: false,
    completedPasses,
  };
}

/**
 * Sample exact 1:1 conformal GPS coordinates (lat, lon) centered on Ura-shima
 * for a given cumulative ridden distance (meters).
 * Closed Circuits loop continuously; open Line routes reverse smoothly back over the same path.
 */
export function sampleCompiledRouteGps(
  route: CompiledGpsRoute | null,
  distanceM: number
): VirtualGpsPoint {
  if (!route || route.id === 'urashima-loop') {
    return sampleUrashimaGps(distanceM);
  }

  const traversal = sampleRouteTraversal(route, distanceM);
  const d = traversal.routeDistM;
  const n = route.cumDistM.length;

  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (route.cumDistM[mid] <= d) lo = mid;
    else hi = mid;
  }
  const segLen = route.cumDistM[hi] - route.cumDistM[lo];
  const t = segLen > 1e-9 ? (d - route.cumDistM[lo]) / segLen : 0;
  const east = route.eastM[lo] + (route.eastM[hi] - route.eastM[lo]) * t;
  const north = route.northM[lo] + (route.northM[hi] - route.northM[lo]) * t;

  const baseLat =
    typeof route.originLat === 'number' && Number.isFinite(route.originLat)
      ? route.originLat
      : URASHIMA_CENTER_LAT;
  const baseLon =
    typeof route.originLon === 'number' && Number.isFinite(route.originLon)
      ? route.originLon
      : URASHIMA_CENTER_LON;
  const metersPerDegLon =
    typeof route.originLat === 'number' && Number.isFinite(route.originLat)
      ? METERS_PER_DEG_LAT * Math.max(0.05, Math.cos((baseLat * Math.PI) / 180))
      : METERS_PER_DEG_LON;

  return {
    latDeg: baseLat + north / METERS_PER_DEG_LAT,
    lonDeg: baseLon + east / metersPerDegLon,
  };
}

/**
 * Sample bounded signed in-game 3D corner curvature (rad/m) at cumulative distance (m).
 * Positive = Right bend (+X), Negative = Left bend (-X), 0 = Straight road.
 * When reversing along an open Line route, curvature sign flips cleanly so left/right turns mirror.
 */
export function sampleCompiledRouteCurvature(
  route: CompiledGpsRoute | null,
  distanceM: number
): number {
  if (!route || route.totalLengthM <= 0) return 0;

  let d: number;
  let dirSign: 1 | -1 = 1;

  if (distanceM < 0) {
    if (!route.closedLoop) return 0;
    d = ((distanceM % route.totalLengthM) + route.totalLengthM) % route.totalLengthM;
  } else {
    const traversal = sampleRouteTraversal(route, distanceM);
    d = traversal.routeDistM;
    dirSign = traversal.direction;
  }

  const u = (d / route.totalLengthM) * (route.curvatureLut.length - 1);
  const i0 = Math.floor(u);
  const i1 = Math.min(route.curvatureLut.length - 1, i0 + 1);
  const frac = u - i0;
  const baseK = route.curvatureLut[i0] + (route.curvatureLut[i1] - route.curvatureLut[i0]) * frac;
  return baseK * dirSign;
}

/**
 * Sample fractional completion progress [0..1] along the GPS Art drawing or F1 circuit lap.
 * Never resets/clears to 0 once a Line pass or Circuit lap completes.
 */
export function sampleCompiledRouteProgress(
  route: CompiledGpsRoute | null,
  distanceM: number
): number {
  return sampleRouteTraversal(route, distanceM).traced01;
}

/**
 * Sample relative elevation (meters above route start) along a compiled GPS route
 * with elevation data. Handles both closed circuits and out-and-back line passes.
 */
export function sampleCompiledRouteElevation(
  route: CompiledGpsRoute | null,
  distanceM: number
): number {
  if (!route || !route.hasElevation || !route.elevationLut || route.totalLengthM <= 0) {
    return 0;
  }
  const lut = route.elevationLut;
  let d: number;
  if (distanceM < 0) {
    d = route.closedLoop
      ? ((distanceM % route.totalLengthM) + route.totalLengthM) % route.totalLengthM
      : 0;
  } else {
    d = sampleRouteTraversal(route, distanceM).routeDistM;
  }
  const u = (d / route.totalLengthM) * (lut.length - 1);
  const i0 = Math.floor(u);
  const i1 = Math.min(lut.length - 1, i0 + 1);
  const frac = u - i0;
  return lut[i0] + (lut[i1] - lut[i0]) * frac;
}

/**
 * Sample smoothed road grade (rise/run) along a compiled GPS route with elevation data.
 * Automatically flips grade sign when descending back along an out-and-back Line route.
 */
export function sampleCompiledRouteGrade(
  route: CompiledGpsRoute | null,
  distanceM: number
): number {
  if (!route || !route.hasElevation || !route.gradeLut || route.totalLengthM <= 0) {
    return 0;
  }
  const lut = route.gradeLut;
  let d: number;
  let dirSign: 1 | -1 = 1;
  if (distanceM < 0) {
    if (!route.closedLoop) return 0;
    d = ((distanceM % route.totalLengthM) + route.totalLengthM) % route.totalLengthM;
  } else {
    const traversal = sampleRouteTraversal(route, distanceM);
    d = traversal.routeDistM;
    dirSign = traversal.direction;
  }
  const u = (d / route.totalLengthM) * (lut.length - 1);
  const i0 = Math.floor(u);
  const i1 = Math.min(lut.length - 1, i0 + 1);
  const frac = u - i0;
  return (lut[i0] + (lut[i1] - lut[i0]) * frac) * dirSign;
}

/**
 * Find the nearest upcoming summit ahead of the rider along the active route traversal.
 */
export function findNextRouteSummit(
  route: CompiledGpsRoute | null,
  distanceM: number
): { summit: RouteSummit; distanceAheadM: number } | null {
  if (!route || !route.hasElevation || route.summits.length === 0 || route.totalLengthM <= 0) {
    return null;
  }
  const traversal = sampleRouteTraversal(route, Math.max(0, distanceM));
  const L = route.totalLengthM;
  const curD = traversal.routeDistM;

  let bestSummit: RouteSummit | null = null;
  let bestAhead = Infinity;

  for (let i = 0; i < route.summits.length; i++) {
    const s = route.summits[i];
    let ahead: number;
    if (route.closedLoop) {
      ahead = s.distanceM - curD;
      if (ahead < -2) ahead += L;
    } else if (traversal.direction === 1) {
      ahead = s.distanceM - curD;
      if (ahead < -2) {
        // After reaching end and reversing, we'll hit this summit again on the return leg
        ahead = (L - curD) + (L - s.distanceM);
      }
    } else {
      // Returning along out-and-back line: heading from L -> 0
      ahead = curD - s.distanceM;
      if (ahead < -2) {
        ahead = curD + s.distanceM;
      }
    }
    if (ahead >= -2 && ahead < bestAhead) {
      bestAhead = ahead;
      bestSummit = s;
    }
  }

  return bestSummit ? { summit: bestSummit, distanceAheadM: Math.max(0, bestAhead) } : null;
}

/**
 * Build the active CompiledGpsRoute for any preset ID (Real World, GPS Line Art, or F1 Track).
 * Returns null for 'urashima-loop' so the classic coastal loop & gentle default road spline run untouched.
 */
export function buildActiveGpsRoute(options: {
  presetId: GpsRoutePresetId;
  targetDistanceKm: number;
  customName?: string;
  customPoints?: readonly NormalizedPoint[];
  customClosedLoop?: boolean;
  customGpxName?: string;
  customGpxPoints?: readonly NormalizedPoint[];
  customGpxElevationsM?: readonly number[] | null;
  customGpxDistanceKm?: number;
  customGpxClosedLoop?: boolean;
  customGpxOriginLat?: number | null;
  customGpxOriginLon?: number | null;
}): CompiledGpsRoute | null {
  if (options.presetId === 'urashima-loop') {
    return null;
  }

  // Built-in iconic Real World Climbs (Box Hill, Alpe d'Huez, Mont Ventoux) with authentic elevation & summits
  const realClimb = REAL_WORLD_CLIMB_ROUTES.find((c) => c.id === options.presetId);
  if (realClimb) {
    return compileGpsRoute(
      realClimb.id,
      realClimb.name,
      realClimb.points,
      Math.round(realClimb.distanceKm * 1000),
      realClimb.closedLoop,
      { lat: realClimb.originLat, lon: realClimb.originLon },
      {
        elevationsM: realClimb.elevationsM,
        summitLabel: realClimb.summitLabel,
      }
    );
  }

  if (
    options.presetId === 'custom-gpx' &&
    options.customGpxPoints &&
    options.customGpxPoints.length >= 2
  ) {
    const lengthM = Math.max(
      500,
      Math.round((options.customGpxDistanceKm && options.customGpxDistanceKm > 0 ? options.customGpxDistanceKm : options.targetDistanceKm || 10) * 1000)
    );
    const hasOrigin =
      typeof options.customGpxOriginLat === 'number' &&
      Number.isFinite(options.customGpxOriginLat) &&
      typeof options.customGpxOriginLon === 'number' &&
      Number.isFinite(options.customGpxOriginLon);
    return compileGpsRoute(
      'custom-gpx',
      options.customGpxName || 'Imported GPX / TCX Route',
      options.customGpxPoints,
      lengthM,
      Boolean(options.customGpxClosedLoop),
      hasOrigin
        ? { lat: options.customGpxOriginLat as number, lon: options.customGpxOriginLon as number }
        : undefined,
      {
        elevationsM: options.customGpxElevationsM ?? null,
      }
    );
  }

  // F1 Tracks use authentic real-world official lap lengths (e.g. Monaco 3.337 km) as closed loops
  const f1Track = F1_TRACK_ROUTES.find((t) => t.id === options.presetId);
  if (f1Track) {
    return compileGpsRoute(
      f1Track.id,
      f1Track.name,
      f1Track.points,
      Math.round(f1Track.lapDistanceKm * 1000),
      true
    );
  }

  const targetM = Math.max(1000, options.targetDistanceKm * 1000);

  // Built-in GPS Line Art catalog (Single-Line Bike + 12 attached drawings)
  const builtInArt = BUILT_IN_LINE_ART_ROUTES.find((r) => r.id === options.presetId);
  if (builtInArt) {
    return compileGpsRoute(
      builtInArt.id,
      builtInArt.name,
      builtInArt.points,
      targetM,
      builtInArt.closedLoop
    );
  }

  if (
    options.presetId === 'custom-drawing' &&
    options.customPoints &&
    options.customPoints.length >= 2
  ) {
    return compileGpsRoute(
      'custom-drawing',
      options.customName || 'Custom Line Drawing',
      options.customPoints,
      targetM,
      Boolean(options.customClosedLoop)
    );
  }

  return null;
}

export { BIKE_LINE_ART_POINTS, BUILT_IN_LINE_ART_ROUTES, F1_TRACK_ROUTES, REAL_WORLD_CLIMB_ROUTES };
