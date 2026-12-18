// M5 往復の試験（ラウンドトリップ）の判定の係（仕様書 3-1）。
// CAD MIX が書き出した図面を、ほかの CAD（Jw_cad・AutoCAD など）で開いて保存し直したファイルを、
// 元の図面と比べて、項目ごとに「合格・不合格・要確認」を出す。
// - 比べる元（baseline）は、元の図面を CAD MIX でもう一度書き出して、同じ読み方で読んだ物。
//   こうすると、管の線と文字・寸法の線と文字・折れ線の分け方など、書き出しの決まりをそのまま比べられる。
// - 図形は、レイヤーを気にせず形と位置で組にする（ほかの CAD がレイヤーの名前を変えても、図形が欠けたとは言わない）。
//   許容誤差より遠い物は、似た形（同じ長さの線・片方の端が同じ線・同じ文字…）を「動いた図形」として組にする。
// - 管（DXF だけ）は、CAD MIX の「配管に戻す」で戻して、元の管と管径・材料・系統・高さ・つながりを比べる。
// - 図形編集・配管編集・再保存は、相手の CAD の中で人が確かめる項目なので、ファイルからは決めない。
import type { CadmixDocument, Fitting, PipeSegment, Vec2, Vec3 } from '../core/types';
import { createDocument, parseDocument } from '../core/doc';
import { exportJww } from './jww';
import { importJww, readJww } from './jww-import';
import { encodeDxf, exportDxf } from './dxf';
import { importDxf, readDxf, type DistEntity } from './dxf-import';
import { hasCadmixPipes, openCadmixDxf, RESTORE_KEPT } from './dxf-restore';

/**
 * 座標の許容誤差（実寸の mm）。
 * - CAD MIX が「配管に戻す」時に同じ点とみなす距離（dxf-restore の SAME_POINT）と同じ 0.01 mm。
 * - 数の丸め（DXF は小数 6 桁＝0.000001 mm、JWW は 8 バイトの小数で用紙の mm×縮尺）よりずっと大きく、
 *   図面の上で目に見える・現場で意味のある差（1 mm）よりずっと小さい。
 */
export const ROUNDTRIP_TOLERANCE_MM = 0.01;

export type Verdict = '合格' | '不合格' | '要確認' | '相手のCADで確認' | '対象外' | '判定できない';
export const ROUNDTRIP_ITEMS = ['ファイル認識', '図面表示', '座標・寸法', '図形編集', '配管編集', '属性情報', '接続情報', '再保存', '再読み込み', '情報欠損'] as const;
export type RoundTripItemName = (typeof ROUNDTRIP_ITEMS)[number];
export type RoundTripItem = { item: RoundTripItemName; verdict: Verdict; detail: string };
type Kind = DistEntity['kind'];
/** geo：図形の形（元の図面の座標。全体がずれていた時は、ずれを引いた後の形） */
export type Shape = { kind: Kind; layer: string; label: string; geo?: DistEntity };
/** toGeo：動いた後・変わった後の形（元の図面の座標） */
export type MovedShape = Shape & { toLayer: string; to: string; deviation: number; toGeo?: DistEntity };
/** 元の図面を、どの形で書き出した物と比べるか */
export type Baseline = 'jww' | 'dxf-r12' | 'dxf-r2018';
export type FileInput = { bytes: Uint8Array; name: string };

export type PipeCheck = {
  /** ファイルに CAD MIX のおまけ情報（XDATA）が残っていたか */
  xdata: boolean;
  expected: { segments: number; fittings: number; links: number };
  restored: { segments: number; fittings: number; links: number; unconnected: number; lostFittings: number; keptAsLines: number };
  /** 戻らなかった元の管の数 */
  missingSegments: number;
  /** 管径・材料・系統・高さが元と同じ管の数 */
  sameAttrs: number;
  /** 種類・管径・高さが元と同じ継手の数 */
  sameFittings: number;
  diffAttrs: string[];
};

export type RoundTripReport = {
  fileName: string;
  format: 'jww' | 'dxf';
  baseline: string;
  tolerance: number;
  version?: string;
  encoding?: string;
  readError?: string;
  scale?: { expected: number; actual: number };
  shapes: {
    matched: number;
    /** 組になった図形の中で一番大きいずれ（mm） */
    maxDeviation: number;
    counts: Partial<Record<Kind, { expected: number; actual: number }>>;
    moved: MovedShape[];
    missing: Shape[];
    added: Shape[];
    textChanged: MovedShape[];
    layerRenames: { from: string; to: string; count: number }[];
    /** 図面全体が同じだけずれていた時の、ずれ（mm）。位置はこのずれを引いて比べた */
    shift?: Vec2;
  };
  /** 点（CAD MIX では継手の印）の数。CAD MIX は点を図形として読まないので数だけ比べる */
  points: { expected: number; actual: number };
  /** 保存し直したファイルの中で、CAD MIX が読まなかった物（点を除く） */
  skipped: Record<string, number>;
  pipes?: PipeCheck;
  reload: { ok: boolean; added: number; segments: number; error?: string };
  losses: string[];
  /** 欠けた情報ではないが知らせておくこと */
  notes: string[];
  items: RoundTripItem[];
};

// ---------------- 読む ----------------
type Side = { items: { layer: string; e: DistEntity }[]; points: number; skipped: Record<string, number>; version: string; encoding: string; scale?: number; truncated: boolean };
const POINT_KEYS = ['点', 'POINT'];
/** 相手の CAD が足した、図面でない物（CAD MIX は読まずに数える）。欠けた情報ではない */
const OTHER_CAD_SETTINGS = ['Jw_cad の設定の文字'];

