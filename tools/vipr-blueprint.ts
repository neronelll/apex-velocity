/**
 * VIPR proportion passport + orthographic blueprints (08.01).
 * Numbers come from the SAME sources physics/model use: CarSpec.shape,
 * the 07.03 export and the live model nodes. Sketches: front, side,
 * top, rear silhouettes as SVG with dimension lines.
 */

import * as THREE from 'three';
import { getCar } from '../src/data/cars';
import { buildCarExport } from '../src/data/car-export';
import { createCarModel } from '../src/entities/CarModel';
import { ensureCanvasStub } from './test-stand';

export interface ProportionPassport {
  carId: string;
  name: string;
  className: string;
  /** Share of length behind the front axle (physics bicycle split). */
  massBalanceRearShare: number;
  dimensionsM: { length: number; width: number; height: number; wheelRadius: number; wheelbase: number };
  overhangsM: { front: number; rear: number };
  trackM: number;
  cabinM: { length: number; height: number; offset: number };
  lightSignature: {
    head: { color: string; position: [number, number, number] };
    brake: { color: string; position: [number, number, number] };
    glow: { color: string };
  };
}

const hex = (n: number): string => `#${n.toString(16).padStart(6, '0')}`;

export function proportionPassport(carId = 'vipr'): ProportionPassport {
  ensureCanvasStub();
  const spec = getCar(carId);
  const exp = buildCarExport(spec);
  const model = createCarModel(spec, { detail: 'high' });
  model.group.updateMatrixWorld(true);
  const nodePos = (name: string): [number, number, number] => {
    const n = model.nodes.get(name);
    if (!n) return [0, 0, 0];
    const p = new THREE.Vector3();
    n.getWorldPosition(p);
    return [p.x, p.y, p.z];
  };
  const head = exp.materials.find((m) => m.role === 'light-head')!;
  const brake = exp.materials.find((m) => m.role === 'light-brake')!;
  const glow = exp.materials.find((m) => m.role === 'glow')!;
  const frontZ = exp.wheels.find((w) => w.axle === 'front')!.position.z;
  const rearZ = exp.wheels.find((w) => w.axle === 'rear')!.position.z;
  const L = exp.sizeM.length;
  return {
    carId: spec.id,
    name: spec.name,
    className: spec.className,
    massBalanceRearShare: (frontZ - 0) / (frontZ - rearZ),
    dimensionsM: {
      length: L,
      width: exp.sizeM.width,
      height: exp.sizeM.height,
      wheelRadius: spec.shape.wheelRadius,
      wheelbase: frontZ - rearZ,
    },
    overhangsM: {
      front: L / 2 - frontZ,
      rear: L / 2 + rearZ,
    },
    trackM: Math.abs(exp.wheels[0].position.x) * 2,
    cabinM: {
      length: spec.shape.cabinLength * 2,
      height: spec.shape.cabinHeight * 2,
      offset: spec.shape.cabinOffset,
    },
    lightSignature: {
      head: { color: hex(head.color), position: nodePos('light-head-l') },
      brake: { color: hex(brake.color), position: nodePos('light-brake-center') },
      glow: { color: hex(glow.color) },
    },
  };
}

interface P2 { x: number; y: number }

function dimLine(
  x1: number, y1: number, x2: number, y2: number, label: string, labelDy = -6,
): string {
  return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#8ab" stroke-width="1"/><text x="${(x1 + x2) / 2}" y="${y1 + labelDy}" fill="#cde" font-size="11" text-anchor="middle" font-family="monospace">${label}</text>`;
}

