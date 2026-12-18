// M8 A：ダクト（角・丸）。点を順に置くと、まっすぐな所はダクト、45°・90° に曲がる所はエルボになる。
// 1つの道のりは同じ高さ（ダクトの中心の高さ）。立て（上下の）ダクトはまだ描けない。
// 管（mep）とは別の入れ物（doc.ducts）に持つので、ダクトの無い図面と管の処理は前と同じ。
import type { CadmixDocument, DuctElement, DuctFitting, DuctSegment, DuctShape, DuctSystemKind, Layer, Vec2, Vec3 } from './types';
import { DUCT_SYSTEMS, TOL } from './catalog';
import { dist3, turnAngle3 } from './geom';
import { newId } from './ids';
import { isEditable } from './layers';

/** ダクトの大きさ（幅・高さ・直径）として使える範囲（mm） */
export const DUCT_SIZE_MIN = 50;
export const DUCT_SIZE_MAX = 3000;
const ANGLE_TOL = 0.5; // 度

export type DuctRunInput = {
  sheetId: string; points: Vec2[]; system: DuctSystemKind; shape: DuctShape;
  /** 幅（丸は直径）・高さ（丸では使わない）。mm */
  width: number; height: number;
  /** ダクトの中心の高さ（FL から mm） */
  z: number;
};

const num = (v: number) => String(Math.round(v * 10) / 10);
/** 大きさの書き方：角は「400×300」、丸は「φ250」 */
export const ductSizeText = (d: { shape: DuctShape; width: number; height: number }) => (d.shape === 'round' ? `φ${num(d.width)}` : `${num(d.width)}×${num(d.height)}`);
export const ductLayerName = (k: DuctSystemKind) => `ダクト ${DUCT_SYSTEMS[k].name}`;
const okSize = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= DUCT_SIZE_MIN && v <= DUCT_SIZE_MAX;

/** 大きさ・高さを確かめる。だめな時は日本語の Error を投げる */
function checkDuct(d: { shape: DuctShape; width: number; height: number; z: number }) {
  const round = d.shape === 'round';
  const range = `${DUCT_SIZE_MIN}〜${DUCT_SIZE_MAX} ミリ`;
  if (!okSize(d.width)) throw new Error(`ダクトの${round ? '直径' : '幅'}は ${range}にしてください（今は ${d.width}）`);
  if (!round && !okSize(d.height)) throw new Error(`ダクトの高さは ${range}にしてください（今は ${d.height}）`);
  if (!Number.isFinite(d.z)) throw new Error('ダクトの高さ（FL から）が数ではありません');
}

/** 系統のレイヤー（無ければ作る） */
function systemLayer(layers: Layer[], system: DuctSystemKind): { layers: Layer[]; layer: Layer } {
  const name = ductLayerName(system);
  const found = layers.find((l) => l.name === name);
  if (found) return { layers, layer: found };
  const def = DUCT_SYSTEMS[system];
  const layer: Layer = { id: newId(), name, color: def.aci, lineType: def.lineType, visible: true, locked: false };
  return { layers: [...layers, layer], layer };
}

