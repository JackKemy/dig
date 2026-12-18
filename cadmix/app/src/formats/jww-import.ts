// JWW 読み込み（Jw_cad 公式の「Jw_cadのデータ形式」Version 7.02 にそって自作）。下図として読み込む。
// - 見出し部は版ごとの違い（2.23・2.25・2.30・3.00・3.51・4.20・7.00）を説明書どおりに読み飛ばす。
// - 文字は Shift_JIS。MFC の Unicode の印（0xFF 0xFFFE）があれば UTF-16（Jw_cad Ver.10 など）。
// - 座標は用紙の上の mm なので、その図形のレイヤーグループの縮尺を掛けて実寸にする。
// - 線・円・円弧（扁平・傾きは折れ線）・文字・寸法（線と文字）・ブロック（展開）を読む。
//   点・仮点・ソリッド・画像・Jw_cad の設定の文字は描かないが、一番外の物は中身のバイトのまま保管する（JWW で書き出すと戻る）。
//   ブロックの中の物と寸法の端の点は保管しない（数だけ知らせる）。
// - レイヤーは「下図_グループ名_レイヤー名」にしてロックする。
import type { CadmixDocument, Entity, ForeignItem, JwwAttrs, JwwKeptClass, Layer, Vec2 } from '../core/types';
import { Draft } from '../core/draft';
import { newId } from '../core/ids';
import { entityProblem } from '../core/entities';
import type { DistEntity, ImportReport } from './dxf-import';

const MAX_ENTITIES = 300_000;
const MAX_DEPTH = 16;
/** ブロックを置く回数の上限（中身のないブロックの入れ子が広がり続けて止まらないのを防ぐ） */
const MAX_PLACEMENTS = 1_000_000;
const TAU = Math.PI * 2;
/** Jw_cad の線色 → DXF の色番号（ACI） */
const JW_TO_ACI = [7, 4, 7, 3, 2, 6, 5, 7, 1, 8];

class Truncated extends Error {}

class ArchiveReader {
  private v: DataView;
  pos = 0;
  encoding: 'shift_jis' | 'utf-16' = 'shift_jis';
  /** 読み込んだ「クラス」の表（MFC の通し番号 → クラス名）。物にも番号が付く */
  private classes = new Map<number, string>();
  private mapCount = 1;
  private sjis = new TextDecoder('shift_jis');
  constructor(private b: Uint8Array) { this.v = new DataView(b.buffer, b.byteOffset, b.byteLength); }
  private need(n: number) { if (this.pos + n > this.b.length) throw new Truncated(); }
  byte() { this.need(1); return this.v.getUint8(this.pos++); }
  word() { this.need(2); const x = this.v.getUint16(this.pos, true); this.pos += 2; return x; }
  dword() { this.need(4); const x = this.v.getUint32(this.pos, true); this.pos += 4; return x; }
  long() { this.need(4); const x = this.v.getInt32(this.pos, true); this.pos += 4; return x; }
  double() { this.need(8); const x = this.v.getFloat64(this.pos, true); this.pos += 8; return x; }
  skip(n: number) { this.need(n); this.pos += n; }
  doubles(n: number) { this.skip(8 * n); }
  dwords(n: number) { this.skip(4 * n); }
  private len(): number {
    const b = this.byte();
    if (b < 0xff) return b;
    const w = this.word();
    if (w === 0xfffe) return -1; // Unicode の印
    if (w < 0xffff) return w;
    return this.dword();
  }
  cstring(): string {
    let n = this.len();
    if (n === -1) {
      this.encoding = 'utf-16';
      n = this.len();
      this.need(n * 2);
      let s = '';
      for (let i = 0; i < n; i++) s += String.fromCharCode(this.v.getUint16(this.pos + i * 2, true));
      this.pos += n * 2;
      return s;
    }
    this.need(n);
    const s = this.sjis.decode(this.b.subarray(this.pos, this.pos + n));
    this.pos += n;
    return s;
  }
  count(): number { const w = this.word(); return w === 0xffff ? this.dword() : w; }
  /** 物の前の「クラスの印」を読み、クラス名を返す */
  objectClass(): string {
    const tag = this.word();
    let name: string;
    if (tag === 0xffff) {
      this.word(); // 版（schema）
      const n = this.word();
      this.need(n);
      name = new TextDecoder('latin1').decode(this.b.subarray(this.pos, this.pos + n));
      this.pos += n;
      this.classes.set(this.mapCount++, name);
    } else {
      // MFC の ReadClass と同じ読み方：0x7FFF の後は 4 バイトの印、それ以外は WORD を 4 バイトの形に広げる
      const ob = tag === 0x7fff ? this.dword() : ((tag & 0x8000) << 16 | (tag & 0x7fff)) >>> 0;
      if (!(ob & 0x80000000)) throw new Error('同じ図形を2回使う形には対応していません');
      const known = this.classes.get(ob & 0x7fffffff);
      if (!known) throw new Error('ファイルが壊れています（図形の種類の番号が合いません）');
      name = known;
    }
    this.mapCount++;
    return name;
  }
  /** 先を少しのぞく（戻せるように位置を覚える） */
  get size() { return this.b.length; }
  /** 読んだ所のバイトの写し */
  slice(from: number, to: number) { return this.b.slice(from, to); }
}

