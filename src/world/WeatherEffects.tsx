/**
 * Dynamic 3D In-Game Weather Effects Renderer (zero per-frame heap allocations).
 *
 * Renders:
 * 1. Wind-slanted rain streaks (single InstancedMesh, scaled cleanly with quality & rainIntensity)
 * 2. Brooding dark drifting storm cloud billows overhead (single InstancedMesh, 2 tris/cloud)
 * 3. Jagged 3D lightning bolts flashing down from storm clouds on each strike
 * 4. Coastal wind-blown sea-spray mist streaks on Island Causeway during high wind & waves
 */

import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { QualityLevel, SceneryTheme } from '../store/useAppStore';
import { WorldRuntimeState } from './roadMath';

interface WeatherEffectsProps {
  runtimeRef: React.MutableRefObject<WorldRuntimeState>;
  sceneryTheme: SceneryTheme;
  quality: QualityLevel;
}

const _dummy = new THREE.Object3D();
const _cloudColor = new THREE.Color();
const _baseCloudDark = new THREE.Color('#13192b');
const _flashCloudTint = new THREE.Color('#7ca8e8');

function createStormCloudTexture(): THREE.CanvasTexture {
  const w = 256;
  const h = 128;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, w, h);

  const puffs = [
    { x: 46, y: 76, r: 38 },
    { x: 86, y: 60, r: 46 },
    { x: 128, y: 52, r: 54 },
    { x: 170, y: 62, r: 46 },
    { x: 210, y: 76, r: 36 },
    { x: 108, y: 84, r: 40 },
    { x: 152, y: 84, r: 40 },
  ];

  for (const p of puffs) {
    const g = ctx.createRadialGradient(p.x, p.y - 8, p.r * 0.15, p.x, p.y, p.r);
    g.addColorStop(0, 'rgba(220, 232, 255, 0.92)');
    g.addColorStop(0.55, 'rgba(130, 150, 190, 0.72)');
    g.addColorStop(1, 'rgba(70, 82, 120, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Build a jagged lightning bolt ribbon BufferGeometry (rebuilt only on bolt seed change,
 * i.e. once every ~5 seconds during Storm, never per frame).
 */
function writeLightningBoltVertices(geo: THREE.BufferGeometry, seed: number): void {
  const posAttr = geo.attributes.position as THREE.BufferAttribute;
  const arr = posAttr.array as Float32Array;
  const segs = 12;

  const rand = (n: number) => {
    const v = Math.sin(seed * 127.1 + n * 311.7) * 43758.5453;
    return v - Math.floor(v);
  };

  let curX = 0;
  const topY = 82;
  const botY = 4;

  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const y = topY + (botY - topY) * t;
    if (i > 0 && i < segs) {
      curX += (rand(i * 3.1) - 0.5) * 9.5;
    }
    // Taper width cleanly from thick cloud discharge to razor ground tip
    const halfW = (1.0 - t * 0.65) * 0.68;
    const v0 = i * 6;
    arr[v0 + 0] = curX - halfW;
    arr[v0 + 1] = y;
    arr[v0 + 2] = 0;

    arr[v0 + 3] = curX + halfW;
    arr[v0 + 4] = y;
    arr[v0 + 5] = 0;
  }

  posAttr.needsUpdate = true;
}

