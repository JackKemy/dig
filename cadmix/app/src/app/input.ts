import type { Vec2 } from '../core/types';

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
