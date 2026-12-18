// JWW 書き出し（Jw_cad 公式の「Jw_cadのデータ形式」Version 7.02 にそって自作）。
// - 中身は Windows の MFC の保存形式（CArchive）：数は小さい方の桁が先（リトルエンディアン）、
//   文字は「長さ＋Shift_JIS のバイト」、図形の並びは「数＋（クラスの印＋中身）…」。
// - 版は 700。見出し部は説明書の順に全部書く（設定の値は Jw_cad の初期値に近い物）。
// - 座標は「用紙の上の mm」（実寸 ÷ 縮尺）。原点は動かさない（DXF と同じ座標になる）。
// - 図形：線・円・円弧・点・文字。折れ線は線に、寸法は線と文字に分ける。管は系統の色の線＋文字、立て管は円、継手は点。
// - レイヤー：CAD MIX のレイヤーを順に、レイヤーグループ0 のレイヤー0〜F、次にグループ1…に入れる（最大 256）。
// - JWW を下図で読んだ時に保管した記録（点・ソリッド・画像・設定の文字）は、図形の後ろに同じクラスで書き戻す。
//   座標は縮尺の違いだけ直す。画像は大きさが用紙の mm なので、縮尺が同じ時だけ書き、同梱の画像も最後に書く。
import Encoding from 'encoding-japanese';
import type { CadmixDocument, Entity, Fitting, ForeignItem, JwwKeptClass, PipeSegment, Vec2 } from '../core/types';
import { fromBase64 } from './jww-import';
import { OD_MM, SYSTEM_DEFS } from '../core/catalog';
import { isRiser } from '../core/pipe';
import { pipeLabel } from '../core/slope';
import { explodeDim } from '../core/entities';
import { ductOutlines } from '../core/duct';

export const JWW_VERSION = 700;
const PAPER_TEXT_MM = 2.5;
const FONT = 'ＭＳ ゴシック';

/** 文字を Shift_JIS にする。Shift_JIS にない文字は「?」にして数える */
export function sjis(s: string, count?: { replaced: number }): Uint8Array {
  const out: number[] = [];
  for (const ch of s) {
    const b = Encoding.convert(Encoding.stringToCode(ch), { to: 'SJIS', from: 'UNICODE' }) as number[];
    if (ch !== '?' && b.length === 1 && b[0] === 0x3f) { if (count) count.replaced++; }
    out.push(...b);
  }
  return Uint8Array.from(out);
}

/** MFC の CArchive の書き方 */
export class ArchiveWriter {
  private buf = new Uint8Array(1 << 16);
  private view = new DataView(this.buf.buffer);
  private pos = 0;
  /** クラスの印の表（MFC は「クラス」と「物」に通し番号を付ける。0 は空の印） */
  private classes = new Map<string, number>();
  private mapCount = 1;
  replaced = { replaced: 0 };
  private grow(n: number) {
    if (this.pos + n <= this.buf.length) return;
    let size = this.buf.length * 2;
    while (size < this.pos + n) size *= 2;
    const b = new Uint8Array(size); b.set(this.buf.subarray(0, this.pos));
    this.buf = b; this.view = new DataView(b.buffer);
  }
  bytes(b: Uint8Array) { this.grow(b.length); this.buf.set(b, this.pos); this.pos += b.length; return this; }
  byte(v: number) { this.grow(1); this.view.setUint8(this.pos, v); this.pos += 1; return this; }
  word(v: number) { this.grow(2); this.view.setUint16(this.pos, v, true); this.pos += 2; return this; }
  dword(v: number) { this.grow(4); this.view.setUint32(this.pos, v >>> 0, true); this.pos += 4; return this; }
  long(v: number) { this.grow(4); this.view.setInt32(this.pos, v, true); this.pos += 4; return this; }
  double(v: number) { this.grow(8); this.view.setFloat64(this.pos, Number.isFinite(v) ? v : 0, true); this.pos += 8; return this; }
  cstring(s: string) {
    const b = sjis(s, this.replaced);
    if (b.length < 0xff) this.byte(b.length);
    else if (b.length < 0xfffe) this.byte(0xff).word(b.length);
    else this.byte(0xff).word(0xffff).dword(b.length);
    return this.bytes(b);
  }
  /** CObList の数（0xFFFF 未満は WORD、それ以上は 0xFFFF＋DWORD） */
  count(n: number) { return n < 0xffff ? this.word(n) : this.word(0xffff).dword(n); }
  /** 物を1つ書く前の「クラスの印」。初めてのクラスは名前ごと、2回目からは番号 */
  objectTag(className: string, schema = JWW_VERSION) {
    const idx = this.classes.get(className);
    // MFC：番号が 0x7FFF 未満なら WORD(0x8000|番号)、それ以上は WORD(0x7FFF)＋DWORD(0x80000000|番号)
    if (idx !== undefined) {
      if (idx < 0x7fff) this.word(0x8000 | idx);
      else this.word(0x7fff).dword((0x80000000 | idx) >>> 0);
    }
    else {
      this.word(0xffff).word(schema).word(className.length).bytes(new TextEncoder().encode(className));
      this.classes.set(className, this.mapCount++);
    }
    this.mapCount++; // 物そのものにも番号が付く
    return this;
  }
  result() { return this.buf.slice(0, this.pos); }
}

