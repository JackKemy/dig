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

const sub3 = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const angle3 = (u: Vec3, v: Vec3) => {
  const c = (u.x * v.x + u.y * v.y + u.z * v.z) / (Math.hypot(u.x, u.y, u.z) * Math.hypot(v.x, v.y, v.z));
  return (Math.acos(Math.max(-1, Math.min(1, c))) * 180) / Math.PI;
};
const near = (ang: number, target: number) => Math.abs(ang - target) <= ANGLE_TOL;
const sizeRank = (s: string) => SIZES.indexOf(s as (typeof SIZES)[number]);

/** 既存の管につなぐ場所の見つけ方の結果 */
export type Attach =
  | { kind: 'port'; portId: string }               // つながっていない管（継手）の端
  | { kind: 'mid'; segId: string; at: Vec3 }       // 管の途中（ここで2本に分けて継手を入れる）
  | { kind: 'fitting' }                            // もうつながっている所（継手の位置）。つなげない
  | null;

const ATTACH_TOL = 1; // mm。画面の吸着で点はぴったり合うので、小さくてよい

/**
 * 点 p（高さ込み）で、同じ系統の既存の配管につなげる場所を探す。ほかの系統は見ない（平面で交差するのは普通）。
 * 順番：立て管の途中（高さが間にある）→ あいている端（高さが近い方）→ つながった端（継手の位置）→ 管の途中
 */
export function findAttach(doc: CadmixDocument, p: Vec3, systemId: string, exclude: Set<string> = new Set()): Attach {
  const segsOf = Object.values(doc.mep).filter((e): e is PipeSegment => e.kind === 'segment' && e.systemId === systemId && !exclude.has(e.id));
  const at2 = (q: Vec2) => Math.hypot(q.x - p.x, q.y - p.y) <= ATTACH_TOL;
  for (const s of segsOf) {
    if (!isRiser(s) || !at2(s.start)) continue;
    const lo = Math.min(s.start.z, s.end.z), hi = Math.max(s.start.z, s.end.z);
    if (p.z > lo + ATTACH_TOL && p.z < hi - ATTACH_TOL) return { kind: 'mid', segId: s.id, at: { x: s.start.x, y: s.start.y, z: p.z } };
  }
  const ports = Object.values(doc.ports).filter((q) => {
    const o = doc.mep[q.ownerId];
    return o && o.systemId === systemId && !exclude.has(o.id) && at2(q.at);
  });
  const free = ports.filter((q) => !q.connectedTo).sort((a, b) => Math.abs(a.at.z - p.z) - Math.abs(b.at.z - p.z));
  if (free.length) return { kind: 'port', portId: free[0]!.id };
  if (ports.length) return { kind: 'fitting' };
  for (const s of segsOf) {
    if (isRiser(s)) continue;
    const L = Math.hypot(s.end.x - s.start.x, s.end.y - s.start.y);
    const t = ((p.x - s.start.x) * (s.end.x - s.start.x) + (p.y - s.start.y) * (s.end.y - s.start.y)) / (L * L);
    if (t * L <= ATTACH_TOL || (1 - t) * L <= ATTACH_TOL) continue;
    const q = { x: s.start.x + t * (s.end.x - s.start.x), y: s.start.y + t * (s.end.y - s.start.y) };
    if (!at2(q)) continue;
    return { kind: 'mid', segId: s.id, at: { ...q, z: s.start.z + t * (s.end.z - s.start.z) } };
  }
  return null;
}

/** 既存の物の、点の位置の高さ（新しい管の高さを合わせるため） */
function attachZ(doc: CadmixDocument, a: Attach): number | null {
  if (!a || a.kind === 'fitting') return null;
  return a.kind === 'mid' ? a.at.z : doc.ports[a.portId]!.at.z;
}

export type Attached = { end: 'start' | 'end'; type?: FittingType; sizes?: NominalSize[] };

/** 点をつないで配管を描く。曲がり角にエルボを入れ、接続口どうしをつなぐ。
 *  始まり・終わりの点が同じ系統の既存の管にあれば、そこにつなぐ（チーズ・Y管・レジューサ・エルボ）。元の図面は変えない */
