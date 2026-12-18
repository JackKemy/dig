// 3D 表示の計算（部品を足さず、Canvas 2D に描くための自前の遠近法）。
// 図面の座標：X は東、Y は北、Z は上（FL からの mm）。
// カメラは図面の真ん中（target）のまわりを回る：yaw は横の向き、pitch は見下ろす角度（0 で真横、90° で真上）。
import type { CadmixDocument, DuctShape, SystemKind, Vec3 } from '../core/types';
import { OD_MM, SYSTEM_DEFS } from '../core/catalog';
import { ductOutlines } from '../core/duct';
import { buildingElements, type BuildingKind } from '../core/building';
import { entitySegments } from '../core/entities';
import { pipeLabel } from '../core/slope';

export type Camera3D = { yaw: number; pitch: number; dist: number; target: Vec3 };
export type Viewport = { w: number; h: number };
export type Bounds3D = { minX: number; minY: number; minZ: number; maxX: number; maxY: number; maxZ: number };

const DEG = Math.PI / 180;
/** 見える広さ（画面の短い辺の向きの角度） */
export const FOV = 40 * DEG;
/** はじめの向き：南西から、少し見下ろす */
export const DEFAULT_YAW = 35 * DEG;
export const DEFAULT_PITCH = 30 * DEG;
/** 見下ろす角度の限り（真上まで。下からは床の下を少し見上げるところまで） */
export const MAX_PITCH = 90 * DEG;
export const MIN_PITCH = -80 * DEG;
/** 管の太さの代わり（管径が部品マスタに無い時） */
const OD_FALLBACK = 50;

export type Pipe3D = { id: string; kind: SystemKind; a: Vec3; b: Vec3; od: number; label: string };
export type Fitting3D = { id: string; kind: SystemKind; at: Vec3; od: number };
/** ダクト：a・b は中心の線、w は幅（丸は直径）、h は高さ */
/** wd・hd：断面の幅と高さの向き（長さ1）。無い時は、横のダクトとして平面の向きから決める */
export type Duct3D = { id: string; shape: DuctShape; a: Vec3; b: Vec3; w: number; h: number; label: string; wd?: Vec3; hd?: Vec3 };
/** flat・underlay は床（Z=0）の線分。4 つずつ x1,y1,x2,y2 */
/** 建築の物（IFC から保管した壁・梁・柱・床）：箱の8つの角（ダクトの箱と同じ並び） */
export type Building3D = { id: string; kind: BuildingKind; corners: Vec3[] };
export type Scene3D = { pipes: Pipe3D[]; fittings: Fitting3D[]; ducts: Duct3D[]; buildings: Building3D[]; flat: Float64Array; underlay: Float64Array };

export type Projected3D =
  | { type: 'pipe'; id: string; kind: SystemKind; label: string; ax: number; ay: number; bx: number; by: number; wa: number; wb: number; depth: number }
  | { type: 'fitting'; id: string; kind: SystemKind; x: number; y: number; r: number; depth: number }
  /** ダクト：角は箱の8つの角（画面の x,y を 16 個。始まりの側の4つ、終わりの側の4つ）、丸は管と同じ帯 */
  | { type: 'duct'; id: string; label: string; depth: number; box?: Float64Array; band?: { ax: number; ay: number; bx: number; by: number; wa: number; wb: number } }
  | { type: 'building'; id: string; kind: BuildingKind; depth: number; box: Float64Array };

const isUnderlay = (name: string) => name === '下図' || name.startsWith('下図_'); // draw.ts と同じ決まり

