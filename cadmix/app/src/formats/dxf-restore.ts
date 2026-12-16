// CAD MIX が書き出した DXF から、配管（管・継手・つながり）を元に戻して、新しい図面として開く。
// - 管は LINE（立て管は CIRCLE）、継手は POINT に付けたおまけ情報（XDATA：アプリ名 CADMIX）から作る。
// - つながり（接続口）はファイルに入っていないので、同じ3Dの点にある管の端と継手から作り直す。
//   継手が無いのに端が重なる所は、まっすぐ・同じ管径の時だけ直接つなぐ（CAD MIX の決まりと同じ）。
// - 管の横の文字（kind=label）は読まない（管から作り直すため）。ほかの図形は編集できる図形にする。
// - ほかの CAD で直されて、つながらなくなった所は数で知らせる（落ちない）。
import type { CadmixDocument, Entity, Fitting, FittingType, Layer, PipeSegment, Port, SystemKind, Vec3 } from '../core/types';
import { createDocument } from '../core/doc';
import { Draft } from '../core/draft';
import { newId } from '../core/ids';
import { entityProblem } from '../core/entities';
import { SIZES, SYSTEM_DEFS, TOL } from '../core/catalog';
import { readDxf, xdataOf, type DxfRaw } from './dxf-import';
import { pipeAngle } from '../core/geom';
import { ANGLE_TOL } from '../core/pipe';

export type RestoreReport = {
  segments: number; fittings: number; links: number;
  /** つながるはずなのに、つながらなかった口の数（継手のあいた口＋重なっているのにつながない管の端） */
  unconnected: number;
  /** 近くに管が無かったので捨てた継手の数 */
  lostFittings: number;
  /** 管でない図形の数 */
  entities: number;
  skipped: Record<string, number>;
};

const FITTING_TYPES: FittingType[] = ['elbow90', 'elbow45', 'tee', 'wye', 'reducer'];
const KNOWN_LTYPES = new Set(['CONTINUOUS', 'DASHED', 'DOT', 'DASHDOT']);
const SCALES = [1, 2, 5, 10, 20, 30, 50, 100, 200, 300, 500, 1000];

/** おまけ情報の「名前=値」を読む */
function kv(items: string[]): Record<string, string> {
  const o: Record<string, string> = {};
  for (const s of items) { const i = s.indexOf('='); if (i > 0) o[s.slice(0, i).trim()] = s.slice(i + 1).trim(); }
  return o;
}

/** CAD MIX の管が入った DXF か（おまけ情報 kind=segment がある） */
export function hasCadmixPipes(bytes: Uint8Array): boolean {
  const head = new TextDecoder('latin1').decode(bytes);
  return /\n\s*1001\s*\r?\n\s*CADMIX\s*\r?\n(\s*1002\s*\r?\n[^\n]*\n)?\s*1000\s*\r?\n\s*kind=segment/.test(head);
}

const numOf = (e: DxfRaw, code: number) => { const v = e.g.find(([c]) => c === code)?.[1]; const x = v === undefined ? NaN : Number(v.trim()); return Number.isFinite(x) ? x : 0; };
const strOf = (e: DxfRaw, code: number, def = '') => e.g.find(([c]) => c === code)?.[1].trim() ?? def;
/** 同じ点とみなす距離（mm）。ほかの CAD が保存し直した時の小さな丸めのずれを吸う */
const SAME_POINT = 0.01;
/** 点に「同じ点の組」の名前を付ける。升目の境をまたいでも、となりの升目まで探して SAME_POINT 以内なら同じ組 */
function pointKeys() {
  const cells = new Map<string, { at: Vec3; k: string }[]>();
  const cell = (x: number, y: number, z: number) => `${x},${y},${z}`;
  let n = 0;
  return (p: Vec3): string => {
    const cx = Math.round(p.x / SAME_POINT), cy = Math.round(p.y / SAME_POINT), cz = Math.round(p.z / SAME_POINT);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
      for (const c of cells.get(cell(cx + dx, cy + dy, cz + dz)) ?? []) {
        if (Math.hypot(c.at.x - p.x, c.at.y - p.y, c.at.z - p.z) <= SAME_POINT) return c.k;
      }
    }
    const c = cell(cx, cy, cz), k = `${c}#${n++}`; // 同じ升目に別の組ができても名前は重ならない
    cells.set(c, [...(cells.get(c) ?? []), { at: { ...p }, k }]);
    return k;
  };
}