type Base = { group: number; style: number; color: number; width: number; layer: number; glayer: number; flag: number };
type Item = { g: number; l: number; color: number; e: DistEntity };
type BlockRef = { base: Base; x: number; y: number; sx: number; sy: number; rot: number; number: number };
/** 保管する記録（共通部分の後ろの中身のバイト）。座標は用紙の mm */
type KeptRaw = { g: number; l: number; type: string; cls: JwwKeptClass; attrs: JwwAttrs; data: Uint8Array; image?: string };
type Ctx = { ver: number; items: Item[]; blocks: BlockRef[]; skipped: Record<string, number>; kept: KeptRaw[] };
/** Jw_cad が設定を書く文字の形（「名前 = 値」。名前は英数字と _ だけ） */
const JW_SETTING_TEXT = /^[A-Za-z][A-Za-z0-9_]* = \S*$/;
const skip = (ctx: Ctx, why: string) => { ctx.skipped[why] = (ctx.skipped[why] ?? 0) + 1; };

function readBase(ar: ArchiveReader, ver: number): Base {
  const group = ar.dword();
  const style = ar.byte(), color = ar.word();
  const width = ver >= 351 ? ar.word() : 0;
  return { group, style, color, width, layer: ar.word(), glayer: ar.word(), flag: ar.word() };
}

/** 楕円（扁平率・傾き）を折れ線の点にする */
function ellipsePoints(c: Vec2, r: number, start: number, sweep: number, tilt: number, flat: number): Vec2[] {
  const n = Math.max(8, Math.ceil(Math.abs(sweep) / (Math.PI / 32)));
  const ct = Math.cos(tilt), st = Math.sin(tilt);
  const out: Vec2[] = [];
  for (let i = 0; i <= n; i++) {
    const t = start + (sweep * i) / n;
    const x = r * Math.cos(t), y = r * flat * Math.sin(t);
    out.push({ x: c.x + x * ct - y * st, y: c.y + x * st + y * ct });
  }
  return out;
}

