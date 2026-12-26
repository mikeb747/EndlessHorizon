/**
 * Pure TypeScript parser for .GPX (GPS Exchange Format 1.0/1.1) and .TCX
 * (Garmin Training Center XML) route & activity files.
 *
 * Works identically in browser and Node.js (zero DOM dependency), strips UTF-8 BOMs,
 * handles XML namespaces, filters GPS jitter/duplicates, computes authentic physical
 * distance & closed-loop status, simplifies dense logs via Ramer-Douglas-Peucker
 * while preserving corners, and outputs conformal 1:1 NormalizedPoint[] coordinates
 * plus the track's real-world centroid (originLat, originLon) for 1:1 FIT export.
 */

import type { NormalizedPoint } from './lineArtTracer';

export type GpsTrackFormat = 'gpx' | 'tcx';

export interface ParsedGpsTrack {
  format: GpsTrackFormat;
  name: string;
  points: NormalizedPoint[];
  /** Per-point altitude in meters aligned 1:1 with `points` (null if source file has no elevation tags). */
  elevationsM: number[] | null;
  /** Authentic real-world track length in kilometers */
  distanceKm: number;
  /** True when end returns near start (closed loop circuit) */
  closedLoop: boolean;
  /** Real-world bounding-box center latitude (degrees) */
  originLat: number;
  /** Real-world bounding-box center longitude (degrees) */
  originLon: number;
  /** Original number of valid GPS waypoints parsed from file */
  rawPointCount: number;
  /** Positive elevation gain (meters) if altitude data was present */
  elevationGainM: number;
}

interface RawLatLonPoint {
  lat: number;
  lon: number;
  ele: number | null;
}

interface PlanarPoint {
  eastM: number;
  northM: number;
  ele: number | null;
}

const METERS_PER_DEG_LAT = 111320;
const MAX_OUTPUT_POINTS = 480;

function decodeXmlEntities(text: string): string {
  return text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .trim();
}

function stripFileExtension(fileName?: string): string {
  if (!fileName) return '';
  return fileName.replace(/\.(gpx|tcx|xml)$/i, '').trim();
}

function extractFirstTagText(xml: string, tagNames: readonly string[]): string {
  for (const tag of tagNames) {
    const regex = new RegExp(`<(?:[a-zA-Z0-9_-]+:)?${tag}\\b[^>]*>([\\s\\S]*?)<\\/(?:[a-zA-Z0-9_-]+:)?${tag}>`, 'i');
    const match = regex.exec(xml);
    if (match && match[1]) {
      const cleaned = decodeXmlEntities(match[1]);
      if (cleaned.length > 0) return cleaned;
    }
  }
  return '';
}

function parseGpxPoints(xml: string): { points: RawLatLonPoint[]; name: string } {
  const points: RawLatLonPoint[] = [];

  // Extract <trkpt ...> first (standard recorded track), falling back to <rtept ...> (planned route)
  const extractTagPoints = (tagName: 'trkpt' | 'rtept') => {
    const ptRegex = new RegExp(
      `<(?:[a-zA-Z0-9_-]+:)?${tagName}\\b([^>]*)(?:\\/>|>([\\s\\S]*?)<\\/(?:[a-zA-Z0-9_-]+:)?${tagName}>)`,
      'gi'
    );
    let m: RegExpExecArray | null;
    while ((m = ptRegex.exec(xml)) !== null) {
      const attrs = m[1] || '';
      const body = m[2] || '';
      const latMatch = /\blat\s*=\s*["']([^"']+)["']/i.exec(attrs);
      const lonMatch = /\blon\s*=\s*["']([^"']+)["']/i.exec(attrs);
      if (!latMatch || !lonMatch) continue;
      const lat = Number(latMatch[1]);
      const lon = Number(lonMatch[1]);
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
      if (Math.abs(lat) > 90 || Math.abs(lon) > 180) continue;

      let ele: number | null = null;
      if (body) {
        const eleMatch = /<(?:[a-zA-Z0-9_-]+:)?ele\b[^>]*>([^<]+)<\/(?:[a-zA-Z0-9_-]+:)?ele>/i.exec(body);
        if (eleMatch) {
          const parsedEle = Number(eleMatch[1].trim());
          if (Number.isFinite(parsedEle)) ele = parsedEle;
        }
      }
      points.push({ lat, lon, ele });
    }
  };

  extractTagPoints('trkpt');
  if (points.length < 2) {
    points.length = 0;
    extractTagPoints('rtept');
  }

  // Prefer <trk><name> or <rte><name>, falling back to <metadata><name>
  const trkBlock = /<(?:[a-zA-Z0-9_-]+:)?(?:trk|rte)\b[^>]*>([\s\S]*?)<(?:[a-zA-Z0-9_-]+:)?(?:trkseg|rtept)/i.exec(xml);
  const name =
    (trkBlock ? extractFirstTagText(trkBlock[1], ['name']) : '') ||
    extractFirstTagText(xml, ['name']);

  return { points, name };
}

