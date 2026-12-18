// 作図領域を Canvas 2D に描く。色はすべて tokens（CSS の変数）から受け取る。
// 動かない物（方眼・図形・配管）は drawStatic で別の Canvas に描いておき、
// マウスで動く物（カーソル・描いている途中の線・選択の四角）だけ drawOverlay で毎回描く。
import type { CadmixDocument, Entity, SystemKind, Vec2 } from '../core/types';
import { OD_MM, SYSTEM_DEFS } from '../core/catalog';
import { isRiser } from '../core/pipe';
import { pipeLabel } from '../core/slope';
import { dimLine, entityBox, explodeDim } from '../core/entities';
import { boxOverlap, type Box } from '../core/geom';
import { SYSTEM_STYLE } from '../ui/components/CanvasPreview';
import { screenToWorld, worldToScreen, type View } from './view';
import type { DiffMark } from '../formats/diff';
import { ductOutlines } from '../core/duct';
import { buildingElements } from '../core/building';

export type CanvasColors = {
  bg: string; grid: string; line: string; underlay: string; select: string; snap: string; preview: string; error: string;
  sys: Record<SystemKind, string>;
  fontMono: string; fontSans: string;
};

export function readColors(el: Element): CanvasColors {
  const css = getComputedStyle(el);
  const v = (n: string) => css.getPropertyValue(n).trim();
  return {
    bg: v('--color-canvas-bg'), grid: v('--color-canvas-grid'), line: v('--color-canvas-line'), underlay: v('--color-canvas-underlay'),
    select: v('--color-canvas-select'), snap: v('--color-canvas-snap'), preview: v('--color-canvas-preview'), error: v('--color-canvas-error'),
    sys: {
      supply: v('--color-canvas-sys-supply'), hot: v('--color-canvas-sys-hot'), drain: v('--color-canvas-sys-drain'),
      vent: v('--color-canvas-sys-vent'), rain: v('--color-canvas-sys-rain'),
    },
    fontMono: v('--font-mono'), fontSans: v('--font-sans'),
  };
}

/** 描いている途中・動かしている途中に見せる物 */
export type Overlay = {
  pts: Vec2[];                    // クリックした点（配管・線など）
  cursor: Vec2 | null;            // スナップ後のカーソル（図面の座標）
  cursorError: boolean;           // 次の点が使えない（角度など）
  rubber: boolean;                // 最後の点からカーソルまで線を引くか
  ghost: [Vec2, Vec2][];          // 影の線（動かす・複写・回転・寸法・円の途中）
  rect: { a: Vec2; b: Vec2 } | null; // 四角で選ぶ（図面の座標。b.x < a.x なら交差選択）
  diff?: { marks: DiffMark[]; focus: number | null }; // 相手の図面との違いの印
};

/** 違いの印の描き方（色だけで分けない：線の形と文字で分ける） */
const DIFF_STYLE: Record<DiffMark['type'], { tag: string; dash: number[]; width: number }> = {
  added: { tag: '増', dash: [], width: 3 },
  missing: { tag: '消', dash: [2, 3], width: 2 },
  moved: { tag: '動', dash: [6, 4], width: 1.5 },
  textChanged: { tag: '文', dash: [], width: 2 },
};

function drawDiff(g: CanvasRenderingContext2D, c: CanvasColors, S: (p: Vec2) => Vec2, d: NonNullable<Overlay['diff']>) {
  const color: Record<DiffMark['type'], string> = { added: c.snap, missing: c.error, moved: c.preview, textChanged: c.select };
  const stroke = (segs: [Vec2, Vec2][], dash: number[], width: number) => {
    g.lineWidth = width; g.setLineDash(dash);
    g.beginPath();
    for (const [p, q] of segs) { const a = S(p), b = S(q); g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); }
    g.stroke();
  };
  g.font = `bold 12px ${c.fontSans}`; g.textBaseline = 'middle'; g.textAlign = 'center';
  d.marks.forEach((m, i) => {
    const st = DIFF_STYLE[m.type];
    g.strokeStyle = color[m.type];
    stroke(m.segs, st.dash, st.width);
    if (m.toSegs) stroke(m.toSegs, [], 2.5); // 動いた後・変わった後は実線
    g.setLineDash([]);
    const s = S(m.at);
    if (d.focus === i) { g.lineWidth = 2; g.beginPath(); g.arc(s.x, s.y, 20, 0, Math.PI * 2); g.stroke(); }
    // 小さい札に1文字
    const x = s.x + 14, y = s.y - 14;
    g.fillStyle = c.bg; g.fillRect(x - 9, y - 9, 18, 18);
    g.lineWidth = 1; g.strokeRect(x - 9 + 0.5, y - 9 + 0.5, 17, 17);
    g.fillStyle = color[m.type]; g.fillText(st.tag, x, y + 0.5);
  });
  g.textAlign = 'start'; g.textBaseline = 'alphabetic';
}

