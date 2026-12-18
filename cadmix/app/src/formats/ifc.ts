// IFC 書き出し（公開仕様 ISO 10303-21 の文字形式にそって自作）。IFC4 と IFC2x3 の2つの版。
// - 空間：プロジェクト → 敷地 → 建物 → 階（FL=0）。単位は mm・ラジアン。
// - 管：IFC4 は IfcPipeSegment、IFC2x3 は IfcFlowSegment＋IfcPipeSegmentType。形は管の中心線に沿った丸い棒（IfcSweptDiskSolid）。
// - 継手：IFC4 は IfcPipeFitting、IFC2x3 は IfcFlowFitting＋IfcPipeFittingType。形は中心から口の向きへ短い棒を口の数だけ。
// - 接続口：IfcDistributionPort（向きつき）。IFC4 は IfcRelNests、IFC2x3 は IfcRelConnectsPortToElement で持ち主に付け、
//   つながりは IfcRelConnectsPorts。
// - 系統：IFC4 は IfcDistributionSystem、IFC2x3 は IfcSystem。管径・材料・勾配・管底高は Pset_CADMIX。
// - GUID は図面の id と部材の id から決まる（同じ図面なら同じ GUID）。
// - 線・円・文字・寸法（2D の図形）は入れない（欠ける情報として画面で知らせる）。
// - IFC を開いた時に保管した、配管でない物（壁・部屋など）は、同じ版なら階に入れて書き戻す（ifc-keep.ts）。
import type { CadmixDocument, DuctElement, DuctSystemKind, Fitting, MepElement, PipeSegment, Port, SystemKind, Vec3 } from '../core/types';
import { DUCT_SYSTEMS, MATERIALS, OD_MM, SYSTEM_DEFS } from '../core/catalog';
import { ductFrames, ductLayerName, ductSizeText } from '../core/duct';
import { isRiser } from '../core/pipe';
import { slopeOf, invertAt } from '../core/slope';
import { writeKeptIfc } from './ifc-keep';

export type IfcSchema = 'IFC4' | 'IFC2X3';
/** 形を作る棒の一番短い長さ（mm） */
const MIN_ROD = 1;
const APP_VERSION = '0.5.0';

const SYSTEM_ENUM: Record<SystemKind, string> = {
  supply: 'DOMESTICCOLDWATER', hot: 'DOMESTICHOTWATER', drain: 'DRAINAGE', vent: 'VENT', rain: 'STORMWATER',
};
/** ダクトの系統の IFC の決まった型。給気・還気は空調、排気は排気、外気は換気 */
const DUCT_SYSTEM_ENUM: Record<DuctSystemKind, string> = { sa: 'AIRCONDITIONING', ra: 'AIRCONDITIONING', ea: 'EXHAUST', oa: 'VENTILATION' };
/** ダクトの材料（亜鉛鉄板）。会社の決まりで変えられるよう、ここだけに書く */
const DUCT_MATERIAL = '亜鉛鉄板';
const FITTING_ENUM = { elbow90: 'BEND', elbow45: 'BEND', tee: 'JUNCTION', wye: 'JUNCTION', reducer: 'TRANSITION' } as const;