/** 図形の中身を1つ読む（座標は用紙 mm のまま）。keep：描かない物を保管する（一番外の物だけ） */
function readRecord(ar: ArchiveReader, ctx: Ctx, cls: string, into: Item[], blocks: BlockRef[], quiet = false, keep = false) {
  const ver = ctx.ver;
  const base = readBase(ar, ver);
  const start = ar.pos;
  const put = (e: DistEntity) => into.push({ g: base.glayer, l: base.layer, color: base.color, e });
  /** 描かない物：保管するか、数える */
  const notDrawn = (why: string, image?: string) => {
    if (keep) {
      const { group, style, color, width, flag } = base;
      ctx.kept.push({ g: base.glayer, l: base.layer, type: why, cls: cls as JwwKeptClass, attrs: { group, style, color, width, flag }, data: ar.slice(start, ar.pos), image });
    }
    skip(ctx, why);
  };
  switch (cls) {
    case 'CDataSen': {
      const a = { x: ar.double(), y: ar.double() }, b = { x: ar.double(), y: ar.double() };
      put({ kind: 'line', a, b });
      return;
    }
    case 'CDataEnko': {
      const c = { x: ar.double(), y: ar.double() };
      const r = ar.double(), start = ar.double(), sweep = ar.double(), tilt = ar.double(), flat = ar.double();
      const full = ar.dword() !== 0;
      if (Math.abs(flat - 1) < 1e-9) {
        if (full) put({ kind: 'circle', c, r });
        else put({ kind: 'arc', c, r, start: start + tilt, end: start + tilt + sweep });
      } else {
        const pts = ellipsePoints(c, r, full ? 0 : start, full ? TAU : sweep, tilt, flat);
        if (full) pts.pop();
        put({ kind: 'polyline', pts, closed: full });
      }
      return;
    }
    case 'CDataTen': {
      ar.double(); ar.double();
      const kari = ar.dword() !== 0;
      if (base.style === 100) { ar.dword(); ar.double(); ar.double(); }
      if (!quiet) notDrawn(kari ? '仮点' : '点');
      return;
    }
    case 'CDataMoji': {
      const s = { x: ar.double(), y: ar.double() };
      ar.double(); ar.double();
      ar.dword(); // 文字種
      ar.double(); const sy = ar.double(); ar.double();
      const deg = ar.double();
      ar.cstring(); // フォント
      const text = ar.cstring();
      if (text.startsWith('^@BM')) { notDrawn('画像', text.slice(4).split(',')[0]); return; }
      // Jw_cad 10 は自分の設定（Printer_Orientation = 0 など）を、印刷しない補助線色（9）の文字として図面の外に書く
      if (base.color === 9 && JW_SETTING_TEXT.test(text)) { notDrawn('ジェイダブリューキャドの設定の文字'); return; }
      if (!text.trim()) return;
      put({ kind: 'text', at: s, text, height: sy, angle: (deg * Math.PI) / 180 });
      return;
    }
    case 'CDataSunpou': {
      readRecord(ar, ctx, 'CDataSen', into, blocks);
      readRecord(ar, ctx, 'CDataMoji', into, blocks);
      if (ver >= 420) {
        ar.word();
        readRecord(ar, ctx, 'CDataSen', into, blocks);
        readRecord(ar, ctx, 'CDataSen', into, blocks);
        for (let i = 0; i < 4; i++) readRecord(ar, ctx, 'CDataTen', into, blocks, true); // 寸法の端の点（寸法の一部なので数えない）
      }
      return;
    }
    case 'CDataSolid': {
      ar.doubles(8);
      if (base.color === 10) ar.dword();
      notDrawn('ソリッド（塗りつぶし）');
      return;
    }
    case 'CDataBlock': {
      blocks.push({ base, x: ar.double(), y: ar.double(), sx: ar.double(), sy: ar.double(), rot: ar.double(), number: ar.dword() });
      return;
    }
    default:
      throw new Error(`読めない種類の図形があります（${cls}）`);
  }
}

function readList(ar: ArchiveReader, ctx: Ctx, into: Item[], blocks: BlockRef[], keep = false) {
  const n = ar.count();
  for (let i = 0; i < n; i++) {
    const cls = ar.objectClass();
    readRecord(ar, ctx, cls, into, blocks, false, keep);
  }
}

type Def = { number: number; name: string; items: Item[]; blocks: BlockRef[] };

/** ブロックの定義を1つ読む。作った時刻（CTime）は 4 バイトか 8 バイト（ファイル全体で同じ） */
function readDef(ar: ArchiveReader, ctx: Ctx, timeBytes: number): Def {
  readBase(ar, ctx.ver);
  const number = ar.dword();
  ar.dword(); // 参照されているか
  ar.skip(timeBytes);
  const name = ar.cstring();
  const items: Item[] = [], blocks: BlockRef[] = [];
  readList(ar, ctx, items, blocks);
  return { number, name: name.split('@@SfigorgFlag@@')[0]!, items, blocks };
}

