// DXF 書き出し（公開仕様にそって自作）。M1 は R12（AC1009）・Shift_JIS。
// 日本の多くのCAD（Jw_cad など）が一番安定して読める形のため。R2000 以降は M4 で追加する。
// 管は LINE（系統のレイヤー）＋おまけ情報（XDATA：アプリ名 CADMIX）、継手は POINT＋おまけ情報、
// 管の横に「記号 管径」の文字を入れる。高さは LINE の座標ではなくおまけ情報（z=…）に入れる
// （2DのCADで高さが入った線が扱いにくくなるのを避けるため）。
import Encoding from 'encoding-japanese';
import type { CadmixDocument, Fitting, PipeSegment } from '../core/types';
import { LINE_TYPES, OD_MM, SYSTEM_DEFS } from '../core/catalog';
import { isRiser } from '../core/pipe';
import { pipeLabel } from '../core/slope';
import { dimLabel, dimLine } from '../core/entities';

const PAPER_TEXT_MM = 2.5; // 用紙の上での文字の高さ

/** 長さを DXF 用の文字にする（小数は最大6桁、余分な0は消す） */
const n = (v: number) => {
  const s = (Math.round(v * 1e6) / 1e6).toString();
  return s === '-0' ? '0' : s;
};

class Writer {
  private out: string[] = [];
  g(code: number, value: string | number) {
    this.out.push(String(code).padStart(3, ' '), typeof value === 'number' ? n(value) : value);
    return this;
  }
  toString() { return this.out.join('\r\n') + '\r\n'; }
}

const LTYPES = LINE_TYPES;

