// DXF 書き出し（公開仕様にそって自作）。
// - R12（AC1009）・Shift_JIS：日本の多くのCAD（Jw_cad など）が一番安定して読める形。
// - R2018（AC1032）・UTF-8：AutoCAD・BIM ソフト向け。目印（ハンドル）・持ち主・辞書などの決まった作りを持つ。
// 管は LINE（系統のレイヤー）＋おまけ情報（XDATA：アプリ名 CADMIX）、継手は POINT＋おまけ情報、
// 管の横に「記号 管径」の文字を入れる（おまけ情報 kind=label。戻す時は読まない）。
// 高さは LINE の座標ではなくおまけ情報（z=…）に入れる（2DのCADで高さが入った線が扱いにくくなるのを避けるため）。
import Encoding from 'encoding-japanese';
import type { CadmixDocument, Entity, Fitting, PipeSegment, Vec2 } from '../core/types';
import { LINE_TYPES, OD_MM, SYSTEM_DEFS } from '../core/catalog';
import { isRiser } from '../core/pipe';
import { pipeLabel } from '../core/slope';
import { explodeDim } from '../core/entities';

export type DxfVersion = 'R12' | 'R2018';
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

/** 図形を1つずつ書く係（版ごとに書き方が違う） */
interface Sink {
  line(layer: string, a: Vec2, b: Vec2): void;
  circle(layer: string, c: Vec2, r: number): void;
  arc(layer: string, c: Vec2, r: number, startDeg: number, endDeg: number): void;
  point(layer: string, p: Vec2): void;
  poly(layer: string, pts: Vec2[], closed: boolean): void;
  /** center：真ん中そろえ（72=1） */
  text(layer: string, at: Vec2, h: number, value: string, angleDeg: number, center: boolean): void;
  xdata(items: string[]): void;
}

const deg = (r: number) => (r * 180) / Math.PI;

/** 図面の中身（管・継手・一般の図形）を、係に渡す。どの版でも同じ */
function emitDrawing(doc: CadmixDocument, k: Sink) {
  const scale = doc.sheets[0]!.scale;
  const sysOf = (id: string) => doc.systems.find((s) => s.id === id)!;
  const layerOf = (systemId: string) => doc.layers.find((l) => l.id === sysOf(systemId).layerId)!;
  const segs = Object.values(doc.mep).filter((e): e is PipeSegment => e.kind === 'segment');
  const fits = Object.values(doc.mep).filter((e): e is Fitting => e.kind === 'fitting');
  const h = PAPER_TEXT_MM * scale;
  for (const s of segs) {
    const layer = layerOf(s.systemId).name;
    const def = SYSTEM_DEFS[sysOf(s.systemId).kind];
    const info = [`kind=segment`, `id=${s.id}`, `system=${sysOf(s.systemId).kind}`, `size=${s.size}`, `material=${s.material}`, `z=${n(s.start.z)}`, `z2=${n(s.end.z)}`];
    if (isRiser(s)) {
      // 立て管：平面では丸（半径＝外径/2）。高さはおまけ情報に入れる
      const r = (OD_MM[s.size] ?? 50) / 2;
      k.circle(layer, s.start, r);
      k.xdata(info);
      k.text(layer, { x: s.start.x + r + h * 0.3, y: s.start.y - h / 2 }, h, `${def.mark} ${s.size}`, 0, false);
      k.xdata(['kind=label']);
      continue;
    }
    k.line(layer, s.start, s.end);
    k.xdata(info);
    // 管の横の文字（読む向きが逆さにならないようにする）
    let ang = Math.atan2(s.end.y - s.start.y, s.end.x - s.start.x);
    if (ang > Math.PI / 2 + 1e-9 || ang <= -Math.PI / 2 + 1e-9) ang += Math.PI;
    const mx = (s.start.x + s.end.x) / 2, my = (s.start.y + s.end.y) / 2;
    const ox = -Math.sin(ang) * h * 0.6, oy = Math.cos(ang) * h * 0.6;
    k.text(layer, { x: mx + ox, y: my + oy }, h, pipeLabel(s, def.mark), deg(ang), true);
    k.xdata(['kind=label']); // 管の文字（戻す時は読まず、管から作り直す）
  }
  for (const f of fits) {
    k.point(layerOf(f.systemId).name, f.at);
    k.xdata([`kind=fitting`, `id=${f.id}`, `type=${f.type}`, `system=${sysOf(f.systemId).kind}`, `size=${f.sizes.join('x')}`, `material=${f.material}`, `z=${n(f.at.z)}`]);
  }
  // 一般の図形（線・円・文字・寸法）。寸法は、ほかのCADで崩れないよう線と文字に分けて書く
  const layerName = (id: string) => doc.layers.find((l) => l.id === id)?.name ?? '0';
  const writeEnt = (e: Entity) => {
    const layer = layerName(e.layerId);
    switch (e.kind) {
      case 'line': k.line(layer, e.a, e.b); break;
      case 'circle': k.circle(layer, e.c, e.r); break;
      case 'arc': k.arc(layer, e.c, e.r, deg(e.start), deg(e.end)); break;
      case 'polyline': k.poly(layer, e.pts, e.closed); break;
      case 'text': k.text(layer, e.at, e.height, e.text, deg(e.angle), false); break;
      case 'dim': case 'adim': case 'rdim': {
        const x = explodeDim(e, h);
        x.parts.forEach(writeEnt);
        if (x.label) k.text(layer, x.label.at, h, x.label.text, deg(x.label.angle), true);
        break;
      }
    }
  };
  Object.values(doc.entities).forEach(writeEnt);
}