/** 図面から、3D で見せる物を取り出す（表示を消したレイヤーの物は入れない。文字は入れない） */
export function buildScene(doc: CadmixDocument): Scene3D {
  const layerById = new Map(doc.layers.map((l) => [l.id, l]));
  const sysById = new Map(doc.systems.map((s) => [s.id, s]));
  const visibleSys = (systemId: string) => {
    const s = sysById.get(systemId);
    return s && layerById.get(s.layerId)?.visible !== false ? s : null;
  };
  const pipes: Pipe3D[] = [], fittings: Fitting3D[] = [];
  for (const e of Object.values(doc.mep)) {
    const s = visibleSys(e.systemId);
    if (!s) continue;
    if (e.kind === 'segment') pipes.push({ id: e.id, kind: s.kind, a: e.start, b: e.end, od: OD_MM[e.size] ?? OD_FALLBACK, label: pipeLabel(e, SYSTEM_DEFS[s.kind].mark) });
    else fittings.push({ id: e.id, kind: s.kind, at: e.at, od: Math.max(...e.sizes.map((z) => OD_MM[z] ?? OD_FALLBACK)) });
  }
  const ducts: Duct3D[] = [];
  for (const o of ductOutlines(doc)) {
    if (layerById.get(o.layerId)?.visible === false) continue;
    const d = doc.ducts![o.id]!;
    ducts.push({ id: o.id, shape: d.shape, a: o.start, b: o.end, w: d.width, h: d.height, label: o.label, wd: o.frame.w, hd: o.frame.h });
  }
  // 箱の角を、ダクトの箱と同じ並び（x の小さい側の4つを一回り、大きい側の4つを一回り）にする
  const buildings: Building3D[] = buildingElements(doc).filter((el) => layerById.get(el.layerId)?.visible !== false)
    .map((el) => ({ id: el.id, kind: el.kind, corners: [0, 2, 6, 4, 1, 3, 7, 5].map((i) => el.corners[i]!) }));
  const flat: number[] = [], underlay: number[] = [];
  for (const e of Object.values(doc.entities)) {
    if (e.kind === 'text') continue;
    const l = layerById.get(e.layerId);
    if (!l?.visible) continue;
    const out = isUnderlay(l.name) ? underlay : flat;
    for (const [a, b] of entitySegments(e)) out.push(a.x, a.y, b.x, b.y);
  }
  return { pipes, fittings, ducts, buildings, flat: Float64Array.from(flat), underlay: Float64Array.from(underlay) };
}

/** 見せる物すべての囲み（何も無ければ null） */
export function sceneBounds(s: Scene3D): Bounds3D | null {
  const b = { minX: Infinity, minY: Infinity, minZ: Infinity, maxX: -Infinity, maxY: -Infinity, maxZ: -Infinity };
  const add = (x: number, y: number, z: number) => {
    if (x < b.minX) b.minX = x; if (x > b.maxX) b.maxX = x;
    if (y < b.minY) b.minY = y; if (y > b.maxY) b.maxY = y;
    if (z < b.minZ) b.minZ = z; if (z > b.maxZ) b.maxZ = z;
  };
  for (const p of s.pipes) { add(p.a.x, p.a.y, p.a.z); add(p.b.x, p.b.y, p.b.z); }
  for (const f of s.fittings) add(f.at.x, f.at.y, f.at.z);
  for (const d of s.ducts) for (const p of ductCorners(d)) add(p.x, p.y, p.z);
  for (const bl of s.buildings ?? []) for (const p of bl.corners) add(p.x, p.y, p.z);
  for (const arr of [s.flat, s.underlay]) for (let i = 0; i < arr.length; i += 2) add(arr[i]!, arr[i + 1]!, 0);
  return Number.isFinite(b.minX) ? b : null;
}

/** 囲みの真ん中から角までの長さ（寄る・離れるの限りに使う） */
export const boundsRadius = (b: Bounds3D) => Math.max(500, Math.hypot(b.maxX - b.minX, b.maxY - b.minY, b.maxZ - b.minZ) / 2);

/** 全体が画面に収まるカメラ（向きは指定がなければはじめの向き） */
export function fitCamera(b: Bounds3D, _vp: Viewport, yaw = DEFAULT_YAW, pitch = DEFAULT_PITCH): Camera3D {
  // 囲みを包む球が、見える角度（短い辺の向き）に収まる距離。少しすき間を空ける
  const r = boundsRadius(b);
  return {
    yaw, pitch, dist: (r / Math.sin(FOV / 2)) * 1.05,
    target: { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2, z: (b.minZ + b.maxZ) / 2 },
  };
}

/** 回す（横は何周でも。見下ろす角度は限りの中） */
export function orbit(cam: Camera3D, dYaw: number, dPitch: number): Camera3D {
  const T = Math.PI * 2;
  return { ...cam, yaw: (((cam.yaw + dYaw) % T) + T) % T, pitch: Math.min(MAX_PITCH, Math.max(MIN_PITCH, cam.pitch + dPitch)) };
}

/** 寄る（factor < 1）・離れる（factor > 1）。radius は図面の大きさ（boundsRadius） */
export function zoomCamera(cam: Camera3D, factor: number, radius: number): Camera3D {
  const min = Math.max(100, radius * 0.02), max = radius * 20 + 10000;
  return { ...cam, dist: Math.min(max, Math.max(min, cam.dist * factor)) };
}

