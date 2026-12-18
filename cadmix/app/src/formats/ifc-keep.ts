// IFC の「配管にしない物」（壁・床・部屋・ダクトなど）を、STEP の文のまま保管して、同じ版の IFC に書き戻す。
// - 開く時：階などに入っている物（と部屋）のうち、配管にしなかった物を1つずつ、その物が指す物全部（#番号をたどった先）と一緒に持つ。
//   その物の属性・型・材料の関係（IfcRelDefinesByProperties・ByType・IfcRelAssociatesMaterial）は、相手をその物だけにして持つ。
//   開口（IfcRelVoidsElement）と、その物の部品・接続口（IfcRelAggregates・IfcRelNests）、色（IfcStyledItem）も一緒に持つ。
// - 持ち主の記録（IfcOwnerHistory）・単位・座標の決まり（Body の形の決まり）は、書き出す時に、書き出すファイルの物に付けかえる（増やさない）。
// - 書き出す時：新しい #番号を付け、物は階に入れる（部屋は階にまとめる）。同じファイルから来た物が同じ物を指す時は1つだけ書く。
//   関係は、残っている物どうしでまとめ直す。
import type { ForeignItem, Layer, Vec3 } from '../core/types';
import type { Draft } from '../core/draft';
import { newId } from '../core/ids';
import type { StepEntity, StepValue } from './ifc-import';

type IfcKept = Extract<ForeignItem, { source: 'ifc' }>;
type Frame = { x: Vec3; y: Vec3; z: Vec3; o: Vec3 };

/** 相手を「その物だけ」にして持つ関係（相手の並びは 5 番目の引数） */
const REL_RELATED = new Set(['IFCRELDEFINESBYPROPERTIES', 'IFCRELDEFINESBYTYPE', 'IFCRELASSOCIATESMATERIAL']);
/** その物が元になる関係（元は 5 番目の引数）。関係ごと、その物と一緒に持つ */
const REL_RELATING = new Set(['IFCRELVOIDSELEMENT', 'IFCRELAGGREGATES', 'IFCRELNESTS']);
/** 指していても、たどらない物（書き出す時に付けかえる） */
const NO_DESCEND = new Set(['IFCOWNERHISTORY', 'IFCUNITASSIGNMENT']);
/** 指していたら保管をやめる物（空間の入れ物。書き出す時は CAD MIX の物になる） */
const SPATIAL = new Set(['IFCPROJECT', 'IFCSITE', 'IFCBUILDING', 'IFCBUILDINGSTOREY']);
/** 保管する物の文の合計の上限（文字数）。超えた物は保管しない（.cadmix が大きくなりすぎないように） */
const MAX_KEEP_CHARS = 32_000_000;

// ---------------- STEP の文のまま扱う道具 ----------------
/** DATA の中の文を、#番号 → 「型(引数)」の文字（元のまま）にする。from は DATA の後ろの位置 */
export function stepBodies(text: string, from = 0): Map<number, string> {
  const out = new Map<number, string>();
  const n = text.length;
  let i = from;
  for (;;) {
    // 空白・注釈を飛ばす
    for (;;) {
      const c = text.charCodeAt(i);
      if (c === 32 || c === 10 || c === 13 || c === 9) i++;
      else if (c === 47 && text.charCodeAt(i + 1) === 42) { const e = text.indexOf('*/', i + 2); i = e < 0 ? n : e + 2; }
      else break;
    }
    if (i >= n || text.startsWith('ENDSEC', i)) break;
    const m = /^#(\d+)\s*=\s*/.exec(text.slice(i, i + 40));
    let end = i;
    // 文の終わり（文字の外の ;）を探す
    for (; end < n; end++) {
      const ch = text[end];
      if (ch === "'") {
        end = text.indexOf("'", end + 1);
        while (end >= 0 && text[end + 1] === "'") end = text.indexOf("'", end + 2);
        if (end < 0) { end = n; break; }
      } else if (ch === ';') break;
    }
    if (m) out.set(Number(m[1]), text.slice(i + m[0].length, end).trim());
    i = end + 1;
  }
  return out;
}

