// 作図領域を Canvas 2D に描く。色はすべて tokens（CSS の変数）から受け取る。
import type { CadmixDocument, SystemKind, Vec2 } from '../core/types';
import { SYSTEM_DEFS } from '../core/catalog';
import { SYSTEM_STYLE } from '../ui/components/CanvasPreview';
import { worldToScreen, type View } from './view';

export type CanvasColors = {
  bg: string; grid: string; line: string; select: string; snap: string; preview: string; error: string;
  sys: Record<SystemKind, string>;
  fontMono: string;
};

export function readColors(el: Element): CanvasColors {
  const css = getComputedStyle(el);
  const v = (n: string) => css.getPropertyValue(n).trim();
  return {
    bg: v('--color-canvas-bg'), grid: v('--color-canvas-grid'), line: v('--color-canvas-line'),
    select: v('--color-canvas-select'), snap: v('--color-canvas-snap'), preview: v('--color-canvas-preview'), error: v('--color-canvas-error'),
    sys: {
      supply: v('--color-canvas-sys-supply'), hot: v('--color-canvas-sys-hot'), drain: v('--color-canvas-sys-drain'),
      vent: v('--color-canvas-sys-vent'), rain: v('--color-canvas-sys-rain'),
    },
    fontMono: v('--font-mono'),
  };
}

export type Overlay = {
  selection: Set<string>;
  route: Vec2[];            // 描いている途中の点
  cursor: Vec2 | null;      // スナップ後のカーソル（図面の座標）
  routeKind: SystemKind;
  routeError: boolean;      // 次の点が使えない角度
};

/** 画面で 12px 以上になる、きりのよい方眼の間隔（mm） */
export function gridStep(scale: number): number {
  for (const s of [10, 50, 100, 500, 1000, 5000, 10000, 50000, 100000]) if (s * scale >= 12) return s;
  return 500000;
}

export function drawScene(g: CanvasRenderingContext2D, w: number, h: number, c: CanvasColors, doc: CadmixDocument, v: View, o: Overlay) {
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

  const kindOf = (systemId: string) => doc.systems.find((s) => s.id === systemId)!.kind;
  const visible = (systemId: string) => {
    const sys = doc.systems.find((s) => s.id === systemId)!;
    return doc.layers.find((l) => l.id === sys.layerId)?.visible !== false;
  };

  // 管
  g.font = `11px ${c.fontMono}`;
  for (const e of Object.values(doc.mep)) {
    if (e.kind !== 'segment' || !visible(e.systemId)) continue;
    const k = kindOf(e.systemId), st = SYSTEM_STYLE[k];
    const a = worldToScreen(v, e.start), b = worldToScreen(v, e.end);
    const sel = o.selection.has(e.id);
    g.strokeStyle = sel ? c.select : c.sys[k];
    g.lineWidth = sel ? st.width + 2 : st.width;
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
      g.fillText(`${SYSTEM_DEFS[k].mark} ${e.size}`, 0, -6);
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
    const sel = o.selection.has(e.id);
    g.fillStyle = sel ? c.select : c.sys[kindOf(e.systemId)];
    g.beginPath(); g.arc(p.x, p.y, sel ? 5 : 3.5, 0, Math.PI * 2); g.fill();
  }

  // 描いている途中の配管
  if (o.route.length) {
    const pts = o.cursor ? [...o.route, o.cursor] : o.route;
    g.strokeStyle = c.preview; g.lineWidth = 2; g.setLineDash([6, 4]);
    g.beginPath();
    pts.forEach((p, i) => { const s = worldToScreen(v, p); if (i) g.lineTo(s.x, s.y); else g.moveTo(s.x, s.y); });
    g.stroke(); g.setLineDash([]);
    g.fillStyle = c.preview;
    for (const p of o.route) { const s = worldToScreen(v, p); g.fillRect(s.x - 3, s.y - 3, 6, 6); }
  }

  // カーソル（スナップ位置）
  if (o.cursor) {
    const s = worldToScreen(v, o.cursor);
    g.strokeStyle = o.routeError ? c.error : c.snap; g.lineWidth = 1.5;
    g.strokeRect(s.x - 6, s.y - 6, 12, 12);
    if (o.routeError) { g.beginPath(); g.moveTo(s.x - 6, s.y - 6); g.lineTo(s.x + 6, s.y + 6); g.moveTo(s.x + 6, s.y - 6); g.lineTo(s.x - 6, s.y + 6); g.stroke(); }
  }
}
