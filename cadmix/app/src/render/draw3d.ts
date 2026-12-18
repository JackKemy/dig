// 3D 表示を Canvas 2D に描く。色はすべて tokens（CSS の変数）から受け取る（readColors）。
// 管は外径の太さの帯（遠い所は細く）、継手は丸、床の図形と下図は高さ 0 に薄く描く。
// 奥の物から順に描くので、手前の管が奥の管を隠す。
import { SYSTEM_STYLE } from '../ui/components/CanvasPreview';
import type { CanvasColors } from './draw';
import { axisDirs, projectFlat, projectScene, type Camera3D, type Projected3D, type Scene3D, type Viewport } from './view3d';

const MIN_W = 1.5; // 遠くても、これより細くは描かない（px）
const LABEL_MIN_LEN = 120; // これより短く写った管には、文字を付けない（px）
const MAX_LABELS = 300;

/** 描いた物の数（管と継手）を返す */
export function drawScene3D(g: CanvasRenderingContext2D, vp: Viewport, c: CanvasColors, scene: Scene3D, cam: Camera3D, selection: Set<string>): number {
  g.fillStyle = c.bg;
  g.fillRect(0, 0, vp.w, vp.h);
  g.setLineDash([]);
  g.lineCap = 'butt';

  // 床：下図と作図した図形（線をまとめて 1 回で描く）
  const flat = (arr: Float64Array, color: string, alpha: number) => {
    if (!arr.length) return;
    const s = projectFlat(arr, cam, vp);
    g.strokeStyle = color; g.globalAlpha = alpha; g.lineWidth = 1;
    g.beginPath();
    for (let i = 0; i < s.length; i += 4) {
      if (Number.isNaN(s[i]!)) continue;
      g.moveTo(s[i]!, s[i + 1]!); g.lineTo(s[i + 2]!, s[i + 3]!);
    }
    g.stroke();
  };
  flat(scene.underlay, c.underlay, 0.7);
  flat(scene.flat, c.line, 0.35);
  g.globalAlpha = 1;

  // 管と継手（奥から）
  const items = projectScene(scene, cam, vp);
  const labels: { x: number; y: number; ang: number; off: number; text: string; color: string }[] = [];
  for (const it of items) {
    if (it.type === 'building') { drawBuilding3D(g, c, it.box); continue; }
    if (it.type === 'duct') { drawDuct3D(g, c, it, selection.has(it.id), labels); continue; }
    const color = selection.has(it.id) ? c.select : c.sys[it.kind];
    if (it.type === 'fitting') {
      const r = Math.max(it.r, 2.5);
      g.fillStyle = color;
      g.beginPath(); g.arc(it.x, it.y, r, 0, Math.PI * 2); g.fill();
      g.strokeStyle = c.bg; g.globalAlpha = 0.6; g.lineWidth = 1; g.stroke(); g.globalAlpha = 1;
      continue;
    }
    const ha = Math.max(it.wa, MIN_W) / 2, hb = Math.max(it.wb, MIN_W) / 2;
    const dx = it.bx - it.ax, dy = it.by - it.ay, len = Math.hypot(dx, dy);
    g.fillStyle = color;
    if (len < 0.5) { // 管の向きに見ている（真上から見た立て管など）：丸
      g.beginPath(); g.arc(it.ax, it.ay, Math.max(ha, hb), 0, Math.PI * 2); g.fill();
      continue;
    }
    const nx = -dy / len, ny = dx / len;
    // 帯（両端は丸くして、つなぎ目をなめらかに）
    g.beginPath();
    g.moveTo(it.ax + nx * ha, it.ay + ny * ha); g.lineTo(it.bx + nx * hb, it.by + ny * hb);
    g.lineTo(it.bx - nx * hb, it.by - ny * hb); g.lineTo(it.ax - nx * ha, it.ay - ny * ha);
    g.closePath(); g.fill();
    g.beginPath(); g.arc(it.ax, it.ay, ha, 0, Math.PI * 2); g.arc(it.bx, it.by, hb, 0, Math.PI * 2); g.fill();
    // 縁（重なった管を見分けやすく）
    g.strokeStyle = c.bg; g.globalAlpha = 0.5; g.lineWidth = 1;
    g.beginPath();
    g.moveTo(it.ax + nx * ha, it.ay + ny * ha); g.lineTo(it.bx + nx * hb, it.by + ny * hb);
    g.moveTo(it.ax - nx * ha, it.ay - ny * ha); g.lineTo(it.bx - nx * hb, it.by - ny * hb);
    g.stroke();
    // 系統は色だけで見分けさせない：平面と同じ線の種類を、管の真ん中に背景の色で入れる
    const dash = SYSTEM_STYLE[it.kind].dash;
    if (dash.length && Math.min(ha, hb) >= 2.5) {
      g.globalAlpha = 0.8; g.lineWidth = Math.max(1, Math.min(ha, hb) * 0.5); g.setLineDash(dash);
      g.beginPath(); g.moveTo(it.ax, it.ay); g.lineTo(it.bx, it.by); g.stroke();
      g.setLineDash([]);
    }
    g.globalAlpha = 1;
    if (len >= LABEL_MIN_LEN && labels.length < MAX_LABELS) {
      let ang = Math.atan2(dy, dx);
      if (ang > Math.PI / 2 || ang <= -Math.PI / 2) ang += Math.PI;
      labels.push({ x: (it.ax + it.bx) / 2, y: (it.ay + it.by) / 2, ang, off: Math.max(ha, hb) + 4, text: it.label, color });
    }
  }

  // 文字（記号＋管径）は、管を描き終えてから上に
  g.font = `11px ${c.fontMono}`; g.textAlign = 'center';
  for (const l of labels) {
    g.save(); g.translate(l.x, l.y); g.rotate(l.ang);
    g.fillStyle = l.color; g.fillText(l.text, 0, -l.off);
    g.restore();
  }

  // 向きの印（左下）：X・Y・Z（上）
  const ax = axisDirs(cam), ox = 44, oy = vp.h - 44, L = 28;
  g.strokeStyle = c.line; g.fillStyle = c.line; g.lineWidth = 1.5;
  g.font = `11px ${c.fontSans}`; g.textAlign = 'center'; g.textBaseline = 'middle';
  for (const [name, d] of [['X', ax.x], ['Y', ax.y], ['Z', ax.z]] as const) {
    g.beginPath(); g.moveTo(ox, oy); g.lineTo(ox + d.x * L, oy + d.y * L); g.stroke();
    if (Math.hypot(d.x, d.y) > 0.2) g.fillText(name, ox + d.x * (L + 9), oy + d.y * (L + 9));
  }
  g.textBaseline = 'alphabetic';
  return items.length;
}

