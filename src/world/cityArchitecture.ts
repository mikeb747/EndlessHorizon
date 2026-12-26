import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { NeonCityBuildingSeedSpec } from './roadShaderHelpers';

export type BuildingRoofStyle = 'flat' | 'stepped-single' | 'stepped-double' | 'slanted-crown';

export interface BuildingStepTierSpec {
  w: number;
  h: number;
  d: number;
  offsetX: number;
  offsetZ: number;
}

export interface BuildingSlantCrownSpec {
  w: number;
  h: number;
  d: number;
  flipX: number; // +1 or -1 slope direction
}

export interface BuildingNeonSignSpec {
  variant: 0 | 1 | 2 | 3;
  placement: 'blade' | 'rooftop';
  width: number;
  height: number;
  mountY: number;
}

export interface BuildingArchitectureSpec {
  roofStyle: BuildingRoofStyle;
  step1: BuildingStepTierSpec | null;
  step2: BuildingStepTierSpec | null;
  slant: BuildingSlantCrownSpec | null;
  roofTopY: number; // Total structural height (above ground base) where rooftop antennas sit
  hasRoofTrim: boolean;
  roofTrimColorIndex: 0 | 1 | 2;
  hasAntenna: boolean;
  antennaHeight: number;
  hasBeacon: boolean;
  beaconPhase: number;
  sign: BuildingNeonSignSpec | null;
  facadeTintHex: string;
}

export interface LandmarkTowerPose {
  z: number;
  x: number;
  y: number;
  progress01: number;
  lateralOffset: number;
  beaconScale: number;
}

/**
 * Minimum safe vertical clearance (meters) above the road surface for the overhead monorail
 * beam and cross-avenue viaducts so they clear the Finish Sign (~8.4m), Step Gates (~7.5m),
 * and Summit Arches (~8m) cleanly.
 */
export const MONORAIL_PARALLEL_Y = 11.4;
export const MONORAIL_PARALLEL_LATERAL_X = -6.15;
export const MONORAIL_CROSS_VIADUCT_Y = 13.8;
export const MONORAIL_CROSS_VIADUCT_SPACING_M = 210;

const BUILDING_FACADE_TINTS = [
  '#ffffff',
  '#dfd8ff',
  '#d2e4ff',
  '#f0daf4',
  '#c8d6ee',
  '#e6e0f8',
] as const;

/**
 * Deterministic architectural silhouette generator for Neon City buildings:
 * breaks up repeating box walls with stepped setbacks, slanted crowns, rooftop antennas
 * with aviation beacons, neon roofline trims, and large vertical blade / rooftop neon signs.
 */
