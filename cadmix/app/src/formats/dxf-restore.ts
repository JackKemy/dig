// CAD MIX が書き出した DXF から、配管（管・継手・つながり）を元に戻して、新しい図面として開く。
// - 管は LINE（立て管は CIRCLE）、継手は POINT に付けたおまけ情報（XDATA：アプリ名 CADMIX）から作る。
// - つながり（接続口）はファイルに入っていないので、同じ3Dの点にある管の端と継手から作り直す。
//   継手が無いのに端が重なる所は、まっすぐ・同じ管径の時だけ直接つなぐ（CAD MIX の決まりと同じ）。
// - 管の横の文字（kind=label）は読まない（管から作り直すため）。ほかの図形は編集できる図形にする。
// - ほかの CAD で直されて、つながらなくなった所は数で知らせる（落ちない）。
import type { CadmixDocument, DuctElement, DuctSegment, DuctSystemKind, Entity, FittingType, ForeignItem, Layer, SystemKind, Vec3 } from '../core/types';
import { DUCT_SIZE_MAX, DUCT_SIZE_MIN, ductLayerName } from '../core/duct';
import { DUCT_SYSTEMS } from '../core/catalog';
import { createDocument } from '../core/doc';
import { Draft } from '../core/draft';
import { newId } from '../core/ids';
import { entityProblem } from '../core/entities';
import { SIZES, SYSTEM_DEFS, TOL } from '../core/catalog';
import { readDxf, xdataOf, type DxfRaw } from './dxf-import';
import { rebuildPipes, type RawFitting, type RawSegment } from './pipe-rebuild';