function detect(f: FileInput): 'jww' | 'dxf' | 'cadmix' {
  const head = new TextDecoder('latin1').decode(f.bytes.subarray(0, 8));
  if (head === 'JwwData.' || /\.jww$/i.test(f.name)) return 'jww';
  if (/\.cadmix$/i.test(f.name)) return 'cadmix';
  return 'dxf';
}

/** JWW の見出しの、レイヤーグループ0 の縮尺（読めない時は undefined）。
 *  並び：「JwwData.」・版・メモ（MFC の文字。Unicode の印 0xFF 0xFFFE があれば UTF-16）・図面サイズ・書込グループ・グループ0 の状態・書込レイヤー・縮尺 */
export function jwwScale(bytes: Uint8Array): number | undefined {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let pos = 12;
  try {
    const len = (): number => {
      const b = v.getUint8(pos++);
      if (b < 0xff) return b;
      const w = v.getUint16(pos, true); pos += 2;
      if (w === 0xfffe) return -1;
      if (w < 0xffff) return w;
      const d = v.getUint32(pos, true); pos += 4; return d;
    };
    let n = len();
    if (n === -1) { n = len() * 2; }
    pos += n + 4 + 4 + 4 + 4;
    const sc = v.getFloat64(pos, true);
    return Number.isFinite(sc) && sc > 0 ? sc : undefined;
  } catch { return undefined; }
}

function readSide(bytes: Uint8Array, format: 'jww' | 'dxf'): Side {
  let raw: { items: { layer: string; e: DistEntity }[]; skipped: Record<string, number>; truncated: boolean };
  let version: string, encoding: string, scale: number | undefined;
  if (format === 'jww') {
    const rd = readJww(bytes);
    raw = rd; version = `JWW ${(rd.version / 100).toFixed(2)}`; encoding = rd.encoding; scale = jwwScale(bytes);
  } else {
    const rd = readDxf(bytes);
    // 保管した（描かない）図形は、読まなかった物として数える
    const skipped = { ...rd.skipped };
    for (const [k, n] of Object.entries(rd.foreign?.kept ?? {})) skipped[k] = (skipped[k] ?? 0) + n;
    raw = { items: rd.out, skipped, truncated: rd.truncated }; version = rd.version; encoding = rd.encoding;
  }
  const skipped: Record<string, number> = {};
  let points = 0;
  for (const [k, n] of Object.entries(raw.skipped)) { if (POINT_KEYS.includes(k)) points += n; else skipped[k] = n; }
  // 2点だけの開いた折れ線は線と同じに扱う（CAD によって書き方が違うため）
  const items = raw.items.map(({ layer, e }) => ({ layer, e: e.kind === 'polyline' && !e.closed && e.pts.length === 2 ? { kind: 'line' as const, a: e.pts[0]!, b: e.pts[1]! } : e }));
  return { items, points, skipped, version, encoding, scale, truncated: raw.truncated };
}

function baselineBytes(doc: CadmixDocument, b: Baseline): { bytes: Uint8Array; format: 'jww' | 'dxf' } {
  if (b === 'jww') return { bytes: exportJww(doc).bytes, format: 'jww' };
  const version = b === 'dxf-r12' ? 'R12' : 'R2018';
  return { bytes: encodeDxf(exportDxf(doc, { version }), version), format: 'dxf' };
}
const BASELINE_NAME: Record<Baseline, string> = {
  jww: '元の図面を CAD MIX が JWW で書き出した物',
  'dxf-r12': '元の図面を CAD MIX が DXF R12 で書き出した物',
  'dxf-r2018': '元の図面を CAD MIX が DXF R2018 で書き出した物',
};

// ---------------- 形を比べる ----------------
const d2 = (p: Vec2, q: Vec2) => Math.hypot(p.x - q.x, p.y - q.y);
const fmt = (v: number) => { const s = (Math.round(v * 100) / 100).toString(); return s === '-0' ? '0' : s; };
const pt = (p: Vec2) => `(${fmt(p.x)}, ${fmt(p.y)})`;
const KIND_NAME: Record<Kind, string> = { line: '線', circle: '円', arc: '円弧', polyline: '折れ線', text: '文字', dim: '寸法', adim: '角度の寸法', rdim: '半径の寸法' };

function label(e: DistEntity): string {
  switch (e.kind) {
    case 'line': return `線 ${pt(e.a)}–${pt(e.b)}`;
    case 'circle': return `円 中心 ${pt(e.c)} 半径 ${fmt(e.r)}`;
    case 'arc': return `円弧 中心 ${pt(e.c)} 半径 ${fmt(e.r)}`;
    case 'polyline': return `折れ線 点 ${e.pts.length} 個 ${pt(e.pts[0] ?? { x: 0, y: 0 })}…`;
    case 'text': return `文字「${e.text}」 ${pt(e.at)}`;
    case 'dim': return `寸法 ${pt(e.a)}–${pt(e.b)}`;
    case 'adim': return `角度の寸法 頂点 ${pt(e.c)}`;
    case 'rdim': return `${e.diameter ? '直径' : '半径'}の寸法 中心 ${pt(e.c)}`;
  }
}

function rep(e: DistEntity): Vec2 {
  switch (e.kind) {
    case 'line': case 'dim': return { x: (e.a.x + e.b.x) / 2, y: (e.a.y + e.b.y) / 2 };
    case 'circle': case 'arc': case 'adim': case 'rdim': return e.c;
    case 'polyline': { const n = e.pts.length || 1; return { x: e.pts.reduce((s, p) => s + p.x, 0) / n, y: e.pts.reduce((s, p) => s + p.y, 0) / n }; }
    case 'text': return e.at;
  }
}