export function exportDxf(doc: CadmixDocument): string {
  const sheet = doc.sheets[0]!;
  const scale = sheet.scale;
  const w = new Writer();
  const sysOf = (id: string) => doc.systems.find((s) => s.id === id)!;
  const layerOf = (systemId: string) => doc.layers.find((l) => l.id === sysOf(systemId).layerId)!;

  // ---- HEADER ----
  w.g(0, 'SECTION').g(2, 'HEADER');
  w.g(9, '$ACADVER').g(1, 'AC1009');
  w.g(9, '$DWGCODEPAGE').g(3, 'ANSI_932');
  w.g(9, '$INSBASE').g(10, 0).g(20, 0).g(30, 0);
  w.g(9, '$LTSCALE').g(40, scale);
  w.g(9, '$TEXTSIZE').g(40, PAPER_TEXT_MM * scale);
  w.g(0, 'ENDSEC');

  // ---- TABLES ----
  w.g(0, 'SECTION').g(2, 'TABLES');
  w.g(0, 'TABLE').g(2, 'LTYPE').g(70, LTYPES.length);
  for (const lt of LTYPES) {
    w.g(0, 'LTYPE').g(2, lt.name).g(70, 0).g(3, lt.desc).g(72, 65).g(73, lt.pattern.length)
      .g(40, lt.pattern.reduce((a, b) => a + Math.abs(b), 0));
    for (const p of lt.pattern) w.g(49, p);
  }
  w.g(0, 'ENDTAB');
  w.g(0, 'TABLE').g(2, 'LAYER').g(70, doc.layers.length + 1);
  w.g(0, 'LAYER').g(2, '0').g(70, 0).g(62, 7).g(6, 'CONTINUOUS');
  for (const l of doc.layers) {
    w.g(0, 'LAYER').g(2, l.name).g(70, l.locked ? 4 : 0).g(62, l.visible ? l.color : -l.color).g(6, l.lineType);
  }
  w.g(0, 'ENDTAB');
  w.g(0, 'TABLE').g(2, 'STYLE').g(70, 1);
  w.g(0, 'STYLE').g(2, 'STANDARD').g(70, 0).g(40, 0).g(41, 1).g(50, 0).g(71, 0).g(42, PAPER_TEXT_MM * scale).g(3, 'txt').g(4, '');
  w.g(0, 'ENDTAB');
  w.g(0, 'TABLE').g(2, 'APPID').g(70, 1);
  w.g(0, 'APPID').g(2, 'CADMIX').g(70, 0);
  w.g(0, 'ENDTAB');
  w.g(0, 'ENDSEC');

  // ---- BLOCKS（なし）----
  w.g(0, 'SECTION').g(2, 'BLOCKS').g(0, 'ENDSEC');

  // ---- ENTITIES ----
  w.g(0, 'SECTION').g(2, 'ENTITIES');
  const xdata = (items: string[]) => {
    w.g(1001, 'CADMIX').g(1002, '{');
    for (const s of items) w.g(1000, s);
    w.g(1002, '}');
  };
  const segs = Object.values(doc.mep).filter((e): e is PipeSegment => e.kind === 'segment');
  const fits = Object.values(doc.mep).filter((e): e is Fitting => e.kind === 'fitting');
  for (const s of segs) {
    const layer = layerOf(s.systemId).name;
    const def = SYSTEM_DEFS[sysOf(s.systemId).kind];
    const h = PAPER_TEXT_MM * scale;
    if (isRiser(s)) {
      // 立て管：平面では丸（半径＝外径/2）。高さはおまけ情報に入れる
      const r = (OD_MM[s.size] ?? 50) / 2;
      w.g(0, 'CIRCLE').g(8, layer).g(10, s.start.x).g(20, s.start.y).g(30, 0).g(40, r);
      xdata([`kind=segment`, `id=${s.id}`, `system=${sysOf(s.systemId).kind}`, `size=${s.size}`, `material=${s.material}`, `z=${n(s.start.z)}`, `z2=${n(s.end.z)}`]);
      w.g(0, 'TEXT').g(8, layer).g(10, s.start.x + r + h * 0.3).g(20, s.start.y - h / 2).g(30, 0).g(40, h).g(1, `${def.mark} ${s.size}`).g(50, 0).g(7, 'STANDARD');
      xdata(['kind=label']);
      continue;
    }
    w.g(0, 'LINE').g(8, layer).g(10, s.start.x).g(20, s.start.y).g(30, 0).g(11, s.end.x).g(21, s.end.y).g(31, 0);
    xdata([`kind=segment`, `id=${s.id}`, `system=${sysOf(s.systemId).kind}`, `size=${s.size}`, `material=${s.material}`, `z=${n(s.start.z)}`, `z2=${n(s.end.z)}`]);

    // 管の横の文字（読む向きが逆さにならないようにする）
    let ang = Math.atan2(s.end.y - s.start.y, s.end.x - s.start.x);
    if (ang > Math.PI / 2 + 1e-9 || ang <= -Math.PI / 2 + 1e-9) ang += Math.PI;
    const mx = (s.start.x + s.end.x) / 2, my = (s.start.y + s.end.y) / 2;
    const ox = -Math.sin(ang) * h * 0.6, oy = Math.cos(ang) * h * 0.6;
    w.g(0, 'TEXT').g(8, layer).g(10, mx + ox).g(20, my + oy).g(30, 0).g(40, h).g(1, pipeLabel(s, def.mark))
      .g(50, (ang * 180) / Math.PI).g(7, 'STANDARD').g(72, 1).g(11, mx + ox).g(21, my + oy).g(31, 0);
    xdata(['kind=label']); // 管の文字（戻す時は読まず、管から作り直す）
  }
  for (const f of fits) {
    w.g(0, 'POINT').g(8, layerOf(f.systemId).name).g(10, f.at.x).g(20, f.at.y).g(30, 0);
    xdata([`kind=fitting`, `id=${f.id}`, `type=${f.type}`, `system=${sysOf(f.systemId).kind}`, `size=${f.sizes.join('x')}`, `material=${f.material}`, `z=${n(f.at.z)}`]);
  }
  // 一般の図形（線・円・文字・寸法）。寸法は、ほかのCADで崩れないよう線と文字に分けて書く
  const deg = (r: number) => (r * 180) / Math.PI;
  const layerName = (id: string) => doc.layers.find((l) => l.id === id)?.name ?? '0';
  const text = (layer: string, at: { x: number; y: number }, h: number, value: string, ang: number, center = false) => {
    w.g(0, 'TEXT').g(8, layer).g(10, at.x).g(20, at.y).g(30, 0).g(40, h).g(1, value).g(50, deg(ang)).g(7, 'STANDARD');
    if (center) w.g(72, 1).g(11, at.x).g(21, at.y).g(31, 0);
  };
  const line = (layer: string, a: { x: number; y: number }, b: { x: number; y: number }) =>
    w.g(0, 'LINE').g(8, layer).g(10, a.x).g(20, a.y).g(30, 0).g(11, b.x).g(21, b.y).g(31, 0);
  for (const e of Object.values(doc.entities)) {
    const layer = layerName(e.layerId);
    switch (e.kind) {
      case 'line': line(layer, e.a, e.b); break;
      case 'circle': w.g(0, 'CIRCLE').g(8, layer).g(10, e.c.x).g(20, e.c.y).g(30, 0).g(40, e.r); break;
      case 'arc': w.g(0, 'ARC').g(8, layer).g(10, e.c.x).g(20, e.c.y).g(30, 0).g(40, e.r).g(50, deg(e.start)).g(51, deg(e.end)); break;
      case 'polyline':
        w.g(0, 'POLYLINE').g(8, layer).g(66, 1).g(10, 0).g(20, 0).g(30, 0).g(70, e.closed ? 1 : 0);
        for (const p of e.pts) w.g(0, 'VERTEX').g(8, layer).g(10, p.x).g(20, p.y).g(30, 0);
        w.g(0, 'SEQEND').g(8, layer);
        break;
      case 'text': text(layer, e.at, e.height, e.text, e.angle); break;
      case 'dim': {
        const [p, q] = dimLine(e);
        line(layer, p, q); line(layer, e.a, p); line(layer, e.b, q);
        const lab = dimLabel(e, PAPER_TEXT_MM * scale);
        text(layer, lab.at, PAPER_TEXT_MM * scale, lab.text, lab.angle, true);
        break;
      }
    }
  }
  w.g(0, 'ENDSEC');
  w.g(0, 'EOF');
  return w.toString();
}

/** DXF の文字を Shift_JIS のバイトにする（日本語のレイヤー名などのため） */
export function encodeDxf(text: string): Uint8Array {
  const codes = Encoding.stringToCode(text);
  return Uint8Array.from(Encoding.convert(codes, { to: 'SJIS', from: 'UNICODE' }));
}
