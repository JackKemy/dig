import type { Vec2, Vec3 } from './types';
import { TOL } from './catalog';

export const sub = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, y: a.y - b.y });
export const len2 = (v: Vec2) => Math.hypot(v.x, v.y);
export const dist3 = (a: Vec3, b: Vec3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
export const samePoint2 = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y) <= TOL;
export const samePoint3 = (a: Vec3, b: Vec3) => dist3(a, b) <= TOL;

/** 進む向きが何度曲がるか（0〜180°） */
export function turnAngleDeg(a: Vec2, b: Vec2, c: Vec2): number {
  const u = sub(b, a), v = sub(c, b);
  const cos = (u.x * v.x + u.y * v.y) / (len2(u) * len2(v));
  return (Math.acos(Math.max(-1, Math.min(1, cos))) * 180) / Math.PI;
}

/** 3次元で進む向きが何度曲がるか（0〜180°）。立て管との角も測れる */
export function turnAngle3(a: Vec3, b: Vec3, c: Vec3): number {
  const u = { x: b.x - a.x, y: b.y - a.y, z: b.z - a.z }, v = { x: c.x - b.x, y: c.y - b.y, z: c.z - b.z };
  const cos = (u.x * v.x + u.y * v.y + u.z * v.z) / (Math.hypot(u.x, u.y, u.z) * Math.hypot(v.x, v.y, v.z));
  return (Math.acos(Math.max(-1, Math.min(1, cos))) * 180) / Math.PI;
}

/** 排水の勾配ぐらいの傾き（1/10 まで）は、継手を決める時に「水平」とみなす */
export const SLOPE_AS_FLAT = 0.1;
/** 2本の管の向きの間の角（0〜180°）。どちらも水平に近い（勾配の分だけ傾いた）時は、平面の上の角で測る。
 *  勾配の付いた管の端から平らな管を続けても、まっすぐ・90° と分かるようにするため */
export function pipeAngle(u: Vec3, v: Vec3): number {
  const hu = Math.hypot(u.x, u.y), hv = Math.hypot(v.x, v.y);
  const flat = (h: number, z: number) => h > TOL && Math.abs(z) <= SLOPE_AS_FLAT * h;
  const [a, b] = flat(hu, u.z) && flat(hv, v.z) ? [{ ...u, z: 0 }, { ...v, z: 0 }] : [u, v];
  const cos = (a.x * b.x + a.y * b.y + a.z * b.z) / (Math.hypot(a.x, a.y, a.z) * Math.hypot(b.x, b.y, b.z));
  return (Math.acos(Math.max(-1, Math.min(1, cos))) * 180) / Math.PI;
}

/** 点と線分の距離（クリックした管を探す時に使う） */
export function distToSegment(p: Vec2, a: Vec2, b: Vec2): number {
  const ab = sub(b, a), ap = sub(p, a);
  const L = ab.x * ab.x + ab.y * ab.y;
  const t = L === 0 ? 0 : Math.max(0, Math.min(1, (ap.x * ab.x + ap.y * ab.y) / L));
  return Math.hypot(p.x - (a.x + t * ab.x), p.y - (a.y + t * ab.y));
}

/** 吸着に使う線分。3つ目は持ち主（同じ図形の辺どうしは交点にしない。円・円弧なら本当の形） */
export type SegOwner = { id: string; circle?: { c: Vec2; r: number } };
export type Seg = [a: Vec2, b: Vec2, owner?: SegOwner];

export type Box = { minX: number; minY: number; maxX: number; maxY: number };
/** 点の囲み。点がとても多くても止まらないよう、1つずつ見る（Math.min(...) は数十万個で呼び出しの深さの上限に当たる） */
export const boxOf = (pts: Vec2[]): Box => {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of pts) {
    if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y;
  }
  return { minX, minY, maxX, maxY };
};
export const boxInside = (inner: Box, outer: Box) =>
  inner.minX >= outer.minX && inner.maxX <= outer.maxX && inner.minY >= outer.minY && inner.maxY <= outer.maxY;
export const boxOverlap = (a: Box, b: Box) => a.minX <= b.maxX && a.maxX >= b.minX && a.minY <= b.maxY && a.maxY >= b.minY;
export const pointInBox = (p: Vec2, b: Box) => p.x >= b.minX && p.x <= b.maxX && p.y >= b.minY && p.y <= b.maxY;