// ---- STEP の値の書き方 ----
/** 実数（必ず小数点を入れる） */
export function real(v: number): string {
  let x = Math.round(v * 1e6) / 1e6;
  if (Object.is(x, -0) || Math.abs(x) < 1e-9) x = 0;
  const s = x.toString();
  if (/e/i.test(s)) { const [m, e] = s.toUpperCase().split('E'); return `${m!.includes('.') ? m : m + '.'}E${e}`; }
  return s.includes('.') ? s : `${s}.`;
}
/** 文字（日本語などは \X2\ と \X4\ で書く） */
export function str(s: string): string {
  let out = '';
  let wide: string[] = [], wide4: string[] = [];
  const flush = () => {
    if (wide.length) { out += `\\X2\\${wide.join('')}\\X0\\`; wide = []; }
    if (wide4.length) { out += `\\X4\\${wide4.join('')}\\X0\\`; wide4 = []; }
  };
  for (const ch of s) {
    const cp = ch.codePointAt(0)!;
    if (cp >= 0x20 && cp <= 0x7e) {
      flush();
      out += ch === "'" ? "''" : ch === '\\' ? '\\\\' : ch;
    } else if (cp <= 0xffff) {
      if (wide4.length) flush();
      wide.push(cp.toString(16).toUpperCase().padStart(4, '0'));
    } else {
      if (wide.length) flush();
      wide4.push(cp.toString(16).toUpperCase().padStart(8, '0'));
    }
  }
  flush();
  return `'${out}'`;
}

// ---- GUID（22 文字）。id から決まる 128 ビット ----
const B64 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$';
function hash128(s: string): number[] {
  // cyrb128（4つの 32 ビット）
  let h1 = 1779033703, h2 = 3144134277, h3 = 1013904242, h4 = 2773480762;
  for (let i = 0; i < s.length; i++) {
    const k = s.charCodeAt(i);
    h1 = h2 ^ Math.imul(h1 ^ k, 597399067); h2 = h3 ^ Math.imul(h2 ^ k, 2869860233);
    h3 = h4 ^ Math.imul(h3 ^ k, 951274213); h4 = h1 ^ Math.imul(h4 ^ k, 2716044179);
  }
  h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067); h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233);
  h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213); h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179);
  h1 ^= h2 ^ h3 ^ h4; h2 ^= h1; h3 ^= h1; h4 ^= h1;
  return [h1 >>> 0, h2 >>> 0, h3 >>> 0, h4 >>> 0];
}
export function ifcGuid(seed: string): string {
  const w = hash128(seed);
  let n = 0n;
  for (const x of w) n = (n << 32n) | BigInt(x);
  let out = '';
  for (let i = 0; i < 22; i++) { out = B64[Number(n & 63n)]! + out; n >>= 6n; }
  return out;
}

const sub = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const unit = (v: Vec3): Vec3 | null => { const L = Math.hypot(v.x, v.y, v.z); return L < 1e-9 ? null : { x: v.x / L, y: v.y / L, z: v.z / L }; };
const perp = (v: Vec3): Vec3 => { const c = Math.abs(v.z) < 0.9 ? { x: 0, y: 0, z: 1 } : { x: 1, y: 0, z: 0 }; return unit({ x: v.y * c.z - v.z * c.y, y: v.z * c.x - v.x * c.z, z: v.x * c.y - v.y * c.x })!; };

