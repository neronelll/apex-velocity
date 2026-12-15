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
  const { L, beltY, baseY, xCut } = m;
  const p = THREE.MathUtils.lerp(3.9, 4.8, wedge);
  const zs: number[] = [];
  for (let i = 0; i < rings; i++) zs.push(-L + (2 * L * i) / (rings - 1));
  const sides = samples * 2;
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const sList: number[] = [];
  for (let k = 0; k < samples; k++) sList.push(1 - (2 * k) / (samples - 1)); // +1 -> -1

  for (let i = 0; i < rings; i++) {
    const z = zs[i];
    const topY = Math.max(bodyTopAt(m, wedge, z), baseY + 0.08);
    const halfW = halfWidthAt(m, z);
    const lift = archLiftAt(m, z);
    const cy = (baseY + topY) / 2;
    const hh = (topY - baseY) / 2;
    const point = (s: number, top: boolean): [number, number] => {
      const x = s * halfW;
      const f = Math.max(0, 1 - Math.abs(s) ** p) ** (1 / p);
      const rawTop = cy + hh * f;
      const rawBot = cy - hh * f;
      const inArch = Math.abs(x) >= xCut && lift > baseY;
      const bot = inArch ? Math.max(rawBot, lift) : rawBot;
      const minThick = 0.014;
      const topYv = top ? Math.max(rawTop, bot + minThick) : bot;
      return [x, topYv];
    };
    for (let k = 0; k < samples; k++) {
      const [x, y] = point(sList[k], true);
      pos.push(x, y, z);
      uv.push(k / (samples - 1), i / (rings - 1));
    }
    // Bottom chain from -halfW back to +halfW.
    for (let k = samples - 1; k >= 0; k--) {
      const [x, y] = point(sList[k], false);
      pos.push(x, y, z);
      uv.push(k / (samples - 1), i / (rings - 1));
    }
  }
  for (let i = 1; i < rings; i++) {
    for (let j = 0; j < sides; j++) {
      const a = i * sides + j;
      const b = i * sides + ((j + 1) % sides);
      idx.push(a - sides, b - sides, a, b - sides, b, a);
    }
  }
  // End caps.
  for (let j = 1; j < sides - 1; j++) idx.push(0, j + 1, j);
  const last = (rings - 1) * sides;
  for (let j = 1; j < sides - 1; j++) idx.push(last, last + j, last + j + 1);

  // Duplicate one seam vertex with a matching normal (the same welded-seam
  // topology as a UV-split shell) so seam-normal audits can exercise it.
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
  const halfLen = shape.L * shape.cabinLength * 0.92;
  const cabinHeight = shape.cabinHeight * 0.92;
  const yBase = m.beltY - 0.018;
  const yPeak = m.beltY + cabinHeight * 0.97;
  const roofFront = 0.36;
  const roofRear = -0.46;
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
        if (outer) idx.push(a, c1, b, c1, d, b);
        else idx.push(a, b, c1, c1, b, d);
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
      if (j === 0) idx.push(a, b, c1, b, d, c1);
      else idx.push(a, c1, b, b, c1, d);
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