/** 管のおまけ情報を読む。戻せない時は理由 */
type SegInfo = { system: SystemKind; size: string; material: string; start: Vec3; end: Vec3 };
/** k：図面の単位（$INSUNITS）の mm への倍率。平面の座標だけに掛ける（高さはおまけ情報の mm） */
function segInfo(e: DxfRaw, a: Record<string, string>, k = 1): SegInfo | string {
  if (!a.system || !Object.hasOwn(SYSTEM_DEFS, a.system)) return '系統の分からない管';
  const z = Number(a.z ?? 0), z2 = Number(a.z2 ?? a.z ?? 0);
  if (!SIZES.includes(a.size as (typeof SIZES)[number]) || !Number.isFinite(z) || !Number.isFinite(z2)) return '管径・高さの読めない管';
  let start: Vec3, end: Vec3;
  if (e.type === 'LINE') { start = { x: numOf(e, 10) * k, y: numOf(e, 20) * k, z }; end = { x: numOf(e, 11) * k, y: numOf(e, 21) * k, z: z2 }; }
  else if (e.type === 'CIRCLE') { start = { x: numOf(e, 10) * k, y: numOf(e, 20) * k, z }; end = { x: numOf(e, 10) * k, y: numOf(e, 20) * k, z: z2 }; }
  else return '管の形でない図形';
  if (Math.hypot(end.x - start.x, end.y - start.y, end.z - start.z) <= TOL) return '長さ0の管';
  return { system: a.system as SystemKind, size: a.size!, material: a.material || 'VP', start, end };
}
export const RESTORE_KEPT = '配管に戻せず線のまま残した管';