export function routePipe(doc: CadmixDocument, input: RouteInput): { doc: CadmixDocument; ids: string[]; attached: Attached[] } {
  if (!SIZES.includes(input.size as (typeof SIZES)[number])) throw new RouteError(`使えない管径です：${input.size}`);
  const system = doc.systems.find((s) => s.kind === input.systemKind);
  if (!system) throw new RouteError('系統が見つかりません');
  const sheetId = input.sheetId ?? doc.sheets[0]!.id;

  // 同じ点の連続を消す
  let pts: Vec3[] = [];
  for (const p of withZ(input.points, input.z)) if (!pts.length || !samePoint3(pts[pts.length - 1]!, p)) pts.push(p);
  if (pts.length < 2) throw new RouteError('2つ以上の違う点が必要です');
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!, b = pts[i]!;
    if (!samePoint2(a, b) && Math.abs(a.z - b.z) > TOL) throw new RouteError('斜めに上がる管は描けません（高さを変える時は、同じ位置で z を入れて立て管にしてください）');
  }

  // 両端が既存の管にあれば、その高さに合わせる（始まりを優先）
  const first = findAttach(doc, pts[0]!, system.id), last = findAttach(doc, pts[pts.length - 1]!, system.id);
  if (first?.kind === 'fitting' || last?.kind === 'fitting') throw new RouteError('継手の位置にはつなげません（管の途中か、つながっていない管の端につないでください）');
  const z0 = attachZ(doc, first), z1 = attachZ(doc, last);
  const dz = z0 !== null ? z0 - pts[0]!.z : z1 !== null ? z1 - pts[pts.length - 1]!.z : 0;
  if (dz) pts = pts.map((p) => ({ ...p, z: p.z + dz }));
  if (z1 !== null && Math.abs(pts[pts.length - 1]!.z - z1) > TOL) {
    throw new RouteError(`両端の高さが合いません（始まり FL${fmtZ(pts[0]!.z)}・終わり FL${fmtZ(z1)}）。途中で z を入れて立て管にしてください`);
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
  const port = (ownerId: string, at: Vec3, size = input.size): Port => {
    const p: Port = { id: newId(), ownerId, at: v3(at), size };
    d.addPort(p);
    return p;
  };
  const link = (a: string, b: string) => { d.port(a)!.connectedTo = b; d.port(b)!.connectedTo = a; };
  const addFitting = (type: FittingType, at: Vec3, sizes: NominalSize[], portSizes: NominalSize[], material: MaterialCode): Port[] => {
    const fid = newId();
    const ps = portSizes.map((sz) => port(fid, at, sz));
    d.addMep({ id: fid, kind: 'fitting', systemId: system.id, sheetId, type, at: v3(at), sizes, material, portIds: ps.map((q) => q.id) });
    ids.push(fid);
    return ps;
  };

  const ends: { start: Port | null; end: Port | null } = { start: null, end: null };
  let prevEnd: Port | null = null;
  for (let i = 0; i < path.length - 1; i++) {
    const segId = newId();
    const ps = port(segId, path[i]!);
    const pe = port(segId, path[i + 1]!);
    d.addMep({
      id: segId, kind: 'segment', systemId: system.id, sheetId,
      start: v3(path[i]!), end: v3(path[i + 1]!), size: input.size, material: input.material, portIds: [ps.id, pe.id],
    });
    ids.push(segId);
    if (i === 0) ends.start = ps;
    if (prevEnd) {
      const c = corners[i - 1]!;
      const [f0, f1] = addFitting(c.type, c.at, [input.size], [input.size, input.size], input.material);
      link(prevEnd.id, f0!.id);
      link(f1!.id, ps.id);
    }
    prevEnd = pe;
  }
  ends.end = prevEnd;

  // 既存の管につなぐ（新しく描いた物は探す相手から外す）
  const mine = new Set(ids);
  const attached: Attached[] = [];
  const connect = (which: 'start' | 'end', newPort: Port, leave: Vec3) => {
    const a = findAttach(d.doc, newPort.at, system.id, mine);
    if (!a || a.kind === 'fitting') return;
    if (a.kind === 'port') {
      const target = d.doc.ports[a.portId]!;
      const owner = d.doc.mep[target.ownerId]!;
      if (owner.kind === 'fitting') {
        if (target.size !== input.size) throw new RouteError(`継手の口（${target.size}）と管径が違います`);
        link(target.id, newPort.id);
        attached.push({ end: which });
        return;
      }
      const out = owner.portIds[1] === target.id ? sub3(owner.end, owner.start) : sub3(owner.start, owner.end);
      const ang = angle3(out, leave);
      if (near(ang, 0)) {
        if (owner.size === input.size) { link(target.id, newPort.id); attached.push({ end: which }); return; }
        const big = sizeRank(owner.size) > sizeRank(input.size);
        const sizes = big ? [owner.size, input.size] : [input.size, owner.size];
        const [f0, f1] = addFitting('reducer', target.at, sizes, [owner.size, input.size], owner.material);
        link(target.id, f0!.id); link(f1!.id, newPort.id);
        attached.push({ end: which, type: 'reducer', sizes });
        return;
      }
      const type: FittingType | null = near(ang, 90) ? 'elbow90' : near(ang, 45) ? 'elbow45' : null;
      if (!type) throw new RouteError(`曲がり角は 45° か 90° にしてください（今は ${Math.round(ang)}°）`);
      if (owner.size !== input.size) throw new RouteError('管径が違う時は、まっすぐつないでください（レジューサが入ります）');
      const [f0, f1] = addFitting(type, target.at, [input.size], [input.size, input.size], owner.material);
      link(target.id, f0!.id); link(f1!.id, newPort.id);
      attached.push({ end: which, type, sizes: [input.size] });
      return;
    }
    // 管の途中：2本に分けて、チーズか Y 管を入れる
    const s = d.doc.mep[a.segId] as PipeSegment;
    const ang = angle3(sub3(s.end, s.start), leave);
    const type: FittingType | null = near(ang, 90) ? 'tee' : near(ang, 45) || near(ang, 135) ? 'wye' : null;
    if (!type) throw new RouteError(`枝は 45° か 90° で出してください（今は ${Math.round(ang)}°）`);
    const [, b] = splitSegment(d, s.id, a.at);
    const sizes = s.size === input.size ? [s.size] : [s.size, input.size];
    const [t0, t1, t2] = addFitting(type, a.at, sizes, [s.size, s.size, input.size], s.material);
    link(d.doc.mep[s.id]!.portIds[1], t0!.id);
    link(t1!.id, (d.doc.mep[b] as PipeSegment).portIds[0]);
    link(t2!.id, newPort.id);
    attached.push({ end: which, type, sizes });
  };
  connect('start', ends.start!, sub3(path[1]!, path[0]!));
  connect('end', ends.end!, sub3(path[path.length - 2]!, path[path.length - 1]!));
  return { doc: d.done(), ids, attached };
}

const fmtZ = (z: number) => `${z >= 0 ? '+' : ''}${Math.round(z)}`;

/**
 * 管を点 at で2本に分ける。前の半分は元の id のまま（終わりの接続口は新しく、あいたまま）、
 * 後ろの半分は新しい id（始まりの接続口は新しく、あいたまま。終わりの接続口は元のつながりを引き継ぐ）。
 * 返すのは [前の id, 後ろの id]
 */
export function splitSegment(d: Draft, segId: string, at: Vec3): [string, string] {
  const s = d.mep(segId) as PipeSegment;
  const p = { x: at.x, y: at.y, z: at.z };
  const bId = newId();
  const oldEnd = s.portIds[1];
  const pa: Port = { id: newId(), ownerId: segId, at: { ...p }, size: s.size };
  const pb: Port = { id: newId(), ownerId: bId, at: { ...p }, size: s.size };
  d.addPort(pa); d.addPort(pb);
  d.port(oldEnd)!.ownerId = bId;
  d.addMep({ ...structuredClone(s), id: bId, start: { ...p }, portIds: [pb.id, oldEnd] });
  s.end = { ...p };
  s.portIds = [s.portIds[0], pa.id];
  return [segId, bId];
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
