// DXF 読み込み（公開仕様にそって自作）。M2 では「下図」（建築図など）として読み込む。
// - 文字コード：R2007（AC1021）以降は UTF-8。それより古い形は UTF-8 として正しければ UTF-8、
//   そうでなければ Shift_JIS（日本の図面の多く）。\U+XXXX の書き方も戻す。
// - 単位：$INSUNITS を見て mm に直す（無ければ mm とみなす。Jw_cad の DXF は mm）。
// - ブロック（INSERT）は展開する。入れ子・回転・拡大・並べ（配列）に対応。レイヤー「0」の物は差し込んだレイヤーへ。
// - 円・円弧は、縦横で拡大が違う時や形が崩れる時は折れ線にする。
// - 読まない物（画像など）は数だけ知らせる。ハッチ・点など一部の図形と、ほかのアプリのおまけ情報（XDATA）は、
//   描かないが図面に保管し、DXF で書き出す時に戻す（単位が mm の時だけ。位置を直せないため）。
// レイヤー名は「下図_元の名前」にし、ロックする（配管を描く時に誤って触らないため）。
// 「/」は多くの CAD でレイヤー名に使えないので「_」にした。
import type { CadmixDocument, Entity, ForeignCodes, Vec2 } from '../core/types';
import { addUnderlay } from './underlay';

export type DxfEncoding = 'utf-8' | 'shift_jis';
export type ImportReport = {
  encoding: DxfEncoding | 'utf-16'; version: string; unitsMm: number;
  added: number; layers: string[]; skipped: Record<string, number>; truncated: boolean;
  /** PDF の時だけ：ページの数・読んだページ・縮尺の分母・文字の数・画面に出す知らせ */
  pdf?: { pages: number; page: number; scale: number; texts: number; notes: string[] };
  /** DXF の時だけ：描かないが保管した図形の種類ごとの数 */
  kept?: Record<string, number>;
};

/** 保管する図形の種類（一番外の図形だけ。ブロックの中の物は保管しない） */
export const FOREIGN_TYPES = new Set(['HATCH', 'POINT', '3DFACE', 'RAY', 'XLINE']);
/** 保管しないアプリ名（CAD MIX 自身と、AutoCAD が自分で付け直す物） */
const OWN_APPS = new Set(['CADMIX', 'ACAD']);
export type ForeignEntityRaw = { layer: string; type: string; codes: ForeignCodes };
export type ForeignXdataRaw = { index: number; app: string; codes: ForeignCodes };

/** 組の並びを、アプリごとのおまけ情報（1001 から次の 1001 の前まで）とそれ以外に分ける */
function splitXdata(g: [number, string][]): { body: ForeignCodes; xdata: { app: string; codes: ForeignCodes }[] } {
  const i = g.findIndex(([c]) => c === 1001);
  if (i < 0) return { body: g, xdata: [] };
  const xdata: { app: string; codes: ForeignCodes }[] = [];
  for (const [c, v] of g.slice(i)) {
    if (c === 1001) xdata.push({ app: v.trim(), codes: [[c, v.trim()]] });
    else xdata[xdata.length - 1]!.codes.push([c, v]);
  }
  return { body: g.slice(0, i), xdata: xdata.filter((x) => !OWN_APPS.has(x.app.toUpperCase())) };
}

/**
 * 保管する図形の組をきれいにする。ほかの物を指す組（目印 5・持ち主や辞書 330〜369・390〜399・480〜481、102 の組）、
 * レイヤー（8：id で持つ）、線種（6：書き出す側に無いことがある）、紙空間の印（67）は外す。
 * ハッチは、ほかの図形とのつながり（71：連動、97：境界の元の図形の数）を「無し」にする。
 */
function cleanForeign(type: string, g: [number, string][]): ForeignCodes {
  const { body, xdata } = splitXdata(g);
  const out: ForeignCodes = [];
  let in102 = false;
  for (const [c, v] of body) {
    if (c === 102) { in102 = v.trim().startsWith('{'); continue; }
    if (in102) continue;
    if (c === 5 || c === 6 || c === 8 || c === 67 || (c >= 320 && c <= 369) || (c >= 390 && c <= 399) || c === 480 || c === 481) continue;
    if (type === 'HATCH' && (c === 71 || c === 97)) { out.push([c, '0']); continue; }
    out.push([c, v]);
  }
  for (const x of xdata) out.push(...x.codes);
  return out;
}

