import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { QualityLevel } from '../store/useAppStore';
import { isSphereInFrustum } from './frustumCuller';
import {
  computeForwardScrollOffset,
  ROAD_HALF_WIDTH,
  ROAD_SEGMENTS,
  ROAD_Z_NEAR,
  ROAD_Z_SPAN,
  RoadSample,
  sampleRoadAtZ,
  WorldRuntimeState,
} from './roadMath';

/**
 * Branch A Countryside theme.
 *
 * Mike's locked Branch A master backdrop (clean horizon-only valley image,
 * 1920x1200) is used byte-identical as a static painted backdrop plane, with
 * procedural 3D foreground in front of it: dry-stone walls, wooden field
 * gates, rounded stylised trees, hedgerows, patchwork fields and sheep.
 * Everything foreground is instanced (one draw call per element type) and
 * recycles with the endless road exactly like the other scenery themes.
 *
 * Tuning knobs for Mike are grouped in COUNTRYSIDE_TUNING below.
 */
export const COUNTRYSIDE_TUNING = {
  /** Distance of the painted backdrop plane from the rider (metres). */
  backdropDistanceM: 330,
  /**
   * Where the valley vanishing point sits in the backdrop image, as a UV v
   * coordinate (0 = bottom of image, 1 = top). The plane is positioned so
   * this point lines up with the road horizon. Raise/lower to move the
   * painted hills up/down relative to the lane.
   */
  backdropHorizonV: 0.48,
  /** Lateral offset of the dry-stone walls from the road centreline (metres). */
  wallOffsetM: ROAD_HALF_WIDTH + 1.15,
  /** Wall segment length; one instanced merged-stone segment per side per this many metres. */
  wallSegmentM: 4,
  /** A wooden field gate every this many metres (alternating sides). */
  gateSpacingM: 56,
  /** A stylised tree roughly every this many metres (alternating sides/offsets). */
  treeSpacingM: 13,
  /** Hedgerow blobs roughly every this many metres. */
  hedgeSpacingM: 7,
  /** Sheep scattered in the fields (high/medium quality only). */
  sheepCount: 14,
};

const BACKDROP_ASSET_PATH = 'assets/countryside/branch-a-horizon.webp';
const BACKDROP_IMAGE_ASPECT = 1920 / 1200;

const _dummy = new THREE.Object3D();
const _sample: RoadSample = { x: 0, y: 0, slopeX: 0, slopeY: 0 };
const _color = new THREE.Color();
const _white = new THREE.Color('#ffffff');
const _stormTint = new THREE.Color('#7d8aa0');
const _fogTint = new THREE.Color('#cfe0e8');

/** Deterministic pseudo-random in [0,1) from an integer seed (stable layouts). */
function seeded(seed: number): number {
  const h = Math.sin(seed * 127.1 + 311.7) * 43758.5453;
  return h - Math.floor(h);
}

function resolvePublicAssetUrl(assetPath: string): string {
  const base =
    typeof import.meta !== 'undefined' &&
    import.meta.env &&
    typeof import.meta.env.BASE_URL === 'string'
      ? import.meta.env.BASE_URL
      : '/';
  const cleanBase = base.endsWith('/') ? base : `${base}/`;
  return `${cleanBase}${assetPath.replace(/^\/+/, '')}`;
}

/** Merge parts into one geometry, keeping a per-part vertex colour. */
function mergeColouredParts(
  parts: Array<{ geo: THREE.BufferGeometry; color: string }>
): THREE.BufferGeometry {
  const normalized = parts.map(({ geo, color }) => {
    const nonIndexed = geo.index ? geo.toNonIndexed() : geo.clone();
    if (!nonIndexed.attributes.normal) nonIndexed.computeVertexNormals();
    if (nonIndexed.attributes.uv) nonIndexed.deleteAttribute('uv');
    const count = nonIndexed.attributes.position.count;
    const colors = new Float32Array(count * 3);
    _color.set(color);
    for (let i = 0; i < count; i++) {
      colors[i * 3] = _color.r;
      colors[i * 3 + 1] = _color.g;
      colors[i * 3 + 2] = _color.b;
    }
    nonIndexed.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    return nonIndexed;
  });
  const merged = mergeGeometries(normalized, false);
  parts.forEach(({ geo }) => geo.dispose());
  normalized.forEach((g) => g.dispose());
  if (!merged) throw new Error('Failed to merge countryside geometry');
  return merged;
}

