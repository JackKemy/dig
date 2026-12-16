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

/** 点と線分の距離（クリックした管を探す時に使う） */
export function distToSegment(p: Vec2, a: Vec2, b: Vec2): number {
  const ab = sub(b, a), ap = sub(p, a);
  const L = ab.x * ab.x + ab.y * ab.y;
  const t = L === 0 ? 0 : Math.max(0, Math.min(1, (ap.x * ab.x + ap.y * ab.y) / L));
  return Math.hypot(p.x - (a.x + t * ab.x), p.y - (a.y + t * ab.y));
}
