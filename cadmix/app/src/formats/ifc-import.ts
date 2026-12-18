// IFC を開いて、配管（管・継手・つながり）に戻す。
// - STEP の DATA を小さな読み手（readStep）で読み、管（IfcPipeSegment／IfcFlowSegment）と継手（IfcPipeFitting／IfcFlowFitting）を取り出す。
// - 管の芯：IfcSweptDiskSolid の芯の線（IfcPolyline・IfcIndexedPolyCurve）か、円（IfcCircleProfileDef）を押し出した IfcExtrudedAreaSolid。置き場所の入れ子を全部かけて実寸の3D 座標にする。
// - 管径・材料・系統：Pset_CADMIX があればそれ。無ければ標準の属性（NominalDiameter）か外径、IfcMaterial、系統の名前から。
// - 継手：Pset_CADMIX の FittingType。無ければ種類（BEND・JUNCTION・TRANSITION）と、つながる管の角度から決める。
// - つながりは、管の端と継手の位置（1mm 以内）から CAD MIX の決まりで作り直す（DXF から戻す時と同じ関数）。
//   継手の近くの管の端は升目（1mm）で探す（管 1 万本でも速く開くため）。
// - 壁・梁・柱・床は、保管する時に形の点を集めて、その物の置き場所の向きの箱（囲み）を足す（干渉チェックと画面に描くため）。
// - 型の参照（IfcRelDefinesByType）が無い番号を指している時は、型なしで読んで数を知らせる。
import type { CadmixDocument, FittingType, IfcBox, SystemKind, Vec3 } from '../core/types';
import { BUILDING_TYPES } from '../core/building';
import { createDocument } from '../core/doc';
import { Draft } from '../core/draft';
import { MATERIALS, OD_MM, SIZES, SYSTEM_DEFS } from '../core/catalog';
import { pipeAngle } from '../core/geom';
import { rebuildPipes, type RawFitting, type RawSegment } from './pipe-rebuild';
import { keepIfcProducts } from './ifc-keep';

// ---------------- STEP の読み手 ----------------
export type StepRef = { ref: number };
export type StepEnum = { enum: string };
export type StepTyped = { type: string; value: StepValue };
/** null は $（無し）と *（決まりで決まる値） */
export type StepValue = null | number | string | StepRef | StepEnum | StepTyped | StepValue[];
export type StepEntity = { type: string; args: StepValue[] };

/** STEP の文字の中の \X2\…\X0\ などを、ふつうの文字に戻す */
function decodeStepString(s: string): string {
  if (!s.includes('\\')) return s;
  let out = '';
  for (let i = 0; i < s.length;) {
    if (s.startsWith('\\X2\\', i) || s.startsWith('\\X4\\', i)) {
      const w = s[i + 2] === '2' ? 4 : 8;
      const end = s.indexOf('\\X0\\', i + 4);
      const hex = s.slice(i + 4, end < 0 ? s.length : end);
      for (let j = 0; j + w <= hex.length; j += w) out += String.fromCodePoint(parseInt(hex.slice(j, j + w), 16));
      i = end < 0 ? s.length : end + 4;
    } else if (s.startsWith('\\X\\', i)) { out += String.fromCharCode(parseInt(s.slice(i + 3, i + 5), 16)); i += 5; }
    else if (s.startsWith('\\S\\', i)) { out += String.fromCharCode(s.charCodeAt(i + 3) + 128); i += 4; }
    else if (s.startsWith('\\P', i) && s[i + 3] === '\\') i += 4;
    else if (s.startsWith('\\\\', i)) { out += '\\'; i += 2; }
    else { out += s[i]; i++; }
  }
  return out;
}