export function exportIfc(doc: CadmixDocument, opts: { schema: IfcSchema; now?: Date }): string {
  const ifc4 = opts.schema === 'IFC4';
  const now = opts.now ?? new Date();
  const lines: string[] = [];
  let next = 1;
  const E = (body: string) => { const id = `#${next++}`; lines.push(`${id}=${body};`); return id; };
  const G = (key: string) => str(ifcGuid(`${doc.id}:${key}`));
  const list = (xs: string[]) => `(${xs.join(',')})`;
  const pt = (p: Vec3) => E(`IFCCARTESIANPOINT((${real(p.x)},${real(p.y)},${real(p.z)}))`);
  const dir = (v: Vec3) => E(`IFCDIRECTION((${real(v.x)},${real(v.y)},${real(v.z)}))`);

  // ---- 持ち主・単位・座標の決まり ----
  const person = E(`IFCPERSON($,${str('CAD MIX')},$,$,$,$,$,$)`);
  const org = E(`IFCORGANIZATION($,${str('CAD MIX')},$,$,$)`);
  const po = E(`IFCPERSONANDORGANIZATION(${person},${org},$)`);
  const app = E(`IFCAPPLICATION(${org},${str(APP_VERSION)},${str('CAD MIX')},${str('CADMIX')})`);
  const stamp = Math.floor(now.getTime() / 1000);
  const oh = E(`IFCOWNERHISTORY(${po},${app},$,.ADDED.,${stamp},$,$,${stamp})`);
  const units = [
    E('IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.)'),
    E('IFCSIUNIT(*,.PLANEANGLEUNIT.,$,.RADIAN.)'),
    E('IFCSIUNIT(*,.AREAUNIT.,$,.SQUARE_METRE.)'),
    E('IFCSIUNIT(*,.VOLUMEUNIT.,$,.CUBIC_METRE.)'),
  ];
  const unitAssign = E(`IFCUNITASSIGNMENT(${list(units)})`);
  const origin = pt({ x: 0, y: 0, z: 0 });
  const axis0 = E(`IFCAXIS2PLACEMENT3D(${origin},$,$)`);
  const ctx = E(`IFCGEOMETRICREPRESENTATIONCONTEXT($,${str('Model')},3,1.E-05,${axis0},$)`);
  const body = E(`IFCGEOMETRICREPRESENTATIONSUBCONTEXT(${str('Body')},${str('Model')},*,*,*,*,${ctx},$,.MODEL_VIEW.,$)`);
  const project = E(`IFCPROJECT(${G('project')},${oh},${str(doc.project.name)},$,$,$,$,(${ctx}),${unitAssign})`);

  // ---- 空間 ----
  const level = doc.levels[0] ?? { name: '1FL', elevation: 0 };
  const sitePl = E(`IFCLOCALPLACEMENT($,${axis0})`);
  const site = E(`IFCSITE(${G('site')},${oh},${str('敷地')},$,$,${sitePl},$,$,.ELEMENT.,$,$,$,$,$)`);
  const bldPl = E(`IFCLOCALPLACEMENT(${sitePl},${axis0})`);
  const building = E(`IFCBUILDING(${G('building')},${oh},${str('建物')},$,$,${bldPl},$,$,.ELEMENT.,$,$,$)`);
  const stPl = E(`IFCLOCALPLACEMENT(${bldPl},${axis0})`);
  const storey = E(`IFCBUILDINGSTOREY(${G('storey')},${oh},${str(level.name)},$,$,${stPl},$,$,.ELEMENT.,${real(level.elevation)})`);
  E(`IFCRELAGGREGATES(${G('agg-project')},${oh},$,$,${project},(${site}))`);
  E(`IFCRELAGGREGATES(${G('agg-site')},${oh},$,$,${site},(${building}))`);
  E(`IFCRELAGGREGATES(${G('agg-building')},${oh},$,$,${building},(${storey}))`);

  // ---- 部材 ----
  const sysById = new Map(doc.systems.map((s) => [s.id, s] as const));
  const od = (size: string) => OD_MM[size] ?? 60;
  const elementRef = new Map<string, string>(); // mep id → #
  const portRef = new Map<string, string>();    // port id → #
  const elementPl = new Map<string, string>();
  const typeRefs = new Map<string, { type: string; members: string[] }>();
  const segsOf = Object.values(doc.mep).filter((e): e is PipeSegment => e.kind === 'segment');
  const fitsOf = Object.values(doc.mep).filter((e): e is Fitting => e.kind === 'fitting');

  const shape = (items: string[]) => {
    const rep = E(`IFCSHAPEREPRESENTATION(${body},${str('Body')},${str('AdvancedSweptSolid')},${list(items)})`);
    return E(`IFCPRODUCTDEFINITIONSHAPE($,$,(${rep}))`);
  };
  const rod = (a0: Vec3, b0: Vec3, r: number) => {
    // とても短い棒（0.1mm 未満）は IfcOpenShell などで形が作れないので、中点から 1mm に伸ばして描く
    let a = a0, b = b0;
    const d = sub(b0, a0), len = Math.hypot(d.x, d.y, d.z);
    if (len < MIN_ROD) {
      const u = unit(d) ?? { x: 1, y: 0, z: 0 };
      const m = { x: (a0.x + b0.x) / 2, y: (a0.y + b0.y) / 2, z: (a0.z + b0.z) / 2 };
      a = { x: m.x - u.x * MIN_ROD / 2, y: m.y - u.y * MIN_ROD / 2, z: m.z - u.z * MIN_ROD / 2 };
      b = { x: m.x + u.x * MIN_ROD / 2, y: m.y + u.y * MIN_ROD / 2, z: m.z + u.z * MIN_ROD / 2 };
    }
    const poly = E(`IFCPOLYLINE((${pt(a)},${pt(b)}))`);
    return E(`IFCSWEPTDISKSOLID(${poly},${real(r)},$,${ifc4 ? '$,$' : '0.,1.'})`);
  };
  const portOut = (p: Port): Vec3 => {
    const owner = doc.mep[p.ownerId]!;
    if (owner.kind === 'segment') {
      const other = owner.portIds[0] === p.id ? owner.end : owner.start;
      return unit(sub(p.at, other)) ?? { x: 1, y: 0, z: 0 };
    }
    // 継手の口：つながる管の反対の端の向き
    const q = p.connectedTo ? doc.ports[p.connectedTo] : undefined;
    const seg = q ? doc.mep[q.ownerId] : undefined;
    if (seg?.kind === 'segment') {
      const far = seg.portIds[0] === q!.id ? seg.end : seg.start;
      return unit(sub(far, p.at)) ?? { x: 1, y: 0, z: 0 };
    }
    return { x: 1, y: 0, z: 0 };
  };

  const addElement = (e: MepElement) => {
    const sys = sysById.get(e.systemId)!;
    const pl = E(`IFCLOCALPLACEMENT(${stPl},${axis0})`);
    elementPl.set(e.id, pl);
    let items: string[];
    let name: string, cls: string, pre: string, typeKey: string;
    if (e.kind === 'segment') {
      items = [rod(e.start, e.end, od(e.size) / 2)];
      name = `${SYSTEM_DEFS[sys.kind].mark} ${e.size}${isRiser(e) ? '（立て管）' : ''}`;
      cls = ifc4 ? 'IFCPIPESEGMENT' : 'IFCFLOWSEGMENT'; pre = 'RIGIDSEGMENT'; typeKey = `seg:${e.size}:${e.material}`;
    } else {
      items = [];
      for (const pid of e.portIds) {
        const p = doc.ports[pid]!;
        const v = portOut(p);
        const r = od(p.size) / 2;
        const len = Math.max(od(p.size), 10);
        items.push(rod(e.at, { x: e.at.x + v.x * len, y: e.at.y + v.y * len, z: e.at.z + v.z * len }, r));
      }
      name = `${e.type === 'elbow90' ? 'エルボ 90°' : e.type === 'elbow45' ? 'エルボ 45°' : e.type === 'tee' ? 'チーズ' : e.type === 'wye' ? 'Y管 45°' : 'レジューサ'} ${e.sizes.join('×')}`;
      cls = ifc4 ? 'IFCPIPEFITTING' : 'IFCFLOWFITTING'; pre = FITTING_ENUM[e.type]; typeKey = `fit:${e.type}:${e.sizes.join('x')}:${e.material}`;
    }
    const shp = shape(items);
    const ref = ifc4
      ? E(`${cls}(${G(e.id)},${oh},${str(name)},$,$,${pl},${shp},$,.${pre}.)`)
      : E(`${cls}(${G(e.id)},${oh},${str(name)},$,$,${pl},${shp},$)`);
    elementRef.set(e.id, ref);
    if (!ifc4) {
      let t = typeRefs.get(typeKey);
      if (!t) {
        const tcls = e.kind === 'segment' ? 'IFCPIPESEGMENTTYPE' : 'IFCPIPEFITTINGTYPE';
        t = { type: E(`${tcls}(${G(`type:${typeKey}`)},${oh},${str(name)},$,$,$,$,$,$,.${pre}.)`), members: [] };
        typeRefs.set(typeKey, t);
      }
      t.members.push(ref);
    }
    // 接続口
    const myPorts: string[] = [];
    e.portIds.forEach((pid, i) => {
      const p = doc.ports[pid]!;
      const v = portOut(p);
      const ppl = E(`IFCLOCALPLACEMENT(${pl},${E(`IFCAXIS2PLACEMENT3D(${pt(p.at)},${dir(v)},${dir(perp(v))})`)})`);
      const pname = str(`口${i + 1} ${p.size}`);
      const pref = ifc4
        ? E(`IFCDISTRIBUTIONPORT(${G(`port:${pid}`)},${oh},${pname},$,$,${ppl},$,.SOURCEANDSINK.,.PIPE.,.${SYSTEM_ENUM[sys.kind]}.)`)
        : E(`IFCDISTRIBUTIONPORT(${G(`port:${pid}`)},${oh},${pname},$,$,${ppl},$,.SOURCEANDSINK.)`);
      portRef.set(pid, pref);
      myPorts.push(pref);
      if (!ifc4) E(`IFCRELCONNECTSPORTTOELEMENT(${G(`portrel:${pid}`)},${oh},$,$,${pref},${ref})`);
    });
    if (ifc4) E(`IFCRELNESTS(${G(`nest:${e.id}`)},${oh},$,$,${ref},${list(myPorts)})`);
  };
  for (const e of [...segsOf, ...fitsOf]) addElement(e);

  // ---- ダクト：角は IfcRectangleProfileDef、丸は IfcCircleProfileDef を中心の線に沿って押し出す ----
  const ductRef = new Map<string, string>();
  const ducts = Object.values(doc.ducts ?? {});
  const pl2 = ducts.length ? E(`IFCAXIS2PLACEMENT2D(${E('IFCCARTESIANPOINT((0.,0.))')},$)`) : '';
  const up = ducts.length ? dir({ x: 0, y: 0, z: 1 }) : '';
  const profiles = new Map<string, string>();
  const profile = (d: DuctElement) => {
    const key = `${d.shape}:${d.width}:${d.height}`;
    let p = profiles.get(key);
    if (!p) {
      p = d.shape === 'rect' ? E(`IFCRECTANGLEPROFILEDEF(.AREA.,$,${pl2},${real(d.width)},${real(d.height)})`) : E(`IFCCIRCLEPROFILEDEF(.AREA.,$,${pl2},${real(d.width / 2)})`);
      profiles.set(key, p);
    }
    return p;
  };
  /** from から u の向きへ len だけ押し出す（断面の幅は水平、高さは上下） */
  // 断面の X の向きは、ダクトの幅の向き（立てダクトは、つながる横のダクトから曲がって上がった向き）
  const frames = ductFrames(doc);
  const extrude = (d: DuctElement, from: Vec3, u: Vec3, len: number, w?: Vec3) => {
    const x = w ?? unit({ x: -u.y, y: u.x, z: 0 }) ?? perp(u);
    const pos = E(`IFCAXIS2PLACEMENT3D(${pt(from)},${dir(u)},${dir(x)})`);
    return E(`IFCEXTRUDEDAREASOLID(${profile(d)},${pos},${up},${real(Math.max(MIN_ROD, len))})`);
  };
  const swept = (items: string[]) => {
    const rep = E(`IFCSHAPEREPRESENTATION(${body},${str('Body')},${str('SweptSolid')},${list(items)})`);
    return E(`IFCPRODUCTDEFINITIONSHAPE($,$,(${rep}))`);
  };
  for (const d of ducts) {
    const pl = E(`IFCLOCALPLACEMENT(${stPl},${axis0})`);
    const size = ductSizeText(d), mark = DUCT_SYSTEMS[d.system].mark;
    let items: string[], name: string, cls: string, pre: string, tcls: string;
    if (d.kind === 'duct') {
      const u = unit(sub(d.end, d.start)) ?? { x: 1, y: 0, z: 0 };
      items = [extrude(d, d.start, u, Math.hypot(d.end.x - d.start.x, d.end.y - d.start.y, d.end.z - d.start.z), frames.get(d.id)?.w)];
      name = `${mark} ${size}`; cls = ifc4 ? 'IFCDUCTSEGMENT' : 'IFCFLOWSEGMENT'; pre = 'RIGIDSEGMENT'; tcls = 'IFCDUCTSEGMENTTYPE';
    } else {
      // エルボ：曲がり角から、入ってくる向きの後ろと出ていく向きの前へ、大きさの半分ずつ
      const a = doc.ducts![d.segIds[0]], b = doc.ducts![d.segIds[1]];
      const uin = a?.kind === 'duct' ? unit(sub(a.end, a.start)) ?? { x: 1, y: 0, z: 0 } : { x: 1, y: 0, z: 0 };
      const uout = b?.kind === 'duct' ? unit(sub(b.end, b.start)) ?? uin : uin;
      const L = Math.max(d.width, d.height) / 2;
      items = [extrude(d, { x: d.at.x - uin.x * L, y: d.at.y - uin.y * L, z: d.at.z - uin.z * L }, uin, L, frames.get(d.segIds[0])?.w), extrude(d, d.at, uout, L, frames.get(d.segIds[1])?.w)];
      name = `${d.shape === 'rect' ? '角' : '丸'}エルボ ${d.angle}° ${size}`; cls = ifc4 ? 'IFCDUCTFITTING' : 'IFCFLOWFITTING'; pre = 'BEND'; tcls = 'IFCDUCTFITTINGTYPE';
    }
    const shp = swept(items);
    const ref = ifc4 ? E(`${cls}(${G(d.id)},${oh},${str(name)},$,$,${pl},${shp},$,.${pre}.)`) : E(`${cls}(${G(d.id)},${oh},${str(name)},$,$,${pl},${shp},$)`);
    ductRef.set(d.id, ref);
    if (!ifc4) {
      const typeKey = `duct:${d.kind}:${d.shape}:${size}`;
      let t = typeRefs.get(typeKey);
      if (!t) { t = { type: E(`${tcls}(${G(`type:${typeKey}`)},${oh},${str(name)},$,$,$,$,$,$,.${pre}.)`), members: [] }; typeRefs.set(typeKey, t); }
      t.members.push(ref);
    }
  }

  // つながり（片方から1回だけ）
  const done = new Set<string>();
  for (const p of Object.values(doc.ports)) {
    if (!p.connectedTo || done.has(p.id) || !portRef.has(p.connectedTo)) continue;
    done.add(p.id); done.add(p.connectedTo);
    E(`IFCRELCONNECTSPORTS(${G(`conn:${[p.id, p.connectedTo].sort().join(':')}`)},${oh},$,$,${portRef.get(p.id)},${portRef.get(p.connectedTo)},$)`);
  }
  if (!ifc4) for (const [key, t] of typeRefs) E(`IFCRELDEFINESBYTYPE(${G(`deftype:${key}`)},${oh},$,$,${list(t.members)},${t.type})`);

  // IFC を開いた時に保管した物（同じ版の時だけ）。持ち主・単位・座標の決まりは、このファイルの物に付けかえる
  const kept = writeKeptIfc(doc.foreign, opts.schema, {
    ownerHistory: oh, context: ctx, body, unitAssignment: unitAssign, project, site, building, storey, storeyPlacement: stPl,
    units: new Map([['LENGTHUNIT|MILLI|METRE', units[0]!], ['PLANEANGLEUNIT||RADIAN', units[1]!], ['AREAUNIT||SQUARE_METRE', units[2]!], ['VOLUMEUNIT||CUBIC_METRE', units[3]!]]),
  }, () => next++, (id, b) => { lines.push(`#${id}=${b};`); });
  if (kept.contexts.length) {
    const at = Number(project.slice(1)) - 1;
    lines[at] = lines[at]!.replace(`(${ctx}),${unitAssign})`, `${list([ctx, ...kept.contexts])},${unitAssign})`);
  }
  if (kept.spaces.length) E(`IFCRELAGGREGATES(${G('agg-storey-kept')},${oh},$,$,${storey},${list(kept.spaces)})`);

  // 階に入れる
  const all = [...elementRef.values(), ...ductRef.values(), ...kept.contained];
  if (all.length) E(`IFCRELCONTAINEDINSPATIALSTRUCTURE(${G('contained')},${oh},$,$,${list(all)},${storey})`);

  // 系統
  for (const s of doc.systems) {
    const members = Object.values(doc.mep).filter((e) => e.systemId === s.id).map((e) => elementRef.get(e.id)!);
    if (!members.length) continue;
    const sys = ifc4
      ? E(`IFCDISTRIBUTIONSYSTEM(${G(`system:${s.id}`)},${oh},${str(s.name)},$,$,$,.${SYSTEM_ENUM[s.kind]}.)`)
      : E(`IFCSYSTEM(${G(`system:${s.id}`)},${oh},${str(s.name)},$,$)`);
    E(`IFCRELASSIGNSTOGROUP(${G(`group:${s.id}`)},${oh},$,$,${list(members)},$,${sys})`);
    E(`IFCRELSERVICESBUILDINGS(${G(`serves:${s.id}`)},${oh},$,$,${sys},(${building}))`);
  }

  // ダクトの系統
  for (const k of Object.keys(DUCT_SYSTEMS) as DuctSystemKind[]) {
    const members = ducts.filter((d) => d.system === k).map((d) => ductRef.get(d.id)!);
    if (!members.length) continue;
    const sys = ifc4
      ? E(`IFCDISTRIBUTIONSYSTEM(${G(`ductsystem:${k}`)},${oh},${str(ductLayerName(k))},$,$,$,.${DUCT_SYSTEM_ENUM[k]}.)`)
      : E(`IFCSYSTEM(${G(`ductsystem:${k}`)},${oh},${str(ductLayerName(k))},$,$)`);
    E(`IFCRELASSIGNSTOGROUP(${G(`ductgroup:${k}`)},${oh},$,$,${list(members)},$,${sys})`);
    E(`IFCRELSERVICESBUILDINGS(${G(`ductserves:${k}`)},${oh},$,$,${sys},(${building}))`);
  }

  // 材料
  const byMat = new Map<string, string[]>();
  for (const e of [...segsOf, ...fitsOf]) byMat.set(e.material, [...(byMat.get(e.material) ?? []), elementRef.get(e.id)!]);
  for (const [code, members] of byMat) {
    const desc = MATERIALS.find((m) => m.code === code)?.name ?? code;
    const mat = ifc4 ? E(`IFCMATERIAL(${str(code)},${str(desc)},$)`) : E(`IFCMATERIAL(${str(code)})`);
    E(`IFCRELASSOCIATESMATERIAL(${G(`mat:${code}`)},${oh},$,$,${list(members)},${mat})`);
  }

  if (ducts.length) {
    const mat = ifc4 ? E(`IFCMATERIAL(${str(DUCT_MATERIAL)},$,$)`) : E(`IFCMATERIAL(${str(DUCT_MATERIAL)})`);
    E(`IFCRELASSOCIATESMATERIAL(${G('mat:duct')},${oh},$,$,${list([...ductRef.values()])},${mat})`);
  }

  // 属性（Pset_CADMIX）と、標準の管の属性（呼び径・外径）
  const sv = (name: string, value: string) => E(`IFCPROPERTYSINGLEVALUE(${str(name)},$,${value},$)`);
  for (const e of [...segsOf, ...fitsOf]) {
    const sys = sysById.get(e.systemId)!;
    const props = [sv('System', `IFCLABEL(${str(sys.name)})`), sv('Material', `IFCLABEL(${str(e.material)})`)];
    if (e.kind === 'segment') {
      props.push(sv('Size', `IFCLABEL(${str(e.size)})`));
      const s = slopeOf(e);
      if (Number.isFinite(s) && s > 0) props.push(sv('Slope', `IFCREAL(${real(s)})`));
      props.push(sv('InvertLevelStart', `IFCLENGTHMEASURE(${real(invertAt(e, 0))})`), sv('InvertLevelEnd', `IFCLENGTHMEASURE(${real(invertAt(e, 1))})`));
      const std = [sv('NominalDiameter', `IFCPOSITIVELENGTHMEASURE(${real(parseFloat(e.size))})`), sv('OuterDiameter', `IFCPOSITIVELENGTHMEASURE(${real(od(e.size))})`)];
      const ps2 = E(`IFCPROPERTYSET(${G(`pstd:${e.id}`)},${oh},${str('Pset_PipeSegmentTypeCommon')},$,${list(std)})`);
      E(`IFCRELDEFINESBYPROPERTIES(${G(`rpstd:${e.id}`)},${oh},$,$,(${elementRef.get(e.id)}),${ps2})`);
    } else {
      props.push(sv('Size', `IFCLABEL(${str(e.sizes.join('×'))})`), sv('FittingType', `IFCLABEL(${str(e.type)})`));
    }
    const ps = E(`IFCPROPERTYSET(${G(`pset:${e.id}`)},${oh},${str('Pset_CADMIX')},$,${list(props)})`);
    E(`IFCRELDEFINESBYPROPERTIES(${G(`rpset:${e.id}`)},${oh},$,$,(${elementRef.get(e.id)}),${ps})`);
  }

  for (const d of ducts) {
    const props = [sv('System', `IFCLABEL(${str(ductLayerName(d.system))})`), sv('Shape', `IFCLABEL(${str(d.shape === 'rect' ? '角' : '丸')})`), sv('Size', `IFCLABEL(${str(ductSizeText(d))})`),
      sv('Width', `IFCPOSITIVELENGTHMEASURE(${real(d.width)})`), sv('Height', `IFCPOSITIVELENGTHMEASURE(${real(d.height)})`), sv('Material', `IFCLABEL(${str(DUCT_MATERIAL)})`)];
    if (d.kind === 'ductElbow') props.push(sv('FittingType', `IFCLABEL(${str(`elbow${d.angle}`)})`));
    const ps = E(`IFCPROPERTYSET(${G(`pset:${d.id}`)},${oh},${str('Pset_CADMIX')},$,${list(props)})`);
    E(`IFCRELDEFINESBYPROPERTIES(${G(`rpset:${d.id}`)},${oh},$,$,(${ductRef.get(d.id)}),${ps})`);
  }

  const view = ifc4 ? 'ReferenceView_V1.2' : 'CoordinationView_V2.0';
  const iso = now.toISOString().slice(0, 19);
  return [
    'ISO-10303-21;',
    'HEADER;',
    `FILE_DESCRIPTION(('ViewDefinition [${view}]'),'2;1');`,
    `FILE_NAME(${str(`${doc.project.name}.ifc`)},'${iso}',(''),(''),'CAD MIX ${APP_VERSION}','CAD MIX','');`,
    `FILE_SCHEMA(('${opts.schema}'));`,
    'ENDSEC;',
    'DATA;',
    ...lines,
    'ENDSEC;',
    'END-ISO-10303-21;',
    '',
  ].join('\n');
}