function segsCross(a: Vec2, b: Vec2, c: Vec2, d: Vec2): boolean {
  const o = (p: Vec2, q: Vec2, r: Vec2) => Math.sign((q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x));
  const o1 = o(a, b, c), o2 = o(a, b, d), o3 = o(c, d, a), o4 = o(c, d, b);
  if (o1 !== o2 && o3 !== o4) return true;
  const on = (p: Vec2, q: Vec2, r: Vec2) => Math.min(p.x, q.x) <= r.x && r.x <= Math.max(p.x, q.x) && Math.min(p.y, q.y) <= r.y && r.y <= Math.max(p.y, q.y);
  return (o1 === 0 && on(a, b, c)) || (o2 === 0 && on(a, b, d)) || (o3 === 0 && on(c, d, a)) || (o4 === 0 && on(c, d, b));
}

/** 線分が四角に触れているか（交差選択で使う） */
export function segmentTouchesBox(a: Vec2, b: Vec2, box: Box): boolean {
  if (pointInBox(a, box) || pointInBox(b, box)) return true;
  const c = [{ x: box.minX, y: box.minY }, { x: box.maxX, y: box.minY }, { x: box.maxX, y: box.maxY }, { x: box.minX, y: box.maxY }];
  for (let i = 0; i < 4; i++) if (segsCross(a, b, c[i]!, c[(i + 1) % 4]!)) return true;
  return false;
}

/** 回転（反時計回り、ラジアン） */
export function rotatePoint<T extends Vec2>(p: T, center: Vec2, ang: number): T {
  const c = Math.cos(ang), s = Math.sin(ang);
  const dx = p.x - center.x, dy = p.y - center.y;
  const r = (v: number) => (Math.abs(v - Math.round(v)) < 1e-9 ? Math.round(v) : v); // 90°回転の誤差を消す
  return { ...p, x: r(center.x + dx * c - dy * s), y: r(center.y + dx * s + dy * c) };
}

/** 角度 t が start→end（反時計回り）の間にあるか */
export function angleInArc(t: number, start: number, end: number): boolean {
  const TAU = Math.PI * 2;
  const norm = (v: number) => ((v % TAU) + TAU) % TAU;
  const span = norm(end - start);
  return norm(t - start) <= (span === 0 ? TAU : span);
}

/**
 * 3点（始まり→途中→終わり）を通る円弧。円弧はいつも反時計回り（start→end、end>start）で持つので、
 * 時計回りに描いた時は始まりと終わりを入れかえる。3点が一直線・同じ点なら null
 */
export function arcFrom3(p1: Vec2, p2: Vec2, p3: Vec2): { c: Vec2; r: number; start: number; end: number } | null {
  const d = 2 * (p1.x * (p2.y - p3.y) + p2.x * (p3.y - p1.y) + p3.x * (p1.y - p2.y));
  const scale = Math.max(Math.hypot(p2.x - p1.x, p2.y - p1.y), Math.hypot(p3.x - p2.x, p3.y - p2.y), Math.hypot(p3.x - p1.x, p3.y - p1.y));
  if (!scale || Math.abs(d) <= 1e-9 * scale * scale) return null;
  const s1 = p1.x ** 2 + p1.y ** 2, s2 = p2.x ** 2 + p2.y ** 2, s3 = p3.x ** 2 + p3.y ** 2;
  const c = { x: (s1 * (p2.y - p3.y) + s2 * (p3.y - p1.y) + s3 * (p1.y - p2.y)) / d, y: (s1 * (p3.x - p2.x) + s2 * (p1.x - p3.x) + s3 * (p2.x - p1.x)) / d };
  const r = Math.hypot(p1.x - c.x, p1.y - c.y);
  const ang = (p: Vec2) => { const t = Math.atan2(p.y - c.y, p.x - c.x); return t < 0 ? t + 2 * Math.PI : t; };
  const ccw = (p2.x - p1.x) * (p3.y - p2.y) - (p2.y - p1.y) * (p3.x - p2.x) > 0;
  const start = ang(ccw ? p1 : p3);
  let end = ang(ccw ? p3 : p1);
  if (end <= start) end += 2 * Math.PI;
  return { c, r, start, end };
}
