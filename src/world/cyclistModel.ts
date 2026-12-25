import type * as ThreeNS from 'three';

export interface CyclistModelHandle {
  object: ThreeNS.Group;
  /** dt seconds, cadence rpm, turn -1 (left) to 1 (right), speed m/s */
  update: (dt: number, cadence: number, turn: number, speed: number) => void;
  /** Direct angle sync for 1:1 Bluetooth cadence & wheel rotation matching */
  setPose: (cadenceRad: number, wheelRad: number, turn: number, pedalRock?: number) => void;
  /** Update jersey and kit accent color live without rebuilding geometry */
  setJerseyColor: (hex: string) => void;
  /** Dispose all generated geometries and materials */
  dispose: () => void;
}

interface LegRig {
  s: number;
  short: ThreeNS.Mesh;
  thigh: ThreeNS.Mesh;
  knee: ThreeNS.Mesh;
  calf: ThreeNS.Mesh;
  sock: ThreeNS.Mesh;
  band: ThreeNS.Mesh;
  shoe: ThreeNS.Mesh;
  sole: ThreeNS.Mesh;
  tab: ThreeNS.Mesh;
  pedal: ThreeNS.Mesh;
  crank: ThreeNS.Mesh;
}

/**
 * Procedural low-poly + smooth-lofted road cyclist and bicycle model
 * (forward = -Z, rear facing camera = +Z, tire bottoms at y = 0).
 */
