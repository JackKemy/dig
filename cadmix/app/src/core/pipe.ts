import type { CadmixDocument, Fitting, FittingType, MaterialCode, NominalSize, PipeSegment, Port, SystemKind, Vec2, Vec3 } from './types';
import { MATERIALS, SIZES } from './catalog';
import { samePoint2, samePoint3, turnAngle3 } from './geom';
import { TOL } from './catalog';
import { newId } from './ids';
import { Draft } from './draft';

export class RouteError extends Error {
  constructor(message: string) { super(message); this.name = 'RouteError'; }
}

/** 配管の点。z（高さ）を書かない点は、前の点の高さを引き継ぐ（最初の点は input.z） */
export type RoutePoint = Vec2 & { z?: number };

export type RouteInput = {
  points: RoutePoint[]; systemKind: SystemKind; size: NominalSize; material: MaterialCode; z: number; sheetId?: string;
};

const ANGLE_TOL = 0.5; // 度

/** 点の並びに高さを入れる（書いていない点は前の点の高さ） */
export function withZ(points: RoutePoint[], z0: number): Vec3[] {
  let z = z0;
  return points.map((p) => { z = p.z ?? z; return { x: p.x, y: p.y, z }; });
}

/** 立て管（平面で同じ位置、高さだけ違う管） */
export const isRiser = (s: { start: Vec3; end: Vec3 }) => samePoint2(s.start, s.end) && Math.abs(s.start.z - s.end.z) > TOL;

/** a→b→c の曲がり角が使えるか。使えればその種類（まっすぐは null）、使えなければ理由の文 */
function cornerType(a: Vec3, b: Vec3, c: Vec3): FittingType | null | string {
  const ang = turnAngle3(a, b, c);
  if (ang <= ANGLE_TOL) return null;
  if (Math.abs(ang - 90) <= ANGLE_TOL) return 'elbow90';
  if (Math.abs(ang - 45) <= ANGLE_TOL) return 'elbow45';
  return `曲がり角は 45° か 90° にしてください（今は ${Math.round(ang)}°）`;
}

/** 画面で点を足す前の確認。問題なければ null、だめなら理由の文 */
export function checkCorner(a: RoutePoint, b: RoutePoint, c: RoutePoint): string | null {
  const [A, B, C] = withZ([a, b, c], 0) as [Vec3, Vec3, Vec3];
  const t = cornerType(A, B, C);
  return t === 'elbow90' || t === 'elbow45' || t === null ? null : t;
}

/** 点をつないで配管を描く。曲がり角にエルボを入れ、接続口どうしをつなぐ。元の図面は変えない */
export function routePipe(doc: CadmixDocument, input: RouteInput): { doc: CadmixDocument; ids: string[] } {
  if (!SIZES.includes(input.size as (typeof SIZES)[number])) throw new RouteError(`使えない管径です：${input.size}`);
  const system = doc.systems.find((s) => s.kind === input.systemKind);
  if (!system) throw new RouteError('系統が見つかりません');
  const sheetId = input.sheetId ?? doc.sheets[0]!.id;

  // 同じ点の連続を消す
  const pts: Vec3[] = [];
  for (const p of withZ(input.points, input.z)) if (!pts.length || !samePoint3(pts[pts.length - 1]!, p)) pts.push(p);
  if (pts.length < 2) throw new RouteError('2つ以上の違う点が必要です');
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!, b = pts[i]!;
    if (!samePoint2(a, b) && Math.abs(a.z - b.z) > TOL) throw new RouteError('斜めに上がる管は描けません（高さを変える時は、同じ位置で z を入れて立て管にしてください）');
  }

  // 一直線の途中の点を消し、残った曲がり角の角度を調べる
  const corners: { at: Vec3; type: FittingType }[] = [];
  const path: Vec3[] = [pts[0]!];
  for (let i = 1; i < pts.length - 1; i++) {
    const a = path[path.length - 1]!, b = pts[i]!, c = pts[i + 1]!;
    const t = cornerType(a, b, c);
    if (t === null) continue;
    if (t !== 'elbow90' && t !== 'elbow45') throw new RouteError(t);
    corners.push({ at: b, type: t });
    path.push(b);
  }
  path.push(pts[pts.length - 1]!);

  const d = new Draft(doc);
  const ids: string[] = [];
  const v3 = (p: Vec3): Vec3 => ({ x: p.x, y: p.y, z: p.z });
  const port = (ownerId: string, at: Vec3): Port => {
    const p: Port = { id: newId(), ownerId, at, size: input.size };
    d.addPort(p);
    return p;
  };
  const link = (a: Port, b: Port) => { a.connectedTo = b.id; b.connectedTo = a.id; };

  let prevEnd: Port | null = null;
  for (let i = 0; i < path.length - 1; i++) {
    const segId = newId();
    const ps = port(segId, v3(path[i]!));
    const pe = port(segId, v3(path[i + 1]!));
    const seg: PipeSegment = {
      id: segId, kind: 'segment', systemId: system.id, sheetId,
      start: v3(path[i]!), end: v3(path[i + 1]!), size: input.size, material: input.material, portIds: [ps.id, pe.id],
    };
    d.addMep(seg);
    ids.push(segId);
    if (prevEnd) {
      const c = corners[i - 1]!;
      const fid = newId();
      const f0 = port(fid, v3(c.at)), f1 = port(fid, v3(c.at));
      const fit: Fitting = {
        id: fid, kind: 'fitting', systemId: system.id, sheetId, type: c.type, at: v3(c.at),
        sizes: [input.size], material: input.material, portIds: [f0.id, f1.id],
      };
      d.addMep(fit);
      ids.push(fid);
      link(prevEnd, f0);
      link(f1, ps);
    }
    prevEnd = pe;
  }
  return { doc: d.done(), ids };
}

