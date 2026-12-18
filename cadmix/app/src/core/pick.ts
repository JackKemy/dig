import type { CadmixDocument, Vec2 } from './types';
import { boxInside, boxOf, distToSegment, segmentTouchesBox, type Box, type Seg } from './geom';
import { distToEntity, entitySegments } from './entities';
import { isEditable, layerOf } from './layers';
import { isRiser } from './pipe';
import { OD_MM } from './catalog';
import { ductOutlines } from './duct';

/** クリックした場所に一番近い部材の id（tol mm より遠ければ null）。立て管→継手→管の順に選ぶ */
export function pickElement(doc: CadmixDocument, p: Vec2, tol: number): string | null {
  let best: { id: string; d: number } | null = null;
  for (const e of Object.values(doc.mep)) {
    if (e.kind !== 'segment' || !isRiser(e)) continue;
    const d = Math.hypot(p.x - e.start.x, p.y - e.start.y);
    if (d <= Math.max(tol, (OD_MM[e.size] ?? 0) / 2) && (!best || d < best.d)) best = { id: e.id, d };
  }
  if (best) return best.id;
  for (const e of Object.values(doc.mep)) {
    if (e.kind !== 'fitting') continue;
    const d = Math.hypot(p.x - e.at.x, p.y - e.at.y);
    if (d <= tol * 0.5 && (!best || d < best.d)) best = { id: e.id, d };
  }
  if (best) return best.id;
  for (const e of Object.values(doc.mep)) {
    if (e.kind !== 'segment') continue;
    const d = distToSegment(p, e.start, e.end);
    if (d <= tol && (!best || d < best.d)) best = { id: e.id, d };
  }
  return best?.id ?? null;
}

/** クリックで選ぶ：配管（継手→管）を先に、無ければ図形。隠した・ロックしたレイヤーは選ばない */
export function pickAt(doc: CadmixDocument, p: Vec2, tol: number): string | null {
  const editable = (id: string) => isEditable(doc, id);
  const mepHit = pickElementWhere(doc, p, tol, editable);
  if (mepHit) return mepHit;
  let best: { id: string; d: number } | null = null;
  // ダクト：中心の線から幅の半分（＋クリックの範囲）の中
  for (const e of Object.values(doc.ducts ?? {})) {
    if (e.kind !== 'duct' || !editable(e.id)) continue;
    const d = distToSegment(p, e.start, e.end);
    if (d <= e.width / 2 + tol && (!best || d < best.d)) best = { id: e.id, d };
  }
  if (best) return best.id;
  for (const e of Object.values(doc.entities)) {
    if (!editable(e.id)) continue;
    const d = distToEntity(p, e);
    if (d <= tol && (!best || d < best.d)) best = { id: e.id, d };
  }
  return best?.id ?? null;
}

function pickElementWhere(doc: CadmixDocument, p: Vec2, tol: number, ok: (id: string) => boolean): string | null {
  const filtered = { ...doc, mep: Object.fromEntries(Object.entries(doc.mep).filter(([id]) => ok(id))) };
  return pickElement(filtered, p, tol);
}

/**
 * 四角で選ぶ。a→b が左から右なら「窓選択」（全部入ったものだけ）、
 * 右から左なら「交差選択」（触れたものも）。CAD でよくある決まり。
 */
export function rectSelect(doc: CadmixDocument, a: Vec2, b: Vec2): string[] {
  const box: Box = { minX: Math.min(a.x, b.x), minY: Math.min(a.y, b.y), maxX: Math.max(a.x, b.x), maxY: Math.max(a.y, b.y) };
  const crossing = b.x < a.x;
  const out: string[] = [];
  const test = (id: string, segs: [Vec2, Vec2][]) => {
    if (!isEditable(doc, id) || !segs.length) return;
    const hit = crossing ? segs.some(([p, q]) => segmentTouchesBox(p, q, box)) : boxInside(boxOf(segs.flat()), box);
    if (hit) out.push(id);
  };
  for (const e of Object.values(doc.mep)) test(e.id, e.kind === 'segment' ? [[e.start, e.end]] : [[e.at, e.at]]);
  for (const e of Object.values(doc.entities)) test(e.id, entitySegments(e));
  for (const o of ductOutlines(doc)) test(o.id, o.lines);
  return out;
}

