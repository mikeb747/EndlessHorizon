import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import {
  computeRoadBankLift,
  REF_ROAD_SPEED_MPS,
  ROAD_HALF_WIDTH,
  RoadSample,
  sampleRoadAtZ,
  sampleRoadBankAtZ,
  WorldRuntimeState,
} from './roadMath';
import {
  computeVisibleStepGates,
  createVisibleStepGateBuffer,
  extractWorkoutStepBoundaryTimes,
  MAX_VISIBLE_STEP_GATES,
  StepBoundaryLike,
} from './stepGateMath';

interface WorkoutStepGatesProps {
  runtimeRef: React.MutableRefObject<WorldRuntimeState>;
  steps: readonly StepBoundaryLike[];
  totalDurationSec: number;
}

const _sample: RoadSample = { x: 0, y: 0, slopeX: 0, slopeY: 0 };

// Outer purple-magenta triangular portal dimensions
const OUTER_HALF_W = ROAD_HALF_WIDTH + 0.85; // 4.55m -> spans comfortably outside road curbs
const OUTER_APEX_Y = 7.75;
const OUTER_Z = 0.22;
const OUTER_LEG_LEN = Math.hypot(OUTER_HALF_W, OUTER_APEX_Y);
const OUTER_LEG_TILT = Math.atan2(OUTER_HALF_W, OUTER_APEX_Y); // angle from vertical

// Inner recessed electric cyan-blue triangular portal dimensions
const INNER_HALF_W = ROAD_HALF_WIDTH + 0.08; // 3.78m -> aligns cleanly with road curb rails
const INNER_APEX_Y = 6.32;
const INNER_Z = -0.34;
const INNER_BASE_Y = 0.05;
const INNER_LEG_LEN = Math.hypot(INNER_HALF_W, INNER_APEX_Y - INNER_BASE_Y);
const INNER_LEG_TILT = Math.atan2(INNER_HALF_W, INNER_APEX_Y - INNER_BASE_Y);

// Structural depth-bridge vectors connecting outer purple frame to inner cyan frame
const CORNER_BRIDGE_DX = OUTER_HALF_W - INNER_HALF_W;
const CORNER_BRIDGE_DZ = OUTER_Z - INNER_Z;
const CORNER_BRIDGE_LEN = Math.hypot(CORNER_BRIDGE_DX, CORNER_BRIDGE_DZ);
const CORNER_BRIDGE_YAW = Math.atan2(CORNER_BRIDGE_DX, CORNER_BRIDGE_DZ);

const APEX_BRIDGE_DY = OUTER_APEX_Y - INNER_APEX_Y;
const APEX_BRIDGE_DZ = OUTER_Z - INNER_Z;
const APEX_BRIDGE_LEN = Math.hypot(APEX_BRIDGE_DY, APEX_BRIDGE_DZ);
const APEX_BRIDGE_PITCH = Math.atan2(APEX_BRIDGE_DZ, APEX_BRIDGE_DY);

/**
 * Generates a soft Gaussian neon halo texture for additive ribbon aura planes so
 * both the purple and electric-blue triangular tubes radiate rich bloom glow even
 * when post-processing Bloom is disabled or on software WebGL.
 */
function createNeonHaloTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 64;
  const ctx = canvas.getContext('2d')!;

  const grad = ctx.createLinearGradient(0, 0, 128, 0);
  grad.addColorStop(0.0, 'rgba(255,255,255,0.0)');
  grad.addColorStop(0.24, 'rgba(255,255,255,0.18)');
  grad.addColorStop(0.42, 'rgba(255,255,255,0.68)');
  grad.addColorStop(0.5, 'rgba(255,255,255,1.0)');
  grad.addColorStop(0.58, 'rgba(255,255,255,0.68)');
  grad.addColorStop(0.76, 'rgba(255,255,255,0.18)');
  grad.addColorStop(1.0, 'rgba(255,255,255,0.0)');

  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 64);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates a soft radial ground reflection glow wash placed just above the road
 * beneath the gate base corners and cyan threshold beam to complement the GPU
 * wet-asphalt specular reflections in NeonRoad.tsx.
 */
function createGateFloorGlowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, 512, 256);

  // Cyan horizontal floor beam glow across the road center
  const cyanGrad = ctx.createLinearGradient(0, 0, 0, 256);
  cyanGrad.addColorStop(0.0, 'rgba(0, 224, 255, 0.0)');
  cyanGrad.addColorStop(0.32, 'rgba(0, 224, 255, 0.16)');
  cyanGrad.addColorStop(0.48, 'rgba(130, 248, 255, 0.65)');
  cyanGrad.addColorStop(0.62, 'rgba(0, 210, 255, 0.20)');
  cyanGrad.addColorStop(1.0, 'rgba(0, 210, 255, 0.0)');
  ctx.fillStyle = cyanGrad;
  ctx.fillRect(46, 0, 420, 256);

  // Left & right vivid magenta-purple foot reflection flares
  const drawFootFlare = (cx: number, cy: number, rx: number, ry: number, color: string) => {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(1, ry / rx);
    const g = ctx.createRadialGradient(0, 0, 2, 0, 0, rx);
    g.addColorStop(0.0, color);
    g.addColorStop(0.42, 'rgba(236, 56, 255, 0.48)');
    g.addColorStop(1.0, 'rgba(180, 30, 255, 0.0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, rx, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  };

  drawFootFlare(58, 128, 72, 118, 'rgba(255, 195, 255, 0.92)');
  drawFootFlare(454, 128, 72, 118, 'rgba(255, 195, 255, 0.92)');

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

interface GateSharedResources {
  haloTex: THREE.CanvasTexture;
  floorGlowTex: THREE.CanvasTexture;
  geos: {
    outerHousing: THREE.BoxGeometry;
    outerTube: THREE.BoxGeometry;
    outerCore: THREE.BoxGeometry;
    outerHalo: THREE.PlaneGeometry;
    outerApexCap: THREE.ConeGeometry;
    stanchionBase: THREE.BoxGeometry;
    innerHousing: THREE.BoxGeometry;
    innerTube: THREE.BoxGeometry;
    innerCore: THREE.BoxGeometry;
    innerHalo: THREE.PlaneGeometry;
    innerApexCap: THREE.ConeGeometry;
    cornerBridge: THREE.BoxGeometry;
    apexBridge: THREE.BoxGeometry;
    floorBeam: THREE.BoxGeometry;
    floorBeamCore: THREE.BoxGeometry;
    floorGlowPlane: THREE.PlaneGeometry;
  };
  mats: {
    obsidianMetal: THREE.MeshStandardMaterial;
    trimMetal: THREE.MeshStandardMaterial;
    purpleTube: THREE.MeshStandardMaterial;
    purpleCore: THREE.MeshBasicMaterial;
    purpleHalo: THREE.MeshBasicMaterial;
    cyanTube: THREE.MeshStandardMaterial;
    cyanCore: THREE.MeshBasicMaterial;
    cyanHalo: THREE.MeshBasicMaterial;
    floorGlow: THREE.MeshBasicMaterial;
  };
}

function createGateSharedResources(): GateSharedResources {
  const haloTex = createNeonHaloTexture();
  const floorGlowTex = createGateFloorGlowTexture();

  const geos = {
    outerHousing: new THREE.BoxGeometry(0.24, OUTER_LEG_LEN + 0.14, 0.24),
    outerTube: new THREE.BoxGeometry(0.165, OUTER_LEG_LEN + 0.08, 0.145),
    outerCore: new THREE.BoxGeometry(0.065, OUTER_LEG_LEN + 0.06, 0.055),
    outerHalo: new THREE.PlaneGeometry(1.45, OUTER_LEG_LEN + 0.6),
    outerApexCap: new THREE.ConeGeometry(0.26, 0.42, 4),
    stanchionBase: new THREE.BoxGeometry(0.56, 0.34, 0.72),

    innerHousing: new THREE.BoxGeometry(0.18, INNER_LEG_LEN + 0.1, 0.18),
    innerTube: new THREE.BoxGeometry(0.135, INNER_LEG_LEN + 0.06, 0.12),
    innerCore: new THREE.BoxGeometry(0.055, INNER_LEG_LEN + 0.04, 0.048),
    innerHalo: new THREE.PlaneGeometry(1.18, INNER_LEG_LEN + 0.45),
    innerApexCap: new THREE.ConeGeometry(0.2, 0.32, 4),

    cornerBridge: new THREE.BoxGeometry(0.14, 0.16, CORNER_BRIDGE_LEN + 0.06),
    apexBridge: new THREE.BoxGeometry(0.14, APEX_BRIDGE_LEN + 0.06, 0.14),

    floorBeam: new THREE.BoxGeometry(INNER_HALF_W * 2 + 0.12, 0.055, 0.13),
    floorBeamCore: new THREE.BoxGeometry(INNER_HALF_W * 2 + 0.06, 0.03, 0.06),
    floorGlowPlane: new THREE.PlaneGeometry(OUTER_HALF_W * 2 + 0.8, 7.2),
  };

  const mats = {
    obsidianMetal: new THREE.MeshStandardMaterial({
      color: '#120d26',
      emissive: '#220e42',
      emissiveIntensity: 0.45,
      roughness: 0.34,
      metalness: 0.76,
    }),
    trimMetal: new THREE.MeshStandardMaterial({
      color: '#1b1a34',
      emissive: '#0e2040',
      emissiveIntensity: 0.4,
      roughness: 0.42,
      metalness: 0.68,
    }),
    purpleTube: new THREE.MeshStandardMaterial({
      color: '#f242ff',
      emissive: '#dc24ff',
      emissiveIntensity: 3.4,
      roughness: 0.12,
      metalness: 0.1,
      toneMapped: false,
    }),
    purpleCore: new THREE.MeshBasicMaterial({
      color: '#ffe8ff',
      toneMapped: false,
    }),
    purpleHalo: new THREE.MeshBasicMaterial({
      color: '#d828ff',
      map: haloTex,
      transparent: true,
      opacity: 0.52,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      toneMapped: false,
    }),
    cyanTube: new THREE.MeshStandardMaterial({
      color: '#34e8ff',
      emissive: '#00bfff',
      emissiveIntensity: 3.4,
      roughness: 0.12,
      metalness: 0.1,
      toneMapped: false,
    }),
    cyanCore: new THREE.MeshBasicMaterial({
      color: '#ecfeff',
      toneMapped: false,
    }),
    cyanHalo: new THREE.MeshBasicMaterial({
      color: '#10c8ff',
      map: haloTex,
      transparent: true,
      opacity: 0.52,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      toneMapped: false,
    }),
    floorGlow: new THREE.MeshBasicMaterial({
      map: floorGlowTex,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
      toneMapped: false,
    }),
  };

  return { haloTex, floorGlowTex, geos, mats };
}

function TriangularNeonGateMesh({ res }: { res: GateSharedResources }) {
  const outerMidX = OUTER_HALF_W * 0.5;
  const outerMidY = OUTER_APEX_Y * 0.5;
  const innerMidX = INNER_HALF_W * 0.5;
  const innerMidY = (INNER_APEX_Y + INNER_BASE_Y) * 0.5;

  const cornerMidX = (OUTER_HALF_W + INNER_HALF_W) * 0.5;
  const cornerMidZ = (OUTER_Z + INNER_Z) * 0.5;
  const apexMidY = (OUTER_APEX_Y + INNER_APEX_Y) * 0.5;
  const apexMidZ = (OUTER_Z + INNER_Z) * 0.5;

  return (
    <group>
      {/* 1. Grounded dark obsidian corner stanchions anchored flush at both road curbs */}
      <mesh
        geometry={res.geos.stanchionBase}
        material={res.mats.obsidianMetal}
        position={[-OUTER_HALF_W, 0.08, OUTER_Z - 0.14]}
      />
      <mesh
        geometry={res.geos.stanchionBase}
        material={res.mats.obsidianMetal}
        position={[OUTER_HALF_W, 0.08, OUTER_Z - 0.14]}
      />

      {/* 2. Outer Purple-Magenta Triangle: Left sloped leg (housing + neon + hot core + halo) */}
      <group
        position={[-outerMidX, outerMidY, OUTER_Z]}
        rotation={[0, 0, -OUTER_LEG_TILT]}
      >
        <mesh
          geometry={res.geos.outerHousing}
          material={res.mats.obsidianMetal}
          position={[-0.08, 0, -0.07]}
        />
        <mesh
          geometry={res.geos.outerTube}
          material={res.mats.purpleTube}
          position={[0.02, 0, 0.03]}
        />
        <mesh
          geometry={res.geos.outerCore}
          material={res.mats.purpleCore}
          position={[0.04, 0, 0.08]}
        />
        <mesh
          geometry={res.geos.outerHalo}
          material={res.mats.purpleHalo}
          position={[0.02, 0, 0.04]}
        />
      </group>

      {/* 3. Outer Purple-Magenta Triangle: Right sloped leg */}
      <group
        position={[outerMidX, outerMidY, OUTER_Z]}
        rotation={[0, 0, OUTER_LEG_TILT]}
      >
        <mesh
          geometry={res.geos.outerHousing}
          material={res.mats.obsidianMetal}
          position={[0.08, 0, -0.07]}
        />
        <mesh
          geometry={res.geos.outerTube}
          material={res.mats.purpleTube}
          position={[-0.02, 0, 0.03]}
        />
        <mesh
          geometry={res.geos.outerCore}
          material={res.mats.purpleCore}
          position={[-0.04, 0, 0.08]}
        />
        <mesh
          geometry={res.geos.outerHalo}
          material={res.mats.purpleHalo}
          position={[-0.02, 0, 0.04]}
        />
      </group>

      {/* 4. Mitered outer purple apex cap */}
      <mesh
        geometry={res.geos.outerApexCap}
        material={res.mats.purpleTube}
        position={[0, OUTER_APEX_Y + 0.04, OUTER_Z + 0.02]}
        rotation={[0, Math.PI / 4, 0]}
      />

      {/* 5. Inner Electric Cyan-Blue Triangle: Left sloped leg (recessed in Z for 3D depth) */}
      <group
        position={[-innerMidX, innerMidY, INNER_Z]}
        rotation={[0, 0, -INNER_LEG_TILT]}
      >
        <mesh
          geometry={res.geos.innerHousing}
          material={res.mats.trimMetal}
          position={[-0.06, 0, -0.06]}
        />
        <mesh
          geometry={res.geos.innerTube}
          material={res.mats.cyanTube}
          position={[0.02, 0, 0.03]}
        />
        <mesh
          geometry={res.geos.innerCore}
          material={res.mats.cyanCore}
          position={[0.035, 0, 0.07]}
        />
        <mesh
          geometry={res.geos.innerHalo}
          material={res.mats.cyanHalo}
          position={[0.02, 0, 0.04]}
        />
      </group>

      {/* 6. Inner Electric Cyan-Blue Triangle: Right sloped leg */}
      <group
        position={[innerMidX, innerMidY, INNER_Z]}
        rotation={[0, 0, INNER_LEG_TILT]}
      >
        <mesh
          geometry={res.geos.innerHousing}
          material={res.mats.trimMetal}
          position={[0.06, 0, -0.06]}
        />
        <mesh
          geometry={res.geos.innerTube}
          material={res.mats.cyanTube}
          position={[-0.02, 0, 0.03]}
        />
        <mesh
          geometry={res.geos.innerCore}
          material={res.mats.cyanCore}
          position={[-0.035, 0, 0.07]}
        />
        <mesh
          geometry={res.geos.innerHalo}
          material={res.mats.cyanHalo}
          position={[-0.02, 0, 0.04]}
        />
      </group>

      {/* 7. Mitered inner cyan apex cap */}
      <mesh
        geometry={res.geos.innerApexCap}
        material={res.mats.cyanTube}
        position={[0, INNER_APEX_Y + 0.02, INNER_Z + 0.02]}
        rotation={[0, Math.PI / 4, 0]}
      />

      {/* 8. Brushed metallic depth bridge struts linking outer purple & inner cyan frames */}
      <mesh
        geometry={res.geos.cornerBridge}
        material={res.mats.trimMetal}
        position={[-cornerMidX, 0.16, cornerMidZ]}
        rotation={[0, -CORNER_BRIDGE_YAW, 0]}
      />
      <mesh
        geometry={res.geos.cornerBridge}
        material={res.mats.trimMetal}
        position={[cornerMidX, 0.16, cornerMidZ]}
        rotation={[0, CORNER_BRIDGE_YAW, 0]}
      />
      <mesh
        geometry={res.geos.apexBridge}
        material={res.mats.trimMetal}
        position={[0, apexMidY, apexMidZ]}
        rotation={[APEX_BRIDGE_PITCH, 0, 0]}
      />

      {/* 9. Luminous electric-cyan horizontal threshold laser bar flush across road deck */}
      <mesh
        geometry={res.geos.floorBeam}
        material={res.mats.cyanTube}
        position={[0, 0.055, INNER_Z + 0.02]}
      />
      <mesh
        geometry={res.geos.floorBeamCore}
        material={res.mats.cyanCore}
        position={[0, 0.07, INNER_Z + 0.05]}
      />

      {/* 10. Grounded additive light-wash plane beneath the gate feet (supplements road shader reflection) */}
      <mesh
        geometry={res.geos.floorGlowPlane}
        material={res.mats.floorGlow}
        position={[0, 0.042, 0.55]}
        rotation={[-Math.PI / 2, 0, 0]}
      />
    </group>
  );
}

/**
 * Glowing purple-and-electric-blue double triangular neon gates spanning the road
 * at every Workout step change. Uses a fixed 4-slot pool with zero per-frame allocations
 * and writes active gate Z positions into `runtimeRef.current` so `NeonRoad.tsx` renders
 * stretched wet-asphalt purple & cyan light reflections directly on the road surface.
 */
export function WorkoutStepGates({
  runtimeRef,
  steps,
  totalDurationSec,
}: WorkoutStepGatesProps) {
  const slotRefs = useRef<Array<THREE.Group | null>>([]);
  const visibleBufRef = useRef(createVisibleStepGateBuffer(MAX_VISIBLE_STEP_GATES));

  const boundaryTimes = useMemo(
    () => extractWorkoutStepBoundaryTimes(steps, totalDurationSec),
    [steps, totalDurationSec]
  );

  const res = useMemo(() => createGateSharedResources(), []);

  useEffect(() => {
    const rt = runtimeRef.current;
    return () => {
      rt.stepGateStrength.fill(0);
      rt.stepGateZ.fill(-9999);
      rt.visibleStepGateCount = 0;

      res.haloTex.dispose();
      res.floorGlowTex.dispose();
      Object.values(res.geos).forEach((g) => g.dispose());
      Object.values(res.mats).forEach((m) => m.dispose());
    };
  }, [res, runtimeRef]);

  useFrame((state) => {
    const rt = runtimeRef.current;
    const slots = visibleBufRef.current;

    const count = computeVisibleStepGates(
      boundaryTimes,
      rt.workoutElapsedSec,
      REF_ROAD_SPEED_MPS,
      slots
    );

    rt.visibleStepGateCount = count;

    // Gentle synchronized synthwave neon pulse across all visible gates
    const pulse = 1 + Math.sin(state.clock.elapsedTime * 3.8) * 0.09;
    const emScale = rt.neonEmissionScale;
    res.mats.purpleTube.emissiveIntensity = 3.1 * pulse * emScale;
    res.mats.cyanTube.emissiveIntensity =
      3.2 * (1 + Math.cos(state.clock.elapsedTime * 3.8) * 0.08) * emScale;

    for (let i = 0; i < MAX_VISIBLE_STEP_GATES; i++) {
      const group = slotRefs.current[i];
      if (i < count) {
        const g = slots[i];
        rt.stepGateZ[i] = g.z;
        rt.stepGateStrength[i] = g.strength;

        if (group) {
          group.visible = true;
          sampleRoadAtZ(
            rt.distance,
            g.z,
            _sample,
            rt.elevationProfile,
            rt.workoutElapsedSec,
            rt.freeRideTerrain
          );
          const bank = sampleRoadBankAtZ(rt.distance, g.z, rt);
          const bankLift = computeRoadBankLift(bank);
          group.position.set(_sample.x, _sample.y + bankLift, g.z);
          group.rotation.set(
            Math.atan(_sample.slopeY) * 0.45,
            -Math.atan(_sample.slopeX) * 0.78,
            bank
          );
        }
      } else {
        rt.stepGateZ[i] = -9999;
        rt.stepGateStrength[i] = 0;
        if (group) {
          group.visible = false;
        }
      }
    }
  });

  return (
    <group>
      {Array.from({ length: MAX_VISIBLE_STEP_GATES }, (_, idx) => (
        <group
          key={idx}
          ref={(el) => {
            slotRefs.current[idx] = el;
          }}
          visible={false}
        >
          <TriangularNeonGateMesh res={res} />
        </group>
      ))}
    </group>
  );
}