/** STEP（ISO 10303-21）の DATA の部分を読む。#番号 → 型と引数 */
export function readStep(text: string): Map<number, StepEntity> {
  const out = new Map<number, StepEntity>();
  const start = text.search(/\bDATA\s*;/);
  if (start < 0) return out;
  let i = text.indexOf(';', start) + 1;
  const n = text.length;
  const ws = () => {
    for (;;) {
      const c = text.charCodeAt(i);
      if (c === 32 || c === 10 || c === 13 || c === 9) i++;
      else if (c === 47 && text.charCodeAt(i + 1) === 42) { const e = text.indexOf('*/', i + 2); i = e < 0 ? n : e + 2; }
      else return;
    }
  };
  const isKw = (c: number) => (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || (c >= 48 && c <= 57) || c === 95;
  const value = (): StepValue => {
    ws();
    const c = text[i];
    if (c === '$' || c === '*') { i++; return null; }
    if (c === '#') { const m = /^#(\d+)/.exec(text.slice(i, i + 24))!; i += m[0].length; return { ref: Number(m[1]) }; }
    if (c === "'") {
      let s = '';
      i++;
      for (;;) {
        const e = text.indexOf("'", i);
        if (e < 0) { s += text.slice(i); i = n; break; }
        s += text.slice(i, e);
        if (text[e + 1] === "'") { s += "'"; i = e + 2; } else { i = e + 1; break; }
      }
      return decodeStepString(s);
    }
    if (c === '"') { const e = text.indexOf('"', i + 1); const s = text.slice(i + 1, e); i = e + 1; return s; }
    if (c === '.') { const e = text.indexOf('.', i + 1); const s = text.slice(i + 1, e); i = e + 1; return { enum: s.toUpperCase() }; }
    if (c === '(') return list();
    if (c && /[-+0-9]/.test(c)) {
      const m = /^[-+]?\d*\.?\d*(?:[eE][-+]?\d+)?/.exec(text.slice(i, i + 40))!;
      i += m[0].length;
      return Number(m[0]);
    }
    if (c && isKw(text.charCodeAt(i))) {
      const s = i;
      while (isKw(text.charCodeAt(i))) i++;
      const type = text.slice(s, i).toUpperCase();
      ws();
      const args = list();
      return { type, value: args.length === 1 ? args[0]! : args };
    }
    throw new Error(`IFC の中身の読み取りで止まりました（${i} 文字目）`);
  };
  const list = (): StepValue[] => {
    ws();
    if (text[i] !== '(') throw new Error(`IFC の中身の読み取りで止まりました（${i} 文字目）`);
    i++;
    const xs: StepValue[] = [];
    ws();
    if (text[i] === ')') { i++; return xs; }
    for (;;) {
      xs.push(value());
      ws();
      if (text[i] === ',') { i++; continue; }
      if (text[i] === ')') { i++; return xs; }
      throw new Error(`IFC の中身の読み取りで止まりました（${i} 文字目）`);
    }
  };
  for (;;) {
    ws();
    if (i >= n || text.startsWith('ENDSEC', i)) break;
    if (text[i] !== '#') { const e = text.indexOf(';', i); if (e < 0) break; i = e + 1; continue; }
    const m = /^#(\d+)\s*=\s*/.exec(text.slice(i, i + 40));
    if (!m) { i = text.indexOf(';', i) + 1 || n; continue; }
    i += m[0].length;
    const id = Number(m[1]);
    if (text[i] === '(') {
      // 複合の形（#1=(A()B());）は使わない。かっこの終わりまで飛ばす
      let depth = 0;
      for (; i < n; i++) {
        const ch = text[i];
        if (ch === "'") {
          // 文字の終わりまで飛ばす。閉じていなければ、ファイルの終わりで止める（初めから読み直して止まらなくなるのを防ぐ）
          i = text.indexOf("'", i + 1);
          while (i >= 0 && text[i + 1] === "'") i = text.indexOf("'", i + 2);
          if (i < 0) { i = n; break; }
          continue;
        }
        if (ch === '(') depth++;
        else if (ch === ')' && --depth === 0) { i++; break; }
      }
      out.set(id, { type: '(COMPLEX)', args: [] });
    } else {
      const s = i;
      while (isKw(text.charCodeAt(i))) i++;
      const type = text.slice(s, i).toUpperCase();
      out.set(id, { type, args: list() });
    }
    ws();
    if (text[i] === ';') i++;
  }
  return out;
}

// ---------------- 図形の計算 ----------------
/** 置き場所：x・y・z の向きと原点（実寸 mm） */
type Frame = { x: Vec3; y: Vec3; z: Vec3; o: Vec3 };
const ID: Frame = { x: { x: 1, y: 0, z: 0 }, y: { x: 0, y: 1, z: 0 }, z: { x: 0, y: 0, z: 1 }, o: { x: 0, y: 0, z: 0 } };
const add = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
const mul = (a: Vec3, k: number): Vec3 => ({ x: a.x * k, y: a.y * k, z: a.z * k });
const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;
const cross = (a: Vec3, b: Vec3): Vec3 => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });
const norm = (a: Vec3): Vec3 | null => { const l = Math.hypot(a.x, a.y, a.z); return l > 1e-12 ? mul(a, 1 / l) : null; };
const dirOf = (f: Frame, v: Vec3): Vec3 => add(add(mul(f.x, v.x), mul(f.y, v.y)), mul(f.z, v.z));
const at = (f: Frame, p: Vec3): Vec3 => add(f.o, dirOf(f, p));
const compose = (a: Frame, b: Frame): Frame => ({ x: dirOf(a, b.x), y: dirOf(a, b.y), z: dirOf(a, b.z), o: at(a, b.o) });
/** 位置を mm の小数3桁にそろえる（m や inch の単位で出る細かなずれを消す） */
const tidy = (p: Vec3): Vec3 => ({ x: Math.round(p.x * 1000) / 1000 + 0, y: Math.round(p.y * 1000) / 1000 + 0, z: Math.round(p.z * 1000) / 1000 + 0 });

export type IfcRestoreReport = {
  schema: string;
  segments: number; fittings: number; links: number;
  /** つながるはずなのに、つながらなかった口の数 */
  unconnected: number;
  /** 近くに管が無かったので捨てた継手の数 */
  lostFittings: number;
  /** 系統が分からず、排水として入れた管と継手の数 */
  guessedSystem: number;
  /** 管でない設備（ダクト・器具など）や、形の読めない管の数 */
  skipped: Record<string, number>;
  /** 型の参照が無い番号を指していたので、型なしで読んだ管・継手の数 */
  missingTypes: number;
  /** 配管にしないで保管した物（壁・床・部屋・ダクトなど）の種類ごとの数。IFC で書き出すと戻る */
  kept: Record<string, number>;
  /** 保管しなかった理由ごとの数（skipped の中にも入っている）。units：長さが mm でない。angles：角度が「度」などで、角度の値を持つ物 */
  notKept: { units: number; angles: number };
};