/** 点の並びからダクトとエルボを作る。だめな時は日本語の Error を投げる */
export function addDuctRun(doc: CadmixDocument, inp: DuctRunInput): { doc: CadmixDocument; ids: string[] } {
  const round = inp.shape === 'round';
  checkDuct(inp);
  if (inp.points.length < 2) throw new Error('ダクトの点は 2 つ以上置いてください');
  const P: Vec3[] = inp.points.map((p) => ({ x: p.x, y: p.y, z: inp.z }));
  for (let i = 1; i < P.length; i++) if (dist3(P[i - 1]!, P[i]!) <= TOL) throw new Error('ダクトの長さが 0 の所があります（同じ点が続いています）');
  // まっすぐ続く点は1本にまとめ、曲がり角の角度を調べる
  const pts: Vec3[] = [P[0]!];
  const angles: (45 | 90)[] = [];
  for (let i = 1; i < P.length - 1; i++) {
    const ang = turnAngle3(pts[pts.length - 1]!, P[i]!, P[i + 1]!);
    if (ang <= ANGLE_TOL) continue;
    if (Math.abs(ang - 90) <= ANGLE_TOL) angles.push(90);
    else if (Math.abs(ang - 45) <= ANGLE_TOL) angles.push(45);
    else throw new Error(`ダクトの曲がり角は 45° か 90° にしてください（今は ${Math.round(ang)}°）`);
    pts.push(P[i]!);
  }
  pts.push(P[P.length - 1]!);

  const { layers, layer } = systemLayer(doc.layers, inp.system);
  const common = { sheetId: inp.sheetId, layerId: layer.id, system: inp.system, shape: inp.shape, width: inp.width, height: round ? inp.width : inp.height, runId: newId() };
  const ducts: Record<string, DuctElement> = { ...(doc.ducts ?? {}) };
  const segIds: string[] = [];
  const ids: string[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const s: DuctSegment = { id: newId(), kind: 'duct', ...common, start: pts[i]!, end: pts[i + 1]! };
    ducts[s.id] = s; segIds.push(s.id); ids.push(s.id);
  }
  angles.forEach((angle, i) => {
    const f: DuctFitting = { id: newId(), kind: 'ductElbow', ...common, at: pts[i + 1]!, angle, segIds: [segIds[i]!, segIds[i + 1]!] };
    ducts[f.id] = f; ids.push(f.id);
  });
  return { doc: { ...doc, layers, ducts }, ids };
}

export type DuctPropChange = Partial<{ system: DuctSystemKind; shape: DuctShape; width: number; height: number; z: number }>;

/**
 * 選んだダクト・エルボの系統・形・大きさ・中心の高さを変える。1つの道のりはいつも同じなので、選んだ物の道のり全体を変える。
 * ロックした・見えないレイヤーの物は変えない。何も変わらない時は同じ図面を返す。だめな値は日本語の Error を投げる
 */
export function setDuctProps(doc: CadmixDocument, ids: string[], change: DuctPropChange): { doc: CadmixDocument; count: number } {
  if (!doc.ducts) return { doc, count: 0 };
  const runs = new Set(ids.map((id) => doc.ducts![id]?.runId).filter((r): r is string => !!r));
  const targets = Object.values(doc.ducts).filter((e) => runs.has(e.runId) && isEditable(doc, e.id));
  let layers = doc.layers;
  const ducts = { ...doc.ducts };
  let count = 0;
  for (const e of targets) {
    const shape = change.shape ?? e.shape;
    const width = change.width ?? e.width;
    // 丸は高さ＝直径。丸から角に戻す時は、今の直径から始める
    const height = shape === 'round' ? width : change.height ?? e.height;
    const z0 = e.kind === 'duct' ? e.start.z : e.at.z;
    const z = change.z ?? z0;
    checkDuct({ shape, width, height, z });
    const system = change.system ?? e.system;
    let layerId = e.layerId;
    if (system !== e.system) { const r = systemLayer(layers, system); layers = r.layers; layerId = r.layer.id; }
    if (shape === e.shape && width === e.width && height === e.height && z === z0 && system === e.system) continue;
    const common = { system, layerId, shape, width, height };
    ducts[e.id] = e.kind === 'duct'
      ? { ...e, ...common, start: { ...e.start, z }, end: { ...e.end, z } }
      : { ...e, ...common, at: { ...e.at, z } };
    count++;
  }
  return count ? { doc: { ...doc, layers, ducts }, count } : { doc, count: 0 };
}

/** ダクトを消す。消したダクトにくっついていたエルボも消す。ロックしたレイヤーの物は消さない */
export function deleteDucts(doc: CadmixDocument, ids: string[]): { doc: CadmixDocument; count: number } {
  if (!doc.ducts) return { doc, count: 0 };
  const locked = new Set(doc.layers.filter((l) => l.locked).map((l) => l.id));
  const ducts = { ...doc.ducts };
  let count = 0;
  for (const id of ids) { const e = ducts[id]; if (e && !locked.has(e.layerId)) { delete ducts[id]; count++; } }
  if (!count) return { doc, count: 0 };
  for (const e of Object.values(ducts)) if (e.kind === 'ductElbow' && e.segIds.some((s) => !ducts[s])) delete ducts[e.id];
  return { doc: { ...doc, ducts }, count };
}