/** 文字の外の #番号を、fn の返す文字に置きかえる */
export function mapRefs(body: string, fn: (id: number) => string): string {
  let out = '';
  let i = 0;
  const n = body.length;
  while (i < n) {
    const ch = body[i]!;
    if (ch === "'") {
      let e = body.indexOf("'", i + 1);
      while (e >= 0 && body[e + 1] === "'") e = body.indexOf("'", e + 2);
      e = e < 0 ? n : e + 1;
      out += body.slice(i, e);
      i = e;
    } else if (ch === '#') {
      let e = i + 1;
      while (e < n && body.charCodeAt(e) >= 48 && body.charCodeAt(e) <= 57) e++;
      out += e > i + 1 ? fn(Number(body.slice(i + 1, e))) : '#';
      i = e;
    } else { out += ch; i++; }
  }
  return out;
}

/** 文の中の #番号（文字の外） */
export function refsOf(body: string): number[] {
  const out: number[] = [];
  mapRefs(body, (id) => { out.push(id); return ''; });
  return out;
}

/** 「型(引数, …)」を、型と一番外の引数の文字に分ける */
export function topArgs(body: string): { type: string; args: string[] } {
  const p = body.indexOf('(');
  const type = body.slice(0, p).trim().toUpperCase();
  const args: string[] = [];
  let depth = 0, start = p + 1;
  for (let i = p + 1; i < body.length; i++) {
    const ch = body[i];
    if (ch === "'") {
      i = body.indexOf("'", i + 1);
      while (i >= 0 && body[i + 1] === "'") i = body.indexOf("'", i + 2);
      if (i < 0) break;
    } else if (ch === '(') depth++;
    else if (ch === ')') {
      if (depth === 0) { const a = body.slice(start, i).trim(); if (a || args.length) args.push(a); break; }
      depth--;
    } else if (ch === ',' && depth === 0) { args.push(body.slice(start, i).trim()); start = i + 1; }
  }
  return { type, args };
}

const withArg = (body: string, index: number, value: string) => {
  const { type, args } = topArgs(body);
  args[index] = value;
  return `${type}(${args.join(',')})`;
};

/** 実数を STEP の形で（小数点を必ず入れる。桁は落とさない） */
function reals(vs: number[]): string {
  return vs.map((v0) => {
    const v = Math.abs(v0) < 1e-12 ? 0 : v0;
    const t = String(v).toUpperCase();
    if (t.includes('E')) { const [a, b] = t.split('E'); return `${a!.includes('.') ? a : `${a}.`}E${b}`; }
    return t.includes('.') ? t : `${t}.`;
  }).join(',');
}

/** ファイルの印（同じファイルから来た物どうしを、書き出す時にまとめるため） */
function fileKey(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return `${text.length.toString(36)}-${(h >>> 0).toString(36)}`;
}

// ---------------- 開く時 ----------------
export type IfcKeepReport = {
  kept: Record<string, number>; skipped: Record<string, number>;
  /** 保管しなかった理由ごとの数（skipped の中にも数える）。units：長さが mm でない。angles：角度が「度」などで、角度の値を持つ物 */
  notKept: { units: number; angles: number };
};

