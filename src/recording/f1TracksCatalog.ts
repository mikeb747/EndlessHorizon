/**
 * Iconic Formula 1 circuit layouts for GPS plotting & tight 30°-banked in-game corners.
 * Each track is a closed-loop normalized polyline (East = +X, North = +Y in [0..1])
 * preserving real-world circuit proportions, chicanes, and tight 180° hairpins
 * (including Circuit de Monaco's famous Fairmont Hairpin).
 */

import type { NormalizedPoint } from './lineArtTracer';

export type F1TrackId =
  | 'f1-monaco'
  | 'f1-spa'
  | 'f1-suzuka'
  | 'f1-silverstone'
  | 'f1-monza';

export interface F1TrackDefinition {
  id: F1TrackId;
  name: string;
  subtitle: string;
  lapDistanceKm: number;
  points: readonly NormalizedPoint[];
}

/**
 * Normalize raw circuit control coordinates into conformal East (+X) / North (+Y in [0..1])
 * and apply centripetal Catmull-Rom (alpha = 0.5) refinement between control points.
 * Centripetal parameterization eliminates cusps, overshoots, and S-wiggle inflections
 * where long straights meet tight chicanes or hairpins (e.g. Monaco Fairmont & Nouvelle Chicane).
 */
function buildCircuitPolyline(rawPairs: ReadonlyArray<readonly [number, number]>): readonly NormalizedPoint[] {
  const n = rawPairs.length;
  if (n < 3) return rawPairs.map(([x, y]) => ({ x, y }));

  const refined: Array<{ x: number; y: number }> = [];
  for (let i = 0; i < n; i++) {
    const p0 = rawPairs[(i - 1 + n) % n];
    const p1 = rawPairs[i];
    const p2 = rawPairs[(i + 1) % n];
    const p3 = rawPairs[(i + 2) % n];

    const d01 = Math.max(1e-4, Math.hypot(p1[0] - p0[0], p1[1] - p0[1]));
    const d12 = Math.max(1e-4, Math.hypot(p2[0] - p1[0], p2[1] - p1[1]));
    const d23 = Math.max(1e-4, Math.hypot(p3[0] - p2[0], p3[1] - p2[1]));

    // Centripetal knot intervals (alpha = 0.5 -> sqrt of chord length)
    const t0 = 0;
    const t1 = t0 + Math.sqrt(d01);
    const t2 = t1 + Math.sqrt(d12);
    const t3 = t2 + Math.sqrt(d23);

    const steps = Math.max(6, Math.min(20, Math.round(d12 * 96)));

    for (let s = 0; s < steps; s++) {
      const t = t1 + (s / steps) * (t2 - t1);

      const a1x = ((t1 - t) / (t1 - t0)) * p0[0] + ((t - t0) / (t1 - t0)) * p1[0];
      const a1y = ((t1 - t) / (t1 - t0)) * p0[1] + ((t - t0) / (t1 - t0)) * p1[1];
      const a2x = ((t2 - t) / (t2 - t1)) * p1[0] + ((t - t1) / (t2 - t1)) * p2[0];
      const a2y = ((t2 - t) / (t2 - t1)) * p1[1] + ((t - t1) / (t2 - t1)) * p2[1];
      const a3x = ((t3 - t) / (t3 - t2)) * p2[0] + ((t - t2) / (t3 - t2)) * p3[0];
      const a3y = ((t3 - t) / (t3 - t2)) * p2[1] + ((t - t2) / (t3 - t2)) * p3[1];

      const b1x = ((t2 - t) / (t2 - t0)) * a1x + ((t - t0) / (t2 - t0)) * a2x;
      const b1y = ((t2 - t) / (t2 - t0)) * a1y + ((t - t0) / (t2 - t0)) * a2y;
      const b2x = ((t3 - t) / (t3 - t1)) * a2x + ((t - t1) / (t3 - t1)) * a3x;
      const b2y = ((t3 - t) / (t3 - t1)) * a2y + ((t - t1) / (t3 - t1)) * a3y;

      const cx = ((t2 - t) / (t2 - t1)) * b1x + ((t - t1) / (t2 - t1)) * b2x;
      const cy = ((t2 - t) / (t2 - t1)) * b1y + ((t - t1) / (t2 - t1)) * b2y;

      refined.push({ x: cx, y: cy });
    }
  }
  // Close the circuit cleanly back onto start/finish
  refined.push({ x: refined[0].x, y: refined[0].y });

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of refined) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  const spanY = Math.max(1e-5, maxY - minY);

  return refined.map((p) => ({
    x: Math.round(((p.x - minX) / spanY) * 10000) / 10000,
    y: Math.round(((p.y - minY) / spanY) * 10000) / 10000,
  }));
}