const angDiff = (a: number, b: number) => { let d = (a - b) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2; return Math.abs(d); };
const onArc = (c: Vec2, r: number, a: number): Vec2 => ({ x: c.x + r * Math.cos(a), y: c.y + r * Math.sin(a) });
const sameText = (a: string, b: string) => a.trim() === b.trim();

/** 2つの図形の、形のずれ（mm）。同じ種類でない・文字が違う時は Infinity */
function deviation(a: DistEntity, b: DistEntity): number {
  if (a.kind !== b.kind) return Infinity;
  switch (a.kind) {
    case 'line': case 'dim': {
      const q = b as typeof a;
      return Math.min(Math.max(d2(a.a, q.a), d2(a.b, q.b)), Math.max(d2(a.a, q.b), d2(a.b, q.a)));
    }
    case 'circle': { const q = b as typeof a; return Math.max(d2(a.c, q.c), Math.abs(a.r - q.r)); }
    case 'arc': {
      const q = b as typeof a;
      return Math.max(d2(a.c, q.c), Math.abs(a.r - q.r), d2(onArc(a.c, a.r, a.start), onArc(q.c, q.r, q.start)), d2(onArc(a.c, a.r, a.end), onArc(q.c, q.r, q.end)));
    }
    case 'polyline': {
      const q = b as typeof a;
      if (a.closed !== q.closed || a.pts.length !== q.pts.length) return Infinity;
      const fw = Math.max(0, ...a.pts.map((p, i) => d2(p, q.pts[i]!)));
      const bw = Math.max(0, ...a.pts.map((p, i) => d2(p, q.pts[q.pts.length - 1 - i]!)));
      return Math.min(fw, bw);
    }
    case 'text': {
      const q = b as typeof a;
      if (!sameText(a.text, q.text)) return Infinity;
      return Math.max(d2(a.at, q.at), Math.abs(a.height - q.height), a.height * angDiff(a.angle, q.angle));
    }
    case 'adim': { const q = b as typeof a; return Math.max(d2(a.c, q.c), d2(a.a, q.a), d2(a.b, q.b), Math.abs(a.r - q.r)); }
    case 'rdim': { const q = b as typeof a; return a.diameter !== q.diameter ? Infinity : Math.max(d2(a.c, q.c), Math.abs(a.r - q.r), a.r * angDiff(a.angle, q.angle)); }
  }
}

/** 許容誤差より遠いが「同じ物が動いた・形が変わった」とみなせるか */
function similar(a: DistEntity, b: DistEntity, tol: number): boolean {
  if (a.kind !== b.kind) return false;
  switch (a.kind) {
    case 'line': case 'dim': {
      const q = b as typeof a;
      const sameLen = Math.abs(d2(a.a, a.b) - d2(q.a, q.b)) <= tol;
      const oneEnd = Math.min(d2(a.a, q.a), d2(a.a, q.b), d2(a.b, q.a), d2(a.b, q.b)) <= tol;
      return sameLen || oneEnd;
    }
    case 'circle': { const q = b as typeof a; return Math.abs(a.r - q.r) <= tol || d2(a.c, q.c) <= tol; }
    case 'arc': { const q = b as typeof a; return Math.abs(a.r - q.r) <= tol; }
    case 'polyline': { const q = b as typeof a; return a.closed === q.closed && a.pts.length === q.pts.length; }
    case 'text': return sameText(a.text, (b as typeof a).text);
    case 'adim': case 'rdim': return d2(a.c, (b as typeof a).c) <= tol;
  }
}

/** show：表に出す時の形（全体をずらして比べた時の、ずらす前の形） */
type Rec = { layer: string; e: DistEntity; show?: DistEntity; used: boolean };
type Item = { layer: string; e: DistEntity; show?: DistEntity };
/** 残りの組み合わせをすべて試す上限（大きな図面で時間がかかりすぎないように） */
const MAX_PAIR_SEARCH = 25_000_000;

