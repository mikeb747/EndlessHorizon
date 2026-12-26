import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  computeCrossMonorailTrainX,
  computeParallelMonorailTrainZ,
  MONORAIL_CROSS_VIADUCT_SPACING_M,
  MONORAIL_CROSS_VIADUCT_Y,
  MONORAIL_PARALLEL_LATERAL_X,
  MONORAIL_PARALLEL_Y,
} from './cityArchitecture';
import { isAabbInFrustum } from './frustumCuller';
import {
  computeRoadSegmentZ,
  NEON_CITY_SIDEWALK_HEIGHT,
  ROAD_SEGMENTS,
  ROAD_Z_FAR,
  ROAD_Z_NEAR,
  RoadSample,
  sampleRoadAtZ,
  WorldRuntimeState,
} from './roadMath';

export type MonorailThemeVariant = 'classic' | 'night-skyline' | 'morning-city';

interface OverheadMonorailProps {
  runtimeRef: React.MutableRefObject<WorldRuntimeState>;
  variant: MonorailThemeVariant;
  neonEmissionScale: number;
}

const SEGMENTS = ROAD_SEGMENTS;
const BEAM_Z = new Float32Array(SEGMENTS + 1);
for (let i = 0; i <= SEGMENTS; i++) {
  BEAM_Z[i] = computeRoadSegmentZ(i, SEGMENTS, ROAD_Z_NEAR, ROAD_Z_FAR);
}

const _sample: RoadSample = { x: 0, y: 0, slopeX: 0, slopeY: 0 };
const _dummy = new THREE.Object3D();
const _centerX = new Float32Array(SEGMENTS + 1);
const _centerY = new Float32Array(SEGMENTS + 1);

const PYLON_COUNT = 12;
const PYLON_STEP_M = 24;
const PYLON_SPAN_M = PYLON_COUNT * PYLON_STEP_M; // 288m
const PARALLEL_CAR_OFFSETS = [-10.8, -3.6, 3.6, 10.8] as const;
const CROSS_SLOTS = [0, 1] as const;

function mergeSimpleParts(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const normalized = parts.map((g) => {
    const ni = g.index ? g.toNonIndexed() : g.clone();
    if (!ni.attributes.normal) ni.computeVertexNormals();
    if (ni.attributes.uv) ni.deleteAttribute('uv');
    return ni;
  });
  const merged = mergeGeometries(normalized, false);
  parts.forEach((g) => g.dispose());
  normalized.forEach((g) => g.dispose());
  if (!merged) {
    throw new Error('Failed to merge monorail geometry');
  }
  merged.computeVertexNormals();
  return merged;
}

/**
 * Dynamic curved box-beam ribbon geometry following the elevated parallel monorail spline.
 * 4 vertices per row forming left wall, underside, and right wall (visible from below/side).
 */
