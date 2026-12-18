// 道具ごとの動き（画面から切り離して、テストできるようにしてある）。
// クリック・数字・文字を受け取り、「次の点の並び」と「変わった図面」を返す。配管（pipe）は App 側で扱う。
import type { CadmixDocument, DuctShape, DuctSystemKind, Entity, Vec2 } from '../core/types';
import { addDuctRun, ductSizeText } from '../core/duct';
import { checkCorner, withZ, type RoutePoint } from '../core/pipe';
import { DUCT_SYSTEMS } from '../core/catalog';
import { addEntity, entitySegments } from '../core/entities';
import { copyElements, moveElements, previewSegments, rotateElements } from '../core/edit';
import { arcFrom3, rotatePoint } from '../core/geom';
import { applySlope, findOutlet } from '../core/slope';
import { extendAt, trimAt } from '../core/trim';
import { distToEntity } from '../core/entities';
import { isEditable, layerOf } from '../core/layers';

export type Tool = 'select' | 'pipe' | 'duct' | 'line' | 'arc' | 'polyline' | 'circle' | 'text' | 'dim' | 'move' | 'copy' | 'rotate' | 'slope' | 'trim' | 'extend';
/** pickTol：クリックで物を探す範囲（mm）。画面の拡大率から決める */
export type DimMode = 'linear' | 'angle' | 'radius' | 'diameter';
export const DIM_MODE_NAMES: Record<DimMode, string> = { linear: '長さ', angle: '角度', radius: '半径', diameter: '直径' };
export type ToolCtx = { doc: CadmixDocument; selection: string[]; layerId: string; textHeight: number; pickTol?: number; dimMode?: DimMode };
export type StepResult = {
  pts: Vec2[];
  doc?: CadmixDocument;   // 変わった図面（あれば履歴に入れる）
  label?: string;         // 履歴の名前
  message?: string;       // 知らせる文
  error?: boolean;        // message が失敗の知らせか
  finished?: boolean;     // 道具を終えて「選ぶ」に戻る
  needText?: boolean;     // 次は文字の入力を待つ
  newSelection?: string[];
};

export const TOOL_NAMES: Record<Tool, string> = {
  select: '選ぶ', pipe: '配管', duct: 'ダクト', line: '線', arc: '円弧', polyline: '折れ線', circle: '円', text: '文字', dim: '寸法', move: '移動', copy: '複写', rotate: '回転', slope: '勾配', trim: 'トリミング', extend: '伸ばす',
};

/** 命令入力欄の左に出す案内 */
export function promptFor(tool: Tool, n: number, waitingText: boolean, dimMode: DimMode = 'linear'): string {
  if (tool === 'dim' && dimMode === 'angle') return n === 0 ? '角度の寸法：1本目の線をクリック' : n === 1 ? '角度の寸法：2本目の線をクリック' : '角度の寸法：弧を置く位置（測りたい角の中）';
  if (tool === 'dim' && (dimMode === 'radius' || dimMode === 'diameter')) return n === 0 ? `${DIM_MODE_NAMES[dimMode]}の寸法：円か円弧をクリック` : `${DIM_MODE_NAMES[dimMode]}の寸法：引き出す向きをクリック`;
  switch (tool) {
    case 'select': return '選ぶ：クリック（シフトで追加）、ドラッグで四角（右へ＝囲んだ物、左へ＝触れた物）';
    case 'pipe': return n === 0 ? '配管：始まりの点（z-300 で高さ）' : '配管：次の点（z2500 で立て管、エンターで終わり）';
    case 'duct': return n === 0 ? 'ダクト：始まりの点（z3000 で高さ）' : 'ダクト：次の点（曲がりは 45° か 90°、z3500 で立てダクト、エンターで終わり）';
    case 'line': return n === 0 ? '線：始まりの点' : '線：次の点（エンター・エスケープで終わり）';
    case 'arc': return n === 0 ? '円弧：始まりの点' : n === 1 ? '円弧：通る点' : '円弧：終わりの点';
    case 'polyline': return n === 0 ? '折れ線：始まりの点' : '折れ線：次の点（エンターで終わり、c と打ってエンターで閉じる）';
    case 'circle': return n === 0 ? '円：中心の点' : '円：円周の点、または半径を数字で';
    case 'text': return waitingText ? '文字：入れたい文字を打ってエンター' : '文字：置く場所をクリック';
    case 'dim': return n === 0 ? '寸法：測る始まりの点' : n === 1 ? '寸法：測る終わりの点' : '寸法：寸法線を置く位置';
    case 'move': return n === 0 ? '移動：基準の点' : '移動：行き先の点（@1000,0 のような入力も可）';
    case 'copy': return n === 0 ? '複写：基準の点' : '複写：行き先の点（@1000,0 のような入力も可）';
    case 'rotate': return n === 0 ? '回転：中心の点' : '回転：角度を数字で（反時計回り・度）、またはクリック';
    case 'trim': return 'トリミング：消したい部分をクリック（交わる線・円の間を消します）';
    case 'extend': return '伸ばす：伸ばしたい端の近くをクリック（次の線・円まで伸ばします）';
    case 'slope': return n === 0 ? '勾配：出口（いちばん下流の、何もつながっていない管の端）をクリック' : '勾配：出口の管底高を数字で（FL からのミリ、例：-300）';
  }
}