export function resolveBuildingArchitecture(
  index: number,
  seed: Pick<NeonCityBuildingSeedSpec, 'h' | 'w' | 'd' | 'side'>
): BuildingArchitectureSpec {
  // Deterministic hash helpers (pure, zero Math.random)
  const h1 = ((index * 37 + 11) % 100) / 100;
  const h2 = ((index * 53 + 29) % 100) / 100;
  const h3 = ((index * 71 + 7) % 100) / 100;

  let roofStyle: BuildingRoofStyle;
  if (h1 < 0.34) {
    roofStyle = 'stepped-single';
  } else if (h1 < 0.62) {
    roofStyle = 'stepped-double';
  } else if (h1 < 0.82) {
    roofStyle = 'slanted-crown';
  } else {
    roofStyle = 'flat';
  }

  let step1: BuildingStepTierSpec | null = null;
  let step2: BuildingStepTierSpec | null = null;
  let slant: BuildingSlantCrownSpec | null = null;
  let roofTopY = seed.h;

  if (roofStyle === 'stepped-single' || roofStyle === 'stepped-double') {
    const s1ScaleW = 0.58 + h2 * 0.18;
    const s1ScaleD = 0.58 + h3 * 0.18;
    const s1H = Math.max(2.4, seed.h * (0.18 + h2 * 0.16));
    const s1W = seed.w * s1ScaleW;
    const s1D = seed.d * s1ScaleD;
    const offsetX = (h3 - 0.5) * (seed.w - s1W) * 0.48;
    const offsetZ = (h2 - 0.5) * (seed.d - s1D) * 0.48;
    step1 = { w: s1W, h: s1H, d: s1D, offsetX, offsetZ };
    roofTopY = seed.h + s1H;

    if (roofStyle === 'stepped-double') {
      const s2W = s1W * (0.56 + h3 * 0.16);
      const s2D = s1D * (0.56 + h2 * 0.16);
      const s2H = Math.max(1.8, seed.h * (0.12 + h3 * 0.12));
      step2 = {
        w: s2W,
        h: s2H,
        d: s2D,
        offsetX: offsetX * 0.65,
        offsetZ: offsetZ * 0.65,
      };
      roofTopY += s2H;
    }
  } else if (roofStyle === 'slanted-crown') {
    const slantH = Math.max(2.2, Math.min(6.8, seed.h * (0.16 + h2 * 0.12)));
    slant = {
      w: seed.w * 0.96,
      h: slantH,
      d: seed.d * 0.96,
      flipX: index % 2 === 0 ? 1 : -1,
    };
    roofTopY = seed.h + slantH * 0.85;
  }

  const hasRoofTrim = index % 3 !== 2;
  const roofTrimColorIndex = (index % 3) as 0 | 1 | 2;

  // ~48% of buildings carry rooftop radio antennas / spires; tall masts carry blinking beacons
  const hasAntenna = (index * 13 + 5) % 100 < 48;
  const antennaHeight = hasAntenna ? 4.2 + h2 * 6.4 : 0;
  const hasBeacon = hasAntenna && (antennaHeight >= 6.4 || roofTopY >= 24);
  const beaconPhase = index * 0.93;

  // Curated large neon signs (~28% of buildings) — alternating vertical blade signs & rooftop billboards
  // Left-side buildings keep blade signs above the parallel monorail envelope (y >= 16.5m) or use rooftop billboards
  let sign: BuildingNeonSignSpec | null = null;
  if (index % 7 === 1 || index % 7 === 4) {
    const canPlaceBlade =
      index % 2 === 1 && (seed.side === 1 ? seed.h >= 12 : seed.h >= 24);
    if (canPlaceBlade) {
      const variant: 0 | 2 = (index % 4 === 1 ? 0 : 2) as 0 | 2;
      const signH = Math.min(seed.h * 0.44, 6.4 + h3 * 2.6);
      const signW = 2.05 + h2 * 0.45;
      const minCenterY =
        seed.side === -1 ? 16.5 + signH * 0.5 : 5.6 + signH * 0.5;
      const rawMountY = Math.max(minCenterY, seed.h * (0.48 + h2 * 0.24));
      sign = {
        variant,
        placement: 'blade',
        width: signW,
        height: signH,
        mountY: Math.min(seed.h - signH * 0.42, rawMountY),
      };
    } else {
      const variant: 1 | 3 = (index % 4 === 0 ? 1 : 3) as 1 | 3;
      const signW = Math.min(7.8, Math.max(4.8, seed.w * 1.05));
      const signH = signW * 0.52;
      sign = {
        variant,
        placement: 'rooftop',
        width: signW,
        height: signH,
        mountY: roofTopY + signH * 0.5 + 0.9,
      };
    }
  }

  return {
    roofStyle,
    step1,
    step2,
    slant,
    roofTopY,
    hasRoofTrim,
    roofTrimColorIndex,
    hasAntenna,
    antennaHeight,
    hasBeacon,
    beaconPhase,
    sign,
    facadeTintHex: BUILDING_FACADE_TINTS[index % BUILDING_FACADE_TINTS.length],
  };
}

/**
 * Pure computation for the approaching Landmark Tower's position as a workout or GPS route
 * progresses from 0 -> 1. Starts far ahead on the horizon (-224m) and moves steadily closer
 * (-28m at 100% completion), remaining well outside the road and roadside building corridor.
 */
export function computeLandmarkTowerPose(
  progress01: number,
  roadX: number,
  roadY: number,
  finishPassDist = 0,
  yBaseDrop = 0
): LandmarkTowerPose {
  const p = Math.max(0, Math.min(1, Number.isFinite(progress01) ? progress01 : 0));
  const eased = 0.65 * p + 0.35 * p * p;
  const z = -224 + eased * 196 + Math.max(0, finishPassDist);
  const lateralOffset = 28 + eased * 8;
  return {
    z,
    x: roadX + lateralOffset,
    y: roadY - yBaseDrop,
    progress01: p,
    lateralOffset,
    beaconScale: 1.35 - eased * 0.45,
  };
}

