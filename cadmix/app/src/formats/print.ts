// 印刷：図面1枚を、用紙の上の mm で描いた SVG にする（縮尺どおり）。
// ブラウザの印刷にそのまま渡せるよう、width/height は mm で書く。
// 色は DXF の色番号（ACI）の標準色を使う。白い紙で読みにくい黄色・水色だけ暗くする。
import type { CadmixDocument, Entity, Sheet, Vec2 } from '../core/types';
import { ACI_COLORS, LINE_TYPES, OD_MM, SYSTEM_DEFS } from '../core/catalog';
import { isRiser } from '../core/pipe';
import { pipeLabel } from '../core/slope';
import { dimLine, entitySegments, explodeDim } from '../core/entities';
import { boxOf, type Box } from '../core/geom';
import { ductOutlines } from '../core/duct';

export const PAPER_MM: Record<Sheet['paper'], [number, number]> = { A1: [841, 594], A2: [594, 420], A3: [420, 297], A4: [297, 210] };
const MARGIN = 10;          // 用紙の端から枠まで（mm）
const TITLE = { w: 120, h: 24 }; // 表題欄
const TEXT_MM = 2.5;        // 管の横の文字（用紙の上）
const W = { pipe: 0.5, duct: 0.35, line: 0.18, underlay: 0.13, frame: 0.5, thin: 0.25 }; // 線の太さ（mm）

const ACI: Record<number, string> = Object.fromEntries(Object.entries(ACI_COLORS).map(([k, v]) => [k, v.hex]));
const BLACK = '#000000', GRAY = '#808080', WHITE = '#ffffff';

const f = (v: number) => (Math.round(v * 1000) / 1000).toString();
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const dash = (lineType: string) => {
  const p = LINE_TYPES.find((t) => t.name === lineType)?.pattern ?? [];
  return p.length ? ` stroke-dasharray="${p.map((v) => f(Math.max(Math.abs(v), 0.01))).join(' ')}"` : '';
};

/** window：印刷する範囲（実寸）。範囲の中心を用紙の中心に置き、範囲の外は切る */
/** idSuffix：切り抜き（clipPath）の名前の後ろに付ける文字。何ページも1つの HTML に入れる時、ページごとに名前を分けるため */
export type PrintOptions = { color?: boolean; center?: Vec2; sheetId?: string; window?: Box; idSuffix?: string };