/** 角度の値を持つ物（角度の単位がラジアンでない時、ラジアンで書く CAD MIX の IFC に移すと意味が変わる） */
const ANGLE_VALUE = /^IFC(?:REVOLVEDAREASOLID|REVOLVEDAREASOLIDTAPERED)\(|IFC(?:COMPOUND)?PLANEANGLEMEASURE\(|^IFCTRIMMEDCURVE\(.*IFCPARAMETERVALUE\(/;

/**
 * 配管にしなかった物を保管する。used：配管・継手にした物の #番号。lengthMm：長さの単位の mm への倍率。
 * countedAs：開く時にもう「入れなかった物」に数えた物（ダクトなど）の、数え方の名前。保管した分をその数から引く
 */
export function keepIfcProducts(d: Draft, text: string, m: Map<number, StepEntity>, o: {
  schema: string; used: Set<number>; lengthMm: number; countedAs: (id: number) => string | undefined; report: IfcKeepReport;
  /** 置き場所（IfcLocalPlacement）の、入れ子を全部かけた実寸の向きと原点 */
  frameOf: (placementId: number) => Frame;
  /** 壁・梁・柱・床の形の囲みと名前（無い物は空） */
  geomOf?: (id: number) => Pick<IfcKept, 'box' | 'name'>;
}): void {
  const refList = (v: StepValue | undefined, out: number[] = []): number[] => {
    if (Array.isArray(v)) for (const x of v) refList(x, out);
    else if (v && typeof v === 'object') { if ('ref' in v) out.push(v.ref); else if ('type' in v) refList(v.value, out); }
    return out;
  };
  // 保管する候補：階などに入っている物と、部屋
  const candidates = new Set<number>();
  for (const [id, e] of m) {
    if (e.type === 'IFCRELCONTAINEDINSPATIALSTRUCTURE') for (const r of refList(e.args[4])) candidates.add(r);
    else if (e.type === 'IFCSPACE') candidates.add(id);
  }
  for (const id of [...candidates]) {
    const e = m.get(id);
    if (!e || o.used.has(id) || e.type === 'IFCDISTRIBUTIONPORT' || SPATIAL.has(e.type) || e.type === '(COMPLEX)') candidates.delete(id);
  }
  if (!candidates.size) return;
  const { kept, skipped } = o.report;
  const refuse = (id: number) => { if (o.countedAs(id) === undefined) { const t = m.get(id)!.type; skipped[t] = (skipped[t] ?? 0) + 1; } };

  // 長さが mm でない時は、位置がずれるので保管しない。角度がラジアンでない時は、角度の値を持つ物だけ保管しない（下で見る）
  const project = [...m.values()].find((e) => e.type === 'IFCPROJECT');
  const unitIds = refList(m.get(refList(project?.args[8])[0] ?? -1)?.args[0]);
  const angleOk = unitIds.every((u) => {
    const e = m.get(u);
    const isAngle = e?.args.some((a) => a && typeof a === 'object' && 'enum' in a && a.enum === 'PLANEANGLEUNIT');
    if (!e || !isAngle) return true;
    return e.type === 'IFCSIUNIT' && (e.args[3] as { enum?: string } | null)?.enum === 'RADIAN';
  });
  if (o.lengthMm !== 1) { for (const id of candidates) refuse(id); o.report.notKept.units += candidates.size; return; }

  // 逆向きの関係の索引
  const relatedRels = new Map<number, number[]>(), relatingRels = new Map<number, number[]>(), styled = new Map<number, number[]>();
  const push = (map: Map<number, number[]>, k: number, v: number) => { const a = map.get(k); if (a) a.push(v); else map.set(k, [v]); };
  for (const [id, e] of m) {
    if (REL_RELATED.has(e.type)) for (const r of refList(e.args[4])) push(relatedRels, r, id);
    else if (REL_RELATING.has(e.type)) for (const r of refList(e.args[4])) push(relatingRels, r, id);
    else if (e.type === 'IFCSTYLEDITEM') for (const r of refList(e.args[0])) push(styled, r, id);
  }
  const bodies = stepBodies(text, text.search(/\bDATA\s*;/) + 5);
  const file = fileKey(text);
  const layers = new Map<string, string>();
  const layerFor = (type: string) => {
    let id = layers.get(type);
    if (id) return id;
    const name = `IFC_${type.replace(/^IFC/, '')}`;
    id = d.doc.layers.find((l) => l.name === name)?.id;
    if (!id) {
      const layer: Layer = { id: newId(), name, color: 8, lineType: 'CONTINUOUS', visible: true, locked: true };
      d.addLayer(layer);
      id = layer.id;
    }
    layers.set(type, id);
    return id;
  };

  // 置き場所の持ち主（物の 6 番目の引数が置き場所）
  const placeOwner = new Map<number, number>();
  for (const [id, e] of m) {
    const p = e.args[5];
    if (p && typeof p === 'object' && 'ref' in p && m.get(p.ref)?.type === 'IFCLOCALPLACEMENT') placeOwner.set(p.ref, id);
  }
  let nextId = 1;
  for (const id of m.keys()) if (id >= nextId) nextId = id + 1; // 大きいファイルでも止まらないように、1つずつ比べる
  const items: IfcKept[] = [];
  let total = 0;
  for (const root of [...candidates].sort((a, b) => a - b)) {
    const rootType = m.get(root)!.type;
    const set = new Set<number>();
    let bad = false;
    // この物と一緒に持つ物（部品・開口・接続口）。ほかの物（階など）の置き場所に対する置き場所は、実寸の置き場所に書きかえる
    const together = new Set([root]);
    for (const r of relatingRels.get(root) ?? []) for (const x of refList(m.get(r)!.args[5])) together.add(x);
    const absolute = new Set<number>();
    const walk = (start: number) => {
      const stack = [start];
      while (stack.length && !bad) {
        const id = stack.pop()!;
        if (set.has(id)) continue;
        const e = m.get(id);
        // 無い物・空間の入れ物・ほかの保管する物や配管を指していたら、この物は保管しない
        if (!e || !bodies.has(id) || e.type === '(COMPLEX)' || SPATIAL.has(e.type) || (id !== root && (candidates.has(id) || o.used.has(id)))) { bad = true; return; }
        set.add(id);
        if (NO_DESCEND.has(e.type)) continue;
        if (e.type === 'IFCLOCALPLACEMENT') {
          const rel = refList(e.args[0])[0];
          const owner = rel === undefined ? undefined : placeOwner.get(rel);
          if (owner !== undefined && !together.has(owner)) { absolute.add(id); continue; }
        }
        // 関係（相手をこの物だけにする関係）は、相手の並びをたどらない
        const args = REL_RELATED.has(e.type) ? e.args.filter((_, i) => i !== 4) : e.args;
        for (const r of refList(args)) if (!set.has(r)) stack.push(r);
      }
    };
    walk(root);
    for (const r of relatedRels.get(root) ?? []) walk(r);
    for (const r of relatingRels.get(root) ?? []) walk(r);
    // 色：形のどれかを指す IfcStyledItem
    if (!bad) for (const id of [...set]) for (const s of styled.get(id) ?? []) walk(s);
    if (bad) { refuse(root); continue; }
    if (!angleOk && [...set].some((id) => ANGLE_VALUE.test(bodies.get(id)!))) { refuse(root); o.report.notKept.angles++; continue; }
    const lines: string[] = [];
    for (const id of [...set].sort((a, b) => a - b)) {
      const e = m.get(id)!;
      if (absolute.has(id)) {
        const f = o.frameOf(id);
        const pt = nextId++, z = nextId++, x = nextId++, ax = nextId++;
        lines.push(`#${pt}=IFCCARTESIANPOINT((${reals([f.o.x, f.o.y, f.o.z])}));`, `#${z}=IFCDIRECTION((${reals([f.z.x, f.z.y, f.z.z])}));`,
          `#${x}=IFCDIRECTION((${reals([f.x.x, f.x.y, f.x.z])}));`, `#${ax}=IFCAXIS2PLACEMENT3D(#${pt},#${z},#${x});`, `#${id}=IFCLOCALPLACEMENT($,#${ax});`);
        continue;
      }
      const body = REL_RELATED.has(e.type) ? withArg(bodies.get(id)!, 4, `(#${root})`) : bodies.get(id)!;
      lines.push(`#${id}=${body};`);
    }
    const step = lines.join('\n');
    if (total + step.length > MAX_KEEP_CHARS) { refuse(root); continue; }
    total += step.length;
    items.push({ source: 'ifc', kind: 'product', type: rootType, layerId: layerFor(rootType), schema: o.schema, file, root, step, ...o.geomOf?.(root) });
    kept[rootType] = (kept[rootType] ?? 0) + 1;
    const key = o.countedAs(root);
    if (key !== undefined && skipped[key]) { if (--skipped[key] <= 0) delete skipped[key]; }
  }
  d.addForeign(items);
}

// ---------------- 書き出す時 ----------------
/** 書き出すファイルの、付けかえ先の物（#番号の文字） */
export type IfcTargets = {
  ownerHistory: string; context: string; body: string; unitAssignment: string; project: string; site: string; building: string; storey: string;
  /** 階の置き場所（向きはそのまま・原点 0 の物）。実寸で持った置き場所は、これに対する置き場所にする */
  storeyPlacement: string;
  /** 「単位の種類|接頭|名前」（例 LENGTHUNIT|MILLI|METRE、接頭が無ければ空）→ 単位 */
  units: Map<string, string>;
};

const word = (a: string | undefined) => (a ?? '').replace(/^[.']|[.']$/g, '').toUpperCase();

/**
 * 保管した IFC の物を書く。alloc で新しい番号をもらい、put で文を書く。schema が同じ物だけ。
 * 返す物：階に入れる物・部屋（階にまとめる）・プロジェクトに足す座標の決まり
 */
export function writeKeptIfc(foreign: ForeignItem[] | undefined, schema: string, t: IfcTargets, alloc: () => number, put: (id: number, body: string) => void):
  { contained: string[]; spaces: string[]; contexts: string[] } {
  const res = { contained: [] as string[], spaces: [] as string[], contexts: [] as string[] };
  const items = (foreign ?? []).filter((f): f is IfcKept => f.source === 'ifc' && f.schema === schema);
  const byFile = new Map<string, IfcKept[]>();
  for (const f of items) { const g = byFile.get(f.file); if (g) g.push(f); else byFile.set(f.file, [f]); }
  for (const group of byFile.values()) {
    const bodies = new Map<number, string>();
    const related = new Map<number, Set<number>>();
    const roots: { id: number; type: string }[] = [];
    const seenRoots = new Set<number>();
    for (const f of group) {
      if (seenRoots.has(f.root)) continue; // 同じファイルの同じ物は1回だけ書く（.cadmix を手で書きかえた時など）
      seenRoots.add(f.root);
      const own = stepBodies(f.step);
      // 中身の欠けた物（手で書きかえた .cadmix など）は書かない
      if (!own.has(f.root) || [...own.values()].some((b) => !NO_DESCEND.has(topArgs(b).type) && refsOf(b).some((r) => !own.has(r)))) continue;
      roots.push({ id: f.root, type: f.type });
      for (const [id, b] of own) {
        if (!bodies.has(id)) bodies.set(id, b);
        const { type, args } = topArgs(b);
        if (REL_RELATED.has(type)) {
          const s = related.get(id) ?? new Set<number>();
          for (const r of refsOf(args[4] ?? '')) s.add(r);
          related.set(id, s);
        }
      }
    }
    // 付けかえる物
    const mapped = new Map<number, string>();
    const info = new Map<number, { type: string; args: string[] }>();
    for (const [id, b] of bodies) info.set(id, topArgs(b));
    for (const [id, { type, args }] of info) {
      if (type === 'IFCOWNERHISTORY') mapped.set(id, t.ownerHistory);
      else if (type === 'IFCUNITASSIGNMENT') mapped.set(id, t.unitAssignment);
      else if (type === 'IFCPROJECT') mapped.set(id, t.project);
      else if (type === 'IFCSITE') mapped.set(id, t.site);
      else if (type === 'IFCBUILDING') mapped.set(id, t.building);
      else if (type === 'IFCBUILDINGSTOREY') mapped.set(id, t.storey);
      else if (type === 'IFCGEOMETRICREPRESENTATIONCONTEXT' && args[2]?.trim() === '3') mapped.set(id, t.context);
      else if (type === 'IFCSIUNIT') {
        const u = t.units.get(`${word(args[1])}|${args[2] === '$' ? '' : word(args[2])}|${word(args[3])}`);
        if (u) mapped.set(id, u);
      }
    }
    for (const [id, { type, args }] of info) {
      if (type !== 'IFCGEOMETRICREPRESENTATIONSUBCONTEXT') continue;
      const parent = refsOf(args[6] ?? '')[0];
      if (word(args[0]) === 'BODY' && word(args[1]) === 'MODEL' && word(args[8]) === 'MODEL_VIEW' && parent !== undefined && mapped.get(parent) === t.context) mapped.set(id, t.body);
    }
    // 書く物：物・関係・色からたどれる物（付けかえた物の先はたどらない）
    const reach = new Set<number>();
    const stack = [...roots.map((r) => r.id), ...[...info].filter(([, x]) => x.type.startsWith('IFCREL') || x.type === 'IFCSTYLEDITEM').map(([id]) => id)];
    while (stack.length) {
      const id = stack.pop()!;
      if (reach.has(id) || mapped.has(id) || !bodies.has(id)) continue;
      reach.add(id);
      for (const r of refsOf(bodies.get(id)!)) stack.push(r);
    }
    const newRef = new Map<number, string>(mapped);
    const order = [...reach].sort((a, b) => a - b);
    for (const id of order) newRef.set(id, `#${alloc()}`);
    const ref = (id: number) => newRef.get(id) ?? '$';
    for (const id of order) {
      const { type } = info.get(id)!;
      let b = mapRefs(bodies.get(id)!, ref);
      if (type === 'IFCLOCALPLACEMENT' && topArgs(b).args[0] === '$') b = withArg(b, 0, t.storeyPlacement);
      if (REL_RELATED.has(type)) b = withArg(b, 4, `(${[...related.get(id)!].sort((x, y) => x - y).map(ref).join(',')})`);
      put(Number(newRef.get(id)!.slice(1)), b);
      if (type === 'IFCGEOMETRICREPRESENTATIONCONTEXT') res.contexts.push(newRef.get(id)!);
    }
    for (const r of roots) (r.type === 'IFCSPACE' ? res.spaces : res.contained).push(newRef.get(r.id)!);
  }
  return res;
}