/**
 * Compute continuous world-Z position for the animated overhead parallel monorail train.
 * Glides smoothly along the elevated boulevard beam across [-255, +24].
 */
export function computeParallelMonorailTrainZ(
  elapsedTimeSec: number,
  riderDistanceM: number
): number {
  // Train glides smoothly in the oncoming/passing rhythm along a 320m loop
  const span = 320;
  const travel = elapsedTimeSec * 28 + riderDistanceM * 0.35;
  const wrapped = ((travel % span) + span) % span;
  return -265 + wrapped;
}

/**
 * Compute lateral X position for the animated cross-avenue skybridge monorail train.
 * Periodically zips across the elevated overpass span [-76, +76].
 */
export function computeCrossMonorailTrainX(elapsedTimeSec: number, viaductIndex: number): number {
  const span = 160;
  const dir = viaductIndex % 2 === 0 ? 1 : -1;
  const travel = elapsedTimeSec * 24 + viaductIndex * 43;
  const wrapped = ((travel % span) + span) % span;
  return dir * (-80 + wrapped);
}

/**
 * Normalize and merge procedural geometry parts safely (non-indexed, position+normal).
 */
function mergeCityParts(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const normalized = parts.map((g) => {
    const nonIndexed = g.index ? g.toNonIndexed() : g.clone();
    if (!nonIndexed.attributes.normal) {
      nonIndexed.computeVertexNormals();
    }
    if (nonIndexed.attributes.uv) {
      nonIndexed.deleteAttribute('uv');
    }
    return nonIndexed;
  });
  const merged = mergeGeometries(normalized, false);
  parts.forEach((g) => g.dispose());
  normalized.forEach((g) => g.dispose());
  if (!merged) {
    throw new Error('Failed to merge procedural city architecture geometry');
  }
  merged.computeVertexNormals();
  return merged;
}

/**
 * Architectural slanted/beveled rooftop crown (unit footprint [-0.5..0.5], height [0..1],
 * bottom-pivoted at y=0). Breaks up flat rectangular box roofs cleanly in 1 instanced draw call.
 */
export function createSlantedRoofGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-0.5, 0);
  shape.lineTo(0.5, 0);
  shape.lineTo(0.5, 1.0);
  shape.lineTo(0.12, 1.0);
  shape.lineTo(-0.5, 0.22);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 1.0,
    bevelEnabled: false,
    steps: 1,
  });
  geo.translate(0, 0, -0.5);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Composite 6-part procedural rooftop radio mast & antenna assembly (bottom-pivoted at y=0,
 * total height = 1.0 so instance scale.y directly sets mast height in meters).
 */
export function createRooftopAntennaGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];

  // Base equipment housing plinth
  const base = new THREE.BoxGeometry(0.9, 0.14, 0.9);
  base.translate(0, 0.07, 0);
  parts.push(base);

  // Tapered primary mast pole
  const mast = new THREE.CylinderGeometry(0.04, 0.12, 0.88, 6);
  mast.translate(0, 0.56, 0);
  parts.push(mast);

  // Two crossed horizontal dipole transmitter booms
  const boom1 = new THREE.BoxGeometry(1.15, 0.032, 0.045);
  boom1.translate(0, 0.72, 0);
  parts.push(boom1);

  const boom2 = new THREE.BoxGeometry(0.045, 0.032, 0.92);
  boom2.translate(0, 0.54, 0);
  parts.push(boom2);

  // Side microwave relay drum
  const dish = new THREE.CylinderGeometry(0.24, 0.18, 0.16, 8);
  dish.rotateZ(Math.PI * 0.5);
  dish.translate(0.24, 0.36, 0);
  parts.push(dish);

  // Secondary offset whip antenna
  const whip = new THREE.CylinderGeometry(0.02, 0.035, 0.42, 5);
  whip.translate(-0.28, 0.34, 0.2);
  parts.push(whip);

  return mergeCityParts(parts);
}

/**
 * Create a PlaneGeometry with UVs mapped cleanly to one cell (col, row) of a 2x2 texture atlas.
 */