/** 見出し部を読み飛ばし、必要な所（縮尺・名前）だけ返す */
function readHeader(ar: ArchiveReader, ver: number) {
  ar.cstring(); // メモ
  ar.dword();   // 図面サイズ
  ar.dword();   // 書込レイヤグループ
  const scales: number[] = [];
  const hidden = new Set<string>();
  for (let g = 0; g < 16; g++) {
    const gState = ar.dword(); ar.dword();
    scales.push(ar.double()); ar.dword();
    for (let l = 0; l < 16; l++) { const s = ar.dword(); ar.dword(); if (s === 0 || gState === 0) hidden.add(`${g}-${l}`); }
  }
  ar.dwords(14 + 5 + 1 + 1);
  ar.doubles(3); ar.dwords(2); ar.doubles(5);
  const layerNames: string[][] = [];
  for (let g = 0; g < 16; g++) { const row: string[] = []; for (let l = 0; l < 16; l++) row.push(ar.cstring()); layerNames.push(row); }
  const groupNames: string[] = [];
  for (let g = 0; g < 16; g++) groupNames.push(ar.cstring());
  ar.doubles(2); ar.dwords(1); ar.doubles(1);
  if (ver >= 300) ar.doubles(2);
  ar.dwords(1);
  ar.doubles(6);
  if (ver >= 300) for (let i = 0; i < 8; i++) { ar.doubles(3); ar.dwords(1); }
  else ar.doubles(12);
  if (ver >= 300) { ar.doubles(3); ar.dwords(1); ar.doubles(3); ar.dwords(1); }
  ar.doubles(11);
  ar.dwords(20);
  for (let i = 0; i < 10; i++) { ar.dwords(2); ar.doubles(1); }
  ar.dwords(8 * 4 + 5 * 5 + 4 * 4);
  ar.dwords(11);
  if (ver >= 223) { ar.dwords(5); ar.doubles(5); }
  if (ver >= 225) ar.doubles(4);
  if (ver >= 230) ar.dwords(2);
  if (ver >= 420) {
    ar.dwords(257 * 2);
    for (let i = 0; i <= 256; i++) { ar.cstring(); ar.dwords(2); ar.doubles(1); }
    ar.dwords(33 * 4);
    for (let i = 0; i <= 32; i++) { ar.cstring(); ar.dwords(1); ar.doubles(10); }
  }
  for (let i = 0; i < 10; i++) { ar.doubles(3); ar.dwords(1); }
  ar.doubles(3); ar.dwords(2);
  ar.doubles(2); ar.dwords(1); ar.doubles(6);
  return { scales, layerNames, groupNames, hidden };
}

/** 保管する記録（実寸にはしない。scale は読んだ時のレイヤーグループの縮尺） */
export type JwwKept = { layer: string; hidden: boolean; type: string; cls: JwwKeptClass; attrs: JwwAttrs; scale: number; data: Uint8Array; images?: { name: string; data: Uint8Array }[] };
export type JwwRead = {
  version: number; encoding: 'shift_jis' | 'utf-16'; items: { layer: string; hidden: boolean; color: number; e: DistEntity }[];
  /** 描かない物の数（保管した物も数える） */
  skipped: Record<string, number>; truncated: boolean;
  /** 描かないが保管する物（一番外の点・ソリッド・画像・設定の文字） */
  kept: JwwKept[];
};