/** 図面1枚の印刷用の SVG。fits=false は用紙の枠に入りきらないこと */
export function sheetToSvg(doc: CadmixDocument, opts: PrintOptions = {}): { svg: string; fits: boolean; extents: Box | null } {
  const sheet = doc.sheets.find((s) => s.id === opts.sheetId) ?? doc.sheets[0]!;
  const [PW, PH] = PAPER_MM[sheet.paper];
  const color = opts.color ?? true;
  const sfx = opts.idSuffix ?? '';
  const s = sheet.scale;
  const layer = (id: string) => doc.layers.find((l) => l.id === id);
  const sysLayer = (systemId: string) => layer(doc.systems.find((x) => x.id === systemId)?.layerId ?? '');
  const isUnderlay = (name: string) => name === '下図' || name.startsWith('下図_');
  const col = (aci: number, underlay: boolean) => (!color ? (underlay ? GRAY : BLACK) : underlay ? GRAY : ACI[aci] ?? BLACK);

  // 印刷する物（表示中のレイヤーだけ）
  const segs = Object.values(doc.mep).filter((e) => e.sheetId === sheet.id && e.kind === 'segment' && sysLayer(e.systemId)?.visible);
  const fits_ = Object.values(doc.mep).filter((e) => e.sheetId === sheet.id && e.kind === 'fitting' && sysLayer(e.systemId)?.visible);
  const ents = Object.values(doc.entities).filter((e) => e.sheetId === sheet.id && layer(e.layerId)?.visible);
  const ducts = ductOutlines(doc, sheet.id).filter((o) => layer(o.layerId)?.visible);

  const pts: Vec2[] = [];
  for (const e of segs) if (e.kind === 'segment') pts.push(e.start, e.end);
  for (const e of ents) pts.push(...entitySegments(e).flat());
  for (const o of ducts) pts.push(...o.lines.flat());
  const extents = pts.length ? boxOf(pts) : null;

  // 枠の中央に図面の中心を合わせる
  const frame = { x: MARGIN, y: MARGIN, w: PW - MARGIN * 2, h: PH - MARGIN * 2 };
  const win = opts.window;
  const c = win ? { x: (win.minX + win.maxX) / 2, y: (win.minY + win.maxY) / 2 }
    : opts.center ?? (extents ? { x: (extents.minX + extents.maxX) / 2, y: (extents.minY + extents.maxY) / 2 } : { x: 0, y: 0 });
  const ox = frame.x + frame.w / 2, oy = frame.y + frame.h / 2;
  const P = (p: Vec2) => ({ x: ox + (p.x - c.x) / s, y: oy - (p.y - c.y) / s });
  const area = win ?? extents;
  const fits = !area || ((area.maxX - area.minX) / s <= frame.w && (area.maxY - area.minY) / s <= frame.h);
  // 範囲の四角（用紙の上）。枠からはみ出す分は枠で切れる
  const winRect = win && (() => { const A = P({ x: win.minX, y: win.maxY }); return { x: A.x, y: A.y, w: (win.maxX - win.minX) / s, h: (win.maxY - win.minY) / s }; })();

  const out: string[] = [];
  const line = (a: Vec2, b: Vec2, stroke: string, w: number, extra = '') => {
    const A = P(a), B = P(b);
    out.push(`<line x1="${f(A.x)}" y1="${f(A.y)}" x2="${f(B.x)}" y2="${f(B.y)}" stroke="${stroke}" stroke-width="${w}"${extra}/>`);
  };
  const text = (at: Vec2, t: string, hMm: number, angle: number, fill: string, anchor: 'start' | 'middle' = 'start') => {
    const A = P(at);
    out.push(`<text x="${f(A.x)}" y="${f(A.y)}" font-size="${f(hMm)}" fill="${fill}" text-anchor="${anchor}" transform="rotate(${f((-angle * 180) / Math.PI)} ${f(A.x)} ${f(A.y)})">${esc(t)}</text>`);
  };

  // 一般の図形（下図を先に描いて、配管の下になるようにする）
  const sorted = [...ents].sort((a, b) => Number(isUnderlay(layer(b.layerId)!.name)) - Number(isUnderlay(layer(a.layerId)!.name)));
  for (const e of sorted) {
    const l = layer(e.layerId)!;
    const under = isUnderlay(l.name);
    const stroke = col(l.color, under);
    const w = under ? W.underlay : W.line;
    const d = dash(l.lineType);
    drawEntity(e, stroke, w, d);
  }
  function drawEntity(e: Entity, stroke: string, w: number, d: string) {
    switch (e.kind) {
      case 'text': text(e.at, e.text, e.height / s, e.angle, stroke); return;
      case 'circle': { const C = P(e.c); out.push(`<circle cx="${f(C.x)}" cy="${f(C.y)}" r="${f(e.r / s)}" fill="none" stroke="${stroke}" stroke-width="${w}"${d}/>`); return; }
      case 'dim': case 'adim': case 'rdim': {
        const x = explodeDim(e, TEXT_MM * s);
        for (const part of x.parts) drawEntity(part, stroke, w, '');
        if (e.kind === 'dim') for (const end of dimLine(e)) { const E = P(end); out.push(`<circle cx="${f(E.x)}" cy="${f(E.y)}" r="0.35" fill="${stroke}"/>`); }
        if (x.label) text(x.label.at, x.label.text, TEXT_MM, x.label.angle, stroke, 'middle');
        return;
      }
      default: {
        const segsOf = entitySegments(e);
        if (e.kind === 'line') { line(e.a, e.b, stroke, w, d); return; }
        const ptsS = [segsOf[0]![0], ...segsOf.map((x) => x[1])].map(P);
        const tag = e.kind === 'polyline' && e.closed ? 'polygon' : 'polyline';
        out.push(`<${tag} points="${ptsS.map((p) => `${f(p.x)},${f(p.y)}`).join(' ')}" fill="none" stroke="${stroke}" stroke-width="${w}"${d}/>`);
      }
    }
  }

  // 配管と文字（例：D 75A）、継手の点
  for (const e of segs) {
    if (e.kind !== 'segment') continue;
    const sys = doc.systems.find((x) => x.id === e.systemId)!;
    const l = sysLayer(e.systemId)!;
    const stroke = col(l.color, false);
    if (isRiser(e)) {
      // 立て管：平面では丸（外径の大きさ、用紙の上で最小 1mm）と文字
      const A = P(e.start), r = Math.max(1, (OD_MM[e.size] ?? 0) / 2 / s);
      out.push(`<circle cx="${f(A.x)}" cy="${f(A.y)}" r="${f(r)}" fill="none" stroke="${stroke}" stroke-width="${W.pipe}" data-kind="riser"/>`);
      text({ x: e.start.x + (r + 1) * s, y: e.start.y - TEXT_MM * s * 0.5 }, `${SYSTEM_DEFS[sys.kind].mark} ${e.size}`, TEXT_MM, 0, stroke);
      continue;
    }
    line(e.start, e.end, stroke, W.pipe, `${dash(l.lineType)} data-kind="pipe"`);
    let ang = Math.atan2(e.end.y - e.start.y, e.end.x - e.start.x);
    if (ang > Math.PI / 2 + 1e-9 || ang <= -Math.PI / 2 + 1e-9) ang += Math.PI;
    const off = TEXT_MM * s * 0.6;
    const mid = { x: (e.start.x + e.end.x) / 2 - Math.sin(ang) * off, y: (e.start.y + e.end.y) / 2 + Math.cos(ang) * off };
    text(mid, pipeLabel(e, SYSTEM_DEFS[sys.kind].mark), TEXT_MM, ang, stroke, 'middle');
  }
  for (const e of fits_) {
    if (e.kind !== 'fitting') continue;
    const A = P(e.at);
    out.push(`<circle cx="${f(A.x)}" cy="${f(A.y)}" r="0.6" fill="${col(sysLayer(e.systemId)!.color, false)}"/>`);
  }

  // ダクト：幅の2本の線（系統の線の種類）と真ん中の文字（例：SA 400×300）
  for (const o of ducts) {
    const l = layer(o.layerId)!;
    const stroke = col(l.color, false);
    for (const [a, b] of o.lines) line(a, b, stroke, W.duct, `${dash(l.lineType)} data-kind="duct"`);
    text(o.at, o.label, TEXT_MM, o.angle, stroke, 'middle');
  }

  // 枠と表題欄
  const tb = { x: frame.x + frame.w - TITLE.w, y: frame.y + frame.h - TITLE.h };
  const frameSvg = [
    `<rect x="${frame.x}" y="${frame.y}" width="${frame.w}" height="${frame.h}" fill="none" stroke="${BLACK}" stroke-width="${W.frame}"/>`,
    `<rect x="${f(tb.x)}" y="${f(tb.y)}" width="${TITLE.w}" height="${TITLE.h}" fill="${WHITE}" stroke="${BLACK}" stroke-width="${W.frame}"/>`,
    `<line x1="${f(tb.x)}" y1="${f(tb.y + 10)}" x2="${f(tb.x + TITLE.w)}" y2="${f(tb.y + 10)}" stroke="${BLACK}" stroke-width="${W.thin}"/>`,
    `<line x1="${f(tb.x + 90)}" y1="${f(tb.y + 10)}" x2="${f(tb.x + 90)}" y2="${f(tb.y + TITLE.h)}" stroke="${BLACK}" stroke-width="${W.thin}"/>`,
    `<text x="${f(tb.x + 3)}" y="${f(tb.y + 7)}" font-size="4" fill="${BLACK}">${esc(doc.project.name)}</text>`,
    `<text x="${f(tb.x + 3)}" y="${f(tb.y + 19)}" font-size="5" fill="${BLACK}">${esc(sheet.name)}</text>`,
    `<text x="${f(tb.x + 93)}" y="${f(tb.y + 15)}" font-size="2.5" fill="${BLACK}">縮尺</text>`,
    `<text x="${f(tb.x + 93)}" y="${f(tb.y + 21)}" font-size="4.5" fill="${BLACK}">1/${s}</text>`,
  ];

  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${PW}mm" height="${PH}mm" viewBox="0 0 ${PW} ${PH}" font-family="'BIZ UDGothic', 'BIZ UDPGothic', sans-serif" stroke-linecap="round" stroke-linejoin="round">`,
    `<rect width="${PW}" height="${PH}" fill="${WHITE}"/>`,
    `<defs><clipPath id="cadmix-frame${sfx}"><rect x="${frame.x}" y="${frame.y}" width="${frame.w}" height="${frame.h}"/></clipPath>${winRect ? `<clipPath id="cadmix-window${sfx}"><rect x="${f(winRect.x)}" y="${f(winRect.y)}" width="${f(winRect.w)}" height="${f(winRect.h)}"/></clipPath>` : ''}</defs>`,
    `<g clip-path="url(#cadmix-frame${sfx})">`, ...(winRect ? [`<g clip-path="url(#cadmix-window${sfx})">`, ...out, `</g>`] : out), `</g>`,
    ...frameSvg,
    `</svg>`,
  ].join('\n');
  return { svg, fits, extents };
}

/** 図面を何枚かまとめて、印刷のページにする（ページごとに用紙の大きさ）。無い図面は飛ばす */
export function sheetsToPages(doc: CadmixDocument, sheetIds: string[], opts: Omit<PrintOptions, 'sheetId'>): { svg: string; widthMm: number; heightMm: number }[] {
  return sheetIds.flatMap((id, i) => {
    const sheet = doc.sheets.find((x) => x.id === id);
    if (!sheet) return [];
    const [widthMm, heightMm] = PAPER_MM[sheet.paper];
    return [{ svg: sheetToSvg(doc, { ...opts, sheetId: id, idSuffix: `-p${i}` }).svg, widthMm, heightMm }];
  });
}