export function createAtlasQuadrantPlaneGeometry(col: 0 | 1, row: 0 | 1): THREE.PlaneGeometry {
  const geo = new THREE.PlaneGeometry(1, 1);
  const uv = geo.attributes.uv as THREE.BufferAttribute;
  const pad = 0.012;
  const u0 = col * 0.5 + pad;
  const u1 = (col + 1) * 0.5 - pad;
  // Canvas row 0 is top (v = 0.5..1.0), row 1 is bottom (v = 0.0..0.5)
  const v0 = (1 - row) * 0.5 + pad;
  const v1 = (2 - row) * 0.5 - pad;
  // PlaneGeometry default UVs: (0,1), (1,1), (0,0), (1,0)
  uv.setXY(0, u0, v1);
  uv.setXY(1, u1, v1);
  uv.setXY(2, u0, v0);
  uv.setXY(3, u1, v0);
  uv.needsUpdate = true;
  return geo;
}

/**
 * Procedural 1024x1024 2x2 Neon Sign Texture Atlas (zero external assets, SRGBColorSpace):
 * - (0,0) Vertical Blade: CYBER // VELO (cyan & magenta)
 * - (1,0) Wide Billboard: SYNTHWAVE 2088 (hot pink & amber retro sun)
 * - (0,1) Vertical Blade: TURBO · WATTS (electric cyan & acid lime)
 * - (1,1) Wide Billboard: NEO · METRO (violet, cyan & gold transit crest)
 */