function compareShapes(expected: Item[], actual: Item[], tol: number): RoundTripReport['shapes'] {
  const exp: Rec[] = expected.map((i) => ({ ...i, used: false }));
  const act: Rec[] = actual.map((i) => ({ ...i, used: false }));
  // 升目に分けて近くだけ探す（升目の大きさ ≥ 許容誤差。代表の点のずれは形のずれ以下なので、となりの升目まで見れば足りる）
  const cell = Math.max(1, tol);
  const key = (x: number, y: number) => `${x},${y}`;
  const grid = new Map<string, Rec[]>();
  for (const r of act) {
    const p = rep(r.e), k = key(Math.floor(p.x / cell), Math.floor(p.y / cell));
    let list = grid.get(k); if (!list) grid.set(k, list = []); list.push(r);
  }
  let matched = 0, maxDeviation = 0;
  const renames = new Map<string, { from: string; to: string; count: number }>();
  for (const r of exp) {
    const p = rep(r.e), cx = Math.floor(p.x / cell), cy = Math.floor(p.y / cell);
    let best: Rec | null = null, bd = Infinity;
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      for (const c of grid.get(key(cx + dx, cy + dy)) ?? []) {
        if (c.used) continue;
        const dv = deviation(r.e, c.e);
        // 同じずれなら同じレイヤーの物を選ぶ
        if (dv <= tol && (dv < bd || (dv === bd && best && best.layer !== r.layer && c.layer === r.layer))) { best = c; bd = dv; }
      }
    }
    if (!best) continue;
    r.used = best.used = true;
    matched++;
    maxDeviation = Math.max(maxDeviation, bd);
    if (best.layer !== r.layer) {
      const k = `${r.layer}\u0000${best.layer}`;
      const v = renames.get(k) ?? { from: r.layer, to: best.layer, count: 0 };
      v.count++; renames.set(k, v);
    }
  }

  // 残り：動いた・形が変わった・文字が変わった物を組にする
  const restE = exp.filter((r) => !r.used), restA = act.filter((r) => !r.used);
  const moved: MovedShape[] = [], textChanged: MovedShape[] = [];
  const pair = (r: Rec, c: Rec, list: MovedShape[], dv: number) => {
    r.used = c.used = true;
    list.push({ kind: r.e.kind, layer: r.layer, label: label(r.e), geo: r.e, toLayer: c.layer, to: label(c.show ?? c.e), deviation: dv, toGeo: c.e });
  };
  if (restE.length * restA.length <= MAX_PAIR_SEARCH) {
    for (const r of restE) {
      let best: Rec | null = null, bd = Infinity;
      for (const c of restA) {
        if (c.used || !similar(r.e, c.e, tol)) continue;
        // 同じレイヤーを先に。次に近い物
        const dist = d2(rep(r.e), rep(c.e)) + (c.layer === r.layer ? 0 : 1e12);
        if (dist < bd) { best = c; bd = dist; }
      }
      if (best) pair(r, best, moved, deviation(r.e, best.e));
    }
    // 同じ所の文字で、中身だけ変わった物（文字化け・「?」になった物など）
    for (const r of restE) {
      if (r.used || r.e.kind !== 'text') continue;
      const at = r.e.at;
      const c = restA.find((x) => !x.used && x.e.kind === 'text' && d2(x.e.at, at) <= tol);
      if (c) pair(r, c, textChanged, 0);
    }
  }

  const counts: RoundTripReport['shapes']['counts'] = {};
  for (const [side, list] of [['expected', expected], ['actual', actual]] as const) {
    for (const { e } of list) { const c = counts[e.kind] ?? (counts[e.kind] = { expected: 0, actual: 0 }); c[side]++; }
  }
  const shape = (r: Rec): Shape => ({ kind: r.e.kind, layer: r.layer, label: label(r.show ?? r.e), geo: r.e });
  return {
    matched, maxDeviation, counts, moved, textChanged,
    missing: exp.filter((r) => !r.used).map(shape),
    added: act.filter((r) => !r.used).map(shape),
    layerRenames: [...renames.values()],
  };
}

function translate(e: DistEntity, d: Vec2): DistEntity {
  const t = (p: Vec2): Vec2 => ({ x: p.x + d.x, y: p.y + d.y });
  switch (e.kind) {
    case 'line': case 'dim': return { ...e, a: t(e.a), b: t(e.b) };
    case 'circle': case 'arc': case 'rdim': return { ...e, c: t(e.c) };
    case 'adim': return { ...e, c: t(e.c), a: t(e.a), b: t(e.b) };
    case 'polyline': return { ...e, pts: e.pts.map(t) };
    case 'text': return { ...e, at: t(e.at) };
  }
}

/**
 * 図面全体が同じだけずれているかを調べる（Jw_cad の DXF は原点を用紙の左下に動かすなど）。
 * 同じ文字・同じ半径の円・同じ長さと向きの線の組ごとに「ずれ」を数え、一番多いずれを返す。
 */
function estimateShift(exp: Item[], act: Item[], tol: number): { d: Vec2; votes: number } | null {
  const sig = (e: DistEntity): string | null => {
    const r = (v: number) => Math.round(v / tol);
    switch (e.kind) {
      case 'text': return `t:${e.text.trim()}`;
      case 'circle': return `c:${r(e.r)}`;
      case 'line': {
        let dx = e.b.x - e.a.x, dy = e.b.y - e.a.y;
        if (dx < -tol || (Math.abs(dx) <= tol && dy < 0)) { dx = -dx; dy = -dy; }
        return `l:${r(dx)},${r(dy)}`;
      }
      default: return null;
    }
  };
  const groups = new Map<string, Vec2[]>();
  for (const { e } of act) { const k = sig(e); if (k) { let g = groups.get(k); if (!g) groups.set(k, g = []); g.push(rep(e)); } }
  const votes = new Map<string, { d: Vec2; n: number }>();
  let work = 0;
  for (const { e } of exp) {
    const k = sig(e); const g = k ? groups.get(k) : undefined;
    if (!g || g.length > 50) continue;
    const p = rep(e);
    for (const q of g) {
      if (++work > 2_000_000) break;
      const d = { x: q.x - p.x, y: q.y - p.y };
      const key = `${Math.round(d.x / tol)},${Math.round(d.y / tol)}`;
      const v = votes.get(key) ?? { d, n: 0 };
      v.n++; votes.set(key, v);
    }
  }
  let best: { d: Vec2; n: number } | null = null;
  for (const v of votes.values()) if (!best || v.n > best.n) best = v;
  if (!best || best.n < 3 || Math.hypot(best.d.x, best.d.y) <= tol) return null;
  return { d: best.d, votes: best.n };
}

/** 図形を比べる。そのままで合わない物が多く、全体を同じだけずらすと良く合う時は、ずらして比べる */
function compareWithShift(expected: Side, actual: Side, tol: number): RoundTripReport['shapes'] {
  const s0 = compareShapes(expected.items, actual.items, tol);
  if (!s0.missing.length && !s0.moved.length) return s0;
  const sh = estimateShift(expected.items, actual.items, tol);
  if (!sh) return s0;
  const back = { x: -sh.d.x, y: -sh.d.y };
  const s1 = compareShapes(expected.items, actual.items.map((i) => ({ layer: i.layer, e: translate(i.e, back), show: i.e })), tol);
  return s1.matched > s0.matched ? { ...s1, shift: sh.d } : s0;
}