export function openCadmixDxf(bytes: Uint8Array, fileName: string): { doc: CadmixDocument; report: RestoreReport } {
  // CAD MIX の印のある図形は配管に戻す。ただし管の印なのに戻せない物は、線・円のまま残す（消さない）
  const rd = readDxf(bytes, {}, (e) => {
    const x = xdataOf(e);
    if (!x) return true;
    const a = kv(x);
    return a.kind === 'segment' && typeof segInfo(e, a) === 'string';
  });
  const name = fileName.replace(/\.dxf$/i, '').trim() || '無題の物件';
  const d = new Draft(createDocument(name));
  const out = d.doc;
  const report: RestoreReport = { segments: 0, fittings: 0, links: 0, unconnected: 0, lostFittings: 0, entities: 0, skipped: { ...rd.skipped } };
  const skip = (why: string) => { report.skipped[why] = (report.skipped[why] ?? 0) + 1; };

  // 縮尺（書き出す時に $LTSCALE に入れている）
  const h = rd.header;
  for (let i = 0; i < h.length; i++) {
    if (h[i]![0] === 9 && h[i]![1].trim() === '$LTSCALE') {
      const v = Number(h[i + 1]?.[1].trim());
      if (SCALES.includes(v)) d.sheet(out.sheets[0]!.id)!.scale = v;
    }
  }

  // レイヤー：同じ名前があれば色などを合わせ、無ければ足す。「0」は作図へ
  const byName = new Map(out.layers.map((l) => [l.name, l.id] as const));
  for (const [lname, s] of rd.srcLayers) {
    if (lname === '0') continue;
    const color = Math.abs(s.color) || 7;
    const props = { color: color > 255 ? 7 : color, lineType: KNOWN_LTYPES.has(s.ltype) ? s.ltype : 'CONTINUOUS', visible: !(s.off || s.frozen), locked: s.locked };
    const id = byName.get(lname);
    if (id) Object.assign(d.layer(id)!, props);
    else { const l: Layer = { id: newId(), name: lname, ...props }; d.addLayer(l); byName.set(lname, l.id); }
  }
  const drawId = byName.get('作図')!;
  const sheetId = out.sheets[0]!.id;

  // 一般の図形
  for (const { layer, e } of rd.out) {
    const ent = { ...e, id: newId(), layerId: byName.get(layer) ?? drawId, sheetId } as Entity;
    if (entityProblem(ent)) { skip('長さ0などの形'); continue; }
    d.addEnt(ent);
    report.entities++;
  }

  // 管と継手
  const sysOf = (kind: string | undefined) => out.systems.find((s) => s.kind === (kind as SystemKind)) ?? null;
  const port = (ownerId: string, at: Vec3, size: string): Port => { const p: Port = { id: newId(), ownerId, at: { ...at }, size }; d.addPort(p); return p; };
  const key = pointKeys();
  const ends = new Map<string, Port[]>(); // 点 → まだつながっていない管の端
  const segOfPort = new Map<string, PipeSegment>();
  const fittingsRaw: { at: Vec3; type: FittingType; sizes: string[]; material: string; systemId: string }[] = [];
  for (const e of rd.entities) {
    const x = xdataOf(e);
    if (!x) continue;
    const a = kv(x);
    if (a.kind === 'label') continue;
    if (a.kind === 'segment') {
      const info = segInfo(e, a, rd.unitsMm);
      const sys = typeof info === 'string' ? null : sysOf(info.system);
      if (typeof info === 'string' || !sys) { skip(RESTORE_KEPT); continue; } // 線・円として上で入れた
      const { start, end, size, material } = info;
      const id = newId();
      const ps = port(id, start, size), pe = port(id, end, size);
      const seg: PipeSegment = { id, kind: 'segment', systemId: sys.id, sheetId, start, end, size, material, portIds: [ps.id, pe.id] };
      d.addMep(seg);
      for (const p of [ps, pe]) { segOfPort.set(p.id, seg); const k = key(p.at); ends.set(k, [...(ends.get(k) ?? []), p]); }
      report.segments++;
    } else if (a.kind === 'fitting') {
      const sys = sysOf(a.system);
      const z = Number(a.z ?? 0);
      if (!sys) { skip('読めない継手'); continue; }
      const type = a.type as FittingType;
      if (e.type !== 'POINT' || !FITTING_TYPES.includes(type) || !Number.isFinite(z)) { skip('読めない継手'); continue; }
      fittingsRaw.push({ at: { x: numOf(e, 10) * rd.unitsMm, y: numOf(e, 20) * rd.unitsMm, z }, type, sizes: (a.size ?? '').split('x').filter(Boolean), material: a.material || 'VP', systemId: sys.id });
    }
  }
  const link = (p: Port, q: Port) => { d.port(p.id)!.connectedTo = q.id; d.port(q.id)!.connectedTo = p.id; report.links++; };
  const take = (k: string, systemId: string) => {
    const list = ends.get(k) ?? [];
    const mine = list.filter((p) => segOfPort.get(p.id)!.systemId === systemId);
    ends.set(k, list.filter((p) => !mine.includes(p)));
    return mine;
  };

  // 継手：同じ点の管の端を口にする
  for (const f of fittingsRaw) {
    const need = f.type === 'tee' || f.type === 'wye' ? 3 : 2;
    const found = take(key(f.at), f.systemId);
    if (!found.length) { report.lostFittings++; continue; }
    const use = found.slice(0, need);
    // 余った端は戻す（ほかの継手か直結で使うかもしれない）
    if (found.length > need) ends.set(key(f.at), [...(ends.get(key(f.at)) ?? []), ...found.slice(need)]);
    const id = newId();
    const ports: Port[] = use.map((p) => port(id, f.at, p.size));
    for (let i = use.length; i < need; i++) { ports.push(port(id, f.at, f.sizes[i] ?? f.sizes[f.sizes.length - 1] ?? use[0]!.size)); report.unconnected++; }
    const fit: Fitting = { id, kind: 'fitting', systemId: f.systemId, sheetId, type: f.type, at: { ...f.at }, sizes: f.sizes.length ? f.sizes : [use[0]!.size], material: f.material, portIds: ports.map((p) => p.id) };
    d.addMep(fit);
    use.forEach((p, i) => link(p, ports[i]!));
    report.fittings++;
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
    report.unconnected += list.length;
  }
  return { doc: d.done(), report };
}