export function createCyclist(THREE: typeof ThreeNS): CyclistModelHandle {
  const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  const up = V(0, 1, 0);
  const mats: Record<string, ThreeNS.MeshStandardMaterial> = {};
  const mat = (c: number) =>
    mats[String(c)] ||
    (mats[String(c)] = new THREE.MeshStandardMaterial({
      color: c,
      roughness: 0.9,
      metalness: 0,
      envMapIntensity: 0.25,
      flatShading: true,
    }));

  const ORANGE = 0xf4500f;
  const NAVY = 0x2b3350;
  const SKIN = 0xe8955f;
  // Slightly toned-down crisp white prevents unwanted bloom halos on helmet, frame, socks & shoes
  const WHITE = 0xcfd2ce;
  const BLACK = 0x17181c;
  const FRAME = 0xcfd2ce;

  const jerseyMat = new THREE.MeshStandardMaterial({
    color: ORANGE,
    roughness: 0.86,
    metalness: 0,
    envMapIntensity: 0.3,
    side: THREE.DoubleSide,
  });
  const jerseyMeshes: ThreeNS.Object3D[] = [];

  const root = new THREE.Group();
  const lean = new THREE.Group();
  const front = new THREE.Group();
  root.add(lean);

  const add = (
    g: ThreeNS.BufferGeometry,
    c: number,
    p?: ThreeNS.Vector3 | null,
    parent: ThreeNS.Object3D = lean
  ) => {
    const m = new THREE.Mesh(g, mat(c));
    if (p) m.position.copy(p);
    parent.add(m);
    return m;
  };

  // tapered tube: radius r0 at a, r1 at b
  const dir = new THREE.Vector3();
  const place = (m: ThreeNS.Object3D, a: ThreeNS.Vector3, b: ThreeNS.Vector3) => {
    dir.subVectors(b, a);
    const l = dir.length();
    m.position.addVectors(a, b).multiplyScalar(0.5);
    if (l > 1e-6) {
      m.quaternion.setFromUnitVectors(up, dir.divideScalar(l));
    }
    m.scale.y = l;
  };

  const tube = (
    a: ThreeNS.Vector3,
    b: ThreeNS.Vector3,
    r0: number,
    r1: number,
    c: number,
    parent?: ThreeNS.Object3D,
    seg = 6
  ) => {
    const m = add(new THREE.CylinderGeometry(r1, r0, 1, seg), c, null, parent);
    place(m, a, b);
    return m;
  };

  const ball = (
    p: ThreeNS.Vector3,
    r: number,
    c: number,
    sx = 1,
    sy = 1,
    sz = 1,
    parent?: ThreeNS.Object3D
  ) => {
    const m = add(new THREE.IcosahedronGeometry(r, 1), c, p, parent);
    m.scale.set(sx, sy, sz);
    return m;
  };

  const box = (
    w: number,
    h: number,
    d: number,
    c: number,
    p: ThreeNS.Vector3,
    parent?: ThreeNS.Object3D
  ) => add(new THREE.BoxGeometry(w, h, d), c, p, parent);

  const smooth = (c: number) =>
    mats['s' + c] ||
    (mats['s' + c] = new THREE.MeshStandardMaterial({
      color: c,
      roughness: 0.9,
      metalness: 0,
      envMapIntensity: 0.25,
    }));

  // shaped tube of unit length. rings: [t 0..1, width radius, depth radius, depth offset?]
  const loft = (
    rings: Array<[number, number, number, number?]>,
    n: number,
    c: number,
    shape: (a: number, t: number) => number = () => 1
  ) => {
    const pos: number[] = [];
    const idx: number[] = [];
    rings.forEach(([t, rx, rz, oz = 0]) => {
      for (let j = 0; j < n; j++) {
        const a = (j / n) * Math.PI * 2;
        const k = shape(a, t);
        pos.push(Math.sin(a) * rx * k, t - 0.5, Math.cos(a) * rz * k + oz);
      }
    });
    for (let i = 0; i < rings.length - 1; i++) {
      for (let j = 0; j < n; j++) {
        const a = i * n + j;
        const b = i * n + ((j + 1) % n);
        idx.push(a, b, a + n, b, b + n, a + n);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, smooth(c));
    lean.add(m);
    return m;
  };

  const bump = (x: number, w: number) => Math.exp((-x * x) / (w * w));

  // wheels
  const wheel = (parent: ThreeNS.Object3D, p: ThreeNS.Vector3) => {
    const w = new THREE.Group();
    w.position.copy(p);
    parent.add(w);
    const ring = (r: number, t: number, c: number) => {
      add(new THREE.TorusGeometry(r, t, 5, 24), c, null, w).rotation.y = Math.PI / 2;
    };
    ring(0.322, 0.018, BLACK);
    const rim = add(
      new THREE.LatheGeometry(
        [
          [0.246, 0],
          [0.27, -0.014],
          [0.312, -0.017],
          [0.312, 0.017],
          [0.27, 0.014],
          [0.246, 0],
        ].map((q) => new THREE.Vector2(q[0], q[1])),
        36
      ),
      BLACK,
      null,
      w
    );
    rim.material =
      mats.rim ||
      (mats.rim = new THREE.MeshStandardMaterial({
        color: 0x0b0c0f,
        roughness: 0.45,
        side: THREE.DoubleSide,
      }));
    rim.rotation.z = Math.PI / 2;
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4;
      tube(
        V(0, 0, 0),
        V(0, Math.sin(a) * 0.25, Math.cos(a) * 0.25),
        0.004,
        0.004,
        0x555a63,
        w,
        3
      );
    }
    tube(V(-0.05, 0, 0), V(0.05, 0, 0), 0.022, 0.022, BLACK, w);
    return w;
  };

  const rearW = wheel(lean, V(0, 0.34, 0.5));
  // cassette: six toothed cogs on the drive side
  [0.078, 0.069, 0.06, 0.051, 0.043, 0.035].forEach((r, i) => {
    const g = new THREE.CylinderGeometry(r, r, 0.004, 28);
    const pAttr = g.attributes.position;
    for (let j = 0; j < pAttr.count; j++) {
      const x = pAttr.getX(j);
      const z = pAttr.getZ(j);
      if (Math.hypot(x, z) > 0.001 && Math.round(Math.atan2(x, z) / (Math.PI / 14)) & 1) {
        pAttr.setX(j, x * 0.9);
        pAttr.setZ(j, z * 0.9);
      }
    }
    g.computeVertexNormals();
    add(g, i % 2 ? 0x777d86 : 0xb8bec6, V(0.028 + i * 0.0056, 0, 0), rearW).rotation.z =
      Math.PI / 2;
  });

  // steering pivot sits on the head tube
  const pivot = V(0, 0.78, -0.33);
  front.position.copy(pivot);
  lean.add(front);
  const F = (x: number, y: number, z: number) => V(x, y, z).sub(pivot);
  const frontW = wheel(front, F(0, 0.34, -0.5));

  for (const s of [-1, 1]) {
    tube(F(s * 0.045, 0.34, -0.5), F(s * 0.03, 0.68, -0.36), 0.014, 0.022, FRAME, front);
    tube(F(s * 0.02, 0.9, -0.41), F(s * 0.2, 0.9, -0.43), 0.017, 0.017, BLACK, front);
    tube(F(s * 0.2, 0.9, -0.43), F(s * 0.2, 0.89, -0.53), 0.018, 0.018, BLACK, front);
    tube(F(s * 0.2, 0.89, -0.53), F(s * 0.2, 0.78, -0.49), 0.018, 0.018, BLACK, front);
    box(0.035, 0.07, 0.05, BLACK, F(s * 0.2, 0.925, -0.52), front);
  }
  tube(F(0, 0.68, -0.36), F(0, 0.9, -0.41), 0.025, 0.025, FRAME, front);

  // frame
  const bb = V(0, 0.29, 0.08);
  const seat = V(0, 0.78, 0.21);
  const head = V(0, 0.8, -0.34);
  tube(bb, seat, 0.028, 0.024, FRAME);
  tube(bb, V(0, 0.7, -0.35), 0.038, 0.032, FRAME, lean, 12);
  tube(seat, head, 0.022, 0.024, FRAME);
  tube(seat, V(0, 0.93, 0.25), 0.018, 0.018, BLACK);
  for (const s of [-1, 1]) {
    tube(bb, V(s * 0.06, 0.34, 0.5), 0.018, 0.012, FRAME);
    tube(V(0, 0.72, 0.2), V(s * 0.06, 0.34, 0.5), 0.012, 0.01, FRAME);
  }
  const seatTab = box(0.012, 0.09, 0.012, ORANGE, V(0, 0.86, 0.253));
  seatTab.material = jerseyMat;
  jerseyMeshes.push(seatTab);
  ball(V(0, 0.93, 0.25), 0.07, BLACK, 1.05, 0.3, 1.9);
  const ringM = add(new THREE.TorusGeometry(0.095, 0.012, 4, 20), BLACK, V(0.055, 0.29, 0.08));
  ringM.rotation.y = Math.PI / 2;
  tube(V(0.055, 0.385, 0.08), V(0.055, 0.39, 0.5), 0.005, 0.005, BLACK, lean, 3);
  tube(V(0.055, 0.195, 0.08), V(0.055, 0.27, 0.5), 0.005, 0.005, BLACK, lean, 3);

  // torso
  const hip = V(0, 1.02, 0.2);
  const chest = V(0, 1.25, -0.2);
  // back: spine groove and shoulder blades (+z of the loft faces backwards)
  const torso = loft(
    [
      [0, 0.15, 0.1],
      [0.14, 0.138, 0.094],
      [0.28, 0.132, 0.09],
      [0.42, 0.142, 0.095],
      [0.56, 0.162, 0.104],
      [0.68, 0.185, 0.112],
      [0.8, 0.208, 0.115],
      [0.92, 0.22, 0.11],
      [1.02, 0.2, 0.096],
      [1.1, 0.13, 0.072],
      [1.15, 0.06, 0.05],
    ],
    24,
    ORANGE,
    (a, t) => {
      const x = Math.atan2(Math.sin(a), Math.cos(a));
      return (
        1 -
        0.09 * bump(x, 0.22) * (t < 1 ? 1 : 0) +
        0.11 * (bump(x - 0.75, 0.35) + bump(x + 0.75, 0.35)) * bump(t - 0.8, 0.16)
      );
    }
  );
  torso.material = jerseyMat;
  jerseyMeshes.push(torso);
  place(torso, hip, chest);

  const pelvis = add(new THREE.IcosahedronGeometry(0.148, 3), NAVY, V(0, 1.015, 0.212));
  pelvis.material = smooth(NAVY);
  pelvis.scale.set(0.98, 0.66, 0.86);
  pelvis.rotation.x = -0.5;

  // reflective tabs, laid on the back
  const spine = chest.clone().sub(hip);
  const out = V(0, -spine.z, spine.y).normalize();
  for (const [t, r, flip] of [[0.8, 0.119, 1]] as Array<[number, number, number]>) {
    const m = add(
      new THREE.ConeGeometry(0.032, 0.048, 3),
      0xd8dde2,
      hip.clone().addScaledVector(spine, t).addScaledVector(out, r)
    );
    m.quaternion.setFromUnitVectors(V(0, 0, 1), out);
    m.scale.z = 0.1;
    if (flip) m.rotateZ(Math.PI);
  }
  // arrow on the top of the bib shorts
  {
    pelvis.updateMatrix();
    const normal = V(0, 0.48, 0.88).normalize();
    const m = add(
      new THREE.ConeGeometry(0.03, 0.044, 3),
      0xd8dde2,
      V(0, 0, 0.149).applyMatrix4(pelvis.matrix).addScaledVector(normal, 0.003)
    );
    m.quaternion.setFromUnitVectors(V(0, 0, 1), normal);
    m.scale.z = 0.1;
  }

  // arms: elbows bent and slightly out
  for (const s of [-1, 1]) {
    const sh = V(s * 0.195, 1.25, -0.215);
    const el = V(s * 0.265, 1.04, -0.3);
    const ha = V(s * 0.2, 0.945, -0.5);
    // one continuous sleeve, so there is no seam to open up
    {
      const c = [
        V(s * 0.11, 1.262, -0.205),
        ...[0.08, 0.22, 0.36, 0.5, 0.64, 0.76].map((t) => sh.clone().lerp(el, t)),
      ];
      const rad = [0.04, 0.06, 0.07, 0.066, 0.06, 0.056, 0.053];
      const n = 22;
      const pos: number[] = [];
      const idx: number[] = [];
      let prev = up.clone();
      const q = new THREE.Quaternion();
      // carry each ring's orientation forward so the sleeve doesn't twist
      c.forEach((pt, i) => {
        const t = c[Math.min(i + 1, c.length - 1)]
          .clone()
          .sub(c[Math.max(i - 1, 0)])
          .normalize();
        q.premultiply(new THREE.Quaternion().setFromUnitVectors(prev, t));
        prev = t;
        for (let k = 0; k < n; k++) {
          const a = (k / n) * Math.PI * 2;
          const v = V(Math.sin(a) * rad[i], 0, Math.cos(a) * rad[i])
            .applyQuaternion(q)
            .add(pt);
          pos.push(v.x, v.y, v.z);
        }
      });
      for (let i = 0; i < c.length - 1; i++) {
        for (let k = 0; k < n; k++) {
          const a = i * n + k;
          const b = i * n + ((k + 1) % n);
          idx.push(a, b, a + n, b, b + n, a + n);
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setIndex(idx);
      g.computeVertexNormals();
      const sleeveMesh = add(g, ORANGE);
      sleeveMesh.material = jerseyMat;
      jerseyMeshes.push(sleeveMesh);
    }
    place(
      loft(
        [
          [0, 0.047, 0.047],
          [0.4, 0.049, 0.05],
          [0.75, 0.044, 0.044],
          [1, 0.041, 0.041],
        ],
        22,
        SKIN
      ),
      sh.clone().lerp(el, 0.66),
      el
    );
    add(new THREE.IcosahedronGeometry(0.042, 2), SKIN, el).material = smooth(SKIN);
    place(
      loft(
        [
          [0, 0.041, 0.041],
          [0.22, 0.05, 0.047],
          [0.45, 0.045, 0.041],
          [0.72, 0.033, 0.03],
          [1, 0.027, 0.025],
        ],
        22,
        SKIN
      ),
      el,
      ha
    );
    ball(ha, 0.04, BLACK, 1, 0.9, 1.3);
  }

  // neck flaring into the upper back
  place(
    loft(
      [
        [0, 0.1, 0.07],
        [0.18, 0.076, 0.064],
        [0.4, 0.057, 0.056],
        [0.7, 0.05, 0.052],
        [1, 0.047, 0.05],
      ],
      24,
      SKIN
    ),
    V(0, 1.255, -0.195),
    V(0, 1.385, -0.31)
  );
  ball(V(0, 1.405, -0.345), 0.09, SKIN);
  ball(V(0, 1.405, -0.315), 0.078, 0x3a241a);

  // helmet: long shell with vent channels and a rear exhaust
  {
    const g = new THREE.SphereGeometry(1, 32, 14, 0, Math.PI * 2, 0, Math.PI * 0.56).toNonIndexed();
    const pAttr = g.attributes.position;
    const col: number[] = [];
    for (let i = 0; i < pAttr.count; i += 3) {
      let cy = 0;
      for (let j = i; j < i + 3; j++) cy += pAttr.getY(j) / 3;
      const c = new THREE.Color(cy < -0.05 ? BLACK : WHITE);
      for (let j = 0; j < 3; j++) col.push(c.r, c.g, c.b);
    }
    for (let i = 0; i < pAttr.count; i++) {
      const z = pAttr.getZ(i);
      const y = pAttr.getY(i);
      pAttr.setXYZ(
        i,
        pAttr.getX(i) * 0.112 * (1 - 0.12 * Math.max(0, z)),
        y * 0.105 * (1 - 0.15 * Math.max(0, z)),
        z * (z > 0 ? 0.158 : 0.135)
      );
    }
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.computeVertexNormals();
    const hMesh = new THREE.Mesh(
      g,
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.88,
        metalness: 0,
        envMapIntensity: 0.22,
        flatShading: true,
        side: THREE.DoubleSide,
      })
    );
    hMesh.position.set(0, 1.45, -0.345);
    hMesh.rotation.x = 0.12;
    lean.add(hMesh);

    // ribbon following the shell from z0 to z1 at constant x
    const strip = (x: number, w: number, z0: number, z1: number, c: number) => {
      const pos: number[] = [];
      const idx: number[] = [];
      const n = 14;
      for (let i = 0; i <= n; i++) {
        const z = z0 + ((z1 - z0) * i) / n;
        for (const dx of [-w / 2, w / 2]) {
          const X = x + dx;
          const y = Math.sqrt(Math.max(0, 1 - X * X - z * z));
          const t = Math.max(0, z);
          pos.push(
            X * 0.112 * (1 - 0.12 * t) * 1.025,
            y * 0.105 * (1 - 0.15 * t) * 1.025,
            z * (z > 0 ? 0.158 : 0.135) * 1.025
          );
        }
        if (i < n) {
          const a = i * 2;
          idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
        }
      }
      const sg = new THREE.BufferGeometry();
      sg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      sg.setIndex(idx);
      sg.computeVertexNormals();
      if (c === ORANGE) {
        sg.rotateX(0.12);
        sg.translate(0, 1.45, -0.345);
        const accentMesh = new THREE.Mesh(sg, jerseyMat);
        lean.add(accentMesh);
        jerseyMeshes.push(accentMesh);
        return;
      }
      const m = add(sg, c, null, hMesh);
      m.material =
        mats['v' + c] ||
        (mats['v' + c] = new THREE.MeshStandardMaterial({
          color: c,
          roughness: 0.82,
          metalness: 0,
          envMapIntensity: 0.25,
          side: THREE.DoubleSide,
        }));
    };
    for (const x of [-0.62, -0.25, 0.25, 0.62]) strip(x, 0.11, -0.6, 0.72, BLACK);
    strip(0, 0.3, 0.82, 0.95, ORANGE);
  }
  for (const s of [-1, 1]) {
    tube(V(s * 0.095, 1.45, -0.32), V(s * 0.055, 1.34, -0.37), 0.006, 0.006, BLACK, lean, 4);
  }

  // legs
  const unit = (r0: number, r1: number, c: number) =>
    add(new THREE.CylinderGeometry(r1, r0, 1, 12), c);

  const legs: LegRig[] = [-1, 1].map((s) => ({
    s,
    short: loft(
      [
        [0, 0.03, 0.03],
        [0.07, 0.07, 0.07],
        [0.18, 0.093, 0.097],
        [0.35, 0.094, 0.096],
        [0.6, 0.08, 0.082],
        [0.85, 0.07, 0.07],
        [1, 0.066, 0.066],
      ],
      16,
      NAVY
    ),
    thigh: unit(0.064, 0.05, SKIN),
    knee: ball(V(0, 0, 0), 0.052, SKIN),
    calf: loft(
      [
        [0, 0.05, 0.05],
        [0.1, 0.056, 0.058, -0.006],
        [0.22, 0.064, 0.07, -0.014],
        [0.34, 0.068, 0.074, -0.018],
        [0.46, 0.065, 0.069, -0.016],
        [0.58, 0.055, 0.056, -0.009],
        [0.72, 0.045, 0.046, -0.003],
        [0.86, 0.039, 0.04],
        [1, 0.038, 0.038],
      ],
      20,
      SKIN,
      (a, t) =>
        1 - 0.14 * bump(Math.atan2(-Math.sin(a), -Math.cos(a)), 0.25) * bump(t - 0.36, 0.2)
    ),
    sock: loft(
      [
        [0, 0.047, 0.05],
        [0.1, 0.047, 0.05],
        [0.45, 0.04, 0.043],
        [0.75, 0.034, 0.036],
        [1, 0.037, 0.042],
      ],
      24,
      WHITE
    ),
    band: (() => {
      const m = loft(
        [
          [0, 0.0495, 0.0525],
          [1, 0.047, 0.05],
        ],
        24,
        ORANGE
      );
      m.material = jerseyMat;
      return m;
    })(),
    shoe: loft(
      [
        [0, 0.003, 0.003],
        [0.02, 0.029, 0.032],
        [0.1, 0.043, 0.048],
        [0.3, 0.047, 0.05],
        [0.55, 0.046, 0.036],
        [0.8, 0.043, 0.026],
        [0.95, 0.03, 0.018],
        [1, 0.003, 0.003],
      ],
      24,
      WHITE
    ),
    sole: box(0.078, 0.014, 0.235, BLACK, V(0, 0, 0)),
    tab: (() => {
      const m = box(0.022, 0.045, 0.012, ORANGE, V(0, 0, 0));
      m.material = jerseyMat;
      return m;
    })(),
    pedal: box(0.09, 0.02, 0.08, BLACK, V(0, 0, 0)),
    crank: unit(0.014, 0.014, BLACK),
  }));

  // merge everything that never moves within its group into one mesh
  const baked = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.9,
    metalness: 0,
    envMapIntensity: 0.25,
    side: THREE.DoubleSide,
  });
  const moving = new Set<ThreeNS.Object3D>([
    ...legs.flatMap((L) => Object.values(L).filter((v): v is ThreeNS.Mesh => Boolean((v as ThreeNS.Mesh).isMesh))),
    ...jerseyMeshes,
  ]);

  function merge(group: ThreeNS.Group) {
    group.updateMatrixWorld(true);
    const inv = group.matrixWorld.clone().invert();
    const pos: number[] = [];
    const nor: number[] = [];
    const col: number[] = [];
    const done: ThreeNS.Mesh[] = [];

    const walk = (o: ThreeNS.Object3D) => {
      for (const c of o.children) {
        if ((c as ThreeNS.Group).isGroup || moving.has(c)) continue;
        const mesh = c as ThreeNS.Mesh;
        if (mesh.isMesh) {
          const g = mesh.geometry.index
            ? mesh.geometry.toNonIndexed()
            : mesh.geometry.clone();
          const meshMat = mesh.material as ThreeNS.MeshStandardMaterial;
          if (meshMat.flatShading) g.computeVertexNormals();
          g.applyMatrix4(inv.clone().multiply(mesh.matrixWorld));
          const P = g.attributes.position;
          const N = g.attributes.normal;
          const C = g.attributes.color;
          const k = meshMat.color;
          for (let i = 0; i < P.count; i++) {
            pos.push(P.getX(i), P.getY(i), P.getZ(i));
            nor.push(N.getX(i), N.getY(i), N.getZ(i));
            if (C) col.push(C.getX(i), C.getY(i), C.getZ(i));
            else col.push(k.r, k.g, k.b);
          }
          g.dispose();
          done.push(mesh);
        }
        walk(c);
      }
    };
    walk(group);

    for (const m of done) {
      m.parent?.remove(m);
      m.geometry.dispose();
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    group.add(new THREE.Mesh(g, baked));
  }

  [rearW, frontW, front, lean].forEach(merge);

  // scratch vectors, reused every frame
  const pedal = V(0, 0, 0);
  const ankle = V(0, 0, 0);
  const h = V(0, 0, 0);
  const u = V(0, 0, 0);
  const n = V(0, 0, 0);
  const knee = V(0, 0, 0);
  const hem = V(0, 0, 0);
  const top = V(0, 0, 0);
  const p = V(0, 0, 0);
  const q = V(0, 0, 0);

  let angle = 0;
  function pose() {
    for (const L of legs) {
      const a = angle + (L.s > 0 ? 0 : Math.PI);
      pedal.set(L.s * 0.13, bb.y - Math.sin(a) * 0.165, bb.z - Math.cos(a) * 0.165);
      ankle.set(pedal.x, pedal.y + 0.11, pedal.z + 0.06);
      h.set(L.s * 0.095, 1.0, 0.2);

      // two-bone IK, knee bends forward
      u.subVectors(ankle, h);
      const D = Math.min(u.length(), 0.899);
      u.normalize();
      const t = (0.46 * 0.46 - 0.44 * 0.44 + D * D) / (2 * D);
      const k = Math.sqrt(Math.max(0, 0.46 * 0.46 - t * t));
      n.set(0, u.z, -u.y);
      if (n.z > 0) n.negate();
      n.normalize();
      knee.copy(h).addScaledVector(u, t).addScaledVector(n, k);

      hem.copy(h).lerp(knee, 0.75);
      top.copy(knee).lerp(ankle, 0.52);
      p.subVectors(knee, h).normalize().multiplyScalar(-0.045).add(h);
      place(L.short, p, hem);
      place(L.thigh, hem, knee);
      L.knee.position.copy(knee);
      place(L.calf, knee, top);
      p.subVectors(ankle, top).normalize().multiplyScalar(0.055).add(ankle);
      place(L.sock, top, p);
      p.copy(top).lerp(ankle, 0.09);
      q.copy(top).lerp(ankle, 0.19);
      place(L.band, p, q);
      p.set(pedal.x, pedal.y + 0.066, pedal.z + 0.11);
      q.set(pedal.x, pedal.y + 0.04, pedal.z - 0.13);
      place(L.shoe, p, q);
      L.sole.position.set(pedal.x, pedal.y + 0.018, pedal.z - 0.012);
      L.tab.position.set(pedal.x, pedal.y + 0.078, pedal.z + 0.112);
      L.pedal.position.copy(pedal);
      p.set(L.s * 0.07, bb.y, bb.z);
      q.set(L.s * 0.07, pedal.y, pedal.z);
      place(L.crank, p, q);
    }
  }

  pose();

  const applyOrientation = (turn: number, pedalRock = 0) => {
    // 30% of original yaw turn: cornering on a road bike is primarily about leaning
    root.rotation.y = -turn * (Math.PI / 9) * 0.3;
    lean.rotation.z = -turn * 0.24 + pedalRock;
    front.rotation.y = -turn * 0.12 * 0.3;
  };

  return {
    object: root,
    update(dt: number, cadence: number, turn: number, speed: number) {
      angle += (dt * cadence) / 60 * Math.PI * 2;
      applyOrientation(turn);
      rearW.rotation.x -= (speed / 0.34) * dt;
      frontW.rotation.x -= (speed / 0.34) * dt;
      pose();
    },
    setPose(cadenceRad: number, wheelRad: number, turn: number, pedalRock = 0) {
      angle = cadenceRad;
      applyOrientation(turn, pedalRock);
      rearW.rotation.x = -wheelRad;
      frontW.rotation.x = -wheelRad;
      pose();
    },
    setJerseyColor(hex: string) {
      jerseyMat.color.set(hex);
    },
    dispose() {
      const disposedGeos = new Set<ThreeNS.BufferGeometry>();
      root.traverse((obj) => {
        const mesh = obj as ThreeNS.Mesh;
        if (mesh.isMesh && mesh.geometry && !disposedGeos.has(mesh.geometry)) {
          disposedGeos.add(mesh.geometry);
          mesh.geometry.dispose();
        }
      });
      Object.values(mats).forEach((m) => m.dispose());
      jerseyMat.dispose();
      baked.dispose();
    },
  };
}
