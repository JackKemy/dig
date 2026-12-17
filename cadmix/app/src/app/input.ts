import type { Vec2 } from '../core/types';
import type { Seg, SegOwner } from '../core/geom';

export type SnapOptions = { grid?: number; last?: Vec2; angleStep?: number };

/** 点をスナップする：前の点から決まった角度の方向にそろえ、長さ（または位置）をグリッドに合わせる */
export function snapPoint(p: Vec2, o: SnapOptions): Vec2 {
  if (o.last && o.angleStep) {
    const dx = p.x - o.last.x, dy = p.y - o.last.y;
    const step = (o.angleStep * Math.PI) / 180;
    const ang = Math.round(Math.atan2(dy, dx) / step) * step;
    let len = Math.hypot(dx, dy) * Math.cos(Math.atan2(dy, dx) - ang);
    if (o.grid) len = Math.round(len / o.grid) * o.grid;
    const r = { x: o.last.x + Math.cos(ang) * len, y: o.last.y + Math.sin(ang) * len };
    return { x: clean(r.x), y: clean(r.y) };
  }
  if (o.grid) return { x: clean(Math.round(p.x / o.grid) * o.grid), y: clean(Math.round(p.y / o.grid) * o.grid) };
  return p;
}
const clean = (v: number) => { const r = Math.round(v * 1e6) / 1e6; return r === 0 ? 0 : r; };

/** 全角の数字・記号を半角にする */
const half = (s: string) =>
  s.replace(/[０-９．，－＠＜]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/\s+/g, '');

const NUM = '(-?\\d+(?:\\.\\d+)?)';

/** 命令入力欄の座標を読む：1500,0 ／ @2000,0 ／ @2000<90。読めなければ理由の文を返す */
export function parseCoord(text: string, last?: Vec2): Vec2 | string {
  const t = half(text);
  let m = t.match(new RegExp(`^${NUM},${NUM}$`));
  if (m) return { x: Number(m[1]), y: Number(m[2]) };
  const rel = t.startsWith('@');
  if (rel && !last) return '最初の点は絶対座標（例：1500,0）で入れてください';
  m = t.match(new RegExp(`^@${NUM},${NUM}$`));
  if (m && last) return { x: last.x + Number(m[1]), y: last.y + Number(m[2]) };
  m = t.match(new RegExp(`^@${NUM}<${NUM}$`));
  if (m && last) {
    const a = (Number(m[2]) * Math.PI) / 180, l = Number(m[1]);
    return { x: clean(last.x + Math.cos(a) * l), y: clean(last.y + Math.sin(a) * l) };
  }
  return '座標の形がちがいます（例：1500,0 ／ @2000,0 ／ @2000<90）';
}

/** 高さの入力を読む：z2500 ／ Z=-300 ／ 高さ1500（全角も）。高さでなければ null */
export function parseHeight(text: string): number | null {
  const t = half(text.replace(/[ｚＺ]/g, 'z').replace(/＝/g, '=')).toLowerCase();
  const m = t.match(new RegExp(`^(?:z|高さ)=?${NUM}$`));
  return m ? Number(m[1]) : null;
}

/** 近く（tol 以内）に点があれば、一番近い点を返す（管の端などに合わせる） */
export function snapToPoints(p: Vec2, points: Vec2[], tol: number): Vec2 | null {
  let best: Vec2 | null = null, bd = tol;
  for (const q of points) {
    const d = Math.hypot(p.x - q.x, p.y - q.y);
    if (d <= bd) { best = { x: q.x, y: q.y }; bd = d; }
  }
  return best;
}

/**
 * 管の途中に吸着する（枝を出す時）。カーソルが管の近く（tol 以内）なら管の上の点を返す。
 * 前の点があれば「前の点からの向き（角度スナップ後）」と管が交わる点を優先する（ちょうど 90°・45° の枝になる）
 */