const MAX_ENTITIES = 300_000;
const MAX_DEPTH = 16;
const KNOWN_LTYPES = new Set(['CONTINUOUS', 'DASHED', 'DOT', 'DASHDOT']);
// $INSUNITS の番号 → mm
const UNITS: Record<number, number> = { 0: 1, 1: 25.4, 2: 304.8, 4: 1, 5: 10, 6: 1000, 8: 0.0000254, 9: 0.0254, 10: 914.4, 14: 100 };

/** バイト列を文字にする。どの文字コードだったかも返す */
export function decodeDxf(bytes: Uint8Array): { text: string; encoding: DxfEncoding; version: string } {
  let b = bytes;
  if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) b = b.subarray(3);
  const head = new TextDecoder('latin1').decode(b.subarray(0, 200_000));
  if (head.startsWith('AutoCAD Binary DXF')) throw new Error('バイナリ形式の DXF にはまだ対応していません。文字（ASCII）形式で保存し直してください');
  const version = /\$ACADVER\s*\r?\n\s*1\s*\r?\n\s*(AC\d{4})/.exec(head)?.[1] ?? 'AC1009';
  let encoding: DxfEncoding;
  let text: string;
  if (version >= 'AC1021') { encoding = 'utf-8'; text = new TextDecoder('utf-8').decode(b); }
  else {
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(b); encoding = 'utf-8'; }
    catch { text = new TextDecoder('shift_jis').decode(b); encoding = 'shift_jis'; }
  }
  text = text.replace(/\\U\+([0-9A-Fa-f]{4})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)));
  return { text, encoding, version };
}

// ---- 組（グループコードと値）に分けて、図形ごとにまとめる ----
type Raw = { type: string; g: [number, string][] };
const get = (e: Raw, code: number) => e.g.find(([c]) => c === code)?.[1];
const num = (e: Raw, code: number, def = 0) => { const v = get(e, code); const x = v === undefined ? NaN : Number(v.trim()); return Number.isFinite(x) ? x : def; };
const str = (e: Raw, code: number, def = '') => get(e, code)?.trim() ?? def;

function parseSections(text: string): Map<string, Raw[]> {
  const lines = text.split(/\r?\n/);
  const sections = new Map<string, Raw[]>();
  let cur: Raw[] | null = null;
  let expectName = false;
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = Number(lines[i]!.trim());
    const value = lines[i + 1]!;
    if (!Number.isFinite(code)) throw new Error('DXF ファイルではないか、壊れています');
    if (code === 0) {
      const v = value.trim();
      if (v === 'SECTION') { expectName = true; continue; }
      if (v === 'ENDSEC') { cur = null; continue; }
      if (v === 'EOF') break;
      cur?.push({ type: v, g: [] });
      continue;
    }
    if (expectName && code === 2) { cur = []; sections.set(value.trim(), cur); expectName = false; continue; }
    if (cur) {
      if (cur.length === 0) cur.push({ type: '', g: [] }); // HEADER は 0 の行が無い
      cur[cur.length - 1]!.g.push([code, value]);
    }
  }
  if (!sections.has('ENTITIES')) throw new Error('DXF ファイルではないか、壊れています（図形の部分がありません）');
  return sections;
}

/** POLYLINE＋VERTEX…＋SEQEND、INSERT＋ATTRIB…＋SEQEND をひとまとめにする */
type Node = Raw & { children?: Raw[] };
function groupSeq(list: Raw[]): Node[] {
  const out: Node[] = [];
  for (let i = 0; i < list.length; i++) {
    const e = list[i]!;
    if (e.type === 'POLYLINE' || (e.type === 'INSERT' && str(e, 66) === '1')) {
      const children: Raw[] = [];
      while (i + 1 < list.length && list[i + 1]!.type !== 'SEQEND' && (list[i + 1]!.type === 'VERTEX' || list[i + 1]!.type === 'ATTRIB')) children.push(list[++i]!);
      if (list[i + 1]?.type === 'SEQEND') i++;
      out.push({ ...e, children });
    } else out.push(e);
  }
  return out;
}

