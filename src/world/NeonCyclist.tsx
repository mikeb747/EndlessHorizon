import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { createCyclist } from './cyclistModel';
import { computeRoadBankLift, WorldRuntimeState } from './roadMath';

interface NeonCyclistProps {
  runtimeRef: React.MutableRefObject<WorldRuntimeState>;
  zoneHex: string;
  jerseyColor: string;
}

const _zoneColor = new THREE.Color('#00e5ff');
const _targetColor = new THREE.Color('#00e5ff');

function createCircuitRingTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const cx = size / 2;
  const cy = size / 2;

  ctx.clearRect(0, 0, size, size);

  // Outer glowing circuit ring
  ctx.strokeStyle = '#00f0ff';
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.arc(cx, cy, 108, 0, Math.PI * 2);
  ctx.stroke();

  // Segmented inner arc traces
  ctx.strokeStyle = '#ff2a9d';
  ctx.lineWidth = 4;
  for (let i = 0; i < 6; i++) {
    const start = (i * Math.PI) / 3 + 0.12;
    const end = start + Math.PI / 3 - 0.24;
    ctx.beginPath();
    ctx.arc(cx, cy, 84, start, end);
    ctx.stroke();
  }

  // Radial circuit nodes
  ctx.strokeStyle = '#00f0ff';
  ctx.fillStyle = '#a5f3fc';
  ctx.lineWidth = 3;
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const x1 = cx + Math.cos(a) * 86;
    const y1 = cy + Math.sin(a) * 86;
    const x2 = cx + Math.cos(a) * 106;
    const y2 = cy + Math.sin(a) * 106;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(cx + Math.cos(a) * 68, cy + Math.sin(a) * 68, 3.5, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export function NeonCyclist({ runtimeRef, zoneHex, jerseyColor }: NeonCyclistProps) {
  const slopeGroupRef = useRef<THREE.Group>(null);
  const cyclistWrapRef = useRef<THREE.Group>(null);

  const pulseRingRef = useRef<THREE.Mesh>(null);
  const burstRingRef = useRef<THREE.Mesh>(null);
  const burstMatRef = useRef<THREE.MeshBasicMaterial>(null);
  const trailRef = useRef<THREE.Mesh>(null);
  const trailMatRef = useRef<THREE.MeshBasicMaterial>(null);

  const circuitTex = useMemo(() => createCircuitRingTexture(), []);
  const cyclist = useMemo(() => createCyclist(THREE), []);

  useEffect(() => {
    cyclist.setJerseyColor(jerseyColor);
  }, [cyclist, jerseyColor]);

  useEffect(() => {
    return () => {
      circuitTex.dispose();
      cyclist.dispose();
    };
  }, [circuitTex, cyclist]);

  useFrame((_, delta) => {
    const dt = Math.min(0.1, delta);
    const rt = runtimeRef.current;

    _targetColor.set(zoneHex);
    _zoneColor.lerp(_targetColor, 1 - Math.exp(-3.5 * dt));

    // Align cyclist + contact rings flush with climbing road pitch AND lifted 30° banked corner deck
    if (slopeGroupRef.current) {
      slopeGroupRef.current.position.y = computeRoadBankLift(rt.currentBankAngle);
      slopeGroupRef.current.rotation.x = rt.pitchAngle;
      slopeGroupRef.current.rotation.z = rt.currentBankAngle;
    }

    // Drive new procedural cyclist 1:1 from live Bluetooth cadence RPM, wheel rotation, and corner lean
    // Positive turn = right turn (matches negative Z roll into right corners)
    const activePedalScale = Math.min(1, rt.modelCadenceRpm / 45);
    const pedalRock =
      Math.sin(rt.cadenceRad) * (0.015 + rt.intensityNorm * 0.03) * activePedalScale;
    const turn = THREE.MathUtils.clamp(-rt.leanAngle / 0.3, -1, 1);

    cyclist.setPose(rt.cadenceRad, rt.wheelRad, turn, pedalRock);

    if (cyclistWrapRef.current) {
      // Wheel bottoms sit at local y=0; rest flush on road surface right above contact ring (y=0.072)
      cyclistWrapRef.current.position.y =
        0.072 + Math.abs(Math.sin(rt.cadenceRad)) * 0.008 * activePedalScale;
    }

    // Circuit ring beneath the bike pulses with each pedal stroke
    if (pulseRingRef.current) {
      const s = 1.0 + rt.pedalPulse * 0.16;
      pulseRingRef.current.scale.set(s, s, 1);
      pulseRingRef.current.rotation.z += dt * (0.25 + rt.speedMps * 0.06);
    }

    // Interval start shockwave ring burst outward
    if (burstRingRef.current && burstMatRef.current) {
      if (rt.intervalBurst > 0.001) {
        burstRingRef.current.visible = true;
        const p = 1 - rt.intervalBurst; // 0 -> 1 expansion
        const scale = 1.0 + p * 6.5;
        burstRingRef.current.scale.set(scale, scale, 1);
        burstMatRef.current.color.copy(_zoneColor);
        burstMatRef.current.opacity = rt.intervalBurst * 0.85;
      } else {
        burstRingRef.current.visible = false;
      }
    }

    // Rear wheel light trail scales with speed & intensity
    if (trailRef.current && trailMatRef.current) {
      const speedNorm = Math.min(1.5, rt.speedMps / 11);
      const trailLen = Math.max(0.01, speedNorm * (3.2 + rt.intensityNorm * 4.5));
      trailRef.current.scale.set(1, 1, trailLen);
      trailRef.current.position.z = 0.82 + trailLen * 0.5;
      trailMatRef.current.opacity = Math.min(0.85, speedNorm * (0.35 + rt.intensityNorm * 0.45));
      trailMatRef.current.color.copy(_zoneColor);
    }
  });

  return (
    <group ref={slopeGroupRef} position={[0, 0, 0]}>
      {/* Grounded soft contact shadow under the bike (polygonOffset prevents road deck clipping) */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.06, 0]} renderOrder={1}>
        <circleGeometry args={[0.98, 28]} />
        <meshBasicMaterial
          color="#02010a"
          transparent
          opacity={0.62}
          depthWrite={false}
          polygonOffset
          polygonOffsetFactor={-6}
          polygonOffsetUnits={-6}
        />
      </mesh>

      {/* Glowing circuit-pattern ring pulsing with pedal strokes */}
      <mesh
        ref={pulseRingRef}
        rotation={[-Math.PI / 2, 0, 0]}
        position={[0, 0.074, 0]}
        renderOrder={2}
      >
        <planeGeometry args={[2.15, 2.15]} />
        <meshBasicMaterial
          map={circuitTex}
          transparent
          opacity={0.86}
          depthWrite={false}
          fog={false}
          toneMapped={false}
          polygonOffset
          polygonOffsetFactor={-8}
          polygonOffsetUnits={-8}
          blending={THREE.AdditiveBlending}
        />
      </mesh>

      {/* Outward shockwave burst ring on interval start */}
      <mesh
        ref={burstRingRef}
        rotation={[-Math.PI / 2, 0, 0]}
        position={[0, 0.092, 0]}
        renderOrder={3}
        visible={false}
      >
        <ringGeometry args={[0.92, 1.12, 36]} />
        <meshBasicMaterial
          ref={burstMatRef}
          color={zoneHex}
          transparent
          opacity={0}
          depthWrite={false}
          depthTest={false}
          fog={false}
          toneMapped={false}
          blending={THREE.AdditiveBlending}
          side={THREE.DoubleSide}
        />
      </mesh>

      {/* Rear wheel glowing light trail */}
      <mesh ref={trailRef} position={[0, 0.34, 2.0]}>
        <boxGeometry args={[0.075, 0.46, 1]} />
        <meshBasicMaterial
          ref={trailMatRef}
          color="#ff2a9d"
          transparent
          opacity={0.5}
          depthWrite={false}
          blending={THREE.AdditiveBlending}
        />
      </mesh>

      {/* New procedural road cyclist & bicycle model */}
      <group ref={cyclistWrapRef} position={[0, 0.072, 0]}>
        <primitive object={cyclist.object} />
      </group>
    </group>
  );
}
