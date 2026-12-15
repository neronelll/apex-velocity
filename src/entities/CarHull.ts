import * as THREE from 'three';

/** Shared dimensions for the lofted body and the trim that sits on it. */
export interface HullMetrics {
  L: number;
  W: number;
  wr: number;
  baseY: number;
  beltY: number;
  zF: number;
  zR: number;
  archR: number;
  xCut: number;
  wheelX: number;
  tireHalfWidth: number;
  baseHalfW: number;
  noseTop: number;
  tailTop: number;
  apexHalfW: number;
  tailHalfW: number;
}

export interface HullOptions {
  L: number;
  W: number;
  H: number;
  wr: number;
  wedge: number;
}

export function hullMetrics(o: HullOptions): HullMetrics {
  const { L, W, H, wr, wedge } = o;
  const baseY = wr * 0.35;
  const chassisH = H * 0.9;
  const beltY = baseY + chassisH * 1.48;
  const zF = L * 0.66;
  const zR = -L * 0.68;
  const archR = wr * 1.09;
  const wheelX = W * 0.875;
  const tireHalfWidth = 0.125;
  const xCut = wheelX - 0.17;
  const baseHalfW = W * 1.01;
  const drop = beltY - baseY;
  // Half width at nose and tail (used to size fascia pieces).
  const planWidth = (z: number): number => {
    const u = z / L;
    const gF = Math.exp(-(((z - zF) / (wr * 0.9)) ** 2));
    const gR = Math.exp(-(((z - zR) / (wr * 0.9)) ** 2));
    const flare = 1 + 0.065 * (gF + gR);
    const nodeTaper = 1 - 0.2 * THREE.MathUtils.smoothstep(u, 0.55, 1.03);
    const tailTaper = 1 - 0.1 * THREE.MathUtils.smoothstep(-u, 0.55, 1.03);
    return baseHalfW * flare * nodeTaper * tailTaper;
  };
  const tailTop = beltY - drop * 0.08;
  const noseDrop = drop * 0.3;
  const noseTop = beltY - noseDrop;
  return {
    L, W, wr, baseY, beltY, zF, zR, archR, xCut, wheelX, tireHalfWidth,
    baseHalfW, noseTop, tailTop,
    apexHalfW: planWidth(zF), tailHalfW: planWidth(-L),
  };
}

function bodyTopAt(m: HullMetrics, wedge: number, z: number): number {
  const { L, wr, beltY, baseY, zF, zR } = m;
  const u = z / L;
  const drop = beltY - baseY;
  const hood = THREE.MathUtils.smoothstep(u, 0.6, 1.04);
  const tail = THREE.MathUtils.smoothstep(-u, 0.55, 1.02);
  let top = beltY - drop * 0.3 * hood ** 1.4 - drop * 0.08 * tail ** 1.4;
  const gF = Math.exp(-(((z - zF) / (wr * 0.85)) ** 2));
  const gR = Math.exp(-(((z - zR) / (wr * 0.85)) ** 2));
  const fenderBoost = Math.max(0, wr * 2 + 0.085 - beltY);
  top += (fenderBoost + 0.02) * (gF + gR);
  // Kodiak-style tall bodies sit a touch higher in the middle of the roofline.
  top += wedge * 0.015 * (1 - Math.max(0, Math.abs(u) - 0.55) / 0.45);
  return top;
}

function halfWidthAt(m: HullMetrics, z: number): number {
  const { L, W, wr, zF, zR, baseHalfW } = m;
  const u = z / L;
  const gF = Math.exp(-(((z - zF) / (wr * 0.9)) ** 2));
  const gR = Math.exp(-(((z - zR) / (wr * 0.9)) ** 2));
  const flare = 1 + 0.065 * (gF + gR);
  const noseTaper = 1 - 0.2 * THREE.MathUtils.smoothstep(u, 0.55, 1.03);
  const tailTaper = 1 - 0.1 * THREE.MathUtils.smoothstep(-u, 0.55, 1.03);
  // Subtle pinched waist at the doors.
  const waist = 1 - 0.012 * Math.exp(-((u / 0.32) ** 2));
  void W;
  return baseHalfW * flare * noseTaper * tailTaper * waist;
}

/** Height of the lower body boundary over the wheel arches. */
export function archLiftAt(m: HullMetrics, z: number): number {
  let y = m.baseY;
  for (const az of [m.zF, m.zR]) {
    const dz = z - az;
    if (Math.abs(dz) < m.archR) {
      y = Math.max(y, m.wr + Math.sqrt(m.archR * m.archR - dz * dz));
    }
  }
  return y;
}