// ---- 座標の変換（2D のアフィン行列 [a b c d e f]：x' = a x + c y + e、y' = b x + d y + f） ----
type M = [number, number, number, number, number, number];
const I: M = [1, 0, 0, 1, 0, 0];
const mul = (m: M, n: M): M => [
  m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
];
const ap = (m: M, p: Vec2): Vec2 => ({ x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] });
const translate = (x: number, y: number): M => [1, 0, 0, 1, x, y];
const rotate = (r: number): M => [Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), 0, 0];
const scale = (sx: number, sy: number): M => [sx, 0, 0, sy, 0, 0];
const det = (m: M) => m[0] * m[3] - m[1] * m[2];
const colLen = (m: M) => [Math.hypot(m[0], m[1]), Math.hypot(m[2], m[3])] as const;
/** 形を保つ変換（回転・同じ倍率の拡大・鏡）か */
const isSimilar = (m: M) => { const [a, b] = colLen(m); return Math.abs(a - b) <= 1e-9 * Math.max(a, b, 1) && Math.abs(m[0] * m[2] + m[1] * m[3]) <= 1e-9 * a * b; };
const rotOf = (m: M) => Math.atan2(m[1], m[0]);

const TAU = Math.PI * 2;
function arcPoints(c: Vec2, r: number, a0: number, sweep: number): Vec2[] {
  const n = Math.max(4, Math.ceil(Math.abs(sweep) / (Math.PI / 32)));
  const pts: Vec2[] = [];
  for (let i = 0; i <= n; i++) { const t = a0 + (sweep * i) / n; pts.push({ x: c.x + r * Math.cos(t), y: c.y + r * Math.sin(t) }); }
  return pts;
}

/** ふくらみ（bulge）付きの頂点の並びを、点の並びにする（円弧は細かく分ける） */
function bulgePoints(vs: { p: Vec2; bulge: number }[], closed: boolean): Vec2[] {
  const out: Vec2[] = [];
  const n = vs.length;
  for (let i = 0; i < n; i++) {
    const v = vs[i]!;
    if (!out.length) out.push(v.p);
    const next = vs[i + 1] ?? (closed ? vs[0] : undefined);
    if (!next) break;
    if (Math.abs(v.bulge) < 1e-12) { out.push(next.p); continue; }
    const dx = next.p.x - v.p.x, dy = next.p.y - v.p.y;
    const k = (1 - v.bulge * v.bulge) / (4 * v.bulge);
    const c = { x: (v.p.x + next.p.x) / 2 - dy * k, y: (v.p.y + next.p.y) / 2 + dx * k };
    const r = Math.hypot(v.p.x - c.x, v.p.y - c.y);
    const a0 = Math.atan2(v.p.y - c.y, v.p.x - c.x);
    out.push(...arcPoints(c, r, a0, 4 * Math.atan(v.bulge)).slice(1));
  }
  if (closed && out.length > 1) {
    const a = out[0]!, b = out[out.length - 1]!;
    if (Math.hypot(a.x - b.x, a.y - b.y) < 1e-9) out.pop();
  }
  return out;
}