const SEG_TYPES = new Set(['IFCPIPESEGMENT', 'IFCFLOWSEGMENT']);
const FIT_TYPES = new Set(['IFCPIPEFITTING', 'IFCFLOWFITTING']);
/** 数えるだけの設備（管でない物） */
const OTHER_MEP = new Set([
  'IFCDUCTSEGMENT', 'IFCDUCTFITTING', 'IFCAIRTERMINAL', 'IFCCABLECARRIERSEGMENT', 'IFCCABLECARRIERFITTING', 'IFCCABLESEGMENT',
  'IFCFLOWTERMINAL', 'IFCSANITARYTERMINAL', 'IFCWASTETERMINAL', 'IFCVALVE', 'IFCFLOWCONTROLLER', 'IFCPUMP', 'IFCTANK',
  'IFCFLOWMOVINGDEVICE', 'IFCFLOWSTORAGEDEVICE', 'IFCFLOWTREATMENTDEVICE', 'IFCENERGYCONVERSIONDEVICE',
]);
/** IFC2x3 の IfcFlowSegment などが管でない時の型 */
const NOT_PIPE_TYPES = new Set(['IFCDUCTSEGMENTTYPE', 'IFCDUCTFITTINGTYPE', 'IFCCABLECARRIERSEGMENTTYPE', 'IFCCABLECARRIERFITTINGTYPE', 'IFCCABLESEGMENTTYPE']);
const SYSTEM_ENUM_KIND: Record<string, SystemKind> = {
  DOMESTICCOLDWATER: 'supply', WATERSUPPLY: 'supply', DOMESTICHOTWATER: 'hot', DRAINAGE: 'drain', SEWAGE: 'drain', WASTEWATER: 'drain',
  VENT: 'vent', STORMWATER: 'rain', RAINWATER: 'rain',
};
const FITTING_TYPES: FittingType[] = ['elbow90', 'elbow45', 'tee', 'wye', 'reducer'];
/** 同じ点とみなす距離（mm） */
const SAME = 1;
const near = (a: number, b: number, tol = 5) => Math.abs(a - b) <= tol;

/** 系統の名前から系統の種類（分からなければ null） */
export function kindFromName(name: string): SystemKind | null {
  const s = name.toLowerCase();
  for (const k of Object.keys(SYSTEM_DEFS) as SystemKind[]) if (name.trim() === SYSTEM_DEFS[k].name) return k;
  if (/給湯|hot/.test(s)) return 'hot';
  if (/雨水|雨樋|storm|rain/.test(s)) return 'rain';
  if (/通気|vent/.test(s)) return 'vent';
  if (/排水|汚水|雑排|drain|sewage|sewer|sanitary|waste|soil/.test(s)) return 'drain';
  if (/給水|上水|cold|water|supply/.test(s)) return 'supply';
  return null;
}

/** 外径（mm）に一番近い管径 */
const sizeFromOd = (od: number) => SIZES.reduce((best, s) => (Math.abs(OD_MM[s]! - od) < Math.abs(OD_MM[best]! - od) ? s : best), SIZES[0] as string);
const sizeRank = (s: string) => OD_MM[s] ?? 0;

