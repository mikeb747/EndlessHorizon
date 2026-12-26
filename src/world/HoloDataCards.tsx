import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { computeRoadBankLift, WorldRuntimeState } from './roadMath';

interface HoloDataCardsProps {
  visible: boolean;
  runtimeRef: React.MutableRefObject<WorldRuntimeState>;
}

type HoloMetricKind = 'cadence' | 'speed' | 'ftpPctOrHr' | 'target';

interface SingleCardProps {
  position: [number, number, number];
  rotationY: number;
  label: string;
  unit: string;
  metric: HoloMetricKind;
  borderHex: string;
  valueHex: string;
  useZoneColor?: boolean;
  isTopRow?: boolean;
  phaseOffset: number;
  runtimeRef: React.MutableRefObject<WorldRuntimeState>;
}

function drawHoloCardCanvas(
  ctx: CanvasRenderingContext2D,
  label: string,
  value: string,
  unit: string,
  borderHex: string,
  accentHex: string
): void {
  const w = 512;
  const h = 256;
  ctx.clearRect(0, 0, w, h);

  // High-contrast deep obsidian backing so bright road edges & weather never bleed through
  ctx.fillStyle = 'rgba(4, 7, 20, 0.94)';
  ctx.beginPath();
  ctx.roundRect(10, 10, w - 20, h - 20, 20);
  ctx.fill();

  // Subtle top header band for clear visual hierarchy
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(10, 10, w - 20, h - 20, 20);
  ctx.clip();

  ctx.fillStyle = 'rgba(255, 255, 255, 0.055)';
  ctx.fillRect(10, 10, w - 20, 74);

  // Colored left accent stripe
  ctx.fillStyle = borderHex;
  ctx.fillRect(10, 10, 12, h - 20);
  ctx.restore();

  // Crisp outer neon border (low blur keeps edges razor sharp)
  ctx.strokeStyle = borderHex;
  ctx.lineWidth = 5;
  ctx.shadowColor = borderHex;
  ctx.shadowBlur = 6;
  ctx.beginPath();
  ctx.roundRect(10, 10, w - 20, h - 20, 20);
  ctx.stroke();

  // Uppercase metric header label
  ctx.shadowBlur = 0;
  ctx.fillStyle = '#e2f3ff';
  ctx.font = '700 34px Rajdhani, system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(label, 42, 59);

  // Crisp unit badge top-right inside header band
  ctx.fillStyle = accentHex;
  ctx.font = '700 30px Rajdhani, system-ui, sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText(unit, w - 34, 58);

  // Divider line below header
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(32, 84);
  ctx.lineTo(w - 28, 84);
  ctx.stroke();

  // Large high-contrast pure white numeric readout with dark drop shadow for instant legibility
  ctx.shadowColor = 'rgba(0, 0, 0, 0.92)';
  ctx.shadowBlur = 6;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 4;
  ctx.fillStyle = '#ffffff';
  const digitSize = value.length >= 5 ? 86 : 102;
  ctx.font = `900 ${digitSize}px Orbitron, system-ui, sans-serif`;
  ctx.textAlign = 'left';
  ctx.fillText(value, 40, 198);

  // Reset shadow state
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
}