/** 画面で 12px 以上になる、きりのよい方眼の間隔（mm） */
export function gridStep(scale: number): number {
  for (const s of [10, 50, 100, 500, 1000, 5000, 10000, 50000, 100000]) if (s * scale >= 12) return s;
  return 500000;
}

const isUnderlay = (name: string) => name === '下図' || name.startsWith('下図_');

// 図形の囲みは計算が重いので、図形ごとに覚えておく（図形は変えずに作り直す決まりなので安全）
const boxCache = new WeakMap<Entity, Box>();
const boxOfCached = (e: Entity) => { let b = boxCache.get(e); if (!b) { b = entityBox(e); boxCache.set(e, b); } return b; };

export function drawStatic(g: CanvasRenderingContext2D, w: number, h: number, c: CanvasColors, doc: CadmixDocument, v: View, selection: Set<string>) {
  g.fillStyle = c.bg;
  g.fillRect(0, 0, w, h);

  // 方眼
  const step = gridStep(v.scale);
  const x0 = Math.floor(-v.ox / v.scale / step) * step;
  const y0 = Math.floor((v.oy - h) / v.scale / step) * step;
  g.strokeStyle = c.grid; g.lineWidth = 1; g.setLineDash([]);
  g.beginPath();
  for (let x = x0; worldToScreen(v, { x, y: 0 }).x <= w; x += step) {
    const sx = Math.round(worldToScreen(v, { x, y: 0 }).x) + 0.5;
    g.moveTo(sx, 0); g.lineTo(sx, h);
  }
  for (let y = y0; worldToScreen(v, { x: 0, y }).y >= 0; y += step) {
    const sy = Math.round(worldToScreen(v, { x: 0, y }).y) + 0.5;
    g.moveTo(0, sy); g.lineTo(w, sy);
  }
  g.stroke();

  // 原点の印
  const o0 = worldToScreen(v, { x: 0, y: 0 });
  g.strokeStyle = c.line; g.globalAlpha = 0.5;
  g.beginPath(); g.moveTo(o0.x - 8, o0.y); g.lineTo(o0.x + 8, o0.y); g.moveTo(o0.x, o0.y - 8); g.lineTo(o0.x, o0.y + 8); g.stroke();
  g.globalAlpha = 1;

  // 画面に入っている範囲（図面の座標）
  const tl = screenToWorld(v, { x: 0, y: 0 }), br = screenToWorld(v, { x: w, y: h });
  const viewBox: Box = { minX: tl.x, minY: br.y, maxX: br.x, maxY: tl.y };

  // 一般の図形：下図を先に、その上に作図した物
  const layerById = new Map(doc.layers.map((l) => [l.id, l]));
  const dimH = 2.5 * (doc.sheets[0]?.scale ?? 50);
  const groups: [Entity[], Entity[]] = [[], []];
  for (const e of Object.values(doc.entities)) {
    const l = layerById.get(e.layerId);
    if (!l?.visible || !boxOverlap(boxOfCached(e), viewBox)) continue;
    groups[isUnderlay(l.name) ? 0 : 1].push(e);
  }
  for (const [i, list] of groups.entries()) {
    // 線・円などは1本の道（path）にまとめて、1回で描く（図形が多い下図でも速く描くため）
    const color = i === 0 ? c.underlay : c.line;
    g.strokeStyle = color; g.fillStyle = color; g.lineWidth = 1;
    g.beginPath();
    const rest: Entity[] = [];
    for (const e of list) {
      if (selection.has(e.id)) continue;
      if (!addToPath(g, e, v)) rest.push(e);
    }
    g.stroke();
    for (const e of rest) drawEntity(g, e, v, dimH, c.fontSans);
    // 選ばれている物は、上から目立つ色で
    g.strokeStyle = c.select; g.fillStyle = c.select; g.lineWidth = 2;
    for (const e of list) if (selection.has(e.id)) drawEntity(g, e, v, dimH, c.fontSans);
  }
  g.lineWidth = 1;

  // 建築の物（IFC から保管した壁・柱・梁）：下図の色で薄く。梁は上にあるので点線。床は全体をおおうので描かない
  drawBuilding(g, c, doc, v, viewBox, layerById);

  const kindOf = (systemId: string) => doc.systems.find((s) => s.id === systemId)!.kind;
  const visible = (systemId: string) => {
    const sys = doc.systems.find((s) => s.id === systemId)!;
    return layerById.get(sys.layerId)?.visible !== false;
  };

  // 管
  g.font = `11px ${c.fontMono}`;
  for (const e of Object.values(doc.mep)) {
    if (e.kind !== 'segment' || !visible(e.systemId)) continue;
    const k = kindOf(e.systemId), st = SYSTEM_STYLE[k];
    const a = worldToScreen(v, e.start), b = worldToScreen(v, e.end);
    const sel = selection.has(e.id);
    g.strokeStyle = sel ? c.select : c.sys[k];
    g.lineWidth = sel ? st.width + 2 : st.width;
    if (isRiser(e)) {
      // 立て管：外径の丸（小さくても 6px）と文字
      const r = Math.max(6, ((OD_MM[e.size] ?? 50) / 2) * v.scale);
      g.beginPath(); g.arc(a.x, a.y, r, 0, Math.PI * 2); g.stroke();
      g.beginPath(); g.moveTo(a.x - r * 0.7, a.y + r * 0.7); g.lineTo(a.x + r * 0.7, a.y - r * 0.7); g.stroke();
      g.fillStyle = sel ? c.select : c.sys[k];
      g.textAlign = 'left';
      g.fillText(`${SYSTEM_DEFS[k].mark} ${e.size}`, a.x + r + 4, a.y + 4);
      continue;
    }
    g.setLineDash(st.dash);
    g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); g.stroke();
    g.setLineDash([]);
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len > 70) {
      let ang = Math.atan2(b.y - a.y, b.x - a.x);
      if (ang > Math.PI / 2 || ang <= -Math.PI / 2) ang += Math.PI;
      g.save();
      g.translate((a.x + b.x) / 2, (a.y + b.y) / 2); g.rotate(ang);
      g.fillStyle = sel ? c.select : c.sys[k];
      g.textAlign = 'center';
      g.fillText(pipeLabel(e, SYSTEM_DEFS[k].mark), 0, -6);
      g.restore();
    }
    if (sel) {
      g.fillStyle = c.select;
      for (const p of [a, b]) g.fillRect(p.x - 4, p.y - 4, 8, 8);
    }
  }

  // 継手（小さな丸）
  for (const e of Object.values(doc.mep)) {
    if (e.kind !== 'fitting' || !visible(e.systemId)) continue;
    const p = worldToScreen(v, e.at);
    const sel = selection.has(e.id);
    g.fillStyle = sel ? c.select : c.sys[kindOf(e.systemId)];
    g.beginPath(); g.arc(p.x, p.y, sel ? 5 : 3.5, 0, Math.PI * 2); g.fill();
  }

  // ダクト：幅の2本の線（系統は線の種類で分ける）と、真ん中に「SA 400×300」
  if (doc.ducts) drawDucts(g, c, doc, v, selection, layerById);
}

