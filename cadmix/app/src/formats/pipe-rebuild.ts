// 管と継手の「位置」だけから、配管のつながり（接続口）を作り直す。DXF と IFC から戻す時に使う。
// - 継手：同じ点にある同じ系統の管の端を、その継手の口にする（チーズ・Y管は3つ、ほかは2つ）。
// - 継手の無い所：まっすぐ・同じ管径・同じ系統の2本だけ直接つなぐ（CAD MIX の決まりと同じ）。
// - つながるはずなのにつながらなかった口は数える（落ちない）。
import type { Fitting, FittingType, PipeSegment, Port, Vec3 } from '../core/types';
import type { Draft } from '../core/draft';
import { newId } from '../core/ids';
import { pipeAngle } from '../core/geom';
import { ANGLE_TOL } from '../core/pipe';

export type RawSegment = { start: Vec3; end: Vec3; size: string; material: string; systemId: string };
export type RawFitting = { at: Vec3; type: FittingType; sizes: string[]; material: string; systemId: string };
export type RebuildResult = { segments: number; fittings: number; links: number; unconnected: number; lostFittings: number; segmentIds: string[] };

/** 点に「同じ点の組」の名前を付ける。升目の境をまたいでも、となりの升目まで探して same 以内なら同じ組 */
export function pointKeys(same: number) {
  const cells = new Map<string, { at: Vec3; k: string }[]>();
  const cell = (x: number, y: number, z: number) => `${x},${y},${z}`;
  let n = 0;
  return (p: Vec3): string => {
    const cx = Math.round(p.x / same), cy = Math.round(p.y / same), cz = Math.round(p.z / same);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
      for (const c of cells.get(cell(cx + dx, cy + dy, cz + dz)) ?? []) {
        if (Math.hypot(c.at.x - p.x, c.at.y - p.y, c.at.z - p.z) <= same) return c.k;
      }
    }
    const c = cell(cx, cy, cz), k = `${c}#${n++}`; // 同じ升目に別の組ができても名前は重ならない
    cells.set(c, [...(cells.get(c) ?? []), { at: { ...p }, k }]);
    return k;
  };
}

/** 管と継手を図面に入れ、つながりを作り直す。same：同じ点とみなす距離（mm） */
export function rebuildPipes(d: Draft, sheetId: string, segsIn: RawSegment[], fitsIn: RawFitting[], same: number): RebuildResult {
  const res: RebuildResult = { segments: 0, fittings: 0, links: 0, unconnected: 0, lostFittings: 0, segmentIds: [] };
  const port = (ownerId: string, at: Vec3, size: string): Port => { const p: Port = { id: newId(), ownerId, at: { ...at }, size }; d.addPort(p); return p; };
  const key = pointKeys(same);
  const ends = new Map<string, Port[]>(); // 点 → まだつながっていない管の端
  const segOfPort = new Map<string, PipeSegment>();
  for (const s of segsIn) {
    const id = newId();
    const ps = port(id, s.start, s.size), pe = port(id, s.end, s.size);
    const seg: PipeSegment = { id, kind: 'segment', systemId: s.systemId, sheetId, start: { ...s.start }, end: { ...s.end }, size: s.size as PipeSegment['size'], material: s.material as PipeSegment['material'], portIds: [ps.id, pe.id] };
    d.addMep(seg);
    for (const p of [ps, pe]) { segOfPort.set(p.id, seg); const k = key(p.at); ends.set(k, [...(ends.get(k) ?? []), p]); }
    res.segments++;
    res.segmentIds.push(id);
  }
  const link = (p: Port, q: Port) => { d.port(p.id)!.connectedTo = q.id; d.port(q.id)!.connectedTo = p.id; res.links++; };
  const take = (k: string, systemId: string) => {
    const list = ends.get(k) ?? [];
    const mine = list.filter((p) => segOfPort.get(p.id)!.systemId === systemId);
    ends.set(k, list.filter((p) => !mine.includes(p)));
    return mine;
  };

  // 継手：同じ点の管の端を口にする
  for (const f of fitsIn) {
    const need = f.type === 'tee' || f.type === 'wye' ? 3 : 2;
    const k = key(f.at);
    const found = take(k, f.systemId);
    if (!found.length) { res.lostFittings++; continue; }
    const use = found.slice(0, need);
    // 余った端は戻す（ほかの継手か直結で使うかもしれない）
    if (found.length > need) ends.set(k, [...(ends.get(k) ?? []), ...found.slice(need)]);
    const id = newId();
    const ports: Port[] = use.map((p) => port(id, f.at, p.size));
    for (let i = use.length; i < need; i++) { ports.push(port(id, f.at, f.sizes[i] ?? f.sizes[f.sizes.length - 1] ?? use[0]!.size)); res.unconnected++; }
    const fit: Fitting = { id, kind: 'fitting', systemId: f.systemId, sheetId, type: f.type, at: { ...f.at }, sizes: (f.sizes.length ? f.sizes : [use[0]!.size]) as Fitting['sizes'], material: f.material as Fitting['material'], portIds: ports.map((p) => p.id) };
    d.addMep(fit);
    use.forEach((p, i) => link(p, ports[i]!));
    res.fittings++;
  }

  // 継手の無い所：まっすぐ・同じ管径・同じ系統の2本だけ直接つなぐ。ほかに重なっている端は数える
  const dirOut = (p: Port) => { const s = segOfPort.get(p.id)!; const o = s.portIds[0] === p.id ? s.end : s.start; const v = { x: o.x - p.at.x, y: o.y - p.at.y, z: o.z - p.at.z }; const n = Math.hypot(v.x, v.y, v.z); return { x: v.x / n, y: v.y / n, z: v.z / n }; };
  for (const list of ends.values()) {
    if (list.length < 2) continue;
    const [p, q] = list;
    if (list.length === 2 && segOfPort.get(p!.id)!.systemId === segOfPort.get(q!.id)!.systemId && p!.size === q!.size) {
      const a = dirOut(p!), b = dirOut(q!);
      if (pipeAngle(a, b) >= 180 - ANGLE_TOL) { link(p!, q!); continue; } // 向かい合う＝まっすぐ（勾配の分の傾きは水平とみなす）
    }
    res.unconnected += list.length;
  }
  return res;
}