/** JWW を読み、実寸の図形の並びにする（レイヤーはまだ作らない） */
export function readJww(bytes: Uint8Array): JwwRead {
  if (bytes.length < 12 || new TextDecoder('latin1').decode(bytes.subarray(0, 8)) !== 'JwwData.') throw new Error('JWW ファイルではありません（先頭の印が JWW の物ではありません）');
  const ver = new DataView(bytes.buffer, bytes.byteOffset + 8, 4).getUint32(0, true);
  if (ver < 223 || ver > 100000) throw new Error(`この版（JWW ${(ver / 100).toFixed(2)}）には対応していません`);
  // ブロックの定義の「作った時刻」の長さが分からないので、4 バイトで最後まで読めなければ 8 バイトで読み直す
  const parse = (timeBytes: number) => {
    const ar = new ArchiveReader(bytes);
    ar.skip(12);
    const ctx: Ctx = { ver, items: [], blocks: [], skipped: {}, kept: [] };
    const head = readHeader(ar, ver);
    readList(ar, ctx, ctx.items, ctx.blocks, true);
    const defs = new Map<number, Def>();
    const nDefs = ar.count();
    for (let i = 0; i < nDefs; i++) {
      const cls = ar.objectClass();
      if (cls !== 'CDataList') throw new Error(`読めない種類のブロックがあります（${cls}）`);
      const d = readDef(ar, ctx, timeBytes);
      defs.set(d.number, d);
    }
    const images: { name: string; data: Uint8Array }[] = [];
    if (ver >= 700) {
      const nImages = ar.dword();
      for (let i = 0; i < nImages; i++) { const name = ar.cstring(); const n = ar.dword(); const at = ar.pos; ar.skip(n); images.push({ name, data: ar.slice(at, ar.pos) }); }
    }
    if (ar.pos !== ar.size) throw new Truncated();
    return { ar, ctx, head, defs, images };
  };
  let parsed: ReturnType<typeof parse>;
  try {
    try { parsed = parse(4); } catch (e) {
      try { parsed = parse(8); } catch { throw e; }
    }
  } catch (e) {
    if (e instanceof Truncated || e instanceof RangeError) throw new Error('JWW ファイルが途中で切れているか、壊れています');
    throw e;
  }
  const { ar, ctx, head, defs, images } = parsed;
  let truncated = false;

  // ブロックを展開する（用紙 mm のまま。レイヤーは「置いた所」のもの）
  const out: Item[] = [...ctx.items];
  type Tf = { m: (p: Vec2) => Vec2; rot: number; scale: number; similar: boolean; mirror: boolean };
  let placements = 0;
  const place = (refs: BlockRef[], tf: Tf, depth: number, at: { g: number; l: number } | null) => {
    for (const b of refs) {
      if (truncated) return;
      if (++placements > MAX_PLACEMENTS) { truncated = true; return; }
      const d = defs.get(b.number);
      if (!d) { skip(ctx, '定義の無いブロック'); continue; }
      if (depth >= MAX_DEPTH) { skip(ctx, '入れ子が深すぎるブロック'); continue; }
      const cos = Math.cos(b.rot), sin = Math.sin(b.rot);
      const m = (p: Vec2) => tf.m({ x: b.x + p.x * b.sx * cos - p.y * b.sy * sin, y: b.y + p.x * b.sx * sin + p.y * b.sy * cos });
      const t: Tf = {
        m, rot: tf.rot + b.rot, scale: tf.scale * Math.abs(b.sx),
        similar: tf.similar && Math.abs(Math.abs(b.sx) - Math.abs(b.sy)) < 1e-9, mirror: tf.mirror !== (b.sx * b.sy < 0),
      };
      const pos = at ?? { g: b.base.glayer, l: b.base.layer };
      for (const it of d.items) {
        if (out.length >= MAX_ENTITIES) { truncated = true; return; }
        const e = it.e;
        const push = (x: DistEntity) => out.push({ ...it, ...pos, e: x });
        switch (e.kind) {
          case 'line': push({ kind: 'line', a: m(e.a), b: m(e.b) }); break;
          case 'polyline': push({ kind: 'polyline', pts: e.pts.map(m), closed: e.closed }); break;
          case 'text': {
            const p0 = m(e.at), p1 = m({ x: e.at.x + Math.cos(e.angle), y: e.at.y + Math.sin(e.angle) });
            push({ kind: 'text', at: p0, text: e.text, height: e.height * t.scale * (Math.abs(b.sy) / Math.abs(b.sx) || 1), angle: Math.atan2(p1.y - p0.y, p1.x - p0.x) });
            break;
          }
          case 'circle': case 'arc': {
            if (!t.similar || t.mirror) {
              const full = e.kind === 'circle';
              const sweep = full ? TAU : ((((e.end - e.start) % TAU) + TAU) % TAU) || TAU;
              const pts = ellipsePoints(e.c, e.r, full ? 0 : e.start, sweep, 0, 1).map(m);
              if (full) pts.pop();
              push({ kind: 'polyline', pts, closed: full });
            } else if (e.kind === 'circle') push({ kind: 'circle', c: m(e.c), r: e.r * t.scale });
            else push({ kind: 'arc', c: m(e.c), r: e.r * t.scale, start: e.start + t.rot, end: e.end + t.rot });
            break;
          }
          default: break;
        }
      }
      place(d.blocks, t, depth + 1, pos);
    }
  };
  place(ctx.blocks, { m: (p) => p, rot: 0, scale: 1, similar: true, mirror: false }, 0, null);

  const layerName = (g: number, l: number) => {
    const gName = head.groupNames[g]?.trim() || `グループ${g.toString(16).toUpperCase()}`;
    const lName = head.layerNames[g]?.[l]?.trim() || `レイヤー${l.toString(16).toUpperCase()}`;
    return `${gName}_${lName}`;
  };
  const scaleOf = (g: number) => (head.scales[g] && head.scales[g]! > 0 ? head.scales[g]! : 1);
  // 画像は、名前の合う同梱の画像も一緒に持つ（%temp% の後ろの名前で比べる）
  const baseName = (s: string) => s.replace(/^%temp%/i, '').split(/[\\/]/).pop()!.toLowerCase();
  const kept: JwwKept[] = ctx.kept.map((k) => {
    const g = Math.min(15, k.g), l = Math.min(15, k.l);
    const imgs = k.image === undefined ? [] : images.filter((im) => baseName(im.name) === baseName(k.image!));
    return { layer: layerName(g, l), hidden: head.hidden.has(`${g}-${l}`), type: k.type, cls: k.cls, attrs: k.attrs, scale: scaleOf(g), data: k.data, ...(imgs.length ? { images: imgs } : {}) };
  });

  const items = out.map((it) => {
    const g = Math.min(15, it.g), l = Math.min(15, it.l);
    const sc = scaleOf(g);
    const P = (p: Vec2): Vec2 => ({ x: p.x * sc, y: p.y * sc });
    const e = it.e;
    let r: DistEntity;
    switch (e.kind) {
      case 'line': r = { kind: 'line', a: P(e.a), b: P(e.b) }; break;
      case 'circle': r = { kind: 'circle', c: P(e.c), r: e.r * sc }; break;
      case 'arc': r = { kind: 'arc', c: P(e.c), r: e.r * sc, start: e.start, end: e.end }; break;
      case 'polyline': r = { kind: 'polyline', pts: e.pts.map(P), closed: e.closed }; break;
      case 'text': r = { kind: 'text', at: P(e.at), text: e.text, height: e.height * sc, angle: e.angle }; break;
      default: r = e;
    }
    return { layer: layerName(g, l), hidden: head.hidden.has(`${g}-${l}`), color: it.color, e: r };
  });
  return { version: ver, encoding: ar.encoding, items, skipped: ctx.skipped, truncated, kept };
}