function drawBuilding(g: CanvasRenderingContext2D, c: CanvasColors, doc: CadmixDocument, v: View, viewBox: Box, layerById: Map<string, CadmixDocument['layers'][number]>) {
  const list = buildingElements(doc);
  if (!list.length) return;
  g.strokeStyle = c.underlay; g.fillStyle = c.underlay; g.lineWidth = 1;
  for (const dash of [false, true]) {
    g.setLineDash(dash ? [6, 4] : []);
    g.beginPath();
    for (const el of list) {
      if (el.kind === 'slab' || (el.kind === 'beam') !== dash || layerById.get(el.layerId)?.visible === false) continue;
      const xs = el.footprint.map((p) => p.x), ys = el.footprint.map((p) => p.y);
      if (!boxOverlap({ minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) }, viewBox)) continue;
      el.footprint.forEach((p, i) => { const q = worldToScreen(v, p); if (i) g.lineTo(q.x, q.y); else g.moveTo(q.x, q.y); });
      g.closePath();
    }
    if (!dash) { g.globalAlpha = 0.12; g.fill(); g.globalAlpha = 1; }
    g.stroke();
  }
  g.setLineDash([]);
}

const DUCT_DASH: Record<string, number[]> = { CONTINUOUS: [], DASHED: [8, 4], DASHDOT: [10, 3, 2, 3], DOT: [2, 3] };

