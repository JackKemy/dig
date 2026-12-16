// トリミング（線の一部を切り取る）と伸ばす（線を次の図形まで伸ばす）。今は線だけ
import type { CadmixDocument, Entity, Vec2 } from './types';
import { Draft } from './draft';
import { newId } from './ids';
import { layerOf } from './layers';
import { lineCrossings } from './intersect';

type Line = Extract<Entity, { kind: 'line' }>;
const IN = 1e-6;
const clean = (v: number) => { const r = Math.round(v * 1e6) / 1e6; return r === 0 ? 0 : r; };

function lineOf(doc: CadmixDocument, id: string): Line {
  const e = doc.entities[id];
  if (!e || e.kind !== 'line') throw new Error('今は線だけ切ったり伸ばしたりできます');
  const l = layerOf(doc, id);
  if (l?.locked) throw new Error(`レイヤー「${l.name}」はロックされているので直せません`);
  return e;
}
const at = (e: Line, t: number): Vec2 => ({ x: clean(e.a.x + t * (e.b.x - e.a.x)), y: clean(e.a.y + t * (e.b.y - e.a.y)) });
const paramOf = (e: Line, p: Vec2) => {
  const dx = e.b.x - e.a.x, dy = e.b.y - e.a.y;
  return ((p.x - e.a.x) * dx + (p.y - e.a.y) * dy) / (dx * dx + dy * dy);
};

/** クリックした所 p をはさむ交点の間を消す。端の側なら端まで消す。間を消すと線は2本になる */
export function trimAt(doc: CadmixDocument, lineId: string, p: Vec2): { doc: CadmixDocument; message: string } {
  const e = lineOf(doc, lineId);
  const ts = lineCrossings(doc, lineId).filter((t) => t > IN && t < 1 - IN);
  if (!ts.length) throw new Error('切る所が見つかりません（ほかの線や円と交わっていません）');
  const tc = Math.max(0, Math.min(1, paramOf(e, p)));
  // 交点の真上だと、消す範囲が決まらず長さ0の線ができる（開けなくなるファイルになる）
  if (ts.some((t) => Math.abs(t - tc) <= IN)) throw new Error('交わる点の上ではなく、消したい部分をクリックしてください');
  const lo = Math.max(0, ...ts.filter((t) => t < tc));
  const hi = Math.min(1, ...ts.filter((t) => t > tc));
  const d = new Draft(doc);
  const line = d.ent(lineId) as Line;
  if (lo === 0) line.a = at(e, hi);
  else if (hi === 1) line.b = at(e, lo);
  else {
    line.b = at(e, lo);
    d.addEnt({ ...structuredClone(e), id: newId(), a: at(e, hi), b: { ...e.b } });
  }
  return { doc: d.done(), message: '線を切りました' };
}

/** クリックに近い方の端を、その向きで一番近い図形まで伸ばす */
export function extendAt(doc: CadmixDocument, lineId: string, p: Vec2): { doc: CadmixDocument; message: string } {
  const e = lineOf(doc, lineId);
  const ts = lineCrossings(doc, lineId);
  const nearEnd = paramOf(e, p) >= 0.5 ? 'b' : 'a';
  const cand = nearEnd === 'b' ? ts.filter((t) => t > 1 + IN) : ts.filter((t) => t < -IN);
  if (!cand.length) throw new Error('伸ばす先が見つかりません（その向きに交わる線や円がありません）');
  const t = nearEnd === 'b' ? Math.min(...cand) : Math.max(...cand);
  const d = new Draft(doc);
  (d.ent(lineId) as Line)[nearEnd] = at(e, t);
  return { doc: d.done(), message: '線を伸ばしました' };
}