function parseTcxPoints(xml: string): { points: RawLatLonPoint[]; name: string } {
  const points: RawLatLonPoint[] = [];

  const tpRegex =
    /<(?:[a-zA-Z0-9_-]+:)?Trackpoint\b[^>]*>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?Trackpoint>/gi;
  let m: RegExpExecArray | null;
  while ((m = tpRegex.exec(xml)) !== null) {
    const body = m[1];
    const latMatch =
      /<(?:[a-zA-Z0-9_-]+:)?LatitudeDegrees\b[^>]*>([^<]+)<\/(?:[a-zA-Z0-9_-]+:)?LatitudeDegrees>/i.exec(
        body
      );
    const lonMatch =
      /<(?:[a-zA-Z0-9_-]+:)?LongitudeDegrees\b[^>]*>([^<]+)<\/(?:[a-zA-Z0-9_-]+:)?LongitudeDegrees>/i.exec(
        body
      );
    if (!latMatch || !lonMatch) continue;
    const lat = Number(latMatch[1].trim());
    const lon = Number(lonMatch[1].trim());
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    if (Math.abs(lat) > 90 || Math.abs(lon) > 180) continue;

    let ele: number | null = null;
    const altMatch =
      /<(?:[a-zA-Z0-9_-]+:)?AltitudeMeters\b[^>]*>([^<]+)<\/(?:[a-zA-Z0-9_-]+:)?AltitudeMeters>/i.exec(
        body
      );
    if (altMatch) {
      const parsedAlt = Number(altMatch[1].trim());
      if (Number.isFinite(parsedAlt)) ele = parsedAlt;
    }
    points.push({ lat, lon, ele });
  }

  // Prefer <Course><Name> or <Activity><Notes>, falling back to <Name> or <Id>
  const courseBlock =
    /<(?:[a-zA-Z0-9_-]+:)?Course\b[^>]*>([\s\S]*?)<(?:[a-zA-Z0-9_-]+:)?(?:Lap|Track)/i.exec(xml);
  const name =
    (courseBlock ? extractFirstTagText(courseBlock[1], ['Name']) : '') ||
    extractFirstTagText(xml, ['Notes', 'Name', 'Id']);

  return { points, name };
}

function perpendicularDistanceM(p: PlanarPoint, a: PlanarPoint, b: PlanarPoint): number {
  const dx = b.eastM - a.eastM;
  const dy = b.northM - a.northM;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-9) {
    return Math.hypot(p.eastM - a.eastM, p.northM - a.northM);
  }
  const t = Math.max(0, Math.min(1, ((p.eastM - a.eastM) * dx + (p.northM - a.northM) * dy) / lenSq));
  const projX = a.eastM + t * dx;
  const projY = a.northM + t * dy;
  let dist = Math.hypot(p.eastM - projX, p.northM - projY);
  // Weight vertical elevation error so climb summits and grade transitions are preserved
  if (p.ele !== null && a.ele !== null && b.ele !== null) {
    const projEle = a.ele + t * (b.ele - a.ele);
    const eleErr = Math.abs(p.ele - projEle) * 5.0;
    if (eleErr > dist) dist = eleErr;
  }
  return dist;
}

/**
 * Iterative Ramer-Douglas-Peucker simplification (zero recursion stack overflow on 20k-point GPX logs).
 */