export type DuctOutline = {
  id: string; sheetId: string; layerId: string; start: Vec3; end: Vec3;
  /** 平面に描く2本の線（中心から幅の半分ずつ離す。曲がり角では外と内の線が角で合う） */
  lines: [Vec2, Vec2][];
  /** 図面の文字（例：SA 400×300）と、その置き場所・向き（ラジアン） */
  label: string; at: Vec2; angle: number;
};

const unit = (a: Vec2, b: Vec2): Vec2 => { const l = Math.hypot(b.x - a.x, b.y - a.y) || 1; return { x: (b.x - a.x) / l, y: (b.y - a.y) / l }; };
const left = (u: Vec2): Vec2 => ({ x: -u.y, y: u.x });
/** 2本の向き u（入る）・v（出る）の角で、左へ h 離した線どうしが交わる点（右は h を負にする） */
function miter(p: Vec2, u: Vec2, v: Vec2, h: number): Vec2 {
  const n = left(u), m = left(v), k = h / (1 + n.x * m.x + n.y * m.y);
  return { x: p.x + (n.x + m.x) * k, y: p.y + (n.y + m.y) * k };
}

/** 平面に描くダクトの形（sheetId を渡すとその図面だけ） */
export function ductOutlines(doc: CadmixDocument, sheetId?: string): DuctOutline[] {
  const all = doc.ducts ?? {};
  const prev = new Map<string, DuctSegment>(), next = new Map<string, DuctSegment>();
  for (const e of Object.values(all)) {
    if (e.kind !== 'ductElbow') continue;
    const a = all[e.segIds[0]], b = all[e.segIds[1]];
    if (a?.kind === 'duct' && b?.kind === 'duct') { next.set(a.id, b); prev.set(b.id, a); }
  }
  const out: DuctOutline[] = [];
  for (const s of Object.values(all)) {
    if (s.kind !== 'duct' || (sheetId && s.sheetId !== sheetId)) continue;
    const A = { x: s.start.x, y: s.start.y }, B = { x: s.end.x, y: s.end.y };
    const u = unit(A, B), n = left(u), h = s.width / 2;
    const p = prev.get(s.id), q = next.get(s.id);
    const pu = p ? unit(p.start, p.end) : u, qu = q ? unit(q.start, q.end) : u;
    const side = (sg: number): [Vec2, Vec2] => [
      p ? miter(A, pu, u, sg * h) : { x: A.x + n.x * sg * h, y: A.y + n.y * sg * h },
      q ? miter(B, u, qu, sg * h) : { x: B.x + n.x * sg * h, y: B.y + n.y * sg * h },
    ];
    let angle = Math.atan2(u.y, u.x);
    if (angle > Math.PI / 2 + 1e-9 || angle <= -Math.PI / 2 + 1e-9) angle += angle > 0 ? -Math.PI : Math.PI; // 文字が逆さにならないように
    out.push({
      id: s.id, sheetId: s.sheetId, layerId: s.layerId, start: s.start, end: s.end,
      lines: [side(1), side(-1)],
      label: `${DUCT_SYSTEMS[s.system].mark} ${ductSizeText(s)}`, at: { x: (A.x + B.x) / 2, y: (A.y + B.y) / 2 }, angle,
    });
  }
  return out;
}

export type DuctTakeoffRow = { kind: string; size: string; system: string; length: number; area: number; qty: number };
const SYS_ORDER = Object.keys(DUCT_SYSTEMS) as DuctSystemKind[];