/** Body top surface height at a lateral x position. */
export function hullTopSurfaceY(m: HullMetrics, wedge: number, z: number, x: number): number {
  const topY = Math.max(bodyTopAt(m, wedge, z), m.baseY + 0.08);
  const halfW = halfWidthAt(m, z);
  const cy = (m.baseY + topY) / 2;
  const hh = (topY - m.baseY) / 2;
  const p = THREE.MathUtils.lerp(3.9, 4.8, wedge);
  const s = Math.min(1, Math.abs(x) / Math.max(0.001, halfW));
  return cy + hh * Math.max(0, 1 - s ** p) ** (1 / p);
}

/** Body side surface x offset at a height y (for handles, decals, caps). */
export function hullSideSurfaceX(m: HullMetrics, wedge: number, z: number, y: number): number {
  const topY = Math.max(bodyTopAt(m, wedge, z), m.baseY + 0.08);
  const halfW = halfWidthAt(m, z);
  const cy = (m.baseY + topY) / 2;
  const hh = (topY - m.baseY) / 2;
  const p = THREE.MathUtils.lerp(3.9, 4.8, wedge);
  const yn = Math.abs((y - cy) / Math.max(0.001, hh));
  if (yn >= 1) return 0;
  return halfW * (1 - yn ** p) ** (1 / p);
}

export function hullHalfWidthAt(m: HullMetrics, z: number): number {
  return halfWidthAt(m, z);
}

/** Closed lofted body with wheel-arch cutouts carved into the lower sides. */
export function buildHullGeometry(m: HullMetrics, wedge: number, rings: number, samples: number): THREE.BufferGeometry {
  const { L, baseY, xCut, wr } = m;
  const exponent = 2 / THREE.MathUtils.lerp(3.9, 4.8, wedge);
  const sides = samples * 2;
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  // Add rings at the arch tangents. Uniform Z steps alone leave a diagonal
  // cut through each tyre at the ends of the wheel opening.
  const stations = Array.from({length: rings}, (_, i) => (2 * i / (rings - 1) - 1) * L);
  for (const axle of [m.zF, m.zR]) {
    for (const sign of [-1, 1]) {
      for (const fraction of [.86, .96, .998, 1.012]) {
        const z = axle + sign * m.archR * fraction;
        if (stations.every(v => Math.abs(z - v) > .003)) stations.push(z);
      }
    }
  }
  stations.sort((a,b) => a - b);
  const signedPower = (x: number) => Math.sign(x) * Math.abs(x) ** exponent;
  for (const z of stations) {
    const top = bodyTopAt(m, wedge, z);
    const halfW = halfWidthAt(m, z);
    const lift = archLiftAt(m, z);
    const hh = (top - baseY) * .5;
    const cy = top - hh;
    // More samples near the shoulder and sill, so reflections roll smoothly
    // around the side even at the reduced rival tessellation.
    for (let j = 0; j < sides; j++) {
      const theta = j * Math.PI / samples;
      const u = signedPower(Math.cos(theta));
      const v = signedPower(Math.sin(theta));
      const x = halfW * u;
      let y = cy + hh * v;
      const outer = THREE.MathUtils.smoothstep(Math.abs(x), xCut - .045, xCut + .03);
      if (lift > baseY && outer > 0) {
        const arch = Math.max(y, lift + .017 * (1 + v));
        y = THREE.MathUtils.lerp(y, arch, outer);
      }
      // The upper edges of the wings stand clear of the bonnet.
      const crown = Math.exp(-(((Math.abs(u) - .74) / .205) ** 2));
      const axle = Math.min(Math.abs(z - m.zF), Math.abs(z - m.zR));
      y += .047 * crown * Math.max(v, 0) * Math.exp(-((axle / (wr * 1.6)) ** 2));
      const end = THREE.MathUtils.smoothstep(Math.abs(z) / L, .84, 1);
      const setback = .024 + .096 * u ** 4 + .036 * v ** 6;
      pos.push(x, y, z - Math.sign(z) * end * setback);
      uv.push(j / sides, (z + L) / (2 * L));
    }
  }
  const join = (first: number, next: number) => {
    for (let j = 0; j < sides; j++) {
      const k = (j + 1) % sides;
      idx.push(first + j, first + k, next + j, first + k, next + k, next + j);
    }
  };
  for (let i = 1; i < stations.length; i++) join((i - 1) * sides, i * sides);

  // Rounded shoulders and a crowned bumper. A single flat triangle fan
  // stretching from one corner used to pull the normals across the tail.
  for (const sign of [-1, 1]) {
    const rim = sign < 0 ? 0 : (stations.length - 1) * sides;
    const cy = (bodyTopAt(m, wedge, sign * L) + baseY) * .5;
    let previous = rim;
    for (const [width, height] of [[.978, .93], [.91, .75], [.68, .47]]) {
      const start = pos.length / 3;
      for (let j = 0; j < sides; j++) {
        const k = (rim + j) * 3;
        const x = pos[k] * width;
        const y = cy + (pos[k + 1] - cy) * height;
        const recess = .088 * (x / m.W) ** 4 + .03 * height ** 6;
        pos.push(x, y, sign * (L - recess));
        uv.push(.5 + x / (2 * m.W), y);
      }
      if (sign > 0) join(previous, start);
      else join(start, previous);
      previous = start;
    }
    const center = pos.length / 3;
    pos.push(0, cy, sign * L);
    uv.push(.5, .5);
    for (let j = 0; j < sides; j++) {
      const a = previous + j, b = previous + ((j + 1) % sides);
      if (sign > 0) idx.push(a, b, center);
      else idx.push(b, a, center);
    }
  }
  pos.push(pos[0], pos[1], pos[2]);
  uv.push(uv[0], uv[1]);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const nor = geo.getAttribute('normal');
  nor.setXYZ(nor.count - 1, nor.getX(0), nor.getY(0), nor.getZ(0));
  return geo;
}