function simplifyRdp(pts: readonly PlanarPoint[], epsilonM: number): PlanarPoint[] {
  const n = pts.length;
  if (n <= 2) return pts.slice();

  const keep = new Uint8Array(n);
  keep[0] = 1;
  keep[n - 1] = 1;

  const stack: Array<[number, number]> = [[0, n - 1]];
  while (stack.length > 0) {
    const [start, end] = stack.pop()!;
    let maxDist = -1;
    let maxIdx = -1;
    const a = pts[start];
    const b = pts[end];
    for (let i = start + 1; i < end; i++) {
      const d = perpendicularDistanceM(pts[i], a, b);
      if (d > maxDist) {
        maxDist = d;
        maxIdx = i;
      }
    }
    if (maxDist > epsilonM && maxIdx > start && maxIdx < end) {
      keep[maxIdx] = 1;
      stack.push([start, maxIdx], [maxIdx, end]);
    }
  }

  const result: PlanarPoint[] = [];
  for (let i = 0; i < n; i++) {
    if (keep[i]) result.push(pts[i]);
  }
  return result;
}

/**
 * Simplify a planar track cleanly down to <= maxPoints using adaptive RDP tolerance,
 * preserving corners and closing point while keeping persisted storage compact.
 */
function simplifyTrackToBudget(pts: readonly PlanarPoint[], maxPoints: number, totalDistM: number): PlanarPoint[] {
  if (pts.length <= maxPoints) return pts.slice();

  // Binary search smallest epsilon that fits within maxPoints
  let lo = Math.max(1.5, totalDistM / 20000);
  let hi = Math.max(20, totalDistM * 0.03);
  let best = simplifyRdp(pts, hi);

  for (let iter = 0; iter < 14; iter++) {
    const mid = 0.5 * (lo + hi);
    const candidate = simplifyRdp(pts, mid);
    if (candidate.length <= maxPoints) {
      best = candidate;
      hi = mid;
    } else {
      lo = mid;
    }
  }

  if (best.length <= maxPoints) return best;

  // Fallback uniform stride preserving first and last point
  const out: PlanarPoint[] = [pts[0]];
  const step = (pts.length - 1) / (maxPoints - 1);
  for (let i = 1; i < maxPoints - 1; i++) {
    out.push(pts[Math.round(i * step)]);
  }
  out.push(pts[pts.length - 1]);
  return out;
}

/**
 * Parse a .GPX or .TCX XML string into a rideable ParsedGpsTrack.
 * Auto-detects format from XML tags or filename extension.
 */