function createLightningBoltGeometry(): THREE.BufferGeometry {
  const segs = 12;
  const vertCount = (segs + 1) * 2;
  const positions = new Float32Array(vertCount * 3);
  const indices: number[] = [];
  for (let i = 0; i < segs; i++) {
    const a = i * 2;
    const b = a + 1;
    const c = a + 2;
    const d = a + 3;
    indices.push(a, b, c, b, d, c);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setIndex(indices);
  writeLightningBoltVertices(geo, 1);
  return geo;
}

export function WeatherEffects({ runtimeRef, sceneryTheme, quality }: WeatherEffectsProps) {
  const maxRainDrops = quality === 'low' ? 110 : quality === 'medium' ? 220 : 340;
  const maxStormClouds = quality === 'low' ? 12 : 22;
  const maxSprayParticles = quality === 'low' ? 24 : 56;

  const rainMeshRef = useRef<THREE.InstancedMesh>(null);
  const rainMatRef = useRef<THREE.MeshBasicMaterial>(null);
  const stormCloudRef = useRef<THREE.InstancedMesh>(null);
  const stormCloudMatRef = useRef<THREE.MeshBasicMaterial>(null);
  const sprayMeshRef = useRef<THREE.InstancedMesh>(null);
  const sprayMatRef = useRef<THREE.MeshBasicMaterial>(null);
  const boltMeshRef = useRef<THREE.Mesh>(null);
  const boltMatRef = useRef<THREE.MeshBasicMaterial>(null);
  const lastBoltSeedRef = useRef<number>(-1);

  const stormCloudTex = useMemo(() => createStormCloudTexture(), []);
  const boltGeo = useMemo(() => createLightningBoltGeometry(), []);

  const rainSeeds = useMemo(() => {
    return Array.from({ length: maxRainDrops }, (_, i) => {
      const h1 = Math.sin(i * 19.7 + 1.1) * 43758.5453;
      const h2 = Math.sin(i * 43.3 + 2.7) * 43758.5453;
      const h3 = Math.sin(i * 71.9 + 5.3) * 43758.5453;
      const f1 = h1 - Math.floor(h1);
      const f2 = h2 - Math.floor(h2);
      const f3 = h3 - Math.floor(h3);
      return {
        x: (f1 - 0.5) * 44,
        y: f2 * 24,
        z: 4 - f3 * 92,
        speed: 22 + f1 * 14,
        len: 0.72 + f2 * 0.68,
      };
    });
  }, [maxRainDrops]);

  const cloudSeeds = useMemo(() => {
    return Array.from({ length: maxStormClouds }, (_, i) => {
      const side = i % 2 === 0 ? -1 : 1;
      const frac = i / Math.max(1, maxStormClouds - 1);
      return {
        baseX: side * (16 + frac * 185) + Math.sin(i * 3.7) * 22,
        y: 38 + (i % 4) * 9.5,
        z: -88 - ((i * 17) % 155),
        w: 58 + (i % 5) * 18,
        h: 22 + (i % 4) * 6.5,
        driftSpeed: 1.8 + (i % 5) * 0.75,
        flip: i % 2 === 0 ? 1 : -1,
      };
    });
  }, [maxStormClouds]);

  const spraySeeds = useMemo(() => {
    return Array.from({ length: maxSprayParticles }, (_, i) => {
      const side = i % 2 === 0 ? -1 : 1;
      return {
        side,
        xOff: 5.5 + ((i * 3.1) % 24),
        yBase: -1.4 + ((i * 0.41) % 3.4),
        zSlot: ((i * 11.7) % 90) - 86,
        phase: i * 1.9,
        len: 1.1 + (i % 4) * 0.45,
      };
    });
  }, [maxSprayParticles]);

  useEffect(() => {
    return () => {
      stormCloudTex.dispose();
      boltGeo.dispose();
    };
  }, [stormCloudTex, boltGeo]);

  useFrame((state, delta) => {
    const dt = Math.min(0.1, delta);
    const t = state.clock.elapsedTime;
    const rt = runtimeRef.current;
    const w = rt.weather.current;

    // 1) Wind-slanted rain streaks rushing past the rider
    if (rainMeshRef.current && rainMatRef.current) {
      const rainLevel = w.rainIntensity;
      if (rainLevel < 0.03) {
        rainMeshRef.current.visible = false;
      } else {
        rainMeshRef.current.visible = true;
        const activeCount = Math.max(
          8,
          Math.floor(maxRainDrops * Math.min(1, rainLevel * rt.sceneryScale))
        );
        const windLateralSpeed = w.windDirX * w.windStrength * 14.5;
        const slantZ = -Math.atan2(windLateralSpeed, 28);
        const forwardSlip = Math.max(4, rt.speedMps * 1.15);

        for (let i = 0; i < activeCount; i++) {
          const drop = rainSeeds[i];
          drop.y -= drop.speed * dt;
          drop.x += windLateralSpeed * dt;
          drop.z += forwardSlip * dt;

          if (drop.y < -2.0) {
            drop.y += 26;
          }
          if (drop.z > 5.5) {
            drop.z -= 92;
          }
          if (drop.x > 24) drop.x -= 48;
          else if (drop.x < -24) drop.x += 48;

          _dummy.position.set(drop.x, drop.y, drop.z);
          _dummy.rotation.set(0.18, 0, slantZ);
          _dummy.scale.set(0.022, drop.len * (0.75 + rainLevel * 0.5), 0.022);
          _dummy.updateMatrix();
          rainMeshRef.current.setMatrixAt(i, _dummy.matrix);
        }

        rainMeshRef.current.count = activeCount;
        rainMeshRef.current.instanceMatrix.needsUpdate = true;
        rainMatRef.current.opacity = Math.min(0.62, rainLevel * 0.48 + w.lightningFlash * 0.2);
      }
    }

    // 2) Brooding overhead storm clouds drifting across the sky & illuminating on lightning
    if (stormCloudRef.current && stormCloudMatRef.current) {
      const cover = w.cloudCover;
      if (cover < 0.05) {
        stormCloudRef.current.visible = false;
      } else {
        stormCloudRef.current.visible = true;
        const activeClouds = Math.max(
          4,
          Math.floor(maxStormClouds * Math.min(1, (0.35 + cover * 0.65) * rt.sceneryScale))
        );
        const climbLift = rt.currentGrade * 95;
        const windDrift = w.windDirX * (0.4 + w.windStrength * 1.6);

        for (let i = 0; i < activeClouds; i++) {
          const c = cloudSeeds[i];
          const xWrap = ((((c.baseX + t * c.driftSpeed * windDrift) + 230) % 460) + 460) % 460 - 230;
          _dummy.position.set(xWrap, c.y + climbLift, c.z);
          _dummy.rotation.set(0, 0, 0);
          _dummy.scale.set(c.w * c.flip, c.h, 1);
          _dummy.updateMatrix();
          stormCloudRef.current.setMatrixAt(i, _dummy.matrix);
        }

        stormCloudRef.current.count = activeClouds;
        stormCloudRef.current.instanceMatrix.needsUpdate = true;

        _cloudColor.copy(_baseCloudDark).lerp(_flashCloudTint, w.lightningFlash * 0.72);
        stormCloudMatRef.current.color.copy(_cloudColor);
        stormCloudMatRef.current.opacity = Math.min(0.86, cover * 0.78);
      }
    }

    // 3) Procedural 3D jagged lightning bolt in the distant storm horizon
    if (boltMeshRef.current && boltMatRef.current) {
      if (w.lightningFlash > 0.08) {
        if (lastBoltSeedRef.current !== w.lightningBoltSeed) {
          lastBoltSeedRef.current = w.lightningBoltSeed;
          writeLightningBoltVertices(boltGeo, w.lightningBoltSeed);
          const h = Math.sin(w.lightningBoltSeed * 73.13) * 43758.5453;
          const f = h - Math.floor(h);
          const boltX = (f - 0.5) * 165;
          const boltZ = -145 - ((w.lightningBoltSeed * 29) % 75);
          boltMeshRef.current.position.set(boltX, rt.currentGrade * 80, boltZ);
        }
        boltMeshRef.current.visible = true;
        boltMatRef.current.opacity = Math.min(1.0, w.lightningFlash * 1.15);
      } else {
        boltMeshRef.current.visible = false;
      }
    }

    // 4) Wind-driven atmospheric streaks (sea-spray on Island Causeway, sweeping wind ribbons on all worlds)
    if (sprayMeshRef.current && sprayMatRef.current) {
      const isCauseway = sceneryTheme === 'causeway-embankment';
      const windThreshold = isCauseway ? 0.32 : 0.45;
      const showWindStreaks = w.windStrength > windThreshold;
      if (!showWindStreaks) {
        sprayMeshRef.current.visible = false;
      } else {
        sprayMeshRef.current.visible = true;
        const gustNorm = Math.min(1, (w.windStrength - windThreshold) / (1 - windThreshold));
        const activeSpray = Math.max(
          10,
          Math.floor(maxSprayParticles * gustNorm * rt.sceneryScale)
        );
        const windDir = w.windDirX >= 0 ? 1 : -1;
        const lateralSpeed = windDir * (9 + gustNorm * 18);
        const fwdSlip = Math.max(3, rt.speedMps * 0.95);

        for (let i = 0; i < activeSpray; i++) {
          const sp = spraySeeds[i];
          const localT = (t * (1.4 + gustNorm * 1.6) + sp.phase) % 2.4;
          const baseOffsetX = isCauseway ? sp.side * sp.xOff : sp.side * (sp.xOff * 0.72);
          const x = baseOffsetX + lateralSpeed * (localT - 1.2) * 0.55;
          const y =
            (isCauseway ? sp.yBase : sp.yBase + 2.4) +
            Math.sin(localT * 2.6) * (0.35 + (isCauseway ? w.waveAmplitude * 0.85 : gustNorm * 0.45));
          let z = sp.zSlot + ((t * fwdSlip) % 90);
          if (z > 4) z -= 90;

          _dummy.position.set(x, y, z);
          _dummy.rotation.set(0, 0, -windDir * (isCauseway ? 0.22 : 0.1));
          _dummy.scale.set(
            sp.len * (1.1 + gustNorm * 1.4),
            isCauseway ? 0.14 : 0.045,
            isCauseway ? 0.14 : 0.045
          );
          _dummy.updateMatrix();
          sprayMeshRef.current.setMatrixAt(i, _dummy.matrix);
        }

        sprayMeshRef.current.count = activeSpray;
        sprayMeshRef.current.instanceMatrix.needsUpdate = true;
        sprayMatRef.current.color.set(
          sceneryTheme === 'palm-grove' ? '#ff9ee0' : '#b8e8ff'
        );
        sprayMatRef.current.opacity = Math.min(0.48, gustNorm * 0.4 + w.lightningFlash * 0.14);
      }
    }
  });

  return (
    <group>
      {/* Wind-slanted falling rain streaks */}
      <instancedMesh
        ref={rainMeshRef}
        args={[undefined, undefined, maxRainDrops]}
        frustumCulled={false}
        visible={false}
      >
        <boxGeometry args={[1, 1, 1]} />
        <meshBasicMaterial
          ref={rainMatRef}
          color="#a8dcff"
          transparent
          opacity={0}
          depthWrite={false}
          blending={THREE.AdditiveBlending}
          fog={false}
        />
      </instancedMesh>

      {/* Dark drifting storm cloud deck overhead */}
      <instancedMesh
        ref={stormCloudRef}
        args={[undefined, undefined, maxStormClouds]}
        frustumCulled={false}
        visible={false}
      >
        <planeGeometry args={[1, 1]} />
        <meshBasicMaterial
          ref={stormCloudMatRef}
          map={stormCloudTex}
          color="#13192b"
          transparent
          opacity={0}
          depthWrite={false}
          fog={false}
          side={THREE.DoubleSide}
        />
      </instancedMesh>

      {/* Jagged 3D lightning bolt in the distant storm sky */}
      <mesh ref={boltMeshRef} geometry={boltGeo} frustumCulled={false} visible={false}>
        <meshBasicMaterial
          ref={boltMatRef}
          color="#e2f2ff"
          transparent
          opacity={0}
          depthWrite={false}
          toneMapped={false}
          blending={THREE.AdditiveBlending}
          fog={false}
          side={THREE.DoubleSide}
        />
      </mesh>

      {/* Wind-driven coastal sea-spray streaks on Island Causeway */}
      <instancedMesh
        ref={sprayMeshRef}
        args={[undefined, undefined, maxSprayParticles]}
        frustumCulled={false}
        visible={false}
      >
        <boxGeometry args={[1, 1, 1]} />
        <meshBasicMaterial
          ref={sprayMatRef}
          color="#b8e8ff"
          transparent
          opacity={0}
          depthWrite={false}
          blending={THREE.AdditiveBlending}
        />
      </instancedMesh>
    </group>
  );
}