/** JWW を下図として読み込む。元の図面は変えない */
export function importJww(doc: CadmixDocument, bytes: Uint8Array, opts: { prefix?: string } = {}): { doc: CadmixDocument; report: ImportReport } {
  const rd = readJww(bytes);
  const d = new Draft(doc);
  const prefix = opts.prefix ?? '下図_';
  const layerIds = new Map<string, string>();
  const created: string[] = [];
  const skipped = { ...rd.skipped };
  const layerFor = (src: string, color: number, hidden: boolean) => {
    let id = layerIds.get(src);
    if (id) return id;
    const name = (prefix + src).replace(/\//g, '_');
    const exist = d.doc.layers.find((l) => l.name === name);
    if (exist) id = exist.id;
    else {
      const layer: Layer = { id: newId(), name, color: JW_TO_ACI[color] ?? 7, lineType: 'CONTINUOUS', visible: !hidden, locked: true };
      d.addLayer(layer);
      created.push(name);
      id = layer.id;
    }
    layerIds.set(src, id);
    return id;
  };
  const sheetId = d.doc.sheets[0]!.id;
  let added = 0;
  for (const it of rd.items) {
    const ent = { ...it.e, id: newId(), layerId: '', sheetId } as Entity;
    if (entityProblem(ent)) { skipped['長さ0などの形'] = (skipped['長さ0などの形'] ?? 0) + 1; continue; }
    ent.layerId = layerFor(it.layer, it.color, it.hidden);
    d.addEnt(ent);
    added++;
  }
  // 描かないが保管する物（数は「読み込まない物」から「保管する物」に移す）
  const kept: Record<string, number> = {};
  const foreign: ForeignItem[] = rd.kept.map((k) => {
    kept[k.type] = (kept[k.type] ?? 0) + 1;
    if (skipped[k.type] && --skipped[k.type]! <= 0) delete skipped[k.type];
    return {
      source: 'jww', kind: 'record', type: k.type, layerId: layerFor(k.layer, k.attrs.color, k.hidden), cls: k.cls, attrs: k.attrs, scale: k.scale, data: toBase64(k.data),
      ...(k.images ? { images: k.images.map((im) => ({ name: im.name, data: toBase64(im.data) })) } : {}),
    };
  });
  d.addForeign(foreign);
  return {
    doc: d.done(),
    report: { encoding: rd.encoding, version: `JWW ${(rd.version / 100).toFixed(2)}`, unitsMm: 1, added, layers: created, skipped, truncated: rd.truncated, ...(foreign.length ? { kept } : {}) },
  };
}

/** バイト → base64（ブラウザと Node のどちらでも動く形） */
export function toBase64(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}
/** base64 → バイト */
export function fromBase64(s: string): Uint8Array {
  const t = atob(s);
  const out = new Uint8Array(t.length);
  for (let i = 0; i < t.length; i++) out[i] = t.charCodeAt(i);
  return out;
}