function resolveCardDisplay(
  rt: WorldRuntimeState,
  metric: HoloMetricKind,
  baseLabel: string,
  baseUnit: string,
  baseBorder: string,
  baseAccent: string,
  useZoneColor: boolean
): { label: string; unit: string; value: string; borderHex: string; accentHex: string } {
  switch (metric) {
    case 'cadence':
      return {
        label: baseLabel,
        unit: baseUnit,
        value: String(Math.round(rt.liveCadence)),
        borderHex: useZoneColor ? rt.liveZoneHex : baseBorder,
        accentHex: useZoneColor ? rt.liveZoneHex : baseAccent,
      };
    case 'speed':
      return {
        label: baseLabel,
        unit: baseUnit,
        value: rt.liveSpeedKmh.toFixed(1),
        borderHex: useZoneColor ? rt.liveZoneHex : baseBorder,
        accentHex: useZoneColor ? rt.liveZoneHex : baseAccent,
      };
    case 'ftpPctOrHr':
      if (rt.liveHrConnected) {
        return {
          label: 'HEART RATE',
          unit: 'BPM',
          value: rt.liveHeartRate > 0 ? String(Math.round(rt.liveHeartRate)) : '--',
          borderHex: '#ff2a9d',
          accentHex: '#ff85c8',
        };
      }
      return {
        label: '% FTP',
        unit: 'EFFORT',
        value: `${Math.round(rt.liveFtpPct)}%`,
        borderHex: useZoneColor ? rt.liveZoneHex : baseBorder,
        accentHex: useZoneColor ? rt.liveZoneHex : baseAccent,
      };
    case 'target':
      return {
        label: baseLabel,
        unit: baseUnit,
        value: String(Math.round(rt.liveTargetWatts)),
        borderHex: useZoneColor ? rt.liveZoneHex : baseBorder,
        accentHex: useZoneColor ? rt.liveZoneHex : baseAccent,
      };
  }
}

const CARD_BASE_W = 1.42;

function HoloCardPlane({
  position,
  rotationY,
  label,
  unit,
  metric,
  borderHex,
  valueHex,
  useZoneColor = false,
  isTopRow = false,
  phaseOffset,
  runtimeRef,
}: SingleCardProps) {
  const meshRef = useRef<THREE.Mesh>(null);
  const lastDrawKeyRef = useRef<string>('');
  const syncAccumRef = useRef(0.25);

  const { ctx, texture } = useMemo(() => {
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 256;
    const context = c.getContext('2d');
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.generateMipmaps = false;
    t.minFilter = THREE.LinearFilter;
    t.magFilter = THREE.LinearFilter;
    t.anisotropy = 8;
    if (context) {
      drawHoloCardCanvas(context, label, '--', unit, borderHex, valueHex);
      t.needsUpdate = true;
    }
    return { ctx: context, texture: t };
  }, [borderHex, label, unit, valueHex]);

  useEffect(() => () => texture.dispose(), [texture]);

  useFrame((state, delta) => {
    const rt = runtimeRef.current;
    if (meshRef.current) {
      const t = state.clock.elapsedTime;
      const bankSin = Math.sin(rt.currentBankAngle);
      const deckLiftY = computeRoadBankLift(rt.currentBankAngle);

      // Compute visible horizontal half-width at the card depth so narrow/portrait viewports
      // bring cards inward and upward right beside the cyclist instead of clipping off the edges.
      let posX = position[0];
      let liftY = 0;
      let scale = 1.0;
      const cam = state.camera as THREE.PerspectiveCamera;
      if (cam && typeof cam.fov === 'number' && typeof cam.aspect === 'number') {
        const distToCard = Math.max(2.0, Math.abs(cam.position.z - position[2]));
        const halfVisH = distToCard * Math.tan((cam.fov * Math.PI) / 360);
        const halfVisW = halfVisH * cam.aspect;

        const side = Math.sign(position[0]) || 1;
        const baseAbsX = Math.abs(position[0]);
        const edgeMargin = 0.14;
        const innerCyclistClearance = 0.40;

        if (halfVisW < 2.95) {
          const narrowT = Math.max(0, Math.min(1, (2.95 - halfVisW) / 1.15));
          const maxCardW = Math.max(0.54, halfVisW - innerCyclistClearance - edgeMargin);
          scale = Math.max(0.45, Math.min(1.0, maxCardW / CARD_BASE_W));
          const halfW = (CARD_BASE_W * scale) / 2;
          const snugAbsX = innerCyclistClearance + halfW;
          const maxSafeAbsX = Math.max(snugAbsX, halfVisW - halfW - edgeMargin);
          // Blend smoothly inward right beside the cyclist as the viewport narrows
          const targetAbsX = baseAbsX + (snugAbsX - baseAbsX) * narrowT;
          posX = side * Math.min(targetAbsX, maxSafeAbsX);
          // Bring both rows UP while keeping generous vertical separation
          liftY = isTopRow ? narrowT * 0.56 : narrowT * 0.42;
        }
      }

      const bankLiftY =
        deckLiftY + Math.max(0, posX * bankSin) + Math.abs(bankSin) * 0.22;
      meshRef.current.position.x = posX;
      meshRef.current.position.y =
        position[1] + liftY + bankLiftY + Math.sin(t * 1.6 + phaseOffset) * 0.025;
      meshRef.current.scale.set(scale, scale, 1);
      meshRef.current.rotation.y = rotationY + rt.leanAngle * 0.14;
    }

    // Throttle holographic texture redraws to ~4 Hz and skip if displayed string is unchanged
    syncAccumRef.current += Math.min(0.1, delta);
    if (syncAccumRef.current < 0.25 || !ctx) return;
    syncAccumRef.current = 0;

    const disp = resolveCardDisplay(rt, metric, label, unit, borderHex, valueHex, useZoneColor);
    const drawKey = `${disp.label}|${disp.unit}|${disp.value}|${disp.borderHex}`;
    if (drawKey !== lastDrawKeyRef.current) {
      lastDrawKeyRef.current = drawKey;
      drawHoloCardCanvas(ctx, disp.label, disp.value, disp.unit, disp.borderHex, disp.accentHex);
      texture.needsUpdate = true;
    }
  });

  return (
    <mesh ref={meshRef} position={position} rotation={[0, rotationY, 0]} renderOrder={6}>
      <planeGeometry args={[CARD_BASE_W, 0.71]} />
      <meshBasicMaterial
        map={texture}
        transparent
        opacity={0.98}
        depthWrite={false}
        fog={false}
        toneMapped={false}
        side={THREE.DoubleSide}
      />
    </mesh>
  );
}

