import type { CadmixDocument, Entity, Vec2 } from './types';
import { TOL } from './catalog';
import { angleInArc, boxOf, distToSegment, type Box } from './geom';
import { newId } from './ids';
import { Draft } from './draft';

type DistOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
/** 足す時の形：id は自動、sheetId は省くと1枚目の図面 */
export type EntityInput = DistOmit<Entity, 'id' | 'sheetId'> & { sheetId?: string };

/** 図形1つの問題（なければ null）。validate と addEntity で同じ決まりを使う */
export function entityProblem(e: Entity): string | null {
  switch (e.kind) {
    case 'line': case 'dim':
      return Math.hypot(e.a.x - e.b.x, e.a.y - e.b.y) <= TOL ? '線の長さが0です' : null;
    case 'circle': case 'arc':
      return e.r > TOL ? null : '円の半径は0より大きくしてください';
    case 'polyline':
      return e.pts.length >= 2 ? null : '折れ線には2つ以上の点が必要です';
    case 'text':
      if (!e.text.trim()) return '文字が空です';
      return e.height > 0 ? null : '文字の高さは0より大きくしてください';
    case 'adim': {
      if (!(e.r > TOL)) return '寸法の弧の半径は0より大きくしてください';
      if (Math.hypot(e.a.x - e.c.x, e.a.y - e.c.y) <= TOL || Math.hypot(e.b.x - e.c.x, e.b.y - e.c.y) <= TOL) return '角度を測る向きが決まりません';
      const s = adimSweep(e);
      return s > 1e-9 && s < 2 * Math.PI - 1e-9 ? null : '角度が0です';
    }
    case 'rdim':
      return e.r > TOL ? null : '円の半径は0より大きくしてください';
  }
}

