import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { sampleRouteTraversal } from '../recording/gpsRoutes';
import type { RideMode, SceneryTheme } from '../store/useAppStore';
import { computeLandmarkTowerPose } from './cityArchitecture';
import {
  CAUSEWAY_EMBANKMENT_DROP_M,
  ROAD_Z_FAR,
  ROAD_Z_NEAR,
  RoadSample,
  sampleRoadAtZ,
  WorldRuntimeState,
} from './roadMath';

interface LandmarkTowerProps {
  runtimeRef: React.MutableRefObject<WorldRuntimeState>;
  sceneryTheme: SceneryTheme;
  rideMode: RideMode;
  demoMode?: boolean;
  neonEmissionScale: number;
}

const _sample: RoadSample = { x: 0, y: 0, slopeX: 0, slopeY: 0 };

interface TowerThemeColors {
  bodyHex: string;
  trimHex: string;
  primaryNeonHex: string;
  secondaryNeonHex: string;
  beaconHex: string;
}

function getTowerThemeColors(theme: SceneryTheme): TowerThemeColors {
  switch (theme) {
    case 'neon-city-night':
      return {
        bodyHex: '#1d2b4a',
        trimHex: '#2f4574',
        primaryNeonHex: '#4ef2ff',
        secondaryNeonHex: '#ff48c8',
        beaconHex: '#ff4a7c',
      };
    case 'neon-city-morning':
      return {
        bodyHex: '#3c3b52',
        trimHex: '#595570',
        primaryNeonHex: '#ffdc78',
        secondaryNeonHex: '#ff8a5c',
        beaconHex: '#ff5252',
      };
    case 'palm-grove':
      return {
        bodyHex: '#1b2854',
        trimHex: '#2d3f78',
        primaryNeonHex: '#ff58be',
        secondaryNeonHex: '#4ef2ff',
        beaconHex: '#ffaa54',
      };
    case 'cloud-horizon':
      return {
        bodyHex: '#24184a',
        trimHex: '#3b2870',
        primaryNeonHex: '#66f2ff',
        secondaryNeonHex: '#e26eff',
        beaconHex: '#ff4ab8',
      };
    case 'branch-a-countryside':
      return {
        bodyHex: '#8b867e',
        trimHex: '#a8a29a',
        primaryNeonHex: '#ffd670',
        secondaryNeonHex: '#7cc24a',
        beaconHex: '#ff8a5c',
      };
    case 'causeway-embankment':
      return {
        bodyHex: '#1b263d',
        trimHex: '#2d3e5e',
        primaryNeonHex: '#ffb05c',
        secondaryNeonHex: '#3ce8ff',
        beaconHex: '#ff6644',
      };
    case 'neon-city':
    default:
      return {
        bodyHex: '#1c1538',
        trimHex: '#2d2254',
        primaryNeonHex: '#00f0ff',
        secondaryNeonHex: '#ff2a9d',
        beaconHex: '#ff3468',
      };
  }
}

/**
 * Procedural 11-part futuristic mega-spire Landmark Tower that sits on the horizon at 0%
 * and steadily approaches as the workout (or Free Ride route) progresses toward 100%.
 * Matte dark body (`roughness=1, metalness=0`) eliminates pale haze while glowing neon ribs,
 * observation halo, rotating energy ring, and summit light beam make it readable from 220m+.
 */