// ---------------- 管を比べる（DXF） ----------------
function comparePipes(orig: CadmixDocument, bytes: Uint8Array, name: string, tol: number): PipeCheck {
  const segs = Object.values(orig.mep).filter((m): m is PipeSegment => m.kind === 'segment');
  const fits = Object.values(orig.mep).filter((m): m is Fitting => m.kind === 'fitting');
  const expected = { segments: segs.length, fittings: fits.length, links: Object.values(orig.ports).filter((p) => p.connectedTo).length / 2 };
  const xdata = hasCadmixPipes(bytes);
  const out: PipeCheck = {
    xdata, expected, restored: { segments: 0, fittings: 0, links: 0, unconnected: 0, lostFittings: 0, keptAsLines: 0 },
    missingSegments: segs.length, sameAttrs: 0, sameFittings: 0, diffAttrs: [],
  };
  if (!xdata) return out;
  const { doc: back, report } = openCadmixDxf(bytes, name);
  out.restored = { segments: report.segments, fittings: report.fittings, links: report.links, unconnected: report.unconnected, lostFittings: report.lostFittings, keptAsLines: report.skipped[RESTORE_KEPT] ?? 0 };
  const kindOf = (doc: CadmixDocument, id: string) => doc.systems.find((s) => s.id === id)?.kind;
  const near = (p: Vec3, q: Vec3) => Math.hypot(p.x - q.x, p.y - q.y) <= tol;
  const zOk = (p: Vec3, q: Vec3) => Math.abs(p.z - q.z) <= tol;
  const backSegs = Object.values(back.mep).filter((m): m is PipeSegment => m.kind === 'segment');
  const used = new Set<string>();
  let missing = 0;
  for (const s of segs) {
    const name = `管 ${s.size} ${pt(s.start)}–${pt(s.end)}`;
    const fwd = backSegs.find((x) => !used.has(x.id) && near(x.start, s.start) && near(x.end, s.end));
    const b = fwd ?? backSegs.find((x) => !used.has(x.id) && near(x.start, s.end) && near(x.end, s.start));
    const flip = !fwd;
    if (!b) { missing++; continue; }
    used.add(b.id);
    const diffs: string[] = [];
    if (kindOf(back, b.systemId) !== kindOf(orig, s.systemId)) diffs.push(`系統 ${kindOf(orig, s.systemId)}→${kindOf(back, b.systemId)}`);
    if (b.size !== s.size) diffs.push(`管径 ${s.size}→${b.size}`);
    if (b.material !== s.material) diffs.push(`材料 ${s.material}→${b.material}`);
    const [bs, be] = flip ? [b.end, b.start] : [b.start, b.end];
    if (!zOk(bs, s.start) || !zOk(be, s.end)) diffs.push(`高さ ${fmt(s.start.z)}/${fmt(s.end.z)}→${fmt(bs.z)}/${fmt(be.z)}`);
    if (diffs.length) out.diffAttrs.push(`${name}：${diffs.join('・')}`); else out.sameAttrs++;
  }
  out.missingSegments = missing;
  const backFits = Object.values(back.mep).filter((m): m is Fitting => m.kind === 'fitting');
  const usedF = new Set<string>();
  for (const f of fits) {
    const b = backFits.find((x) => !usedF.has(x.id) && near(x.at, f.at) && kindOf(back, x.systemId) === kindOf(orig, f.systemId));
    if (!b) continue;
    usedF.add(b.id);
    const diffs: string[] = [];
    if (b.type !== f.type) diffs.push(`種類 ${f.type}→${b.type}`);
    if (b.sizes.join('x') !== f.sizes.join('x')) diffs.push(`管径 ${f.sizes.join('x')}→${b.sizes.join('x')}`);
    if (!zOk(b.at, f.at)) diffs.push(`高さ ${fmt(f.at.z)}→${fmt(b.at.z)}`);
    if (diffs.length) out.diffAttrs.push(`継手 ${pt(f.at)}：${diffs.join('・')}`); else out.sameFittings++;
  }
  return out;
}

// ---------------- 全体 ----------------
const encName = (e: string) => (e === 'shift_jis' ? 'Shift_JIS' : e === 'utf-16' ? 'Unicode' : e === 'utf-8' ? 'UTF-8' : e);
const countText = (c: Partial<Record<string, number>>) => Object.entries(c).filter(([, n]) => n).map(([k, n]) => `${k} ${n}`).join('・');
const byKind = (list: Shape[]) => { const c: Record<string, number> = {}; for (const s of list) c[KIND_NAME[s.kind]] = (c[KIND_NAME[s.kind]] ?? 0) + 1; return c; };
const countUnit = (c: Record<string, number>) => Object.entries(c).map(([k, n]) => `${k} ${n} 個`).join('・');

/**
 * ほかの CAD が保存し直したファイルを、元の図面と比べる。
 * original：元の図面（CadmixDocument）か、元のファイル（.cadmix・CAD MIX が出した .jww・.dxf）。
 * baseline：元の図面をどの形で書き出した物と比べるか。省くと、一番合う物を選ぶ（同じ形式を先に試す）。
 */