// 1. Circuit de Monaco (3.337 km) — featuring Sainte-Dévote, Casino, Mirabeau & tight 180° Fairmont Hairpin
const MONACO_RAW: ReadonlyArray<readonly [number, number]> = [
  [0.14, 0.14], // Start/Finish straight heading NE toward Sainte-Dévote
  [0.24, 0.28],
  [0.32, 0.42], // Sainte-Dévote (tight right)
  [0.37, 0.56], // Beau Rivage uphill sweep
  [0.44, 0.72],
  [0.54, 0.85], // Massenet (sweeping left)
  [0.64, 0.90], // Casino Square (right)
  [0.72, 0.84], // Downhill toward Mirabeau Haute
  [0.76, 0.74], // Mirabeau Haute (tight right)
  [0.68, 0.68], // Approach to Fairmont Hairpin
  [0.62, 0.65], // Fairmont Hairpin entry
  [0.60, 0.62], // Fairmont Hairpin apex (extreme 180° left!)
  [0.64, 0.59], // Fairmont Hairpin exit
  [0.75, 0.62], // Mirabeau Bas (right)
  [0.83, 0.67], // Portier (double right into tunnel)
  [0.92, 0.64],
  [0.95, 0.54], // Tunnel sweeping right curve
  [0.86, 0.44],
  [0.72, 0.36], // Tunnel exit braking zone
  [0.61, 0.33], // Nouvelle Chicane (left-right)
  [0.58, 0.36],
  [0.53, 0.31], // Harbor straight toward Tabac
  [0.43, 0.28], // Tabac (fast left)
  [0.39, 0.21], // Swimming Pool entry (left-right)
  [0.35, 0.18],
  [0.32, 0.12], // Swimming Pool exit (right-left)
  [0.25, 0.08], // Approach to La Rascasse
  [0.16, 0.04], // La Rascasse (tight 140° right hairpin)
  [0.11, 0.06], // Anthony Noghès (tight right onto pit straight)
  [0.09, 0.11],
];

// 2. Circuit de Spa-Francorchamps (7.004 km) — La Source hairpin, Eau Rouge/Raidillon, Pouhon, Bus Stop
const SPA_RAW: ReadonlyArray<readonly [number, number]> = [
  [0.18, 0.86], // Pit straight toward La Source
  [0.12, 0.95], // La Source hairpin apex (tight right)
  [0.16, 0.96],
  [0.24, 0.82], // Downhill to Eau Rouge
  [0.29, 0.74], // Eau Rouge (left)
  [0.31, 0.66], // Raidillon (right-left crest)
  [0.44, 0.50], // Kemmel Straight
  [0.60, 0.32],
  [0.74, 0.20], // Les Combes (right-left-right)
  [0.78, 0.25],
  [0.85, 0.22], // Malmedy
  [0.88, 0.14], // Rivage / Bruxelles (180° hairpin)
  [0.83, 0.10],
  [0.77, 0.14],
  [0.72, 0.09], // Speaker's Corner
  [0.64, 0.06], // Pouhon (fast double-left)
  [0.54, 0.09],
  [0.50, 0.18], // Fagnes / Campus chicane
  [0.56, 0.24],
  [0.52, 0.31], // Stavelot
  [0.40, 0.42], // Paul Frère
  [0.30, 0.54], // Blanchimont sweep
  [0.23, 0.66],
  [0.18, 0.75], // Bus Stop Chicane (right-left)
  [0.22, 0.78],
];

// 3. Suzuka International Racing Course (5.807 km) — Iconic figure-8, Esses, Hairpin, Spoon, 130R
const SUZUKA_RAW: ReadonlyArray<readonly [number, number]> = [
  [0.74, 0.44], // Start/Finish straight heading NE
  [0.92, 0.56], // Turn 1-2 sweeping right
  [0.95, 0.48],
  [0.87, 0.40], // S Curves (Esses)
  [0.82, 0.46],
  [0.75, 0.40],
  [0.70, 0.48],
  [0.64, 0.56], // Dunlop Curve (sweeping left)
  [0.58, 0.62], // Bridge crossover heading NW
  [0.52, 0.66], // Degner 1 (right)
  [0.54, 0.74], // Degner 2 (right underpass)
  [0.46, 0.76],
  [0.39, 0.68], // Approach to Hairpin
  [0.34, 0.62], // Suzuka Hairpin apex (tight 180° right!)
  [0.36, 0.58],
  [0.42, 0.61], // Exit toward 200R
  [0.35, 0.46], // 200R sweep
  [0.22, 0.36], // Spoon Curve entry (double-apex left)
  [0.10, 0.34],
  [0.06, 0.42], // Spoon exit onto back straight
  [0.18, 0.48],
  [0.36, 0.54], // Back straight underpass crossing
  [0.52, 0.56], // 130R (high-speed left)
  [0.60, 0.50], // Casio Triangle chicane
  [0.58, 0.45],
  [0.64, 0.40], // Final corner onto pit straight
];