/** 文字の飾り（%%d など）を戻す */
const plainText = (s: string) => s.replace(/%%[dD]/g, '°').replace(/%%[pP]/g, '±').replace(/%%[cC]/g, 'φ').replace(/%%[uUoOkK]/g, '').replace(/%%%/g, '%');
/** MTEXT の書式の印を消し、行に分ける */
function mtextLines(s: string): string[] {
  const t = s
    .replace(/\\[Pp]/g, '\n').replace(/\\~/g, ' ')
    .replace(/\\S([^;^/#]*)[\^/#]([^;]*);/g, '$1/$2')
    .replace(/\\[ACcFfHQTWp][^;]*;/g, '').replace(/\\[LlOoKkNX]/g, '')
    .replace(/\\\\/g, '\u0000').replace(/[{}]/g, '').replace(/\u0000/g, '\\');
  return t.split('\n').map((x) => plainText(x).trim());
}
/** 文字の幅（だいたい）。全角＝高さ×1、半角＝×0.6 */
const textWidth = (s: string, h: number) => { let w = 0; for (const ch of s) w += /[\x20-\x7e]/.test(ch) ? 0.6 : 1; return w * h; };

type Ctx = {
  blocks: Map<string, { base: Vec2; list: Node[]; xref: boolean }>;
  out: { layer: string; e: DistEntity }[];
  skipped: Record<string, number>;
  truncated: boolean;
  /** 保管する時だけ（単位が mm の時） */
  foreign: { entities: ForeignEntityRaw[]; xdata: ForeignXdataRaw[]; kept: Record<string, number> } | null;
};
export type DistEntity = Entity extends infer T ? (T extends unknown ? Omit<T, 'id' | 'layerId' | 'sheetId'> : never) : never;

const skip = (ctx: Ctx, why: string) => { ctx.skipped[why] = (ctx.skipped[why] ?? 0) + 1; };

function emit(ctx: Ctx, layer: string, e: DistEntity) {
  if (ctx.out.length >= MAX_ENTITIES) { ctx.truncated = true; return; }
  ctx.out.push({ layer, e });
}

/** 円弧（または円）を行列で写す。形が保てなければ折れ線にする */
function emitArc(ctx: Ctx, layer: string, m: M, c: Vec2, r: number, start: number | null, end: number | null) {
  if (isSimilar(m)) {
    const s = colLen(m)[0];
    if (start === null || end === null) { emit(ctx, layer, { kind: 'circle', c: ap(m, c), r: r * s }); return; }
    const pS = ap(m, { x: c.x + r * Math.cos(start), y: c.y + r * Math.sin(start) });
    const pE = ap(m, { x: c.x + r * Math.cos(end), y: c.y + r * Math.sin(end) });
    const cc = ap(m, c);
    const aS = Math.atan2(pS.y - cc.y, pS.x - cc.x), aE = Math.atan2(pE.y - cc.y, pE.x - cc.x);
    // 鏡に映すと回る向きが逆になるので、始めと終わりを入れ替える
    emit(ctx, layer, det(m) >= 0 ? { kind: 'arc', c: cc, r: r * s, start: aS, end: aE } : { kind: 'arc', c: cc, r: r * s, start: aE, end: aS });
    return;
  }
  const full = start === null || end === null;
  const a0 = full ? 0 : start;
  let sweep = full ? TAU : (((end - start) % TAU) + TAU) % TAU;
  if (sweep === 0) sweep = TAU;
  const pts = arcPoints(c, r, a0, sweep).map((p) => ap(m, p));
  if (full) pts.pop();
  emit(ctx, layer, { kind: 'polyline', pts, closed: full });
}

function emitText(ctx: Ctx, layer: string, m: M, at: Vec2, text: string, h: number, angle: number) {
  if (!text.trim()) return;
  const sy = colLen(m)[1];
  const dirP = ap(m, { x: at.x + Math.cos(angle), y: at.y + Math.sin(angle) });
  const p = ap(m, at);
  emit(ctx, layer, { kind: 'text', at: p, text, height: h * sy, angle: Math.atan2(dirP.y - p.y, dirP.x - p.x) });
}

/** OCS（押し出し方向が -Z の時は左右が逆）。2D の図面でよくあるのは 0,0,-1 だけなので、それだけ扱う */
const ocs = (e: Raw): M => (num(e, 230, 1) < 0 ? scale(-1, 1) : I);

function walk(ctx: Ctx, list: Node[], m: M, inheritLayer: string | null, depth: number, stack: string[]) {
  for (const e of list) {
    if (ctx.truncated) return;
    if (str(e, 67) === '1') { skip(ctx, '紙空間の図形'); continue; }
    let layer = str(e, 8, '0');
    if (layer === '0' && inheritLayer) layer = inheritLayer;
    const mo = mul(m, ocs(e));
    const P = (xc: number, yc: number): Vec2 => ({ x: num(e, xc), y: num(e, yc) });
    const before = ctx.out.length;
    switch (e.type) {
      case 'LINE': emit(ctx, layer, { kind: 'line', a: ap(m, P(10, 20)), b: ap(m, P(11, 21)) }); break;
      case 'CIRCLE': emitArc(ctx, layer, mo, P(10, 20), num(e, 40), null, null); break;
      case 'ARC': emitArc(ctx, layer, mo, P(10, 20), num(e, 40), (num(e, 50) * Math.PI) / 180, (num(e, 51) * Math.PI) / 180); break;
      case 'LWPOLYLINE': {
        const vs: { p: Vec2; bulge: number }[] = [];
        for (const [c, v] of e.g) {
          if (c === 10) vs.push({ p: { x: Number(v), y: 0 }, bulge: 0 });
          else if (c === 20 && vs.length) vs[vs.length - 1]!.p.y = Number(v);
          else if (c === 42 && vs.length) vs[vs.length - 1]!.bulge = Number(v);
        }
        const closed = (num(e, 70) & 1) === 1;
        emit(ctx, layer, { kind: 'polyline', pts: bulgePoints(vs, closed).map((p) => ap(mo, p)), closed });
        break;
      }
      case 'POLYLINE': {
        const flags = num(e, 70);
        if (flags & (16 | 64)) { skip(ctx, '3D の面（メッシュ）'); break; }
        const vs = (e.children ?? []).filter((v) => v.type === 'VERTEX' && !(num(v, 70) & 16)).map((v) => ({ p: { x: num(v, 10), y: num(v, 20) }, bulge: num(v, 42) }));
        const closed = (flags & 1) === 1;
        emit(ctx, layer, { kind: 'polyline', pts: bulgePoints(vs, closed).map((p) => ap(flags & 8 ? m : mo, p)), closed });
        break;
      }
      case 'TEXT': case 'ATTRIB': {
        if (e.type === 'ATTRIB' && num(e, 70) & 1) break; // 見えない属性
        const h = num(e, 40, 1), rot = (num(e, 50) * Math.PI) / 180;
        const text = plainText(str(e, 1));
        const hj = num(e, 72), vj = num(e, e.type === 'ATTRIB' ? 74 : 73);
        let at = P(10, 20);
        if ((hj !== 0 || vj !== 0) && hj !== 3 && hj !== 5) {
          const ref = get(e, 11) !== undefined ? P(11, 21) : at;
          const w = textWidth(text, h);
          const dx = hj === 1 || hj === 4 ? -w / 2 : hj === 2 ? -w : 0;
          const dy = vj === 2 || hj === 4 ? -h / 2 : vj === 3 ? -h : 0;
          at = { x: ref.x + dx * Math.cos(rot) - dy * Math.sin(rot), y: ref.y + dx * Math.sin(rot) + dy * Math.cos(rot) };
        }
        emitText(ctx, layer, mo, at, text, h, rot);
        break;
      }
      case 'MTEXT': {
        const raw = e.g.filter(([c]) => c === 3).map(([, v]) => v).join('') + (get(e, 1) ?? '');
        const lines = mtextLines(raw);
        const h = num(e, 40, 1);
        const rot = get(e, 11) !== undefined ? Math.atan2(num(e, 21), num(e, 11)) : num(e, 50);
        const att = num(e, 71, 1);
        const step = h * 1.667;
        const total = h + step * (lines.length - 1);
        const top = att <= 3 ? 0 : att <= 6 ? total / 2 : total;
        const ins = P(10, 20);
        lines.forEach((line, i) => {
          const w = textWidth(line, h);
          const dx = att % 3 === 2 ? -w / 2 : att % 3 === 0 ? -w : 0;
          const dy = top - h - step * i;
          emitText(ctx, layer, mo, { x: ins.x + dx * Math.cos(rot) - dy * Math.sin(rot), y: ins.y + dx * Math.sin(rot) + dy * Math.cos(rot) }, line, h, rot);
        });
        break;
      }
      case 'ELLIPSE': {
        const c = P(10, 20), ax = P(11, 21), ratio = num(e, 40, 1);
        const t0 = num(e, 41, 0), t1 = num(e, 42, TAU);
        let sweep = (((t1 - t0) % TAU) + TAU) % TAU; if (sweep < 1e-9) sweep = TAU;
        const full = Math.abs(sweep - TAU) < 1e-9;
        const minor = { x: -ax.y * ratio, y: ax.x * ratio };
        const n = Math.max(8, Math.ceil(sweep / (Math.PI / 32)));
        const pts: Vec2[] = [];
        for (let i = 0; i <= n; i++) { const t = t0 + (sweep * i) / n; pts.push(ap(mo, { x: c.x + ax.x * Math.cos(t) + minor.x * Math.sin(t), y: c.y + ax.y * Math.cos(t) + minor.y * Math.sin(t) })); }
        if (full) pts.pop();
        emit(ctx, layer, { kind: 'polyline', pts, closed: full });
        break;
      }
      case 'SPLINE': {
        // だいたいの形：通過点（11/21）があればそれ、なければ制御点（10/20）を結ぶ
        const xs = (cx: number, cy: number) => {
          const pts: Vec2[] = [];
          for (const [c, v] of e.g) { if (c === cx) pts.push({ x: Number(v), y: 0 }); else if (c === cy && pts.length) pts[pts.length - 1]!.y = Number(v); }
          return pts;
        };
        const fit = xs(11, 21);
        const pts = (fit.length >= 2 ? fit : xs(10, 20)).map((p) => ap(m, p));
        emit(ctx, layer, { kind: 'polyline', pts, closed: (num(e, 70) & 1) === 1 });
        break;
      }
      case 'LEADER': {
        const pts: Vec2[] = [];
        for (const [c, v] of e.g) { if (c === 10) pts.push({ x: Number(v), y: 0 }); else if (c === 20 && pts.length) pts[pts.length - 1]!.y = Number(v); }
        emit(ctx, layer, { kind: 'polyline', pts: pts.map((p) => ap(m, p)), closed: false });
        break;
      }
      case 'INSERT': case 'DIMENSION': {
        const name = str(e, 2);
        const blk = ctx.blocks.get(name);
        if (!blk) { skip(ctx, `見つからないブロック`); break; }
        if (blk.xref) { skip(ctx, '外部参照'); break; }
        if (depth >= MAX_DEPTH || stack.includes(name)) { skip(ctx, 'ブロックの入れ子が深すぎる'); break; }
        if (e.type === 'DIMENSION') { walk(ctx, blk.list, m, layer, depth + 1, [...stack, name]); break; }
        const sx = num(e, 41, 1), sy = num(e, 42, 1), rot = (num(e, 50) * Math.PI) / 180;
        const cols = Math.max(1, num(e, 70, 1)), rows = Math.max(1, num(e, 71, 1));
        const cs = num(e, 44), rs = num(e, 45);
        for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
          const ins = P(10, 20);
          const off = ap(rotate(rot), { x: c * cs, y: r * rs });
          const bm = mul(mo, mul(translate(ins.x + off.x, ins.y + off.y), mul(rotate(rot), mul(scale(sx, sy), translate(-blk.base.x, -blk.base.y)))));
          walk(ctx, blk.list, bm, layer, depth + 1, [...stack, name]);
        }
        // 差し込んだ時の属性（ATTRIB）は、すでに図面の座標で書かれている
        if (e.children?.length) walk(ctx, e.children, m, layer, depth + 1, stack);
        break;
      }
      case 'SOLID': case 'TRACE': {
        // 塗りつぶしの三角・四角（寸法の矢印など）。輪郭だけ読む。点の順は 1,2,4,3
        const pts = [P(10, 20), P(11, 21), P(13, 23), P(12, 22)];
        const uniq = pts.filter((p, i) => i === 0 || Math.hypot(p.x - pts[i - 1]!.x, p.y - pts[i - 1]!.y) > 1e-9);
        emit(ctx, layer, { kind: 'polyline', pts: uniq.map((p) => ap(mo, p)), closed: true });
        break;
      }
      case 'VERTEX': case 'SEQEND': case 'ATTDEF': break;
      default: {
        const f = ctx.foreign;
        if (f && depth === 0 && FOREIGN_TYPES.has(e.type) && f.entities.length < MAX_ENTITIES) {
          f.entities.push({ layer, type: e.type, codes: cleanForeign(e.type, e.g) });
          f.kept[e.type] = (f.kept[e.type] ?? 0) + 1;
        } else skip(ctx, e.type);
      }
    }
    // 1つの図形として読めた物に付いていた、ほかのアプリのおまけ情報は、その図形の物として保管する
    if (ctx.foreign && depth === 0 && ctx.out.length === before + 1) {
      for (const x of splitXdata(e.g).xdata) ctx.foreign.xdata.push({ index: before, app: x.app, codes: x.codes });
    }
  }
}

export type DxfRaw = Raw;
export type DxfRead = {
  encoding: DxfEncoding; version: string; unitsMm: number; header: [number, string][];
  srcLayers: Map<string, { color: number; ltype: string; frozen: boolean; off: boolean; locked: boolean }>;
  entities: Raw[]; out: { layer: string; e: DistEntity }[]; skipped: Record<string, number>; truncated: boolean;
  /** 保管する相手の CAD の情報（単位が mm でない時は null） */
  foreign: Ctx['foreign'];
};

/** おまけ情報（XDATA）のうち、アプリ名 app の 1000 の値の並び。無ければ null */
export function xdataOf(e: Raw, app = 'CADMIX'): string[] | null {
  const i = e.g.findIndex(([c, v]) => c === 1001 && v.trim() === app);
  if (i < 0) return null;
  const out: string[] = [];
  for (let k = i + 1; k < e.g.length && e.g[k]![0] !== 1001; k++) if (e.g[k]![0] === 1000) out.push(e.g[k]![1]);
  return out;
}

/** DXF を読み、図形を「元のレイヤー名と形」の並びにする（レイヤーはまだ作らない）。keep が false の図形は読まない */
export function readDxf(bytes: Uint8Array, opts: { unitsMm?: number } = {}, keep: (e: Raw) => boolean = () => true): DxfRead {
  const { text, encoding, version } = decodeDxf(bytes);
  if (!/^\s*0\s*\r?\n\s*SECTION/.test(text) && !text.includes('\nSECTION')) throw new Error('DXF ファイルではないか、壊れています');
  const sections = parseSections(text);

  // 単位
  let insunits = 0;
  const header = sections.get('HEADER')?.[0]?.g ?? [];
  for (let i = 0; i < header.length; i++) if (header[i]![0] === 9 && header[i]![1].trim() === '$INSUNITS') insunits = Number(header[i + 1]?.[1].trim() ?? 0);
  const unitsMm = opts.unitsMm ?? UNITS[insunits] ?? 1;

  // 元のレイヤー
  const srcLayers: DxfRead['srcLayers'] = new Map();
  for (const e of sections.get('TABLES') ?? []) {
    if (e.type !== 'LAYER') continue;
    const flags = num(e, 70), color = num(e, 62, 7);
    srcLayers.set(str(e, 2), { color, ltype: str(e, 6, 'CONTINUOUS').toUpperCase(), frozen: (flags & 1) === 1, off: color < 0, locked: (flags & 4) === 4 });
  }

  // ブロック
  const blocks: Ctx['blocks'] = new Map();
  let curBlock: { name: string; base: Vec2; list: Raw[]; xref: boolean } | null = null;
  for (const e of sections.get('BLOCKS') ?? []) {
    if (e.type === 'BLOCK') { curBlock = { name: str(e, 2), base: { x: num(e, 10), y: num(e, 20) }, list: [], xref: (num(e, 70) & 4) === 4 }; continue; }
    if (e.type === 'ENDBLK') { if (curBlock) blocks.set(curBlock.name, { base: curBlock.base, list: groupSeq(curBlock.list), xref: curBlock.xref }); curBlock = null; continue; }
    curBlock?.list.push(e);
  }

  const ctx: Ctx = { blocks, out: [], skipped: {}, truncated: false, foreign: unitsMm === 1 ? { entities: [], xdata: [], kept: {} } : null };
  const entities = sections.get('ENTITIES')!;
  walk(ctx, groupSeq(entities).filter(keep), scale(unitsMm, unitsMm), null, 0, []);
  return { encoding, version, unitsMm, header, srcLayers, entities, out: ctx.out, skipped: ctx.skipped, truncated: ctx.truncated, foreign: ctx.foreign };
}

/**
 * DXF を下図として読み込む。元の図面は変えない。
 * opts.unitsMm を渡すと、ファイルの単位の代わりにそれを使う（1単位が何 mm か）。
 */
export function importDxf(doc: CadmixDocument, bytes: Uint8Array, opts: { unitsMm?: number; prefix?: string } = {}): { doc: CadmixDocument; report: ImportReport } {
  const { encoding, version, unitsMm, srcLayers, out: items, skipped, truncated, foreign } = readDxf(bytes, opts);
  const ctx = { skipped, truncated };

  // レイヤーを作り、図形を入れる（PDF の下図と同じ流れ）
  const u = addUnderlay(doc, items, {
    prefix: opts.prefix ?? '下図_',
    layerProps: (src) => {
      const s = srcLayers.get(src);
      const color = Math.abs(s?.color ?? 7) || 7;
      return { color: color > 255 ? 7 : color, lineType: s && KNOWN_LTYPES.has(s.ltype) ? s.ltype : 'CONTINUOUS', visible: !(s && (s.color < 0 || s.frozen)) };
    },
    foreign: foreign ?? undefined,
  });
  for (const [k, n] of Object.entries(u.skipped)) ctx.skipped[k] = (ctx.skipped[k] ?? 0) + n;
  return { doc: u.doc, report: { encoding, version, unitsMm, added: u.added, layers: u.layers, skipped: ctx.skipped, truncated: ctx.truncated, kept: foreign?.kept ?? {} } };
}