/** ダクトの材料表：ダクトは種類・大きさ・系統ごとの長さ（m）と板の面積（m²、外まわり×長さ）、エルボは個数 */
export function computeDuctTakeoff(doc: CadmixDocument): DuctTakeoffRow[] {
  type G = { order: number[]; row: DuctTakeoffRow };
  const groups = new Map<string, G>();
  for (const e of Object.values(doc.ducts ?? {})) {
    const size = ductSizeText(e), shapeName = e.shape === 'rect' ? '角' : '丸';
    const kind = e.kind === 'duct' ? `${shapeName}ダクト` : `${shapeName}エルボ ${e.angle}°`;
    const key = `${kind}\t${size}\t${e.system}`;
    let g = groups.get(key);
    if (!g) groups.set(key, g = { order: [e.kind === 'duct' ? 0 : 1, SYS_ORDER.indexOf(e.system), e.shape === 'rect' ? 0 : 1, -e.width, -e.height], row: { kind, size, system: DUCT_SYSTEMS[e.system].name, length: 0, area: 0, qty: 0 } });
    if (e.kind === 'duct') {
      const L = dist3(e.start, e.end) / 1000;
      const perimeter = e.shape === 'rect' ? 2 * (e.width + e.height) / 1000 : Math.PI * e.width / 1000;
      g.row.length += L; g.row.area += perimeter * L;
    } else g.row.qty++;
  }
  const r2 = (v: number) => Math.round(v * 100) / 100;
  return [...groups.values()]
    .sort((a, b) => { for (let i = 0; i < a.order.length; i++) { const d = a.order[i]! - b.order[i]!; if (d) return d; } return 0; })
    .map((g) => ({ ...g.row, length: r2(g.row.length), area: r2(g.row.area) }));
}

const finite3 = (p: unknown) => !!p && typeof p === 'object' && ['x', 'y', 'z'].every((k) => Number.isFinite((p as Record<string, unknown>)[k]));

/** ダクトの中身の確認（.cadmix は人の手で書きかえられることもある）。問題の日本語の文の一覧 */
export function ductProblems(d: CadmixDocument): string[] {
  const all = d.ducts as unknown;
  if (all === undefined) return [];
  if (!all || typeof all !== 'object' || Array.isArray(all)) return ['ダクトの中身の形が違います'];
  const out: string[] = [];
  const layerIds = new Set(d.layers.map((l) => l.id)), sheetIds = new Set(d.sheets.map((s) => s.id));
  const ducts = all as Record<string, DuctElement>;
  for (const [key, e] of Object.entries(ducts)) {
    if (!e || typeof e !== 'object') { out.push('ダクトの中身の形が違います'); continue; }
    if (key !== e.id) { out.push(`ダクトの番号（id）が合っていません：${key}`); continue; }
    if (!layerIds.has(e.layerId)) out.push(`ダクト ${e.id} のレイヤーがありません`);
    if (!sheetIds.has(e.sheetId)) out.push(`ダクト ${e.id} の図面がありません`);
    if (!(e.system in DUCT_SYSTEMS) || (e.shape !== 'rect' && e.shape !== 'round') || typeof e.runId !== 'string') out.push(`ダクト ${e.id} の系統か形がおかしいです`);
    if (!okSize(e.width) || !okSize(e.height)) out.push(`ダクト ${e.id} の大きさがおかしいです（${DUCT_SIZE_MIN}〜${DUCT_SIZE_MAX} ミリ）`);
    if (e.kind === 'duct') {
      if (!finite3(e.start) || !finite3(e.end)) out.push(`ダクト ${e.id} の位置が数ではありません`);
      else if (dist3(e.start, e.end) <= TOL) out.push(`ダクト ${e.id} の長さが0です`);
    } else if (e.kind === 'ductElbow') {
      if (!finite3(e.at) || (e.angle !== 45 && e.angle !== 90)) out.push(`ダクトのエルボ ${e.id} の位置か角度がおかしいです`);
      if (!Array.isArray(e.segIds) || e.segIds.length !== 2 || e.segIds.some((s) => ducts[s]?.kind !== 'duct')) out.push(`ダクトのエルボ ${e.id} のつながるダクトがありません`);
    } else out.push(`ダクト ${(e as { id: string }).id} の種類がおかしいです`);
  }
  return out;
}