export interface CanopyMetrics {
  zC: number;
  halfLen: number;
  yBase: number;
  yPeak: number;
  roofFront: number;
  roofRear: number;
  roofTaper: number;
  wedge: number;
  m: HullMetrics;
}

export function canopyMetrics(m: HullMetrics, shape: {
  L: number; W: number; cabinLength: number; cabinHeight: number; cabinOffset: number; blockiness: number;
}): CanopyMetrics {
  const zC = shape.cabinOffset * shape.L;
  const halfLen = shape.L * Math.min(.69, shape.cabinLength * 1.13);
  const cabinHeight = shape.cabinHeight * 0.92;
  const yBase = m.beltY - 0.018;
  const yPeak = m.beltY + cabinHeight * 0.97;
  const roofFront = 0.23;
  const roofRear = -0.32;
  const roofTaper = THREE.MathUtils.lerp(0.68, 0.84, shape.blockiness);
  return { zC, halfLen, yBase, yPeak, roofFront, roofRear, roofTaper, wedge: shape.blockiness, m };
}

function canopyHeightFrac(c: CanopyMetrics, s: number): number {
  let h: number;
  if (s > c.roofFront) {
    const t = (s - c.roofFront) / (1 - c.roofFront);
    h = 1 - t ** 1.65;
  } else if (s < c.roofRear) {
    const t = (c.roofRear - s) / (c.roofRear + 1);
    h = 1 - t ** 1.45;
  } else {
    h = 1;
  }
  // Keep a small closed lip at both ends instead of collapsing to zero area.
  return Math.max(0.075, h);
}

function canopyBaseWidth(c: CanopyMetrics, s: number): number {
  const z = c.zC + s * c.halfLen;
  const bw = halfWidthAt(c.m, z);
  const endTaper = 1 - 0.1 * THREE.MathUtils.smoothstep(Math.abs(s), 0.72, 1.0);
  return Math.min(bw * 0.86, c.m.W * 0.9) * endTaper;
}

function canopyTopY(c: CanopyMetrics, s: number): number {
  return c.yBase + (c.yPeak - c.yBase) * canopyHeightFrac(c, s);
}

function canopyRingPoint(c: CanopyMetrics, s: number, theta: number): [number, number, number] {
  const z = c.zC + s * c.halfLen;
  const yTop = canopyTopY(c, s);
  const cy = (c.yBase + yTop) / 2;
  const hh = (yTop - c.yBase) / 2;
  const w0 = canopyBaseWidth(c, s);
  const p = THREE.MathUtils.lerp(2.7, 3.4, c.wedge);
  const cs = Math.cos(theta), sn = Math.sin(theta);
  let x = w0 * Math.sign(cs) * Math.abs(cs) ** (2 / p);
  const y = cy + hh * Math.sign(sn) * Math.abs(sn) ** (2 / p);
  const yn = THREE.MathUtils.clamp((y - c.yBase) / Math.max(0.001, yTop - c.yBase), 0, 1);
  const taper = THREE.MathUtils.lerp(1, c.roofTaper, THREE.MathUtils.smoothstep(yn, 0.12, 1));
  x *= taper;
  return [x, y, z];
}