function drawDucts(g: CanvasRenderingContext2D, c: CanvasColors, doc: CadmixDocument, v: View, selection: Set<string>, layerById: Map<string, CadmixDocument['layers'][number]>) {
  g.font = `11px ${c.fontMono}`; g.textAlign = 'center'; g.textBaseline = 'middle';
  for (const o of ductOutlines(doc)) {
    const l = layerById.get(o.layerId);
    if (!l?.visible) continue;
    const sel = selection.has(o.id);
    g.strokeStyle = sel ? c.select : c.line; g.fillStyle = g.strokeStyle;
    g.lineWidth = sel ? 2.5 : 1.25; g.setLineDash(DUCT_DASH[l.lineType] ?? []);
    g.beginPath();
    for (const [p, q] of o.lines) { const a = worldToScreen(v, p), b = worldToScreen(v, q); g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); }
    g.stroke(); g.setLineDash([]);
    const a = worldToScreen(v, o.start), b = worldToScreen(v, o.end);
    if (Math.hypot(b.x - a.x, b.y - a.y) > 90) {
      const m = worldToScreen(v, o.at);
      g.save(); g.translate(m.x, m.y); g.rotate(-o.angle); g.fillText(o.label, 0, 0); g.restore();
    }
  }
  g.textAlign = 'start'; g.textBaseline = 'alphabetic';
}

/** 線・折れ線・円・円弧を、今の道（path）に足す。足せない物（文字・寸法）は false */
function addToPath(g: CanvasRenderingContext2D, e: Entity, v: View): boolean {
  const S = (p: Vec2) => worldToScreen(v, p);
  switch (e.kind) {
    case 'line': { const a = S(e.a), b = S(e.b); g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); return true; }
    case 'polyline': {
      e.pts.forEach((p, i) => { const s = S(p); if (i) g.lineTo(s.x, s.y); else g.moveTo(s.x, s.y); });
      if (e.closed && e.pts.length > 2) { const s = S(e.pts[0]!); g.lineTo(s.x, s.y); }
      return true;
    }
    case 'circle': { const c = S(e.c), r = e.r * v.scale; g.moveTo(c.x + r, c.y); g.arc(c.x, c.y, r, 0, Math.PI * 2); return true; }
    case 'arc': {
      const c = S(e.c), r = e.r * v.scale;
      g.moveTo(c.x + r * Math.cos(-e.start), c.y + r * Math.sin(-e.start));
      g.arc(c.x, c.y, r, -e.start, -e.end, true);
      return true;
    }
    default: return false;
  }
}

