import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { RouteSummit, sampleRouteTraversal } from '../recording/gpsRoutes';
import {
  ROAD_WIDTH,
  RoadSample,
  sampleRoadAtZ,
  sampleRoadBankAtZ,
  WorldRuntimeState,
} from './roadMath';

interface SummitArchesProps {
  runtimeRef: React.MutableRefObject<WorldRuntimeState>;
}

const _sample: RoadSample = { x: 0, y: 0, slopeX: 0, slopeY: 0 };

function drawMountainCrestIcon(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  size: number,
  color: string
): void {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 4;
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(cx - size, cy + size * 0.45);
  ctx.lineTo(cx - size * 0.25, cy - size * 0.55);
  ctx.lineTo(cx + size * 0.15, cy + size * 0.05);
  ctx.lineTo(cx + size * 0.48, cy - size * 0.32);
  ctx.lineTo(cx + size, cy + size * 0.45);
  ctx.closePath();
  ctx.stroke();

  // Snow / neon peak highlight
  ctx.beginPath();
  ctx.moveTo(cx - size * 0.46, cy - size * 0.24);
  ctx.lineTo(cx - size * 0.25, cy - size * 0.55);
  ctx.lineTo(cx - size * 0.04, cy - size * 0.24);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function renderSummitBannerCanvas(canvas: HTMLCanvasElement, summit: RouteSummit): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const W = canvas.width;
  const H = canvas.height;
  ctx.clearRect(0, 0, W, H);

  // Dark obsidian translucent banner backing with subtle diagonal grid
  const bgGrad = ctx.createLinearGradient(0, 0, W, H);
  bgGrad.addColorStop(0, 'rgba(18, 8, 36, 0.94)');
  bgGrad.addColorStop(0.5, 'rgba(10, 8, 28, 0.96)');
  bgGrad.addColorStop(1, 'rgba(26, 8, 42, 0.94)');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(10, 10, W - 20, H - 20);

  // Subtle scanlines
  ctx.fillStyle = 'rgba(255, 196, 61, 0.045)';
  for (let sy = 14; sy < H - 14; sy += 6) {
    ctx.fillRect(12, sy, W - 24, 2);
  }

  // Outer gold-to-magenta neon border
  const borderGrad = ctx.createLinearGradient(0, 0, W, 0);
  borderGrad.addColorStop(0, '#ff3ca6');
  borderGrad.addColorStop(0.35, '#ffcc33');
  borderGrad.addColorStop(0.65, '#ffcc33');
  borderGrad.addColorStop(1, '#00f0ff');

  ctx.save();
  ctx.strokeStyle = borderGrad;
  ctx.lineWidth = 8;
  ctx.shadowColor = '#ffb82e';
  ctx.shadowBlur = 18;
  ctx.strokeRect(12, 12, W - 24, H - 24);
  ctx.restore();

  // Left & right mountain crest icons
  drawMountainCrestIcon(ctx, 112, H * 0.5, 48, '#ffd24c');
  drawMountainCrestIcon(ctx, W - 112, H * 0.5, 48, '#00f0ff');

  // Top eyebrow label
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '800 32px Orbitron, monospace';
  ctx.fillStyle = '#ff5ec4';
  ctx.shadowColor = '#ff2a9d';
  ctx.shadowBlur = 14;
  ctx.fillText('KING OF THE MOUNTAIN · SUMMIT', W * 0.5, 58);

  // Main Summit Title
  const title = (summit.label || 'KOM SUMMIT').toUpperCase().slice(0, 24);
  ctx.font = '900 66px Orbitron, monospace';
  ctx.fillStyle = '#fff5cc';
  ctx.shadowColor = '#ffb82e';
  ctx.shadowBlur = 20;
  ctx.fillText(title, W * 0.5, 134);

  // Elevation + Climb Gain stats row
  const elevText = `ELEV ${summit.elevationM.toLocaleString()} m   ·   +${summit.climbGainM.toLocaleString()} m CLIMB`;
  ctx.font = '700 34px Orbitron, monospace';
  ctx.fillStyle = '#6cf3ff';
  ctx.shadowColor = '#00e5ff';
  ctx.shadowBlur = 14;
  ctx.fillText(elevText, W * 0.5, 206);
  ctx.restore();
}

function createKomRoadStripTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;

  // Dark asphalt base
  ctx.fillStyle = '#120826';
  ctx.fillRect(0, 0, 512, 128);

  // Glowing magenta-gold KOM polka-dot / chevron summit threshold
  ctx.fillStyle = '#ffcc33';
  ctx.fillRect(0, 4, 512, 10);
  ctx.fillRect(0, 114, 512, 10);

  const dots = 10;
  const spacing = 512 / dots;
  for (let i = 0; i < dots; i++) {
    const cx = spacing * (i + 0.5);
    const cy = i % 2 === 0 ? 46 : 82;
    ctx.beginPath();
    ctx.arc(cx, cy, 17, 0, Math.PI * 2);
    ctx.fillStyle = i % 2 === 0 ? '#ff2a9d' : '#ffd24c';
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.max(1, Math.min(8, maxAnisotropy));
  tex.needsUpdate = true;
  return tex;
}