/**
 * High-contrast neon holographic data cards floating in 3D space flanking the cyclist.
 * Reads live telemetry directly from runtimeRef inside useFrame so the 3D scene never
 * re-renders on incoming BLE packets.
 * Automatically swaps % FTP <-> HEART RATE when a heart rate monitor is connected,
 * and brings cards inward/upward on narrow viewports so they stay right beside the cyclist.
 */
export function HoloDataCards({ visible, runtimeRef }: HoloDataCardsProps) {
  if (!visible) return null;

  return (
    <group>
      <HoloCardPlane
        position={[-2.02, 1.92, -0.25]}
        rotationY={0.12}
        label="CADENCE"
        unit="RPM"
        metric="cadence"
        borderHex="#00f0ff"
        valueHex="#7cf8ff"
        isTopRow
        phaseOffset={0}
        runtimeRef={runtimeRef}
      />
      <HoloCardPlane
        position={[-2.08, 1.08, -0.15]}
        rotationY={0.12}
        label="SPEED"
        unit="KM/H"
        metric="speed"
        borderHex="#ff2a9d"
        valueHex="#ff85c8"
        phaseOffset={1.3}
        runtimeRef={runtimeRef}
      />
      <HoloCardPlane
        position={[2.02, 1.92, -0.25]}
        rotationY={-0.12}
        label="% FTP"
        unit="EFFORT"
        metric="ftpPctOrHr"
        borderHex="#00f0ff"
        valueHex="#7cf8ff"
        useZoneColor
        isTopRow
        phaseOffset={2.1}
        runtimeRef={runtimeRef}
      />
      <HoloCardPlane
        position={[2.08, 1.08, -0.15]}
        rotationY={-0.12}
        label="TARGET"
        unit="W"
        metric="target"
        borderHex="#00f0ff"
        valueHex="#7cf8ff"
        phaseOffset={3.4}
        runtimeRef={runtimeRef}
      />
    </group>
  );
}