// ---- Jw_cad の線色・線種 ----
/** Jw_cad の線色 1〜8 の画面の色（RGB）。2 と 7 は白黒の線 */
const JW_RGB: [number, number, number][] = [[0, 0, 0], [0, 255, 255], [0, 0, 0], [0, 192, 0], [192, 192, 0], [255, 0, 255], [0, 0, 255], [0, 0, 0], [255, 0, 0]];
/** DXF の色番号（ACI）の代表の色 */
const ACI_RGB: Record<number, [number, number, number]> = { 1: [255, 0, 0], 2: [255, 255, 0], 3: [0, 255, 0], 4: [0, 255, 255], 5: [0, 0, 255], 6: [255, 0, 255], 7: [0, 0, 0], 8: [128, 128, 128], 9: [192, 192, 192], 30: [255, 127, 0] };
export function jwColor(aci: number): number {
  const c = ACI_RGB[aci];
  if (!c || aci === 7 || aci === 8 || aci === 9) return 2;
  let best = 2, bd = Infinity;
  for (let i = 1; i <= 8; i++) {
    if (i === 2 || i === 7) continue;
    const [r, g, b] = JW_RGB[i]!;
    const dd = (r - c[0]) ** 2 + (g - c[1]) ** 2 + (b - c[2]) ** 2;
    if (dd < bd) { bd = dd; best = i; }
  }
  return best;
}
export const JW_LINE: Record<string, number> = { CONTINUOUS: 1, DASHED: 2, DOT: 3, DASHDOT: 5 };

/** CAD MIX のレイヤー → Jw_cad のレイヤーグループとレイヤー（16×16 まで。超えた分は最後へ） */
export function jwLayers(doc: CadmixDocument): { map: Map<string, { g: number; l: number }>; overflow: number } {
  const map = new Map<string, { g: number; l: number }>();
  let overflow = 0;
  doc.layers.forEach((layer, i) => {
    if (i >= 256) { overflow++; map.set(layer.id, { g: 15, l: 15 }); return; }
    map.set(layer.id, { g: Math.floor(i / 16), l: i % 16 });
  });
  return { map, overflow };
}

const PAPER_CODE = { A1: 1, A2: 2, A3: 3, A4: 4 } as const;
const RGB = (r: number, g: number, b: number) => r | (g << 8) | (b << 16);

/** 文字の幅（用紙 mm）。全角＝幅、半角＝幅/2 */
const textWidth = (s: string, w: number) => { let n = 0; for (const ch of s) n += /[\x20-\x7e]/.test(ch) ? 0.5 : 1; return n * w; };

/** 記録の中身の、縮尺で直す実数の位置（バイト）と、中身の一番短い長さ */
const SCALED: Record<JwwKeptClass, { at: number[]; min: number }> = {
  CDataTen: { at: [0, 8], min: 20 },                              // 点の位置・仮点の印
  CDataSolid: { at: [0, 8, 16, 24, 32, 40, 48, 56], min: 64 },     // 4つの角
  CDataMoji: { at: [0, 8, 16, 24, 36, 44, 52], min: 70 },          // 始め・終わりの点・文字の幅・高さ・間隔（文字種の後ろ）、2つの文字の長さ
};

/** 保管した記録の中身。縮尺が違う時は、実寸が同じになるように座標を直す */
function keptData(f: Extract<ForeignItem, { source: 'jww' }>, scale: number): Uint8Array | null {
  const spec = SCALED[f.cls];
  let b: Uint8Array;
  try { b = fromBase64(f.data); } catch { return null; }
  if (!spec || b.length < spec.min) return null;
  const k = f.scale / scale;
  if (k !== 1) {
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
    for (const at of spec.at) v.setFloat64(at, v.getFloat64(at, true) * k, true);
  }
  return b;
}