/** 部材からつながりをたどって、つながっている部材の id を全部集める */
export function connectedRun(doc: CadmixDocument, startId: string): Set<string> {
  const seen = new Set<string>();
  const stack = [startId];
  while (stack.length) {
    const id = stack.pop()!;
    if (seen.has(id)) continue;
    const e = doc.mep[id];
    if (!e) continue;
    seen.add(id);
    for (const pid of e.portIds) {
      const to = doc.ports[pid]?.connectedTo;
      if (to) stack.push(doc.ports[to]!.ownerId);
    }
  }
  return seen;
}

export type PropChange = { size?: NominalSize; material?: MaterialCode; z?: number };

/**
 * 管の属性を変える。
 * - 管径・材質：選んだ管だけ。継手は、つながっている管がすべて同じ値になった時だけ合わせる
 * - 高さ：つながり全体（途中で高さが変わると、立て管が必要になるため。立て管は後の段階）
 */
export function setProps(doc: CadmixDocument, ids: string[], change: PropChange): CadmixDocument {
  if (change.size !== undefined && !SIZES.includes(change.size as (typeof SIZES)[number])) throw new Error(`使えない管径です：${change.size}`);
  if (change.material !== undefined && !MATERIALS.some((m) => m.code === change.material)) throw new Error(`使えない材質です：${change.material}`);
  const d = new Draft(doc);
  const segIds = ids.filter((id) => doc.mep[id]?.kind === 'segment');

  for (const id of segIds) {
    const s = d.mep(id) as PipeSegment;
    if (change.size) { s.size = change.size; for (const pid of s.portIds) d.port(pid)!.size = change.size; }
    if (change.material) s.material = change.material;
  }
  if (change.size || change.material) {
    const out = d.doc;
    for (const e of Object.values(doc.mep)) {
      if (e.kind !== 'fitting') continue;
      const neighbors = e.portIds.map((pid) => out.ports[pid]?.connectedTo).filter(Boolean).map((to) => out.mep[out.ports[to!]!.ownerId]);
      const segs = neighbors.filter((n): n is PipeSegment => n?.kind === 'segment');
      if (!segs.length || !segs.some((s) => segIds.includes(s.id))) continue;
      if (change.size && segs.every((s) => s.size === change.size)) {
        (d.mep(e.id) as Fitting).sizes = [change.size];
        for (const pid of e.portIds) d.port(pid)!.size = change.size;
      }
      if (change.material && segs.every((s) => s.material === change.material)) d.mep(e.id)!.material = change.material;
    }
  }
  if (change.z !== undefined) {
    const all = new Set<string>();
    for (const id of segIds) for (const r of connectedRun(doc, id)) all.add(r);
    for (const id of all) {
      const e = d.mep(id)!;
      if (e.kind === 'segment') { e.start.z = change.z; e.end.z = change.z; } else e.at.z = change.z;
      for (const pid of e.portIds) d.port(pid)!.at.z = change.z;
    }
  }
  return d.done();
}
