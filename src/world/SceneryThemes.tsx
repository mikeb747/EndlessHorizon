import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { QualityLevel, SceneryTheme } from '../store/useAppStore';
import { isAabbInFrustum, isSphereInFrustum } from './frustumCuller';
import {
  CAUSEWAY_EMBANKMENT_DROP_M,
  CAUSEWAY_EMBANKMENT_TOE_X,
  CLOUD_HORIZON_BUSH_SPACING_M,
  CLOUD_HORIZON_SPRITE_COUNT,
  computeBuildingCenterOffset,
  computeForwardScrollOffset,
  computeLinearRoadT,
  computeRoadBankLift,
  computeRoadSegmentZ,
  NEON_CITY_CURB_GAP,
  NEON_CITY_MIN_BUILDING_FRONT_X,
  NEON_CITY_SIDEWALK_HEIGHT,
  NEON_CITY_SIDEWALK_PAVED_WIDTH,
  NEON_CITY_SIDEWALK_TOTAL_WIDTH,
  PALM_GROVE_CLIFF_WIDTH,
  PALM_GROVE_LANE_STEP_M,
  PALM_GROVE_PALM_COUNT,
  ROAD_HALF_WIDTH,
  ROAD_SEGMENTS,
  ROAD_Z_FAR,
  ROAD_Z_NEAR,
  ROAD_Z_SPAN,
  RoadSample,
  sampleRoadAtZ,
  sampleRoadBankAtZ,
  WorldRuntimeState,
} from './roadMath';
import {
  computeFixedBuildingPose,
  getNeonCityBuildingLayout,
  getUnifiedSkyThemeParams,
} from './roadShaderHelpers';
import {
  createAtlasQuadrantPlaneGeometry,
  createNeonSignAtlasTexture,
  createRooftopAntennaGeometry,
  createSlantedRoofGeometry,
  resolveBuildingArchitecture,
} from './cityArchitecture';
import { OverheadMonorail } from './OverheadMonorail';
import { BranchACountrysideScenery } from './BranchACountryside';

interface SceneryThemesProps {
  runtimeRef: React.MutableRefObject<WorldRuntimeState>;
  sceneryTheme: SceneryTheme;
  quality: QualityLevel;
  neonEmissionScale: number;
}

// Module-level scratch objects (zero per-frame allocations in all useFrame callbacks)
const _dummy = new THREE.Object3D();
const _sample: RoadSample = { x: 0, y: 0, slopeX: 0, slopeY: 0 };
const _color = new THREE.Color();
const _camRight = new THREE.Vector3();
const _camUp = new THREE.Vector3();
const _camForward = new THREE.Vector3();

// Preallocated palette Color constants (avoids per-instance hex string parsing inside useFrame)
const _colCyanTrash = new THREE.Color('#00e8ff');
const _colPinkTrash = new THREE.Color('#ff3ca8');
const _colMagentaBike = new THREE.Color('#ff2a9d');
const _colCyanBike = new THREE.Color('#00f0ff');
const _colCyanRain = new THREE.Color('#5cf0ff');
const _colPinkRain = new THREE.Color('#e68aff');
const _colCyanBollard = new THREE.Color('#3cf0ff');
const _colAmberBollard = new THREE.Color('#ff9852');
const _colRoofCyan = new THREE.Color('#2ef0ff');
const _colRoofPink = new THREE.Color('#ff3ec8');
const _colRoofAmber = new THREE.Color('#ffc458');
const _colBeaconBright = new THREE.Color('#ff2b5e');
const _colBeaconDim = new THREE.Color('#4a0b1d');

// Shared precomputed non-linear LOD Z coordinates and linear UV-t values (allocated once)
const STRIP_SEGMENTS = ROAD_SEGMENTS;
const STRIP_Z = new Float32Array(STRIP_SEGMENTS + 1);
const STRIP_LINEAR_T = new Float32Array(STRIP_SEGMENTS + 1);
for (let i = 0; i <= STRIP_SEGMENTS; i++) {
  const z = computeRoadSegmentZ(i, STRIP_SEGMENTS, ROAD_Z_NEAR, ROAD_Z_FAR);
  STRIP_Z[i] = z;
  STRIP_LINEAR_T[i] = computeLinearRoadT(z, ROAD_Z_NEAR, ROAD_Z_FAR);
}

// Reusable per-frame centerline buffers for Neon City sidewalks & Causeway embankments
const _cityCenterX = new Float32Array(STRIP_SEGMENTS + 1);
const _cityCenterY = new Float32Array(STRIP_SEGMENTS + 1);
const _cityCenterBank = new Float32Array(STRIP_SEGMENTS + 1);

/**
 * Shared terrain-conforming wide ground/water ribbon matching NeonRoad's non-linear
 * LOD Z segments & linear world-meter UVs (zero per-frame allocations).
 */