/** 最後の点からカーソルまで線を引いて見せるか */
export const usesRubber = (tool: Tool, n: number) =>
  n > 0 && (tool === 'pipe' || tool === 'duct' || tool === 'line' || tool === 'polyline' || (tool === 'arc' && n === 1) || tool === 'move' || tool === 'copy' || tool === 'rotate' || (tool === 'dim' && n === 1));

const needsSelection = (t: Tool) => t === 'move' || t === 'copy' || t === 'rotate';

function tryAdd(ctx: ToolCtx, input: Parameters<typeof addEntity>[1], label: string, pts: Vec2[], message: string): StepResult {
  try {
    const r = addEntity(ctx.doc, input);
    return { pts, doc: r.doc, label, message };
  } catch (e) {
    return { pts, message: (e as Error).message, error: true };
  }
}

const dimOffset = (a: Vec2, b: Vec2, p: Vec2) => {
  const L = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  return ((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)) / L;
};

export function clickPoint(tool: Tool, pts: Vec2[], p: Vec2, ctx: ToolCtx): StepResult {
  if (needsSelection(tool) && !ctx.selection.length) {
    return { pts: [], message: `先に「選ぶ」（S）で、${TOOL_NAMES[tool]}する物を選んでください`, error: true, finished: true };
  }
  const L = ctx.layerId;
  switch (tool) {
    case 'line':
      if (!pts.length) return { pts: [p] };
      return tryAdd(ctx, { kind: 'line', a: pts[0]!, b: p, layerId: L }, '線を描く', [p], '線を描きました');
    case 'arc': {
      // 前に置いた点と同じ点は使わない（同じ点のままだと、3回目が何度でも「一直線」になってしまう）
      if (pts.some((q) => Math.hypot(q.x - p.x, q.y - p.y) < 1e-9)) return { pts, message: '前と同じ点です。ちがう点をクリックしてください', error: true };
      if (pts.length < 2) return { pts: [...pts, p] };
      const a = arcFrom3(pts[0]!, pts[1]!, p);
      if (!a) return { pts: pts.slice(0, 2), message: '円弧になりません。3つの点を一直線にしないでください', error: true };
      return tryAdd(ctx, { kind: 'arc', ...a, layerId: L }, '円弧を描く', [], '円弧を描きました');
    }
    case 'duct': {
      const q = pts[pts.length - 1];
      if (q && Math.hypot(q.x - p.x, q.y - p.y) < 1e-9) return { pts };
      const bad = pts.length >= 2 ? checkCorner(pts[pts.length - 2]!, q!, p) : null;
      if (bad) return { pts, message: bad, error: true };
      return { pts: [...pts, p] };
    }
    case 'polyline': {
      const q = pts[pts.length - 1];
      if (q && Math.hypot(q.x - p.x, q.y - p.y) < 1e-9) return { pts };
      return { pts: [...pts, p] };
    }
    case 'circle':
      if (!pts.length) return { pts: [p] };
      return tryAdd(ctx, { kind: 'circle', c: pts[0]!, r: Math.hypot(p.x - pts[0]!.x, p.y - pts[0]!.y), layerId: L }, '円を描く', [], '円を描きました');
    case 'text':
      return { pts: [p], needText: true };
    case 'dim':
      if (ctx.dimMode === 'angle') return angleDimStep(pts, p, ctx);
      if (ctx.dimMode === 'radius' || ctx.dimMode === 'diameter') return radiusDimStep(pts, p, ctx);
      if (pts.length < 2) return { pts: [...pts, p] };
      return tryAdd(ctx, { kind: 'dim', a: pts[0]!, b: pts[1]!, offset: dimOffset(pts[0]!, pts[1]!, p), layerId: L }, '寸法を入れる', [], '寸法を入れました');
    case 'move': case 'copy': {
      if (!pts.length) return { pts: [p] };
      const d = { x: p.x - pts[0]!.x, y: p.y - pts[0]!.y };
      if (tool === 'move') return { pts: [], doc: moveElements(ctx.doc, ctx.selection, d), label: '移動', message: '動かしました', finished: true };
      const r = copyElements(ctx.doc, ctx.selection, d);
      return { pts: [], doc: r.doc, label: '複写', message: `複写しました（${r.ids.length} 個）`, finished: true, newSelection: r.ids };
    }
    case 'rotate': {
      if (!pts.length) return { pts: [p] };
      const ang = Math.atan2(p.y - pts[0]!.y, p.x - pts[0]!.x);
      return { pts: [], doc: rotateElements(ctx.doc, ctx.selection, pts[0]!, ang), label: '回転', message: `回しました（${Math.round((ang * 180) / Math.PI)}°）`, finished: true };
    }
    case 'trim': case 'extend': {
      let best: { id: string; d: number } | null = null;
      for (const e of Object.values(ctx.doc.entities)) {
        if (e.kind !== 'line' || !isEditable(ctx.doc, e.id)) continue;
        const d = distToEntity(p, e);
        if (d <= (ctx.pickTol ?? 100) && (!best || d < best.d)) best = { id: e.id, d };
      }
      if (!best) return { pts: [], message: `${tool === 'trim' ? '切る' : '伸ばす'}線をクリックしてください（今は線だけ）`, error: true };
      try {
        const r = (tool === 'trim' ? trimAt : extendAt)(ctx.doc, best.id, p);
        return { pts: [], doc: r.doc, label: TOOL_NAMES[tool], message: r.message };
      } catch (e) {
        return { pts: [], message: (e as Error).message, error: true };
      }
    }
    case 'slope': {
      const o = findOutlet(ctx.doc, p, ctx.pickTol ?? 100);
      if (!o) return { pts: [], message: '近くに、何もつながっていない排水・雨水の管の端がありません', error: true };
      const s = ctx.doc.mep[o.segmentId]!;
      const at = s.kind === 'segment' ? (o.end === 0 ? s.start : s.end) : p;
      return { pts: [{ x: at.x, y: at.y }], message: '出口を選びました。管底高を数字で入れてください（例：-300）' };
    }
    default:
      return { pts };
  }
}

