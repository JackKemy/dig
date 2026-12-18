// M8 E：ほかの CAD で直された図面と、いまの図面の違い。
// いまの図面を JWW・DXF に書き出した物と、相手のファイルを比べる（M5 の往復の試験と同じ比べ方）。
// 結果は、いまの図面の座標で返す（画面に印を付けて、その場所へ移るため）。図面は変えない。
import type { CadmixDocument, Entity, Vec2 } from '../core/types';
import { entitySegments } from '../core/entities';
import type { DistEntity } from './dxf-import';
import { checkRoundTrip, type FileInput, type MovedShape, type Shape } from './roundtrip';

/** これより小さい動きは違いにしない（mm・実寸） */
export const DIFF_TOLERANCE_MM = 1;

export type DiffType = 'added' | 'missing' | 'moved' | 'textChanged';
export const DIFF_TYPE_NAME: Record<DiffType, string> = { added: '増えた', missing: '消えた', moved: '動いた', textChanged: '文字が変わった' };

export type DiffMark = {
  type: DiffType;
  /** 図形の説明（消えた・動いた・文字が変わった物は元の形、増えた物は相手の形） */
  label: string;
  /** 動いた後・変わった後の説明 */
  to?: string;
  layer: string;
  /** 画面で移る場所（いまの図面の座標） */
  at: Vec2;
  /** 印を描く線分（消えた・動いた・文字が変わった物は元の形、増えた物は相手の形） */
  segs: [Vec2, Vec2][];
  /** 動いた後・変わった後の形の線分 */
  toSegs?: [Vec2, Vec2][];
  /** 動いた量（mm） */
  deviation?: number;
};

export type DrawingDiff = {
  fileName: string;
  format: 'jww' | 'dxf';
  /** 相手の図面全体がずれていた時の、ずれ（mm）。比べる時はこのずれを引いた */
  shift?: Vec2;
  /** 同じだった図形の数 */
  matched: number;
  counts: Record<DiffType, number>;
  marks: DiffMark[];
};

const segsOf = (e: DistEntity): [Vec2, Vec2][] => entitySegments({ ...e, id: '', layerId: '', sheetId: '' } as Entity);

/** 印の真ん中（文字は置いた点、円・円弧は中心、ほかは囲む四角の真ん中） */
function center(e: DistEntity): Vec2 {
  if (e.kind === 'text') return e.at;
  if (e.kind === 'circle' || e.kind === 'arc') return e.c;
  if (e.kind === 'line') return { x: (e.a.x + e.b.x) / 2, y: (e.a.y + e.b.y) / 2 };
  const pts = segsOf(e).flat();
  const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
  return { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
}

const mark = (type: DiffType, s: Shape): DiffMark => ({ type, label: s.label, layer: s.layer, at: s.geo ? center(s.geo) : { x: 0, y: 0 }, segs: s.geo ? segsOf(s.geo) : [] });
/** 動いた物は動いた後の場所へ、文字が変わった物は元の場所へ移る */
const moved = (type: 'moved' | 'textChanged', s: MovedShape): DiffMark => {
  const m = mark(type, s);
  const at = type === 'moved' && s.toGeo ? center(s.toGeo) : m.at;
  return { ...m, at, to: s.to, deviation: s.deviation, toSegs: s.toGeo ? segsOf(s.toGeo) : undefined };
};

/** いまの図面と、相手の CAD で直された JWW・DXF を比べる。開けない時・図形が無い時は日本語の Error を投げる */
export function diffDrawings(doc: CadmixDocument, file: FileInput, tolerance = DIFF_TOLERANCE_MM): DrawingDiff {
  const isJww = /\.jww$/i.test(file.name) || new TextDecoder('latin1').decode(file.bytes.subarray(0, 8)) === 'JwwData.';
  if (!isJww && !/\.dxf$/i.test(file.name)) throw new Error(`比べられるのは JWW か DXF のファイルです（${file.name}）`);
  const r = checkRoundTrip({ original: doc, resaved: file, tolerance });
  if (r.readError) throw new Error(`比べるファイルが開けません：${r.readError}`);
  const actual = Object.values(r.shapes.counts).reduce((n, c) => n + (c?.actual ?? 0), 0);
  if (!actual) throw new Error(`比べるファイルに図形がありません（${file.name}）`);
  const s = r.shapes;
  const marks: DiffMark[] = [
    ...s.moved.map((m) => moved('moved', m)),
    ...s.missing.map((m) => mark('missing', m)),
    ...s.added.map((m) => mark('added', m)),
    ...s.textChanged.map((m) => moved('textChanged', m)),
  ];
  return {
    fileName: file.name, format: r.format, shift: s.shift, matched: s.matched,
    counts: { added: s.added.length, missing: s.missing.length, moved: s.moved.length, textChanged: s.textChanged.length },
    marks,
  };
}