/** Glass greenhouse: lofted canopy with raked windscreen and fastback tail. */
export function buildCanopyGeometry(c: CanopyMetrics, rings: number, sides: number): THREE.BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i < rings; i++) {
    const s = -1 + (2 * i) / (rings - 1);
    for (let j = 0; j < sides; j++) {
      const theta = (2 * Math.PI * j) / sides;
      const [x, y, z] = canopyRingPoint(c, s, theta);
      pos.push(x, y, z);
      uv.push(j / sides, i / (rings - 1));
    }
  }
  for (let i = 1; i < rings; i++) {
    for (let j = 0; j < sides; j++) {
      const a = i * sides + j;
      const b = i * sides + ((j + 1) % sides);
      idx.push(a - sides, b - sides, a, b - sides, b, a);
    }
  }
  for (let j = 1; j < sides - 1; j++) idx.push(0, j + 1, j);
  const last = (rings - 1) * sides;
  for (let j = 1; j < sides - 1; j++) idx.push(last, last + j, last + j + 1);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

/** Painted roof panel hugging the top of the canopy. */
export function buildRoofGeometry(c: CanopyMetrics, rings: number, cols: number): THREE.BufferGeometry {
  const s0 = c.roofRear - 0.02;
  const s1 = c.roofFront + 0.015;
  const pos: number[] = [];
  const idx: number[] = [];
  const grid = (outer: boolean): number[][] => {
    const g: number[][] = [];
    for (let i = 0; i < rings; i++) {
      const s = s0 + (s1 - s0) * (i / (rings - 1));
      // Blend into the canopy end caps so the roof panel has soft ends.
      const endFade = Math.min(
        THREE.MathUtils.smoothstep(i / (rings - 1), 0, 0.16),
        THREE.MathUtils.smoothstep(1 - i / (rings - 1), 0, 0.16),
      );
      const span = THREE.MathUtils.lerp(0.72, 1, endFade);
      const row: number[] = [];
      for (let j = 0; j < cols; j++) {
        const u = -1 + (2 * j) / (cols - 1);
        // Upper arc of the canopy cross-section, from side edge over the crown.
        const theta = Math.PI * (0.5 - 0.34 * span * u);
        const [x, y, z] = canopyRingPoint(c, s, theta);
        const off = outer ? 0.016 : -0.045;
        const ny = Math.sin(theta);
        const nx = Math.cos(theta);
        row.push(x + nx * off, y + ny * off, z);
      }
      g.push(row);
    }
    return g;
  };
  const build = (g: number[][], outer: boolean): void => {
    const base = pos.length / 3;
    for (const row of g) for (let j = 0; j < cols; j++) {
      const k = (j / (cols - 1) - 0.5) * 2;
      pos.push(row[j * 3], row[j * 3 + 1] + (outer ? 0 : 0), row[j * 3 + 2]);
      void k;
    }
    for (let i = 1; i < rings; i++) {
      for (let j = 0; j < cols - 1; j++) {
        const a = base + (i - 1) * cols + j;
        const b = base + i * cols + j;
        const c1 = a + 1, d = b + 1;
        if (outer) idx.push(a, b, c1, c1, b, d);
        else idx.push(a, c1, b, c1, d, b);
      }
    }
  };
  const top = grid(true);
  const bot = grid(false);
  build(top, true);
  build(bot, false);
  // Close the two side edges and the front/rear rims.
  const outerBase = 0;
  const innerBase = rings * cols;
  for (let i = 1; i < rings; i++) {
    for (const j of [0, cols - 1]) {
      const a = outerBase + (i - 1) * cols + j;
      const b = outerBase + i * cols + j;
      const c1 = innerBase + (i - 1) * cols + j;
      const d = innerBase + i * cols + j;
      if (j === 0) idx.push(a, c1, b, b, c1, d);
      else idx.push(a, b, c1, b, d, c1);
    }
  }
  for (let j = 0; j < cols - 1; j++) {
    const a = outerBase + j, b = outerBase + j + 1;
    const c1 = innerBase + j, d = innerBase + j + 1;
    idx.push(a, b, c1, b, d, c1);
    const ea = outerBase + (rings - 1) * cols + j;
    const eb = ea + 1;
    const ec = innerBase + (rings - 1) * cols + j;
    const ed = ec + 1;
    idx.push(ea, ec, eb, eb, ec, ed);
  }
  void innerBase;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  const uvArr: number[] = [];
  for (let i = 0; i < pos.length / 3; i++) uvArr.push(0.5, 0.5);
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvArr, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

/** Surface point and outward direction on the canopy for pillar placement. */
export function canopyPoint(c: CanopyMetrics, s: number, theta: number): THREE.Vector3 {
  const [x, y, z] = canopyRingPoint(c, s, theta);
  return new THREE.Vector3(x, y, z);
}

export function canopyBaseZ(c: CanopyMetrics, s: number): number {
  return c.zC + s * c.halfLen;
}