/** カメラの計算に毎回使う値をまとめる */
function basis(cam: Camera3D, vp: Viewport) {
  return {
    cy: Math.cos(cam.yaw), sy: Math.sin(cam.yaw), cp: Math.cos(cam.pitch), sp: Math.sin(cam.pitch),
    f: Math.min(vp.w, vp.h) / 2 / Math.tan(FOV / 2), cx: vp.w / 2, cz: vp.h / 2,
    tx: cam.target.x, ty: cam.target.y, tz: cam.target.z, dist: cam.dist,
    near: Math.max(10, cam.dist * 0.05), // これより近い（カメラの後ろも含む）所は描かない
  };
}
type Basis = ReturnType<typeof basis>;

/** カメラから見た座標：右・上・奥（奥はカメラからの距離） */
function toCam(k: Basis, x: number, y: number, z: number, out: Float64Array, o: number) {
  const px = x - k.tx, py = y - k.ty, pz = z - k.tz;
  const ry = k.sy * px + k.cy * py;
  out[o] = k.cy * px - k.sy * py;
  out[o + 1] = k.cp * pz + k.sp * ry;
  out[o + 2] = k.cp * ry - k.sp * pz + k.dist;
}

/**
 * 1 点を画面に写す。depth はカメラからの奥行き（mm）、scale はその深さで 1mm が何 px か。
 * depth が小さい（カメラの後ろ）時の x・y は意味がない
 */
export function projectPoint(cam: Camera3D, vp: Viewport, p: Vec3): { x: number; y: number; depth: number; scale: number } {
  const k = basis(cam, vp);
  const c = new Float64Array(3);
  toCam(k, p.x, p.y, p.z, c, 0);
  const s = k.f / c[2]!;
  return { x: k.cx + c[0]! * s, y: k.cz - c[1]! * s, depth: c[2]!, scale: s };
}

/** 線分をカメラの手前の面で切る。全部後ろなら false。c は [右,上,奥] × 2 */
function clipNear(c: Float64Array, near: number): boolean {
  const da = c[2]!, db = c[5]!;
  if (da < near && db < near) return false;
  if (da < near || db < near) {
    const t = (near - da) / (db - da); // a から b へ、奥がちょうど near になる所
    const x = c[0]! + (c[3]! - c[0]!) * t, y = c[1]! + (c[4]! - c[1]!) * t;
    if (da < near) { c[0] = x; c[1] = y; c[2] = near; } else { c[3] = x; c[4] = y; c[5] = near; }
  }
  return true;
}

/** ダクトの箱の8つの角（始まりの側の4つ、終わりの側の4つ。順は 左下・右下・右上・左上） */
export function ductCorners(d: Duct3D): Vec3[] {
  const dx = d.b.x - d.a.x, dy = d.b.y - d.a.y, L = Math.hypot(dx, dy) || 1;
  const w = d.wd ?? { x: -dy / L, y: dx / L, z: 0 }, h = d.hd ?? { x: 0, y: 0, z: 1 }, hw = d.w / 2, hh = d.h / 2;
  const out: Vec3[] = [];
  for (const p of [d.a, d.b]) for (const [s, t] of [[1, -1], [-1, -1], [-1, 1], [1, 1]] as const) {
    out.push({ x: p.x + w.x * hw * s + h.x * hh * t, y: p.y + w.y * hw * s + h.y * hh * t, z: p.z + w.z * hw * s + h.z * hh * t });
  }
  return out;
}