export function checkRoundTrip(input: { original: CadmixDocument | FileInput; resaved: FileInput; baseline?: Baseline; tolerance?: number }): RoundTripReport {
  const tol = input.tolerance ?? ROUNDTRIP_TOLERANCE_MM;
  const { resaved } = input;
  const fmtKind = detect(resaved) === 'jww' ? 'jww' : 'dxf';

  // 元の図面（管を比べるため）と、比べる元の図形
  let origDoc: CadmixDocument | null = null;
  let candidates: { name: string; side: Side }[] = [];
  const fromDoc = (doc: CadmixDocument, b: Baseline) => { const x = baselineBytes(doc, b); return { name: BASELINE_NAME[b], side: readSide(x.bytes, x.format) }; };
  if ('format' in input.original) {
    origDoc = input.original;
  } else {
    const f = input.original, k = detect(f);
    if (k === 'cadmix') origDoc = parseDocument(new TextDecoder().decode(f.bytes));
    else {
      candidates = [{ name: `元のファイル（${f.name}）`, side: readSide(f.bytes, k) }];
      if (k === 'dxf' && hasCadmixPipes(f.bytes)) origDoc = openCadmixDxf(f.bytes, f.name).doc;
    }
  }
  if (!candidates.length && origDoc) {
    const doc = origDoc;
    // 同じ点数なら、同じ形式・同じ版の物を選ぶ（R12 か R2018 かはファイルの先頭の版で見る）
    const r12 = fmtKind === 'dxf' && /\$ACADVER\s*\r?\n\s*1\s*\r?\n\s*AC1009/.test(new TextDecoder('latin1').decode(resaved.bytes.subarray(0, 4000)));
    const order: Baseline[] = input.baseline ? [input.baseline] : fmtKind === 'jww' ? ['jww', 'dxf-r2018', 'dxf-r12'] : r12 ? ['dxf-r12', 'dxf-r2018', 'jww'] : ['dxf-r2018', 'dxf-r12', 'jww'];
    candidates = order.map((b) => fromDoc(doc, b));
  }

  const report: RoundTripReport = {
    fileName: resaved.name, format: fmtKind, baseline: candidates[0]!.name, tolerance: tol,
    shapes: { matched: 0, maxDeviation: 0, counts: {}, moved: [], missing: [], added: [], textChanged: [], layerRenames: [] },
    points: { expected: candidates[0]!.side.points, actual: 0 }, skipped: {},
    reload: { ok: false, added: 0, segments: 0 }, losses: [], notes: [], items: [],
  };
  const items = new Map<RoundTripItemName, RoundTripItem>();
  const set = (item: RoundTripItemName, verdict: Verdict, detail: string) => items.set(item, { item, verdict, detail });

  // 相手の CAD の中で確かめる項目
  set('図形編集', '相手のCADで確認', '相手の CAD で、線などを選んで動かす・変える・消すことができるか');
  set('配管編集', fmtKind === 'jww' ? '対象外' : '相手のCADで確認',
    fmtKind === 'jww' ? 'JWW には管径・材料などの管の情報が入らない（管は線と文字になる）。Jw_cad には配管の機能も無い'
      : '設備 CAD（Rebro など）で、管径や部材を直せるか。DXF の管は相手の CAD では線と文字に見える');
  set('再保存', '相手のCADで確認', '相手の CAD で保存できたか（このファイルが相手の CAD で保存した物なら、保存はできている）');

  // 再読み込み（CAD MIX で読み込めるか）
  try {
    if (fmtKind === 'jww') { const r = importJww(createDocument('確認'), resaved.bytes); report.reload = { ok: r.report.added > 0, added: r.report.added, segments: 0 }; }
    else if (hasCadmixPipes(resaved.bytes)) { const r = openCadmixDxf(resaved.bytes, resaved.name).report; report.reload = { ok: r.entities + r.segments > 0, added: r.entities, segments: r.segments }; }
    else { const r = importDxf(createDocument('確認'), resaved.bytes); report.reload = { ok: r.report.added > 0, added: r.report.added, segments: 0 }; }
  } catch (e) { report.reload = { ok: false, added: 0, segments: 0, error: (e as Error).message }; }
  set('再読み込み', report.reload.ok ? '合格' : '不合格',
    report.reload.ok ? `CAD MIX で読み込めた（図形 ${report.reload.added} 個${report.reload.segments ? `・管 ${report.reload.segments} 本` : ''}）`
      : report.reload.error ? `CAD MIX で読み込めない：${report.reload.error}` : 'CAD MIX で読み込んだが、図形が1つも無い');

  // ファイル認識
  let actual: Side;
  try { actual = readSide(resaved.bytes, fmtKind); } catch (e) {
    report.readError = (e as Error).message;
    set('ファイル認識', '不合格', `開けない：${report.readError}`);
    for (const n of ['図面表示', '座標・寸法', '属性情報', '接続情報', '情報欠損'] as const) set(n, '判定できない', 'ファイルが開けないため');
    report.items = ROUNDTRIP_ITEMS.map((n) => items.get(n)!);
    return report;
  }
  report.version = actual.version; report.encoding = actual.encoding;
  set('ファイル認識', '合格', `開けた（${actual.version}・${encName(actual.encoding)}・図形 ${actual.items.length} 個）`);

  // 一番合う比べる元を選ぶ（欠けた・増えた・動いた図形が一番少ない物）
  let best: { c: (typeof candidates)[number]; s: RoundTripReport['shapes'] } | null = null;
  for (const c of candidates) {
    const s = compareWithShift(c.side, actual, tol);
    const score = s.missing.length + s.added.length + s.moved.length;
    if (!best || score < best.s.missing.length + best.s.added.length + best.s.moved.length) best = { c, s };
  }
  const exp = best!.c.side, shapes = best!.s;
  report.baseline = best!.c.name;
  report.shapes = shapes;
  report.points = { expected: exp.points, actual: actual.points };
  report.skipped = actual.skipped;
  if (fmtKind === 'jww' && exp.scale !== undefined && actual.scale !== undefined) report.scale = { expected: exp.scale, actual: actual.scale };
  else if (fmtKind === 'jww' && origDoc && actual.scale !== undefined) report.scale = { expected: origDoc.sheets[0]!.scale, actual: actual.scale };

  // 図面表示
  const kinds = (Object.keys(shapes.counts) as Kind[]).map((k) => `${KIND_NAME[k]} ${shapes.counts[k]!.actual}/${shapes.counts[k]!.expected}`).join('・');
  const missingByKind = byKind(shapes.missing), addedByKind = byKind(shapes.added);
  set('図面表示', shapes.missing.length ? '不合格' : '合格',
    (shapes.missing.length ? `見つからない図形 ${shapes.missing.length} 個（${countText(missingByKind)}）` : '元の図形はすべてある')
    + `。数（保存し直した物/元）：${kinds || 'なし'}` + (shapes.added.length ? `。増えた図形 ${shapes.added.length} 個（${countText(addedByKind)}）` : ''));

  // 座標・寸法
  const scaleBad = report.scale && Math.abs(report.scale.expected - report.scale.actual) > 1e-9;
  const total = Object.values(shapes.counts).reduce((s, c) => s + c.expected, 0);
  const shiftText = shapes.shift ? `図面全体が (${fmt(shapes.shift.x)}, ${fmt(shapes.shift.y)}) mm ずれていた（原点の位置が違う。形と寸法は、このずれを引いて比べた）。` : '';
  const coordDetail = shiftText + `位置の合った図形 ${shapes.matched}/${total} 個、一番大きいずれ ${shapes.maxDeviation < 1e-6 ? '0' : shapes.maxDeviation.toPrecision(2)} mm（許容 ${tol} mm・実寸）`
    + (report.scale ? `。縮尺 1/${report.scale.actual}（元 1/${report.scale.expected}）` : '')
    + (shapes.moved.length ? `。許容より動いた図形 ${shapes.moved.length} 個（一番大きい動き ${fmt(Math.max(...shapes.moved.map((m) => m.deviation)))} mm）。相手の CAD でわざと動かした物か確かめる` : '');
  set('座標・寸法', shapes.matched === 0 && total > 0 ? '不合格' : shapes.moved.length || scaleBad || shapes.shift ? '要確認' : '合格', coordDetail);

  // 図形編集の手がかり
  const edits = [`動いた図形 ${shapes.moved.length}`, `消えた図形 ${shapes.missing.length}`, `増えた図形 ${shapes.added.length}`, `文字が変わった ${shapes.textChanged.length}`];
  items.get('図形編集')!.detail += `。ファイルから見えた変更：${edits.join('・')}`;

  // 属性情報・接続情報
  if (fmtKind === 'jww') {
    set('属性情報', '対象外', 'JWW には管径・材料・高さが入らない（管は線と「D 100A 1/100」などの文字になる）。文字が残ったかは図面表示で比べる');
    set('接続情報', '対象外', 'JWW には管と継手のつながりが入らない（継手は点になる）');
  } else if (!origDoc) {
    set('属性情報', '判定できない', '元の図面の管が分からない（元を .cadmix か CAD MIX の DXF で渡す）');
    set('接続情報', '判定できない', '元の図面の管が分からない');
  } else {
    const p = comparePipes(origDoc, resaved.bytes, resaved.name, tol);
    report.pipes = p;
    if (!p.expected.segments) {
      set('属性情報', '対象外', '元の図面に管が無い');
      set('接続情報', '対象外', '元の図面に管が無い');
    } else if (!p.xdata) {
      set('属性情報', '不合格', `CAD MIX のおまけ情報（XDATA）が消えていて、管 ${p.expected.segments} 本は線のまま。管径・材料・高さは戻らない`);
      set('接続情報', '不合格', `おまけ情報が無いので、継手 ${p.expected.fittings} 個・つながり ${p.expected.links} か所は戻らない`);
    } else {
      const okA = p.missingSegments === 0 && p.sameAttrs === p.expected.segments && p.sameFittings === p.expected.fittings && p.restored.segments === p.expected.segments;
      set('属性情報', okA ? '合格' : '不合格',
        `配管に戻った管 ${p.restored.segments}/${p.expected.segments} 本、管径・材料・系統・高さが元と同じ管 ${p.sameAttrs} 本・継手 ${p.sameFittings}/${p.expected.fittings} 個`
        + (p.missingSegments ? `、戻らなかった元の管 ${p.missingSegments} 本` : '') + (p.diffAttrs.length ? `、違う物 ${p.diffAttrs.length} 個` : ''));
      const okC = p.restored.links === p.expected.links && p.restored.fittings === p.expected.fittings && p.restored.unconnected === 0 && p.restored.lostFittings === 0;
      set('接続情報', okC ? '合格' : '不合格',
        `つながり ${p.restored.links}/${p.expected.links} か所、継手 ${p.restored.fittings}/${p.expected.fittings} 個`
        + (p.restored.unconnected ? `、つながらなかった口 ${p.restored.unconnected}` : '') + (p.restored.lostFittings ? `、近くに管が無く消えた継手 ${p.restored.lostFittings}` : ''));
    }
  }

  // 情報欠損
  const L = report.losses;
  if (shapes.missing.length) L.push(`消えた図形：${countUnit(missingByKind)}`);
  if (actual.points < exp.points) L.push(`点（継手の印）${exp.points - actual.points} 個が消えた（元 ${exp.points} 個 → ${actual.points} 個）`);
  if (shapes.textChanged.length) L.push(`文字が変わった：${shapes.textChanged.length} 個（例：${shapes.textChanged[0]!.label} → ${shapes.textChanged[0]!.to}）`);
  for (const r of shapes.layerRenames) L.push(`レイヤーの名前が変わった：「${r.from}」→「${r.to}」（図形 ${r.count} 個）`);
  const newSkipped: Record<string, number> = {};
  for (const [k, n] of Object.entries(actual.skipped)) {
    const d = n - (exp.skipped[k] ?? 0);
    if (d <= 0) continue;
    if (OTHER_CAD_SETTINGS.includes(k)) report.notes.push(`相手の CAD が足した設定の文字 ${d} 個（図面の図形ではないので読まない）`);
    else newSkipped[k] = d;
  }
  if (Object.keys(newSkipped).length) L.push(`CAD MIX が読まない物が入っていた（読み込む時にも画面で知らせる）：${countUnit(newSkipped)}`);
  if (actual.truncated) L.push('図形が多すぎて、途中までしか読めなかった');
  if (report.scale && scaleBad) L.push(`縮尺が変わった：1/${report.scale.expected} → 1/${report.scale.actual}`);
  const p = report.pipes;
  if (p && p.expected.segments) {
    if (!p.xdata) L.push(`管の情報（おまけ情報）が消えた：管 ${p.expected.segments} 本は線のまま。継手 ${p.expected.fittings} 個・つながり ${p.expected.links} か所は戻らない`);
    else {
      if (p.missingSegments) L.push(`配管に戻らなかった管：${p.missingSegments} 本`);
      if (p.restored.keptAsLines) L.push(`おまけ情報が欠けて線のまま残した管：${p.restored.keptAsLines} 本`);
      if (p.expected.fittings > p.restored.fittings) L.push(`戻らなかった継手：${p.expected.fittings - p.restored.fittings} 個`);
      if (p.expected.links > p.restored.links) L.push(`戻らなかったつながり：${p.expected.links - p.restored.links} か所`);
      for (const d of p.diffAttrs) L.push(`管の情報が変わった：${d}`);
    }
  }
  set('情報欠損', L.length ? '要確認' : '合格', (L.length ? L.join('／') : '欠けた物・変わった物は無い') + (report.notes.length ? `（ほかに：${report.notes.join('／')}）` : ''));

  report.items = ROUNDTRIP_ITEMS.map((n) => items.get(n)!);
  return report;
}