/**
 * One dry-stone wall segment (wallSegmentM long, centred on origin, running
 * along Z): three courses of rounded stones plus upright capstones, in
 * varied warm greys. Instanced along both sides of the lane.
 */
function createStoneWallSegmentGeometry(): THREE.BufferGeometry {
  const parts: Array<{ geo: THREE.BufferGeometry; color: string }> = [];
  const stoneGreys = ['#9a958c', '#8b867e', '#a8a29a', '#7e7a72', '#b0a89c'];
  const len = COUNTRYSIDE_TUNING.wallSegmentM;
  const courses = [
    { y: 0.17, h: 0.34, stones: 7 },
    { y: 0.48, h: 0.3, stones: 8 },
    { y: 0.76, h: 0.28, stones: 7 },
  ];
  let seed = 1;
  for (const course of courses) {
    const stoneLen = len / course.stones;
    for (let i = 0; i < course.stones; i++) {
      seed += 1;
      const geo = new THREE.DodecahedronGeometry(0.5, 0);
      const wobble = (seeded(seed) - 0.5) * 0.05;
      geo.scale(0.52, course.h, stoneLen * 0.96);
      geo.rotateY((seeded(seed + 50) - 0.5) * 0.14);
      geo.translate(wobble, course.y, -len / 2 + stoneLen * (i + 0.5));
      parts.push({ geo, color: stoneGreys[seed % stoneGreys.length] });
    }
  }
  // Upright capstones along the top, classic dry-stone wall finish.
  const caps = 9;
  for (let i = 0; i < caps; i++) {
    seed += 1;
    const geo = new THREE.DodecahedronGeometry(0.5, 0);
    geo.scale(0.3, 0.42, 0.16);
    geo.rotateX((seeded(seed) - 0.5) * 0.35);
    geo.translate(0, 1.02, -len / 2 + (len / caps) * (i + 0.5));
    parts.push({ geo, color: stoneGreys[(seed + 2) % stoneGreys.length] });
  }
  return mergeColouredParts(parts);
}

/** Wooden five-bar field gate with posts, centred on origin, spanning X. */
function createFieldGateGeometry(): THREE.BufferGeometry {
  const parts: Array<{ geo: THREE.BufferGeometry; color: string }> = [];
  const wood = '#8a6a48';
  const woodDark = '#75573a';
  const width = 3.4;
  for (const side of [-1, 1]) {
    const post = new THREE.CylinderGeometry(0.09, 0.11, 1.35, 7);
    post.translate(side * (width / 2), 0.67, 0);
    parts.push({ geo: post, color: woodDark });
  }
  for (let bar = 0; bar < 5; bar++) {
    const rail = new THREE.BoxGeometry(width, 0.09, 0.05);
    rail.translate(0, 0.28 + bar * 0.24, 0);
    parts.push({ geo: rail, color: bar % 2 ? woodDark : wood });
  }
  for (const side of [-1, 1]) {
    const upright = new THREE.BoxGeometry(0.09, 1.15, 0.05);
    upright.translate(side * (width / 2 - 0.25), 0.72, 0.01);
    parts.push({ geo: upright, color: wood });
  }
  const diagonal = new THREE.BoxGeometry(width - 0.4, 0.09, 0.045);
  diagonal.rotateZ(Math.atan2(0.96, width - 0.4));
  diagonal.translate(0, 0.72, 0.02);
  parts.push({ geo: diagonal, color: woodDark });
  return mergeColouredParts(parts);
}