export function LandmarkTower({
  runtimeRef,
  sceneryTheme,
  rideMode,
  demoMode = false,
  neonEmissionScale,
}: LandmarkTowerProps) {
  const groupRef = useRef<THREE.Group>(null);
  const haloRingRef = useRef<THREE.Mesh>(null);
  const beaconRef = useRef<THREE.Mesh>(null);
  const beamMatRef = useRef<THREE.MeshBasicMaterial>(null);

  const colors = useMemo(() => getTowerThemeColors(sceneryTheme), [sceneryTheme]);

  // Precomputed 3 structural buttress leg angles around the base
  const buttressAngles = useMemo(() => [0, (Math.PI * 2) / 3, (Math.PI * 4) / 3], []);
  // Precomputed 4 vertical neon rib angles along the tapered shaft
  const ribAngles = useMemo(
    () => [Math.PI * 0.25, Math.PI * 0.75, Math.PI * 1.25, Math.PI * 1.75],
    []
  );

  // Subtle horizontal window strip texture for the main tower core (matte dark body + crisp lights)
  const towerTex = useMemo(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 512;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#0c091e';
    ctx.fillRect(0, 0, 128, 512);

    for (let y = 16; y < 496; y += 14) {
      const band = (y / 14) % 4 === 0;
      ctx.fillStyle = band ? 'rgba(92, 240, 255, 0.55)' : 'rgba(255, 76, 198, 0.24)';
      ctx.fillRect(10, y, 108, band ? 4 : 2);
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.needsUpdate = true;
    return tex;
  }, []);

  useEffect(() => {
    return () => {
      towerTex.dispose();
    };
  }, [towerTex]);

  useFrame((state) => {
    const group = groupRef.current;
    if (!group) return;

    const rt = runtimeRef.current;
    let progress01 = 0.28;
    if (!demoMode) {
      if (rideMode === 'workout') {
        const dur = Math.max(1, rt.workoutDurationSec || 1);
        progress01 = Math.max(0, Math.min(1, rt.workoutElapsedSec / dur));
      } else if (rt.gpsRoute) {
        progress01 = sampleRouteTraversal(rt.gpsRoute, rt.distance).traced01;
      } else {
        // Endless Free Ride without GPX: cycle smoothly every 5 km
        progress01 = ((rt.distance % 5000) + 5000) % 5000 / 5000;
      }
    }

    const baseDrop = sceneryTheme === 'causeway-embankment' ? CAUSEWAY_EMBANKMENT_DROP_M : 0;

    // First estimate Z so we can anchor X/Y cleanly on the road spline at that depth
    const approxPose = computeLandmarkTowerPose(progress01, 0, 0, rt.finishPassDist, baseDrop);
    const clampedZ = Math.max(ROAD_Z_FAR, Math.min(ROAD_Z_NEAR, approxPose.z));
    sampleRoadAtZ(
      rt.distance,
      clampedZ,
      _sample,
      rt.elevationProfile,
      rt.workoutElapsedSec,
      rt.freeRideTerrain,
      rt
    );

    const pose = computeLandmarkTowerPose(
      progress01,
      _sample.x,
      _sample.y,
      rt.finishPassDist,
      baseDrop
    );

    // Hide once completely behind camera
    const visible = pose.z < rt.cameraZ + 22;
    group.visible = visible;
    if (!visible) return;

    group.position.set(pose.x, pose.y, pose.z);

    const t = state.clock.elapsedTime;
    if (haloRingRef.current) {
      haloRingRef.current.rotation.y = t * 0.42;
    }
    if (beaconRef.current) {
      const pulse = 0.82 + 0.35 * Math.sin(t * 3.1);
      const s = pose.beaconScale * pulse;
      beaconRef.current.scale.set(s, s, s);
    }
    if (beamMatRef.current) {
      beamMatRef.current.opacity = (0.14 + 0.05 * Math.sin(t * 1.8)) * Math.min(1.2, neonEmissionScale);
    }
  });

  const emScale = Math.max(0.35, neonEmissionScale);

  return (
    <group ref={groupRef}>
      {/* 1) Deeply grounded foundation skirt & octagonal podium plinth (never floats on climbs) */}
      <mesh position={[0, -6, 0]}>
        <cylinderGeometry args={[8.5, 11.5, 20, 8]} />
        <meshStandardMaterial color={colors.bodyHex} roughness={1} metalness={0} />
      </mesh>
      <mesh position={[0, 5.2, 0]}>
        <cylinderGeometry args={[6.8, 8.6, 4.4, 8]} />
        <meshStandardMaterial color={colors.trimHex} roughness={1} metalness={0} />
      </mesh>

      {/* 2) Three sweeping angled structural buttress legs */}
      {buttressAngles.map((ang, idx) => (
        <group key={idx} rotation={[0, ang, 0]}>
          <mesh position={[5.8, 16, 0]} rotation={[0, 0, 0.22]}>
            <boxGeometry args={[2.1, 30, 2.4]} />
            <meshStandardMaterial color={colors.trimHex} roughness={1} metalness={0} />
          </mesh>
        </group>
      ))}

      {/* 3) Primary tapered octagonal mega-tower shaft (matte dark with glowing window bands) */}
      <mesh position={[0, 39, 0]}>
        <cylinderGeometry args={[3.3, 6.2, 66, 8]} />
        <meshStandardMaterial
          map={towerTex}
          color={colors.bodyHex}
          emissiveMap={towerTex}
          emissive={colors.primaryNeonHex}
          emissiveIntensity={0.85 * emScale}
          roughness={1}
          metalness={0}
        />
      </mesh>

      {/* 4) Four vertical neon energy ribs running up the shaft */}
      {ribAngles.map((ang, idx) => (
        <group key={idx} rotation={[0, ang, 0]}>
          <mesh position={[4.55, 39, 0]} rotation={[0, 0, 0.044]}>
            <boxGeometry args={[0.32, 64, 0.32]} />
            <meshBasicMaterial
              color={idx % 2 === 0 ? colors.primaryNeonHex : colors.secondaryNeonHex}
              toneMapped={false}
            />
          </mesh>
        </group>
      ))}

      {/* 5) Mid-height cantilevered sky-collar ring */}
      <mesh position={[0, 44, 0]}>
        <cylinderGeometry args={[6.6, 5.6, 2.6, 8]} />
        <meshStandardMaterial color={colors.trimHex} roughness={1} metalness={0} />
      </mesh>
      <mesh position={[0, 44, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[6.5, 0.24, 6, 24]} />
        <meshBasicMaterial color={colors.secondaryNeonHex} toneMapped={false} fog={false} />
      </mesh>

      {/* 6) Main Observation Deck Pod (saucer crown + glowing panoramic window ring) */}
      <mesh position={[0, 71, 0]}>
        <cylinderGeometry args={[9.4, 6.8, 4.2, 12]} />
        <meshStandardMaterial color={colors.trimHex} roughness={1} metalness={0} />
      </mesh>
      <mesh position={[0, 73.4, 0]}>
        <cylinderGeometry args={[9.8, 9.8, 2.4, 16]} />
        <meshBasicMaterial color={colors.primaryNeonHex} toneMapped={false} fog={false} />
      </mesh>
      <mesh position={[0, 76.2, 0]}>
        <cylinderGeometry args={[6.4, 10.2, 3.4, 12]} />
        <meshStandardMaterial color={colors.bodyHex} roughness={1} metalness={0} />
      </mesh>

      {/* 7) Slowly rotating tilted neon halo ring around the observation crown */}
      <mesh ref={haloRingRef} position={[0, 73.5, 0]} rotation={[Math.PI / 2 + 0.18, 0, 0]}>
        <torusGeometry args={[12.8, 0.34, 8, 36]} />
        <meshBasicMaterial color={colors.secondaryNeonHex} toneMapped={false} fog={false} />
      </mesh>

      {/* 8) Upper stepped broadcast tier */}
      <mesh position={[0, 86, 0]}>
        <cylinderGeometry args={[1.6, 3.8, 17, 8]} />
        <meshStandardMaterial color={colors.trimHex} roughness={1} metalness={0} />
      </mesh>
      <mesh position={[0, 89, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[3.2, 0.22, 6, 20]} />
        <meshBasicMaterial color={colors.primaryNeonHex} toneMapped={false} fog={false} />
      </mesh>

      {/* 9) Slender summit broadcast spire mast */}
      <mesh position={[0, 104, 0]}>
        <cylinderGeometry args={[0.18, 0.85, 22, 8]} />
        <meshStandardMaterial color="#8fa4c8" roughness={0.45} metalness={0.55} />
      </mesh>

      {/* 10) Pulsing high-visibility summit beacon (unfogged so tower is spotted from 220m+) */}
      <mesh ref={beaconRef} position={[0, 115.6, 0]}>
        <sphereGeometry args={[1.45, 12, 12]} />
        <meshBasicMaterial color={colors.beaconHex} toneMapped={false} fog={false} />
      </mesh>

      {/* 11) Subtle skyward light pillar radiating above the spire */}
      <mesh position={[0, 148, 0]}>
        <cylinderGeometry args={[0.45, 1.35, 64, 10, 1, true]} />
        <meshBasicMaterial
          ref={beamMatRef}
          color={colors.primaryNeonHex}
          transparent
          opacity={0.16}
          depthWrite={false}
          side={THREE.DoubleSide}
          blending={THREE.AdditiveBlending}
          toneMapped={false}
          fog={false}
        />
      </mesh>
    </group>
  );
}
