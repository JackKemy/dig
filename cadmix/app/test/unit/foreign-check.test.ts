// M7 助手E：保管した相手の CAD の情報（foreign）の形の検査を強くする
import { describe, expect, test } from 'vitest';
import { createDocument, parseDocument, serializeDocument } from '../../src/core/doc';
import { validateDocument } from '../../src/core/validate';
import type { CadmixDocument } from '../../src/core/types';

const base = createDocument('検査');
const L = base.layers[0]!.id;
const withForeign = (foreign: unknown) => ({ ...base, foreign } as unknown as CadmixDocument);
const reasons = (foreign: unknown) => validateDocument(withForeign(foreign)).join('\n');
const dxf = (codes: unknown) => ({ source: 'dxf', kind: 'entity', type: 'HATCH', layerId: L, codes });
const ifc = (o: Record<string, unknown> = {}) => ({ source: 'ifc', kind: 'product', type: 'IFCWALL', layerId: L, schema: 'IFC4', file: 'f1', root: 10, step: "#10=IFCWALL('0abc',$,$,$,$,$,$,$,$);", ...o });
const jww = (o: Record<string, unknown> = {}) => ({ source: 'jww', kind: 'record', type: '点', layerId: L, cls: 'CDataTen', attrs: { group: 0, style: 1, color: 2, width: 0, flag: 0 }, scale: 100, data: 'AAAAAAAAAAAAAAAAAAAAAAAAAAA=', ...o });

describe('foreign の形の検査', () => {
  test('正しい形（DXF・IFC・JWW）は問題なし', () => {
    expect(reasons([dxf([[10, '0'], [1001, 'APP'], [1071, '3']]), ifc(), jww()])).toBe('');
  });

  test('DXF の組の番号は 1〜1071 の整数だけ（0 は次の図形の始まりになるので不可）', () => {
    for (const c of [0, -1, 1072, 1.5]) expect(reasons([dxf([[c, 'x']])])).toContain(`相手の CAD の情報（HATCH）の組の番号がおかしいです（${c}）`);
  });

  test('DXF の値に改行が入っていたら理由を出す（書くと次の組とずれる）', () => {
    expect(reasons([dxf([[1, 'a\nb']])])).toContain('相手の CAD の情報（HATCH）の値に改行が入っています');
    expect(reasons([dxf([[1, 'a\rb']])])).toContain('相手の CAD の情報（HATCH）の値に改行が入っています');
  });

  test('foreign が一覧（配列）でない時は、止まらずに日本語の理由を出す', () => {
    for (const bad of [{}, 'x', 3, null]) {
      expect(() => validateDocument(withForeign(bad))).not.toThrow();
      expect(reasons(bad)).toContain('相手の CAD の情報の形が違います（一覧になっていません）');
    }
    expect(reasons([null, 3])).toContain('相手の CAD の情報の形が違います');
  });

  test('.cadmix を開く時も、TypeError でなく日本語の理由で断る', () => {
    const text = serializeDocument(withForeign({ a: 1 }));
    expect(() => parseDocument(text)).toThrow(/相手の CAD の情報の形が違います（一覧になっていません）/);
  });

  test('IFC：形・レイヤー・root の文', () => {
    expect(reasons([ifc({ layerId: 'nope' })])).toContain('相手の CAD の図形（IFCWALL）のレイヤーがありません');
    for (const bad of [{ step: 3 }, { root: 1.5 }, { root: 0 }, { schema: '' }, { file: 2 }, { type: 'wall;' }]) expect(reasons([ifc(bad)])).toContain('相手の CAD の情報の形が違います');
    expect(reasons([ifc({ root: 11 })])).toContain('相手の CAD の情報（IFCWALL）の中身に、元の物（#11）がありません');
  });

  test('JWW：クラス・共通部分の数・base64・縮尺・画像', () => {
    expect(reasons([jww({ layerId: 'nope' })])).toContain('相手の CAD の図形（点）のレイヤーがありません');
    const bads = [
      { cls: 'CDataSen' }, { data: '***' }, { data: 3 }, { scale: 0 }, { scale: Number.NaN },
      { attrs: { group: 0, style: 256, color: 2, width: 0, flag: 0 } }, { attrs: { group: 0, style: 1, color: 70000, width: 0, flag: 0 } }, { attrs: null },
      { images: [{ name: 'a.bmp', data: '!!' }] }, { images: 'x' },
    ];
    for (const bad of bads) expect(reasons([jww(bad)]), JSON.stringify(bad)).toContain('相手の CAD の情報の形が違います');
    expect(reasons([jww({ images: [{ name: 'a.bmp', data: 'QUJD' }] })])).toBe('');
  });

  test('JWW の大きな画像（10 MB を超える BMP）を入れた .cadmix も、もう一度開ける', () => {
    const data = Buffer.alloc(10_500_000, 7).toString('base64');
    const doc = withForeign([jww({ type: '画像', cls: 'CDataMoji', images: [{ name: '%temp%a.bmp', data }] })]);
    const back = parseDocument(serializeDocument(doc));
    expect((back.foreign![0] as { images: { data: string }[] }).images[0]!.data.length).toBe(data.length);
  });

  test('base64 でない文字や、長さが 4 の倍数でない値は断る', () => {
    expect(reasons([jww({ data: 'AAA' })])).not.toBe('');
    expect(reasons([jww({ data: 'AA=A' })])).not.toBe('');
    expect(reasons([jww({ data: 'AAAA====' })])).not.toBe('');
    expect(reasons([jww({ data: 'AAAAAAAAAAAAAAAAAAAAAAAAAAA=' })])).toBe('');
  });
});