/** Rounded stylised tree: tapered trunk + merged blob canopy (two draw calls total). */
function createTreeGeometries(): { trunk: THREE.BufferGeometry; canopy: THREE.BufferGeometry } {
  const trunkParts: Array<{ geo: THREE.BufferGeometry; color: string }> = [];
  const trunk = new THREE.CylinderGeometry(0.16, 0.3, 2.1, 7);
  trunk.translate(0, 1.05, 0);
  trunkParts.push({ geo: trunk, color: '#7a5a3e' });
  const branch = new THREE.CylinderGeometry(0.07, 0.12, 1.2, 6);
  branch.rotateZ(0.6);
  branch.translate(0.32, 2.15, 0);
  trunkParts.push({ geo: branch, color: '#6d5136' });

  const canopyParts: Array<{ geo: THREE.BufferGeometry; color: string }> = [];
  const greens = ['#4da33c', '#5cb84a', '#3f9434', '#6cc456'];
  const blobs = [
    { x: 0, y: 3.15, z: 0, r: 1.45 },
    { x: -0.95, y: 2.6, z: 0.25, r: 0.95 },
    { x: 0.95, y: 2.7, z: -0.2, r: 1.0 },
    { x: 0.15, y: 2.45, z: 0.85, r: 0.85 },
    { x: -0.2, y: 3.9, z: -0.3, r: 0.9 },
  ];
  blobs.forEach((b, i) => {
    const geo = new THREE.IcosahedronGeometry(b.r, 1);
    geo.scale(1, 0.88, 1);
    geo.translate(b.x, b.y, b.z);
    canopyParts.push({ geo, color: greens[i % greens.length] });
  });
  return { trunk: mergeColouredParts(trunkParts), canopy: mergeColouredParts(canopyParts) };
}

/** Hedgerow blob: squashed icosahedron, instance-coloured in varied greens. */
function createHedgeGeometry(): THREE.BufferGeometry {
  const geo = new THREE.IcosahedronGeometry(0.85, 1);
  geo.scale(1.15, 0.72, 1.5);
  geo.translate(0, 0.5, 0);
  return geo;
}

/** Small stylised sheep: plush white body, dark head and legs, one merged geometry. */
function createSheepGeometry(): THREE.BufferGeometry {
  const parts: Array<{ geo: THREE.BufferGeometry; color: string }> = [];
  const body = new THREE.IcosahedronGeometry(0.42, 1);
  body.scale(1.25, 0.95, 0.9);
  body.translate(0, 0.62, 0);
  parts.push({ geo: body, color: '#f4f1e8' });
  const head = new THREE.IcosahedronGeometry(0.17, 1);
  head.scale(1.15, 0.9, 0.8);
  head.translate(0.55, 0.72, 0);
  parts.push({ geo: head, color: '#4a423c' });
  for (const [lx, lz] of [
    [-0.3, -0.18],
    [-0.3, 0.18],
    [0.3, -0.18],
    [0.3, 0.18],
  ] as const) {
    const leg = new THREE.CylinderGeometry(0.045, 0.04, 0.42, 5);
    leg.translate(lx, 0.21, lz);
    parts.push({ geo: leg, color: '#4a423c' });
  }
  return mergeColouredParts(parts);
}

/**
 * Patchwork-fields canvas texture for the wide ground ribbon: saturated
 * green field parcels separated by darker hedgerow lines, echoing the
 * backdrop's distant fields. Scrolls with distance like the other grounds.
 */
function createFieldTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const fieldGreens = ['#69b83e', '#7cc24a', '#5aa838', '#8ac653', '#64ae3a', '#a8c95a'];
  const cols = 4;
  const rows = 4;
  const cellW = size / cols;
  const cellH = size / rows;
  let seed = 7;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      seed += 1;
      ctx.fillStyle = fieldGreens[Math.floor(seeded(seed) * fieldGreens.length)];
      ctx.fillRect(c * cellW, r * cellH, cellW, cellH);
      // Soft mowing stripes inside each parcel.
      ctx.fillStyle = 'rgba(255,255,255,0.05)';
      for (let s = 0; s < 4; s += 2) {
        ctx.fillRect(c * cellW + (s * cellW) / 4, r * cellH, cellW / 4, cellH);
      }
    }
  }
  // Hedgerow lines between parcels.
  ctx.strokeStyle = '#2f6b2a';
  ctx.lineWidth = 7;
  for (let c = 0; c <= cols; c++) {
    ctx.beginPath();
    ctx.moveTo(c * cellW, 0);
    ctx.lineTo(c * cellW, size);
    ctx.stroke();
  }
  for (let r = 0; r <= rows; r++) {
    ctx.beginPath();
    ctx.moveTo(0, r * cellH);
    ctx.lineTo(size, r * cellH);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = Math.min(8, maxAnisotropy);
  tex.needsUpdate = true;
  return tex;
}