const xdataTo = (w: Writer) => (items: string[]) => {
  w.g(1001, 'CADMIX').g(1002, '{');
  for (const s of items) w.g(1000, s);
  w.g(1002, '}');
};

export function exportDxf(doc: CadmixDocument, opts: { version?: DxfVersion } = {}): string {
  const version = opts.version ?? 'R12';
  // レイヤー名は、相手の CAD が名前に使えない文字を「_」にしてから書く
  const d = { ...doc, layers: doc.layers.map((l) => ({ ...l, name: dxfLayerName(l.name, version) })) };
  return version === 'R2018' ? exportR2018(d) : exportR12(d);
}

/** AutoCAD が名前に使えない記号 */
const BAD_NAME_CHARS = /[<>/\\":;?*|,=`]/g;
/** DXF のレイヤー名にする。使えない記号は「_」、R12 では Shift_JIS にない文字も「_」（「?」は名前に使えないため） */
export function dxfLayerName(name: string, version: DxfVersion): string {
  let out = '';
  for (const ch of name) {
    const bad = version === 'R12' && ch !== '?' && (() => { const b = Encoding.convert(Encoding.stringToCode(ch), { to: 'SJIS', from: 'UNICODE' }) as number[]; return b.length === 1 && b[0] === 0x3f; })();
    out += bad ? '_' : ch;
  }
  return out.replace(BAD_NAME_CHARS, '_');
}

// ================= R12 =================
function exportR12(doc: CadmixDocument): string {
  const scale = doc.sheets[0]!.scale;
  const w = new Writer();

  w.g(0, 'SECTION').g(2, 'HEADER');
  w.g(9, '$ACADVER').g(1, 'AC1009');
  w.g(9, '$DWGCODEPAGE').g(3, 'ANSI_932');
  w.g(9, '$INSBASE').g(10, 0).g(20, 0).g(30, 0);
  w.g(9, '$LTSCALE').g(40, scale);
  w.g(9, '$TEXTSIZE').g(40, PAPER_TEXT_MM * scale);
  w.g(0, 'ENDSEC');

  w.g(0, 'SECTION').g(2, 'TABLES');
  w.g(0, 'TABLE').g(2, 'LTYPE').g(70, LINE_TYPES.length);
  for (const lt of LINE_TYPES) {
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

  w.g(0, 'SECTION').g(2, 'BLOCKS').g(0, 'ENDSEC');

  w.g(0, 'SECTION').g(2, 'ENTITIES');
  emitDrawing(doc, {
    line: (L, a, b) => { w.g(0, 'LINE').g(8, L).g(10, a.x).g(20, a.y).g(30, 0).g(11, b.x).g(21, b.y).g(31, 0); },
    circle: (L, c, r) => { w.g(0, 'CIRCLE').g(8, L).g(10, c.x).g(20, c.y).g(30, 0).g(40, r); },
    arc: (L, c, r, a0, a1) => { w.g(0, 'ARC').g(8, L).g(10, c.x).g(20, c.y).g(30, 0).g(40, r).g(50, a0).g(51, a1); },
    point: (L, p) => { w.g(0, 'POINT').g(8, L).g(10, p.x).g(20, p.y).g(30, 0); },
    poly: (L, pts, closed) => {
      w.g(0, 'POLYLINE').g(8, L).g(66, 1).g(10, 0).g(20, 0).g(30, 0).g(70, closed ? 1 : 0);
      for (const p of pts) w.g(0, 'VERTEX').g(8, L).g(10, p.x).g(20, p.y).g(30, 0);
      w.g(0, 'SEQEND').g(8, L);
    },
    text: (L, at, h, value, a, center) => {
      w.g(0, 'TEXT').g(8, L).g(10, at.x).g(20, at.y).g(30, 0).g(40, h).g(1, value).g(50, a).g(7, 'STANDARD');
      if (center) w.g(72, 1).g(11, at.x).g(21, at.y).g(31, 0);
    },
    xdata: xdataTo(w),
  });
  w.g(0, 'ENDSEC');
  w.g(0, 'EOF');
  return w.toString();
}

// ================= R2018 =================
function exportR2018(doc: CadmixDocument): string {
  const scale = doc.sheets[0]!.scale;
  let seed = 1;
  const H = () => (seed++).toString(16).toUpperCase();
  // 先に決めておく目印
  const root = H(), dictGroup = H(), dictLayout = H(), dictPlot = H(), placeholder = H(), layoutModel = H(), layoutPaper = H();
  const T = { VPORT: H(), LTYPE: H(), LAYER: H(), STYLE: H(), VIEW: H(), UCS: H(), APPID: H(), DIMSTYLE: H(), BLOCK_RECORD: H() };
  const brModel = H(), brPaper = H();
  const styleStd = H();

  const w = new Writer();
  const table = (name: keyof typeof T, count: number) => {
    w.g(0, 'TABLE').g(2, name).g(5, T[name]).g(330, '0').g(100, 'AcDbSymbolTable').g(70, count);
  };
  const rec = (type: string, sub: string, table: keyof typeof T, handle = H()) => {
    w.g(0, type).g(type === 'DIMSTYLE' ? 105 : 5, handle).g(330, T[table]).g(100, 'AcDbSymbolTableRecord').g(100, sub);
    return handle;
  };

  // ---- CLASSES ----
  w.g(0, 'SECTION').g(2, 'CLASSES');
  for (const [dxf, cpp, flags] of [['ACDBDICTIONARYWDFLT', 'AcDbDictionaryWithDefault', 0], ['ACDBPLACEHOLDER', 'AcDbPlaceHolder', 0], ['LAYOUT', 'AcDbLayout', 0]] as const) {
    w.g(0, 'CLASS').g(1, dxf).g(2, cpp).g(3, 'ObjectDBX Classes').g(90, flags).g(91, 1).g(280, 0).g(281, 0);
  }
  w.g(0, 'ENDSEC');

  // ---- TABLES ----
  w.g(0, 'SECTION').g(2, 'TABLES');
  table('VPORT', 1);
  rec('VPORT', 'AcDbViewportTableRecord', 'VPORT');
  w.g(2, '*Active').g(70, 0).g(10, 0).g(20, 0).g(11, 1).g(21, 1).g(12, 0).g(22, 0).g(13, 0).g(23, 0).g(14, 10).g(24, 10).g(15, 10).g(25, 10)
    .g(16, 0).g(26, 0).g(36, 1).g(17, 0).g(27, 0).g(37, 0).g(40, 1000 * scale / 10).g(41, 1.5).g(42, 50).g(43, 0).g(44, 0).g(50, 0).g(51, 0)
    .g(71, 0).g(72, 1000).g(73, 1).g(74, 3).g(75, 0).g(76, 0).g(77, 0).g(78, 0).g(281, 0).g(65, 1).g(146, 0);
  w.g(0, 'ENDTAB');

  table('LTYPE', LINE_TYPES.length + 2);
  for (const name of ['ByBlock', 'ByLayer']) { rec('LTYPE', 'AcDbLinetypeTableRecord', 'LTYPE'); w.g(2, name).g(70, 0).g(3, '').g(72, 65).g(73, 0).g(40, 0); }
  for (const lt of LINE_TYPES) {
    rec('LTYPE', 'AcDbLinetypeTableRecord', 'LTYPE');
    w.g(2, lt.name === 'CONTINUOUS' ? 'Continuous' : lt.name).g(70, 0).g(3, lt.desc).g(72, 65).g(73, lt.pattern.length).g(40, lt.pattern.reduce((a, b) => a + Math.abs(b), 0));
    for (const p of lt.pattern) w.g(49, p).g(74, 0);
  }
  w.g(0, 'ENDTAB');

  const ltName = (s: string) => (s === 'CONTINUOUS' ? 'Continuous' : s);
  table('LAYER', doc.layers.length + 1);
  for (const l of [{ name: '0', locked: false, visible: true, color: 7, lineType: 'CONTINUOUS' }, ...doc.layers]) {
    rec('LAYER', 'AcDbLayerTableRecord', 'LAYER');
    w.g(2, l.name).g(70, l.locked ? 4 : 0).g(62, l.visible ? l.color : -l.color).g(6, ltName(l.lineType)).g(370, -3).g(390, placeholder);
  }
  w.g(0, 'ENDTAB');

  table('STYLE', 1);
  rec('STYLE', 'AcDbTextStyleTableRecord', 'STYLE', styleStd);
  w.g(2, 'Standard').g(70, 0).g(40, 0).g(41, 1).g(50, 0).g(71, 0).g(42, PAPER_TEXT_MM * scale).g(3, 'msgothic.ttc').g(4, '');
  w.g(0, 'ENDTAB');

  table('VIEW', 0); w.g(0, 'ENDTAB');
  table('UCS', 0); w.g(0, 'ENDTAB');

  table('APPID', 2);
  for (const name of ['ACAD', 'CADMIX']) { rec('APPID', 'AcDbRegAppTableRecord', 'APPID'); w.g(2, name).g(70, 0); }
  w.g(0, 'ENDTAB');

  table('DIMSTYLE', 1);
  w.g(100, 'AcDbDimStyleTable').g(71, 0);
  rec('DIMSTYLE', 'AcDbDimStyleTableRecord', 'DIMSTYLE');
  w.g(2, 'Standard').g(70, 0).g(340, styleStd);
  w.g(0, 'ENDTAB');

  table('BLOCK_RECORD', 2);
  rec('BLOCK_RECORD', 'AcDbBlockTableRecord', 'BLOCK_RECORD', brModel); w.g(2, '*Model_Space').g(340, layoutModel).g(70, 0).g(280, 1).g(281, 0);
  rec('BLOCK_RECORD', 'AcDbBlockTableRecord', 'BLOCK_RECORD', brPaper); w.g(2, '*Paper_Space').g(340, layoutPaper).g(70, 0).g(280, 1).g(281, 0);
  w.g(0, 'ENDTAB');
  w.g(0, 'ENDSEC');

  // ---- BLOCKS ----
  w.g(0, 'SECTION').g(2, 'BLOCKS');
  for (const [name, br, paper] of [['*Model_Space', brModel, false], ['*Paper_Space', brPaper, true]] as const) {
    w.g(0, 'BLOCK').g(5, H()).g(330, br).g(100, 'AcDbEntity');
    if (paper) w.g(67, 1);
    w.g(8, '0').g(100, 'AcDbBlockBegin').g(2, name).g(70, 0).g(10, 0).g(20, 0).g(30, 0).g(3, name).g(1, '');
    w.g(0, 'ENDBLK').g(5, H()).g(330, br).g(100, 'AcDbEntity');
    if (paper) w.g(67, 1);
    w.g(8, '0').g(100, 'AcDbBlockEnd');
  }
  w.g(0, 'ENDSEC');

  // ---- ENTITIES ----
  w.g(0, 'SECTION').g(2, 'ENTITIES');
  const head = (type: string, L: string, sub: string) => { w.g(0, type).g(5, H()).g(330, brModel).g(100, 'AcDbEntity').g(8, L).g(100, sub); };
  emitDrawing(doc, {
    line: (L, a, b) => { head('LINE', L, 'AcDbLine'); w.g(10, a.x).g(20, a.y).g(30, 0).g(11, b.x).g(21, b.y).g(31, 0); },
    circle: (L, c, r) => { head('CIRCLE', L, 'AcDbCircle'); w.g(10, c.x).g(20, c.y).g(30, 0).g(40, r); },
    arc: (L, c, r, a0, a1) => { head('ARC', L, 'AcDbCircle'); w.g(10, c.x).g(20, c.y).g(30, 0).g(40, r).g(100, 'AcDbArc').g(50, a0).g(51, a1); },
    point: (L, p) => { head('POINT', L, 'AcDbPoint'); w.g(10, p.x).g(20, p.y).g(30, 0); },
    poly: (L, pts, closed) => {
      head('LWPOLYLINE', L, 'AcDbPolyline'); w.g(90, pts.length).g(70, closed ? 1 : 0).g(43, 0);
      for (const p of pts) w.g(10, p.x).g(20, p.y);
    },
    text: (L, at, h, value, a, center) => {
      head('TEXT', L, 'AcDbText');
      w.g(10, at.x).g(20, at.y).g(30, 0).g(40, h).g(1, value).g(50, a).g(7, 'Standard');
      if (center) w.g(72, 1).g(11, at.x).g(21, at.y).g(31, 0);
      w.g(100, 'AcDbText');
    },
    xdata: xdataTo(w),
  });
  w.g(0, 'ENDSEC');

  // ---- OBJECTS ----
  w.g(0, 'SECTION').g(2, 'OBJECTS');
  const reactors = (owner: string) => w.g(102, '{ACAD_REACTORS').g(330, owner).g(102, '}').g(330, owner);
  w.g(0, 'DICTIONARY').g(5, root).g(330, '0').g(100, 'AcDbDictionary').g(281, 1)
    .g(3, 'ACAD_GROUP').g(350, dictGroup).g(3, 'ACAD_LAYOUT').g(350, dictLayout).g(3, 'ACAD_PLOTSTYLENAME').g(350, dictPlot);
  w.g(0, 'DICTIONARY').g(5, dictGroup); reactors(root); w.g(100, 'AcDbDictionary').g(281, 1);
  w.g(0, 'DICTIONARY').g(5, dictLayout); reactors(root); w.g(100, 'AcDbDictionary').g(281, 1).g(3, 'Layout1').g(350, layoutPaper).g(3, 'Model').g(350, layoutModel);
  w.g(0, 'ACDBDICTIONARYWDFLT').g(5, dictPlot); reactors(root);
  w.g(100, 'AcDbDictionary').g(281, 1).g(3, 'Normal').g(350, placeholder).g(100, 'AcDbDictionaryWithDefault').g(340, placeholder);
  w.g(0, 'ACDBPLACEHOLDER').g(5, placeholder); reactors(dictPlot);
  for (const [handle, name, br, tab] of [[layoutModel, 'Model', brModel, 0], [layoutPaper, 'Layout1', brPaper, 1]] as const) {
    w.g(0, 'LAYOUT').g(5, handle); reactors(dictLayout);
    w.g(100, 'AcDbPlotSettings').g(1, '').g(2, 'none_device').g(4, '').g(6, '')
      .g(40, 0).g(41, 0).g(42, 0).g(43, 0).g(44, 0).g(45, 0).g(46, 0).g(47, 0).g(48, 0).g(49, 0).g(140, 0).g(141, 0)
      .g(142, 1).g(143, 1).g(70, 688).g(72, 1).g(73, 0).g(74, 5).g(7, '').g(75, 16).g(76, 0).g(77, 2).g(78, 300).g(147, 1).g(148, 0).g(149, 0);
    w.g(100, 'AcDbLayout').g(1, name).g(70, 1).g(71, tab).g(10, 0).g(20, 0).g(11, 420).g(21, 297).g(12, 0).g(22, 0).g(32, 0)
      .g(14, 0).g(24, 0).g(34, 0).g(15, 0).g(25, 0).g(35, 0).g(146, 0).g(13, 0).g(23, 0).g(33, 0)
      .g(16, 1).g(26, 0).g(36, 0).g(17, 0).g(27, 1).g(37, 0).g(76, 0).g(330, br);
  }
  w.g(0, 'ENDSEC');
  w.g(0, 'EOF');

  // ---- HEADER（目印の次の番号が決まってから前に付ける）----
  const hd = new Writer();
  hd.g(0, 'SECTION').g(2, 'HEADER');
  hd.g(9, '$ACADVER').g(1, 'AC1032');
  hd.g(9, '$ACADMAINTVER').g(70, 105);
  hd.g(9, '$DWGCODEPAGE').g(3, 'ANSI_932');
  hd.g(9, '$INSBASE').g(10, 0).g(20, 0).g(30, 0);
  hd.g(9, '$LTSCALE').g(40, scale);
  hd.g(9, '$TEXTSIZE').g(40, PAPER_TEXT_MM * scale);
  hd.g(9, '$TEXTSTYLE').g(7, 'Standard');
  hd.g(9, '$CLAYER').g(8, '0');
  hd.g(9, '$INSUNITS').g(70, 4);
  hd.g(9, '$MEASUREMENT').g(70, 1);
  hd.g(9, '$HANDSEED').g(5, seed.toString(16).toUpperCase());
  hd.g(0, 'ENDSEC');
  return hd.toString() + w.toString();
}

/** DXF の文字をバイトにする。R12 は Shift_JIS（日本語のレイヤー名などのため）、R2018 は UTF-8 */
export function encodeDxf(text: string, version: DxfVersion = 'R12'): Uint8Array<ArrayBuffer> {
  if (version === 'R2018') return new TextEncoder().encode(text) as Uint8Array<ArrayBuffer>;
  const codes = Encoding.stringToCode(text);
  return Uint8Array.from(Encoding.convert(codes, { to: 'SJIS', from: 'UNICODE' }));
}