export function blueprintSvg(p: ProportionPassport): string {
  const L = p.dimensionsM.length;
  const W = p.dimensionsM.width;
  const H = p.dimensionsM.height;
  const wb = p.dimensionsM.wheelbase;
  const r = p.dimensionsM.wheelRadius;
  const frontOver = p.overhangsM.front;
  const rearOver = p.overhangsM.rear;
  const cabL = p.cabinM.length;
  const cabH = p.cabinM.height;
  const cabOff = p.cabinM.offset;

  const parts: string[] = [];
  parts.push(`<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="760" viewBox="0 0 1000 760">`);
  parts.push(`<rect width="1000" height="760" fill="#101418"/>`);
  parts.push(`<text x="30" y="34" fill="#eef3f8" font-size="20" font-family="monospace">${p.name} — ${p.className} · proportions (metres)</text>`);

  // ---- SIDE view (top-left): x = length axis, y = up ----
  const sx = 60;
  const sy = 60;
  const scaleSide = 150 / L; // ~150 px per metre horizontally in this panel
  const groundY = sy + 150;
  const X = (z: number): number => sx + (z + L / 2) * scaleSide; // z from -L/2..L/2 -> x
  const Y = (y: number): number => groundY - y * scaleSide;
  parts.push(`<text x="${sx}" y="${sy - 8}" fill="#9fb6c9" font-size="13" font-family="monospace">SIDE</text>`);
  // body silhouette: hood slope + cabin + deck
  const bodyTop = H * 0.62;
  parts.push(`<path d="M ${X(-L / 2)} ${Y(bodyTop)} L ${X(-L / 2 + 0.7)} ${Y(bodyTop + 0.1)} L ${X(cabOff - cabL / 2)} ${Y(bodyTop + 0.12)} L ${X(cabOff - cabL * 0.28)} ${Y(H)} L ${X(cabOff + cabL * 0.32)} ${Y(H - 0.05)} L ${X(cabOff + cabL / 2)} ${Y(bodyTop + 0.08)} L ${X(L / 2 - rearOver)} ${Y(bodyTop + 0.05)} L ${X(L / 2)} ${Y(bodyTop)} L ${X(L / 2)} ${Y(r)} L ${X(-L / 2)} ${Y(r)} Z" fill="${p.lightSignature.glow.color}" fill-opacity="0.85" stroke="#eef3f8"/>`);
  // wheels
  const fz = L / 2 - frontOver;
  const rz = -L / 2 + rearOver;
  for (const [z, nm] of [[fz, 'F'], [rz, 'R']] as const) {
    parts.push(`<circle cx="${X(z)}" cy="${Y(r)}" r="${r * scaleSide}" fill="#14171c" stroke="#eef3f8" stroke-width="2"/>`);
    parts.push(`<text x="${X(z)}" y="${Y(r) + 4}" fill="#eef3f8" font-size="11" text-anchor="middle" font-family="monospace">${nm}</text>`);
  }
  parts.push(`<line x1="${sx}" y1="${groundY + 6}" x2="${X(L / 2)}" y2="${groundY + 6}" stroke="#3a4654"/>`);
  parts.push(dimLine(X(-L / 2), groundY + 34, X(L / 2), groundY + 34, `L ${L.toFixed(2)} m`, 16));
  parts.push(dimLine(X(rz), groundY + 58, X(fz), groundY + 58, `wheelbase ${wb.toFixed(2)} m`, 16));
  parts.push(dimLine(X(-L / 2) - 14, Y(H), X(-L / 2) - 14, groundY, `H ${H.toFixed(2)}`, -4));

  // ---- FRONT view (top-right): x = width, y = up ----
  const fx0 = 560;
  const fy0 = 60;
  const scaleFront = 150 / W;
  const fGround = fy0 + 150;
  const FX = (x: number): number => fx0 + (x + W / 2) * scaleFront;
  const FY = (y: number): number => fGround - y * scaleFront;
  parts.push(`<text x="${fx0}" y="${fy0 - 8}" fill="#9fb6c9" font-size="13" font-family="monospace">FRONT</text>`);
  parts.push(`<rect x="${FX(-W / 2)}" y="${FY(H * 0.62)}" width="${W * scaleFront}" height="${(H * 0.62 - r) * scaleFront}" fill="${p.lightSignature.glow.color}" fill-opacity="0.85" stroke="#eef3f8"/>`);
  parts.push(`<rect x="${FX(-cabL / 2 * 0.9)}" y="${FY(H)}" width="${cabL * 0.9 * scaleFront}" height="${(H - H * 0.62) * scaleFront}" fill="#22303c" stroke="#eef3f8"/>`);
  for (const s of [-1, 1]) {
    const wx = s * (W / 2 - 0.12);
    parts.push(`<circle cx="${FX(wx)}" cy="${FY(r)}" r="${r * scaleFront}" fill="#14171c" stroke="#eef3f8" stroke-width="2"/>`);
    // headlights
    parts.push(`<rect x="${FX(s * W * 0.28 - 0.09)}" y="${FY(H * 0.55)}" width="${0.18 * scaleFront}" height="${0.09 * scaleFront}" fill="${p.lightSignature.head.color}" stroke="#eef3f8"/>`);
  }
  parts.push(dimLine(FX(-W / 2), fGround + 34, FX(W / 2), fGround + 34, `W ${W.toFixed(2)} m · track ${p.trackM.toFixed(2)} m`, 16));

  // ---- TOP view (bottom-left): x = forward, y = right ----
  const tx0 = 60;
  const ty0 = 400;
  const scaleTop = 150 / L;
  const TX = (z: number): number => tx0 + (z + L / 2) * scaleTop;
  const TY = (x: number): number => ty0 + 90 + x * scaleTop;
  parts.push(`<text x="${tx0}" y="${ty0 - 8}" fill="#9fb6c9" font-size="13" font-family="monospace">TOP</text>`);
  parts.push(`<rect x="${TX(-L / 2)}" y="${TY(-W / 2)}" width="${L * scaleTop}" height="${W * scaleTop}" fill="${p.lightSignature.glow.color}" fill-opacity="0.85" stroke="#eef3f8" rx="18"/>`);
  parts.push(`<rect x="${TX(cabOff - cabL / 2)}" y="${TY(-cabL * 0.45)}" width="${cabL * scaleTop}" height="${cabL * 0.9 * scaleTop}" fill="#22303c" stroke="#eef3f8"/>`);
  for (const [z, x] of [[fz, -W / 2 + 0.12], [fz, W / 2 - 0.12], [rz, -W / 2 + 0.12], [rz, W / 2 - 0.12]] as const) {
    parts.push(`<rect x="${TX(z - r)}" y="${TY(x - 0.1)}" width="${2 * r * scaleTop}" height="${0.2 * scaleTop}" fill="#14171c" stroke="#eef3f8"/>`);
  }
  parts.push(dimLine(TX(-L / 2), TY(W / 2) + 30, TX(L / 2), TY(W / 2) + 30, `L ${L.toFixed(2)} · W ${W.toFixed(2)}`, 16));

  // ---- REAR view (bottom-right) ----
  const rx0 = 560;
  const ry0 = 400;
  const RX = (x: number): number => rx0 + (x + W / 2) * scaleFront;
  const RY = (y: number): number => ry0 + 150 - y * scaleFront;
  parts.push(`<text x="${rx0}" y="${ry0 - 8}" fill="#9fb6c9" font-size="13" font-family="monospace">REAR</text>`);
  parts.push(`<rect x="${RX(-W / 2)}" y="${RY(H * 0.62)}" width="${W * scaleFront}" height="${(H * 0.62 - r) * scaleFront}" fill="${p.lightSignature.glow.color}" fill-opacity="0.85" stroke="#eef3f8"/>`);
  parts.push(`<rect x="${RX(-cabL / 2 * 0.9)}" y="${RY(H)}" width="${cabL * 0.9 * scaleFront}" height="${(H - H * 0.62) * scaleFront}" fill="#22303c" stroke="#eef3f8"/>`);
  parts.push(`<rect x="${RX(-W * 0.32)}" y="${RY(H * 0.52)}" width="${W * 0.64 * scaleFront}" height="${0.08 * scaleFront}" fill="${p.lightSignature.brake.color}" stroke="#eef3f8"/>`);
  for (const s of [-1, 1]) {
    const wx = s * (W / 2 - 0.12);
    parts.push(`<circle cx="${RX(wx)}" cy="${RY(r)}" r="${r * scaleFront}" fill="#14171c" stroke="#eef3f8" stroke-width="2"/>`);
  }
  parts.push(dimLine(RX(-W / 2), ry0 + 184, RX(W / 2), ry0 + 184, `W ${W.toFixed(2)} m`, 16));

  // light signature legend
  const ly = 660;
  parts.push(`<text x="30" y="${ly}" fill="#eef3f8" font-size="14" font-family="monospace">light signature</text>`);
  parts.push(`<rect x="30" y="${ly + 10}" width="26" height="10" fill="${p.lightSignature.head.color}"/><text x="64" y="${ly + 20}" fill="#cde" font-size="12" font-family="monospace">head ${p.lightSignature.head.color} @ (${p.lightSignature.head.position.map((v) => v.toFixed(2)).join(', ')})</text>`);
  parts.push(`<rect x="30" y="${ly + 30}" width="26" height="10" fill="${p.lightSignature.brake.color}"/><text x="64" y="${ly + 40}" fill="#cde" font-size="12" font-family="monospace">brake ${p.lightSignature.brake.color} @ (${p.lightSignature.brake.position.map((v) => v.toFixed(2)).join(', ')})</text>`);
  parts.push(`<rect x="30" y="${ly + 50}" width="26" height="10" fill="${p.lightSignature.glow.color}"/><text x="64" y="${ly + 60}" fill="#cde" font-size="12" font-family="monospace">glow ${p.lightSignature.glow.color}</text>`);

  parts.push(`</svg>`);
  return parts.join('\n');
}