/** 吸着する点：線の端・中点、円や円弧の中心、折れ線の頂点、配管の端と継手 */
export function snapCandidates(doc: CadmixDocument): Vec2[] {
  const out: Vec2[] = [];
  const visible = (id: string) => layerOf(doc, id)?.visible ?? false;
  for (const e of Object.values(doc.mep)) {
    if (!visible(e.id)) continue;
    if (e.kind === 'segment') out.push(e.start, e.end); else out.push(e.at);
  }
  for (const e of Object.values(doc.entities)) {
    if (!visible(e.id)) continue;
    switch (e.kind) {
      case 'line': out.push(e.a, e.b, { x: (e.a.x + e.b.x) / 2, y: (e.a.y + e.b.y) / 2 }); break;
      case 'polyline': out.push(...e.pts); break;
      case 'circle': out.push(e.c); break;
      case 'arc': out.push(e.c, { x: e.c.x + e.r * Math.cos(e.start), y: e.c.y + e.r * Math.sin(e.start) }, { x: e.c.x + e.r * Math.cos(e.end), y: e.c.y + e.r * Math.sin(e.end) }); break;
      case 'dim': out.push(e.a, e.b); break;
      case 'text': out.push(e.at); break;
      case 'adim': case 'rdim': out.push(e.c); break;
    }
  }
  return out.map((p) => ({ x: p.x, y: p.y }));
}

/**
 * 見えている図形と管の線分を、升目（バケツ）に分けておく。カーソルの近くの線だけを速く探すため
 * （下図5万本の上でも、交点・垂線の吸着が重くならないように）
 */
export function segmentIndex(doc: CadmixDocument): { near(p: Vec2, r: number): Seg[] } {
  const all: Seg[] = [];
  const visible = (id: string) => layerOf(doc, id)?.visible ?? false;
  for (const e of Object.values(doc.mep)) if (e.kind === 'segment' && visible(e.id)) all.push([{ x: e.start.x, y: e.start.y }, { x: e.end.x, y: e.end.y }, { id: e.id }]);
  for (const e of Object.values(doc.entities)) {
    // 文字の囲みは本当の線ではないので、交点・垂線には使わない
    if (e.kind === 'text' || !visible(e.id)) continue;
    const owner = { id: e.id, circle: e.kind === 'circle' || e.kind === 'arc' ? { c: e.c, r: e.r } : undefined };
    for (const [a, b] of entitySegments(e)) all.push([a, b, owner]);
  }
  if (!all.length) return { near: () => [] };
  const pts: Vec2[] = [];
  for (const [a, b] of all) pts.push(a, b);
  const box = boxOf(pts);
  const span = Math.max(box.maxX - box.minX, box.maxY - box.minY, 1);
  const cell = Math.max(span / Math.max(1, Math.sqrt(all.length)), 1);
  const buckets = new Map<string, number[]>();
  const key = (i: number, j: number) => `${i},${j}`;
  all.forEach(([a, b], n) => {
    const i0 = Math.floor((Math.min(a.x, b.x) - box.minX) / cell), i1 = Math.floor((Math.max(a.x, b.x) - box.minX) / cell);
    const j0 = Math.floor((Math.min(a.y, b.y) - box.minY) / cell), j1 = Math.floor((Math.max(a.y, b.y) - box.minY) / cell);
    if ((i1 - i0 + 1) * (j1 - j0 + 1) > 4096) { (buckets.get('big') ?? buckets.set('big', []).get('big')!).push(n); return; }
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) { const k = key(i, j); (buckets.get(k) ?? buckets.set(k, []).get(k)!).push(n); }
  });
  return {
    near(p: Vec2, r: number) {
      const seen = new Set<number>(buckets.get('big') ?? []);
      const i0 = Math.floor((p.x - r - box.minX) / cell), i1 = Math.floor((p.x + r - box.minX) / cell);
      const j0 = Math.floor((p.y - r - box.minY) / cell), j1 = Math.floor((p.y + r - box.minY) / cell);
      if ((i1 - i0 + 1) * (j1 - j0 + 1) <= 4096) {
        for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) for (const n of buckets.get(key(i, j)) ?? []) seen.add(n);
      } else all.forEach((_, n) => seen.add(n));
      return [...seen].map((n) => all[n]!).filter(([a, b]) => distToSegment(p, a, b) <= r);
    },
  };
}