function buildMonorailBeamGeometry(): THREE.BufferGeometry {
  const vertsPerRow = 4;
  const count = (SEGMENTS + 1) * vertsPerRow;
  const positions = new Float32Array(count * 3);
  const normals = new Float32Array(count * 3);
  const indices: number[] = [];

  for (let i = 0; i <= SEGMENTS; i++) {
    const bv = i * vertsPerRow;
    // 0: inner-top, 1: inner-bottom, 2: outer-bottom, 3: outer-top
    normals[(bv + 0) * 3 + 0] = 0.9;
    normals[(bv + 0) * 3 + 1] = 0.4;
    normals[(bv + 1) * 3 + 0] = 0.45;
    normals[(bv + 1) * 3 + 1] = -0.88;
    normals[(bv + 2) * 3 + 0] = -0.45;
    normals[(bv + 2) * 3 + 1] = -0.88;
    normals[(bv + 3) * 3 + 0] = -0.9;
    normals[(bv + 3) * 3 + 1] = 0.4;

    if (i < SEGMENTS) {
      const nb = (i + 1) * vertsPerRow;
      for (let q = 0; q < 3; q++) {
        indices.push(bv + q, nb + q, bv + q + 1, bv + q + 1, nb + q, nb + q + 1);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setIndex(indices);
  return geo;
}

/**
 * Slim glowing neon guide-rail strip running cleanly along the underside of the monorail beam.
 */
function buildMonorailUnderstripGeometry(): THREE.BufferGeometry {
  const count = (SEGMENTS + 1) * 2;
  const positions = new Float32Array(count * 3);
  const normals = new Float32Array(count * 3);
  const indices: number[] = [];

  for (let i = 0; i <= SEGMENTS; i++) {
    normals[i * 6 + 1] = -1;
    normals[i * 6 + 4] = -1;
    if (i < SEGMENTS) {
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setIndex(indices);
  return geo;
}

function updateMonorailRibbons(
  beamGeo: THREE.BufferGeometry,
  stripGeo: THREE.BufferGeometry
): void {
  const beamPos = beamGeo.attributes.position as THREE.BufferAttribute;
  const bArr = beamPos.array as Float32Array;
  const stripPos = stripGeo.attributes.position as THREE.BufferAttribute;
  const sArr = stripPos.array as Float32Array;

  const halfW = 0.62;
  const beamTop = MONORAIL_PARALLEL_Y + 0.12;
  const beamBot = MONORAIL_PARALLEL_Y - 0.82;
  const stripY = beamBot - 0.04;
  const stripHalfW = 0.16;

  for (let i = 0; i <= SEGMENTS; i++) {
    const cx = _centerX[i] + MONORAIL_PARALLEL_LATERAL_X;
    const cy = _centerY[i];
    const z = BEAM_Z[i];

    const bi = i * 12;
    // 0: inner (+X) top
    bArr[bi + 0] = cx + halfW;
    bArr[bi + 1] = cy + beamTop;
    bArr[bi + 2] = z;
    // 1: inner (+X) bottom
    bArr[bi + 3] = cx + halfW * 0.78;
    bArr[bi + 4] = cy + beamBot;
    bArr[bi + 5] = z;
    // 2: outer (-X) bottom
    bArr[bi + 6] = cx - halfW * 0.78;
    bArr[bi + 7] = cy + beamBot;
    bArr[bi + 8] = z;
    // 3: outer (-X) top
    bArr[bi + 9] = cx - halfW;
    bArr[bi + 10] = cy + beamTop;
    bArr[bi + 11] = z;

    const si = i * 6;
    sArr[si + 0] = cx + stripHalfW;
    sArr[si + 1] = cy + stripY;
    sArr[si + 2] = z;
    sArr[si + 3] = cx - stripHalfW;
    sArr[si + 4] = cy + stripY;
    sArr[si + 5] = z;
  }

  beamPos.needsUpdate = true;
  stripPos.needsUpdate = true;
}

/**
 * Sculpted cantilevered architectural monorail support pylon (bottom-pivoted at y=0,
 * reaches up to support the beam underside at y = MONORAIL_PARALLEL_Y - 0.82).
 */
function createMonorailPylonGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const totalH = MONORAIL_PARALLEL_Y - 0.82 - NEON_CITY_SIDEWALK_HEIGHT;

  // Heavy beveled base plinth seated flush on the raised sidewalk
  const base = new THREE.BoxGeometry(1.15, 0.9, 1.35);
  base.translate(0, 0.45, 0);
  parts.push(base);

  // Tapered main concrete/steel column
  const col = new THREE.CylinderGeometry(0.42, 0.56, totalH - 1.4, 6);
  col.translate(0, 0.9 + (totalH - 1.4) * 0.5, 0);
  parts.push(col);

  // Flared Y-capital cradle head locking into the guideway beam
  const cap = new THREE.BoxGeometry(1.65, 0.75, 1.15);
  cap.translate(0, totalH - 0.25, 0);
  parts.push(cap);

  // Angled side gusset ribs
  const ribL = new THREE.BoxGeometry(0.28, 1.45, 0.75);
  ribL.rotateZ(-0.38);
  ribL.translate(-0.52, totalH - 0.95, 0);
  parts.push(ribL);

  const ribR = new THREE.BoxGeometry(0.28, 1.45, 0.75);
  ribR.rotateZ(0.38);
  ribR.translate(0.52, totalH - 0.95, 0);
  parts.push(ribR);

  return mergeSimpleParts(parts);
}

/**
 * Overhead Monorail system for Neon City worlds:
 * 1) Continuous spline-following elevated boulevard monorail guideway + Y-pylons along left sidewalk
 * 2) Animated 4-car articulated sleek neon monorail train curving smoothly along the boulevard beam
 * 3) Periodic high-clearance cross-avenue monorail viaducts (y=13.8m) with a bullet train gliding overhead
 */
export function OverheadMonorail({
  runtimeRef,
  variant,
  neonEmissionScale,
}: OverheadMonorailProps) {
  const isMorning = variant === 'morning-city';
  const isNightSkyline = variant === 'night-skyline';

  const pylonRef = useRef<THREE.InstancedMesh>(null);
  const parallelCarRefs = useRef<Array<THREE.Group | null>>([]);
  const crossGroupRefs = useRef<Array<THREE.Group | null>>([]);
  const crossTrainRefs = useRef<Array<THREE.Group | null>>([]);

  const beamGeo = useMemo(() => buildMonorailBeamGeometry(), []);
  const stripGeo = useMemo(() => buildMonorailUnderstripGeometry(), []);
  const pylonGeo = useMemo(() => createMonorailPylonGeometry(), []);

  useEffect(() => {
    return () => {
      beamGeo.dispose();
      stripGeo.dispose();
      pylonGeo.dispose();
    };
  }, [beamGeo, stripGeo, pylonGeo]);

  const beamColor = isMorning ? '#49475c' : isNightSkyline ? '#243456' : '#1b1536';
  const railNeonHex = isMorning ? '#ffd978' : isNightSkyline ? '#4ceeff' : '#00f0ff';
  const accentNeonHex = isMorning ? '#ff8b52' : '#ff3ac8';
  const trainHullHex = isMorning ? '#2c3046' : '#131932';

  useFrame((state) => {
    const rt = runtimeRef.current;
    const dist = rt.distance;
    const t = state.clock.elapsedTime;

    // 1) Sample road centerline once for the continuous elevated boulevard monorail beam
    for (let i = 0; i <= SEGMENTS; i++) {
      const z = BEAM_Z[i];
      sampleRoadAtZ(
        dist,
        z,
        _sample,
        rt.elevationProfile,
        rt.workoutElapsedSec,
        rt.freeRideTerrain,
        rt
      );
      _centerX[i] = _sample.x;
      _centerY[i] = _sample.y;
    }
    updateMonorailRibbons(beamGeo, stripGeo);

    // 2) Frustum-culled cantilevered Y-pylons anchored on the left sidewalk promenade
    const planes = rt.frustumPlanes;
    const useFrustum = rt.frustumReady;
    if (pylonRef.current) {
      let vis = 0;
      for (let i = 0; i < PYLON_COUNT; i++) {
        const slotZ = i * PYLON_STEP_M + 10;
        const raw = (slotZ - dist) % PYLON_SPAN_M;
        const wrapped = raw < 0 ? raw + PYLON_SPAN_M : raw;
        const z = 8 - wrapped;
        if (z - 1.5 > rt.cameraZ) continue;

        sampleRoadAtZ(
          dist,
          z,
          _sample,
          rt.elevationProfile,
          rt.workoutElapsedSec,
          rt.freeRideTerrain,
          rt
        );
        const px = _sample.x + MONORAIL_PARALLEL_LATERAL_X;
        const py = _sample.y + NEON_CITY_SIDEWALK_HEIGHT - 0.05;
        if (useFrustum && !isAabbInFrustum(planes, px, py + 5.5, z, 1.4, 6.0, 1.4)) {
          rt.culledInstances += 1;
          continue;
        }
        _dummy.position.set(px, py, z);
        _dummy.rotation.set(0, -Math.atan(_sample.slopeX), 0);
        _dummy.scale.set(1, 1, 1);
        _dummy.updateMatrix();
        pylonRef.current.setMatrixAt(vis, _dummy.matrix);
        vis += 1;
      }
      rt.drawnInstances += vis;
      pylonRef.current.count = vis;
      pylonRef.current.instanceMatrix.needsUpdate = true;
    }

    // 3) Articulated 4-car neon monorail train curving smoothly along the elevated beam
    const leadZ = computeParallelMonorailTrainZ(t, dist);
    for (let c = 0; c < PARALLEL_CAR_OFFSETS.length; c++) {
      const car = parallelCarRefs.current[c];
      if (!car) continue;
      const cz = leadZ + PARALLEL_CAR_OFFSETS[c];
      const inRange = cz > ROAD_Z_FAR + 6 && cz < rt.cameraZ + 12;
      car.visible = inRange;
      if (!inRange) continue;

      sampleRoadAtZ(
        dist,
        cz,
        _sample,
        rt.elevationProfile,
        rt.workoutElapsedSec,
        rt.freeRideTerrain,
        rt
      );
      car.position.set(
        _sample.x + MONORAIL_PARALLEL_LATERAL_X,
        _sample.y + MONORAIL_PARALLEL_Y + 0.95,
        cz
      );
      car.rotation.set(Math.atan(_sample.slopeY), -Math.atan(_sample.slopeX), 0);
    }

    // 4) Periodic high-clearance cross-avenue monorail viaducts + lateral gliding bullet trains
    const crossSpan = CROSS_SLOTS.length * MONORAIL_CROSS_VIADUCT_SPACING_M;
    for (let s = 0; s < CROSS_SLOTS.length; s++) {
      const group = crossGroupRefs.current[s];
      if (!group) continue;
      const slotZ = s * MONORAIL_CROSS_VIADUCT_SPACING_M + 95;
      const raw = (slotZ - dist) % crossSpan;
      const wrapped = raw < 0 ? raw + crossSpan : raw;
      const z = 12 - wrapped;
      const visible = z > ROAD_Z_FAR + 8 && z < rt.cameraZ + 14;
      group.visible = visible;
      if (!visible) continue;

      sampleRoadAtZ(
        dist,
        z,
        _sample,
        rt.elevationProfile,
        rt.workoutElapsedSec,
        rt.freeRideTerrain,
        rt
      );
      group.position.set(_sample.x, _sample.y, z);
      group.rotation.set(0, -Math.atan(_sample.slopeX) * 0.85, 0);

      const train = crossTrainRefs.current[s];
      if (train) {
        train.position.x = computeCrossMonorailTrainX(t, s);
      }
    }
  });

  const emScale = Math.max(0.35, neonEmissionScale);

  return (
    <group>
      {/* Continuous curved elevated boulevard monorail guideway beam (matte concrete/steel) */}
      <mesh geometry={beamGeo} frustumCulled={false}>
        <meshStandardMaterial color={beamColor} roughness={0.92} metalness={0.08} />
      </mesh>
      <mesh geometry={stripGeo} frustumCulled={false}>
        <meshBasicMaterial color={railNeonHex} toneMapped={false} />
      </mesh>

      {/* Instanced sculpted Y-pylons along left boulevard sidewalk */}
      <instancedMesh ref={pylonRef} args={[pylonGeo, undefined, PYLON_COUNT]} frustumCulled={false}>
        <meshStandardMaterial color={beamColor} roughness={0.95} metalness={0.05} />
      </instancedMesh>

      {/* Articulated 4-car sleek futuristic monorail train gliding along the parallel beam */}
      {PARALLEL_CAR_OFFSETS.map((_, idx) => {
        const isFront = idx === PARALLEL_CAR_OFFSETS.length - 1;
        const isRear = idx === 0;
        return (
          <group
            key={idx}
            ref={(el) => {
              parallelCarRefs.current[idx] = el;
            }}
          >
            {/* Aerodynamic coach hull */}
            <mesh>
              <boxGeometry args={[1.72, 1.85, 6.7]} />
              <meshStandardMaterial
                color={trainHullHex}
                roughness={0.38}
                metalness={0.55}
              />
            </mesh>
            {/* Roofline fairing */}
            <mesh position={[0, 1.02, 0]}>
              <boxGeometry args={[1.38, 0.24, 6.3]} />
              <meshStandardMaterial color={beamColor} roughness={0.65} metalness={0.35} />
            </mesh>
            {/* Glowing panoramic passenger windows flush along both sides (length along Z) */}
            <mesh position={[0.88, 0.16, 0]}>
              <boxGeometry args={[0.05, 0.68, 5.9]} />
              <meshBasicMaterial color={railNeonHex} toneMapped={false} />
            </mesh>
            <mesh position={[-0.88, 0.16, 0]}>
              <boxGeometry args={[0.05, 0.68, 5.9]} />
              <meshBasicMaterial color={railNeonHex} toneMapped={false} />
            </mesh>
            {/* Lower neon transit stripes along both sides */}
            <mesh position={[0.88, -0.45, 0]}>
              <boxGeometry args={[0.05, 0.14, 6.45]} />
              <meshBasicMaterial color={accentNeonHex} toneMapped={false} />
            </mesh>
            <mesh position={[-0.88, -0.45, 0]}>
              <boxGeometry args={[0.05, 0.14, 6.45]} />
              <meshBasicMaterial color={accentNeonHex} toneMapped={false} />
            </mesh>
            {/* Nose headlight / tail light beacons */}
            {isFront && (
              <mesh position={[0, -0.1, 3.38]}>
                <boxGeometry args={[1.3, 0.34, 0.08]} />
                <meshBasicMaterial color="#e8fcff" toneMapped={false} />
              </mesh>
            )}
            {isRear && (
              <mesh position={[0, -0.1, -3.38]}>
                <boxGeometry args={[1.3, 0.34, 0.08]} />
                <meshBasicMaterial color="#ff3a9e" toneMapped={false} />
              </mesh>
            )}
          </group>
        );
      })}

      {/* Periodic Cross-Avenue Elevated Monorail Overpasses with lateral gliding bullet trains */}
      {CROSS_SLOTS.map((slot) => (
        <group
          key={slot}
          ref={(el) => {
            crossGroupRefs.current[slot] = el;
          }}
          visible={false}
        >
          {/* Twin architectural portal piers seated behind both sidewalks (clear of road) */}
          <mesh position={[-11.4, MONORAIL_CROSS_VIADUCT_Y * 0.5 - 1, 0]}>
            <boxGeometry args={[1.8, MONORAIL_CROSS_VIADUCT_Y + 2, 2.2]} />
            <meshStandardMaterial color={beamColor} roughness={0.96} metalness={0.04} />
          </mesh>
          <mesh position={[11.4, MONORAIL_CROSS_VIADUCT_Y * 0.5 - 1, 0]}>
            <boxGeometry args={[1.8, MONORAIL_CROSS_VIADUCT_Y + 2, 2.2]} />
            <meshStandardMaterial color={beamColor} roughness={0.96} metalness={0.04} />
          </mesh>

          {/* Elevated cross-boulevard viaduct box-girder deck spanning wide across the skyline */}
          <mesh position={[0, MONORAIL_CROSS_VIADUCT_Y, 0]}>
            <boxGeometry args={[150, 1.35, 2.4]} />
            <meshStandardMaterial color={beamColor} roughness={0.94} metalness={0.06} />
          </mesh>
          {/* Glowing neon clearance edge strips on front & back of the skybridge girder */}
          <mesh position={[0, MONORAIL_CROSS_VIADUCT_Y - 0.55, 1.24]}>
            <boxGeometry args={[148, 0.16, 0.08]} />
            <meshStandardMaterial
              color={railNeonHex}
              emissive={railNeonHex}
              emissiveIntensity={1.6 * emScale}
              toneMapped={false}
            />
          </mesh>
          <mesh position={[0, MONORAIL_CROSS_VIADUCT_Y + 0.58, 1.24]}>
            <boxGeometry args={[148, 0.12, 0.08]} />
            <meshStandardMaterial
              color={accentNeonHex}
              emissive={accentNeonHex}
              emissiveIntensity={1.2 * emScale}
              toneMapped={false}
            />
          </mesh>

          {/* Animated 3-car bullet monorail zipping laterally across the skybridge overhead */}
          <group
            ref={(el) => {
              crossTrainRefs.current[slot] = el;
            }}
            position={[0, MONORAIL_CROSS_VIADUCT_Y + 1.55, 0]}
          >
            {[-7.4, 0, 7.4].map((cx, cIdx) => (
              <group key={cIdx} position={[cx, 0, 0]}>
                <mesh>
                  <boxGeometry args={[6.9, 1.85, 1.8]} />
                  <meshStandardMaterial
                    color={trainHullHex}
                    roughness={0.36}
                    metalness={0.55}
                  />
                </mesh>
                {/* Glowing passenger window bands visible on both sides of the skybridge */}
                <mesh position={[0, 0.16, 0.93]}>
                  <boxGeometry args={[6.1, 0.62, 0.06]} />
                  <meshBasicMaterial color={railNeonHex} toneMapped={false} />
                </mesh>
                <mesh position={[0, 0.16, -0.93]}>
                  <boxGeometry args={[6.1, 0.62, 0.06]} />
                  <meshBasicMaterial color={railNeonHex} toneMapped={false} />
                </mesh>
                <mesh position={[0, -0.45, 0.93]}>
                  <boxGeometry args={[6.5, 0.14, 0.06]} />
                  <meshBasicMaterial color={accentNeonHex} toneMapped={false} />
                </mesh>
                <mesh position={[0, -0.45, -0.93]}>
                  <boxGeometry args={[6.5, 0.14, 0.06]} />
                  <meshBasicMaterial color={accentNeonHex} toneMapped={false} />
                </mesh>
              </group>
            ))}
          </group>
        </group>
      ))}
    </group>
  );
}