/**
 * Compute signed Z offset along the 3D road for the nearest visible summit arch.
 * Negative Z = ahead of cyclist, Positive Z = behind cyclist.
 */
function findVisibleSummitArch(
  rt: WorldRuntimeState
): { summit: RouteSummit; zPos: number } | null {
  const route = rt.gpsRoute;
  if (!route || !route.hasElevation || route.summits.length === 0 || route.totalLengthM <= 0) {
    return null;
  }

  const L = route.totalLengthM;
  const traversal = sampleRouteTraversal(route, Math.max(0, rt.distance));
  const curD = traversal.routeDistM;

  let bestSummit: RouteSummit | null = null;
  let bestAhead = Infinity;

  for (let i = 0; i < route.summits.length; i++) {
    const s = route.summits[i];
    // Compute signed ahead distance (positive = ahead, negative = just passed behind us)
    let signedAhead: number;
    if (route.closedLoop) {
      let delta = s.distanceM - curD;
      if (delta > L * 0.5) delta -= L;
      if (delta < -L * 0.5) delta += L;
      signedAhead = delta;
    } else if (traversal.direction === 1) {
      signedAhead = s.distanceM - curD;
    } else {
      signedAhead = curD - s.distanceM;
    }

    // Visible horizon: from 245m ahead until 18m behind cyclist
    if (signedAhead <= 245 && signedAhead >= -18 && Math.abs(signedAhead) < Math.abs(bestAhead)) {
      bestAhead = signedAhead;
      bestSummit = s;
    }
  }

  if (!bestSummit) return null;
  // Road Z convention: ahead = -Z, behind = +Z
  return { summit: bestSummit, zPos: -bestAhead };
}

/**
 * Composite procedural 3D Summit Gantry Arch rendered at detected GPX / real-world climb crests.
 * Grounded flush to the road curve, elevation, and banking with zero per-frame allocations.
 */