export function exportJww(doc: CadmixDocument): { bytes: Uint8Array; replaced: number; overflowLayers: number } {
  const sheet = doc.sheets[0]!;
  const scale = sheet.scale;
  const P = (v: number) => v / scale;
  const { map: layerMap, overflow } = jwLayers(doc);
  const ar = new ArchiveWriter();

  // ================= 見出し部 =================
  ar.bytes(new TextEncoder().encode('JwwData.'));
  ar.dword(JWW_VERSION);
  ar.cstring(`CAD MIX：${doc.project.name}`);
  ar.dword(PAPER_CODE[sheet.paper] ?? 3);
  // レイヤーグループ・レイヤーの状態
  const drawLayer = doc.layers.findIndex((l) => l.name === '作図');
  const writeG = drawLayer >= 0 ? Math.floor(drawLayer / 16) : 0, writeL = drawLayer >= 0 ? drawLayer % 16 : 0;
  ar.dword(writeG);
  for (let g = 0; g < 16; g++) {
    ar.dword(g === writeG ? 3 : 2).dword(g === writeG ? writeL : 0).double(scale).dword(0);
    for (let l = 0; l < 16; l++) {
      const layer = doc.layers[g * 16 + l];
      const state = g === writeG && l === writeL ? 3 : layer && !layer.visible ? 0 : 2;
      ar.dword(state).dword(layer?.locked ? 1 : 0);
    }
  }
  for (let i = 0; i < 14; i++) ar.dword(0);          // ダミー
  for (let i = 0; i < 5; i++) ar.dword(0);           // 寸法の設定（保存しない時は 0）
  ar.dword(0);                                       // ダミー
  ar.dword(1);                                       // 線描画の最大幅
  ar.double(0).double(0);                            // プリンタ出力範囲の原点
  ar.double(1);                                      // プリンタ出力倍率
  ar.dword(0);                                       // プリンタ 90°回転・基準点
  ar.dword(0);                                       // 目盛の設定
  ar.double(0);                                      // 目盛表示最小間隔
  ar.double(0).double(0);                            // 目盛表示間隔
  ar.double(0).double(0);                            // 目盛基準点
  for (let g = 0; g < 16; g++) for (let l = 0; l < 16; l++) ar.cstring(doc.layers[g * 16 + l]?.name ?? '');
  for (let g = 0; g < 16; g++) ar.cstring(g === 0 ? sheet.name : '');
  ar.double(0).double(35).dword(0).double(0);        // 日影の条件
  ar.double(0).double(0);                            // 天空図の条件
  ar.dword(1);                                       // 2.5D の計算単位（mm）
  ar.double(1).double(0).double(0);                  // 保存時の画面倍率
  ar.double(1).double(0).double(0);                  // 範囲記憶倍率と基準点
  for (let i = 1; i <= 8; i++) ar.double(1).double(0).double(0).dword(0); // マークジャンプ
  ar.double(0).double(0).double(0).dword(0).double(0).double(0); // ダミー
  ar.double(0).dword(0);                             // 文字の背景の描き方
  for (let i = 0; i < 10; i++) ar.double(0);         // 複線間隔
  ar.double(0);                                      // 両側複線の留線出
  // 線色ごとの画面の色・線幅（0：背景、1〜8：線色、9：グレー）
  const screen = [RGB(255, 255, 255), RGB(0, 255, 255), RGB(0, 0, 0), RGB(0, 192, 0), RGB(192, 192, 0), RGB(255, 0, 255), RGB(0, 0, 255), RGB(0, 0, 0), RGB(255, 0, 0), RGB(192, 192, 192)];
  for (let i = 0; i <= 9; i++) ar.dword(screen[i]!).dword(1);
  for (let i = 0; i <= 9; i++) ar.dword(screen[i]!).dword(1).double(0.3);
  // 線種のパターン
  const pat = [0, 0, 0xffff0000, 0xf0f0f0f0, 0xcccccccc, 0xfff0ff00, 0xffff0ff0, 0xfff0f0f0, 0xffff0f0f, 0xff00ff00];
  for (let i = 2; i <= 9; i++) ar.dword(pat[i]!).dword(32).dword(1).dword(1);
  for (let i = 11; i <= 15; i++) ar.dword(0xffffffff).dword(1).dword(1).dword(1).dword(1);
  for (let i = 16; i <= 19; i++) ar.dword(pat[i - 10]!).dword(32).dword(2).dword(2);
  ar.dword(0).dword(0).dword(0).dword(0).dword(0).dword(1).dword(0).dword(0).dword(0).dword(0);
  ar.dword(0 + 20);                                  // 表示のみレイヤーの印刷・600dpi
  ar.dword(0);                                       // 作図時間
  ar.dword(0);                                       // 2.5D の視点の設定済み
  ar.dword(0).dword(0).dword(0);                     // 視点水平角
  ar.double(0).double(0).double(0).double(0).double(0); // 視点の高さ・離れ・垂直角
  ar.double(0);                                      // 線の長さの最終値
  ar.double(0).double(0);                            // 矩形の寸法の最終値
  ar.double(0);                                      // 円の半径の最終値
  ar.dword(0).dword(RGB(192, 192, 192));             // ソリッドの任意色
  // SXF 対応の拡張線色・線種
  for (let i = 0; i <= 256; i++) ar.dword(0).dword(1);
  for (let i = 0; i <= 256; i++) ar.cstring('').dword(0).dword(1).double(0.3);
  for (let i = 0; i <= 32; i++) ar.dword(0).dword(0).dword(0).dword(0);
  for (let i = 0; i <= 32; i++) { ar.cstring('').dword(0); for (let j = 1; j <= 10; j++) ar.double(0); }
  // 文字種 1〜10（幅・高さ・間隔・色）
  const mojiSizes = [2, 2.5, 3, 4, 5, 6, 7, 8, 9, 10];
  for (let i = 0; i < 10; i++) ar.double(mojiSizes[i]!).double(mojiSizes[i]!).double(0).dword(2);
  ar.double(PAPER_TEXT_MM).double(PAPER_TEXT_MM).double(0).dword(2).dword(2); // 書込み文字
  ar.double(1).double(0);                            // 文字位置整理
  ar.dword(0);                                       // 文字基準点のずれ
  ar.double(0).double(0).double(0);
  ar.double(0).double(0).double(0);

  // ================= 図形 =================
  type Rec = { cls: 'CDataSen' | 'CDataEnko' | 'CDataTen' | 'CDataMoji'; color: number; style: number; layerId: string; write: () => void };
  const recs: Rec[] = [];
  const layerColor = (layerId: string) => jwColor(doc.layers.find((l) => l.id === layerId)?.color ?? 7);
  const layerStyle = (layerId: string) => JW_LINE[doc.layers.find((l) => l.id === layerId)?.lineType ?? 'CONTINUOUS'] ?? 1;
  const line = (layerId: string, a: Vec2, b: Vec2, color = layerColor(layerId), style = layerStyle(layerId)) =>
    recs.push({ cls: 'CDataSen', color, style, layerId, write: () => { ar.double(P(a.x)).double(P(a.y)).double(P(b.x)).double(P(b.y)); } });
  const arc = (layerId: string, c: Vec2, r: number, start: number, sweep: number, full: boolean, color = layerColor(layerId), style = layerStyle(layerId)) =>
    recs.push({ cls: 'CDataEnko', color, style, layerId, write: () => { ar.double(P(c.x)).double(P(c.y)).double(P(r)).double(start).double(sweep).double(0).double(1).dword(full ? 1 : 0); } });
  const point = (layerId: string, p: Vec2, color = layerColor(layerId)) =>
    recs.push({ cls: 'CDataTen', color, style: 1, layerId, write: () => { ar.double(P(p.x)).double(P(p.y)).dword(0); } });
  const text = (layerId: string, at: Vec2, h: number, value: string, angle: number, center: boolean, color = layerColor(layerId)) => {
    const size = P(h), w = textWidth(value, size);
    const d = { x: Math.cos(angle), y: Math.sin(angle) };
    const s = center ? { x: P(at.x) - (d.x * w) / 2, y: P(at.y) - (d.y * w) / 2 } : { x: P(at.x), y: P(at.y) };
    recs.push({ cls: 'CDataMoji', color, style: 1, layerId, write: () => {
      ar.double(s.x).double(s.y).double(s.x + d.x * w).double(s.y + d.y * w).dword(0).double(size).double(size).double(0)
        .double((angle * 180) / Math.PI).cstring(FONT).cstring(value);
    } });
  };

  const writeEnt = (e: Entity) => {
    switch (e.kind) {
      case 'line': line(e.layerId, e.a, e.b); break;
      case 'circle': arc(e.layerId, e.c, e.r, 0, Math.PI * 2, true); break;
      case 'arc': { let sw = e.end - e.start; while (sw <= 0) sw += Math.PI * 2; arc(e.layerId, e.c, e.r, e.start, sw, false); break; }
      case 'polyline': {
        const pts = e.closed ? [...e.pts, e.pts[0]!] : e.pts;
        for (let i = 0; i + 1 < pts.length; i++) line(e.layerId, pts[i]!, pts[i + 1]!);
        break;
      }
      case 'text': text(e.layerId, e.at, e.height, e.text, e.angle, false); break;
      case 'dim': case 'adim': case 'rdim': {
        const x = explodeDim(e, PAPER_TEXT_MM * scale);
        x.parts.forEach(writeEnt);
        if (x.label) text(e.layerId, x.label.at, PAPER_TEXT_MM * scale, x.label.text, x.label.angle, true);
        break;
      }
    }
  };
  Object.values(doc.entities).forEach(writeEnt);
  const sysOf = (id: string) => doc.systems.find((s) => s.id === id)!;
  const h = PAPER_TEXT_MM * scale;
  for (const s of Object.values(doc.mep).filter((e): e is PipeSegment => e.kind === 'segment')) {
    const sys = sysOf(s.systemId), def = SYSTEM_DEFS[sys.kind];
    if (isRiser(s)) {
      const r = (OD_MM[s.size] ?? 50) / 2;
      arc(sys.layerId, s.start, r, 0, Math.PI * 2, true);
      text(sys.layerId, { x: s.start.x + r + h * 0.3, y: s.start.y - h / 2 }, h, `${def.mark} ${s.size}`, 0, false);
      continue;
    }
    line(sys.layerId, s.start, s.end);
    let ang = Math.atan2(s.end.y - s.start.y, s.end.x - s.start.x);
    if (ang > Math.PI / 2 + 1e-9 || ang <= -Math.PI / 2 + 1e-9) ang += Math.PI;
    const mx = (s.start.x + s.end.x) / 2, my = (s.start.y + s.end.y) / 2;
    text(sys.layerId, { x: mx - Math.sin(ang) * h * 0.6, y: my + Math.cos(ang) * h * 0.6 }, h, pipeLabel(s, def.mark), ang, true);
  }
  for (const f of Object.values(doc.mep).filter((e): e is Fitting => e.kind === 'fitting')) point(sysOf(f.systemId).layerId, f.at);
  // ダクト：幅の2本の線と真ん中の文字（JWW にはダクトの情報は入らない）
  for (const o of ductOutlines(doc)) {
    for (const [a, b] of o.lines) line(o.layerId, a, b);
    text(o.layerId, o.at, h, o.label, o.angle, true);
  }

  // 保管した記録（画像は縮尺が同じ時だけ。中身の短すぎる物は書かない）
  const kept = (doc.foreign ?? []).flatMap((f) => {
    if (f.source !== 'jww' || (f.type === '画像' && f.scale !== scale)) return [];
    const data = keptData(f, scale);
    return data ? [{ f, data }] : [];
  });
  ar.count(recs.length + kept.length);
  for (const r of recs) {
    const pos = layerMap.get(r.layerId) ?? { g: 0, l: 0 };
    ar.objectTag(r.cls);
    // CData の共通部分：曲線属性・線種・線色・線幅（3.51 以降）・レイヤー・レイヤーグループ・属性フラグ
    ar.dword(0).byte(r.style).word(r.color).word(0).word(pos.l).word(pos.g).word(0);
    r.write();
  }
  for (const { f, data } of kept) {
    const pos = layerMap.get(f.layerId) ?? { g: 0, l: 0 };
    ar.objectTag(f.cls);
    ar.dword(f.attrs.group).byte(f.attrs.style).word(f.attrs.color).word(f.attrs.width).word(pos.l).word(pos.g).word(f.attrs.flag);
    ar.bytes(data);
  }
  ar.count(0);   // ブロックの定義（書かない）
  // 同梱の画像（保管した画像が持っていた物。同じ名前は1回だけ）
  const images = new Map<string, string>();
  for (const { f } of kept) for (const im of (f.source === 'jww' && f.images) || []) if (!images.has(im.name)) images.set(im.name, im.data);
  ar.dword(images.size);
  for (const [name, b64] of images) { const b = fromBase64(b64); ar.cstring(name).dword(b.length).bytes(b); }
  return { bytes: ar.result(), replaced: ar.replaced.replaced, overflowLayers: overflow };
}