/** 結果を Markdown の文にする（人が読む用） */
export function formatReport(r: RoundTripReport, opts: { maxList?: number } = {}): string {
  const max = opts.maxList ?? 30;
  const esc = (s: string) => s.replace(/\|/g, '／').replace(/\r?\n/g, ' ');
  const out: string[] = [];
  out.push(`## 往復の試験の結果：${r.fileName}`, '');
  out.push(`- 形式：${r.version ?? '（開けない）'}${r.encoding ? `・${encName(r.encoding)}` : ''}`);
  out.push(`- 比べた元：${r.baseline}`);
  out.push(`- 座標の許容誤差：${r.tolerance} mm（実寸）`, '');
  out.push('| 確かめること | 結果 | くわしく |', '|---|---|---|');
  for (const it of r.items) out.push(`| ${it.item} | ${it.verdict} | ${esc(it.detail)} |`);
  out.push('');
  const kinds = Object.entries(r.shapes.counts) as [Kind, { expected: number; actual: number }][];
  if (kinds.length) {
    out.push('### 図形の数', '', '| 種類 | 元 | 保存し直した物 |', '|---|---|---|');
    for (const [k, c] of kinds) out.push(`| ${KIND_NAME[k]} | ${c.expected} | ${c.actual} |`);
    out.push(`| 点（継手の印） | ${r.points.expected} | ${r.points.actual} |`, '');
  }
  const list = (title: string, xs: string[]) => {
    if (!xs.length) return;
    out.push(`### ${title}（${xs.length} 個）`, '');
    for (const x of xs.slice(0, max)) out.push(`- ${x}`);
    if (xs.length > max) out.push(`- ほか ${xs.length - max} 個`);
    out.push('');
  };
  list('動いた図形', r.shapes.moved.map((m) => `${m.label}（${m.layer}）→ ${m.to}（${m.toLayer}）　ずれ ${fmt(m.deviation)} mm`));
  list('消えた図形', r.shapes.missing.map((m) => `${m.label}（${m.layer}）`));
  list('増えた図形', r.shapes.added.map((m) => `${m.label}（${m.layer}）`));
  list('文字が変わった', r.shapes.textChanged.map((m) => `${m.label} → ${m.to}`));
  if (r.pipes) {
    const p = r.pipes;
    out.push('### 管（CAD MIX の「配管に戻す」で戻した結果）', '');
    out.push(`- おまけ情報（XDATA）：${p.xdata ? '残っていた' : '消えていた'}`);
    out.push(`- 管 ${p.restored.segments}/${p.expected.segments} 本・継手 ${p.restored.fittings}/${p.expected.fittings} 個・つながり ${p.restored.links}/${p.expected.links} か所（戻った数/元の数）`);
    out.push(`- 管径・材料・系統・高さが元と同じ：管 ${p.sameAttrs} 本・継手 ${p.sameFittings} 個`);
    for (const d of p.diffAttrs.slice(0, max)) out.push(`- 違う：${d}`);
    out.push('');
  }
  list('欠けた情報', r.losses);
  list('ほかに知らせること', r.notes);
  return out.join('\n');
}