const GROUND_HALF_WIDTH = 220;
const GROUND_REPEAT_X = 10;
const GROUND_REPEAT_Y = 7;

/** Wide ground ribbon following the road curve/elevation (same pattern as other themes). */
function buildGroundGeometry(): THREE.BufferGeometry {
  const vertexCount = (ROAD_SEGMENTS + 1) * 2;
  const positions = new Float32Array(vertexCount * 3);
  const uvs = new Float32Array(vertexCount * 2);
  const indices: number[] = [];
  for (let i = 0; i <= ROAD_SEGMENTS; i++) {
    const t = i / ROAD_SEGMENTS;
    const z = ROAD_Z_NEAR - t * ROAD_Z_SPAN;
    const base = i * 2;
    positions.set([-GROUND_HALF_WIDTH, -0.1, z], base * 3);
    positions.set([GROUND_HALF_WIDTH, -0.1, z], (base + 1) * 3);
    uvs.set([0, t], base * 2);
    uvs.set([1, t], (base + 1) * 2);
    if (i < ROAD_SEGMENTS) {
      const a = base;
      const b = base + 1;
      const c = base + 2;
      const d = base + 3;
      indices.push(a, b, c, b, d, c);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function updateGroundFromRoad(geo: THREE.BufferGeometry, rt: WorldRuntimeState): void {
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i <= ROAD_SEGMENTS; i++) {
    const t = i / ROAD_SEGMENTS;
    const z = ROAD_Z_NEAR - t * ROAD_Z_SPAN;
    sampleRoadAtZ(rt.distance, z, _sample, rt.elevationProfile, rt.workoutElapsedSec, rt.freeRideTerrain);
    const base = i * 2;
    pos.setXYZ(base, _sample.x - GROUND_HALF_WIDTH, _sample.y - 0.1, z);
    pos.setXYZ(base + 1, _sample.x + GROUND_HALF_WIDTH, _sample.y - 0.1, z);
  }
  pos.needsUpdate = true;
}

interface RecycleSeed {
  side: -1 | 1;
  slotZ: number;
  latOffset: number;
  scale: number;
  yaw: number;
}

function makeSeeds(count: number, spacing: number, lat: (i: number) => number): RecycleSeed[] {
  return Array.from({ length: count }, (_, i) => ({
    side: i % 2 === 0 ? 1 : -1,
    slotZ: 14 + i * spacing,
    latOffset: lat(i),
    scale: 0.85 + seeded(i * 3 + 11) * 0.55,
    yaw: seeded(i * 7 + 5) * Math.PI * 2,
  }));
}

export function BranchACountrysideScenery({
  runtimeRef,
  quality,
}: {
  runtimeRef: React.MutableRefObject<WorldRuntimeState>;
  quality: QualityLevel;
}) {
  const gl = useThree((s) => s.gl);
  const size = useThree((s) => s.size);

  const wallCountPerSide = Math.ceil(ROAD_Z_SPAN / COUNTRYSIDE_TUNING.wallSegmentM) + 2;
  const wallCount = wallCountPerSide * 2;
  const gateCount = Math.ceil(ROAD_Z_SPAN / COUNTRYSIDE_TUNING.gateSpacingM) + 1;
  const treeCount = Math.ceil(ROAD_Z_SPAN / COUNTRYSIDE_TUNING.treeSpacingM) + 2;
  const hedgeCount = Math.ceil(ROAD_Z_SPAN / COUNTRYSIDE_TUNING.hedgeSpacingM) + 2;
  const sheepCount = quality === 'low' ? 0 : COUNTRYSIDE_TUNING.sheepCount;

  const backdropRef = useRef<THREE.Mesh>(null);
  const backdropMatRef = useRef<THREE.MeshBasicMaterial>(null);
  const wallRef = useRef<THREE.InstancedMesh>(null);
  const gateRef = useRef<THREE.InstancedMesh>(null);
  const trunkRef = useRef<THREE.InstancedMesh>(null);
  const canopyRef = useRef<THREE.InstancedMesh>(null);
  const hedgeRef = useRef<THREE.InstancedMesh>(null);
  const sheepRef = useRef<THREE.InstancedMesh>(null);
  const liftRef = useRef(0);

  const wallGeo = useMemo(() => createStoneWallSegmentGeometry(), []);
  const gateGeo = useMemo(() => createFieldGateGeometry(), []);
  const treeGeos = useMemo(() => createTreeGeometries(), []);
  const hedgeGeo = useMemo(() => createHedgeGeometry(), []);
  const sheepGeo = useMemo(() => createSheepGeometry(), []);
  const groundGeo = useMemo(() => buildGroundGeometry(), []);
  const fieldTex = useMemo(() => {
    const tex = createFieldTexture(gl.capabilities.getMaxAnisotropy());
    tex.repeat.set(GROUND_REPEAT_X, GROUND_REPEAT_Y);
    return tex;
  }, [gl]);

  const backdropTex = useMemo(() => {
    const tex = new THREE.TextureLoader().load(resolvePublicAssetUrl(BACKDROP_ASSET_PATH));
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = Math.min(8, gl.capabilities.getMaxAnisotropy());
    return tex;
  }, [gl]);

  const gateSeeds = useMemo(
    () => makeSeeds(gateCount, COUNTRYSIDE_TUNING.gateSpacingM, () => COUNTRYSIDE_TUNING.wallOffsetM + 1.9),
    [gateCount]
  );
  const treeSeeds = useMemo(
    () =>
      makeSeeds(treeCount, COUNTRYSIDE_TUNING.treeSpacingM, (i) =>
        ROAD_HALF_WIDTH + 4.5 + seeded(i * 13 + 3) * 13
      ),
    [treeCount]
  );
  const hedgeSeeds = useMemo(
    () =>
      makeSeeds(hedgeCount, COUNTRYSIDE_TUNING.hedgeSpacingM, (i) =>
        COUNTRYSIDE_TUNING.wallOffsetM + 1.1 + seeded(i * 17 + 9) * 1.6
      ),
    [hedgeCount]
  );
  const sheepSeeds = useMemo(
    () =>
      makeSeeds(Math.max(sheepCount, 1), 19, (i) => ROAD_HALF_WIDTH + 7 + seeded(i * 23 + 4) * 16),
    [sheepCount]
  );

  useEffect(
    () => () => {
      wallGeo.dispose();
      gateGeo.dispose();
      treeGeos.trunk.dispose();
      treeGeos.canopy.dispose();
      hedgeGeo.dispose();
      sheepGeo.dispose();
      groundGeo.dispose();
      fieldTex.dispose();
      backdropTex.dispose();
    },
    [wallGeo, gateGeo, treeGeos, hedgeGeo, sheepGeo, groundGeo, fieldTex, backdropTex]
  );

  // Instance colours for hedges (varied greens) set once.
  useEffect(() => {
    if (hedgeRef.current) {
      const greens = ['#3d8a33', '#4da33c', '#357a2c', '#5cb84a'];
      for (let i = 0; i < hedgeCount; i++) {
        hedgeRef.current.setColorAt(i, _color.set(greens[i % greens.length]));
      }
      if (hedgeRef.current.instanceColor) hedgeRef.current.instanceColor.needsUpdate = true;
    }
  }, [hedgeCount]);

  useFrame((state, delta) => {
    const rt = runtimeRef.current;
    const dist = rt.distance;
    const planes = rt.frustumPlanes;
    const useFrustum = rt.frustumReady;
    const stride = rt.sceneryScale < 0.75 ? 2 : 1;

    // --- Painted Branch A backdrop -------------------------------------
    // Static plane far ahead; sized from the viewport aspect so it always
    // covers the screen (ultrawide and portrait included) with cover-crop
    // UVs, so the locked image itself is never altered. It follows camera
    // height/grade gently, like the other themes' horizon elements, so the
    // valley vanishing point stays on the road horizon.
    if (backdropRef.current && backdropMatRef.current) {
      const aspect = Math.max(0.45, size.width / Math.max(1, size.height));
      const distM = COUNTRYSIDE_TUNING.backdropDistanceM;
      const height = 2 * Math.tan(THREE.MathUtils.degToRad(33)) * distM * 1.18;
      const width = height * aspect;
      const mesh = backdropRef.current;
      mesh.scale.set(width, height, 1);
      const targetLift = rt.currentGrade * 120;
      liftRef.current += (targetLift - liftRef.current) * Math.min(1, delta * 3);
      mesh.position.set(
        state.camera.position.x * 0.9,
        state.camera.position.y + liftRef.current,
        -distM
      );
      // Cover-crop: show a centred slice of the 16:10 image matching the
      // viewport aspect, keeping the valley horizon at screen centre height.
      const planeAspect = aspect;
      if (planeAspect >= BACKDROP_IMAGE_ASPECT) {
        const repeatY = BACKDROP_IMAGE_ASPECT / planeAspect;
        backdropTex.repeat.set(1, repeatY);
        const offsetY = THREE.MathUtils.clamp(
          COUNTRYSIDE_TUNING.backdropHorizonV - 0.5 * repeatY,
          0,
          1 - repeatY
        );
        backdropTex.offset.set(0, offsetY);
      } else {
        const repeatX = planeAspect / BACKDROP_IMAGE_ASPECT;
        backdropTex.repeat.set(repeatX, 1);
        backdropTex.offset.set((1 - repeatX) / 2, 0);
      }
      // Weather still reads over the painting: storm/fog tint it down.
      const w = rt.weather.current;
      _color.copy(_white);
      if (w.fogFactor > 0.01) _color.lerp(_fogTint, w.fogFactor * 0.45);
      if (w.stormDarkness > 0.01) _color.lerp(_stormTint, w.stormDarkness * 0.55);
      backdropMatRef.current.color.copy(_color);
    }

    // --- Patchwork field ground ----------------------------------------
    fieldTex.offset.y = computeForwardScrollOffset(dist, GROUND_REPEAT_Y, ROAD_Z_SPAN);
    updateGroundFromRoad(groundGeo, rt);

    // --- Dry-stone walls (both sides, continuous) ----------------------
    if (wallRef.current) {
      const seg = COUNTRYSIDE_TUNING.wallSegmentM;
      const span = wallCountPerSide * seg;
      let vis = 0;
      for (let sideIdx = 0; sideIdx < 2; sideIdx++) {
        const side = sideIdx === 0 ? -1 : 1;
        for (let i = 0; i < wallCountPerSide; i++) {
          const raw = (i * seg - dist) % span;
          const wrapped = raw < 0 ? raw + span : raw;
          const z = ROAD_Z_NEAR + seg - wrapped;
          sampleRoadAtZ(dist, z, _sample, rt.elevationProfile, rt.workoutElapsedSec, rt.freeRideTerrain);
          const cx = _sample.x + side * COUNTRYSIDE_TUNING.wallOffsetM;
          const cy = _sample.y - 0.06;
          if (useFrustum && !isSphereInFrustum(planes, cx, cy + 0.55, z, 3.2)) {
            rt.culledInstances += 1;
            continue;
          }
          _dummy.position.set(cx, cy, z);
          _dummy.rotation.set(Math.atan(_sample.slopeY) * 0.7, Math.atan(_sample.slopeX), 0);
          _dummy.scale.set(1, 1, 1);
          _dummy.updateMatrix();
          wallRef.current.setMatrixAt(vis, _dummy.matrix);
          vis += 1;
        }
      }
      rt.drawnInstances += vis;
      wallRef.current.count = vis;
      wallRef.current.instanceMatrix.needsUpdate = true;
    }

    // --- Recycling instanced foreground (gates, trees, hedges, sheep) --
    const placeRecycled = (
      mesh: THREE.InstancedMesh | null,
      seeds: RecycleSeed[],
      spacing: number,
      yBase: number,
      boundR: number,
      yawMode: 'seed' | 'fence'
    ): number => {
      if (!mesh) return 0;
      const span = seeds.length * spacing;
      let vis = 0;
      for (let i = 0; i < seeds.length; i += stride) {
        const s = seeds[i];
        const raw = (s.slotZ - dist) % span;
        const wrapped = raw < 0 ? raw + span : raw;
        const z = 9 - wrapped;
        if (z - boundR > rt.cameraZ) {
          rt.culledInstances += 1;
          continue;
        }
        sampleRoadAtZ(dist, z, _sample, rt.elevationProfile, rt.workoutElapsedSec, rt.freeRideTerrain);
        const cx = _sample.x + s.side * s.latOffset;
        const cy = _sample.y + yBase;
        if (useFrustum && !isSphereInFrustum(planes, cx, cy + boundR * 0.6, z, boundR)) {
          rt.culledInstances += 1;
          continue;
        }
        _dummy.position.set(cx, cy, z);
        _dummy.rotation.set(
          Math.atan(_sample.slopeY) * 0.5,
          yawMode === 'fence' ? Math.atan(_sample.slopeX) + Math.PI / 2 : s.yaw,
          0
        );
        _dummy.scale.set(s.scale, s.scale, s.scale);
        _dummy.updateMatrix();
        mesh.setMatrixAt(vis, _dummy.matrix);
        vis += 1;
      }
      mesh.count = vis;
      mesh.instanceMatrix.needsUpdate = true;
      rt.drawnInstances += vis;
      return vis;
    };

    placeRecycled(gateRef.current, gateSeeds, COUNTRYSIDE_TUNING.gateSpacingM, -0.05, 2.6, 'fence');
    // Trees: trunk and canopy share transforms; place canopy with the same
    // seeds/stride by running the identical placement on both meshes.
    placeRecycled(trunkRef.current, treeSeeds, COUNTRYSIDE_TUNING.treeSpacingM, -0.08, 3.4, 'seed');
    placeRecycled(canopyRef.current, treeSeeds, COUNTRYSIDE_TUNING.treeSpacingM, -0.08, 3.4, 'seed');
    placeRecycled(hedgeRef.current, hedgeSeeds, COUNTRYSIDE_TUNING.hedgeSpacingM, -0.12, 1.8, 'seed');
    if (sheepCount > 0) {
      placeRecycled(sheepRef.current, sheepSeeds, 19, -0.05, 1.2, 'seed');
    }
  });

  return (
    <group>
      {/* Locked Branch A painted backdrop: one unlit draw call, true colours */}
      <mesh ref={backdropRef} frustumCulled={false} renderOrder={-10}>
        <planeGeometry args={[1, 1]} />
        <meshBasicMaterial
          ref={backdropMatRef}
          map={backdropTex}
          fog={false}
          toneMapped={false}
          depthWrite={false}
        />
      </mesh>

      {/* Patchwork field ground ribbon */}
      <mesh geometry={groundGeo} frustumCulled={false}>
        <meshStandardMaterial map={fieldTex} roughness={1} metalness={0} />
      </mesh>

      {/* Dry-stone walls */}
      <instancedMesh ref={wallRef} args={[wallGeo, undefined, wallCount]} frustumCulled={false}>
        <meshStandardMaterial vertexColors roughness={1} metalness={0} flatShading />
      </instancedMesh>

      {/* Wooden field gates */}
      <instancedMesh ref={gateRef} args={[gateGeo, undefined, gateCount]} frustumCulled={false}>
        <meshStandardMaterial vertexColors roughness={0.9} metalness={0} />
      </instancedMesh>

      {/* Rounded stylised trees */}
      <instancedMesh ref={trunkRef} args={[treeGeos.trunk, undefined, treeCount]} frustumCulled={false}>
        <meshStandardMaterial vertexColors roughness={1} metalness={0} flatShading />
      </instancedMesh>
      <instancedMesh ref={canopyRef} args={[treeGeos.canopy, undefined, treeCount]} frustumCulled={false}>
        <meshStandardMaterial vertexColors roughness={1} metalness={0} flatShading />
      </instancedMesh>

      {/* Hedgerows */}
      <instancedMesh ref={hedgeRef} args={[hedgeGeo, undefined, hedgeCount]} frustumCulled={false}>
        <meshStandardMaterial color="#ffffff" roughness={1} metalness={0} flatShading />
      </instancedMesh>

      {/* Sheep in the fields */}
      {sheepCount > 0 && (
        <instancedMesh ref={sheepRef} args={[sheepGeo, undefined, sheepCount]} frustumCulled={false}>
          <meshStandardMaterial vertexColors roughness={1} metalness={0} flatShading />
        </instancedMesh>
      )}
    </group>
  );
}