/** 管と継手を画面に写し、奥の物から順に並べる（手前の物を後から描けば、手前が奥を隠す） */
export function projectScene(scene: Scene3D, cam: Camera3D, vp: Viewport): Projected3D[] {
  const k = basis(cam, vp);
  const c = new Float64Array(6);
  const out: Projected3D[] = [];
  for (const p of scene.pipes) {
    toCam(k, p.a.x, p.a.y, p.a.z, c, 0);
    toCam(k, p.b.x, p.b.y, p.b.z, c, 3);
    if (!clipNear(c, k.near)) continue;
    const sa = k.f / c[2]!, sb = k.f / c[5]!;
    out.push({
      type: 'pipe', id: p.id, kind: p.kind, label: p.label,
      ax: k.cx + c[0]! * sa, ay: k.cz - c[1]! * sa, bx: k.cx + c[3]! * sb, by: k.cz - c[4]! * sb,
      wa: p.od * sa, wb: p.od * sb, depth: (c[2]! + c[5]!) / 2,
    });
  }
  for (const f of scene.fittings) {
    toCam(k, f.at.x, f.at.y, f.at.z, c, 0);
    if (c[2]! < k.near) continue;
    const s = k.f / c[2]!;
    // 継手は管の端と同じ所にあるので、少し手前として並べる（管に隠れないように）
    out.push({ type: 'fitting', id: f.id, kind: f.kind, x: k.cx + c[0]! * s, y: k.cz - c[1]! * s, r: (f.od / 2) * 1.25 * s, depth: c[2]! - f.od });
  }
  for (const d of scene.ducts) {
    if (d.shape === 'round') {
      toCam(k, d.a.x, d.a.y, d.a.z, c, 0);
      toCam(k, d.b.x, d.b.y, d.b.z, c, 3);
      if (!clipNear(c, k.near)) continue;
      const sa = k.f / c[2]!, sb = k.f / c[5]!;
      out.push({ type: 'duct', id: d.id, label: d.label, depth: (c[2]! + c[5]!) / 2,
        band: { ax: k.cx + c[0]! * sa, ay: k.cz - c[1]! * sa, bx: k.cx + c[3]! * sb, by: k.cz - c[4]! * sb, wa: d.w * sa, wb: d.w * sb } });
      continue;
    }
    // 角ダクト：8つの角を写す（1つでもカメラの後ろなら描かない）
    const box = new Float64Array(16);
    let depth = 0, ok = true;
    ductCorners(d).forEach((p, i) => {
      toCam(k, p.x, p.y, p.z, c, 0);
      if (c[2]! < k.near) { ok = false; return; }
      const s = k.f / c[2]!;
      box[i * 2] = k.cx + c[0]! * s; box[i * 2 + 1] = k.cz - c[1]! * s; depth += c[2]! / 8;
    });
    if (ok) out.push({ type: 'duct', id: d.id, label: d.label, depth, box });
  }
  for (const bl of scene.buildings ?? []) {
    const box = new Float64Array(16);
    let depth = 0, ok = true;
    bl.corners.forEach((p, i) => {
      toCam(k, p.x, p.y, p.z, c, 0);
      if (c[2]! < k.near) { ok = false; return; }
      const s = k.f / c[2]!;
      box[i * 2] = k.cx + c[0]! * s; box[i * 2 + 1] = k.cz - c[1]! * s; depth += c[2]! / 8;
    });
    if (ok) out.push({ type: 'building', id: bl.id, kind: bl.kind, depth, box });
  }
  out.sort((a, b) => b.depth - a.depth);
  return out;
}

/** 床の線分（x1,y1,x2,y2 の並び）を画面の座標にする。カメラの後ろに回った線は NaN */
export function projectFlat(flat: Float64Array, cam: Camera3D, vp: Viewport): Float64Array {
  const k = basis(cam, vp);
  const c = new Float64Array(6);
  const out = new Float64Array(flat.length);
  for (let i = 0; i < flat.length; i += 4) {
    toCam(k, flat[i]!, flat[i + 1]!, 0, c, 0);
    toCam(k, flat[i + 2]!, flat[i + 3]!, 0, c, 3);
    if (!clipNear(c, k.near)) { out[i] = out[i + 1] = out[i + 2] = out[i + 3] = NaN; continue; }
    const sa = k.f / c[2]!, sb = k.f / c[5]!;
    out[i] = k.cx + c[0]! * sa; out[i + 1] = k.cz - c[1]! * sa;
    out[i + 2] = k.cx + c[3]! * sb; out[i + 3] = k.cz - c[4]! * sb;
  }
  return out;
}

/** 図面の X・Y・Z の向きが、画面でどちらを向くか（長さ 1 以下。画面の下が +y）。向きの印に使う */
export function axisDirs(cam: Camera3D): Record<'x' | 'y' | 'z', { x: number; y: number }> {
  const cy = Math.cos(cam.yaw), sy = Math.sin(cam.yaw), cp = Math.cos(cam.pitch), sp = Math.sin(cam.pitch);
  return { x: { x: cy, y: -sp * sy }, y: { x: -sy, y: -sp * cy }, z: { x: 0, y: -cp } };
}