const angOf = (c: Vec2, p: Vec2) => Math.atan2(p.y - c.y, p.x - c.x);
/** 角度の寸法の角（ラジアン、0〜2π）：c→a から反時計回りに c→b まで */
function adimSweep(e: Extract<Entity, { kind: 'adim' }>): number {
  const s = angOf(e.c, e.b) - angOf(e.c, e.a);
  return ((s % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
}
/** 角度の文字：小数1けたまで（.0 は付けない） */
const degText = (rad: number) => `${String(Math.round((rad * 180) / Math.PI * 10) / 10)}°`;
/** 文字が逆さにならない向き */
const upright = (ang: number) => {
  let a = ((ang % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  if (a > Math.PI / 2 + 1e-9 && a <= (3 * Math.PI) / 2 + 1e-9) a -= Math.PI;
  return a > Math.PI ? a - 2 * Math.PI : a;
};

export type DimLabel = { at: Vec2; text: string; angle: number };
/**
 * 寸法を、線・円弧と、真ん中にそろえる文字（label）に分ける。描画・印刷・DXF・JWW で同じ形を使う。
 * 寸法でない図形はそのまま（label なし）
 */
export function explodeDim(e: Entity, height: number): { parts: Entity[]; label?: DimLabel } {
  const stub = { id: e.id, layerId: e.layerId, sheetId: e.sheetId };
  const gap = height * 0.4;
  switch (e.kind) {
    case 'dim': {
      const [p, q] = dimLine(e);
      return {
        parts: [{ ...stub, kind: 'line', a: p, b: q }, { ...stub, kind: 'line', a: e.a, b: p }, { ...stub, kind: 'line', a: e.b, b: q }],
        label: dimLabel(e, height),
      };
    }
    case 'adim': {
      const a0 = angOf(e.c, e.a), sweep = adimSweep(e);
      const parts: Entity[] = [{ ...stub, kind: 'arc', c: { ...e.c }, r: e.r, start: a0, end: a0 + sweep }];
      // 測る線が弧まで届いていない時は、補助の線を弧まで伸ばす
      for (const [p, t] of [[e.a, a0], [e.b, a0 + sweep]] as const) {
        const d = Math.hypot(p.x - e.c.x, p.y - e.c.y);
        if (d < e.r - TOL) parts.push({ ...stub, kind: 'line', a: { ...p }, b: { x: e.c.x + e.r * Math.cos(t), y: e.c.y + e.r * Math.sin(t) } });
      }
      const mid = a0 + sweep / 2, rr = e.r + gap;
      return { parts, label: { at: { x: e.c.x + rr * Math.cos(mid), y: e.c.y + rr * Math.sin(mid) }, text: degText(sweep), angle: upright(mid - Math.PI / 2) } };
    }
    case 'rdim': {
      const u = { x: Math.cos(e.angle), y: Math.sin(e.angle) };
      const tip = { x: e.c.x + u.x * e.r, y: e.c.y + u.y * e.r };
      const from = e.diameter ? { x: e.c.x - u.x * e.r, y: e.c.y - u.y * e.r } : { ...e.c };
      const midT = e.diameter ? e.r / 2 : e.r / 2;
      const ang = upright(e.angle);
      const n = { x: -Math.sin(ang), y: Math.cos(ang) };
      const m = { x: e.c.x + u.x * midT + n.x * gap, y: e.c.y + u.y * midT + n.y * gap };
      const value = String(Math.round((e.diameter ? e.r * 2 : e.r) * 10) / 10);
      return { parts: [{ ...stub, kind: 'line', a: from, b: tip }], label: { at: m, text: `${e.diameter ? 'φ' : 'R'}${value}`, angle: ang } };
    }
    default: return { parts: [e] };
  }
}

/** 新しい線などを描く既定のレイヤー（「作図」）。無ければロックされていない最初のレイヤー */
export function drawLayerId(doc: CadmixDocument): string {
  const sysLayers = new Set(doc.systems.map((s) => s.layerId));
  return (doc.layers.find((l) => l.name === '作図') ?? doc.layers.find((l) => !l.locked && !sysLayers.has(l.id)) ?? doc.layers[0]!).id;
}

export function addEntity(doc: CadmixDocument, input: EntityInput): { doc: CadmixDocument; id: string } {
  const layer = doc.layers.find((l) => l.id === input.layerId);
  if (!layer) throw new Error('レイヤーがありません');
  if (layer.locked) throw new Error(`レイヤー「${layer.name}」はロックされているので描けません`);
  const e = { ...structuredClone(input), id: newId(), sheetId: input.sheetId ?? doc.sheets[0]!.id } as Entity;
  const bad = entityProblem(e);
  if (bad) throw new Error(bad);
  const d = new Draft(doc);
  d.addEnt(e);
  return { doc: d.done(), id: e.id };
}

/** 寸法の線の位置（寸法線の両端）。a→b の左側に offset 離す */
export function dimLine(e: Extract<Entity, { kind: 'dim' }>): [Vec2, Vec2] {
  const L = Math.hypot(e.b.x - e.a.x, e.b.y - e.a.y) || 1;
  const nx = -(e.b.y - e.a.y) / L, ny = (e.b.x - e.a.x) / L;
  return [{ x: e.a.x + nx * e.offset, y: e.a.y + ny * e.offset }, { x: e.b.x + nx * e.offset, y: e.b.y + ny * e.offset }];
}

/** 文字の囲み（だいたい。全角1文字＝高さ×1、半角＝×0.6 として幅を見積もる） */
export function textCorners(e: Extract<Entity, { kind: 'text' }>): Vec2[] {
  let w = 0;
  for (const ch of e.text) w += /[\x20-\x7e]/.test(ch) ? 0.6 : 1;
  w *= e.height;
  const c = Math.cos(e.angle), s = Math.sin(e.angle);
  return [[0, 0], [w, 0], [w, e.height], [0, e.height]].map(([x, y]) => ({ x: e.at.x + x! * c - y! * s, y: e.at.y + x! * s + y! * c }));
}

/** 図形を表す線分の集まり（選ぶ・交差を調べる時に使う）。円は細かい折れ線にする */
export function entitySegments(e: Entity): [Vec2, Vec2][] {
  const ring = (pts: Vec2[], closed: boolean) => {
    const out: [Vec2, Vec2][] = [];
    for (let i = 0; i < pts.length - 1; i++) out.push([pts[i]!, pts[i + 1]!]);
    if (closed && pts.length > 2) out.push([pts[pts.length - 1]!, pts[0]!]);
    return out;
  };
  switch (e.kind) {
    case 'line': return [[e.a, e.b]];
    case 'polyline': return ring(e.pts, e.closed);
    case 'dim': { const [p, q] = dimLine(e); return [[p, q], [e.a, p], [e.b, q]]; }
    case 'adim': case 'rdim': return explodeDim(e, 0).parts.flatMap(entitySegments);
    case 'text': return ring(textCorners(e), true);
    case 'circle': case 'arc': {
      const full = e.kind === 'circle';
      const a0 = full ? 0 : e.start;
      let span = full ? Math.PI * 2 : (((e.end - e.start) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
      if (span === 0) span = Math.PI * 2;
      const n = Math.max(8, Math.ceil(span / (Math.PI / 32)));
      const pts: Vec2[] = [];
      for (let i = 0; i <= n; i++) { const t = a0 + (span * i) / n; pts.push({ x: e.c.x + e.r * Math.cos(t), y: e.c.y + e.r * Math.sin(t) }); }
      return ring(pts, false);
    }
  }
}

export function entityBox(e: Entity): Box {
  return boxOf(entitySegments(e).flat());
}

/** 点から図形までの距離 */
export function distToEntity(p: Vec2, e: Entity): number {
  if (e.kind === 'circle') return Math.abs(Math.hypot(p.x - e.c.x, p.y - e.c.y) - e.r);
  if (e.kind === 'arc') {
    const t = Math.atan2(p.y - e.c.y, p.x - e.c.x);
    if (angleInArc(t, e.start, e.end)) return Math.abs(Math.hypot(p.x - e.c.x, p.y - e.c.y) - e.r);
  }
  if (e.kind === 'text') {
    const b = entityBox(e);
    if (p.x >= b.minX && p.x <= b.maxX && p.y >= b.minY && p.y <= b.maxY) return 0;
  }
  return Math.min(...entitySegments(e).map(([a, b]) => distToSegment(p, a, b)));
}

/** 寸法の文字：長さ（mm、整数）と置く位置・向き（逆さにならない向き） */
export function dimLabel(e: Extract<Entity, { kind: 'dim' }>, height: number): { text: string; at: Vec2; angle: number } {
  const [p, q] = dimLine(e);
  let ang = Math.atan2(q.y - p.y, q.x - p.x);
  if (ang > Math.PI / 2 + 1e-9 || ang <= -Math.PI / 2 + 1e-9) ang += Math.PI;
  const gap = height * 0.4;
  return {
    text: String(Math.round(Math.hypot(e.b.x - e.a.x, e.b.y - e.a.y))),
    at: { x: (p.x + q.x) / 2 - Math.sin(ang) * gap, y: (p.y + q.y) / 2 + Math.cos(ang) * gap },
    angle: ang,
  };
}

/** 図形を別のレイヤーへ移す（配管は系統のレイヤーのまま） */
export function changeLayer(doc: CadmixDocument, ids: string[], layerId: string): CadmixDocument {
  const layer = doc.layers.find((l) => l.id === layerId);
  if (!layer) throw new Error('レイヤーがありません');
  if (layer.locked) throw new Error(`レイヤー「${layer.name}」はロックされています`);
  const d = new Draft(doc);
  for (const id of ids) { const e = d.ent(id); if (e) e.layerId = layerId; }
  return d.done();
}

export function setText(doc: CadmixDocument, id: string, text: string): CadmixDocument {
  if (!text.trim()) throw new Error('文字が空です');
  if (doc.entities[id]?.kind !== 'text') throw new Error('文字ではありません');
  const d = new Draft(doc);
  const e = d.ent(id) as Extract<Entity, { kind: 'text' }>;
  e.text = text;
  return d.done();
}