/** 箱の6つの面（角の番号。ductCorners の順） */
const BOX_FACES = [[0, 1, 2, 3], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]];

/** 建築の物：下図の色のごく薄い箱と縁の線（管・ダクトが隠れないように） */
function drawBuilding3D(g: CanvasRenderingContext2D, c: CanvasColors, b: Float64Array) {
  g.fillStyle = c.underlay; g.strokeStyle = c.underlay;
  const path = (f: number[]) => { g.beginPath(); f.forEach((k, i) => { if (i) g.lineTo(b[k * 2]!, b[k * 2 + 1]!); else g.moveTo(b[k * 2]!, b[k * 2 + 1]!); }); g.closePath(); };
  g.globalAlpha = 0.06;
  for (const f of BOX_FACES) { path(f); g.fill(); }
  g.globalAlpha = 0.6; g.lineWidth = 1;
  for (const f of BOX_FACES) { path(f); g.stroke(); }
  g.globalAlpha = 1;
}

/** ダクト：角は薄く塗った箱と縁の線、丸は帯。色は線の色（管の系統の色と分ける） */
function drawDuct3D(g: CanvasRenderingContext2D, c: CanvasColors, it: Extract<Projected3D, { type: 'duct' }>, sel: boolean,
  labels: { x: number; y: number; ang: number; off: number; text: string; color: string }[]) {
  const color = sel ? c.select : c.line;
  g.fillStyle = color; g.strokeStyle = color;
  let x0: number, y0: number, x1: number, y1: number, off: number;
  if (it.box) {
    const b = it.box;
    g.globalAlpha = 0.18;
    for (const f of BOX_FACES) {
      g.beginPath();
      f.forEach((k, i) => { if (i) g.lineTo(b[k * 2]!, b[k * 2 + 1]!); else g.moveTo(b[k * 2]!, b[k * 2 + 1]!); });
      g.closePath(); g.fill();
    }
    g.globalAlpha = 1; g.lineWidth = sel ? 2 : 1;
    g.beginPath();
    for (const f of BOX_FACES) f.forEach((k, i) => { if (i) g.lineTo(b[k * 2]!, b[k * 2 + 1]!); else g.moveTo(b[k * 2]!, b[k * 2 + 1]!); });
    g.stroke();
    // 文字の場所：始まりの側と終わりの側の真ん中
    const mid = (from: number) => { let x = 0, y = 0; for (let k = from; k < from + 4; k++) { x += b[k * 2]! / 4; y += b[k * 2 + 1]! / 4; } return [x, y] as const; };
    [x0, y0] = mid(0); [x1, y1] = mid(4);
    off = 8;
  } else {
    const d = it.band!;
    const ha = Math.max(d.wa, MIN_W) / 2, hb = Math.max(d.wb, MIN_W) / 2;
    const dx = d.bx - d.ax, dy = d.by - d.ay, len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len, ny = dx / len;
    g.globalAlpha = 0.35;
    g.beginPath();
    g.moveTo(d.ax + nx * ha, d.ay + ny * ha); g.lineTo(d.bx + nx * hb, d.by + ny * hb);
    g.lineTo(d.bx - nx * hb, d.by - ny * hb); g.lineTo(d.ax - nx * ha, d.ay - ny * ha);
    g.closePath(); g.fill();
    g.globalAlpha = 1; g.lineWidth = sel ? 2 : 1; g.stroke();
    x0 = d.ax; y0 = d.ay; x1 = d.bx; y1 = d.by; off = Math.max(ha, hb) + 4;
  }
  const len = Math.hypot(x1 - x0, y1 - y0);
  if (len >= LABEL_MIN_LEN && labels.length < MAX_LABELS) {
    let ang = Math.atan2(y1 - y0, x1 - x0);
    if (ang > Math.PI / 2 || ang <= -Math.PI / 2) ang += Math.PI;
    labels.push({ x: (x0 + x1) / 2, y: (y0 + y1) / 2, ang, off, text: it.label, color });
  }
}