// 4. Silverstone Circuit (5.891 km) — Abbey, The Loop, Brooklands, Copse, Maggotts-Becketts, Stowe
const SILVERSTONE_RAW: ReadonlyArray<readonly [number, number]> = [
  [0.30, 0.16], // Hamilton Straight
  [0.44, 0.24], // Abbey (fast right)
  [0.48, 0.32], // Farm Curve
  [0.44, 0.39], // Village (right)
  [0.38, 0.37], // The Loop (tight hairpin left!)
  [0.37, 0.43], // Aintree
  [0.46, 0.56], // Wellington Straight
  [0.58, 0.72], // Brooklands (left)
  [0.54, 0.80], // Luffield (long 180° right)
  [0.61, 0.85],
  [0.69, 0.81], // Woodcote
  [0.80, 0.74], // National Pit Straight -> Copse
  [0.88, 0.66], // Copse (fast right)
  [0.84, 0.56], // Maggotts-Becketts-Chapel S-complex
  [0.77, 0.52],
  [0.82, 0.44],
  [0.75, 0.38],
  [0.62, 0.26], // Hangar Straight
  [0.48, 0.12], // Stowe (fast right)
  [0.36, 0.08], // Vale (left)
  [0.28, 0.09], // Club (right-left onto pit straight)
  [0.24, 0.13],
];

// 5. Autodromo Nazionale Monza (5.793 km) — Rettifilo chicane, Curva Grande, Lesmos, Ascari, Parabolica
const MONZA_RAW: ReadonlyArray<readonly [number, number]> = [
  [0.22, 0.14], // Main straight heading North
  [0.22, 0.56],
  [0.23, 0.68], // Variante del Rettifilo (tight right-left chicane)
  [0.27, 0.69],
  [0.26, 0.74],
  [0.33, 0.84], // Curva Grande (sweeping right)
  [0.46, 0.90],
  [0.56, 0.89], // Variante della Roggia (left-right chicane)
  [0.59, 0.92],
  [0.64, 0.89],
  [0.72, 0.84], // Curva di Lesmo 1 (right)
  [0.75, 0.76],
  [0.72, 0.69], // Curva di Lesmo 2 (right)
  [0.64, 0.62], // Serraglio downhill straight
  [0.54, 0.50],
  [0.46, 0.42], // Variante Ascari (left-right-left)
  [0.49, 0.37],
  [0.44, 0.32],
  [0.43, 0.18], // Back straight to Parabolica
  [0.42, 0.08], // Curva Alboreto / Parabolica (sweeping 180° right)
  [0.34, 0.04],
  [0.25, 0.06],
];

export const F1_TRACK_ROUTES: readonly F1TrackDefinition[] = [
  {
    id: 'f1-monaco',
    name: 'Circuit de Monaco',
    subtitle: '3.34 km · Fairmont Hairpin (30° banked), Casino & Tunnel',
    lapDistanceKm: 3.337,
    points: buildCircuitPolyline(MONACO_RAW),
  },
  {
    id: 'f1-spa',
    name: 'Spa-Francorchamps',
    subtitle: '7.00 km · La Source Hairpin, Eau Rouge & Blanchimont',
    lapDistanceKm: 7.004,
    points: buildCircuitPolyline(SPA_RAW),
  },
  {
    id: 'f1-suzuka',
    name: 'Suzuka Circuit',
    subtitle: '5.81 km · Figure-8 Esses, 180° Hairpin & Spoon Curve',
    lapDistanceKm: 5.807,
    points: buildCircuitPolyline(SUZUKA_RAW),
  },
  {
    id: 'f1-silverstone',
    name: 'Silverstone Circuit',
    subtitle: '5.89 km · The Loop Hairpin, Maggotts-Becketts & Copse',
    lapDistanceKm: 5.891,
    points: buildCircuitPolyline(SILVERSTONE_RAW),
  },
  {
    id: 'f1-monza',
    name: 'Autodromo di Monza',
    subtitle: '5.79 km · Rettifilo Chicane, Lesmos, Ascari & Parabolica',
    lapDistanceKm: 5.793,
    points: buildCircuitPolyline(MONZA_RAW),
  },
];