export type RestoreReport = {
  segments: number; fittings: number; links: number;
  /** つながるはずなのに、つながらなかった口の数（継手のあいた口＋重なっているのにつながない管の端） */
  unconnected: number;
  /** 近くに管が無かったので捨てた継手の数 */
  lostFittings: number;
  /** 管でない図形の数 */
  entities: number;
  /** ダクトに戻した数（ダクトの本数とエルボの個数） */
  ducts?: number;
  ductElbows?: number;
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

/** CAD MIX の管（かダクト）が入った DXF か（おまけ情報 kind=segment か kind=duct がある） */
export function hasCadmixPipes(bytes: Uint8Array): boolean {
  const head = new TextDecoder('latin1').decode(bytes);
  return /\n\s*1001\s*\r?\n\s*CADMIX\s*\r?\n(\s*1002\s*\r?\n[^\n]*\n)?\s*1000\s*\r?\n\s*kind=(segment|duct)\b/.test(head);
}

const numOf = (e: DxfRaw, code: number) => { const v = e.g.find(([c]) => c === code)?.[1]; const x = v === undefined ? NaN : Number(v.trim()); return Number.isFinite(x) ? x : 0; };
const strOf = (e: DxfRaw, code: number, def = '') => e.g.find(([c]) => c === code)?.[1].trim() ?? def;
/** 同じ点とみなす距離（mm）。ほかの CAD が保存し直した時の小さな丸めのずれを吸う */
const SAME_POINT = 0.01;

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

/** ダクトのおまけ情報を読む（中心の線の位置・大きさ・系統・高さ）。戻せない時は null。k：平面の座標の mm への倍率 */
type DuctInfo = Omit<DuctSegment, 'id' | 'sheetId' | 'layerId' | 'runId'> & { oldId: string; run: string };
function ductInfo(a: Record<string, string>, k = 1): DuctInfo | null {
  const num = (key: string) => { const v = Number(a[key]); return a[key] !== undefined && a[key] !== '' && Number.isFinite(v) ? v : NaN; };
  const [w, h, z, x1, y1, x2, y2] = ['w', 'h', 'z', 'x1', 'y1', 'x2', 'y2'].map(num) as [number, number, number, number, number, number, number];
  const okSize = (v: number) => v >= DUCT_SIZE_MIN && v <= DUCT_SIZE_MAX;
  if (!a.system || !Object.hasOwn(DUCT_SYSTEMS, a.system) || (a.shape !== 'rect' && a.shape !== 'round')) return null;
  if (!okSize(w) || !okSize(h) || ![z, x1, y1, x2, y2].every(Number.isFinite)) return null;
  // z2：立てダクトの終わりの高さ（無ければ横のダクトで z と同じ）
  const z2 = a.z2 === undefined ? z : num('z2');
  if (!Number.isFinite(z2)) return null;
  const start = { x: x1 * k, y: y1 * k, z }, end = { x: x2 * k, y: y2 * k, z: z2 };
  const plan = Math.hypot(end.x - start.x, end.y - start.y), rise = Math.abs(z2 - z);
  if ((plan <= TOL && rise <= TOL) || (plan > TOL && rise > TOL)) return null; // 長さ0・斜めは戻さない
  return { kind: 'duct', system: a.system as DuctSystemKind, shape: a.shape, width: w, height: h, start, end, oldId: a.id ?? '', run: a.run ?? '' };
}

export function openCadmixDxf(bytes: Uint8Array, fileName: string): { doc: CadmixDocument; report: RestoreReport } {
  // CAD MIX の印のある図形は配管に戻す。ただし管の印なのに戻せない物は、線・円のまま残す（消さない）
  const rd = readDxf(bytes, {}, (e) => {
    const x = xdataOf(e);
    if (!x) return true;
    const a = kv(x);
    // 戻せない管・ダクトは、線のまま残す（消さない）
    return (a.kind === 'segment' && typeof segInfo(e, a) === 'string') || (a.kind === 'duct' && !ductInfo(a));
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
  const idOf: (string | undefined)[] = [];
  for (const { layer, e } of rd.out) {
    const ent = { ...e, id: newId(), layerId: byName.get(layer) ?? drawId, sheetId } as Entity;
    idOf.push(undefined);
    if (entityProblem(ent)) { skip('長さ0などの形'); continue; }
    d.addEnt(ent);
    idOf[idOf.length - 1] = ent.id;
    report.entities++;
  }
  // 保管していた相手の CAD の情報（ハッチ・点・ほかのアプリのおまけ情報）
  if (rd.foreign) {
    const kept: ForeignItem[] = rd.foreign.entities.map((f) => ({ source: 'dxf', kind: 'entity', type: f.type, layerId: byName.get(f.layer) ?? drawId, codes: f.codes }));
    for (const x of rd.foreign.xdata) { const ownerId = idOf[x.index]; if (ownerId) kept.push({ source: 'dxf', kind: 'xdata', type: x.app, ownerId, codes: x.codes }); }
    d.addForeign(kept);
  }

  // 管と継手
  const sysOf = (kind: string | undefined) => out.systems.find((s) => s.kind === (kind as SystemKind)) ?? null;
  const rawSegs: RawSegment[] = [];
  const fittingsRaw: RawFitting[] = [];
  const rawDucts: (DuctInfo & { layer: string })[] = [];
  const rawElbows: { a: string; b: string; at: Vec3; angle: 45 | 90 }[] = [];
  for (const e of rd.entities) {
    const x = xdataOf(e);
    if (!x) continue;
    const a = kv(x);
    if (a.kind === 'label' || a.kind === 'ductline') continue;
    if (a.kind === 'duct') {
      const info = ductInfo(a, rd.unitsMm);
      if (info) rawDucts.push({ ...info, layer: strOf(e, 8) }); else skip('ダクトに戻せず線のまま残したダクト');
      continue;
    }
    if (a.kind === 'ductElbow') {
      const angle = Number(a.angle), z = Number(a.z ?? 0);
      if (e.type === 'POINT' && (angle === 45 || angle === 90) && Number.isFinite(z) && a.a && a.b) rawElbows.push({ a: a.a, b: a.b, at: { x: numOf(e, 10) * rd.unitsMm, y: numOf(e, 20) * rd.unitsMm, z }, angle });
      else skip('読めないダクトのエルボ');
      continue;
    }
    if (a.kind === 'segment') {
      const info = segInfo(e, a, rd.unitsMm);
      const sys = typeof info === 'string' ? null : sysOf(info.system);
      if (typeof info === 'string' || !sys) { skip(RESTORE_KEPT); continue; } // 線・円として上で入れた
      rawSegs.push({ start: info.start, end: info.end, size: info.size, material: info.material, systemId: sys.id });
    } else if (a.kind === 'fitting') {
      const sys = sysOf(a.system);
      const z = Number(a.z ?? 0);
      if (!sys) { skip('読めない継手'); continue; }
      const type = a.type as FittingType;
      if (e.type !== 'POINT' || !FITTING_TYPES.includes(type) || !Number.isFinite(z)) { skip('読めない継手'); continue; }
      fittingsRaw.push({ at: { x: numOf(e, 10) * rd.unitsMm, y: numOf(e, 20) * rd.unitsMm, z }, type, sizes: (a.size ?? '').split('x').filter(Boolean), material: a.material || 'VP', systemId: sys.id });
    }
  }
  const rb = rebuildPipes(d, sheetId, rawSegs, fittingsRaw, SAME_POINT);
  Object.assign(report, { segments: rb.segments, fittings: rb.fittings, links: rb.links, unconnected: rb.unconnected, lostFittings: rb.lostFittings });

  // ダクト：書いたレイヤーに戻す（無ければ系統のレイヤーを作る）。エルボは両側のダクトが戻った時だけ
  const ducts: Record<string, DuctElement> = {};
  const newIdOf = new Map<string, string>(), runOf = new Map<string, string>();
  for (const r of rawDucts) {
    let layerId = byName.get(r.layer) ?? byName.get(ductLayerName(r.system));
    if (!layerId) {
      const def = DUCT_SYSTEMS[r.system];
      const l: Layer = { id: newId(), name: ductLayerName(r.system), color: def.aci, lineType: def.lineType, visible: true, locked: false };
      d.addLayer(l); byName.set(l.name, l.id); layerId = l.id;
    }
    const runKey = r.run || newId();
    if (!runOf.has(runKey)) runOf.set(runKey, newId());
    const { oldId, run: _run, layer: _layer, ...rest } = r;
    const seg: DuctSegment = { ...rest, id: newId(), sheetId, layerId, runId: runOf.get(runKey)! };
    ducts[seg.id] = seg;
    if (oldId) newIdOf.set(oldId, seg.id);
  }
  for (const el of rawElbows) {
    const a = newIdOf.get(el.a), b = newIdOf.get(el.b);
    const sa = a ? ducts[a] : undefined;
    if (!a || !b || !sa || sa.kind !== 'duct') { skip('つながるダクトが無いエルボ'); continue; }
    const id = newId();
    ducts[id] = { id, kind: 'ductElbow', sheetId, layerId: sa.layerId, system: sa.system, shape: sa.shape, width: sa.width, height: sa.height, runId: sa.runId, at: el.at, angle: el.angle, segIds: [a, b] };
  }
  const nd = Object.keys(ducts).length;
  if (nd) { report.ducts = rawDucts.length; report.ductElbows = nd - rawDucts.length; }
  const doc = d.done();
  return { doc: nd ? { ...doc, ducts } : doc, report };
}