export function snapToSegment(raw: Vec2, snapped: Vec2, last: Vec2 | undefined, segs: [Vec2, Vec2][], tol: number): Vec2 | null {
  let best: { a: Vec2; b: Vec2; d: number } | null = null;
  for (const [a, b] of segs) {
    const L2 = (b.x - a.x) ** 2 + (b.y - a.y) ** 2;
    if (!L2) continue;
    const t = Math.max(0, Math.min(1, ((raw.x - a.x) * (b.x - a.x) + (raw.y - a.y) * (b.y - a.y)) / L2));
    const d = Math.hypot(raw.x - (a.x + t * (b.x - a.x)), raw.y - (a.y + t * (b.y - a.y)));
    if (d <= tol && (!best || d < best.d)) best = { a, b, d };
  }
  if (!best) return null;
  const { a, b } = best;
  if (last) {
    const r = { x: snapped.x - last.x, y: snapped.y - last.y }, e = { x: b.x - a.x, y: b.y - a.y };
    const den = r.x * e.y - r.y * e.x;
    if (Math.abs(den) > 1e-9) {
      const u = ((a.x - last.x) * e.y - (a.y - last.y) * e.x) / den;
      const t = ((a.x - last.x) * r.y - (a.y - last.y) * r.x) / den;
      if (t >= 0 && t <= 1 && u > 0) return { x: clean(last.x + u * r.x), y: clean(last.y + u * r.y) };
    }
  }
  const L2 = e2(a, b);
  const t = ((raw.x - a.x) * (b.x - a.x) + (raw.y - a.y) * (b.y - a.y)) / L2;
  return { x: clean(a.x + t * (b.x - a.x)), y: clean(a.y + t * (b.y - a.y)) };
}
const e2 = (a: Vec2, b: Vec2) => (b.x - a.x) ** 2 + (b.y - a.y) ** 2;

/** 2本の線分の交点（両方の線分の上にある時だけ） */
function segCross(a: Vec2, b: Vec2, c: Vec2, d: Vec2): Vec2 | null {
  const r = { x: b.x - a.x, y: b.y - a.y }, s = { x: d.x - c.x, y: d.y - c.y };
  const den = r.x * s.y - r.y * s.x;
  if (Math.abs(den) < 1e-12) return null;
  const t = ((c.x - a.x) * s.y - (c.y - a.y) * s.x) / den;
  const u = ((c.x - a.x) * r.y - (c.y - a.y) * r.x) / den;
  const E = 1e-9;
  if (t < -E || t > 1 + E || u < -E || u > 1 + E) return null;
  return { x: a.x + t * r.x, y: a.y + t * r.y };
}