/** 図形1つを描く（色と太さは呼ぶ側で決める） */
function drawEntity(g: CanvasRenderingContext2D, e: Entity, v: View, dimH: number, font: string) {
  const S = (p: Vec2) => worldToScreen(v, p);
  const text = (at: Vec2, t: string, hWorld: number, angle: number, align: CanvasTextAlign) => {
    const px = hWorld * v.scale;
    const p = S(at);
    if (px < 3) { // 小さすぎる文字は、場所が分かる短い線だけ
      const len = Math.max(px * t.length, 2);
      g.beginPath(); g.moveTo(p.x, p.y); g.lineTo(p.x + Math.cos(angle) * len, p.y - Math.sin(angle) * len); g.stroke();
      return;
    }
    g.save(); g.translate(p.x, p.y); g.rotate(-angle);
    g.font = `${px}px ${font}`; g.textAlign = align; g.textBaseline = 'alphabetic';
    g.fillText(t, 0, 0);
    g.restore();
  };
  switch (e.kind) {
    case 'line': case 'polyline': case 'circle': case 'arc': g.beginPath(); addToPath(g, e, v); g.stroke(); return;
    case 'text': text(e.at, e.text, e.height, e.angle, 'left'); return;
    case 'dim': case 'adim': case 'rdim': {
      const x = explodeDim(e, dimH);
      g.beginPath(); for (const part of x.parts) addToPath(g, part, v); g.stroke();
      if (e.kind === 'dim') { const [p, q] = dimLine(e); for (const s of [S(p), S(q)]) { g.beginPath(); g.arc(s.x, s.y, 2.5, 0, Math.PI * 2); g.fill(); } }
      if (x.label) text(x.label.at, x.label.text, dimH, x.label.angle, 'center');
      return;
    }
  }
}

export function drawOverlay(g: CanvasRenderingContext2D, c: CanvasColors, v: View, o: Overlay) {
  const S = (p: Vec2) => worldToScreen(v, p);

  if (o.diff?.marks.length) drawDiff(g, c, S, o.diff);

  // 影の線
  if (o.ghost.length) {
    g.strokeStyle = c.preview; g.lineWidth = 1.5; g.setLineDash([4, 3]);
    g.beginPath();
    for (const [p, q] of o.ghost) { const a = S(p), b = S(q); g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); }
    g.stroke(); g.setLineDash([]);
  }

  // クリックした点と、そこからカーソルまでの線
  if (o.pts.length) {
    const pts = o.rubber && o.cursor ? [...o.pts, o.cursor] : o.pts;
    g.strokeStyle = c.preview; g.lineWidth = 2; g.setLineDash([6, 4]);
    g.beginPath();
    pts.forEach((p, i) => { const s = S(p); if (i) g.lineTo(s.x, s.y); else g.moveTo(s.x, s.y); });
    g.stroke(); g.setLineDash([]);
    g.fillStyle = c.preview;
    for (const p of o.pts) { const s = S(p); g.fillRect(s.x - 3, s.y - 3, 6, 6); }
  }

  // 四角で選ぶ：窓選択は実線、交差選択は点線（色だけで分けない）
  if (o.rect) {
    const a = S(o.rect.a), b = S(o.rect.b);
    const crossing = o.rect.b.x < o.rect.a.x;
    const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y), rw = Math.abs(b.x - a.x), rh = Math.abs(b.y - a.y);
    g.globalAlpha = 0.12; g.fillStyle = c.select; g.fillRect(x, y, rw, rh); g.globalAlpha = 1;
    g.strokeStyle = c.select; g.lineWidth = 1; g.setLineDash(crossing ? [5, 4] : []);
    g.strokeRect(x + 0.5, y + 0.5, rw, rh);
    g.setLineDash([]);
  }

  // カーソル（スナップ位置）
  if (o.cursor) {
    const s = S(o.cursor);
    g.strokeStyle = o.cursorError ? c.error : c.snap; g.lineWidth = 1.5;
    g.strokeRect(s.x - 6, s.y - 6, 12, 12);
    if (o.cursorError) { g.beginPath(); g.moveTo(s.x - 6, s.y - 6); g.lineTo(s.x + 6, s.y + 6); g.moveTo(s.x + 6, s.y - 6); g.lineTo(s.x - 6, s.y + 6); g.stroke(); }
  }
}
