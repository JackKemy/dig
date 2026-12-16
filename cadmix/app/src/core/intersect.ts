// 交点の計算（トリミング・伸ばすで使う）
import type { CadmixDocument, Entity, Vec2 } from './types';
import { angleInArc } from './geom';
import { layerOf } from './layers';
import { isRiser } from './pipe';

const EPS = 1e-9;
const clean = (v: number) => { const r = Math.round(v * 1e6) / 1e6; return r === 0 ? 0 : r; };

/** 線分 a-b と c-d の交点（無ければ null。端どうしが触れるのも交点） */
export function segSeg(a: Vec2, b: Vec2, c: Vec2, d: Vec2): Vec2 | null {
  const r = lineSeg(a, b, c, d);
  if (r === null || r < -EPS || r > 1 + EPS) return null;
  return { x: clean(a.x + r * (b.x - a.x)), y: clean(a.y + r * (b.y - a.y)) };
}

/** 線分 a-b と円（中心 c、半径 r）の交点 */
export function segCircle(a: Vec2, b: Vec2, c: Vec2, r: number): Vec2[] {
  return lineCircle(a, b, c, r).filter((t) => t >= -EPS && t <= 1 + EPS).map((t) => ({ x: clean(a.x + t * (b.x - a.x)), y: clean(a.y + t * (b.y - a.y)) }));
}

/** 直線 a→b（どこまでも続く）が、線分 c-d と交わる位置 t（a=0, b=1）。交わらなければ null */
function lineSeg(a: Vec2, b: Vec2, c: Vec2, d: Vec2): number | null {
  const r = { x: b.x - a.x, y: b.y - a.y }, s = { x: d.x - c.x, y: d.y - c.y };
  const den = r.x * s.y - r.y * s.x;
  if (Math.abs(den) < EPS) return null; // 平行
  const t = ((c.x - a.x) * s.y - (c.y - a.y) * s.x) / den;
  const u = ((c.x - a.x) * r.y - (c.y - a.y) * r.x) / den;
  return u >= -EPS && u <= 1 + EPS ? t : null;
}

/** 直線 a→b が円と交わる位置 t の一覧 */
function lineCircle(a: Vec2, b: Vec2, c: Vec2, r: number): number[] {
  const dx = b.x - a.x, dy = b.y - a.y, fx = a.x - c.x, fy = a.y - c.y;
  const A = dx * dx + dy * dy, B = 2 * (fx * dx + fy * dy), C = fx * fx + fy * fy - r * r;
  const disc = B * B - 4 * A * C;
  if (A < EPS || disc < 0) return [];
  const q = Math.sqrt(disc);
  return disc === 0 ? [-B / (2 * A)] : [(-B - q) / (2 * A), (-B + q) / (2 * A)];
}

function entityTs(a: Vec2, b: Vec2, e: Entity): number[] {
  const segs = (pts: Vec2[], closed: boolean) => {
    const out: number[] = [];
    for (let i = 0; i < pts.length - 1; i++) { const t = lineSeg(a, b, pts[i]!, pts[i + 1]!); if (t !== null) out.push(t); }
    if (closed && pts.length > 2) { const t = lineSeg(a, b, pts[pts.length - 1]!, pts[0]!); if (t !== null) out.push(t); }
    return out;
  };
  switch (e.kind) {
    case 'line': return segs([e.a, e.b], false);
    case 'polyline': return segs(e.pts, e.closed);
    case 'circle': return lineCircle(a, b, e.c, e.r);
    case 'arc': return lineCircle(a, b, e.c, e.r).filter((t) => angleInArc(Math.atan2(a.y + t * (b.y - a.y) - e.c.y, a.x + t * (b.x - a.x) - e.c.x), e.start, e.end));
    default: return []; // 文字・寸法は境界にしない
  }
}

/**
 * 線 lineId（どこまでも続く直線として）が、ほかの表示中の図形・配管と交わる位置 t の一覧（a=0, b=1）。
 * ロックしたレイヤー（下図の壁など）も境界になる。同じ位置は1つにまとめる
 */
export function lineCrossings(doc: CadmixDocument, lineId: string): number[] {
  const L = doc.entities[lineId];
  if (!L || L.kind !== 'line') return [];
  const out: number[] = [];
  for (const e of Object.values(doc.entities)) {
    if (e.id === lineId || layerOf(doc, e.id)?.visible === false) continue;
    out.push(...entityTs(L.a, L.b, e));
  }
  for (const m of Object.values(doc.mep)) {
    if (m.kind !== 'segment' || isRiser(m) || layerOf(doc, m.id)?.visible === false) continue;
    const t = lineSeg(L.a, L.b, m.start, m.end);
    if (t !== null) out.push(t);
  }
  const sorted = out.map((t) => Math.round(t * 1e9) / 1e9).sort((x, y) => x - y);
  return sorted.filter((t, i) => i === 0 || t - sorted[i - 1]! > 1e-9);
}