export function createNeonSignAtlasTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 1024;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#070414';
  ctx.fillRect(0, 0, 1024, 1024);

  const drawFrame = (
    ox: number,
    oy: number,
    w: number,
    h: number,
    bgTop: string,
    bgBot: string,
    borderColor: string,
    glowColor: string
  ) => {
    const pad = 16;
    const grad = ctx.createLinearGradient(ox, oy, ox, oy + h);
    grad.addColorStop(0, bgTop);
    grad.addColorStop(1, bgBot);
    ctx.fillStyle = grad;
    ctx.fillRect(ox + pad, oy + pad, w - pad * 2, h - pad * 2);

    // Subtle scanlines
    ctx.fillStyle = 'rgba(255,255,255,0.04)';
    for (let sy = oy + pad; sy < oy + h - pad; sy += 8) {
      ctx.fillRect(ox + pad, sy, w - pad * 2, 2);
    }

    ctx.save();
    ctx.strokeStyle = borderColor;
    ctx.lineWidth = 10;
    ctx.shadowColor = glowColor;
    ctx.shadowBlur = 22;
    ctx.strokeRect(ox + pad + 6, oy + pad + 6, w - (pad + 6) * 2, h - (pad + 6) * 2);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2.5;
    ctx.shadowBlur = 0;
    ctx.strokeRect(ox + pad + 6, oy + pad + 6, w - (pad + 6) * 2, h - (pad + 6) * 2);
    ctx.restore();
  };

  // --- Quadrant (0, 0): Vertical Blade Sign "CYBER VELO" ---
  drawFrame(0, 0, 512, 512, '#0c0828', '#1f0832', '#2ef0ff', '#00d8ff');
  ctx.save();
  // Top glowing wheel ring icon
  ctx.strokeStyle = '#ff3ac8';
  ctx.lineWidth = 10;
  ctx.shadowColor = '#ff2aa8';
  ctx.shadowBlur = 20;
  ctx.beginPath();
  ctx.arc(256, 112, 52, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(256, 112, 22, 0, Math.PI * 2);
  ctx.stroke();

  // Stacked vertical neon lettering
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '900 72px Orbitron, sans-serif';
  ctx.fillStyle = '#7bf8ff';
  ctx.shadowColor = '#00e5ff';
  ctx.shadowBlur = 18;
  ctx.fillText('CYBER', 256, 238);

  ctx.fillStyle = '#ff54d4';
  ctx.shadowColor = '#ff20b5';
  ctx.fillText('VELO', 256, 336);

  // Glowing horizontal chevron bars
  ctx.fillStyle = '#58f2ff';
  ctx.fillRect(92, 412, 328, 12);
  ctx.fillStyle = '#ff44c4';
  ctx.fillRect(132, 442, 248, 10);
  ctx.restore();

  // --- Quadrant (1, 0): Wide Billboard "SYNTHWAVE 2088" ---
  drawFrame(512, 0, 512, 512, '#1d0730', '#0a0724', '#ff44cc', '#ff22b8');
  ctx.save();
  // Retro sliced synthwave sun badge
  const sunGrad = ctx.createLinearGradient(768, 76, 768, 250);
  sunGrad.addColorStop(0, '#ffe36e');
  sunGrad.addColorStop(0.55, '#ff7846');
  sunGrad.addColorStop(1, '#ff269c');
  ctx.fillStyle = sunGrad;
  ctx.beginPath();
  ctx.arc(768, 174, 88, 0, Math.PI * 2);
  ctx.fill();
  // Dark sun slice cutouts
  ctx.fillStyle = '#15072b';
  for (let s = 0; s < 5; s++) {
    ctx.fillRect(670, 172 + s * 19, 196, 5 + s * 1.4);
  }

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '900 60px Orbitron, sans-serif';
  ctx.fillStyle = '#fff0a6';
  ctx.shadowColor = '#ff8c2e';
  ctx.shadowBlur = 18;
  ctx.fillText('ENDLESS', 768, 326);

  ctx.font = '800 54px Orbitron, sans-serif';
  ctx.fillStyle = '#5cf4ff';
  ctx.shadowColor = '#00d8ff';
  ctx.fillText('2088', 768, 412);
  ctx.restore();

  // --- Quadrant (0, 1): Vertical Blade Sign "TURBO WATTS" ---
  drawFrame(0, 512, 512, 512, '#061a2c', '#0c0828', '#38ffbe', '#00e8a8');
  ctx.save();
  // Neon lightning bolt emblem
  ctx.fillStyle = '#ffe95c';
  ctx.shadowColor = '#ffaa00';
  ctx.shadowBlur = 22;
  ctx.beginPath();
  ctx.moveTo(286, 568);
  ctx.lineTo(194, 682);
  ctx.lineTo(256, 682);
  ctx.lineTo(222, 774);
  ctx.lineTo(324, 654);
  ctx.lineTo(260, 654);
  ctx.closePath();
  ctx.fill();

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '900 66px Orbitron, sans-serif';
  ctx.fillStyle = '#52ffce';
  ctx.shadowColor = '#00f0b0';
  ctx.shadowBlur = 18;
  ctx.fillText('TURBO', 256, 842);

  // Segmented power zone bars at bottom
  const barColors = ['#2ef0ff', '#42ff9e', '#ffe44d', '#ff7b36', '#ff34a8'];
  for (let b = 0; b < 5; b++) {
    ctx.fillStyle = barColors[b];
    ctx.shadowColor = barColors[b];
    ctx.shadowBlur = 12;
    ctx.fillRect(76 + b * 74, 916, 58, 36);
  }
  ctx.restore();

  // --- Quadrant (1, 1): Wide Billboard "NEO METRO" ---
  drawFrame(512, 512, 512, 512, '#10082c', '#061530', '#a855ff', '#9333ea');
  ctx.save();
  // Twin glowing horizontal transit ribbons
  ctx.fillStyle = '#40e8ff';
  ctx.shadowColor = '#00d8ff';
  ctx.shadowBlur = 16;
  ctx.fillRect(574, 594, 388, 16);
  ctx.fillStyle = '#ff44c8';
  ctx.shadowColor = '#ff22b5';
  ctx.fillRect(574, 626, 290, 12);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '900 72px Orbitron, sans-serif';
  ctx.fillStyle = '#e4c8ff';
  ctx.shadowColor = '#b458ff';
  ctx.shadowBlur = 20;
  ctx.fillText('NEO', 768, 742);

  ctx.font = '900 64px Orbitron, sans-serif';
  ctx.fillStyle = '#6cf6ff';
  ctx.shadowColor = '#00d8ff';
  ctx.fillText('METRO', 768, 844);

  // Bottom chevron dots
  for (let c = 0; c < 6; c++) {
    ctx.fillStyle = c % 2 === 0 ? '#ffd858' : '#58f2ff';
    ctx.fillRect(592 + c * 62, 922, 36, 16);
  }
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(8, maxAnisotropy);
  tex.needsUpdate = true;
  return tex;
}