export function SummitArches({ runtimeRef }: SummitArchesProps) {
  const gl = useThree((s) => s.gl);
  const groupRef = useRef<THREE.Group>(null);
  const beaconLeftRef = useRef<THREE.Mesh>(null);
  const beaconRightRef = useRef<THREE.Mesh>(null);
  const lastSummitKeyRef = useRef<string>('');

  const { bannerCanvas, bannerTex, stripTex } = useMemo(() => {
    const maxAniso = gl.capabilities.getMaxAnisotropy();
    const canvas = document.createElement('canvas');
    canvas.width = 1024;
    canvas.height = 256;
    renderSummitBannerCanvas(canvas, {
      distanceM: 0,
      elevationM: 1200,
      climbGainM: 450,
      label: 'KOM SUMMIT',
    });
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = Math.max(1, Math.min(8, maxAniso));
    tex.needsUpdate = true;
    return {
      bannerCanvas: canvas,
      bannerTex: tex,
      stripTex: createKomRoadStripTexture(maxAniso),
    };
  }, [gl]);

  // Shared materials disposed cleanly on unmount
  const materials = useMemo(() => {
    const towerMetal = new THREE.MeshStandardMaterial({
      color: '#191433',
      roughness: 0.42,
      metalness: 0.78,
    });
    const plinthDark = new THREE.MeshStandardMaterial({
      color: '#0e0b20',
      roughness: 0.58,
      metalness: 0.52,
    });
    const goldEmissive = new THREE.MeshStandardMaterial({
      color: '#ffd24c',
      emissive: '#ffb82e',
      emissiveIntensity: 2.3,
      roughness: 0.25,
      metalness: 0.3,
      toneMapped: false,
    });
    const magentaEmissive = new THREE.MeshStandardMaterial({
      color: '#ff48b8',
      emissive: '#ff2a9d',
      emissiveIntensity: 2.1,
      roughness: 0.25,
      metalness: 0.3,
      toneMapped: false,
    });
    const cyanEmissive = new THREE.MeshStandardMaterial({
      color: '#4ef2ff',
      emissive: '#00e5ff',
      emissiveIntensity: 2.0,
      roughness: 0.25,
      metalness: 0.3,
      toneMapped: false,
    });
    return { towerMetal, plinthDark, goldEmissive, magentaEmissive, cyanEmissive };
  }, []);

  useEffect(() => {
    return () => {
      bannerTex.dispose();
      stripTex.dispose();
      materials.towerMetal.dispose();
      materials.plinthDark.dispose();
      materials.goldEmissive.dispose();
      materials.magentaEmissive.dispose();
      materials.cyanEmissive.dispose();
    };
  }, [bannerTex, stripTex, materials]);

  useFrame((state) => {
    const group = groupRef.current;
    if (!group) return;

    const rt = runtimeRef.current;
    const hit = findVisibleSummitArch(rt);
    if (!hit) {
      group.visible = false;
      return;
    }

    group.visible = true;
    const { summit, zPos } = hit;

    // Anchor flush on the curved, climbing, banked 3D road deck
    sampleRoadAtZ(
      rt.distance,
      zPos,
      _sample,
      rt.elevationProfile,
      rt.workoutElapsedSec,
      rt.freeRideTerrain
    );
    const bankAngle = rt.curveLutReady ? sampleRoadBankAtZ(rt.distance, zPos, rt) : 0;

    group.position.set(_sample.x, _sample.y, zPos);
    group.rotation.set(0, -Math.atan(_sample.slopeX) * 0.78, bankAngle * 0.45);

    // Subtle crown beacon pulse
    const pulse = 1.0 + Math.sin(state.clock.elapsedTime * 5.2) * 0.14;
    if (beaconLeftRef.current) beaconLeftRef.current.scale.setScalar(pulse);
    if (beaconRightRef.current) beaconRightRef.current.scale.setScalar(pulse);

    // Update CanvasTexture only when summit identity changes
    const key = `${summit.distanceM}:${summit.elevationM}:${summit.label}`;
    if (key !== lastSummitKeyRef.current) {
      lastSummitKeyRef.current = key;
      renderSummitBannerCanvas(bannerCanvas, summit);
      bannerTex.needsUpdate = true;
    }
  });

  const halfSpan = ROAD_WIDTH * 0.5 + 0.72;
  const fullSpan = halfSpan * 2;

  return (
    <group ref={groupRef} visible={false} name="summit-gantry-arch">
      {/* 1. Road-deck KOM polka-dot summit threshold strip */}
      <mesh position={[0, 0.055, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[ROAD_WIDTH, 1.35]} />
        <meshBasicMaterial map={stripTex} transparent opacity={0.95} toneMapped={false} />
      </mesh>

      {/* 2. Left & Right grounded plinth bases */}
      <mesh position={[-halfSpan, 0.35, 0]} material={materials.plinthDark}>
        <boxGeometry args={[0.92, 0.7, 1.15]} />
      </mesh>
      <mesh position={[halfSpan, 0.35, 0]} material={materials.plinthDark}>
        <boxGeometry args={[0.92, 0.7, 1.15]} />
      </mesh>

      {/* 3. Left & Right main tapered structural gantry columns */}
      <mesh position={[-halfSpan, 3.55, 0]} material={materials.towerMetal}>
        <boxGeometry args={[0.52, 6.2, 0.62]} />
      </mesh>
      <mesh position={[halfSpan, 3.55, 0]} material={materials.towerMetal}>
        <boxGeometry args={[0.52, 6.2, 0.62]} />
      </mesh>

      {/* 4. Inner diagonal brace struts joining towers to overhead bridge */}
      <mesh position={[-halfSpan + 0.65, 5.55, 0]} rotation={[0, 0, -0.68]} material={materials.towerMetal}>
        <boxGeometry args={[0.24, 1.85, 0.36]} />
      </mesh>
      <mesh position={[halfSpan - 0.65, 5.55, 0]} rotation={[0, 0, 0.68]} material={materials.towerMetal}>
        <boxGeometry args={[0.24, 1.85, 0.36]} />
      </mesh>

      {/* 5. Vertical emissive neon accent fins on inner faces of left & right towers */}
      <mesh position={[-halfSpan + 0.28, 3.45, 0.22]} material={materials.magentaEmissive}>
        <boxGeometry args={[0.08, 5.4, 0.1]} />
      </mesh>
      <mesh position={[halfSpan - 0.28, 3.45, 0.22]} material={materials.cyanEmissive}>
        <boxGeometry args={[0.08, 5.4, 0.1]} />
      </mesh>

      {/* 6. Overhead metallic gantry bridge housing & gold neon trim rails */}
      <mesh position={[0, 6.15, -0.08]} material={materials.towerMetal}>
        <boxGeometry args={[fullSpan + 0.56, 2.25, 0.56]} />
      </mesh>
      <mesh position={[0, 7.32, 0.16]} material={materials.goldEmissive}>
        <boxGeometry args={[fullSpan + 0.62, 0.14, 0.16]} />
      </mesh>
      <mesh position={[0, 4.98, 0.16]} material={materials.goldEmissive}>
        <boxGeometry args={[fullSpan + 0.42, 0.12, 0.16]} />
      </mesh>

      {/* 7. Twin glowing apex crown beacons perched atop left & right gantry towers */}
      <mesh ref={beaconLeftRef} position={[-halfSpan, 7.62, 0.05]} material={materials.goldEmissive}>
        <octahedronGeometry args={[0.32, 0]} />
      </mesh>
      <mesh ref={beaconRightRef} position={[halfSpan, 7.62, 0.05]} material={materials.goldEmissive}>
        <octahedronGeometry args={[0.32, 0]} />
      </mesh>

      {/* 8. Front & rear holographic KOM Summit Banner display planes */}
      <mesh position={[0, 6.15, 0.23]}>
        <planeGeometry args={[fullSpan - 0.2, 2.22]} />
        <meshBasicMaterial map={bannerTex} transparent toneMapped={false} />
      </mesh>
      <mesh position={[0, 6.15, -0.38]} rotation={[0, Math.PI, 0]}>
        <planeGeometry args={[fullSpan - 0.2, 2.22]} />
        <meshBasicMaterial map={bannerTex} transparent opacity={0.78} toneMapped={false} />
      </mesh>
    </group>
  );
}