export function parseGpsTrackXml(rawXml: string, fileName?: string): ParsedGpsTrack {
  const xml = (rawXml || '').replace(/^\uFEFF/, '').trim();
  if (!xml) {
    throw new Error('The selected GPS file is empty.');
  }

  const lowerName = (fileName || '').toLowerCase();
  const looksLikeTcx =
    /<(?:[a-zA-Z0-9_-]+:)?TrainingCenterDatabase\b/i.test(xml) ||
    /<(?:[a-zA-Z0-9_-]+:)?LatitudeDegrees\b/i.test(xml) ||
    lowerName.endsWith('.tcx');
  const looksLikeGpx =
    /<(?:[a-zA-Z0-9_-]+:)?gpx\b/i.test(xml) ||
    /<(?:[a-zA-Z0-9_-]+:)?(?:trkpt|rtept)\b/i.test(xml) ||
    lowerName.endsWith('.gpx');

  let format: GpsTrackFormat;
  let parsed: { points: RawLatLonPoint[]; name: string };

  if (looksLikeTcx && !/<(?:[a-zA-Z0-9_-]+:)?(?:trkpt|rtept)\b/i.test(xml)) {
    format = 'tcx';
    parsed = parseTcxPoints(xml);
  } else if (looksLikeGpx) {
    format = 'gpx';
    parsed = parseGpxPoints(xml);
    if (parsed.points.length < 2) {
      const tcxFallback = parseTcxPoints(xml);
      if (tcxFallback.points.length >= 2) {
        format = 'tcx';
        parsed = tcxFallback;
      }
    }
  } else {
    throw new Error('Unrecognized file format. Please select a valid .gpx or .tcx route file.');
  }

  if (parsed.points.length < 2) {
    throw new Error(
      `No GPS coordinates found in this .${format} file. Make sure it contains track or route GPS positions.`
    );
  }

  // Compute bounding box & centroid for conformal equirectangular projection
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLon = Infinity;
  let maxLon = -Infinity;
  for (const p of parsed.points) {
    if (p.lat < minLat) minLat = p.lat;
    if (p.lat > maxLat) maxLat = p.lat;
    if (p.lon < minLon) minLon = p.lon;
    if (p.lon > maxLon) maxLon = p.lon;
  }

  const originLat = (minLat + maxLat) * 0.5;
  const originLon = (minLon + maxLon) * 0.5;
  const cosLat = Math.max(0.05, Math.cos((originLat * Math.PI) / 180));
  const metersPerDegLon = METERS_PER_DEG_LAT * cosLat;

  // Project to local East/North meters, deduplicating stationary GPS jitter (< 2.5m)
  const planar: PlanarPoint[] = [];
  let totalDistM = 0;
  let elevationGainM = 0;
  let prevEle: number | null = null;

  for (let i = 0; i < parsed.points.length; i++) {
    const raw = parsed.points[i];
    const eastM = (raw.lon - originLon) * metersPerDegLon;
    const northM = (raw.lat - originLat) * METERS_PER_DEG_LAT;

    if (planar.length === 0) {
      planar.push({ eastM, northM, ele: raw.ele });
      prevEle = raw.ele;
      continue;
    }

    const prev = planar[planar.length - 1];
    const segM = Math.hypot(eastM - prev.eastM, northM - prev.northM);
    const isLast = i === parsed.points.length - 1;

    if (segM >= 2.5 || (isLast && segM >= 0.25)) {
      planar.push({ eastM, northM, ele: raw.ele ?? prevEle });
      totalDistM += segM;
      if (raw.ele !== null && prevEle !== null) {
        const dEle = raw.ele - prevEle;
        if (dEle > 0.6) elevationGainM += dEle;
      }
      if (raw.ele !== null) prevEle = raw.ele;
    }
  }

  if (planar.length < 2 || totalDistM < 50) {
    throw new Error('This GPS track is too short (under 50 m) or has stationary coordinates only.');
  }

  // Detect closed loop when start and end return within max(180m, 4% of track length)
  const startEndDistM = Math.hypot(
    planar[planar.length - 1].eastM - planar[0].eastM,
    planar[planar.length - 1].northM - planar[0].northM
  );
  const closedLoop = startEndDistM <= Math.max(180, totalDistM * 0.04);

  const simplified = simplifyTrackToBudget(planar, MAX_OUTPUT_POINTS, totalDistM);

  // Normalize conformally (uniform scale across East & North so aspect ratio stays 1:1)
  let minE = Infinity;
  let maxE = -Infinity;
  let minN = Infinity;
  let maxN = -Infinity;
  for (const p of simplified) {
    if (p.eastM < minE) minE = p.eastM;
    if (p.eastM > maxE) maxE = p.eastM;
    if (p.northM < minN) minN = p.northM;
    if (p.northM > maxN) maxN = p.northM;
  }
  const span = Math.max(1e-3, maxE - minE, maxN - minN);
  const offsetX = (span - (maxE - minE)) * 0.5;
  const offsetY = (span - (maxN - minN)) * 0.5;

  const normalized: NormalizedPoint[] = simplified.map((p) => ({
    x: Number(((p.eastM - minE + offsetX) / span).toFixed(5)),
    y: Number(((p.northM - minN + offsetY) / span).toFixed(5)),
  }));

  // Build aligned per-point elevation array when the track includes valid altitude samples
  let firstValidEle: number | null = null;
  for (let i = 0; i < simplified.length; i++) {
    if (simplified[i].ele !== null) {
      firstValidEle = simplified[i].ele;
      break;
    }
  }
  let elevationsM: number[] | null = null;
  if (firstValidEle !== null) {
    let lastEle = firstValidEle;
    let minEle = Infinity;
    let maxEle = -Infinity;
    const rawEles: number[] = simplified.map((p) => {
      const val = p.ele !== null ? p.ele : lastEle;
      lastEle = val;
      if (val < minEle) minEle = val;
      if (val > maxEle) maxEle = val;
      return Number(val.toFixed(1));
    });
    // Only flag real elevation when there is meaningful vertical relief (> 2m)
    if (maxEle - minEle > 2) {
      elevationsM = rawEles;
    }
  }

  const fallbackName = stripFileExtension(fileName) || `Imported ${format.toUpperCase()} Route`;
  const cleanName = (parsed.name || fallbackName).replace(/\s+/g, ' ').trim().slice(0, 64);

  return {
    format,
    name: cleanName || fallbackName,
    points: normalized,
    elevationsM,
    distanceKm: Math.round((totalDistM / 1000) * 100) / 100,
    closedLoop,
    originLat: Number(originLat.toFixed(6)),
    originLon: Number(originLon.toFixed(6)),
    rawPointCount: parsed.points.length,
    elevationGainM: Math.round(elevationGainM),
  };
}