type LineEnt = Extract<Entity, { kind: 'line' }>;
type RoundEnt = Extract<Entity, { kind: 'circle' | 'arc' }>;
/** クリックの近くの図形（見えているレイヤーだけ）。kinds の種類から一番近い物 */
function nearestOf<K extends Entity['kind']>(ctx: ToolCtx, p: Vec2, kinds: K[]): Extract<Entity, { kind: K }> | null {
  let best: { e: Entity; d: number } | null = null;
  for (const e of Object.values(ctx.doc.entities)) {
    if (!(kinds as string[]).includes(e.kind) || !(layerOf(ctx.doc, e.id)?.visible ?? false)) continue;
    const d = distToEntity(p, e);
    if (d <= (ctx.pickTol ?? 100) && (!best || d < best.d)) best = { e, d };
  }
  return (best?.e as Extract<Entity, { kind: K }>) ?? null;
}

function angleDimStep(pts: Vec2[], p: Vec2, ctx: ToolCtx): StepResult {
  if (pts.length < 2) {
    if (!nearestOf(ctx, p, ['line'])) return { pts, message: '線をクリックしてください（角度は2本の線の間で測ります）', error: true };
    if (pts.length === 1) {
      const l1 = nearestOf(ctx, pts[0]!, ['line'])!, l2 = nearestOf(ctx, p, ['line'])!;
      if (l1.id === l2.id) return { pts, message: '別の線をクリックしてください', error: true };
      if (!lineCross(l1, l2)) return { pts: [], message: '平行な線の間の角度は測れません', error: true };
    }
    return { pts: [...pts, p] };
  }
  const l1 = nearestOf(ctx, pts[0]!, ['line']), l2 = nearestOf(ctx, pts[1]!, ['line']);
  const c = l1 && l2 ? lineCross(l1, l2) : null;
  if (!l1 || !l2 || !c) return { pts: [], message: '線が見つかりません。もう一度はじめから', error: true };
  const r = Math.hypot(p.x - c.x, p.y - c.y);
  if (r < 1e-6) return { pts, message: '弧の位置は、2本の線が交わる点から離してください', error: true };
  // 4つの向き（2本の線の両向き）の間のうち、クリックした所を含む角を測る
  const dirs: { t: number; line: 1 | 2 }[] = [];
  for (const [l, n] of [[l1, 1], [l2, 2]] as const) {
    const t = Math.atan2(l.b.y - l.a.y, l.b.x - l.a.x);
    dirs.push({ t: norm(t), line: n }, { t: norm(t + Math.PI), line: n });
  }
  dirs.sort((x, y) => x.t - y.t);
  const tp = norm(Math.atan2(p.y - c.y, p.x - c.x));
  let i = dirs.length - 1;
  for (let k = 0; k < dirs.length; k++) if (dirs[k]!.t <= tp) i = k;
  const t0 = dirs[i]!.t, t1 = dirs[(i + 1) % dirs.length]!.t;
  const at = (t: number) => ({ x: c.x + Math.cos(t) * r, y: c.y + Math.sin(t) * r });
  return tryAdd(ctx, { kind: 'adim', c, a: at(t0), b: at(t1), r, layerId: ctx.layerId }, '角度の寸法を入れる', [], '角度の寸法を入れました');
}
const norm = (t: number) => ((t % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
/** 2本の線（のばした線）の交点。平行なら null */
function lineCross(l1: LineEnt, l2: LineEnt): Vec2 | null {
  const r = { x: l1.b.x - l1.a.x, y: l1.b.y - l1.a.y }, s = { x: l2.b.x - l2.a.x, y: l2.b.y - l2.a.y };
  const den = r.x * s.y - r.y * s.x;
  if (Math.abs(den) <= 1e-9 * Math.hypot(r.x, r.y) * Math.hypot(s.x, s.y)) return null;
  const t = ((l2.a.x - l1.a.x) * s.y - (l2.a.y - l1.a.y) * s.x) / den;
  return { x: l1.a.x + t * r.x, y: l1.a.y + t * r.y };
}

function radiusDimStep(pts: Vec2[], p: Vec2, ctx: ToolCtx): StepResult {
  const diameter = ctx.dimMode === 'diameter';
  if (!pts.length) {
    if (!nearestOf(ctx, p, ['circle', 'arc'])) return { pts, message: '円か円弧をクリックしてください', error: true };
    return { pts: [p] };
  }
  const e = nearestOf(ctx, pts[0]!, ['circle', 'arc']) as RoundEnt | null;
  if (!e) return { pts: [], message: '円が見つかりません。もう一度はじめから', error: true };
  const angle = Math.atan2(p.y - e.c.y, p.x - e.c.x);
  return tryAdd(ctx, { kind: 'rdim', c: { ...e.c }, r: e.r, angle, diameter, layerId: ctx.layerId }, `${diameter ? '直径' : '半径'}の寸法を入れる`, [], `${diameter ? '直径' : '半径'}の寸法を入れました`);
}

/** 数字だけを打った時（円の半径・回転の角度） */
export function enterNumber(tool: Tool, pts: Vec2[], n: number, ctx: ToolCtx): StepResult | null {
  if (tool === 'circle' && pts.length === 1) {
    if (!(n > 0)) return { pts, message: '半径は0より大きい数にしてください', error: true };
    return tryAdd(ctx, { kind: 'circle', c: pts[0]!, r: n, layerId: ctx.layerId }, '円を描く', [], '円を描きました');
  }
  if (tool === 'rotate' && pts.length === 1) {
    if (!ctx.selection.length) return { pts: [], message: '回転する物を選んでください', error: true, finished: true };
    return { pts: [], doc: rotateElements(ctx.doc, ctx.selection, pts[0]!, (n * Math.PI) / 180), label: '回転', message: `回しました（${n}°）`, finished: true };
  }
  if (tool === 'slope' && pts.length === 1) {
    const o = findOutlet(ctx.doc, pts[0]!, 1);
    if (!o) return { pts: [], message: '出口が見つかりません。もう一度クリックしてください', error: true };
    try {
      const r = applySlope(ctx.doc, o, n);
      return { pts: [], doc: r.doc, label: '勾配', message: `勾配をつけました（管 ${r.count} 本、出口の管底 FL${n >= 0 ? '+' : ''}${n}）`, finished: true };
    } catch (e) {
      return { pts: [], message: (e as Error).message, error: true };
    }
  }
  return null;
}

/** 折れ線を終える（Enter）。closed なら最後の点と最初の点をつなぐ */
export function finishPolyline(pts: Vec2[], closed: boolean, ctx: ToolCtx): StepResult {
  if (closed && pts.length < 3) return { pts, message: '閉じるには3つ以上の点が必要です', error: true };
  if (pts.length < 2) return { pts: [], message: '折れ線をやめました' };
  return tryAdd(ctx, { kind: 'polyline', pts: pts.map((p) => ({ x: p.x, y: p.y })), closed, layerId: ctx.layerId }, '折れ線を描く', [], closed ? '閉じた折れ線を描きました' : '折れ線を描きました');
}

export type DuctDefaults = { system: DuctSystemKind; shape: DuctShape; width: number; height: number; z: number };

/** ダクトを終える（Enter など）。点が足りない・大きさがだめな時は error */
export function finishDuct(pts: Vec2[], o: DuctDefaults, ctx: ToolCtx): StepResult {
  const sheetId = ctx.doc.sheets[0]?.id ?? '';
  try {
    const r = addDuctRun(ctx.doc, { sheetId, points: pts, ...o });
    const n = r.ids.filter((id) => r.doc.ducts![id]!.kind === 'duct').length;
    const size = ductSizeText({ ...o, height: o.shape === 'round' ? o.width : o.height });
    return { pts: [], doc: r.doc, label: 'ダクトを描く', message: `ダクトを描きました（${DUCT_SYSTEMS[o.system].name} ${size}・ダクト ${n} 本・エルボ ${r.ids.length - n} 個）` };
  } catch (e) {
    return { pts: pts.length < 2 ? [] : pts, message: (e as Error).message, error: true };
  }
}

const flText = (z: number) => `FL${z >= 0 ? '+' : ''}${z}`;

/** ダクトを描いている途中で高さ（z）を打った時：同じ位置で高さだけ変える点（立てダクト）を足す。z0 は始まりの高さ */
export function ductHeight(pts: RoutePoint[], h: number, z0: number): StepResult {
  const q = pts[pts.length - 1];
  if (!q) return { pts, message: 'まず始まりの点を決めてください', error: true };
  const P = withZ(pts, z0);
  const cur = P[P.length - 1]!.z;
  if (Math.abs(h - cur) < 1e-9) return { pts, message: `今と同じ高さです（${flText(h)}）`, error: true };
  const prev = P[P.length - 2];
  let base = pts;
  if (prev && Math.hypot(prev.x - q.x, prev.y - q.y) < 1e-9) {
    // すでに立てダクトの途中：同じ向きなら伸ばす、逆向きは断る
    if (Math.sign(cur - prev.z) !== Math.sign(h - cur)) return { pts, message: '上がってすぐ下がる（下がってすぐ上がる）ダクトは描けません', error: true };
    base = pts.slice(0, -1);
  }
  const verb = h > cur ? '上げます' : '下げます';
  return { pts: [...base, { x: q.x, y: q.y, z: h }], message: `立てダクト：${flText(h)} まで${verb}（次の点で横に出す、エンターで終わり）` };
}

export function enterText(pts: Vec2[], text: string, ctx: ToolCtx): StepResult {
  if (!pts.length) return { pts, message: '先に文字を置く場所をクリックしてください', error: true };
  return tryAdd(ctx, { kind: 'text', at: pts[0]!, text, height: ctx.textHeight, angle: 0, layerId: ctx.layerId }, '文字を書く', [], '文字を書きました');
}

/** 途中の影（円・寸法・移動・複写・回転） */
export function ghostFor(tool: Tool, pts: Vec2[], cursor: Vec2 | null, ctx: ToolCtx): [Vec2, Vec2][] {
  if (!cursor || !pts.length) return [];
  const base = pts[0]!;
  const tmp = (e: Parameters<typeof entitySegments>[0]) => entitySegments(e);
  const stub = { id: '', layerId: '', sheetId: '' };
  switch (tool) {
    case 'polyline': {
      const out: [Vec2, Vec2][] = [];
      for (let i = 0; i < pts.length - 1; i++) out.push([pts[i]!, pts[i + 1]!]);
      return out;
    }
    case 'arc': {
      if (pts.length < 2) return [];
      const a = arcFrom3(pts[0]!, pts[1]!, cursor);
      return a ? tmp({ ...stub, kind: 'arc', ...a }) : [[pts[0]!, cursor]];
    }
    case 'circle': {
      const r = Math.hypot(cursor.x - base.x, cursor.y - base.y);
      return r > 0 ? tmp({ ...stub, kind: 'circle', c: base, r }) : [];
    }
    case 'dim': {
      if (ctx.dimMode === 'angle' || ctx.dimMode === 'radius' || ctx.dimMode === 'diameter') {
        // 置いたらできる寸法を、そのまま影にする
        const need = ctx.dimMode === 'angle' ? 2 : 1;
        if (pts.length < need) return [];
        const r = ctx.dimMode === 'angle' ? angleDimStep(pts, cursor, ctx) : radiusDimStep(pts, cursor, ctx);
        const added = r.doc ? Object.values(r.doc.entities).find((e) => !ctx.doc.entities[e.id]) : undefined;
        return added ? tmp(added) : [];
      }
      if (pts.length < 2) return [];
      return tmp({ ...stub, kind: 'dim', a: pts[0]!, b: pts[1]!, offset: dimOffset(pts[0]!, pts[1]!, cursor) });
    }
    case 'move': case 'copy': {
      const dx = cursor.x - base.x, dy = cursor.y - base.y;
      return previewSegments(ctx.doc, ctx.selection).map(([a, b]) => [{ x: a.x + dx, y: a.y + dy }, { x: b.x + dx, y: b.y + dy }]);
    }
    case 'rotate': {
      const ang = Math.atan2(cursor.y - base.y, cursor.x - base.x);
      return previewSegments(ctx.doc, ctx.selection).map(([a, b]) => [rotatePoint({ x: a.x, y: a.y }, base, ang), rotatePoint({ x: b.x, y: b.y }, base, ang)]);
    }
    default: return [];
  }
}