/** 直線（a→b をのばした線）と円の交点のうち、p に近い方 */
function lineCircle(a: Vec2, b: Vec2, c: Vec2, r: number, p: Vec2): Vec2 | null {
  const d = { x: b.x - a.x, y: b.y - a.y }, f = { x: a.x - c.x, y: a.y - c.y };
  const A = d.x * d.x + d.y * d.y, B = 2 * (f.x * d.x + f.y * d.y), C = f.x * f.x + f.y * f.y - r * r;
  const disc = B * B - 4 * A * C;
  if (A === 0 || disc < 0) return null;
  const q = Math.sqrt(disc);
  const cands = [(-B - q) / (2 * A), (-B + q) / (2 * A)].map((t) => ({ x: a.x + t * d.x, y: a.y + t * d.y }));
  return cands.sort((u, v) => Math.hypot(u.x - p.x, u.y - p.y) - Math.hypot(v.x - p.x, v.y - p.y))[0]!;
}
/** 2つの円の交点のうち、p に近い方 */
function circleCircle(c1: { c: Vec2; r: number }, c2: { c: Vec2; r: number }, p: Vec2): Vec2 | null {
  const dx = c2.c.x - c1.c.x, dy = c2.c.y - c1.c.y, D = Math.hypot(dx, dy);
  if (D === 0 || D > c1.r + c2.r || D < Math.abs(c1.r - c2.r)) return null;
  const a = (c1.r * c1.r - c2.r * c2.r + D * D) / (2 * D), h = Math.sqrt(Math.max(0, c1.r * c1.r - a * a));
  const m = { x: c1.c.x + (a * dx) / D, y: c1.c.y + (a * dy) / D };
  const cands = [{ x: m.x - (h * dy) / D, y: m.y + (h * dx) / D }, { x: m.x + (h * dy) / D, y: m.y - (h * dx) / D }];
  return cands.sort((u, v) => Math.hypot(u.x - p.x, u.y - p.y) - Math.hypot(v.x - p.x, v.y - p.y))[0]!;
}
/** 細かく分けた辺どうしで見つけた交点を、円・円弧の本当の形での交点に直す（直せなければそのまま） */
function exactCross(p: Vec2, s: Seg, t: Seg): Vec2 {
  const cs = s[2]?.circle, ct = t[2]?.circle;
  const q = cs && ct ? circleCircle(cs, ct, p) : cs ? lineCircle(t[0], t[1], cs.c, cs.r, p) : ct ? lineCircle(s[0], s[1], ct.c, ct.r, p) : p;
  // 本当の交点が、見つけた交点から辺の長さほども離れていたら、別の交点なので使わない
  const len = Math.max(Math.hypot(s[1].x - s[0].x, s[1].y - s[0].y), Math.hypot(t[1].x - t[0].x, t[1].y - t[0].y));
  return q && Math.hypot(q.x - p.x, q.y - p.y) <= len ? q : p;
}
const sameOwner = (a?: SegOwner, b?: SegOwner) => !!a && !!b && a.id === b.id;

/** 近く（tol 以内）にある線どうしの交点で、一番近い物に吸着する。同じ図形の辺どうし（円を分けた辺の継ぎ目など）は交点にしない */
export function snapIntersection(raw: Vec2, segs: readonly Seg[], tol: number): Vec2 | null {
  const near = segs.filter(([a, b]) => distSeg(raw, a, b) <= tol);
  let best: Vec2 | null = null, bd = tol;
  for (let i = 0; i < near.length; i++) {
    for (let j = i + 1; j < near.length; j++) {
      const s = near[i]!, t = near[j]!;
      if (sameOwner(s[2], t[2])) continue;
      const x = segCross(s[0], s[1], t[0], t[1]);
      if (!x) continue;
      const p = exactCross(x, s, t);
      const d = Math.hypot(p.x - raw.x, p.y - raw.y);
      if (d <= bd) { best = p; bd = d; }
    }
  }
  return best && { x: clean(best.x), y: clean(best.y) };
}

/** 前の点から線へ下ろした垂線の足に吸着する（足が線の上にあり、カーソルから tol 以内の時） */
export function snapPerpendicular(raw: Vec2, last: Vec2, segs: readonly Seg[], tol: number): Vec2 | null {
  let best: Vec2 | null = null, bd = tol;
  for (const [a, b] of segs) {
    const L2 = e2(a, b);
    if (!L2) continue;
    const t = ((last.x - a.x) * (b.x - a.x) + (last.y - a.y) * (b.y - a.y)) / L2;
    if (t < 0 || t > 1) continue;
    const f = { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) };
    if (Math.hypot(f.x - last.x, f.y - last.y) < 1e-9) continue; // 前の点が線の上
    const d = Math.hypot(f.x - raw.x, f.y - raw.y);
    if (d <= bd) { best = f; bd = d; }
  }
  return best && { x: clean(best.x), y: clean(best.y) };
}

function distSeg(p: Vec2, a: Vec2, b: Vec2): number {
  const L2 = e2(a, b);
  const t = L2 ? Math.max(0, Math.min(1, ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / L2)) : 0;
  return Math.hypot(p.x - (a.x + t * (b.x - a.x)), p.y - (a.y + t * (b.y - a.y)));
}