function buildLevelRibbonGeometry(halfWidth: number, yOffset: number): THREE.BufferGeometry {
  const vertexCount = (STRIP_SEGMENTS + 1) * 2;
  const positions = new Float32Array(vertexCount * 3);
  const normals = new Float32Array(vertexCount * 3);
  const uvs = new Float32Array(vertexCount * 2);
  const indices: number[] = [];

  for (let i = 0; i <= STRIP_SEGMENTS; i++) {
    const z = STRIP_Z[i];
    const linearT = STRIP_LINEAR_T[i];
    const idx = i * 6;
    positions[idx + 0] = -halfWidth;
    positions[idx + 1] = yOffset;
    positions[idx + 2] = z;
    positions[idx + 3] = halfWidth;
    positions[idx + 4] = yOffset;
    positions[idx + 5] = z;

    normals[idx + 1] = 1;
    normals[idx + 4] = 1;

    uvs[i * 4 + 0] = 0;
    uvs[i * 4 + 1] = linearT;
    uvs[i * 4 + 2] = 1;
    uvs[i * 4 + 3] = linearT;

    if (i < STRIP_SEGMENTS) {
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      indices.push(a, b, c, b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

function updateLevelRibbonFromRoad(
  geo: THREE.BufferGeometry,
  rt: WorldRuntimeState,
  halfWidth: number,
  yOffset: number
): void {
  const posAttr = geo.attributes.position as THREE.BufferAttribute;
  const arr = posAttr.array as Float32Array;
  const dist = rt.distance;

  for (let i = 0; i <= STRIP_SEGMENTS; i++) {
    const z = STRIP_Z[i];
    sampleRoadAtZ(
      dist,
      z,
      _sample,
      rt.elevationProfile,
      rt.workoutElapsedSec,
      rt.freeRideTerrain
    );
    const yGround = _sample.y + yOffset;
    const idx = i * 6;
    arr[idx + 0] = _sample.x - halfWidth;
    arr[idx + 1] = yGround;
    arr[idx + 2] = z;
    arr[idx + 3] = _sample.x + halfWidth;
    arr[idx + 4] = yGround;
    arr[idx + 5] = z;
  }

  posAttr.needsUpdate = true;
}

function resolvePublicAssetUrl(assetPath: string): string {
  const base =
    typeof import.meta !== 'undefined' &&
    import.meta.env &&
    typeof import.meta.env.BASE_URL === 'string'
      ? import.meta.env.BASE_URL
      : '/';
  const cleanBase = base.endsWith('/') ? base : `${base}/`;
  const cleanPath = assetPath.replace(/^\/+/, '');
  return `${cleanBase}${cleanPath}`;
}

/**
 * Unified single-draw-call full-screen shader rendering Sky Gradient + Twinkling Stars +
 * Synthwave Horizon Sun + Soft Outer Halo OR 360° Equirectangular Panorama Skybox across all
 * scenery themes. Reconstructs exact camera view rays per pixel (zero overdraw, zero per-frame
 * allocations) and smoothly tracks camera FOV, aspect ratio, world yaw, and horizon elevation.
 */
function UnifiedSynthwaveSky({
  theme,
  runtimeRef,
}: {
  theme: SceneryTheme;
  runtimeRef: React.MutableRefObject<WorldRuntimeState>;
}) {
  const invalidate = useThree((s) => s.invalidate);
  const loadedTexturesRef = useRef<Map<string, THREE.Texture>>(new Map());
  const loadedCubemapsRef = useRef<Map<string, THREE.CubeTexture>>(new Map());

  const fallbackTexture = useMemo(() => {
    const data = new Uint8Array([16, 28, 54, 255]);
    const tex = new THREE.DataTexture(data, 1, 1, THREE.RGBAFormat);
    tex.needsUpdate = true;
    return tex;
  }, []);

  const fallbackCubeTexture = useMemo(() => {
    const c = document.createElement('canvas');
    c.width = 1;
    c.height = 1;
    const ctx = c.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#101c36';
      ctx.fillRect(0, 0, 1, 1);
    }
    const cube = new THREE.CubeTexture([c, c, c, c, c, c]);
    cube.colorSpace = THREE.NoColorSpace;
    cube.needsUpdate = true;
    return cube;
  }, []);

  const material = useMemo(() => {
    const initial = getUnifiedSkyThemeParams(theme);
    return new THREE.ShaderMaterial({
      depthTest: false,
      depthWrite: false,
      fog: false,
      uniforms: {
        uTheme: { value: initial.shaderIndex },
        uTime: { value: 0 },
        uHorizonElev: { value: -0.01 },
        uWorldYaw: { value: 0 },
        uSkyboxYawOffset: { value: initial.skyboxYawOffset },
        uSunElev: { value: initial.sunBaseElev },
        uSunRadius: { value: initial.sunAngularRadius },
        uHaloColor: { value: new THREE.Color(initial.haloColorHex) },
        uFogColor: { value: new THREE.Color('#130728') },
        uCamRight: { value: new THREE.Vector3(1, 0, 0) },
        uCamUp: { value: new THREE.Vector3(0, 1, 0) },
        uCamForward: { value: new THREE.Vector3(0, 0, -1) },
        uAspect: { value: 1.77 },
        uTanHalfFov: { value: Math.tan(THREE.MathUtils.degToRad(30)) },
        uCloudCover: { value: 0 },
        uStormDarkness: { value: 0 },
        uLightningFlash: { value: 0 },
        uFogFactor: { value: 0 },
        uSkyboxMap: { value: fallbackTexture },
        uUseSkybox: { value: 0 },
        uSkyboxCube: { value: fallbackCubeTexture },
        uUseCubemap: { value: 0 },
        uSkyboxGain: { value: initial.skyboxGain },
      },
      vertexShader: `
        varying vec2 vNdc;
        void main() {
          vNdc = position.xy;
          gl_Position = vec4(position.xy, 0.9999, 1.0);
        }
      `,
      fragmentShader: `
        varying vec2 vNdc;

        uniform float uTheme;
        uniform float uTime;
        uniform float uHorizonElev;
        uniform float uWorldYaw;
        uniform float uSkyboxYawOffset;
        uniform float uSunElev;
        uniform float uSunRadius;
        uniform vec3 uHaloColor;
        uniform vec3 uFogColor;
        uniform vec3 uCamRight;
        uniform vec3 uCamUp;
        uniform vec3 uCamForward;
        uniform float uAspect;
        uniform float uTanHalfFov;
        uniform float uCloudCover;
        uniform float uStormDarkness;
        uniform float uLightningFlash;
        uniform float uFogFactor;
        uniform sampler2D uSkyboxMap;
        uniform float uUseSkybox;
        uniform samplerCube uSkyboxCube;
        uniform float uUseCubemap;
        uniform float uSkyboxGain;

        float hash21(vec2 p) {
          p = fract(p * vec2(123.34, 456.21));
          p += dot(p, p + 45.32);
          return fract(p.x * p.y);
        }

        float valueNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          float a = hash21(i);
          float b = hash21(i + vec2(1.0, 0.0));
          float c = hash21(i + vec2(0.0, 1.0));
          float d = hash21(i + vec2(1.0, 1.0));
          return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
        }

        float fbmClouds(vec2 p) {
          float v = 0.0;
          v += 0.55 * valueNoise(p);
          v += 0.30 * valueNoise(p * 2.07 + vec2(3.1, -1.7));
          v += 0.15 * valueNoise(p * 4.13 - vec2(1.4, 2.3));
          return v;
        }

        // Procedural 360-degree Neon City skyline band anchored firmly at elev <= 0 (zero bottom gap)
        void renderNeonCitySkyline(float worldAz, float elev, inout vec3 skyCol) {
          float u = fract(worldAz / 6.2831853);

          // Layer 1: Far mega-towers & spires (64 seamless slots around 360 deg)
          float farSlots = 64.0;
          float fSlot = floor(u * farSlots);
          float fLocal = fract(u * farSlots);
          float fRnd = hash21(vec2(fSlot, 13.7));
          float fRnd2 = hash21(vec2(fSlot, 47.3));
          float farBaseH = 0.048 + fRnd * 0.105;
          // Stepped crown & spire variation
          float farStep = (fLocal > 0.18 && fLocal < 0.82 && fRnd2 > 0.45) ? 0.022 * fRnd2 : 0.0;
          float farSpire = (abs(fLocal - 0.5) < 0.045 && fRnd > 0.65) ? 0.042 : 0.0;
          float farH = farBaseH + farStep + farSpire;
          float farGap = step(0.05, fLocal) * step(fLocal, 0.95);
          // Below elev=0.0 always solid so zero sky gap can ever peek between towers
          float farSolid = elev <= 0.002 ? 1.0 : farGap * (1.0 - smoothstep(farH - 0.003, farH + 0.003, elev));

          if (farSolid > 0.001) {
            vec3 farBody = mix(vec3(0.055, 0.028, 0.15), vec3(0.11, 0.045, 0.25), clamp(elev / max(0.04, farH), 0.0, 1.0));
            // Subtle distant lit window bands
            float wx = floor(fLocal * 6.0);
            float wy = floor(max(0.0, elev) * 185.0);
            float wLit = step(0.68, hash21(vec2(fSlot * 7.0 + wx, wy)))
              * step(0.008, elev)
              * step(elev, farBaseH - 0.008)
              * farGap;
            vec3 farWinCol = mix(vec3(0.15, 0.82, 1.0), vec3(1.0, 0.28, 0.78), step(0.55, fRnd2));
            farBody += farWinCol * wLit * 0.34;
            skyCol = mix(skyCol, farBody, farSolid * 0.96);
          }

          // Layer 2: Closer hero skyline silhouette with crisp cyan/magenta neon windows & roof trim
          float nearSlots = 44.0;
          float nSlot = floor(u * nearSlots + 0.35);
          float nLocal = fract(u * nearSlots + 0.35);
          float nRnd = hash21(vec2(nSlot, 91.1));
          float nRnd2 = hash21(vec2(nSlot, 29.4));
          float nearBaseH = 0.032 + nRnd * 0.072;
          float nearCrown = (nLocal > 0.22 && nLocal < 0.78 && nRnd2 > 0.5) ? 0.012 : 0.0;
          float nearH = nearBaseH + nearCrown;
          float nearGap = step(0.08, nLocal) * step(nLocal, 0.92);
          float nearSolid = elev <= 0.001 ? 1.0 : nearGap * (1.0 - smoothstep(nearH - 0.0025, nearH + 0.0025, elev));

          if (nearSolid > 0.001) {
            vec3 nearBody = mix(vec3(0.032, 0.016, 0.095), vec3(0.075, 0.032, 0.185), clamp(elev / max(0.03, nearH), 0.0, 1.0));
            // Crisp glowing skyscraper window grid
            float wCol = floor(nLocal * 8.0);
            float wRow = floor(max(0.0, elev) * 230.0);
            float cellF = fract(nLocal * 8.0);
            float rowF = fract(max(0.0, elev) * 230.0);
            float winMask = step(0.22, cellF) * step(cellF, 0.78) * step(0.28, rowF) * step(rowF, 0.72);
            float isLit = step(0.58, hash21(vec2(nSlot * 13.0 + wCol, wRow)))
              * step(0.005, elev)
              * step(elev, nearBaseH - 0.005)
              * nearGap;
            vec3 winCol = mix(
              vec3(0.08, 0.92, 1.0),
              mix(vec3(1.0, 0.24, 0.76), vec3(1.0, 0.80, 0.36), step(0.82, nRnd)),
              step(0.48, hash21(vec2(nSlot, wRow * 3.1)))
            );
            nearBody += winCol * winMask * isLit * 0.62;

            // Neon roofline trim & occasional blinking aviation beacon
            float roofLine = (1.0 - smoothstep(0.0, 0.0032, abs(elev - nearBaseH))) * nearGap;
            vec3 trimCol = nRnd2 > 0.5 ? vec3(0.10, 0.95, 1.0) : vec3(1.0, 0.25, 0.78);
            nearBody += trimCol * roofLine * 0.68;

            skyCol = mix(skyCol, nearBody, nearSolid);
          }

          // Subtle blinking red aircraft warning beacons on tall far spires
          if (fRnd > 0.68 && abs(fLocal - 0.5) < 0.055) {
            float blink = 0.35 + 0.65 * smoothstep(-0.2, 0.6, sin(uTime * 2.6 + fSlot * 1.9));
            float beaconD = length(vec2((fLocal - 0.5) * 1.1, (elev - (farBaseH + farStep + 0.036)) * 28.0));
            skyCol += vec3(1.0, 0.16, 0.32) * exp(-beaconD * beaconD * 32.0) * blink * 0.95;
          }
        }

        void main() {
          vec3 rayDir = normalize(
            uCamForward
            + uCamRight * (vNdc.x * uAspect * uTanHalfFov)
            + uCamUp * (vNdc.y * uTanHalfFov)
          );

          // Rotate view ray by player's accumulated world heading so the 360° skybox stays anchored
          // in world space rather than following the player turning through corners.
          float yawTotal = uWorldYaw + uSkyboxYawOffset;
          float cy = cos(yawTotal);
          float sy = sin(yawTotal);
          vec3 worldRay = vec3(
            rayDir.x * cy - rayDir.z * sy,
            rayDir.y,
            rayDir.x * sy + rayDir.z * cy
          );
          float worldAz = atan(worldRay.x, -worldRay.z);

          // Anchor elev == 0.0 to the exact minimum visible terrain edge (zero gap under skybox objects)
          float elev = rayDir.y - uHorizonElev;
          vec3 skyCol;

          if (uTheme > 3.5) {
            // 360° Cubemap (Neon Skyline) or Equirectangular Panorama Skybox (Morning City)
            // Anchor horizon equator flush to exact terrain horizon (elev == 0) with zero bottom gap.
            if (uUseCubemap > 0.5) {
              // The cubemap PNG skyline waterline sits near y = -0.16 below the cube equator;
              // anchor that waterline flush to the exact terrain horizon (elev == 0) and lift the
              // glowing skyscraper silhouettes clearly above the roadside buildings with zero gap below.
              float cubeY = elev * 0.82 - 0.16;
              vec3 cubeDir = normalize(vec3(worldRay.x, cubeY, worldRay.z));
              skyCol = textureCube(uSkyboxCube, cubeDir).rgb * uSkyboxGain;
            } else if (uUseSkybox > 0.5) {
              float eqU = fract(worldAz / 6.2831853 + 0.5);
              float eqPitch = asin(clamp(elev, -1.0, 1.0));
              float eqV = clamp(0.5 + eqPitch / 3.14159265, 0.002, 0.998);
              vec3 pano = texture2D(uSkyboxMap, vec2(eqU, eqV)).rgb * uSkyboxGain;
              if (uTheme > 4.5) {
                // Morning City: subtle warm pre-sunrise golden-yellow luminance kiss
                pano *= vec3(1.06, 1.02, 0.91);
                float dawnGlow = exp(-pow(max(0.0, elev) / 0.16, 2.0)) * smoothstep(-0.02, 0.03, elev);
                pano += vec3(0.14, 0.11, 0.04) * dawnGlow;
              }
              skyCol = pano;
            } else if (uTheme > 4.5) {
              // Brief fallback gradient while morning-city-skyline.webp loads
              vec3 nadirCol = vec3(0.07, 0.08, 0.13);
              vec3 horCol   = vec3(0.86, 0.64, 0.42);
              vec3 midCol   = vec3(0.24, 0.30, 0.48);
              vec3 topCol   = vec3(0.09, 0.14, 0.28);
              vec3 upper = mix(horCol, midCol, smoothstep(0.0, 0.24, max(0.0, elev)));
              upper = mix(upper, topCol, smoothstep(0.20, 0.68, max(0.0, elev)));
              skyCol = mix(nadirCol, upper, smoothstep(-0.015, 0.02, elev));
            } else {
              // Brief fallback gradient while neon-city-skyline-at-night.webp loads
              vec3 nadirCol = vec3(0.06, 0.09, 0.15);
              vec3 horCol   = vec3(0.18, 0.32, 0.54);
              vec3 midCol   = vec3(0.11, 0.20, 0.36);
              vec3 topCol   = vec3(0.06, 0.12, 0.24);
              vec3 upper = mix(horCol, midCol, smoothstep(0.0, 0.24, max(0.0, elev)));
              upper = mix(upper, topCol, smoothstep(0.20, 0.68, max(0.0, elev)));
              skyCol = mix(nadirCol, upper, smoothstep(-0.015, 0.02, elev));
            }
          } else if (uTheme > 2.5) {
            // Island Causeway
            vec3 nadirCol = vec3(0.045, 0.095, 0.18);
            vec3 horCol   = vec3(0.76, 0.36, 0.48);
            vec3 midCol   = vec3(0.11, 0.24, 0.42);
            vec3 topCol   = vec3(0.03, 0.06, 0.16);
            vec3 upper = mix(horCol, midCol, smoothstep(0.0, 0.26, max(0.0, elev)));
            upper = mix(upper, topCol, smoothstep(0.22, 0.74, max(0.0, elev)));
            // Solid sea-toned lower hemisphere flush with water horizon (no sky gap under horizon)
            skyCol = mix(nadirCol, upper, smoothstep(-0.015, 0.018, elev));
          } else if (uTheme > 1.5) {
            // Cloud Horizon
            vec3 nadirCol = vec3(0.08, 0.04, 0.22);
            vec3 horCol   = vec3(0.86, 0.34, 0.62);
            vec3 midCol   = vec3(0.38, 0.11, 0.56);
            vec3 topCol   = vec3(0.07, 0.035, 0.22);
            vec3 upper = mix(horCol, midCol, smoothstep(0.0, 0.28, max(0.0, elev)));
            upper = mix(upper, topCol, smoothstep(0.24, 0.78, max(0.0, elev)));
            skyCol = mix(nadirCol, upper, smoothstep(-0.02, 0.025, elev));
          } else if (uTheme > 0.5) {
            // Palm Grove: deep midnight cosmos + glowing electric cyan nebula -> magenta -> coral-gold sunset horizon
            vec3 nadirCol = vec3(0.06, 0.11, 0.24);
            vec3 goldHor  = vec3(1.0, 0.68, 0.28);
            vec3 coralHor = vec3(0.95, 0.26, 0.44);
            vec3 magMid   = vec3(0.36, 0.08, 0.42);
            vec3 deepTop  = vec3(0.035, 0.055, 0.22);

            float ePos = max(0.0, elev);
            vec3 upper = mix(goldHor, coralHor, smoothstep(0.0, 0.075, ePos));
            upper = mix(upper, magMid, smoothstep(0.065, 0.20, ePos));
            upper = mix(upper, deepTop, smoothstep(0.18, 0.40, ePos));
            skyCol = mix(nadirCol, upper, smoothstep(-0.015, 0.02, elev));

            // Glowing electric cyan-teal cosmic nebula clouds across the 360° upper sky
            if (elev > 0.14) {
              vec2 nebUv = vec2(worldAz * 2.6 + 0.4, elev * 4.8);
              float nebN = fbmClouds(nebUv + vec2(uTime * 0.008, 0.0));
              float nebN2 = fbmClouds(nebUv * 1.9 - vec2(1.4, 2.2));
              float nebMask = smoothstep(0.36, 0.74, nebN * 0.65 + nebN2 * 0.35)
                * smoothstep(0.16, 0.27, elev)
                * (1.0 - smoothstep(0.46, 0.72, elev));
              float pocket = 0.62 + 0.45 * smoothstep(0.08, 0.65, abs(sin(worldAz - 0.12)));
              skyCol += vec3(0.0, 0.78, 1.0) * nebMask * pocket * 0.78 * (1.0 - uCloudCover * 0.88);
            }
          } else {
            // Neon City
            vec3 nadirCol = vec3(0.032, 0.016, 0.095);
            vec3 horCol   = vec3(0.28, 0.09, 0.46);
            vec3 midCol   = vec3(0.09, 0.035, 0.23);
            vec3 topCol   = vec3(0.028, 0.012, 0.09);
            vec3 upper = mix(horCol, midCol, smoothstep(0.0, 0.22, max(0.0, elev)));
            upper = mix(upper, topCol, smoothstep(0.18, 0.68, max(0.0, elev)));
            skyCol = mix(nadirCol, upper, smoothstep(-0.015, 0.02, elev));
          }

          // 2) Procedural 360° world-anchored twinkling stars across upper sky (procedural sky themes)
          if (uTheme < 3.5 && elev > 0.05) {
            float el = asin(clamp(worldRay.y, -1.0, 1.0));
            vec2 starGrid = vec2(worldAz * 34.0, el * 34.0);
            vec2 cell = floor(starGrid);
            vec2 f = fract(starGrid) - 0.5;
            float rnd = hash21(cell);
            if (rnd > 0.89) {
              vec2 starOff = vec2(hash21(cell + 17.3) - 0.5, hash21(cell + 41.9) - 0.5) * 0.62;
              float distToStar = length(f - starOff);
              float starRadius = mix(0.045, 0.09, fract(rnd * 27.1));
              float starCore = 1.0 - smoothstep(0.0, starRadius, distToStar);
              float twinkle = 0.68 + 0.32 * sin(uTime * (1.8 + fract(rnd * 13.7) * 2.4) + rnd * 62.8);
              float horizonFade = smoothstep(0.06, 0.24, elev);
              float starVis = clamp(1.0 - uCloudCover * 0.92, 0.0, 1.0);
              skyCol += vec3(0.86, 0.94, 1.0) * starCore * twinkle * horizonFade * 0.95 * starVis;
            }
          }

          // 3) 360° World-Anchored Synthwave Horizon Sun / Palm Grove Stacked Double Cosmic Moon
          if (uTheme < 3.5 && worldRay.z < -0.15) {
            float invZ = 1.0 / max(0.15, -worldRay.z);
            vec2 proj = vec2(worldRay.x * invZ, elev * invZ - uSunElev);
            vec2 sunP = proj / max(0.05, uSunRadius);
            float sunD = length(sunP);
            float sunVis = clamp(1.0 - uCloudCover * 0.72, 0.18, 1.0);

            if (uTheme > 0.5 && uTheme < 1.5) {
              // PALM GROVE: Iconic stacked double cosmic moon + radiant low horizon sun core + sunset clouds
              float outerHalo = exp(-sunD * sunD * 0.65) * 0.34;
              skyCol += vec3(1.0, 0.28, 0.68) * outerHalo * sunVis;

              // A) Upper glowing magenta-violet crescent planet/moon crowning behind the main supermoon
              vec2 upperP = (sunP - vec2(0.0, 0.44)) / 0.94;
              float upperD = length(upperP);
              if (upperD < 1.04) {
                float upperEdge = 1.0 - smoothstep(0.95, 1.01, upperD);
                float lunarTex = fbmClouds(upperP * 4.2 + vec2(4.2, 1.7));
                vec3 upperDark = vec3(0.42, 0.07, 0.66);
                vec3 upperBright = vec3(1.0, 0.38, 0.98);
                vec3 upperCol = mix(upperDark, upperBright, smoothstep(0.24, 0.80, lunarTex));
                float rimGlow = smoothstep(0.76, 0.99, upperD) * smoothstep(-0.05, 0.75, upperP.y);
                upperCol += vec3(1.0, 0.82, 1.0) * rimGlow * 1.1;
                skyCol = mix(skyCol, upperCol, clamp(upperEdge * sunVis, 0.0, 1.0));
              }

              // B) Main massive marbled golden-coral-pink full supermoon
              if (sunD < 1.03) {
                float yMoon = clamp(sunP.y * 0.5 + 0.5, 0.0, 1.0);
                float moonEdge = 1.0 - smoothstep(0.96, 1.01, sunD);
                float m1 = fbmClouds(sunP * 3.8 + vec2(1.1, 2.8));
                float m2 = fbmClouds(sunP * 8.0 - vec2(2.6, 0.9));
                float craters = smoothstep(0.28, 0.74, m1 * 0.65 + m2 * 0.35);

                vec3 botGold = vec3(1.0, 0.88, 0.40);
                vec3 midCoral = vec3(0.98, 0.32, 0.48);
                vec3 topPink = vec3(0.94, 0.24, 0.66);
                vec3 baseMoon = mix(botGold, midCoral, smoothstep(0.08, 0.56, yMoon));
                baseMoon = mix(baseMoon, topPink, smoothstep(0.55, 1.0, yMoon));

                vec3 brightPatch = mix(vec3(1.0, 0.96, 0.70), vec3(1.0, 0.84, 0.78), yMoon);
                vec3 moonCol = mix(baseMoon * 0.72, brightPatch, craters * 0.92);

                float topRim = smoothstep(0.84, 0.99, sunD) * smoothstep(-0.1, 0.85, sunP.y);
                moonCol += vec3(1.0, 0.90, 0.74) * topRim * 0.62;
                moonCol = mix(moonCol, vec3(1.0, 0.95, 0.70), smoothstep(0.26, 0.0, yMoon) * 0.72);
                skyCol = mix(skyCol, moonCol, clamp(moonEdge * sunVis, 0.0, 1.0));
              }

              // C) Blazing white-gold low horizon sun core right at the vanishing point
              vec2 lowSunP = vec2(worldRay.x * invZ, elev * invZ - 0.015) / 0.048;
              float lowSunD = length(lowSunP);
              float coreBloom = exp(-lowSunD * lowSunD * 0.25) * 0.68 + exp(-lowSunD * lowSunD * 1.9) * 0.95;
              skyCol += vec3(1.0, 0.94, 0.70) * coreBloom * smoothstep(-0.02, 0.03, elev) * sunVis;
            } else {
              // Soft outer halo glow around the horizon sun (Neon City, Cloud Horizon, Island Causeway)
              float halo = exp(-sunD * sunD * 1.45) * 0.24;
              skyCol += uHaloColor * halo;

              if (sunD < 1.02) {
                float y = clamp(sunP.y * 0.5 + 0.5, 0.0, 1.0);
                vec3 sunCol;
                float alpha = 1.0 - smoothstep(0.955, 1.0, sunD);

                if (uTheme > 2.5) {
                  // Island Causeway coastal sunset orb
                  vec3 topCol = vec3(1.0, 0.78, 0.44);
                  vec3 midCol = vec3(0.98, 0.46, 0.44);
                  vec3 botCol = vec3(0.86, 0.28, 0.56);
                  sunCol = mix(botCol, midCol, smoothstep(0.0, 0.48, y));
                  sunCol = mix(sunCol, topCol, smoothstep(0.45, 1.0, y));
                  float stripeAlpha = 1.0;
                  if (y < 0.46) {
                    float stripeWave = fract(y * 16.0 - uTime * 0.04);
                    float gapThickness = mix(0.38, 0.08, y / 0.46);
                    stripeAlpha = step(gapThickness, stripeWave);
                  }
                  alpha *= stripeAlpha;
                  sunCol *= 1.12;
                } else if (uTheme > 1.5) {
                  // Cloud Horizon radiant white-cyan glowing orb
                  vec3 core = vec3(0.95, 0.99, 1.0);
                  vec3 mid = vec3(0.45, 0.92, 1.0);
                  vec3 rim = vec3(0.92, 0.45, 0.98);
                  sunCol = mix(core, mid, smoothstep(0.18, 0.86, sunD));
                  sunCol = mix(sunCol, rim, smoothstep(0.84, 1.0, sunD));
                  sunCol *= 1.15;
                } else {
                  // Neon City electric magenta to hot orange
                  vec3 topCol = vec3(0.98, 0.14, 0.74);
                  vec3 midCol = vec3(0.98, 0.32, 0.56);
                  vec3 botCol = vec3(1.0, 0.68, 0.22);
                  sunCol = mix(botCol, midCol, smoothstep(0.0, 0.55, y));
                  sunCol = mix(sunCol, topCol, smoothstep(0.50, 1.0, y));
                  float stripeAlpha = 1.0;
                  if (y < 0.62) {
                    float stripeWave = fract(y * 18.0 - uTime * 0.06);
                    float gapThickness = mix(0.46, 0.10, y / 0.62);
                    stripeAlpha = step(gapThickness, stripeWave);
                  }
                  alpha *= stripeAlpha;
                  sunCol *= 1.1;
                }

                // Clip bottom of sun cleanly at the exact terrain horizon line (elev == 0)
                alpha *= smoothstep(-0.008, 0.01, elev);
                skyCol = mix(skyCol, sunCol, clamp(alpha * sunVis, 0.0, 1.0));
              }
            }
          }

          // 3b) 360° Horizon Silhouettes anchored solidly down to nadir (ZERO gap beneath skybox objects)
          if (uTheme < 0.5) {
            // Neon City: 360-degree illuminated cyberpunk skyline along the bottom of the skybox
            renderNeonCitySkyline(worldAz, elev, skyCol);
          } else if (uTheme > 0.5 && uTheme < 1.5) {
            // Palm Grove: 360° billowing sunset clouds & solid distant coastal mountain range
            if (elev > 0.005 && elev < 0.34) {
              float wingMask = smoothstep(0.14, 0.34, abs(sin(worldAz))) * 0.85 + 0.15;
              vec2 cUv = vec2(worldAz * 4.8 + uTime * 0.012, elev * 8.4);
              float cn = fbmClouds(cUv);
              float cn2 = fbmClouds(cUv * 2.0 + vec2(3.7, -1.2));
              float billow = smoothstep(0.40, 0.74, cn * 0.68 + cn2 * 0.32);
              float heightEnv = smoothstep(0.01, 0.075, elev) * (1.0 - smoothstep(0.18, 0.33, elev));
              float cloudAlpha = billow * wingMask * heightEnv * (1.0 - uCloudCover * 0.68);

              vec3 cloudBelly = vec3(0.20, 0.08, 0.38);
              vec3 cloudLit = mix(vec3(1.0, 0.44, 0.58), vec3(1.0, 0.20, 0.68), smoothstep(0.04, 0.22, elev));
              vec3 pinkCloudCol = mix(cloudBelly, cloudLit, smoothstep(0.42, 0.76, cn2));
              skyCol = mix(skyCol, pinkCloudCol, clamp(cloudAlpha * 0.94, 0.0, 0.94));
            }

            // Solid coastal ridge silhouette extending all the way down below elev <= 0 (zero gap)
            float peakWave =
              0.014 +
              0.020 * abs(sin(worldAz * 5.0 + 0.4)) +
              0.014 * abs(sin(worldAz * 11.0 - 1.1)) +
              0.008 * sin(worldAz * 20.0) * 0.5 +
              0.036 * smoothstep(0.26, 0.85, abs(sin(worldAz)));
            float ridgeMask = 1.0 - smoothstep(peakWave - 0.004, peakWave + 0.005, elev);
            vec3 distantRidgeCol = mix(vec3(0.13, 0.16, 0.36), vec3(0.07, 0.10, 0.24), smoothstep(0.15, 0.7, abs(sin(worldAz))));
            skyCol = mix(skyCol, distantRidgeCol, ridgeMask * 0.95);
          }

          // 4) Dynamic weather: 360° world-anchored storm clouds, dense distance fog veil & lightning flash
          if (uCloudCover > 0.01 && elev > -0.04) {
            vec2 cloudUv = worldRay.xz / max(0.14, elev + 0.22);
            cloudUv *= 1.15;
            cloudUv.x += uTime * 0.045;
            cloudUv.y -= uTime * 0.025;
            float n = fbmClouds(cloudUv);
            float cloudMask = smoothstep(0.48 - uCloudCover * 0.24, 0.78, n) * smoothstep(-0.02, 0.18, elev);
            vec3 stormDarkCol = vec3(0.055, 0.07, 0.13);
            vec3 stormRimCol = vec3(0.16, 0.20, 0.34) + vec3(0.55, 0.72, 1.0) * uLightningFlash * 0.95;
            vec3 cloudCol = mix(stormDarkCol, stormRimCol, smoothstep(0.45, 0.85, n));
            skyCol = mix(skyCol, cloudCol, clamp(cloudMask * uCloudCover * 0.92, 0.0, 0.94));
          }

          // Overcast storm darkening & thick far-range atmospheric fog dissolve matching scene.fog
          skyCol *= (1.0 - uStormDarkness * 0.42);
          if (uFogFactor > 0.005) {
            float fogHorizon = (1.0 - smoothstep(0.02, 0.56, max(0.0, elev))) * uFogFactor;
            float fogUpper = 0.34 * uFogFactor;
            float fogMix = clamp(max(fogHorizon * 0.96, fogUpper), 0.0, 0.97);
            skyCol = mix(skyCol, uFogColor, fogMix);
          }

          // Lightning sheet illumination across upper clouds & horizon
          skyCol += vec3(0.42, 0.58, 0.85) * uLightningFlash * (0.28 + 0.45 * smoothstep(0.0, 0.45, max(0.0, elev)));

          gl_FragColor = vec4(skyCol, 1.0);
        }
      `,
    });
  }, [fallbackTexture, fallbackCubeTexture]);

  useEffect(() => {
    const params = getUnifiedSkyThemeParams(theme);
    material.uniforms.uTheme.value = params.shaderIndex;
    material.uniforms.uSunRadius.value = params.sunAngularRadius;
    material.uniforms.uSkyboxGain.value = params.skyboxGain;
    material.uniforms.uSkyboxYawOffset.value = params.skyboxYawOffset;
    (material.uniforms.uHaloColor.value as THREE.Color).set(params.haloColorHex);

    let cancelled = false;

    // 1) 6-face OpenGL Cubemap skybox (Neon Skyline)
    if (params.skyboxCubeFaces) {
      const cubeKey = params.skyboxCubeFaces.join('|');
      const cachedCube = loadedCubemapsRef.current.get(cubeKey);
      material.uniforms.uUseSkybox.value = 0;
      if (cachedCube) {
        material.uniforms.uSkyboxCube.value = cachedCube;
        material.uniforms.uUseCubemap.value = 1;
        invalidate();
        return;
      }

      material.uniforms.uUseCubemap.value = 0;
      const cubeLoader = new THREE.CubeTextureLoader();
      const resolvedUrls = params.skyboxCubeFaces.map((p) => resolvePublicAssetUrl(p));
      cubeLoader.load(
        resolvedUrls,
        (cubeTex) => {
          cubeTex.minFilter = THREE.LinearFilter;
          cubeTex.magFilter = THREE.LinearFilter;
          cubeTex.generateMipmaps = false;
          cubeTex.colorSpace = THREE.NoColorSpace;
          cubeTex.needsUpdate = true;

          loadedCubemapsRef.current.set(cubeKey, cubeTex);
          if (!cancelled) {
            material.uniforms.uSkyboxCube.value = cubeTex;
            material.uniforms.uUseCubemap.value = 1;
            invalidate();
          }
        },
        undefined,
        () => {
          if (!cancelled) {
            material.uniforms.uUseCubemap.value = 0;
          }
        }
      );

      return () => {
        cancelled = true;
      };
    }

    material.uniforms.uUseCubemap.value = 0;
    material.uniforms.uSkyboxCube.value = fallbackCubeTexture;

    // 2) Equirectangular 360° Panorama skybox (Morning City)
    if (!params.skyboxAssetPath) {
      material.uniforms.uUseSkybox.value = 0;
      material.uniforms.uSkyboxMap.value = fallbackTexture;
      invalidate();
      return;
    }

    const assetPath = params.skyboxAssetPath;
    const cached = loadedTexturesRef.current.get(assetPath);
    if (cached) {
      material.uniforms.uSkyboxMap.value = cached;
      material.uniforms.uUseSkybox.value = 1;
      invalidate();
      return;
    }

    material.uniforms.uUseSkybox.value = 0;
    const loader = new THREE.TextureLoader();
    loader.load(
      resolvePublicAssetUrl(assetPath),
      (tex) => {
        tex.wrapS = THREE.RepeatWrapping;
        tex.wrapT = THREE.ClampToEdgeWrapping;
        tex.minFilter = THREE.LinearFilter;
        tex.magFilter = THREE.LinearFilter;
        tex.generateMipmaps = false;
        tex.colorSpace = THREE.NoColorSpace;
        tex.needsUpdate = true;

        loadedTexturesRef.current.set(assetPath, tex);
        if (!cancelled) {
          material.uniforms.uSkyboxMap.value = tex;
          material.uniforms.uUseSkybox.value = 1;
          invalidate();
        }
      },
      undefined,
      () => {
        if (!cancelled) {
          material.uniforms.uUseSkybox.value = 0;
        }
      }
    );

    return () => {
      cancelled = true;
    };
  }, [theme, material, fallbackTexture, fallbackCubeTexture, invalidate]);

  useEffect(
    () => () => {
      material.dispose();
      fallbackTexture.dispose();
      fallbackCubeTexture.dispose();
      loadedTexturesRef.current.forEach((tex) => tex.dispose());
      loadedTexturesRef.current.clear();
      loadedCubemapsRef.current.forEach((cube) => cube.dispose());
      loadedCubemapsRef.current.clear();
    },
    [material, fallbackTexture, fallbackCubeTexture]
  );

  useFrame((state, delta) => {
    const dt = Math.min(0.1, delta);
    const cam = state.camera as THREE.PerspectiveCamera;
    const params = getUnifiedSkyThemeParams(theme);
    const rt = runtimeRef.current;

    // Extract camera basis into module-level scratch vectors (ZERO allocations)
    cam.matrixWorld.extractBasis(_camRight, _camUp, _camForward);
    _camForward.negate();

    (material.uniforms.uCamRight.value as THREE.Vector3).copy(_camRight);
    (material.uniforms.uCamUp.value as THREE.Vector3).copy(_camUp);
    (material.uniforms.uCamForward.value as THREE.Vector3).copy(_camForward);
    material.uniforms.uAspect.value = cam.aspect;
    material.uniforms.uTanHalfFov.value = Math.tan(THREE.MathUtils.degToRad(cam.fov * 0.5));
    material.uniforms.uTime.value += dt;
    material.uniforms.uWorldYaw.value = rt.worldHeadingRad;
    material.uniforms.uHorizonElev.value = rt.horizonElevRad;

    const damp = Math.min(1, dt * 4);
    const targetSunElev = params.sunBaseElev + rt.currentGrade * 0.38;
    material.uniforms.uSunElev.value +=
      (targetSunElev - material.uniforms.uSunElev.value) * damp;

    const sceneFog = state.scene.fog;
    if (sceneFog && 'color' in sceneFog) {
      (material.uniforms.uFogColor.value as THREE.Color).copy(sceneFog.color);
    }

    const w = rt.weather.current;
    material.uniforms.uCloudCover.value = w.cloudCover;
    material.uniforms.uStormDarkness.value = w.stormDarkness;
    material.uniforms.uLightningFlash.value = w.lightningFlash;
    material.uniforms.uFogFactor.value = w.fogFactor;
  });

  return (
    <mesh material={material} frustumCulled={false} renderOrder={-100}>
      <planeGeometry args={[2, 2]} />
    </mesh>
  );
}

/**
 * High-resolution alpha-cutout feathered coconut palm frond texture (256x512 RGBA).
 * Renders a dark tropical silhouetted spine + 44 delicate curved pinnate leaflets with
 * warm sunset-magenta backlit rim edges, matching the lush silhouette palms in the reference.
 */
function createPalmFrondTexture(): THREE.CanvasTexture {
  const w = 256;
  const h = 512;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, w, h);

  const cx = w * 0.5;

  // Central tapered frond spine (rachis)
  ctx.strokeStyle = '#12051e';
  ctx.lineCap = 'round';
  for (let i = 0; i < 16; i++) {
    const t0 = i / 16;
    const t1 = (i + 1) / 16;
    ctx.lineWidth = Math.max(2, (1 - t0) * 8);
    ctx.beginPath();
    ctx.moveTo(cx, t0 * h);
    ctx.lineTo(cx, t1 * h);
    ctx.stroke();
  }

  // 24 pairs of gracefully curved feathered pinnate leaflets along both sides of the spine
  const pairs = 24;
  for (let i = 0; i < pairs; i++) {
    const t = 0.06 + (i / (pairs - 1)) * 0.9;
    const y = t * h;
    // Envelope widest in the middle of the frond, tapering cleanly at base and tip
    const env = Math.sin(Math.pow(t, 0.85) * Math.PI);
    const leafLen = 28 + env * 94;
    const droop = 18 + t * 28;
    const leafW = 4.2 + env * 4.5;

    for (const side of [-1, 1]) {
      const tipX = cx + side * leafLen;
      const tipY = y + droop;
      const ctrlX = cx + side * leafLen * 0.58;
      const ctrlY = y + droop * 0.18;

      // Subtle warm sunset magenta-coral rim highlight on outer leaflet silhouette
      ctx.strokeStyle = 'rgba(248, 56, 152, 0.52)';
      ctx.lineWidth = leafW + 1.8;
      ctx.beginPath();
      ctx.moveTo(cx, y);
      ctx.quadraticCurveTo(ctrlX, ctrlY, tipX, tipY);
      ctx.stroke();

      // Deep dark tropical silhouette leaflet core
      ctx.strokeStyle = '#07020e';
      ctx.lineWidth = leafW + 0.4;
      ctx.beginPath();
      ctx.moveTo(cx, y);
      ctx.quadraticCurveTo(ctrlX, ctrlY, tipX, tipY);
      ctx.stroke();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Slender gracefully curved palm trunk geometry (unit height 0..1, bottom-pivoted at y=0,
 * curving softly along +X so avenue palms lean naturally over the sunset boulevard).
 */
function createCurvedPalmTrunkGeometry(): THREE.BufferGeometry {
  const segs = 7;
  const radial = 7;
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];

  for (let s = 0; s <= segs; s++) {
    const t = s / segs;
    const y = t;
    // Natural graceful coastal palm curve toward the road
    const cx = Math.pow(t, 1.65) * 0.18;
    const radius = 0.21 * (1 - t * 0.56) + Math.sin(t * 28) * 0.008;
    for (let r = 0; r <= radial; r++) {
      const a = (r / radial) * Math.PI * 2;
      const nx = Math.cos(a);
      const nz = Math.sin(a);
      positions.push(cx + nx * radius, y, nz * radius);
      normals.push(nx, 0.1, nz);
    }
  }

  const ringCols = radial + 1;
  for (let s = 0; s < segs; s++) {
    for (let r = 0; r < radial; r++) {
      const a = s * ringCols + r;
      const b = a + 1;
      const c = (s + 1) * ringCols + r;
      const d = c + 1;
      indices.push(a, b, c, b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Lush 14-frond arching coconut palm crown BufferGeometry with UV-mapped feathered frond ribbons
 * merged into one single-drawcall mesh for 60 fps InstancedMesh rendering.
 */
function createPalmCrownGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const frondCount = 14;
  const steps = 4; // 4 arched quads per frond -> crisp drooping silhouette arc

  for (let f = 0; f < frondCount; f++) {
    const isUpperTier = f < 6;
    const tierIdx = isUpperTier ? f : f - 6;
    const tierTotal = isUpperTier ? 6 : 8;
    const angle =
      (tierIdx / tierTotal) * Math.PI * 2 + (isUpperTier ? 0.26 : 0.0) + Math.sin(f * 2.1) * 0.12;
    const length = isUpperTier ? 2.85 + (f % 2) * 0.35 : 3.35 + (f % 3) * 0.32;
    const halfWidth = isUpperTier ? 0.72 : 0.86;
    const risePeak = isUpperTier ? 1.15 : 0.42;
    const tipDrop = isUpperTier ? -0.42 : -1.58;
    const bankRoll = (f % 2 === 0 ? 1 : -1) * 0.22;

    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);
    // Outward horizontal unit vector (dirX, 0, dirZ) and lateral perpendicular (latX, 0, latZ)
    const dirX = sinA;
    const dirZ = cosA;
    const latX = cosA;
    const latZ = -sinA;

    const baseVert = positions.length / 3;
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const dist = t * length;
      // Parabolic arch: rises gently out of crown then droops gracefully downward
      const y = risePeak * Math.sin(t * Math.PI * 0.72) + tipDrop * t * t;
      const wScale = 0.55 + Math.sin(t * Math.PI * 0.88) * 0.55;
      const hw = halfWidth * wScale;

      const cx = dirX * dist;
      const cz = dirZ * dist;
      // Gentle V-fold / roll along frond width so silhouette reads richly from every angle
      const sideY = -Math.abs(hw) * 0.14;

      // Left edge vertex
      positions.push(cx - latX * hw, y + sideY - hw * bankRoll, cz - latZ * hw);
      normals.push(0, 1, 0);
      uvs.push(0, t);

      // Right edge vertex
      positions.push(cx + latX * hw, y + sideY + hw * bankRoll, cz + latZ * hw);
      normals.push(0, 1, 0);
      uvs.push(1, t);
    }

    for (let s = 0; s < steps; s++) {
      const a = baseVert + s * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      indices.push(a, b, c, b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Procedural building window facade texture (deep obsidian glass tower with crisp
 * orange/cyan/pink lit window bands — muted below road edge glow so zone color leads).
 */
function createBuildingWindowTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#070514';
  ctx.fillRect(0, 0, 256, 512);

  // Crisp neon architectural corner edge trims
  ctx.strokeStyle = 'rgba(130, 75, 225, 0.48)';
  ctx.lineWidth = 4;
  ctx.strokeRect(2, 2, 252, 508);

  const cols = 6;
  const rows = 22;
  const cellW = 256 / cols;
  const cellH = 512 / rows;

  const palette = ['#ff7a24', '#00b8e6', '#d63aa8', '#ff9e3d'];
  for (let r = 1; r < rows - 1; r++) {
    for (let c = 0; c < cols; c++) {
      const hash = Math.sin(r * 21.7 + c * 9.3) * 43758.5453;
      const frac = hash - Math.floor(hash);
      if (frac > 0.52) {
        const colorIdx = Math.floor((frac * 19) % palette.length);
        ctx.fillStyle = palette[colorIdx];
        ctx.globalAlpha = 0.36 + (frac - 0.52) * 0.52;
        ctx.fillRect(c * cellW + 7, r * cellH + 5, cellW - 14, cellH - 10);
      }
    }
  }
  ctx.globalAlpha = 1;

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = Math.min(4, maxAnisotropy);
  tex.needsUpdate = true;
  return tex;
}

/**
 * Procedural Neon City extended sidewalk + continuous under-building floor texture:
 * - u=0..0.08: curb riser + neon curb lip
 * - u=0.08..0.78: double-wide (7.8m) dark synthwave architectural concrete paving slabs running under buildings
 * - u=0.78..1.0: seamless dark slate foundation concrete apron extending past every skyscraper back wall
 */
function createSidewalkTexture(
  repeatY: number,
  maxAnisotropy: number
): { map: THREE.CanvasTexture; emissiveMap: THREE.CanvasTexture } {
  const w = 512;
  const h = 256;

  // Albedo concrete paving + seamless foundation floor
  const colCanvas = document.createElement('canvas');
  colCanvas.width = w;
  colCanvas.height = h;
  const ctx = colCanvas.getContext('2d')!;

  const grad = ctx.createLinearGradient(0, 0, w, 0);
  grad.addColorStop(0, '#1e163e'); // curb vertical face
  grad.addColorStop(0.08, '#322464'); // curb bevel
  grad.addColorStop(0.13, '#1c1538'); // inner walkway
  grad.addColorStop(0.45, '#171130'); // mid double-wide walkway
  grad.addColorStop(0.78, '#120d26'); // under building facades
  grad.addColorStop(1, '#0b071a'); // continuous dark concrete floor apron behind buildings
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Crisp concrete slab joints (4 longitudinal lanes across the double-wide 7.8m sidewalk + apron)
  ctx.strokeStyle = 'rgba(130, 108, 210, 0.25)';
  ctx.lineWidth = 2;
  const longitudinalLines = [0.09, 0.26, 0.43, 0.61, 0.78];
  ctx.beginPath();
  for (const u of longitudinalLines) {
    ctx.moveTo(w * u, 0);
    ctx.lineTo(w * u, h);
  }
  ctx.stroke();

  // Transverse paving seams extending across the entire width so under-building alleys look paved
  for (let r = 0; r < 4; r++) {
    const y = (r / 4) * h;
    ctx.beginPath();
    ctx.moveTo(w * 0.08, y);
    ctx.lineTo(w, y);
    ctx.stroke();
  }

  // Subtle tactile curb warning strip near edge
  ctx.fillStyle = 'rgba(175, 92, 245, 0.28)';
  ctx.fillRect(w * 0.06, 0, w * 0.032, h);

  const map = new THREE.CanvasTexture(colCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.ClampToEdgeWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(1, repeatY);
  map.anisotropy = Math.min(8, maxAnisotropy);
  map.needsUpdate = true;

  // Emissive map: thin glowing purple-magenta curb trim + faint paving seams
  const emCanvas = document.createElement('canvas');
  emCanvas.width = w;
  emCanvas.height = h;
  const ectx = emCanvas.getContext('2d')!;
  ectx.fillStyle = '#000000';
  ectx.fillRect(0, 0, w, h);

  // Thin glowing neon curb edge accent (softer than primary road zone glow)
  const curbGlow = ectx.createLinearGradient(w * 0.04, 0, w * 0.11, 0);
  curbGlow.addColorStop(0, 'rgba(180, 60, 255, 0)');
  curbGlow.addColorStop(0.5, 'rgba(210, 82, 255, 0.72)');
  curbGlow.addColorStop(1, 'rgba(180, 60, 255, 0)');
  ectx.fillStyle = curbGlow;
  ectx.fillRect(w * 0.04, 0, w * 0.075, h);

  // Subtle paving seam accent across the double-wide sidewalk
  ectx.strokeStyle = 'rgba(110, 75, 220, 0.22)';
  ectx.lineWidth = 2;
  for (let r = 0; r < 4; r++) {
    const y = (r / 4) * h;
    ectx.beginPath();
    ectx.moveTo(w * 0.09, y);
    ectx.lineTo(w * 0.85, y);
    ectx.stroke();
  }
  ectx.strokeStyle = 'rgba(110, 75, 220, 0.16)';
  ectx.beginPath();
  ectx.moveTo(w * 0.43, 0);
  ectx.lineTo(w * 0.43, h);
  ectx.moveTo(w * 0.78, 0);
  ectx.lineTo(w * 0.78, h);
  ectx.stroke();

  const emissiveMap = new THREE.CanvasTexture(emCanvas);
  emissiveMap.colorSpace = THREE.SRGBColorSpace;
  emissiveMap.wrapS = THREE.ClampToEdgeWrapping;
  emissiveMap.wrapT = THREE.RepeatWrapping;
  emissiveMap.repeat.set(1, repeatY);
  emissiveMap.anisotropy = Math.min(8, maxAnisotropy);
  emissiveMap.needsUpdate = true;

  return { map, emissiveMap };
}

/**
 * Build a 4-vertex-per-row raised sidewalk + continuous under-building city floor ribbon
 * (curb base -> curb top -> double-wide 7.8m sidewalk -> 24m total solid foundation apron)
 * using precomputed non-linear LOD Z segments and linear world-meter UVs.
 * Renders the curb, extended sidewalk, and gapless city floor in 1 single draw call per side!
 */
function buildSidewalkProfileGeometry(side: -1 | 1): THREE.BufferGeometry {
  const vertsPerRow = 4;
  const vertexCount = (STRIP_SEGMENTS + 1) * vertsPerRow;
  const positions = new Float32Array(vertexCount * 3);
  const normals = new Float32Array(vertexCount * 3);
  const uvs = new Float32Array(vertexCount * 2);
  const indices: number[] = [];

  for (let i = 0; i <= STRIP_SEGMENTS; i++) {
    const linearT = STRIP_LINEAR_T[i];
    const baseV = i * vertsPerRow;

    // Static approximate normals (curb faces inward toward road, paved deck & apron face +Y up)
    normals[(baseV + 0) * 3 + 0] = -side * 0.92;
    normals[(baseV + 0) * 3 + 1] = 0.38;
    normals[(baseV + 0) * 3 + 2] = 0;

    normals[(baseV + 1) * 3 + 0] = -side * 0.25;
    normals[(baseV + 1) * 3 + 1] = 0.97;
    normals[(baseV + 1) * 3 + 2] = 0;

    normals[(baseV + 2) * 3 + 0] = 0;
    normals[(baseV + 2) * 3 + 1] = 1;
    normals[(baseV + 2) * 3 + 2] = 0;

    normals[(baseV + 3) * 3 + 0] = 0;
    normals[(baseV + 3) * 3 + 1] = 1;
    normals[(baseV + 3) * 3 + 2] = 0;

    // UVs: u=0 curb base, u=0.08 curb top, u=0.78 outer paved sidewalk (7.8m), u=1.0 floor apron (24m)
    uvs[(baseV + 0) * 2 + 0] = 0.0;
    uvs[(baseV + 0) * 2 + 1] = linearT;
    uvs[(baseV + 1) * 2 + 0] = 0.08;
    uvs[(baseV + 1) * 2 + 1] = linearT;
    uvs[(baseV + 2) * 2 + 0] = 0.78;
    uvs[(baseV + 2) * 2 + 1] = linearT;
    uvs[(baseV + 3) * 2 + 0] = 1.0;
    uvs[(baseV + 3) * 2 + 1] = linearT;

    if (i < STRIP_SEGMENTS) {
      const nBase = (i + 1) * vertsPerRow;
      for (let q = 0; q < 3; q++) {
        if (side === 1) {
          indices.push(
            baseV + q,
            baseV + q + 1,
            nBase + q,
            baseV + q + 1,
            nBase + q + 1,
            nBase + q
          );
        } else {
          indices.push(
            baseV + q + 1,
            baseV + q,
            nBase + q,
            baseV + q + 1,
            nBase + q,
            nBase + q + 1
          );
        }
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

function updateSidewalkFromCenterCache(geo: THREE.BufferGeometry, side: -1 | 1): void {
  const posAttr = geo.attributes.position as THREE.BufferAttribute;
  const arr = posAttr.array as Float32Array;
  const curbInnerX = side * (ROAD_HALF_WIDTH + NEON_CITY_CURB_GAP);
  const curbTopX = side * (ROAD_HALF_WIDTH + NEON_CITY_CURB_GAP + 0.08);
  // Double-wide (~7.8m) paved sidewalk running cleanly under skyscraper fronts
  const pavedOuterX = side * (ROAD_HALF_WIDTH + NEON_CITY_CURB_GAP + NEON_CITY_SIDEWALK_PAVED_WIDTH);
  // Continuous concrete city floor apron extending well past perpendicular-placed skyscrapers on sharp curves
  const apronOuterX = side * (ROAD_HALF_WIDTH + NEON_CITY_CURB_GAP + NEON_CITY_SIDEWALK_TOTAL_WIDTH + 22);

  for (let i = 0; i <= STRIP_SEGMENTS; i++) {
    const cx = _cityCenterX[i];
    const cy = _cityCenterY[i];
    const bank = _cityCenterBank[i];
    const cb = Math.cos(bank);
    const sb = Math.sin(bank);
    const z = STRIP_Z[i];
    const idx = i * 12;

    const bankLift = ROAD_HALF_WIDTH * Math.abs(sb);
    const edgeLiftY = curbInnerX * sb + bankLift;

    // 0: Curb bottom welded flush to lifted banked road edge (low side stays at ground height)
    arr[idx + 0] = cx + curbInnerX * cb;
    arr[idx + 1] = cy + edgeLiftY - 0.03;
    arr[idx + 2] = z;

    // 1: Curb top lip following lifted banked road edge
    arr[idx + 3] = cx + curbTopX * cb;
    arr[idx + 4] = cy + curbTopX * sb + bankLift + NEON_CITY_SIDEWALK_HEIGHT;
    arr[idx + 5] = z;

    // 2: Outer edge of double-wide paved sidewalk (blends cleanly back to city grade)
    arr[idx + 6] = cx + pavedOuterX;
    arr[idx + 7] = cy + edgeLiftY * 0.32 + NEON_CITY_SIDEWALK_HEIGHT;
    arr[idx + 8] = z;

    // 3: Far outer city floor apron (zero gaps under or between skyscrapers)
    arr[idx + 9] = cx + apronOuterX;
    arr[idx + 10] = cy + NEON_CITY_SIDEWALK_HEIGHT - 0.02;
    arr[idx + 11] = z;
  }

  posAttr.needsUpdate = true;
}

/**
 * Safely merge heterogeneous BufferGeometries (e.g. indexed Cylinder + non-indexed Polyhedron)
 * by normalizing every part to non-indexed with position+normal attributes.
 */
function mergeParts(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const normalized = parts.map((g) => {
    const nonIndexed = g.index ? g.toNonIndexed() : g.clone();
    if (!nonIndexed.attributes.normal) {
      nonIndexed.computeVertexNormals();
    }
    // Strip UVs if not uniformly needed so mergeGeometries never rejects mismatched attributes
    if (nonIndexed.attributes.uv) {
      nonIndexed.deleteAttribute('uv');
    }
    return nonIndexed;
  });
  const merged = mergeGeometries(normalized, false);
  parts.forEach((g) => g.dispose());
  normalized.forEach((g) => g.dispose());
  if (!merged) {
    throw new Error('Failed to merge procedural scenery geometries');
  }
  merged.computeVertexNormals();
  return merged;
}

/**
 * Helper to create a cylinder segment oriented along the vector from point A to point B.
 */
function createTubeSegment(
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  radius: number,
  radialSegments = 6
): THREE.BufferGeometry {
  const start = new THREE.Vector3(ax, ay, az);
  const end = new THREE.Vector3(bx, by, bz);
  const dir = end.clone().sub(start);
  const len = dir.length();
  const geo = new THREE.CylinderGeometry(radius, radius, len, radialSegments);
  const quat = new THREE.Quaternion().setFromUnitVectors(
    new THREE.Vector3(0, 1, 0),
    dir.normalize()
  );
  geo.applyQuaternion(quat);
  geo.translate((ax + bx) * 0.5, (ay + by) * 0.5, (az + bz) * 0.5);
  return geo;
}

/**
 * Composite procedural synthwave street Trash Can (bottom-pivoted at y = 0).
 * Split into metallic body + emissive neon collar/slot accent for crisp silhouette readability.
 */
function createTrashCanGeometries(): { body: THREE.BufferGeometry; accent: THREE.BufferGeometry } {
  const bodyParts: THREE.BufferGeometry[] = [];
  const accentParts: THREE.BufferGeometry[] = [];

  // Heavy base plinth
  const base = new THREE.CylinderGeometry(0.32, 0.36, 0.08, 8);
  base.translate(0, 0.04, 0);
  bodyParts.push(base);

  // Tapered main cylinder bin
  const bin = new THREE.CylinderGeometry(0.34, 0.28, 0.78, 8);
  bin.translate(0, 0.45, 0);
  bodyParts.push(bin);

  // 4 vertical armored ribs around the bin
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    const rib = new THREE.BoxGeometry(0.055, 0.72, 0.055);
    rib.translate(Math.cos(a) * 0.32, 0.45, Math.sin(a) * 0.32);
    bodyParts.push(rib);
  }

  // Two posts supporting the hooded dome lid
  const postL = new THREE.BoxGeometry(0.055, 0.24, 0.06);
  postL.translate(-0.28, 0.94, 0);
  bodyParts.push(postL);
  const postR = new THREE.BoxGeometry(0.055, 0.24, 0.06);
  postR.translate(0.28, 0.94, 0);
  bodyParts.push(postR);

  // Domed rain hood canopy
  const hood = new THREE.CylinderGeometry(0.22, 0.38, 0.18, 8);
  hood.translate(0, 1.12, 0);
  bodyParts.push(hood);

  // Glowing neon rim collar around the opening + front badge strip
  const collar = new THREE.TorusGeometry(0.345, 0.028, 6, 10);
  collar.rotateX(Math.PI / 2);
  collar.translate(0, 0.84, 0);
  accentParts.push(collar);

  const frontBadge = new THREE.BoxGeometry(0.24, 0.05, 0.04);
  frontBadge.translate(0, 0.62, 0.33);
  accentParts.push(frontBadge);

  const body = mergeParts(bodyParts);
  const accent = mergeParts(accentParts);
  return { body, accent };
}

/**
 * Composite procedural synthwave Parked Bicycle + curb U-rack (bottom-pivoted at y = 0).
 * Split into metallic frame/tires/rack + emissive neon wheel rims & top-tube highlight.
 */
function createParkedBikeGeometries(): { frame: THREE.BufferGeometry; accent: THREE.BufferGeometry } {
  const frameParts: THREE.BufferGeometry[] = [];
  const accentParts: THREE.BufferGeometry[] = [];

  const wheelR = 0.35;
  const rearZ = -0.54;
  const frontZ = 0.54;

  // Rear & Front Tires + Hubs (rolling along Z axis)
  for (const wz of [rearZ, frontZ]) {
    const tire = new THREE.TorusGeometry(wheelR, 0.042, 6, 14);
    tire.rotateY(Math.PI / 2);
    tire.translate(0, wheelR, wz);
    frameParts.push(tire);

    const hub = new THREE.CylinderGeometry(0.045, 0.045, 0.14, 6);
    hub.rotateZ(Math.PI / 2);
    hub.translate(0, wheelR, wz);
    frameParts.push(hub);

    // Emissive wheel rim ring
    const rim = new THREE.TorusGeometry(wheelR - 0.05, 0.02, 5, 14);
    rim.rotateY(Math.PI / 2);
    rim.translate(0, wheelR, wz);
    accentParts.push(rim);
  }

  // Diamond Frame geometry (BB, Seat Cluster, Head Tube, Stays, Fork)
  const bbY = 0.32;
  const bbZ = -0.06;
  const seatY = 0.86;
  const seatZ = -0.22;
  const headTopY = 0.88;
  const headTopZ = 0.38;
  const headBotY = 0.72;
  const headBotZ = 0.42;

  frameParts.push(
    createTubeSegment(0, bbY, bbZ, 0, seatY, seatZ, 0.026), // Seat tube
    createTubeSegment(0, bbY, bbZ, 0, headBotY, headBotZ, 0.028), // Down tube
    createTubeSegment(0, seatY - 0.03, seatZ, 0, headTopY - 0.02, headTopZ, 0.024), // Top tube
    createTubeSegment(0, headBotY, headBotZ, 0, headTopY + 0.08, headTopZ - 0.02, 0.026), // Head tube & stem
    createTubeSegment(-0.045, bbY, bbZ, -0.055, wheelR, rearZ, 0.017), // Left chainstay
    createTubeSegment(0.045, bbY, bbZ, 0.055, wheelR, rearZ, 0.017), // Right chainstay
    createTubeSegment(-0.035, seatY - 0.04, seatZ, -0.055, wheelR, rearZ, 0.016), // Left seatstay
    createTubeSegment(0.035, seatY - 0.04, seatZ, 0.055, wheelR, rearZ, 0.016), // Right seatstay
    createTubeSegment(-0.04, headBotY, headBotZ, -0.055, wheelR, frontZ, 0.018), // Left fork
    createTubeSegment(0.04, headBotY, headBotZ, 0.055, wheelR, frontZ, 0.018) // Right fork
  );

  // Saddle + Seatpost
  frameParts.push(createTubeSegment(0, seatY, seatZ, 0, seatY + 0.14, seatZ - 0.04, 0.019));
  const saddle = new THREE.BoxGeometry(0.13, 0.05, 0.28);
  saddle.translate(0, seatY + 0.16, seatZ - 0.05);
  frameParts.push(saddle);

  // Handlebars
  const bar = new THREE.CylinderGeometry(0.02, 0.02, 0.48, 6);
  bar.rotateZ(Math.PI / 2);
  bar.translate(0, headTopY + 0.08, headTopZ - 0.01);
  frameParts.push(bar);

  // Curbside U-shaped steel bike rack bar right beside the bike
  const rackX = 0.22;
  frameParts.push(
    createTubeSegment(rackX, 0, -0.26, rackX, 0.72, -0.26, 0.028),
    createTubeSegment(rackX, 0, 0.26, rackX, 0.72, 0.26, 0.028),
    createTubeSegment(rackX, 0.72, -0.26, rackX, 0.72, 0.26, 0.028)
  );

  // Neon glowing top-tube accent bar
  accentParts.push(createTubeSegment(0, seatY - 0.02, seatZ, 0, headTopY - 0.01, headTopZ, 0.018));

  const frame = mergeParts(frameParts);
  const accent = mergeParts(accentParts);
  return { frame, accent };
}

/**
 * Instanced Neon City skyscrapers pushed cleanly behind wide raised sidewalks,
 * extended 283m+ draw distance with a distant horizon skyline silhouette band for 60 fps,
 * occasional sidewalk Trash Cans & Parked Bikes, and wide purple ground mist.
 * (No palm trees in Background #1.)
 */
type NeonCityVariant = 'classic' | 'night-skyline' | 'morning-city';

function NeonCityScenery({
  runtimeRef,
  variant = 'classic',
  neonEmissionScale,
}: {
  runtimeRef: React.MutableRefObject<WorldRuntimeState>;
  variant?: NeonCityVariant;
  neonEmissionScale: number;
}) {
  const gl = useThree((s) => s.gl);
  const isNightSkyline = variant === 'night-skyline';
  const isMorningCity = variant === 'morning-city';
  const has360Skybox = isNightSkyline || isMorningCity;
  const bldgLayout = useMemo(() => getNeonCityBuildingLayout(variant), [variant]);
  const bldgCount = bldgLayout.count;
  const bldgLaneStep = bldgLayout.laneStep;
  const farSkylineCount = 46; // Low-poly distant horizon skyline ring in 1 single draw call
  const trashCount = 8;
  const bikeCount = 6;
  const sidewalkRepeatY = 56;

  const bldgMeshRef = useRef<THREE.InstancedMesh>(null);
  const bldgStepMeshRef = useRef<THREE.InstancedMesh>(null);
  const bldgSlantMeshRef = useRef<THREE.InstancedMesh>(null);
  const bldgTrimMeshRef = useRef<THREE.InstancedMesh>(null);
  const antennaMeshRef = useRef<THREE.InstancedMesh>(null);
  const beaconMeshRef = useRef<THREE.InstancedMesh>(null);
  const signBackingMeshRef = useRef<THREE.InstancedMesh>(null);
  const signPanel0Ref = useRef<THREE.InstancedMesh>(null);
  const signPanel1Ref = useRef<THREE.InstancedMesh>(null);
  const signPanel2Ref = useRef<THREE.InstancedMesh>(null);
  const signPanel3Ref = useRef<THREE.InstancedMesh>(null);
  const farSkylineRef = useRef<THREE.InstancedMesh>(null);
  const trashBodyRef = useRef<THREE.InstancedMesh>(null);
  const trashAccentRef = useRef<THREE.InstancedMesh>(null);
  const bikeFrameRef = useRef<THREE.InstancedMesh>(null);
  const bikeAccentRef = useRef<THREE.InstancedMesh>(null);
  const fogGroupRef = useRef<THREE.Group>(null);

  const windowTex = useMemo(
    () => createBuildingWindowTexture(gl.capabilities.getMaxAnisotropy()),
    [gl]
  );
  const signAtlasTex = useMemo(
    () => createNeonSignAtlasTexture(gl.capabilities.getMaxAnisotropy()),
    [gl]
  );
  const signQuadGeos = useMemo(
    () => [
      createAtlasQuadrantPlaneGeometry(0, 0),
      createAtlasQuadrantPlaneGeometry(1, 0),
      createAtlasQuadrantPlaneGeometry(0, 1),
      createAtlasQuadrantPlaneGeometry(1, 1),
    ],
    []
  );
  const slantedRoofGeo = useMemo(() => createSlantedRoofGeometry(), []);
  const antennaGeo = useMemo(() => createRooftopAntennaGeometry(), []);
  const sidewalkTextures = useMemo(
    () => createSidewalkTexture(sidewalkRepeatY, gl.capabilities.getMaxAnisotropy()),
    [gl, sidewalkRepeatY]
  );
  const sidewalkGeos = useMemo(
    () => ({
      left: buildSidewalkProfileGeometry(-1),
      right: buildSidewalkProfileGeometry(1),
    }),
    []
  );
  const trashGeos = useMemo(() => createTrashCanGeometries(), []);
  const bikeGeos = useMemo(() => createParkedBikeGeometries(), []);

  // Buildings pushed back so every front facade sits cleanly behind the full 3.8m sidewalk,
  // enriched with deterministic stepped setbacks, slanted crowns, rooftop antennas, and neon signs
  const bldgSeeds = useMemo(() => {
    return bldgLayout.seeds.map((spec, idx) => {
      const arch = resolveBuildingArchitecture(idx, spec);
      return {
        side: spec.side,
        slotZ: spec.slotZ,
        h: spec.h,
        w: spec.w,
        d: spec.d,
        latOffset: computeBuildingCenterOffset(spec.w, NEON_CITY_MIN_BUILDING_FRONT_X, spec.jitter),
        arch,
        tintColor: new THREE.Color(arch.facadeTintHex),
      };
    });
  }, [bldgLayout]);

  // Low-poly distant horizon metropolis silhouette band fading softly into exponential fog
  const farSkylineSeeds = useMemo(() => {
    return Array.from({ length: farSkylineCount }, (_, i) => {
      const side = i % 2 === 0 ? -1 : 1;
      const rank = Math.floor(i / 2);
      // Fan across [-265, -22] and [+22, +265] so ultrawide monitors see an endless city skyline
      const x = side * (22 + rank * 10.6 + ((i * 3.1) % 5.5));
      const z = -258 - ((i * 11.7) % 52);
      const w = 8.5 + ((i * 4.3) % 9.5);
      const d = 8.0 + ((i * 3.7) % 7.5);
      const h = 24 + ((i * 13.9) % 52);
      return { x, z, w, d, h };
    });
  }, [farSkylineCount]);

  // Occasional Trash Cans sitting cleanly on top of the raised sidewalk near the curb
  const trashSeeds = useMemo(() => {
    return Array.from({ length: trashCount }, (_, i) => ({
      side: i % 2 === 0 ? -1 : 1,
      slotZ: 24 + i * 40,
      latOffset: ROAD_HALF_WIDTH + NEON_CITY_CURB_GAP + 0.78 + (i % 2) * 0.35,
      yaw: (i % 2 === 0 ? 1 : -1) * (Math.PI * 0.5) + ((i % 3) - 1) * 0.14,
      scale: 1.15 + (i % 3) * 0.08,
      isCyan: i % 2 === 0,
    }));
  }, [trashCount]);

  // Occasional Parked Bicycles locked to sidewalk U-racks along the middle of the sidewalk
  const bikeSeeds = useMemo(() => {
    return Array.from({ length: bikeCount }, (_, i) => ({
      side: i % 2 === 0 ? 1 : -1,
      slotZ: 34 + i * 54,
      latOffset: ROAD_HALF_WIDTH + NEON_CITY_CURB_GAP + 1.65 + (i % 2) * 0.45,
      yaw: (i % 2 === 0 ? -1 : 1) * 0.38,
      scale: 1.2 + (i % 2) * 0.08,
      isMagenta: i % 2 === 0,
    }));
  }, [bikeCount]);

  useEffect(
    () => () => {
      windowTex.dispose();
      signAtlasTex.dispose();
      signQuadGeos.forEach((g) => g.dispose());
      slantedRoofGeo.dispose();
      antennaGeo.dispose();
      sidewalkTextures.map.dispose();
      sidewalkTextures.emissiveMap.dispose();
      sidewalkGeos.left.dispose();
      sidewalkGeos.right.dispose();
      trashGeos.body.dispose();
      trashGeos.accent.dispose();
      bikeGeos.frame.dispose();
      bikeGeos.accent.dispose();
    },
    [
      windowTex,
      signAtlasTex,
      signQuadGeos,
      slantedRoofGeo,
      antennaGeo,
      sidewalkTextures,
      sidewalkGeos,
      trashGeos,
      bikeGeos,
    ]
  );

  // Populate static distant skyline instances once (zero per-frame matrix updates!)
  useEffect(() => {
    if (farSkylineRef.current) {
      for (let i = 0; i < farSkylineCount; i++) {
        const f = farSkylineSeeds[i];
        _dummy.position.set(f.x, f.h * 0.5 - 6, f.z);
        _dummy.rotation.set(0, 0, 0);
        _dummy.scale.set(f.w, f.h, f.d);
        _dummy.updateMatrix();
        farSkylineRef.current.setMatrixAt(i, _dummy.matrix);
      }
      farSkylineRef.current.instanceMatrix.needsUpdate = true;
    }
  }, [farSkylineCount, farSkylineSeeds]);

  useEffect(() => {
    const initColorMesh = (
      mesh: THREE.InstancedMesh | null,
      count: number,
      col: THREE.Color
    ) => {
      if (!mesh) return;
      for (let i = 0; i < count; i++) {
        mesh.setColorAt(i, col);
      }
      if (mesh.instanceColor) {
        mesh.instanceColor.needsUpdate = true;
      }
    };

    _color.set('#ffffff');
    initColorMesh(bldgMeshRef.current, bldgCount, _color);
    initColorMesh(bldgStepMeshRef.current, bldgCount * 2, _color);
    initColorMesh(bldgSlantMeshRef.current, bldgCount, _color);
    initColorMesh(bldgTrimMeshRef.current, bldgCount, _colRoofCyan);
    initColorMesh(beaconMeshRef.current, bldgCount, _colBeaconBright);

    if (trashAccentRef.current) {
      for (let i = 0; i < trashCount; i++) {
        _color.set(trashSeeds[i].isCyan ? '#00e8ff' : '#ff3ca8');
        trashAccentRef.current.setColorAt(i, _color);
      }
      if (trashAccentRef.current.instanceColor) {
        trashAccentRef.current.instanceColor.needsUpdate = true;
      }
    }
    if (bikeAccentRef.current) {
      for (let i = 0; i < bikeCount; i++) {
        _color.set(bikeSeeds[i].isMagenta ? '#ff2a9d' : '#00f0ff');
        bikeAccentRef.current.setColorAt(i, _color);
      }
      if (bikeAccentRef.current.instanceColor) {
        bikeAccentRef.current.instanceColor.needsUpdate = true;
      }
    }
  }, [bldgCount, trashCount, bikeCount, trashSeeds, bikeSeeds]);

  useFrame((state) => {
    const t = state.clock.elapsedTime;
    const rt = runtimeRef.current;
    const dist = rt.distance;
    const bldgSpan = (bldgCount / 2) * bldgLaneStep;
    const propSpan = 324;

    // Scroll sidewalk slab texture forward at exact 1:1 physical speed
    const swOffset = computeForwardScrollOffset(dist, sidewalkRepeatY, ROAD_Z_SPAN);
    sidewalkTextures.map.offset.y = swOffset;
    sidewalkTextures.emissiveMap.offset.y = swOffset;

    // Sample road centerline + 30° bank ONCE for both left and right raised sidewalks
    for (let i = 0; i <= STRIP_SEGMENTS; i++) {
      const z = STRIP_Z[i];
      sampleRoadAtZ(
        dist,
        z,
        _sample,
        rt.elevationProfile,
        rt.workoutElapsedSec,
        rt.freeRideTerrain
      );
      _cityCenterX[i] = _sample.x;
      _cityCenterY[i] = _sample.y;
      _cityCenterBank[i] = sampleRoadBankAtZ(dist, z, rt);
    }
    updateSidewalkFromCenterCache(sidewalkGeos.left, -1);
    updateSidewalkFromCenterCache(sidewalkGeos.right, 1);

    if (fogGroupRef.current) {
      fogGroupRef.current.rotation.x = rt.pitchAngle * 0.85;
    }

    const planes = rt.frustumPlanes;
    const useFrustum = rt.frustumReady;
    const nearWrapZ = 9;
    const sceneryStride = rt.sceneryScale < 0.75 ? 2 : 1;

    // Frustum-cull & compact distant horizon skyline so narrow/standard windows skip off-axis towers
    if (farSkylineRef.current) {
      const skylineLiftY = rt.currentGrade * 145;
      let visFar = 0;
      for (let i = 0; i < farSkylineCount; i += sceneryStride) {
        const f = farSkylineSeeds[i];
        // Extend tower foundations deeply downward (-22m) so skyline towers never show a bottom gap
        const totalH = f.h + 18;
        const cy = totalH * 0.5 - 24 + skylineLiftY;
        if (
          useFrustum &&
          !isAabbInFrustum(planes, f.x, cy, f.z, f.w * 0.5 + 1, totalH * 0.5 + 1, f.d * 0.5 + 1)
        ) {
          rt.culledInstances += 1;
          continue;
        }
        _dummy.position.set(f.x, cy, f.z);
        _dummy.rotation.set(0, 0, 0);
        _dummy.scale.set(f.w, totalH, f.d);
        _dummy.updateMatrix();
        farSkylineRef.current.setMatrixAt(visFar, _dummy.matrix);
        visFar += 1;
      }
      rt.drawnInstances += visFar;
      farSkylineRef.current.count = visFar;
      farSkylineRef.current.instanceMatrix.needsUpdate = true;
    }

    // Frustum-cull & compact boulevard skyscrapers + stepped rooftops, slanted crowns, antennas & neon signs
    if (bldgMeshRef.current) {
      const stepMesh = bldgStepMeshRef.current;
      const slantMesh = bldgSlantMeshRef.current;
      const trimMesh = bldgTrimMeshRef.current;
      const antennaMesh = antennaMeshRef.current;
      const beaconMesh = beaconMeshRef.current;
      const signBackMesh = signBackingMeshRef.current;
      const signMeshes = [
        signPanel0Ref.current,
        signPanel1Ref.current,
        signPanel2Ref.current,
        signPanel3Ref.current,
      ];

      let visBldg = 0;
      let visStep = 0;
      let visSlant = 0;
      let visTrim = 0;
      let visAntenna = 0;
      let visBeacon = 0;
      let visSignBack = 0;
      const visSignCounts = [0, 0, 0, 0];

      for (let i = 0; i < bldgCount; i += sceneryStride) {
        const s = bldgSeeds[i];
        const arch = s.arch;
        const raw = (s.slotZ - dist) % bldgSpan;
        const wrapped = raw < 0 ? raw + bldgSpan : raw;
        const z = nearWrapZ - wrapped;
        const halfExtent = Math.max(s.w, s.d) * 0.72 + 1.5;
        if (z - halfExtent - s.latOffset > rt.cameraZ) {
          rt.culledInstances += 1;
          continue;
        }
        sampleRoadAtZ(
          dist,
          z,
          _sample,
          rt.elevationProfile,
          rt.workoutElapsedSec,
          rt.freeRideTerrain,
          rt
        );

        const pose = computeFixedBuildingPose(_sample.x, _sample.slopeX, s.side, s.latOffset, s.d, z);
        const cx = pose.x;
        const cz = pose.z;
        if (cz - halfExtent > rt.cameraZ) {
          rt.culledInstances += 1;
          continue;
        }
        // Sample exact ground height at the building's true Z so bases never float on climbing corners
        const clampedGroundZ = Math.max(ROAD_Z_FAR, Math.min(ROAD_Z_NEAR, cz));
        let groundY = _sample.y;
        if (Math.abs(clampedGroundZ - z) > 0.35) {
          sampleRoadAtZ(
            dist,
            clampedGroundZ,
            _sample,
            rt.elevationProfile,
            rt.workoutElapsedSec,
            rt.freeRideTerrain,
            rt
          );
          groundY = _sample.y;
        }
        const baseY = groundY - 1.6;
        const totalRoofTop = arch.roofTopY + arch.antennaHeight + 4;
        const cy = baseY + totalRoofTop * 0.5;
        if (
          useFrustum &&
          !isAabbInFrustum(planes, cx, cy, cz, halfExtent + 2.5, totalRoofTop * 0.5 + 1.0, halfExtent + 2.5)
        ) {
          rt.culledInstances += 1;
          continue;
        }

        const cosYaw = Math.cos(pose.yaw);
        const sinYaw = Math.sin(pose.yaw);

        // 1) Base skyscraper body
        _dummy.position.set(cx, baseY + s.h * 0.5, cz);
        _dummy.rotation.set(0, pose.yaw, 0);
        _dummy.scale.set(s.w, s.h, s.d);
        _dummy.updateMatrix();
        bldgMeshRef.current.setMatrixAt(visBldg, _dummy.matrix);
        bldgMeshRef.current.setColorAt(visBldg, s.tintColor);
        visBldg += 1;

        // 2) Stepped rooftop setback tiers (1 or 2 cascading tiers)
        if (stepMesh && arch.step1) {
          const t1 = arch.step1;
          const t1x = cx + t1.offsetX * cosYaw + t1.offsetZ * sinYaw;
          const t1z = cz - t1.offsetX * sinYaw + t1.offsetZ * cosYaw;
          _dummy.position.set(t1x, baseY + s.h + t1.h * 0.5 - 0.05, t1z);
          _dummy.rotation.set(0, pose.yaw, 0);
          _dummy.scale.set(t1.w, t1.h, t1.d);
          _dummy.updateMatrix();
          stepMesh.setMatrixAt(visStep, _dummy.matrix);
          stepMesh.setColorAt(visStep, s.tintColor);
          visStep += 1;

          if (arch.step2) {
            const t2 = arch.step2;
            const t2x = cx + t2.offsetX * cosYaw + t2.offsetZ * sinYaw;
            const t2z = cz - t2.offsetX * sinYaw + t2.offsetZ * cosYaw;
            _dummy.position.set(t2x, baseY + s.h + t1.h + t2.h * 0.5 - 0.1, t2z);
            _dummy.rotation.set(0, pose.yaw, 0);
            _dummy.scale.set(t2.w, t2.h, t2.d);
            _dummy.updateMatrix();
            stepMesh.setMatrixAt(visStep, _dummy.matrix);
            stepMesh.setColorAt(visStep, s.tintColor);
            visStep += 1;
          }
        }

        // 3) Slanted architectural crown wedge
        if (slantMesh && arch.slant) {
          const sl = arch.slant;
          _dummy.position.set(cx, baseY + s.h - 0.05, cz);
          _dummy.rotation.set(0, pose.yaw + (sl.flipX < 0 ? Math.PI : 0), 0);
          _dummy.scale.set(sl.w, sl.h, sl.d);
          _dummy.updateMatrix();
          slantMesh.setMatrixAt(visSlant, _dummy.matrix);
          slantMesh.setColorAt(visSlant, s.tintColor);
          visSlant += 1;
        }

        // 4) Neon roofline accent strip framing the building's main ledge
        if (trimMesh && arch.hasRoofTrim) {
          const trimW = arch.step1 ? arch.step1.w + 0.16 : s.w + 0.14;
          const trimD = arch.step1 ? arch.step1.d + 0.16 : s.d + 0.14;
          const trimY = arch.step1 ? baseY + s.h + arch.step1.h - 0.12 : baseY + s.h - 0.12;
          const tx = arch.step1
            ? cx + arch.step1.offsetX * cosYaw + arch.step1.offsetZ * sinYaw
            : cx;
          const tz = arch.step1
            ? cz - arch.step1.offsetX * sinYaw + arch.step1.offsetZ * cosYaw
            : cz;
          _dummy.position.set(tx, trimY, tz);
          _dummy.rotation.set(0, pose.yaw, 0);
          _dummy.scale.set(trimW, 0.22, trimD);
          _dummy.updateMatrix();
          trimMesh.setMatrixAt(visTrim, _dummy.matrix);
          const trimCol =
            arch.roofTrimColorIndex === 0
              ? _colRoofCyan
              : arch.roofTrimColorIndex === 1
                ? _colRoofPink
                : _colRoofAmber;
          trimMesh.setColorAt(visTrim, trimCol);
          visTrim += 1;
        }

        // 5) Composite rooftop antenna mast & pulsing aviation warning beacon
        if (antennaMesh && arch.hasAntenna) {
          const antBaseY = baseY + arch.roofTopY - 0.08;
          const antOffX = arch.step2 ? arch.step2.offsetX : arch.step1 ? arch.step1.offsetX : 0;
          const antOffZ = arch.step2 ? arch.step2.offsetZ : arch.step1 ? arch.step1.offsetZ : 0;
          const ax = cx + antOffX * cosYaw + antOffZ * sinYaw;
          const az = cz - antOffX * sinYaw + antOffZ * cosYaw;
          _dummy.position.set(ax, antBaseY, az);
          _dummy.rotation.set(0, pose.yaw + (i % 4) * 0.7, 0);
          _dummy.scale.set(1.15, arch.antennaHeight, 1.15);
          _dummy.updateMatrix();
          antennaMesh.setMatrixAt(visAntenna, _dummy.matrix);
          visAntenna += 1;

          if (beaconMesh && arch.hasBeacon) {
            const blink = Math.sin(t * 2.8 + arch.beaconPhase) > -0.15;
            const bScale = blink ? 0.34 : 0.18;
            _dummy.position.set(ax, antBaseY + arch.antennaHeight + 0.08, az);
            _dummy.rotation.set(0, 0, 0);
            _dummy.scale.set(bScale, bScale, bScale);
            _dummy.updateMatrix();
            beaconMesh.setMatrixAt(visBeacon, _dummy.matrix);
            beaconMesh.setColorAt(visBeacon, blink ? _colBeaconBright : _colBeaconDim);
            visBeacon += 1;
          }
        }

        // 6) Large glowing Neon Signs (vertical blade signs & rooftop billboards)
        if (arch.sign) {
          const sg = arch.sign;
          const targetPanelMesh = signMeshes[sg.variant];
          let localX = 0;
          let localZ = 0;
          if (sg.placement === 'blade') {
            // Project cleanly from the street-facing wall toward the boulevard
            localX = -s.side * (s.w * 0.5 + sg.width * 0.5 + 0.32);
            localZ = s.d * 0.16;
          } else {
            // Rooftop billboard facing oncoming cyclists
            localX = -s.side * (s.w * 0.12);
            localZ = s.d * 0.28;
          }

          const sx = cx + localX * cosYaw + localZ * sinYaw;
          const sz = cz - localX * sinYaw + localZ * cosYaw;
          const sy = baseY + sg.mountY;

          if (targetPanelMesh) {
            const slotIdx = visSignCounts[sg.variant];
            _dummy.position.set(sx, sy, sz);
            _dummy.rotation.set(0, pose.yaw, 0);
            _dummy.scale.set(sg.width, sg.height, 1);
            _dummy.updateMatrix();
            targetPanelMesh.setMatrixAt(slotIdx, _dummy.matrix);
            visSignCounts[sg.variant] = slotIdx + 1;
          }

          if (signBackMesh) {
            // Slim dark architectural frame/housing behind the neon sign face
            const backOffset = -0.14;
            _dummy.position.set(sx + backOffset * sinYaw, sy, sz + backOffset * cosYaw);
            _dummy.rotation.set(0, pose.yaw, 0);
            _dummy.scale.set(sg.width + 0.2, sg.height + 0.2, 0.2);
            _dummy.updateMatrix();
            signBackMesh.setMatrixAt(visSignBack, _dummy.matrix);
            visSignBack += 1;
          }
        }
      }

      rt.drawnInstances +=
        visBldg +
        visStep +
        visSlant +
        visTrim +
        visAntenna +
        visBeacon +
        visSignBack +
        visSignCounts[0] +
        visSignCounts[1] +
        visSignCounts[2] +
        visSignCounts[3];

      bldgMeshRef.current.count = visBldg;
      bldgMeshRef.current.instanceMatrix.needsUpdate = true;
      if (bldgMeshRef.current.instanceColor) {
        bldgMeshRef.current.instanceColor.needsUpdate = true;
      }

      if (stepMesh) {
        stepMesh.count = visStep;
        stepMesh.instanceMatrix.needsUpdate = true;
        if (stepMesh.instanceColor) stepMesh.instanceColor.needsUpdate = true;
      }
      if (slantMesh) {
        slantMesh.count = visSlant;
        slantMesh.instanceMatrix.needsUpdate = true;
        if (slantMesh.instanceColor) slantMesh.instanceColor.needsUpdate = true;
      }
      if (trimMesh) {
        trimMesh.count = visTrim;
        trimMesh.instanceMatrix.needsUpdate = true;
        if (trimMesh.instanceColor) trimMesh.instanceColor.needsUpdate = true;
      }
      if (antennaMesh) {
        antennaMesh.count = visAntenna;
        antennaMesh.instanceMatrix.needsUpdate = true;
      }
      if (beaconMesh) {
        beaconMesh.count = visBeacon;
        beaconMesh.instanceMatrix.needsUpdate = true;
        if (beaconMesh.instanceColor) beaconMesh.instanceColor.needsUpdate = true;
      }
      if (signBackMesh) {
        signBackMesh.count = visSignBack;
        signBackMesh.instanceMatrix.needsUpdate = true;
      }
      for (let v = 0; v < 4; v++) {
        const sm = signMeshes[v];
        if (sm) {
          sm.count = visSignCounts[v];
          sm.instanceMatrix.needsUpdate = true;
        }
      }
    }

    if (trashBodyRef.current && trashAccentRef.current) {
      let visTrash = 0;
      for (let i = 0; i < trashCount; i += sceneryStride) {
        const t = trashSeeds[i];
        const raw = (t.slotZ - dist) % propSpan;
        const wrapped = raw < 0 ? raw + propSpan : raw;
        const z = nearWrapZ - wrapped;
        if (z - 1.0 > rt.cameraZ) {
          rt.culledInstances += 1;
          continue;
        }
        sampleRoadAtZ(
          dist,
          z,
          _sample,
          rt.elevationProfile,
          rt.workoutElapsedSec,
          rt.freeRideTerrain
        );

        const cx = _sample.x + t.side * t.latOffset;
        const cy = _sample.y + NEON_CITY_SIDEWALK_HEIGHT - 0.01;
        if (useFrustum && !isSphereInFrustum(planes, cx, cy + 0.65, z, 1.35)) {
          rt.culledInstances += 1;
          continue;
        }

        _dummy.position.set(cx, cy, z);
        _dummy.rotation.set(Math.atan(_sample.slopeY) * 0.5, t.yaw, 0);
        _dummy.scale.set(t.scale, t.scale, t.scale);
        _dummy.updateMatrix();
        trashBodyRef.current.setMatrixAt(visTrash, _dummy.matrix);
        trashAccentRef.current.setMatrixAt(visTrash, _dummy.matrix);
        trashAccentRef.current.setColorAt(visTrash, t.isCyan ? _colCyanTrash : _colPinkTrash);
        visTrash += 1;
      }
      rt.drawnInstances += visTrash;
      trashBodyRef.current.count = visTrash;
      trashAccentRef.current.count = visTrash;
      trashBodyRef.current.instanceMatrix.needsUpdate = true;
      trashAccentRef.current.instanceMatrix.needsUpdate = true;
      if (trashAccentRef.current.instanceColor) {
        trashAccentRef.current.instanceColor.needsUpdate = true;
      }
    }

    if (bikeFrameRef.current && bikeAccentRef.current) {
      let visBike = 0;
      for (let i = 0; i < bikeCount; i += sceneryStride) {
        const b = bikeSeeds[i];
        const raw = (b.slotZ - dist) % propSpan;
        const wrapped = raw < 0 ? raw + propSpan : raw;
        const z = nearWrapZ - wrapped;
        if (z - 1.2 > rt.cameraZ) {
          rt.culledInstances += 1;
          continue;
        }
        sampleRoadAtZ(
          dist,
          z,
          _sample,
          rt.elevationProfile,
          rt.workoutElapsedSec,
          rt.freeRideTerrain
        );

        const cx = _sample.x + b.side * b.latOffset;
        const cy = _sample.y + NEON_CITY_SIDEWALK_HEIGHT - 0.01;
        if (useFrustum && !isSphereInFrustum(planes, cx, cy + 0.55, z, 1.55)) {
          rt.culledInstances += 1;
          continue;
        }

        _dummy.position.set(cx, cy, z);
        _dummy.rotation.set(Math.atan(_sample.slopeY), b.yaw, b.side * 0.08);
        _dummy.scale.set(b.scale, b.scale, b.scale);
        _dummy.updateMatrix();
        bikeFrameRef.current.setMatrixAt(visBike, _dummy.matrix);
        bikeAccentRef.current.setMatrixAt(visBike, _dummy.matrix);
        bikeAccentRef.current.setColorAt(visBike, b.isMagenta ? _colMagentaBike : _colCyanBike);
        visBike += 1;
      }
      rt.drawnInstances += visBike;
      bikeFrameRef.current.count = visBike;
      bikeAccentRef.current.count = visBike;
      bikeFrameRef.current.instanceMatrix.needsUpdate = true;
      bikeAccentRef.current.instanceMatrix.needsUpdate = true;
      if (bikeAccentRef.current.instanceColor) {
        bikeAccentRef.current.instanceColor.needsUpdate = true;
      }
    }
  });

  const sidewalkEmissive = isMorningCity
    ? '#ffd97a'
    : isNightSkyline
      ? '#48d2ff'
      : '#c45eff';
  const sidewalkEmissiveIntensity = (has360Skybox ? 0.56 : 0.62) * neonEmissionScale;
  const buildingColor = isMorningCity
    ? '#7a7284'
    : isNightSkyline
      ? '#56678f'
      : '#282144';
  const buildingEmissiveIntensity = (isMorningCity ? 0.68 : isNightSkyline ? 0.76 : 0.58) * neonEmissionScale;
  const mistColor = isMorningCity ? '#d9a452' : isNightSkyline ? '#2a6bc4' : '#7c1fb8';
  const mistOpacity = isMorningCity ? 0.16 : isNightSkyline ? 0.17 : 0.18;

  return (
    <group>
      {/* Left & Right Raised Sidewalks with curbs following the road spline (2 draw calls total) */}
      <mesh geometry={sidewalkGeos.left} frustumCulled={false}>
        <meshStandardMaterial
          map={sidewalkTextures.map}
          emissiveMap={sidewalkTextures.emissiveMap}
          emissive={sidewalkEmissive}
          emissiveIntensity={sidewalkEmissiveIntensity}
          roughness={0.68}
          metalness={0.28}
          polygonOffset
          polygonOffsetFactor={1}
          polygonOffsetUnits={1}
        />
      </mesh>
      <mesh geometry={sidewalkGeos.right} frustumCulled={false}>
        <meshStandardMaterial
          map={sidewalkTextures.map}
          emissiveMap={sidewalkTextures.emissiveMap}
          emissive={sidewalkEmissive}
          emissiveIntensity={sidewalkEmissiveIntensity}
          roughness={0.68}
          metalness={0.28}
          polygonOffset
          polygonOffsetFactor={1}
          polygonOffsetUnits={1}
        />
      </mesh>

      {/* Instanced Matte Boulevard Skyscrapers set cleanly behind the 3.8m sidewalks */}
      <instancedMesh ref={bldgMeshRef} args={[undefined, undefined, bldgCount]} frustumCulled={false}>
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial
          map={windowTex}
          color={buildingColor}
          emissiveMap={windowTex}
          emissive={isMorningCity ? '#fff4d6' : '#ffffff'}
          emissiveIntensity={buildingEmissiveIntensity}
          roughness={1}
          metalness={0}
        />
      </instancedMesh>

      {/* Stepped Rooftop Setback Tiers (1-2 cascading matte architectural upper tiers) */}
      <instancedMesh
        ref={bldgStepMeshRef}
        args={[undefined, undefined, bldgCount * 2]}
        frustumCulled={false}
      >
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial
          map={windowTex}
          color={buildingColor}
          emissiveMap={windowTex}
          emissive={isMorningCity ? '#fff4d6' : '#ffffff'}
          emissiveIntensity={buildingEmissiveIntensity * 0.92}
          roughness={1}
          metalness={0}
        />
      </instancedMesh>

      {/* Slanted Architectural Rooftop Crowns (matte wedge silhouettes) */}
      <instancedMesh
        ref={bldgSlantMeshRef}
        args={[slantedRoofGeo, undefined, bldgCount]}
        frustumCulled={false}
      >
        <meshStandardMaterial
          color={buildingColor}
          roughness={1}
          metalness={0}
        />
      </instancedMesh>

      {/* Glowing Neon Roofline Accent Strips */}
      <instancedMesh
        ref={bldgTrimMeshRef}
        args={[undefined, undefined, bldgCount]}
        frustumCulled={false}
      >
        <boxGeometry args={[1, 1, 1]} />
        <meshBasicMaterial color="#ffffff" toneMapped={false} />
      </instancedMesh>

      {/* Composite Procedural Rooftop Radio Masts & Antennas */}
      <instancedMesh
        ref={antennaMeshRef}
        args={[antennaGeo, undefined, bldgCount]}
        frustumCulled={false}
      >
        <meshStandardMaterial
          color={isMorningCity ? '#5a566b' : '#2d3756'}
          roughness={0.58}
          metalness={0.42}
        />
      </instancedMesh>

      {/* Blinking Rooftop Aviation Warning Beacons */}
      <instancedMesh
        ref={beaconMeshRef}
        args={[undefined, undefined, bldgCount]}
        frustumCulled={false}
      >
        <sphereGeometry args={[1, 6, 6]} />
        <meshBasicMaterial color="#ffffff" toneMapped={false} />
      </instancedMesh>

      {/* Large Neon Sign Steel Housings + 4 Atlas-Mapped Illuminated Sign Pools */}
      <instancedMesh
        ref={signBackingMeshRef}
        args={[undefined, undefined, bldgCount]}
        frustumCulled={false}
      >
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial color="#120f24" roughness={0.85} metalness={0.15} />
      </instancedMesh>
      {[signPanel0Ref, signPanel1Ref, signPanel2Ref, signPanel3Ref].map((panelRef, idx) => (
        <instancedMesh
          key={idx}
          ref={panelRef}
          args={[signQuadGeos[idx], undefined, bldgCount]}
          frustumCulled={false}
        >
          <meshBasicMaterial
            map={signAtlasTex}
            side={THREE.DoubleSide}
            toneMapped={false}
          />
        </instancedMesh>
      ))}

      {/* Elevated Boulevard Monorail Guideway, Animated 4-Car Train & Cross-Avenue Skybridges */}
      <OverheadMonorail
        runtimeRef={runtimeRef}
        variant={variant}
        neonEmissionScale={neonEmissionScale}
      />

      {/* Low-poly Distant Horizon Skyline Ring (classic Neon City only; omitted on 360° skybox worlds) */}
      {!has360Skybox && (
        <instancedMesh
          ref={farSkylineRef}
          args={[undefined, undefined, farSkylineCount]}
          frustumCulled={false}
        >
          <boxGeometry args={[1, 1, 1]} />
          <meshBasicMaterial color="#1a0d38" />
        </instancedMesh>
      )}

      {/* Occasional Sidewalk Trash Cans */}
      <instancedMesh
        ref={trashBodyRef}
        args={[trashGeos.body, undefined, trashCount]}
        frustumCulled={false}
      >
        <meshStandardMaterial
          color={isMorningCity ? '#6f6982' : isNightSkyline ? '#55658e' : '#3f3670'}
          emissive={isMorningCity ? '#3a3022' : isNightSkyline ? '#162848' : '#1a1238'}
          emissiveIntensity={0.45 * neonEmissionScale}
          roughness={0.38}
          metalness={0.62}
        />
      </instancedMesh>
      <instancedMesh
        ref={trashAccentRef}
        args={[trashGeos.accent, undefined, trashCount]}
        frustumCulled={false}
      >
        <meshBasicMaterial color="#ffffff" toneMapped={false} />
      </instancedMesh>

      {/* Occasional Sidewalk Parked Bicycles */}
      <instancedMesh
        ref={bikeFrameRef}
        args={[bikeGeos.frame, undefined, bikeCount]}
        frustumCulled={false}
      >
        <meshStandardMaterial
          color={isMorningCity ? '#6e6880' : isNightSkyline ? '#52628c' : '#3c336b'}
          emissive={isMorningCity ? '#382e20' : isNightSkyline ? '#152546' : '#191236'}
          emissiveIntensity={0.45 * neonEmissionScale}
          roughness={0.32}
          metalness={0.72}
        />
      </instancedMesh>
      <instancedMesh
        ref={bikeAccentRef}
        args={[bikeGeos.accent, undefined, bikeCount]}
        frustumCulled={false}
      >
        <meshBasicMaterial color="#ffffff" toneMapped={false} />
      </instancedMesh>

      {/* Wide low synthwave ground mist banks flanking the skyscrapers */}
      <group ref={fogGroupRef}>
        <mesh position={[-52, 0.7, -120]} rotation={[-Math.PI / 2, 0, 0]}>
          <planeGeometry args={[86, 275]} />
          <meshBasicMaterial
            color={mistColor}
            transparent
            opacity={mistOpacity}
            depthWrite={false}
            blending={THREE.AdditiveBlending}
          />
        </mesh>
        <mesh position={[52, 0.7, -120]} rotation={[-Math.PI / 2, 0, 0]}>
          <planeGeometry args={[86, 275]} />
          <meshBasicMaterial
            color={mistColor}
            transparent
            opacity={mistOpacity}
            depthWrite={false}
            blending={THREE.AdditiveBlending}
          />
        </mesh>
      </group>
    </group>
  );
}

/**
 * Procedural Palm Grove dark tropical coastal floor & twilight ocean shimmer texture.
 * Replaces the old wireframe grid with a rich dark indigo-violet shoreline reflecting soft
 * sunset magenta & coral glints along the distant coastal horizon.
 */
function createPalmFloorTexture(
  repeatX: number,
  repeatY: number,
  maxAnisotropy: number
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  // Day-for-night moonlit cobalt-blue coastal terrain base so both sides of the road stay readable
  ctx.fillStyle = '#1b3568';
  ctx.fillRect(0, 0, 256, 256);

  // Moonlit sandy coastal dunes, surf ripples & cool blue terrain contours
  for (let y = 0; y < 256; y += 6) {
    const wave = Math.sin(y * 0.21) * 0.5 + 0.5;
    ctx.fillStyle =
      y % 12 === 0
        ? `rgba(88, 158, 245, ${0.18 + wave * 0.14})`
        : `rgba(42, 86, 168, ${0.22 + wave * 0.14})`;
    ctx.fillRect(0, y, 256, 3);
  }

  // Scattered silver-blue moonlight glints + warm sunset-magenta rim flecks
  for (let i = 0; i < 48; i++) {
    const hx = ((i * 73.1) % 240) + 4;
    const hy = ((i * 41.7) % 244) + 4;
    const len = 12 + (i % 5) * 6;
    ctx.fillStyle = i % 4 === 0 ? 'rgba(255, 128, 194, 0.22)' : 'rgba(156, 214, 255, 0.28)';
    ctx.fillRect(hx, hy, len, 2);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = Math.min(8, maxAnisotropy);
  tex.needsUpdate = true;
  return tex;
}

/**
 * Spiky tropical coastal grass & fern tuft geometry (10 slender arched blades fanned outward,
 * bottom-pivoted at y=0) replacing low-poly boulders along the Palm Grove highway shoulders.
 */
function createTropicalScrubGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  const indices: number[] = [];
  const bladeCount = 10;
  for (let b = 0; b < bladeCount; b++) {
    const a = (b / bladeCount) * Math.PI * 2 + (b % 2) * 0.25;
    const h = 0.85 + (b % 3) * 0.38;
    const reach = 0.55 + (b % 4) * 0.26;
    const bw = 0.085 + (b % 2) * 0.035;
    const dx = Math.cos(a);
    const dz = Math.sin(a);
    const px = -dz * bw;
    const pz = dx * bw;
    const base = positions.length / 3;
    // Base left, base right, mid left, mid right, tapered tip
    positions.push(
      -px, 0, -pz,
      px, 0, pz,
      dx * reach * 0.45 - px * 0.6, h * 0.62, dz * reach * 0.45 - pz * 0.6,
      dx * reach * 0.45 + px * 0.6, h * 0.62, dz * reach * 0.45 + pz * 0.6,
      dx * reach, h * 0.92, dz * reach
    );
    indices.push(base, base + 1, base + 2, base + 1, base + 3, base + 2, base + 2, base + 3, base + 4);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Instanced Palm Grove Sunset Avenue (inspired by tropical synthwave coastal sunset):
 * - Tall gracefully curved silhouetted palms with lush feathered pinnate fronds framing the highway
 * - Spiky silhouetted tropical roadside grasses/ferns lining both shoulders
 * - Deep dark twilight coastal floor & distant silhouetted mountain peaks (no wireframe, no gray washout)
 * - Billowing sunset pink/coral cumulus cloud banks flanking left & right of the giant double moon
 * - Wind-reactive palm crown sway synced with the Weather Control Panel
 */
function PalmGroveScenery({
  runtimeRef,
  neonEmissionScale,
}: {
  runtimeRef: React.MutableRefObject<WorldRuntimeState>;
  neonEmissionScale: number;
}) {
  const gl = useThree((s) => s.gl);
  const palmCount = PALM_GROVE_PALM_COUNT;
  const scrubCount = 96;
  const sideCloudCount = 12;
  const gridHalfWidth = 360;
  const gridRepeatX = 34;
  const gridRepeatY = 26;
  const floorYOffset = -0.08;

  const trunkRef = useRef<THREE.InstancedMesh>(null);
  const crownRef = useRef<THREE.InstancedMesh>(null);
  const scrubRef = useRef<THREE.InstancedMesh>(null);
  const sideCloudRef = useRef<THREE.InstancedMesh>(null);
  const terrainGroupRef = useRef<THREE.Group>(null);

  const palmTrunkGeo = useMemo(() => createCurvedPalmTrunkGeometry(), []);
  const palmCrownGeo = useMemo(() => createPalmCrownGeometry(), []);
  const palmFrondTex = useMemo(() => createPalmFrondTexture(), []);
  const scrubGeo = useMemo(() => createTropicalScrubGeometry(), []);
  const sideCloudTex = useMemo(() => createCloudSpriteTexture(), []);
  const floorGeo = useMemo(
    () => buildLevelRibbonGeometry(gridHalfWidth, floorYOffset),
    [gridHalfWidth, floorYOffset]
  );
  const floorTex = useMemo(
    () => createPalmFloorTexture(gridRepeatX, gridRepeatY, gl.capabilities.getMaxAnisotropy()),
    [gl, gridRepeatX, gridRepeatY]
  );

  // Tall avenue palms framing both sides closely + occasional staggered background palms
  const palmSeeds = useMemo(() => {
    return Array.from({ length: palmCount }, (_, i) => {
      const side = i % 2 === 0 ? -1 : 1;
      const lane = Math.floor(i / 2);
      const isOuterBg = lane % 5 === 3;
      const height = isOuterBg
        ? 8.0 + ((i * 1.9) % 3.2)
        : 9.4 + ((i * 1.65) % 4.1);
      const latOffset = isOuterBg
        ? ROAD_HALF_WIDTH + 10.5 + ((i * 3.7) % 14.0)
        : ROAD_HALF_WIDTH + 1.45 + ((i * 0.73) % 1.85);
      // Curved trunks lean gently INWARD over the road avenue just like the reference image
      const curveDir = isOuterBg ? side : -side;
      const absLean = 0.045 + ((i * 0.025) % 0.085);
      const crownScale = isOuterBg ? 1.15 : 1.32 + ((i * 0.14) % 0.34);
      return {
        side,
        slotZ: lane * PALM_GROVE_LANE_STEP_M,
        height,
        latOffset,
        absLean,
        curveDir,
        crownScale,
        phase: i * 1.17,
      };
    });
  }, [palmCount]);

  // Spiky silhouetted roadside tropical coastal grasses & palm ferns lining both shoulders
  const scrubSeeds = useMemo(() => {
    return Array.from({ length: scrubCount }, (_, i) => {
      const side = i % 2 === 0 ? -1 : 1;
      const lane = Math.floor(i / 2);
      return {
        side,
        slotZ: lane * 5.2 + (i % 3) * 1.6,
        latOffset: ROAD_HALF_WIDTH + 0.75 + ((i * 1.43) % 7.5),
        scaleX: 1.05 + ((i * 0.37) % 1.25),
        scaleY: 0.78 + ((i * 0.31) % 1.15),
        scaleZ: 1.05 + ((i * 0.33) % 1.2),
        yaw: (i * 1.7) % (Math.PI * 2),
      };
    });
  }, [scrubCount]);

  // Billowing rose-magenta cumulus cloud sprites framing left & right wings around the giant double moon
  const sideCloudSeeds = useMemo(() => {
    return Array.from({ length: sideCloudCount }, (_, i) => {
      const side = i % 2 === 0 ? -1 : 1;
      const rank = Math.floor(i / 2);
      return {
        x: side * (56 + rank * 26 + (i % 3) * 12),
        y: 12 + (rank % 3) * 11 + (i % 2) * 4,
        z: -165 - rank * 16,
        w: 68 + (i % 4) * 20,
        h: 30 + (i % 3) * 9,
        flip: side,
        drift: 0.6 + (i % 4) * 0.35,
      };
    });
  }, [sideCloudCount]);

  // Solid dark coastal mountain silhouettes pushed back to the far horizon bay wings (zero wireframe)
  const mountainGeo = useMemo(() => {
    const geo = new THREE.PlaneGeometry(PALM_GROVE_CLIFF_WIDTH, 240, 52, 16);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const distFromRoad = Math.abs(x);
      // Keep coastal water vista wide open near the highway; rise into distant island peaks along far sides
      const mask = THREE.MathUtils.smoothstep(distFromRoad, 56, 128);
      const outerBoost = 0.8 + THREE.MathUtils.smoothstep(distFromRoad, 95, 280) * 0.9;
      const ridge =
        (Math.abs(Math.sin(x * 0.044 + z * 0.025) * 12.0) +
          Math.abs(Math.cos(x * 0.092 - z * 0.036) * 6.5) +
          Math.sin(z * 0.018) * 2.5 +
          1.8) *
        outerBoost;
      pos.setY(i, mask * ridge - 2.6);
    }
    geo.computeVertexNormals();
    return geo;
  }, []);

  useEffect(
    () => () => {
      mountainGeo.dispose();
      palmTrunkGeo.dispose();
      palmCrownGeo.dispose();
      palmFrondTex.dispose();
      scrubGeo.dispose();
      sideCloudTex.dispose();
      floorGeo.dispose();
      floorTex.dispose();
    },
    [mountainGeo, palmTrunkGeo, palmCrownGeo, palmFrondTex, scrubGeo, sideCloudTex, floorGeo, floorTex]
  );

  useFrame((state) => {
    const t = state.clock.elapsedTime;
    const rt = runtimeRef.current;
    const dist = rt.distance;
    const span = (palmCount / 2) * PALM_GROVE_LANE_STEP_M;
    const w = rt.weather.current;

    // Scroll coastal shoreline texture toward cyclist at exact 1:1 physical speed
    floorTex.offset.y = computeForwardScrollOffset(dist, gridRepeatY, ROAD_Z_SPAN);
    updateLevelRibbonFromRoad(floorGeo, rt, gridHalfWidth, floorYOffset);

    if (terrainGroupRef.current) {
      terrainGroupRef.current.rotation.x = rt.pitchAngle * 0.85;
    }

    const planes = rt.frustumPlanes;
    const useFrustum = rt.frustumReady;
    const sceneryStride = rt.sceneryScale < 0.75 ? 2 : 1;

    // 1) Tall curved silhouetted avenue palms + wind-reactive feathered frond crowns
    if (trunkRef.current && crownRef.current) {
      let visPalms = 0;
      const windPush = w.windDirX * w.windStrength * 0.12;

      for (let i = 0; i < palmCount; i += sceneryStride) {
        const p = palmSeeds[i];
        const raw = (p.slotZ - dist) % span;
        const wrapped = raw < 0 ? raw + span : raw;
        const z = 11 - wrapped;
        if (z - 3.5 > rt.cameraZ) {
          rt.culledInstances += 1;
          continue;
        }
        sampleRoadAtZ(
          dist,
          z,
          _sample,
          rt.elevationProfile,
          rt.workoutElapsedSec,
          rt.freeRideTerrain
        );
        const bank = sampleRoadBankAtZ(dist, z, rt);
        const edgeBankY = p.side * ROAD_HALF_WIDTH * Math.sin(bank) + computeRoadBankLift(bank);
        const xBase = _sample.x + p.side * p.latOffset;
        const yBase = _sample.y + edgeBankY * 0.35 - 0.14;
        const cy = yBase + p.height * 0.5;
        if (
          useFrustum &&
          !isAabbInFrustum(planes, xBase, cy, z, 4.4, p.height * 0.65 + 2.2, 4.4)
        ) {
          rt.culledInstances += 1;
          continue;
        }

        // Trunk curves naturally toward `p.curveDir` via Y-flip (keeps positive scale & outward normals)
        _dummy.position.set(xBase, yBase, z);
        _dummy.rotation.set(0, p.curveDir < 0 ? Math.PI : 0, -p.absLean);
        _dummy.scale.set(1, p.height, 1);
        _dummy.updateMatrix();
        trunkRef.current.setMatrixAt(visPalms, _dummy.matrix);

        // Exact world-space tip of the curved unit trunk (local top at (0.18, 1.0, 0) scaled by height)
        const cosL = Math.cos(p.absLean);
        const sinL = Math.sin(p.absLean);
        const tipXLocal = p.curveDir * (0.18 * cosL + p.height * sinL);
        const tipYLocal = p.height * cosL - 0.18 * sinL;
        const swayZ =
          windPush +
          Math.sin(t * (1.1 + w.windStrength * 2.2) + p.phase) *
            (0.018 + w.windStrength * 0.085);

        _dummy.position.set(xBase + tipXLocal, yBase + tipYLocal - 0.08, z);
        _dummy.rotation.set(
          Math.sin(t * 0.9 + p.phase) * (0.015 + w.windStrength * 0.045),
          i * 0.93,
          -p.curveDir * p.absLean * 0.45 - swayZ
        );
        _dummy.scale.set(p.crownScale, p.crownScale, p.crownScale);
        _dummy.updateMatrix();
        crownRef.current.setMatrixAt(visPalms, _dummy.matrix);
        visPalms += 1;
      }

      rt.drawnInstances += visPalms;
      trunkRef.current.count = visPalms;
      crownRef.current.count = visPalms;
      trunkRef.current.instanceMatrix.needsUpdate = true;
      crownRef.current.instanceMatrix.needsUpdate = true;
    }

    // 2) Silhouetted spiky tropical roadside grasses & coastal ferns framing the highway shoulders
    if (scrubRef.current) {
      const scrubSpan = (scrubCount / 2) * 5.2;
      let visScrub = 0;
      for (let i = 0; i < scrubCount; i += sceneryStride) {
        const s = scrubSeeds[i];
        const raw = (s.slotZ - dist) % scrubSpan;
        const wrapped = raw < 0 ? raw + scrubSpan : raw;
        const z = 8 - wrapped;
        if (z - 2.0 > rt.cameraZ) continue;

        sampleRoadAtZ(
          dist,
          z,
          _sample,
          rt.elevationProfile,
          rt.workoutElapsedSec,
          rt.freeRideTerrain
        );
        const bank = sampleRoadBankAtZ(dist, z, rt);
        const edgeBankY = s.side * ROAD_HALF_WIDTH * Math.sin(bank) + computeRoadBankLift(bank);
        const x = _sample.x + s.side * s.latOffset;
        const y = _sample.y + edgeBankY * 0.40 - 0.12;
        if (useFrustum && !isSphereInFrustum(planes, x, y + 0.6, z, 2.2)) {
          rt.culledInstances += 1;
          continue;
        }

        _dummy.position.set(x, y, z);
        _dummy.rotation.set(0, s.yaw, 0);
        _dummy.scale.set(s.scaleX, s.scaleY, s.scaleZ);
        _dummy.updateMatrix();
        scrubRef.current.setMatrixAt(visScrub, _dummy.matrix);
        visScrub += 1;
      }
      rt.drawnInstances += visScrub;
      scrubRef.current.count = visScrub;
      scrubRef.current.instanceMatrix.needsUpdate = true;
    }

    // 3) Flanking pink/coral sunset cumulus cloud sprites
    if (sideCloudRef.current) {
      const climbLift = rt.currentGrade * 95;
      const stormFade = Math.max(0.15, 1 - w.cloudCover * 0.72);
      for (let i = 0; i < sideCloudCount; i++) {
        const c = sideCloudSeeds[i];
        const driftX = Math.sin(t * 0.08 * c.drift + i) * 7.5;
        _dummy.position.set(c.x + driftX, c.y + climbLift, c.z);
        _dummy.rotation.set(0, 0, 0);
        _dummy.scale.set(c.w * c.flip, c.h * stormFade, 1);
        _dummy.updateMatrix();
        sideCloudRef.current.setMatrixAt(i, _dummy.matrix);
      }
      sideCloudRef.current.count = sideCloudCount;
      sideCloudRef.current.instanceMatrix.needsUpdate = true;
    }
  });

  return (
    <group>
      {/* Day-for-night cool moonlit blue coastal shoreline & ocean terrain (clearly readable at night) */}
      <mesh geometry={floorGeo} frustumCulled={false}>
        <meshStandardMaterial
          map={floorTex}
          color="#72a2eb"
          emissive="#112654"
          emissiveIntensity={0.42 * neonEmissionScale}
          roughness={0.78}
          metalness={0.18}
          polygonOffset
          polygonOffsetFactor={2}
          polygonOffsetUnits={2}
        />
      </mesh>

      {/* Moonlit blue-indigo distant coastal mountain ridges */}
      <group ref={terrainGroupRef}>
        <mesh geometry={mountainGeo} position={[0, -0.6, -182]}>
          <meshStandardMaterial
            color="#203d78"
            emissive="#0e1f48"
            emissiveIntensity={0.38 * neonEmissionScale}
            roughness={0.86}
            metalness={0.08}
          />
        </mesh>
      </group>

      {/* Flanking billowing pink-coral cumulus sunset clouds (2 tris per sprite; dissolves cleanly in Fog) */}
      <instancedMesh
        ref={sideCloudRef}
        args={[undefined, undefined, sideCloudCount]}
        frustumCulled={false}
      >
        <planeGeometry args={[1, 1]} />
        <meshBasicMaterial
          map={sideCloudTex}
          color="#ff58a8"
          transparent
          opacity={0.74}
          depthWrite={false}
          fog={true}
          side={THREE.DoubleSide}
        />
      </instancedMesh>

      {/* Moonlit blue-teal tropical roadside grasses & coastal ferns */}
      <instancedMesh
        ref={scrubRef}
        args={[scrubGeo, undefined, scrubCount]}
        frustumCulled={false}
      >
        <meshStandardMaterial
          color="#214678"
          emissive="#0d2044"
          emissiveIntensity={0.40 * neonEmissionScale}
          roughness={0.84}
          side={THREE.DoubleSide}
        />
      </instancedMesh>

      {/* Tall gracefully curved dark silhouetted coconut palm trunks */}
      <instancedMesh
        ref={trunkRef}
        args={[palmTrunkGeo, undefined, palmCount]}
        frustumCulled={false}
      >
        <meshBasicMaterial color="#0b0314" />
      </instancedMesh>

      {/* Lush feathered pinnate drooping palm frond crowns with sunset backlit magenta rim */}
      <instancedMesh
        ref={crownRef}
        args={[palmCrownGeo, undefined, palmCount]}
        frustumCulled={false}
      >
        <meshBasicMaterial
          map={palmFrondTex}
          alphaTest={0.38}
          side={THREE.DoubleSide}
        />
      </instancedMesh>
    </group>
  );
}

/**
 * Composite procedural low-poly synthwave Bush (5 overlapping faceted foliage lobes +
 * dark root base, bottom-pivoted at y = 0 so it sits flush on the Cloud Horizon grid).
 */
function createLowPolyBushGeometries(): {
  foliage: THREE.BufferGeometry;
  base: THREE.BufferGeometry;
} {
  const foliageParts: THREE.BufferGeometry[] = [];
  const baseParts: THREE.BufferGeometry[] = [];

  const mainLobe = new THREE.IcosahedronGeometry(0.76, 0);
  mainLobe.scale(1.12, 0.88, 1.06);
  mainLobe.translate(0, 0.62, 0);
  foliageParts.push(mainLobe);

  const lobe1 = new THREE.DodecahedronGeometry(0.56, 0);
  lobe1.scale(1.05, 0.82, 0.95);
  lobe1.translate(-0.56, 0.44, 0.24);
  foliageParts.push(lobe1);

  const lobe2 = new THREE.IcosahedronGeometry(0.52, 0);
  lobe2.scale(0.95, 0.86, 1.08);
  lobe2.translate(0.58, 0.42, 0.16);
  foliageParts.push(lobe2);

  const lobe3 = new THREE.DodecahedronGeometry(0.58, 0);
  lobe3.scale(1.08, 0.92, 0.92);
  lobe3.translate(-0.32, 0.52, -0.44);
  foliageParts.push(lobe3);

  const lobe4 = new THREE.IcosahedronGeometry(0.5, 0);
  lobe4.scale(1.0, 0.78, 1.05);
  lobe4.translate(0.4, 0.44, -0.38);
  foliageParts.push(lobe4);

  // Dark faceted root/stem base anchored at y = 0
  const stem = new THREE.CylinderGeometry(0.18, 0.34, 0.34, 6);
  stem.translate(0, 0.17, 0);
  baseParts.push(stem);

  const rootPad = new THREE.DodecahedronGeometry(0.46, 0);
  rootPad.scale(1.35, 0.28, 1.25);
  rootPad.translate(0, 0.08, 0);
  baseParts.push(rootPad);

  const foliage = mergeParts(foliageParts);
  const base = mergeParts(baseParts);
  return { foliage, base };
}

/**
 * Procedural 2D synthwave cumulus cloud sprite texture (256x128 RGBA CanvasTexture).
 * Renders soft billowing sunset cloud silhouettes with warm coral-gold sun-kissed top
 * rims, rose-magenta mid-tones, and deep violet bases using just 2 triangles per sprite!
 */
function createCloudSpriteTexture(): THREE.CanvasTexture {
  const w = 256;
  const h = 128;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  ctx.clearRect(0, 0, w, h);

  // Paint overlapping feathered cumulus puffs onto the alpha silhouette
  const puffs = [
    { x: 48, y: 94, r: 34 },
    { x: 82, y: 74, r: 44 },
    { x: 128, y: 58, r: 52 },
    { x: 172, y: 74, r: 42 },
    { x: 206, y: 94, r: 32 },
    { x: 105, y: 96, r: 38 },
    { x: 152, y: 96, r: 38 },
  ];

  for (const p of puffs) {
    const rad = ctx.createRadialGradient(p.x, p.y - p.r * 0.14, p.r * 0.18, p.x, p.y, p.r);
    rad.addColorStop(0, 'rgba(255, 255, 255, 1.0)');
    rad.addColorStop(0.68, 'rgba(255, 255, 255, 0.94)');
    rad.addColorStop(1, 'rgba(255, 255, 255, 0.0)');
    ctx.fillStyle = rad;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
    ctx.fill();
  }

  // Soft flat cloud deck fade along the bottom edge
  ctx.globalCompositeOperation = 'destination-in';
  const bottomMask = ctx.createLinearGradient(0, 0, 0, h);
  bottomMask.addColorStop(0, 'rgba(255,255,255,1)');
  bottomMask.addColorStop(0.76, 'rgba(255,255,255,1)');
  bottomMask.addColorStop(0.95, 'rgba(255,255,255,0.22)');
  bottomMask.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = bottomMask;
  ctx.fillRect(0, 0, w, h);

  // Apply vibrant synthwave sunset lighting gradient inside the silhouette
  ctx.globalCompositeOperation = 'source-atop';
  const sunGrad = ctx.createLinearGradient(0, 12, 0, h);
  sunGrad.addColorStop(0, '#ffcb8c'); // sunlit coral-gold crest
  sunGrad.addColorStop(0.28, '#ff7d78'); // glowing peach-coral upper body
  sunGrad.addColorStop(0.62, '#dc4892'); // rose-magenta mid cloud
  sunGrad.addColorStop(1, '#581f6e'); // twilight plum underside
  ctx.fillStyle = sunGrad;
  ctx.fillRect(0, 0, w, h);

  // Warm rim highlight on upper crown lobes
  const rimGrad = ctx.createRadialGradient(128, 30, 8, 128, 48, 86);
  rimGrad.addColorStop(0, 'rgba(255, 232, 185, 0.45)');
  rimGrad.addColorStop(1, 'rgba(255, 180, 140, 0)');
  ctx.fillStyle = rimGrad;
  ctx.fillRect(0, 0, w, h);

  ctx.globalCompositeOperation = 'source-over';

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Cloud Horizon: seamless 360° pink-violet sky dome with wide/tall digital rain streaks,
 * ultra-lightweight instanced 2D billboard cloud sprites (64 triangles total in 1 draw call!),
 * expansive 720m-wide terrain-conforming blue grid ribbon, and sparse low-poly bushes.
 */
function CloudHorizonScenery({
  runtimeRef,
  quality,
  neonEmissionScale,
}: {
  runtimeRef: React.MutableRefObject<WorldRuntimeState>;
  quality: QualityLevel;
  neonEmissionScale: number;
}) {
  const gl = useThree((s) => s.gl);
  const rainCount = quality === 'low' ? 48 : 112;
  const bushCount = 5; // Spaced 62.4m apart => exact 16x sparser than Palm Grove's 3.9m avg spacing
  const gridHalfWidth = 360; // 720m wide to fill ultrawide monitors edge-to-edge
  const gridRepeatX = 120;
  const gridRepeatY = 48;

  const rainRef = useRef<THREE.InstancedMesh>(null);
  const cloudInstRef = useRef<THREE.InstancedMesh>(null);
  const cloudLiftRef = useRef(0);
  const bushFoliageRef = useRef<THREE.InstancedMesh>(null);
  const bushBaseRef = useRef<THREE.InstancedMesh>(null);

  const bushGeos = useMemo(() => createLowPolyBushGeometries(), []);
  const cloudSpriteTex = useMemo(() => createCloudSpriteTexture(), []);
  const gridGeo = useMemo(() => buildLevelRibbonGeometry(gridHalfWidth, -0.22), [gridHalfWidth]);

  const gridTex = useMemo(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#070b28';
    ctx.fillRect(0, 0, 256, 256);
    ctx.strokeStyle = 'rgba(42, 168, 255, 0.78)';
    ctx.lineWidth = 4;
    ctx.strokeRect(2, 2, 252, 252);
    ctx.strokeStyle = 'rgba(85, 200, 255, 0.36)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(128, 0);
    ctx.lineTo(128, 256);
    ctx.moveTo(0, 128);
    ctx.lineTo(256, 128);
    ctx.stroke();

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(gridRepeatX, gridRepeatY);
    tex.anisotropy = Math.min(8, gl.capabilities.getMaxAnisotropy());
    tex.needsUpdate = true;
    return tex;
  }, [gl, gridRepeatX, gridRepeatY]);

  // Wide & tall falling digital rain streaks covering ultrawide + steep uphill skies
  const rainSeeds = useMemo(() => {
    return Array.from({ length: rainCount }, (_, i) => ({
      x: ((i * 39.7) % 420) - 210,
      yOffset: (i * 17.3) % 126,
      z: -60 - ((i * 23.1) % 190),
      len: 12 + ((i * 5.3) % 24),
      speed: 9 + ((i * 3.1) % 14),
      isCyan: i % 2 === 0,
    }));
  }, [rainCount]);

  // Sparse low-poly bushes spaced CLOUD_HORIZON_BUSH_SPACING_M (62.4m) apart
  const bushSeeds = useMemo(() => {
    const bushPalette = ['#1ef0d2', '#3cc4ff', '#c066ff', '#2ef0ae'];
    return Array.from({ length: bushCount }, (_, i) => ({
      side: i % 2 === 0 ? 1 : -1,
      slotZ: 28 + i * CLOUD_HORIZON_BUSH_SPACING_M,
      latOffset: ROAD_HALF_WIDTH + 1.9 + (i % 3) * 0.95,
      scale: 1.2 + (i % 3) * 0.16,
      yaw: i * 1.37,
      color: new THREE.Color(bushPalette[i % bushPalette.length]),
    }));
  }, [bushCount]);

  // 32 instanced 2D cumulus sprites spanning x in [-285, +285] (64 triangles total, 1 draw call!)
  const cloudSprites = useMemo(() => {
    const sprites: Array<{
      x: number;
      y: number;
      z: number;
      w: number;
      h: number;
      flipX: number;
      tintColor: THREE.Color;
    }> = [];
    const perSide = CLOUD_HORIZON_SPRITE_COUNT / 2;
    const tints = ['#ffffff', '#ffe4d8', '#ffd6ee', '#f6c8ff'].map((hex) => new THREE.Color(hex));

    for (let sideIdx = 0; sideIdx < 2; sideIdx++) {
      const side = sideIdx === 0 ? -1 : 1;
      for (let j = 0; j < perSide; j++) {
        const t = j / (perSide - 1); // 0 near sun canyon -> 1 far ultrawide wing
        const isFrontLayer = j % 2 === 1;
        const distX = 48 + t * 238 + (isFrontLayer ? 6 : -4);
        const w = (48 + t * 44) * (isFrontLayer ? 0.86 : 1.08);
        const h = w * (0.44 + (j % 3) * 0.05);
        const y = 7.5 + t * 14 + (isFrontLayer ? -2.5 : 4.5) + Math.sin(j * 1.9 + sideIdx) * 2.5;
        const z = isFrontLayer ? -274 - (j % 3) * 3 : -288 - (j % 3) * 3;
        sprites.push({
          x: side * distX,
          y,
          z,
          w,
          h,
          flipX: (j + sideIdx) % 2 === 0 ? 1 : -1,
          tintColor: tints[(j + sideIdx) % tints.length],
        });
      }
    }
    return sprites;
  }, []);

  useEffect(
    () => () => {
      gridGeo.dispose();
      gridTex.dispose();
      cloudSpriteTex.dispose();
      bushGeos.foliage.dispose();
      bushGeos.base.dispose();
    },
    [gridGeo, gridTex, cloudSpriteTex, bushGeos]
  );

  // Initialize static instanced 2D cloud sprites + subtle tint variation once
  useEffect(() => {
    if (cloudInstRef.current) {
      for (let i = 0; i < cloudSprites.length; i++) {
        const c = cloudSprites[i];
        _dummy.position.set(c.x, c.y, c.z);
        _dummy.rotation.set(0, 0, 0);
        _dummy.scale.set(c.w * c.flipX, c.h, 1);
        _dummy.updateMatrix();
        cloudInstRef.current.setMatrixAt(i, _dummy.matrix);
        cloudInstRef.current.setColorAt(i, c.tintColor);
      }
      cloudInstRef.current.instanceMatrix.needsUpdate = true;
      if (cloudInstRef.current.instanceColor) {
        cloudInstRef.current.instanceColor.needsUpdate = true;
      }
    }
  }, [cloudSprites]);

  useEffect(() => {
    if (rainRef.current) {
      for (let i = 0; i < rainCount; i++) {
        rainRef.current.setColorAt(i, rainSeeds[i].isCyan ? _colCyanRain : _colPinkRain);
      }
      if (rainRef.current.instanceColor) rainRef.current.instanceColor.needsUpdate = true;
    }
    if (bushFoliageRef.current) {
      for (let i = 0; i < bushCount; i++) {
        bushFoliageRef.current.setColorAt(i, bushSeeds[i].color);
      }
      if (bushFoliageRef.current.instanceColor) {
        bushFoliageRef.current.instanceColor.needsUpdate = true;
      }
    }
  }, [rainCount, bushCount, rainSeeds, bushSeeds]);

  useFrame((state, delta) => {
    const t = state.clock.elapsedTime;
    const rt = runtimeRef.current;
    const dist = rt.distance;

    // Positive UV offset scrolls the blue horizon grid DOWN the screen toward the cyclist at 1:1 speed
    gridTex.offset.y = computeForwardScrollOffset(dist, gridRepeatY, ROAD_Z_SPAN);
    updateLevelRibbonFromRoad(gridGeo, rt, gridHalfWidth, -0.22);

    const planes = rt.frustumPlanes;
    const useFrustum = rt.frustumReady;
    const sceneryStride = rt.sceneryScale < 0.75 ? 2 : 1;

    // Frustum-cull & compact 2D billboard cloud sprites (skips off-screen ultrawide wings)
    if (cloudInstRef.current) {
      const targetCloudY = rt.currentGrade * 195;
      cloudLiftRef.current += (targetCloudY - cloudLiftRef.current) * Math.min(1, delta * 4);
      const liftY = cloudLiftRef.current;
      let visClouds = 0;

      for (let i = 0; i < cloudSprites.length; i += sceneryStride) {
        const c = cloudSprites[i];
        const cy = c.y + liftY;
        const boundR = Math.max(c.w, c.h) * 0.62;
        if (useFrustum && !isSphereInFrustum(planes, c.x, cy, c.z, boundR)) {
          rt.culledInstances += 1;
          continue;
        }
        _dummy.position.set(c.x, cy, c.z);
        _dummy.rotation.set(0, 0, 0);
        _dummy.scale.set(c.w * c.flipX, c.h, 1);
        _dummy.updateMatrix();
        cloudInstRef.current.setMatrixAt(visClouds, _dummy.matrix);
        cloudInstRef.current.setColorAt(visClouds, c.tintColor);
        visClouds += 1;
      }

      rt.drawnInstances += visClouds;
      cloudInstRef.current.count = visClouds;
      cloudInstRef.current.instanceMatrix.needsUpdate = true;
      if (cloudInstRef.current.instanceColor) {
        cloudInstRef.current.instanceColor.needsUpdate = true;
      }
    }

    // Frustum-cull & compact vertical digital rain streaks
    if (rainRef.current) {
      const rainLift = rt.currentGrade * 60;
      let visRain = 0;
      for (let i = 0; i < rainCount; i += sceneryStride) {
        const r = rainSeeds[i];
        const y = 132 + rainLift - ((r.yOffset + t * r.speed) % 126);
        if (useFrustum && !isAabbInFrustum(planes, r.x, y, r.z, 0.5, r.len * 0.55, 0.5)) {
          rt.culledInstances += 1;
          continue;
        }
        _dummy.position.set(r.x, y, r.z);
        _dummy.rotation.set(0, 0, 0);
        _dummy.scale.set(0.14, r.len, 0.14);
        _dummy.updateMatrix();
        rainRef.current.setMatrixAt(visRain, _dummy.matrix);
        rainRef.current.setColorAt(visRain, r.isCyan ? _colCyanRain : _colPinkRain);
        visRain += 1;
      }
      rt.drawnInstances += visRain;
      rainRef.current.count = visRain;
      rainRef.current.instanceMatrix.needsUpdate = true;
      if (rainRef.current.instanceColor) {
        rainRef.current.instanceColor.needsUpdate = true;
      }
    }

    // Frustum-cull & compact sparse low-poly bushes
    if (bushFoliageRef.current && bushBaseRef.current) {
      const bushSpan = bushCount * CLOUD_HORIZON_BUSH_SPACING_M;
      let visBushes = 0;
      for (let i = 0; i < bushCount; i += sceneryStride) {
        const b = bushSeeds[i];
        const raw = (b.slotZ - dist) % bushSpan;
        const wrapped = raw < 0 ? raw + bushSpan : raw;
        const z = 9 - wrapped;
        if (z - 1.8 > rt.cameraZ) {
          rt.culledInstances += 1;
          continue;
        }
        sampleRoadAtZ(
          dist,
          z,
          _sample,
          rt.elevationProfile,
          rt.workoutElapsedSec,
          rt.freeRideTerrain
        );

        const cx = _sample.x + b.side * b.latOffset;
        const cy = _sample.y - 0.2;
        if (useFrustum && !isSphereInFrustum(planes, cx, cy + 0.75, z, 2.0)) {
          rt.culledInstances += 1;
          continue;
        }

        _dummy.position.set(cx, cy, z);
        _dummy.rotation.set(Math.atan(_sample.slopeY) * 0.6, b.yaw, 0);
        _dummy.scale.set(b.scale, b.scale, b.scale);
        _dummy.updateMatrix();
        bushFoliageRef.current.setMatrixAt(visBushes, _dummy.matrix);
        bushBaseRef.current.setMatrixAt(visBushes, _dummy.matrix);
        bushFoliageRef.current.setColorAt(visBushes, b.color);
        visBushes += 1;
      }
      rt.drawnInstances += visBushes;
      bushFoliageRef.current.count = visBushes;
      bushBaseRef.current.count = visBushes;
      bushFoliageRef.current.instanceMatrix.needsUpdate = true;
      bushBaseRef.current.instanceMatrix.needsUpdate = true;
      if (bushFoliageRef.current.instanceColor) {
        bushFoliageRef.current.instanceColor.needsUpdate = true;
      }
    }
  });

  return (
    <group>
      {/* Expansive 720m-wide blue glowing synthwave grid ribbon conforming to road elevation */}
      <mesh geometry={gridGeo} frustumCulled={false}>
        <meshStandardMaterial
          map={gridTex}
          emissiveMap={gridTex}
          emissive="#3da8ff"
          emissiveIntensity={0.68 * neonEmissionScale}
          roughness={0.4}
          metalness={0.5}
          polygonOffset
          polygonOffsetFactor={2}
          polygonOffsetUnits={2}
        />
      </mesh>

      {/* Occasional Low-Poly Synthwave Bushes (~16x sparser than Palm Grove palms) */}
      <instancedMesh
        ref={bushFoliageRef}
        args={[bushGeos.foliage, undefined, bushCount]}
        frustumCulled={false}
      >
        <meshStandardMaterial
          color="#ffffff"
          emissive="#1e6e88"
          emissiveIntensity={0.65 * neonEmissionScale}
          roughness={0.55}
          flatShading
        />
      </instancedMesh>
      <instancedMesh
        ref={bushBaseRef}
        args={[bushGeos.base, undefined, bushCount]}
        frustumCulled={false}
      >
        <meshStandardMaterial color="#181236" roughness={0.85} flatShading />
      </instancedMesh>

      {/* Vertical falling neon digital rain streaks spanning wide-screen & uphill skies */}
      <instancedMesh ref={rainRef} args={[undefined, undefined, rainCount]} frustumCulled={false}>
        <boxGeometry args={[1, 1, 1]} />
        <meshBasicMaterial
          color="#ffffff"
          transparent
          opacity={0.62}
          depthWrite={false}
          fog={false}
          blending={THREE.AdditiveBlending}
        />
      </instancedMesh>

      {/* Instanced 2D sunset cumulus cloud sprites (2 triangles each, 1 frustum-culled draw call) */}
      <instancedMesh
        ref={cloudInstRef}
        args={[undefined, undefined, cloudSprites.length]}
        frustumCulled={false}
      >
        <planeGeometry args={[1, 1]} />
        <meshBasicMaterial
          map={cloudSpriteTex}
          color="#ffffff"
          transparent
          alphaTest={0.04}
          depthWrite={false}
          fog={false}
          side={THREE.DoubleSide}
        />
      </instancedMesh>
    </group>
  );
}

/**
 * Procedural basalt armor & gravel ballast embankment texture for Island Causeway
 * (inspired by Lüttmoorsiel–Nordstrandischmoor Halligbahn):
 * - u=0..0.24: crushed stone ballast shoulder + gleaming narrow-gauge steel rail stripe
 * - u=0.24..1.0: sloped dark basalt riprap blocks down to shimmering Wadden Sea foam line
 */
function createEmbankmentTexture(
  repeatY: number,
  maxAnisotropy: number
): { map: THREE.CanvasTexture; emissiveMap: THREE.CanvasTexture } {
  const w = 512;
  const h = 256;

  const colCanvas = document.createElement('canvas');
  colCanvas.width = w;
  colCanvas.height = h;
  const ctx = colCanvas.getContext('2d')!;

  // Base gradient from shoulder ballast down sloped wet basalt stone
  const grad = ctx.createLinearGradient(0, 0, w, 0);
  grad.addColorStop(0, '#1e2438'); // road shoulder edge
  grad.addColorStop(0.22, '#2b3248'); // gravel ballast crest
  grad.addColorStop(0.32, '#22273c'); // upper basalt riprap
  grad.addColorStop(0.84, '#141c2e'); // lower tidal-darkened basalt
  grad.addColorStop(1, '#10243a'); // waterline tide seam
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Subtle narrow-gauge steel rail + wooden sleeper ties along the shoulder crest (u=0.06..0.18)
  ctx.fillStyle = 'rgba(42, 30, 38, 0.72)';
  for (let r = 0; r < 12; r++) {
    ctx.fillRect(w * 0.04, (r / 12) * h + 4, w * 0.14, 7);
  }
  ctx.fillStyle = '#7adfff';
  ctx.fillRect(w * 0.075, 0, 5, h);
  ctx.fillRect(w * 0.145, 0, 5, h);

  // Deterministic basalt riprap stone blocks down the embankment slope (u=0.24..0.95)
  const cols = 10;
  const rows = 10;
  const startX = w * 0.24;
  const slopeW = w * 0.72;
  const cellW = slopeW / cols;
  const cellH = h / rows;

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const hash = Math.sin(r * 19.3 + c * 7.7) * 43758.5453;
      const frac = hash - Math.floor(hash);
      const jitterX = (frac - 0.5) * cellW * 0.28;
      const shade = Math.floor(26 + frac * 34);
      const bx = startX + c * cellW + jitterX;
      const by = r * cellH;
      ctx.fillStyle = `rgb(${shade}, ${shade + 8}, ${shade + 26})`;
      ctx.fillRect(bx + 2, by + 2, cellW - 4, cellH - 4);
      ctx.strokeStyle = 'rgba(8, 12, 24, 0.65)';
      ctx.lineWidth = 2;
      ctx.strokeRect(bx + 2, by + 2, cellW - 4, cellH - 4);
    }
  }

  // Soft tidal waterline foam sheen along the bottom edge of the stone armor
  const foam = ctx.createLinearGradient(w * 0.88, 0, w, 0);
  foam.addColorStop(0, 'rgba(72, 218, 255, 0)');
  foam.addColorStop(0.55, 'rgba(110, 232, 255, 0.34)');
  foam.addColorStop(1, 'rgba(60, 180, 235, 0.12)');
  ctx.fillStyle = foam;
  ctx.fillRect(w * 0.88, 0, w * 0.12, h);

  const map = new THREE.CanvasTexture(colCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.ClampToEdgeWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(1, repeatY);
  map.anisotropy = Math.min(8, maxAnisotropy);
  map.needsUpdate = true;

  // Subtle emissive map: gleaming parallel narrow-gauge rail lines + waterline bioluminescent foam
  const emCanvas = document.createElement('canvas');
  emCanvas.width = w;
  emCanvas.height = h;
  const ectx = emCanvas.getContext('2d')!;
  ectx.fillStyle = '#000000';
  ectx.fillRect(0, 0, w, h);

  ectx.fillStyle = 'rgba(0, 210, 255, 0.42)';
  ectx.fillRect(w * 0.075, 0, 5, h);
  ectx.fillRect(w * 0.145, 0, 5, h);

  const waterGlow = ectx.createLinearGradient(w * 0.88, 0, w, 0);
  waterGlow.addColorStop(0, 'rgba(0, 195, 255, 0)');
  waterGlow.addColorStop(0.6, 'rgba(48, 220, 255, 0.38)');
  waterGlow.addColorStop(1, 'rgba(0, 180, 240, 0)');
  ectx.fillStyle = waterGlow;
  ectx.fillRect(w * 0.88, 0, w * 0.12, h);

  const emissiveMap = new THREE.CanvasTexture(emCanvas);
  emissiveMap.colorSpace = THREE.SRGBColorSpace;
  emissiveMap.wrapS = THREE.ClampToEdgeWrapping;
  emissiveMap.wrapT = THREE.RepeatWrapping;
  emissiveMap.repeat.set(1, repeatY);
  emissiveMap.anisotropy = Math.min(8, maxAnisotropy);
  emissiveMap.needsUpdate = true;

  return { map, emissiveMap };
}

/**
 * Procedural shimmering Wadden Sea tidal water texture for Island Causeway
 * (deep maritime indigo-teal water with warm sunset coral & cyan ripple glints).
 */
function createWaddenWaterTexture(
  repeatX: number,
  repeatY: number,
  maxAnisotropy: number
): THREE.CanvasTexture {
  const w = 256;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  // Rich coastal ocean-blue/teal base so water reads unmistakably as sea rather than dark terrain
  const baseGrad = ctx.createLinearGradient(0, 0, 0, h);
  baseGrad.addColorStop(0, '#0d3f68');
  baseGrad.addColorStop(0.5, '#12537e');
  baseGrad.addColorStop(1, '#0d3f68');
  ctx.fillStyle = baseGrad;
  ctx.fillRect(0, 0, w, h);

  // Layered sinusoidal ocean wave troughs & turquoise sunlit crests (tileable seamlessly in X & Y)
  for (let row = 0; row < 20; row++) {
    const baseY = (row / 20) * h;
    const phase = row * 1.37;
    ctx.beginPath();
    for (let x = 0; x <= w; x += 8) {
      const ang = (x / w) * Math.PI * 2;
      const y = baseY + Math.sin(ang * 2 + phase) * 4.5 + Math.cos(ang * 3 - phase) * 2.2;
      if (x === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = row % 2 === 0 ? 'rgba(64, 212, 245, 0.42)' : 'rgba(14, 42, 74, 0.55)';
    ctx.lineWidth = row % 2 === 0 ? 3.2 : 5.0;
    ctx.stroke();
  }

  // Sparkling sunset-coral & aquamarine surface ripple glints
  for (let i = 0; i < 42; i++) {
    const hash = Math.sin(i * 37.9 + 4.1) * 43758.5453;
    const f = hash - Math.floor(hash);
    const y = (i / 42) * h;
    const x = f * w;
    const len = 18 + ((i * 19) % 44);
    ctx.fillStyle =
      i % 4 === 0
        ? 'rgba(255, 176, 128, 0.42)'
        : i % 2 === 0
          ? 'rgba(120, 236, 255, 0.48)'
          : 'rgba(204, 248, 255, 0.34)';
    ctx.fillRect(x, y, len, 2.5);
    if (x + len > w) {
      ctx.fillRect(0, y, x + len - w, 2.5);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = Math.min(8, maxAnisotropy);
  tex.needsUpdate = true;
  return tex;
}

/**
 * Build a 4-vertex-per-row raised sloped stone embankment geometry (left or right side)
 * dropping from road height down to submerged stone toe below the Wadden Sea waterline.
 */
function buildEmbankmentProfileGeometry(side: -1 | 1): THREE.BufferGeometry {
  const vertsPerRow = 4;
  const vertexCount = (STRIP_SEGMENTS + 1) * vertsPerRow;
  const positions = new Float32Array(vertexCount * 3);
  const normals = new Float32Array(vertexCount * 3);
  const uvs = new Float32Array(vertexCount * 2);
  const indices: number[] = [];

  for (let i = 0; i <= STRIP_SEGMENTS; i++) {
    const linearT = STRIP_LINEAR_T[i];
    const baseV = i * vertsPerRow;

    // Shoulder top faces +Y, embankment armor slopes outward & upward
    normals[(baseV + 0) * 3 + 0] = 0;
    normals[(baseV + 0) * 3 + 1] = 1;
    normals[(baseV + 0) * 3 + 2] = 0;

    normals[(baseV + 1) * 3 + 0] = side * 0.22;
    normals[(baseV + 1) * 3 + 1] = 0.975;
    normals[(baseV + 1) * 3 + 2] = 0;

    normals[(baseV + 2) * 3 + 0] = side * 0.56;
    normals[(baseV + 2) * 3 + 1] = 0.83;
    normals[(baseV + 2) * 3 + 2] = 0;

    normals[(baseV + 3) * 3 + 0] = side * 0.52;
    normals[(baseV + 3) * 3 + 1] = 0.85;
    normals[(baseV + 3) * 3 + 2] = 0;

    uvs[(baseV + 0) * 2 + 0] = 0.0;
    uvs[(baseV + 0) * 2 + 1] = linearT;
    uvs[(baseV + 1) * 2 + 0] = 0.24;
    uvs[(baseV + 1) * 2 + 1] = linearT;
    uvs[(baseV + 2) * 2 + 0] = 0.64;
    uvs[(baseV + 2) * 2 + 1] = linearT;
    uvs[(baseV + 3) * 2 + 0] = 1.0;
    uvs[(baseV + 3) * 2 + 1] = linearT;

    if (i < STRIP_SEGMENTS) {
      const nBase = (i + 1) * vertsPerRow;
      for (let q = 0; q < 3; q++) {
        if (side === 1) {
          indices.push(
            baseV + q,
            baseV + q + 1,
            nBase + q,
            baseV + q + 1,
            nBase + q + 1,
            nBase + q
          );
        } else {
          indices.push(
            baseV + q + 1,
            baseV + q,
            nBase + q,
            baseV + q + 1,
            nBase + q,
            nBase + q + 1
          );
        }
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

function updateEmbankmentFromCenterCache(geo: THREE.BufferGeometry, side: -1 | 1): void {
  const posAttr = geo.attributes.position as THREE.BufferAttribute;
  const arr = posAttr.array as Float32Array;
  const innerX = side * (ROAD_HALF_WIDTH + 0.06);
  const crestX = side * (ROAD_HALF_WIDTH + 1.42);
  const midSlopeX = side * (ROAD_HALF_WIDTH + 4.0);
  const toeX = side * CAUSEWAY_EMBANKMENT_TOE_X;

  for (let i = 0; i <= STRIP_SEGMENTS; i++) {
    const cx = _cityCenterX[i];
    const cy = _cityCenterY[i];
    const bank = _cityCenterBank[i];
    const cb = Math.cos(bank);
    const sb = Math.sin(bank);
    const z = STRIP_Z[i];
    const idx = i * 12;

    const bankLift = ROAD_HALF_WIDTH * Math.abs(sb);
    const innerY = cy + innerX * sb + bankLift - 0.02;
    const crestY = cy + crestX * sb + bankLift - 0.1;
    const midY = Math.min(crestY - 0.68, cy - CAUSEWAY_EMBANKMENT_DROP_M * 0.54);

    // 0: Road shoulder edge welded flush to banked asphalt edge
    arr[idx + 0] = cx + innerX * cb;
    arr[idx + 1] = innerY;
    arr[idx + 2] = z;

    // 1: Ballast/rail shoulder crest banked cleanly with road shoulder
    arr[idx + 3] = cx + crestX * cb;
    arr[idx + 4] = crestY;
    arr[idx + 5] = z;

    // 2: Mid stone armor slope descending into sea
    arr[idx + 6] = cx + midSlopeX;
    arr[idx + 7] = midY;
    arr[idx + 8] = z;

    // 3: Submerged stone embankment toe below tidal sea level
    arr[idx + 9] = cx + toeX;
    arr[idx + 10] = cy - CAUSEWAY_EMBANKMENT_DROP_M - 0.35;
    arr[idx + 11] = z;
  }

  posAttr.needsUpdate = true;
}

/**
 * Island Causeway Scenery — inspired by the Lüttmoorsiel–Nordstrandischmoor Halligbahn:
 * - Raised sloped basalt stone embankment with parallel narrow-gauge rail glint on both shoulders
 * - Endless 720m-wide shimmering Wadden Sea tidal water flanking both sides
 * - Iconic wooden tidal breakwater groynes (Lahnungen) jutting perpendicular into the sea
 * - Coastal shoulder reflector bollards + distant Hallig island Warft mound & pulsing beacon
 */
function CausewayEmbankmentScenery({
  runtimeRef,
  neonEmissionScale,
}: {
  runtimeRef: React.MutableRefObject<WorldRuntimeState>;
  neonEmissionScale: number;
}) {
  const gl = useThree((s) => s.gl);
  const waterHalfWidth = 360;
  const waterRepeatX = 76;
  const waterRepeatY = 38;
  const embankmentRepeatY = 44;

  // 8 perpendicular wooden breakwater groynes (4 per side) x 12 timber pilings = 96 posts in 1 draw call
  const groyneArmCount = 8;
  const pilingsPerArm = 12;
  const totalPilings = groyneArmCount * pilingsPerArm;
  const groyneSpacingM = 34;

  // Coastal reflector bollards lining the embankment crests every 22m
  const bollardCount = 24;
  const bollardStepM = 22;

  const pilingRef = useRef<THREE.InstancedMesh>(null);
  const groyneBeamRef = useRef<THREE.InstancedMesh>(null);
  const bollardPostRef = useRef<THREE.InstancedMesh>(null);
  const bollardCapRef = useRef<THREE.InstancedMesh>(null);
  const halligGroupRef = useRef<THREE.Group>(null);
  const beaconMatRef = useRef<THREE.MeshBasicMaterial>(null);
  const halligLiftRef = useRef(0);

  // Multi-column subdivided tidal water mesh so GPU wave shader forms real rolling 3D crests
  const waterGeo = useMemo(() => {
    const cols = 18;
    const rows = STRIP_SEGMENTS;
    const vertsPerRow = cols + 1;
    const vertCount = (rows + 1) * vertsPerRow;
    const positions = new Float32Array(vertCount * 3);
    const uvs = new Float32Array(vertCount * 2);
    const indices: number[] = [];

    for (let r = 0; r <= rows; r++) {
      const z = STRIP_Z[r];
      const linearT = STRIP_LINEAR_T[r];
      for (let c = 0; c <= cols; c++) {
        const u = c / cols;
        // Concentrate wave mesh columns closer to the causeway while still stretching ±360m
        const signed = (u - 0.5) * 2;
        const warpedX = Math.sign(signed) * Math.pow(Math.abs(signed), 1.65) * waterHalfWidth;
        const vIdx = r * vertsPerRow + c;
        positions[vIdx * 3 + 0] = warpedX;
        positions[vIdx * 3 + 1] = -CAUSEWAY_EMBANKMENT_DROP_M;
        positions[vIdx * 3 + 2] = z;
        uvs[vIdx * 2 + 0] = u;
        uvs[vIdx * 2 + 1] = linearT;

        if (r < rows && c < cols) {
          const a = vIdx;
          const b = a + 1;
          const d = a + vertsPerRow;
          const e = d + 1;
          indices.push(a, b, d, b, e, d);
        }
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    return geo;
  }, [waterHalfWidth]);
  const waterTex = useMemo(
    () => createWaddenWaterTexture(waterRepeatX, waterRepeatY, gl.capabilities.getMaxAnisotropy()),
    [gl, waterRepeatX, waterRepeatY]
  );
  const waterMaterial = useMemo(() => {
    return new THREE.ShaderMaterial({
      fog: true,
      polygonOffset: true,
      polygonOffsetFactor: 3,
      polygonOffsetUnits: 3,
      uniforms: THREE.UniformsUtils.merge([
        THREE.UniformsLib.fog,
        {
          uWaterMap: { value: waterTex },
          uTime: { value: 0 },
          uScrollY: { value: 0 },
          uRepeatX: { value: waterRepeatX },
          uRepeatY: { value: waterRepeatY },
          uWaveAmp: { value: 0.18 },
          uWindStrength: { value: 0.2 },
          uWindDirX: { value: 0.5 },
          uLightningFlash: { value: 0 },
          uStormDarkness: { value: 0 },
        },
      ]),
      vertexShader: `
        uniform float uTime;
        uniform float uWaveAmp;
        uniform float uWindStrength;
        uniform float uWindDirX;

        varying vec2 vUv;
        varying float vWaveCrest;
        varying float vLocalX;
        varying vec3 vWorldPos;
        #include <fog_pars_vertex>

        void main() {
          vec3 pos = position;
          float speed = 1.6 + uWindStrength * 2.4;
          float dirX = uWindDirX >= 0.0 ? 1.0 : -1.0;

          // Recover exact signed lateral distance from causeway centerline
          float signedU = (uv.x - 0.5) * 2.0;
          float localX = sign(signedU) * pow(abs(signedU), 1.65) * 360.0;

          // Multi-directional Gerstner-inspired ocean swells crashing along the causeway
          float w1 = sin(pos.x * 0.14 * dirX + pos.z * 0.075 - uTime * speed);
          float w2 = sin(pos.x * 0.28 * dirX - pos.z * 0.14 - uTime * (speed * 1.35));
          float w3 = cos(pos.x * 0.07 + pos.z * 0.21 + uTime * (speed * 0.85));

          // Dampen wave lift right under the stone embankment toe so waves lap cleanly without clipping road
          float edgeClear = smoothstep(5.5, 16.0, abs(localX));
          float swell = (w1 * 0.55 + w2 * 0.30 + w3 * 0.15);
          float lift = swell * (0.22 + uWaveAmp * 1.45) * edgeClear;
          pos.y += lift;

          vUv = uv;
          vLocalX = localX;
          vWaveCrest = clamp(swell * 0.5 + 0.5, 0.0, 1.0) * (0.35 + uWaveAmp * 0.65) * edgeClear;

          vec4 worldPos = modelMatrix * vec4(pos, 1.0);
          vWorldPos = worldPos.xyz;
          vec4 mvPosition = viewMatrix * worldPos;
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }
      `,
      fragmentShader: `
        uniform sampler2D uWaterMap;
        uniform float uTime;
        uniform float uScrollY;
        uniform float uRepeatX;
        uniform float uRepeatY;
        uniform float uWaveAmp;
        uniform float uWindStrength;
        uniform float uWindDirX;
        uniform float uLightningFlash;
        uniform float uStormDarkness;

        varying vec2 vUv;
        varying float vWaveCrest;
        varying float vLocalX;
        varying vec3 vWorldPos;
        #include <fog_pars_fragment>

        void main() {
          float lateralDrift = uTime * uWindDirX * (0.045 + uWindStrength * 0.22);
          float worldScrollZ = vWorldPos.z + uScrollY * 7.2;

          // Analytical multi-layered ocean ripple normals for crisp animated water sheen
          float p1 = vWorldPos.x * 0.42 + worldScrollZ * 0.26 - uTime * (1.9 + uWindStrength * 1.4);
          float p2 = vWorldPos.x * 0.78 - worldScrollZ * 0.54 + uTime * (2.5 + uWindStrength * 1.6);
          float p3 = vWorldPos.x * 0.18 + worldScrollZ * 0.85 - uTime * 1.35;
          float dHx = cos(p1) * 0.16 + cos(p2) * 0.11 + cos(p3) * 0.08;
          float dHz = cos(p1) * 0.11 - cos(p2) * 0.14 + cos(p3) * 0.18;
          float waveChop = 0.85 + uWaveAmp * 0.95;
          vec3 N = normalize(vec3(-dHx * waveChop, 1.0, -dHz * waveChop));

          vec2 uv1 = vec2(vUv.x * uRepeatX + lateralDrift, vUv.y * uRepeatY + uScrollY);
          vec2 uv2 = vec2(vUv.x * uRepeatX * 0.65 - lateralDrift * 0.6, vUv.y * uRepeatY * 0.85 + uScrollY * 1.15);
          vec3 texA = texture2D(uWaterMap, uv1).rgb;
          vec3 texB = texture2D(uWaterMap, uv2).rgb;

          // Vivid blue-teal ocean depth gradient (deep cobalt troughs -> translucent turquoise swells)
          float rippleBand = clamp(sin(p1) * 0.35 + sin(p2) * 0.25 + 0.5, 0.0, 1.0);
          vec3 troughCol = vec3(0.03, 0.18, 0.36);
          vec3 swellCol = vec3(0.08, 0.44, 0.64);
          vec3 seaCol = mix(troughCol, swellCol, clamp(vWaveCrest * 0.65 + rippleBand * 0.45, 0.0, 1.0));
          vec3 baseCol = mix(seaCol, (texA * 0.62 + texB * 0.38) * 1.32, 0.52);

          // View vector & Schlick Fresnel reflection of twilight sky + warm sunset horizon
          vec3 V = normalize(cameraPosition - vWorldPos);
          float ndotv = clamp(dot(N, V), 0.0, 1.0);
          float fresnel = 0.06 + 0.94 * pow(1.0 - ndotv, 3.4);
          vec3 skyReflect = mix(vec3(0.32, 0.66, 0.88), vec3(0.76, 0.42, 0.52), smoothstep(0.0, 0.85, fresnel));
          skyReflect = mix(skyReflect, vec3(0.16, 0.26, 0.40), uStormDarkness * 0.72);
          skyReflect += vec3(0.65, 0.84, 1.0) * uLightningFlash * 1.2;

          // Sparkling sunset sun-glitter & cool sky specular glints across the ocean ripples
          vec3 sunDir = normalize(vec3(0.0, 0.22, -1.0));
          vec3 H = normalize(sunDir + V);
          float sunSpecBroad = pow(max(dot(N, H), 0.0), 18.0) * (1.0 - uStormDarkness * 0.75);
          float sunSpecSparkle = pow(max(dot(N, H), 0.0), 96.0) * (1.0 - uStormDarkness * 0.8);
          vec3 sunGlint = vec3(1.0, 0.66, 0.42) * sunSpecBroad * 0.55 + vec3(1.0, 0.90, 0.72) * sunSpecSparkle * 1.15;

          // Secondary side-water cyan moon/sky shimmer so left & right sea always reads as rippling liquid
          vec3 skyLightDir = normalize(vec3(sign(vLocalX) * 0.35, 0.45, -0.82));
          vec3 H2 = normalize(skyLightDir + V);
          float aquaGlint = pow(max(dot(N, H2), 0.0), 28.0);
          vec3 sideShimmer = vec3(0.38, 0.88, 1.0) * aquaGlint * 0.42;

          // Lapping white-cyan shoreline surf foam right along BOTH sides of the stone causeway toe
          float shoreDist = abs(vLocalX) - 9.8;
          float shoreWave = sin(worldScrollZ * 0.32 - uTime * 2.4 + abs(vLocalX) * 0.45) * 0.5 + 0.5;
          float shoreSurf = exp(-max(0.0, shoreDist) * 0.48) * smoothstep(-1.2, 0.6, shoreDist);
          float shoreFoam = shoreSurf * (0.48 + 0.52 * shoreWave);
          float secondaryRibbon = exp(-pow(shoreDist - 3.6 - shoreWave * 1.6, 2.0) * 0.85) * 0.45;

          // Open-ocean animated wind-driven whitecap crests
          float foamNoise = sin(vWorldPos.x * 0.55 + uTime * 3.1) * cos(worldScrollZ * 0.38 - uTime * 2.4);
          float whitecap = smoothstep(0.50, 0.88, vWaveCrest + foamNoise * 0.22 * (0.35 + uWaveAmp));
          vec3 foamCol = mix(vec3(0.68, 0.94, 1.0), vec3(0.95, 0.98, 1.0), 0.5 + uWaveAmp * 0.5);

          vec3 col = mix(baseCol, skyReflect, fresnel * 0.56) * (1.0 - uStormDarkness * 0.28)
            + sunGlint
            + sideShimmer
            + foamCol * clamp(shoreFoam * 0.72 + secondaryRibbon + whitecap * (0.32 + uWaveAmp * 0.58), 0.0, 0.92);

          gl_FragColor = vec4(col, 1.0);
          #include <fog_fragment>
        }
      `,
    });
  }, [waterTex, waterRepeatX, waterRepeatY]);
  const embTextures = useMemo(
    () => createEmbankmentTexture(embankmentRepeatY, gl.capabilities.getMaxAnisotropy()),
    [gl, embankmentRepeatY]
  );
  const embGeos = useMemo(
    () => ({
      left: buildEmbankmentProfileGeometry(-1),
      right: buildEmbankmentProfileGeometry(1),
    }),
    []
  );

  const groyneArms = useMemo(() => {
    return Array.from({ length: groyneArmCount }, (_, a) => ({
      side: (a % 2 === 0 ? -1 : 1) as -1 | 1,
      slotZ: 18 + a * groyneSpacingM,
      lengthM: 22 + (a % 3) * 6,
    }));
  }, [groyneArmCount, groyneSpacingM]);

  const bollardSeeds = useMemo(() => {
    return Array.from({ length: bollardCount }, (_, i) => ({
      side: (i % 2 === 0 ? -1 : 1) as -1 | 1,
      slotZ: Math.floor(i / 2) * bollardStepM + (i % 2 === 0 ? 0 : bollardStepM * 0.5),
      isCyan: i % 2 === 0,
    }));
  }, [bollardCount, bollardStepM]);

  useEffect(
    () => () => {
      waterGeo.dispose();
      waterTex.dispose();
      waterMaterial.dispose();
      embTextures.map.dispose();
      embTextures.emissiveMap.dispose();
      embGeos.left.dispose();
      embGeos.right.dispose();
    },
    [waterGeo, waterTex, waterMaterial, embTextures, embGeos]
  );

  useEffect(() => {
    if (bollardCapRef.current) {
      for (let i = 0; i < bollardCount; i++) {
        _color.set(bollardSeeds[i].isCyan ? '#3cf0ff' : '#ff9852');
        bollardCapRef.current.setColorAt(i, _color);
      }
      if (bollardCapRef.current.instanceColor) {
        bollardCapRef.current.instanceColor.needsUpdate = true;
      }
    }
  }, [bollardCount, bollardSeeds]);

  useFrame((state, delta) => {
    const t = state.clock.elapsedTime;
    const rt = runtimeRef.current;
    const dist = rt.distance;
    const w = rt.weather.current;

    // Scroll embankment stone & animated tidal waves forward toward rider at exact 1:1 speed
    const embOff = computeForwardScrollOffset(dist, embankmentRepeatY, ROAD_Z_SPAN);
    embTextures.map.offset.y = embOff;
    embTextures.emissiveMap.offset.y = embOff;

    waterMaterial.uniforms.uTime.value = t;
    waterMaterial.uniforms.uScrollY.value = computeForwardScrollOffset(
      dist,
      waterRepeatY,
      ROAD_Z_SPAN
    );
    waterMaterial.uniforms.uWaveAmp.value = w.waveAmplitude;
    waterMaterial.uniforms.uWindStrength.value = w.windStrength;
    waterMaterial.uniforms.uWindDirX.value = w.windDirX;
    waterMaterial.uniforms.uLightningFlash.value = w.lightningFlash;
    waterMaterial.uniforms.uStormDarkness.value = w.stormDarkness;

    // Sample road centerline ONCE for both left & right sloped embankments + subdivided water ribbon
    const waterPos = waterGeo.attributes.position as THREE.BufferAttribute;
    const waterArr = waterPos.array as Float32Array;
    const cols = 18;
    const vertsPerRow = cols + 1;
    for (let i = 0; i <= STRIP_SEGMENTS; i++) {
      const z = STRIP_Z[i];
      sampleRoadAtZ(
        dist,
        z,
        _sample,
        rt.elevationProfile,
        rt.workoutElapsedSec,
        rt.freeRideTerrain
      );
      _cityCenterX[i] = _sample.x;
      _cityCenterY[i] = _sample.y;
      _cityCenterBank[i] = sampleRoadBankAtZ(dist, z, rt);

      const yWater = _sample.y - CAUSEWAY_EMBANKMENT_DROP_M;
      const rowBase = i * vertsPerRow;
      for (let c = 0; c <= cols; c++) {
        const u = c / cols;
        const signed = (u - 0.5) * 2;
        const warpedX = Math.sign(signed) * Math.pow(Math.abs(signed), 1.65) * waterHalfWidth;
        const vIdx = (rowBase + c) * 3;
        waterArr[vIdx + 0] = _sample.x + warpedX;
        waterArr[vIdx + 1] = yWater;
        waterArr[vIdx + 2] = z;
      }
    }
    waterPos.needsUpdate = true;
    updateEmbankmentFromCenterCache(embGeos.left, -1);
    updateEmbankmentFromCenterCache(embGeos.right, 1);

    const planes = rt.frustumPlanes;
    const useFrustum = rt.frustumReady;
    const nearWrapZ = 9;
    const sceneryStride = rt.sceneryScale < 0.75 ? 2 : 1;

    // Frustum-cull & compact wooden tidal breakwater pilings (Lahnungen) + horizontal rails
    if (pilingRef.current && groyneBeamRef.current) {
      const groyneSpan = groyneArmCount * groyneSpacingM;
      let visPilings = 0;
      let visBeams = 0;

      for (let a = 0; a < groyneArmCount; a += sceneryStride) {
        const arm = groyneArms[a];
        const raw = (arm.slotZ - dist) % groyneSpan;
        const wrapped = raw < 0 ? raw + groyneSpan : raw;
        const z = nearWrapZ - wrapped;
        if (z - 2.0 > rt.cameraZ) {
          rt.culledInstances += pilingsPerArm + 1;
          continue;
        }

        sampleRoadAtZ(
          dist,
          z,
          _sample,
          rt.elevationProfile,
          rt.workoutElapsedSec,
          rt.freeRideTerrain
        );

        const waterY = _sample.y - CAUSEWAY_EMBANKMENT_DROP_M;
        const startX = _sample.x + arm.side * (CAUSEWAY_EMBANKMENT_TOE_X + 1.2);
        const midX = startX + arm.side * (arm.lengthM * 0.5);

        // Coarse arm frustum rejection skips all 12 pilings + beam at once when off-screen!
        if (
          useFrustum &&
          !isAabbInFrustum(planes, midX, waterY + 0.7, z, arm.lengthM * 0.55, 2.0, 2.2)
        ) {
          rt.culledInstances += pilingsPerArm + 1;
          continue;
        }

        // Horizontal weathered timber breakwater beam connecting the pilings above the tide
        _dummy.position.set(midX, waterY + 0.65, z);
        _dummy.rotation.set(0, 0, 0);
        _dummy.scale.set(arm.lengthM, 0.2, 0.24);
        _dummy.updateMatrix();
        groyneBeamRef.current.setMatrixAt(visBeams, _dummy.matrix);
        visBeams += 1;

        for (let p = 0; p < pilingsPerArm; p += sceneryStride) {
          const frac = p / (pilingsPerArm - 1);
          const px = startX + arm.side * (frac * arm.lengthM);
          const pz = z + (p % 2 === 0 ? -0.32 : 0.32);
          const postH = 1.6 + ((p * 0.17 + a * 0.23) % 0.45);
          _dummy.position.set(px, waterY + postH * 0.5 - 0.35, pz);
          _dummy.rotation.set(0, 0, ((p % 3) - 1) * 0.04);
          _dummy.scale.set(0.14, postH, 0.14);
          _dummy.updateMatrix();
          pilingRef.current.setMatrixAt(visPilings, _dummy.matrix);
          visPilings += 1;
        }
      }

      rt.drawnInstances += visPilings + visBeams;
      pilingRef.current.count = visPilings;
      groyneBeamRef.current.count = visBeams;
      pilingRef.current.instanceMatrix.needsUpdate = true;
      groyneBeamRef.current.instanceMatrix.needsUpdate = true;
    }

    // Frustum-cull & compact embankment shoulder reflector bollards
    if (bollardPostRef.current && bollardCapRef.current) {
      const bollardSpan = (bollardCount / 2) * bollardStepM;
      let visBollards = 0;

      for (let i = 0; i < bollardCount; i += sceneryStride) {
        const b = bollardSeeds[i];
        const raw = (b.slotZ - dist) % bollardSpan;
        const wrapped = raw < 0 ? raw + bollardSpan : raw;
        const z = nearWrapZ - wrapped;
        if (z - 0.8 > rt.cameraZ) {
          rt.culledInstances += 1;
          continue;
        }

        sampleRoadAtZ(
          dist,
          z,
          _sample,
          rt.elevationProfile,
          rt.workoutElapsedSec,
          rt.freeRideTerrain
        );

        const bBank = sampleRoadBankAtZ(dist, z, rt);
        const shoulderLat = b.side * (ROAD_HALF_WIDTH + 1.2);
        const bx = _sample.x + shoulderLat * Math.cos(bBank);
        const by = _sample.y + shoulderLat * Math.sin(bBank) + computeRoadBankLift(bBank) - 0.08;
        if (useFrustum && !isSphereInFrustum(planes, bx, by + 0.55, z, 1.1)) {
          rt.culledInstances += 1;
          continue;
        }

        _dummy.position.set(bx, by + 0.46, z);
        _dummy.rotation.set(Math.atan(_sample.slopeY) * 0.6, 0, bBank * 0.65);
        _dummy.scale.set(0.11, 0.92, 0.11);
        _dummy.updateMatrix();
        bollardPostRef.current.setMatrixAt(visBollards, _dummy.matrix);

        _dummy.position.set(bx, by + 0.82, z);
        _dummy.scale.set(0.135, 0.14, 0.135);
        _dummy.updateMatrix();
        bollardCapRef.current.setMatrixAt(visBollards, _dummy.matrix);
        bollardCapRef.current.setColorAt(
          visBollards,
          b.isCyan ? _colCyanBollard : _colAmberBollard
        );
        visBollards += 1;
      }

      rt.drawnInstances += visBollards;
      bollardPostRef.current.count = visBollards;
      bollardCapRef.current.count = visBollards;
      bollardPostRef.current.instanceMatrix.needsUpdate = true;
      bollardCapRef.current.instanceMatrix.needsUpdate = true;
      if (bollardCapRef.current.instanceColor) {
        bollardCapRef.current.instanceColor.needsUpdate = true;
      }
    }

    // Anchor the distant Hallig island Warft cleanly into the Wadden Sea at z = -252 (zero floating gap)
    if (halligGroupRef.current) {
      sampleRoadAtZ(
        dist,
        -252,
        _sample,
        rt.elevationProfile,
        rt.workoutElapsedSec,
        rt.freeRideTerrain
      );
      const targetY = _sample.y - CAUSEWAY_EMBANKMENT_DROP_M;
      halligLiftRef.current += (targetY - halligLiftRef.current) * Math.min(1, delta * 6);
      halligGroupRef.current.position.y = halligLiftRef.current;
      halligGroupRef.current.position.x = _sample.x + 64;
    }
    if (beaconMatRef.current) {
      const pulse = 0.65 + 0.35 * Math.sin(t * 2.4);
      beaconMatRef.current.opacity = pulse;
    }
  });

  return (
    <group>
      {/* Endless 720m-wide animated Wadden Sea ocean with wind-driven rolling waves & whitecaps */}
      <mesh geometry={waterGeo} material={waterMaterial} frustumCulled={false} />

      {/* Left & Right Raised Sloped Basalt Stone Embankment Walls (2 draw calls total) */}
      <mesh geometry={embGeos.left} frustumCulled={false}>
        <meshStandardMaterial
          map={embTextures.map}
          emissiveMap={embTextures.emissiveMap}
          emissive="#32c8ff"
          emissiveIntensity={0.55 * neonEmissionScale}
          roughness={0.78}
          metalness={0.26}
          polygonOffset
          polygonOffsetFactor={1}
          polygonOffsetUnits={1}
        />
      </mesh>
      <mesh geometry={embGeos.right} frustumCulled={false}>
        <meshStandardMaterial
          map={embTextures.map}
          emissiveMap={embTextures.emissiveMap}
          emissive="#32c8ff"
          emissiveIntensity={0.55 * neonEmissionScale}
          roughness={0.78}
          metalness={0.26}
          polygonOffset
          polygonOffsetFactor={1}
          polygonOffsetUnits={1}
        />
      </mesh>

      {/* Iconic Wooden Tidal Breakwater Pilings & Cross-Beams (Lahnungen, 2 frustum-culled draw calls) */}
      <instancedMesh
        ref={pilingRef}
        args={[undefined, undefined, totalPilings]}
        frustumCulled={false}
      >
        <cylinderGeometry args={[0.85, 1, 1, 6]} />
        <meshStandardMaterial color="#362834" roughness={0.92} metalness={0.08} />
      </instancedMesh>
      <instancedMesh
        ref={groyneBeamRef}
        args={[undefined, undefined, groyneArmCount]}
        frustumCulled={false}
      >
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial color="#402f3b" roughness={0.9} metalness={0.08} />
      </instancedMesh>

      {/* Coastal Shoulder Reflector Bollards along both embankment crests */}
      <instancedMesh
        ref={bollardPostRef}
        args={[undefined, undefined, bollardCount]}
        frustumCulled={false}
      >
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial color="#1f273c" roughness={0.6} metalness={0.4} />
      </instancedMesh>
      <instancedMesh
        ref={bollardCapRef}
        args={[undefined, undefined, bollardCount]}
        frustumCulled={false}
      >
        <boxGeometry args={[1, 1, 1]} />
        <meshBasicMaterial color="#ffffff" toneMapped={false} />
      </instancedMesh>

      {/* Distant Hallig Island Mound (Warft) Silhouette + Pulsing Coastal Navigation Beacon */}
      <group ref={halligGroupRef} position={[64, -CAUSEWAY_EMBANKMENT_DROP_M, -252]}>
        {/* Deeply grounded Hallig earth dike mound (top at +2.2m, submerged skirt down to -13.8m) */}
        <mesh position={[0, -5.8, 0]} scale={[38, 16.0, 14]}>
          <cylinderGeometry args={[0.72, 1.0, 1, 8]} />
          <meshBasicMaterial color="#151b32" />
        </mesh>
        {/* Silhouetted Hallig farmhouse on the Warft */}
        <mesh position={[-4, 5.6, 0]}>
          <boxGeometry args={[9.5, 3.2, 4.8]} />
          <meshBasicMaterial color="#1b223d" />
        </mesh>
        <mesh position={[-4, 8.6, 0]} rotation={[0, Math.PI / 4, 0]}>
          <coneGeometry args={[7.4, 3.4, 4]} />
          <meshBasicMaterial color="#1f2846" />
        </mesh>
        {/* Warm lit farmhouse window dots */}
        <mesh position={[-6.2, 5.6, 2.5]}>
          <planeGeometry args={[1.4, 1.1]} />
          <meshBasicMaterial color="#ffb86c" toneMapped={false} fog={false} />
        </mesh>
        <mesh position={[-1.8, 5.6, 2.5]}>
          <planeGeometry args={[1.4, 1.1]} />
          <meshBasicMaterial color="#ffb86c" toneMapped={false} fog={false} />
        </mesh>
        {/* Coastal navigation beacon mast + pulsing amber lantern */}
        <mesh position={[14, 9.5, 0]}>
          <cylinderGeometry args={[0.32, 0.55, 11, 6]} />
          <meshBasicMaterial color="#1e2944" />
        </mesh>
        <mesh position={[14, 15.6, 0]}>
          <sphereGeometry args={[1.15, 8, 8]} />
          <meshBasicMaterial
            ref={beaconMatRef}
            color="#ffaa55"
            transparent
            opacity={0.95}
            toneMapped={false}
            fog={false}
          />
        </mesh>
      </group>
    </group>
  );
}

export function SceneryThemes({
  runtimeRef,
  sceneryTheme,
  quality,
  neonEmissionScale,
}: SceneryThemesProps) {
  return (
    <group>
      {/* Branch A Countryside paints its own locked backdrop; no synthwave sky */}
      {sceneryTheme !== 'branch-a-countryside' && (
        <UnifiedSynthwaveSky theme={sceneryTheme} runtimeRef={runtimeRef} />
      )}
      {sceneryTheme === 'branch-a-countryside' && (
        <BranchACountrysideScenery runtimeRef={runtimeRef} quality={quality} />
      )}
      {sceneryTheme === 'neon-city' && (
        <NeonCityScenery
          runtimeRef={runtimeRef}
          variant="classic"
          neonEmissionScale={neonEmissionScale}
        />
      )}
      {sceneryTheme === 'neon-city-night' && (
        <NeonCityScenery
          runtimeRef={runtimeRef}
          variant="night-skyline"
          neonEmissionScale={neonEmissionScale}
        />
      )}
      {sceneryTheme === 'neon-city-morning' && (
        <NeonCityScenery
          runtimeRef={runtimeRef}
          variant="morning-city"
          neonEmissionScale={neonEmissionScale}
        />
      )}
      {sceneryTheme === 'palm-grove' && (
        <PalmGroveScenery runtimeRef={runtimeRef} neonEmissionScale={neonEmissionScale} />
      )}
      {sceneryTheme === 'cloud-horizon' && (
        <CloudHorizonScenery
          runtimeRef={runtimeRef}
          quality={quality}
          neonEmissionScale={neonEmissionScale}
        />
      )}
      {sceneryTheme === 'causeway-embankment' && (
        <CausewayEmbankmentScenery
          runtimeRef={runtimeRef}
          neonEmissionScale={neonEmissionScale}
        />
      )}
    </group>
  );
}