export function openIfc(bytes: Uint8Array, fileName: string): { doc: CadmixDocument; report: IfcRestoreReport } {
  const text = new TextDecoder('utf-8').decode(bytes);
  if (!/^\s*ISO-10303-21\s*;/.test(text)) throw new Error('IFC のファイルではありません（中身の書き方が IFC ではありません）');
  const schema = (/FILE_SCHEMA\s*\(\s*\(\s*'([^']*)'/i.exec(text)?.[1] ?? '').toUpperCase();
  if (!schema.startsWith('IFC')) throw new Error(`IFC ではありません（${schema || '形式の名前がありません'}）`);
  const m = readStep(text);
  const report: IfcRestoreReport = { schema, segments: 0, fittings: 0, links: 0, unconnected: 0, lostFittings: 0, guessedSystem: 0, skipped: {}, missingTypes: 0, kept: {}, notKept: { units: 0, angles: 0 } };
  const skip = (why: string) => { report.skipped[why] = (report.skipped[why] ?? 0) + 1; };

  const ent = (v: StepValue | undefined): StepEntity | undefined => (v && typeof v === 'object' && 'ref' in v ? m.get(v.ref) : undefined);
  const refs = (v: StepValue | undefined): number[] => (Array.isArray(v) ? v.flatMap((x) => (x && typeof x === 'object' && 'ref' in x ? [x.ref] : [])) : []);
  const num = (v: StepValue | undefined, def = 0): number => (typeof v === 'number' ? v : v && typeof v === 'object' && 'type' in v ? num(v.value, def) : def);
  const strv = (v: StepValue | undefined): string => (typeof v === 'string' ? v : v && typeof v === 'object' && 'type' in v ? strv(v.value) : '');
  const enumv = (v: StepValue | undefined): string => (v && typeof v === 'object' && 'enum' in v ? v.enum : '');

  // ---- 長さの単位（mm への倍率） ----
  const unitK = (u: StepEntity): number | null => {
    if (u.type === 'IFCSIUNIT' && enumv(u.args[1]) === 'LENGTHUNIT' && enumv(u.args[3]) === 'METRE') {
      return ({ MILLI: 1, CENTI: 10, DECI: 100, '': 1000, KILO: 1e6 } as Record<string, number>)[enumv(u.args[2])] ?? 1000;
    }
    if (u.type === 'IFCCONVERSIONBASEDUNIT' && enumv(u.args[1]) === 'LENGTHUNIT') {
      const n = strv(u.args[2]).toUpperCase();
      return n.includes('INCH') ? 25.4 : n.includes('FOOT') || n.includes('FEET') ? 304.8 : null;
    }
    return null;
  };
  let k = 1000;
  const project = [...m.values()].find((e) => e.type === 'IFCPROJECT');
  const assigned = refs(ent(project?.args[8])?.args[0]).map((r) => m.get(r)).filter((u): u is StepEntity => !!u);
  const lengthUnit = [...assigned, ...m.values()].map(unitK).find((x) => x !== null);
  if (lengthUnit) k = lengthUnit;

  // ---- 形 ----
  const point = (v: StepValue | undefined): Vec3 => {
    const c = ent(v)?.args[0];
    const xs = Array.isArray(c) ? c.map((x) => num(x)) : [];
    return { x: (xs[0] ?? 0) * k, y: (xs[1] ?? 0) * k, z: (xs[2] ?? 0) * k };
  };
  const direction = (v: StepValue | undefined): Vec3 | null => {
    const c = ent(v)?.args[0];
    if (!Array.isArray(c)) return null;
    const xs = c.map((x) => num(x));
    return norm({ x: xs[0] ?? 0, y: xs[1] ?? 0, z: xs[2] ?? 0 });
  };
  const axis = (v: StepValue | undefined): Frame => {
    const e = ent(v);
    if (!e || !e.type.startsWith('IFCAXIS2PLACEMENT')) return ID;
    const o = point(e.args[0]);
    if (e.type === 'IFCAXIS2PLACEMENT2D') {
      const x = direction(e.args[1]) ?? ID.x;
      return { x, y: { x: -x.y, y: x.x, z: 0 }, z: ID.z, o };
    }
    const z = direction(e.args[1]) ?? ID.z;
    const ref = direction(e.args[2]) ?? (Math.abs(z.x) < 0.9 ? ID.x : ID.y);
    const x = norm(add(ref, mul(z, -dot(ref, z)))) ?? (Math.abs(z.x) < 0.9 ? ID.x : ID.y);
    return { x, y: cross(z, x), z, o };
  };
  const placeMemo = new Map<number, Frame>();
  const placement = (v: StepValue | undefined, depth = 0): Frame => {
    const r = v && typeof v === 'object' && 'ref' in v ? v.ref : null;
    if (r === null || depth > 64) return ID;
    const memo = placeMemo.get(r);
    if (memo) return memo;
    const e = m.get(r);
    const f = e?.type === 'IFCLOCALPLACEMENT' ? compose(placement(e.args[0], depth + 1), axis(e.args[1])) : ID;
    placeMemo.set(r, f);
    return f;
  };
  const operator = (v: StepValue | undefined): Frame => {
    const e = ent(v);
    if (!e) return ID;
    const s = e.args[3] === null || e.args[3] === undefined ? 1 : num(e.args[3], 1);
    const x = direction(e.args[0]) ?? ID.x, y = direction(e.args[1]) ?? ID.y, z = direction(e.args[4]) ?? ID.z;
    return { x: mul(x, s), y: mul(y, s), z: mul(z, s), o: point(e.args[2]) };
  };

  /** 芯の線を、折れ線の並びにする（実寸）。IfcPolyline と IfcIndexedPolyCurve（点の並び＋区切り）。
   *  IfcIndexedPolyCurve の円弧（IfcArcIndex）は3つの点を結ぶ折れ線で近似する（管にはまっすぐな所だけを使うため） */
  const curvePieces = (c: StepEntity | undefined): Vec3[][] => {
    if (c?.type === 'IFCPOLYLINE') return [refs(c.args[0]).map((x) => point({ ref: x }))];
    if (c?.type !== 'IFCINDEXEDPOLYCURVE') return [];
    const list = ent(c.args[0]);
    if (list?.type !== 'IFCCARTESIANPOINTLIST3D' && list?.type !== 'IFCCARTESIANPOINTLIST2D') return [];
    const pts = (Array.isArray(list.args[0]) ? list.args[0] : []).map((xs) => {
      const v = Array.isArray(xs) ? xs.map((x) => num(x)) : [];
      return { x: (v[0] ?? 0) * k, y: (v[1] ?? 0) * k, z: (v[2] ?? 0) * k };
    });
    const segsArg = c.args[1];
    if (!Array.isArray(segsArg)) return [pts];
    return segsArg.map((sg) => {
      const idx = sg && typeof sg === 'object' && 'type' in sg && Array.isArray(sg.value) ? sg.value.map((x) => num(x)) : [];
      return idx.map((i) => pts[i - 1]).filter((p): p is Vec3 => !!p);
    });
  };
  /** 形の中の「円い棒」：芯の線と半径（実寸） */
  type Rod = { a: Vec3; b: Vec3; r: number };
  const rodsOf = (item: StepEntity | undefined, f: Frame, out: Rod[], depth = 0) => {
    if (!item || depth > 16) return;
    switch (item.type) {
      case 'IFCSWEPTDISKSOLID': {
        const r = num(item.args[1]) * k;
        for (const piece of curvePieces(ent(item.args[0]))) {
          const ps = piece.map((p) => at(f, p));
          for (let i = 0; i + 1 < ps.length; i++) out.push({ a: ps[i]!, b: ps[i + 1]!, r });
        }
        return;
      }
      case 'IFCEXTRUDEDAREASOLID': {
        const prof = ent(item.args[0]);
        if (prof?.type !== 'IFCCIRCLEPROFILEDEF' && prof?.type !== 'IFCCIRCLEHOLLOWPROFILEDEF') return;
        const pos = compose(f, axis(item.args[1]));
        const pp = axis(prof.args[2]).o; // 円の中心のずれ（ふつうは 0）
        const d = direction(item.args[2]) ?? ID.z;
        const depthMm = num(item.args[3]) * k;
        const a0 = { x: pp.x, y: pp.y, z: 0 };
        out.push({ a: at(pos, a0), b: at(pos, add(a0, mul(d, depthMm))), r: num(prof.args[3]) * k });
        return;
      }
      case 'IFCMAPPEDITEM': {
        const src = ent(item.args[0]);
        const rep = ent(src?.args[1]);
        const g = compose(compose(f, operator(item.args[1])), axis(src?.args[0]));
        for (const x of refs(rep?.args[3])) rodsOf(m.get(x), g, out, depth + 1);
        return;
      }
      case 'IFCBOOLEANRESULT': case 'IFCBOOLEANCLIPPINGRESULT':
        rodsOf(ent(item.args[1]), f, out, depth + 1);
        return;
      default:
    }
  };
  const productRods = (e: StepEntity): Rod[] => {
    const f = placement(e.args[5]);
    const out: Rod[] = [];
    for (const rep of refs(ent(e.args[6])?.args[2])) {
      const r = m.get(rep);
      if (r?.type !== 'IFCSHAPEREPRESENTATION') continue;
      for (const it of refs(r.args[3])) rodsOf(m.get(it), f, out);
    }
    return out.filter((x) => Math.hypot(x.b.x - x.a.x, x.b.y - x.a.y, x.b.z - x.a.z) > 1e-6 && x.r > 0);
  };

  // ---- 壁・梁・柱・床の囲み（その物の置き場所の向きで、形の点の一番小さい〜大きい範囲） ----
  const rect = (w: number, h: number): Vec3[] => [{ x: -w / 2, y: -h / 2, z: 0 }, { x: w / 2, y: -h / 2, z: 0 }, { x: w / 2, y: h / 2, z: 0 }, { x: -w / 2, y: h / 2, z: 0 }];
  /** 曲線の点（円は囲む四角の角、円弧は元の円の囲み） */
  const curvePts = (c: StepEntity | undefined, depth = 0): Vec3[] => {
    if (!c || depth > 8) return [];
    if (c.type === 'IFCPOLYLINE' || c.type === 'IFCINDEXEDPOLYCURVE') return curvePieces(c).flat();
    if (c.type === 'IFCCOMPOSITECURVE') return refs(c.args[0]).flatMap((sg) => curvePts(ent(m.get(sg)?.args[2]), depth + 1));
    if (c.type === 'IFCTRIMMEDCURVE') return curvePts(ent(c.args[0]), depth + 1);
    if (c.type === 'IFCCIRCLE') { const f = axis(c.args[0]); return rect(2 * num(c.args[1]) * k, 2 * num(c.args[1]) * k).map((p) => at(f, p)); }
    return [];
  };
  /** 断面の点（断面の置き場所をかけた、押し出しの座標）。H 形・L 形などは囲む四角（中心が置き場所） */
  const profilePts = (prof: StepEntity | undefined, depth = 0): Vec3[] => {
    if (!prof || depth > 8) return [];
    const local = (ps: Vec3[]) => { const f = axis(prof.args[2]); return ps.map((p) => at(f, p)); };
    switch (prof.type) {
      case 'IFCRECTANGLEPROFILEDEF': case 'IFCRECTANGLEHOLLOWPROFILEDEF': case 'IFCROUNDEDRECTANGLEPROFILEDEF':
      case 'IFCISHAPEPROFILEDEF': case 'IFCASYMMETRICISHAPEPROFILEDEF':
        return local(rect(num(prof.args[3]) * k, num(prof.args[4]) * k));
      case 'IFCCIRCLEPROFILEDEF': case 'IFCCIRCLEHOLLOWPROFILEDEF': { const r = num(prof.args[3]) * k; return local(rect(2 * r, 2 * r)); }
      case 'IFCELLIPSEPROFILEDEF': return local(rect(2 * num(prof.args[3]) * k, 2 * num(prof.args[4]) * k));
      case 'IFCLSHAPEPROFILEDEF': case 'IFCUSHAPEPROFILEDEF': case 'IFCTSHAPEPROFILEDEF': case 'IFCCSHAPEPROFILEDEF': case 'IFCZSHAPEPROFILEDEF': {
        const d = num(prof.args[3]) * k;
        return local(rect(num(prof.args[4], d / k) * k, d));
      }
      case 'IFCARBITRARYCLOSEDPROFILEDEF': case 'IFCARBITRARYPROFILEDEFWITHVOIDS': return curvePts(ent(prof.args[2]));
      case 'IFCDERIVEDPROFILEDEF': return profilePts(ent(prof.args[2]), depth + 1);
      default: return [];
    }
  };
  const deepRefs = (v: StepValue | undefined, out: number[]) => {
    if (Array.isArray(v)) for (const x of v) deepRefs(x, out);
    else if (v && typeof v === 'object') { if ('ref' in v) out.push(v.ref); else if ('type' in v) deepRefs(v.value, out); }
  };
  /** 形の中の点（f の座標で）。押し出し・写した物・切り取り・箱・面の集まり */
  const solidPts = (item: StepEntity | undefined, f: Frame, out: Vec3[], depth = 0) => {
    if (!item || depth > 16) return;
    switch (item.type) {
      case 'IFCEXTRUDEDAREASOLID': case 'IFCEXTRUDEDAREASOLIDTAPERED': {
        const pos = compose(f, axis(item.args[1]));
        const v = mul(direction(item.args[2]) ?? ID.z, num(item.args[3]) * k);
        for (const p of profilePts(ent(item.args[0]))) out.push(at(pos, p), at(pos, add(p, v)));
        return;
      }
      case 'IFCMAPPEDITEM': {
        const src = ent(item.args[0]);
        const g = compose(compose(f, operator(item.args[1])), axis(src?.args[0]));
        for (const x of refs(ent(src?.args[1])?.args[3])) solidPts(m.get(x), g, out, depth + 1);
        return;
      }
      case 'IFCBOOLEANRESULT': case 'IFCBOOLEANCLIPPINGRESULT': solidPts(ent(item.args[1]), f, out, depth + 1); return;
      case 'IFCCSGSOLID': solidPts(ent(item.args[0]), f, out, depth + 1); return;
      case 'IFCBOUNDINGBOX': case 'IFCBLOCK': {
        const box = item.type === 'IFCBLOCK';
        const g = box ? compose(f, axis(item.args[0])) : { ...f, o: at(f, point(item.args[0])) };
        const [dx, dy, dz] = [1, 2, 3].map((i) => num(item.args[i]) * k) as [number, number, number];
        for (let i = 0; i < 8; i++) out.push(at(g, { x: i & 1 ? dx : 0, y: i & 2 ? dy : 0, z: i & 4 ? dz : 0 }));
        return;
      }
      case 'IFCFACETEDBREP': case 'IFCFACETEDBREPWITHVOIDS': case 'IFCADVANCEDBREP': case 'IFCPOLYGONALFACESET': case 'IFCTRIANGULATEDFACESET':
      case 'IFCSHELLBASEDSURFACEMODEL': case 'IFCFACEBASEDSURFACEMODEL': {
        // たどれる点を全部集める（面の集まりの点は、その物の形の座標そのもの）
        const seen = new Set<number>();
        const stack: number[] = [];
        deepRefs(item.args, stack);
        while (stack.length && seen.size < 500_000) {
          const id = stack.pop()!;
          if (seen.has(id)) continue;
          seen.add(id);
          const e = m.get(id);
          if (!e) continue;
          if (e.type === 'IFCCARTESIANPOINT') out.push(at(f, point({ ref: id })));
          else if (e.type === 'IFCCARTESIANPOINTLIST3D') {
            for (const xs of Array.isArray(e.args[0]) ? e.args[0] : []) {
              const v = Array.isArray(xs) ? xs.map((x) => num(x) * k) : [];
              out.push(at(f, { x: v[0] ?? 0, y: v[1] ?? 0, z: v[2] ?? 0 }));
            }
          } else deepRefs(e.args, stack);
        }
        return;
      }
      default:
    }
  };
  /** 壁・梁・柱・床の名前と囲み（形が読めない時は名前だけ） */
  const productGeom = (id: number): { box?: IfcBox; name?: string } => {
    const e = m.get(id);
    if (!e || !BUILDING_TYPES[e.type]) return {};
    const nm = strv(e.args[2]).trim();
    const name = nm ? { name: nm } : {};
    const pts: Vec3[] = [];
    for (const rep of refs(ent(e.args[6])?.args[2])) {
      const r = m.get(rep);
      if (r?.type === 'IFCSHAPEREPRESENTATION') for (const it of refs(r.args[3])) solidPts(m.get(it), ID, pts);
    }
    const ok = pts.filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z));
    if (!ok.length) return name;
    const lo = (key: 'x' | 'y' | 'z') => Math.min(...ok.map((p) => p[key])), hi = (key: 'x' | 'y' | 'z') => Math.max(...ok.map((p) => p[key]));
    const f = placement(e.args[5]);
    return { box: { o: tidy(f.o), x: f.x, y: f.y, z: f.z, min: tidy({ x: lo('x'), y: lo('y'), z: lo('z') }), max: tidy({ x: hi('x'), y: hi('y'), z: hi('z') }) }, ...name };
  };

  // ---- 関係（属性・型・系統・材料） ----
  const psetsOf = new Map<number, number[]>(), typeOf = new Map<number, number>(), groupOf = new Map<number, number>(), matOf = new Map<number, number>();
  const push = (map: Map<number, number[]>, key: number, v: number) => map.set(key, [...(map.get(key) ?? []), v]);
  for (const e of m.values()) {
    if (e.type === 'IFCRELDEFINESBYPROPERTIES') { const p = ent(e.args[5]) ? (e.args[5] as StepRef).ref : null; if (p !== null) for (const o of refs(e.args[4])) push(psetsOf, o, p); }
    else if (e.type === 'IFCRELDEFINESBYTYPE') {
      const t = (e.args[5] as StepRef | null)?.ref;
      if (t && m.has(t)) for (const o of refs(e.args[4])) typeOf.set(o, t);
      else if (t) for (const o of refs(e.args[4])) { const ty = m.get(o)?.type ?? ''; if (SEG_TYPES.has(ty) || FIT_TYPES.has(ty)) report.missingTypes++; } // 何も指さない型：型なしで読む
    }
    else if (e.type === 'IFCRELASSIGNSTOGROUP') { const g = (e.args[6] as StepRef | null)?.ref; if (g) for (const o of refs(e.args[4])) if (!groupOf.has(o)) groupOf.set(o, g); }
    else if (e.type === 'IFCRELASSOCIATESMATERIAL') { const mt = (e.args[5] as StepRef | null)?.ref; if (mt) for (const o of refs(e.args[4])) matOf.set(o, mt); }
  }
  /** 物と、その型の属性：Pset 名 → 属性名 → 値 */
  const propsOf = (id: number): Map<string, Map<string, StepValue>> => {
    const out = new Map<string, Map<string, StepValue>>();
    const t = typeOf.get(id);
    const sets = [...(t ? refs(m.get(t)?.args[5]) : []), ...(psetsOf.get(id) ?? [])];
    for (const s of sets) {
      const ps = m.get(s);
      if (ps?.type !== 'IFCPROPERTYSET') continue;
      const map = out.get(strv(ps.args[2])) ?? new Map<string, StepValue>();
      for (const p of refs(ps.args[4])) { const pv = m.get(p); if (pv?.type === 'IFCPROPERTYSINGLEVALUE') map.set(strv(pv.args[0]), pv.args[2] ?? null); }
      out.set(strv(ps.args[2]), map);
    }
    return out;
  };
  const anyProp = (props: Map<string, Map<string, StepValue>>, name: string): StepValue | undefined => {
    for (const [ps, map] of props) if (ps !== 'Pset_CADMIX' && map.has(name)) return map.get(name);
    return undefined;
  };

  const docName = name_(fileName);
  const d = new Draft(createDocument(docName));
  const out = d.doc;
  const sheetId = out.sheets[0]!.id;
  const sysId = (kind: SystemKind) => out.systems.find((s) => s.kind === kind)!.id;
  const systemOf = (id: number, cad: Map<string, StepValue> | undefined): SystemKind => {
    const byCad = cad?.get('System');
    if (byCad !== undefined) { const kk = kindFromName(strv(byCad)); if (kk) return kk; }
    const g = groupOf.get(id) ? m.get(groupOf.get(id)!) : undefined;
    if (g) {
      const kk = (g.type === 'IFCDISTRIBUTIONSYSTEM' ? SYSTEM_ENUM_KIND[enumv(g.args[6])] : undefined) ?? kindFromName(strv(g.args[2])) ?? kindFromName(strv(g.args[5]));
      if (kk) return kk;
    }
    report.guessedSystem++;
    return 'drain';
  };
  const materialOf = (id: number, cad: Map<string, StepValue> | undefined): string => {
    const c = strv(cad?.get('Material'));
    if (MATERIALS.some((x) => x.code === c)) return c;
    const mt = matOf.get(id) ? m.get(matOf.get(id)!) : undefined;
    const n = mt?.type === 'IFCMATERIAL' ? strv(mt.args[0]) : '';
    return MATERIALS.find((x) => x.code === n.trim().toUpperCase())?.code ?? 'VP';
  };

  // ---- 管 ----
  const segs: RawSegment[] = [];
  type PendingFit = { id: number; at: Vec3; pre: string; cad: Map<string, StepValue> | undefined; material: string; systemId: string };
  const pending: PendingFit[] = [];
  const typeName = (id: number) => { const t = typeOf.get(id); return t ? m.get(t)?.type ?? '' : ''; };
  const isPipeType = (id: number) => !NOT_PIPE_TYPES.has(typeName(id));
  const used = new Set<number>(); // 配管・継手にした物
  const countedAs = new Map<number, string>(); // 「入れなかった物」にもう数えた物と、その数え方の名前（保管したら数から引く）
  for (const [id, e] of m) {
    if (OTHER_MEP.has(e.type)) { skip(e.type); countedAs.set(id, e.type); continue; }
    if (!SEG_TYPES.has(e.type) && !FIT_TYPES.has(e.type)) continue;
    if (!isPipeType(id)) { const key = typeName(id).replace(/TYPE$/, ''); skip(key); countedAs.set(id, key); continue; }
    const props = propsOf(id);
    const cad = props.get('Pset_CADMIX');
    const rods = productRods(e);
    if (SEG_TYPES.has(e.type)) {
      if (!rods.length) { skip('形の読めない管'); continue; }
      const rod = rods.reduce((a, b) => (Math.hypot(b.b.x - b.a.x, b.b.y - b.a.y, b.b.z - b.a.z) > Math.hypot(a.b.x - a.a.x, a.b.y - a.a.y, a.b.z - a.a.z) ? b : a));
      let size = strv(cad?.get('Size'));
      if (!(SIZES as readonly string[]).includes(size)) {
        const nd = num(anyProp(props, 'NominalDiameter'), NaN) * k;
        size = Number.isFinite(nd) && (SIZES as readonly string[]).includes(`${Math.round(nd)}A`) ? `${Math.round(nd)}A` : sizeFromOd(rod.r * 2);
      }
      used.add(id);
      segs.push({ start: tidy(rod.a), end: tidy(rod.b), size, material: materialOf(id, cad), systemId: sysId(systemOf(id, cad)) });
    } else {
      // 継手の位置：棒が全部1点から出ていればその点（CAD MIX の形）、そうでなければ置き場所の原点
      const first = rods[0]?.a;
      const pos = first && rods.every((r) => Math.hypot(r.a.x - first.x, r.a.y - first.y, r.a.z - first.z) <= SAME) ? first : placement(e.args[5]).o;
      const t = typeOf.get(id);
      const pre = enumv(e.args[8]) || (t ? enumv(m.get(t)?.args[9]) : '');
      used.add(id);
      pending.push({ id, at: tidy(pos), pre, cad, material: materialOf(id, cad), systemId: sysId(systemOf(id, cad)) });
    }
  }

  // ---- 継手の種類と管径（Pset_CADMIX が無ければ、つながる管の端の向きと管径から） ----
  // 管の端を 1mm の升目に入れておき、継手のまわりの升目（3×3×3）だけを見る
  type End = { at: Vec3; other: Vec3; s: RawSegment };
  const cellKey = (x: number, y: number, z: number) => `${x},${y},${z}`;
  const grid = new Map<string, End[]>();
  for (const s of segs) {
    for (const x of [{ at: s.start, other: s.end, s }, { at: s.end, other: s.start, s }]) {
      const key = cellKey(Math.round(x.at.x / SAME), Math.round(x.at.y / SAME), Math.round(x.at.z / SAME));
      const list = grid.get(key);
      if (list) list.push(x); else grid.set(key, [x]);
    }
  }
  const endsNear = (p: Vec3): End[] => {
    const cx = Math.round(p.x / SAME), cy = Math.round(p.y / SAME), cz = Math.round(p.z / SAME);
    const out: End[] = [];
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) out.push(...(grid.get(cellKey(cx + dx, cy + dy, cz + dz)) ?? []));
    return out;
  };
  const fits: RawFitting[] = [];
  for (const f of pending) {
    const touching = endsNear(f.at).filter((x) => x.s.systemId === f.systemId && Math.hypot(x.at.x - f.at.x, x.at.y - f.at.y, x.at.z - f.at.z) <= SAME);
    const dirs = touching.map((x) => norm({ x: x.other.x - x.at.x, y: x.other.y - x.at.y, z: x.other.z - x.at.z })!).filter(Boolean);
    const sizesNear = [...new Set(touching.map((x) => x.s.size))].sort((a, b) => sizeRank(b) - sizeRank(a));
    let type = strv(f.cad?.get('FittingType')) as FittingType;
    if (!FITTING_TYPES.includes(type)) {
      const angles = dirs.flatMap((a, i) => dirs.slice(i + 1).map((b) => pipeAngle(a, b)));
      const has = (deg: number) => angles.some((x) => near(x, deg));
      if (f.pre === 'TRANSITION') type = 'reducer';
      else if (f.pre === 'JUNCTION' || dirs.length >= 3) type = has(90) ? 'tee' : 'wye';
      else if (has(90)) type = 'elbow90';
      else if (has(135)) type = 'elbow45';
      else if (has(180) && sizesNear.length > 1) type = 'reducer';
      else { skip('種類の分からない継手'); continue; }
    }
    const cadSizes = strv(f.cad?.get('Size')).split(/[×x]/).filter((s) => (SIZES as readonly string[]).includes(s));
    fits.push({ at: f.at, type, sizes: cadSizes.length ? cadSizes : sizesNear, material: f.material, systemId: f.systemId });
  }

  const rb = rebuildPipes(d, sheetId, segs, fits, SAME);
  keepIfcProducts(d, text, m, { schema, used, lengthMm: k, countedAs: (id) => countedAs.get(id), report, frameOf: (id) => placement({ ref: id }), geomOf: productGeom });
  Object.assign(report, { segments: rb.segments, fittings: rb.fittings, links: rb.links, unconnected: rb.unconnected, lostFittings: rb.lostFittings });
  return { doc: d.done(), report };
}

const name_ = (fileName: string) => fileName.replace(/\.(ifc|stp|step)$/i, '').replace(/-IFC2x3$/i, '').trim() || '無題の物件';
